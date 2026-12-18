import type { Logger } from "../utils/logger.js";
import type { AssessmentService } from "./assessment-service.js";
import type { JourneyService } from "./journey-service.js";

export interface MonitorCycleResult {
  checkedJourneys: number;
  succeeded: number;
  failed: number;
  alertsTriggered: number;
  errors: Array<{ journeyId: string; message: string }>;
}

export class MonitorService {
  constructor(
    private readonly journeyService: JourneyService,
    private readonly assessmentService: AssessmentService,
    private readonly logger?: Logger
  ) {}

  async runMonitoringCycle(): Promise<MonitorCycleResult> {
    const activeJourneys = await this.journeyService.listActiveJourneys();
    const result: MonitorCycleResult = {
      checkedJourneys: activeJourneys.length,
      succeeded: 0,
      failed: 0,
      alertsTriggered: 0,
      errors: []
    };

    for (const record of activeJourneys) {
      try {
        const outcome = await this.assessmentService.assessJourney(record.journeyId);
        result.succeeded += 1;
        result.alertsTriggered += outcome.alerts.length;
      } catch (error) {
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
      alertsTriggered: result.alertsTriggered
    });

    return result;
  }
}
