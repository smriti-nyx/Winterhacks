import type { JourneyRecord } from "../models/backend.js";
import type { Logger } from "../utils/logger.js";
import type { AssessmentService } from "./assessment-service.js";
import type { JourneyService } from "./journey-service.js";

export interface MonitorCycleResult {
  checkedJourneys: number;
  succeeded: number;
  failed: number;
  expiredCompleted: number;
  skippedDueToBudget: number;
  alertsTriggered: number;
  errors: Array<{ journeyId: string; message: string }>;
}

export interface MonitorOptions {
  maxBatchSize?: number;
  timeBudgetMs?: number;
  expiryGraceMinutes?: number;
  now?: () => Date;
}

export class MonitorService {
  private readonly maxBatchSize: number;
  private readonly timeBudgetMs: number;
  private readonly expiryGraceMinutes: number;
  private readonly now: () => Date;

  constructor(
    private readonly journeyService: JourneyService,
    private readonly assessmentService: AssessmentService,
    private readonly logger?: Logger,
    options: MonitorOptions = {}
  ) {
    this.maxBatchSize = options.maxBatchSize ?? 25;
    this.timeBudgetMs = options.timeBudgetMs ?? 45_000;
    this.expiryGraceMinutes = options.expiryGraceMinutes ?? 60;
    this.now = options.now ?? (() => new Date());
  }

  private isJourneyExpired(record: JourneyRecord, nowMs: number): boolean {
    const lastLeg = record.journey.legs[record.journey.legs.length - 1];
    if (!lastLeg) return true;
    const finalArrMs = Date.parse(lastLeg.expectedArrival ?? lastLeg.scheduledArrival);
    if (!Number.isFinite(finalArrMs)) return false;
    return nowMs > finalArrMs + this.expiryGraceMinutes * 60_000;
  }

  async runMonitoringCycle(): Promise<MonitorCycleResult> {
    const startedMs = Date.now();
    const nowMs = this.now().getTime();
    const activeJourneys = await this.journeyService.listActiveJourneys(this.maxBatchSize);

    const result: MonitorCycleResult = {
      checkedJourneys: 0,
      succeeded: 0,
      failed: 0,
      expiredCompleted: 0,
      skippedDueToBudget: 0,
      alertsTriggered: 0,
      errors: []
    };

    for (let i = 0; i < activeJourneys.length; i += 1) {
      if (Date.now() - startedMs >= this.timeBudgetMs) {
        result.skippedDueToBudget = activeJourneys.length - i;
        this.logger?.warn("Monitoring cycle stopped early due to time budget", {
          skippedDueToBudget: result.skippedDueToBudget
        });
        break;
      }

      const record = activeJourneys[i]!;
      if (record.status !== "active") {
        continue;
      }

      if (this.isJourneyExpired(record, nowMs)) {
        await this.journeyService.saveJourney({
          ...record,
          status: "completed",
          updatedAt: this.now().toISOString()
        });
        result.expiredCompleted += 1;
        continue;
      }

      result.checkedJourneys += 1;
      const monitoredAt = this.now().toISOString();
      try {
        const outcome = await this.assessmentService.assessJourney(record.journeyId);
        // Update lastMonitoredAt so fair ordering rotates unvisited journeys ahead on the next cycle.
        const latest = await this.journeyService.getJourneyRecord(record.journeyId);
        await this.journeyService.saveJourney({ ...latest, lastMonitoredAt: monitoredAt });
        result.succeeded += 1;
        result.alertsTriggered += outcome.alerts.length;
      } catch (error) {
        await this.journeyService.saveJourney({ ...record, lastMonitoredAt: monitoredAt });
        result.failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        result.errors.push({ journeyId: record.journeyId, message });
        this.logger?.error("Failed to reassess active journey", {
          journeyId: record.journeyId,
          error: message
        });
      }
    }

    this.logger?.info("Completed scheduled monitoring cycle", {
      checkedJourneys: result.checkedJourneys,
      succeeded: result.succeeded,
      failed: result.failed,
      expiredCompleted: result.expiredCompleted,
      skippedDueToBudget: result.skippedDueToBudget,
      alertsTriggered: result.alertsTriggered
    });

    return result;
  }
}
