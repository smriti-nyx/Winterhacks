import type { EventBridgeEvent } from "aws-lambda";
import { getDefaultContainer, type AppContainer } from "../container.js";
import type { MonitorCycleResult } from "../services/monitor-service.js";

export type ScheduledMonitorEvent = EventBridgeEvent<string, Record<string, unknown>>;

export function createMonitorJourneysHandler(container: AppContainer) {
  return async (event: ScheduledMonitorEvent): Promise<MonitorCycleResult> => {
    container.logger.info("Scheduled monitor triggered", {
      eventId: event.id,
      source: event.source,
      detailType: event["detail-type"]
    });
    return container.services.monitor.runMonitoringCycle();
  };
}

export async function handler(event: ScheduledMonitorEvent): Promise<MonitorCycleResult> {
  return createMonitorJourneysHandler(getDefaultContainer())(event);
}
