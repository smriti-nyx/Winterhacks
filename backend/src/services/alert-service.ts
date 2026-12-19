import { randomUUID } from "node:crypto";
import type { Alert, RiskAssessment, RiskLevel } from "@winterhacks/shared/contracts";
import type { AlertRecord, JourneyRecord } from "../models/backend.js";
import type { NotificationPublisher } from "../notifications/interfaces.js";
import type { AlertRepository } from "../repositories/interfaces.js";
import type { Logger } from "../utils/logger.js";

const RISK_RANK: Record<RiskLevel, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3
};

export interface AlertEvaluationResult {
  alertsCreated: Alert[];
  duplicatesSkipped: number;
  retriesAttempted: number;
}

export interface AlertServiceOptions {
  leaseDurationMs?: number;
  maxDeliveryAttempts?: number;
}

export class AlertService {
  private readonly leaseDurationMs: number;
  private readonly maxDeliveryAttempts: number;

  constructor(
    private readonly alerts: AlertRepository,
    private readonly publisher: NotificationPublisher,
    private readonly dedupWindowMinutes: number,
    private readonly logger?: Logger,
    private readonly now: () => Date = () => new Date(),
    options: AlertServiceOptions = {}
  ) {
    this.leaseDurationMs = options.leaseDurationMs ?? 60_000;
    this.maxDeliveryAttempts = options.maxDeliveryAttempts ?? 3;
  }

  buildDeduplicationKey(
    journeyId: string,
    previousRisk: RiskLevel | null,
    nextRisk: RiskLevel,
    timestampMs: number
  ): string {
    const windowMs = Math.max(1, this.dedupWindowMinutes) * 60_000;
    const windowBucket = Math.floor(timestampMs / windowMs);
    const transition = `${previousRisk ?? "NONE"}->${nextRisk}`;
    return `${journeyId}:${transition}:w${windowBucket}`;
  }

  async evaluateAndDispatch(
    journeyRecord: JourneyRecord,
    previousAssessment: RiskAssessment | null,
    currentAssessment: RiskAssessment
  ): Promise<AlertEvaluationResult> {
    const minLevel = journeyRecord.notificationPreferences.minRiskLevel;
    const prevRisk = previousAssessment?.overallRisk ?? null;
    const currRisk = currentAssessment.overallRisk;

    const meetsThreshold = RISK_RANK[currRisk] >= RISK_RANK[minLevel];
    const worsened = prevRisk === null || RISK_RANK[currRisk] > RISK_RANK[prevRisk];

    if (!meetsThreshold) {
      return { alertsCreated: [], duplicatesSkipped: 0, retriesAttempted: 0 };
    }

    const nowDate = this.now();
    const createdAt = nowDate.toISOString();

    if (!worsened) {
      if (!journeyRecord.notificationPreferences.snsEnabled) {
        return { alertsCreated: [], duplicatesSkipped: 1, retriesAttempted: 0 };
      }
      const recent = await this.alerts.listByJourneyId(journeyRecord.journeyId, 5);
      const retryable = recent.find(
        (r) =>
          r.alert.severity === currRisk &&
          (r.deliveryStatus === "FAILED" ||
            r.deliveryStatus === "PENDING" ||
            (r.deliveryStatus === "SENDING" &&
              Boolean(r.leaseExpiresAt && r.leaseExpiresAt <= createdAt)))
      );
      if (retryable) {
        return this.claimAndDispatch(
          retryable,
          currentAssessment.provenance.isSimulated,
          true
        );
      }
      return { alertsCreated: [], duplicatesSkipped: 1, retriesAttempted: 0 };
    }

    const deduplicationKey = this.buildDeduplicationKey(
      journeyRecord.journeyId,
      prevRisk,
      currRisk,
      nowDate.getTime()
    );

    const affected = currentAssessment.transferRisks
      .filter((t) => RISK_RANK[t.riskLevel] >= RISK_RANK[minLevel])
      .map((t) => `${t.transferId} (${t.riskLevel}): ${t.reason}`)
      .join(" | ");

    const dataLabel = currentAssessment.provenance.isSimulated
      ? " [SIMULATED DATA]"
      : currentAssessment.provenance.status === "STALE"
        ? " [STALE DATA]"
        : "";

    const alertId = `alt-${randomUUID().slice(0, 8)}`;
    const alert: Alert = {
      alertId,
      journeyId: journeyRecord.journeyId,
      severity: currRisk,
      title: `Connection risk is ${currRisk}${dataLabel}`,
      message:
        affected ||
        `Journey ${journeyRecord.journeyId} risk changed from ${prevRisk ?? "UNASSESSED"} to ${currRisk}.${dataLabel}`,
      createdAt,
      acknowledged: false
    };

    const record: AlertRecord = {
      journeyId: journeyRecord.journeyId,
      alertSortKey: `ALERT#${createdAt}#${alertId}`,
      alertId,
      deduplicationKey,
      deliveryStatus: journeyRecord.notificationPreferences.snsEnabled ? "PENDING" : "LOGGED_LOCAL",
      deliveryAttempts: 0,
      alert,
      createdAt
    };

    const saveResult = await this.alerts.saveIfNotDuplicate(record);
    if (!saveResult.created) {
      const existing = saveResult.existing;
      if (existing && journeyRecord.notificationPreferences.snsEnabled) {
        return this.claimAndDispatch(
          existing,
          currentAssessment.provenance.isSimulated,
          true
        );
      }
      this.logger?.info("Duplicate alert suppressed by deduplication key", {
        journeyId: journeyRecord.journeyId,
        deduplicationKey
      });
      return { alertsCreated: [], duplicatesSkipped: 1, retriesAttempted: 0 };
    }

    if (!journeyRecord.notificationPreferences.snsEnabled) {
      return { alertsCreated: [alert], duplicatesSkipped: 0, retriesAttempted: 0 };
    }

    return this.claimAndDispatch(record, currentAssessment.provenance.isSimulated, false);
  }

