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
}

export class AlertService {
  constructor(
    private readonly alerts: AlertRepository,
    private readonly publisher: NotificationPublisher,
    private readonly dedupWindowMinutes: number,
    private readonly logger?: Logger,
    private readonly now: () => Date = () => new Date()
  ) {}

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

    // Notify only when risk is actionable (>= threshold) AND has escalated since the previous assessment.
    if (!meetsThreshold || !worsened) {
      return { alertsCreated: [], duplicatesSkipped: meetsThreshold ? 1 : 0 };
    }

    const nowDate = this.now();
    const createdAt = nowDate.toISOString();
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
      deliveryStatus: "SENT",
      alert,
      createdAt
    };

    // Atomic conditional write prevents duplicate alerts across concurrent Lambda invocations.
    const inserted = await this.alerts.saveIfNotDuplicate(record);
    if (!inserted) {
      this.logger?.info("Duplicate alert suppressed by deduplication key", {
        journeyId: journeyRecord.journeyId,
        deduplicationKey
      });
      return { alertsCreated: [], duplicatesSkipped: 1 };
    }

    if (!journeyRecord.notificationPreferences.snsEnabled) {
      return { alertsCreated: [alert], duplicatesSkipped: 0 };
    }

    const deliveryStatus = await this.publisher.publish(alert, {
      isSimulated: currentAssessment.provenance.isSimulated
    });

    if (deliveryStatus !== record.deliveryStatus) {
      record.deliveryStatus = deliveryStatus;
    }

    return { alertsCreated: [alert], duplicatesSkipped: 0 };
  }

  async listAlertsForJourney(journeyId: string): Promise<Alert[]> {
    const records = await this.alerts.listByJourneyId(journeyId);
    return records.map((r) => r.alert);
  }
}