  private async claimAndDispatch(
    record: AlertRecord,
    isSimulated: boolean,
    isRetry: boolean
  ): Promise<AlertEvaluationResult> {
    const nowMs = this.now().getTime();
    const nowIso = new Date(nowMs).toISOString();
    const leaseExpiresAt = new Date(nowMs + this.leaseDurationMs).toISOString();
    const leaseToken = randomUUID();

    // Only the single caller that wins the atomic conditional lease may publish to SNS.
    const claimed = await this.alerts.claimForDelivery(
      record.journeyId,
      record.alertSortKey,
      leaseToken,
      nowIso,
      leaseExpiresAt,
      this.maxDeliveryAttempts
    );
    if (!claimed) {
      this.logger?.info("Alert delivery skipped (already delivered, leased, or max attempts reached)", {
        journeyId: record.journeyId,
        alertId: record.alertId
      });
      return { alertsCreated: [], duplicatesSkipped: 1, retriesAttempted: 0 };
    }

    let deliveryStatus: AlertRecord["deliveryStatus"] = "FAILED";
    let lastError: string | undefined;

    try {
      deliveryStatus = await this.publisher.publish(claimed.alert, { isSimulated });
      if (deliveryStatus === "FAILED") {
        lastError = "Notification publisher returned FAILED status.";
      }
    } catch (error) {
      deliveryStatus = "FAILED";
      lastError = error instanceof Error ? error.message : String(error);
    }

    const updated = await this.alerts.completeDelivery(
      claimed.journeyId,
      claimed.alertSortKey,
      leaseToken,
      deliveryStatus,
      lastError
    );
    if (!updated) {
      this.logger?.warn("Alert lease expired before delivery completion update", {
        journeyId: claimed.journeyId,
        alertId: claimed.alertId,
        deliveryStatus
      });
    }

    return {
      alertsCreated: isRetry ? [] : [claimed.alert],
      duplicatesSkipped: isRetry ? 1 : 0,
      retriesAttempted: isRetry ? 1 : 0
    };
  }

  async listAlertsForJourney(journeyId: string): Promise<Alert[]> {
    const records = await this.alerts.listByJourneyId(journeyId);
    return records.map((r) => r.alert);
  }
}
