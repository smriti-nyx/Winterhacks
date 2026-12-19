import type { ScheduledEvent } from 'aws-lambda';
import { createTrainProviderAdapter } from '../../providers/live/live-provider.ts';
import { DynamoDbFogModeStore } from '../../storage/dynamodb-store.ts';
import { NotificationService, SnsAlertPublisher } from '../notifications/service.ts';
import { CloudWatchMetricsEmitter, runMonitoringCycle } from './monitor.ts';

const store = new DynamoDbFogModeStore();
const provider = createTrainProviderAdapter();
const notificationService = new NotificationService(store, new SnsAlertPublisher());
const metrics = new CloudWatchMetricsEmitter();

/**
 * AWS Lambda handler invoked periodically by Amazon EventBridge Scheduler.
 */
export async function handler(event: ScheduledEvent) {
  const staleThresholdMinutes = Number(
    process.env.STALE_DATA_THRESHOLD_MINUTES ?? '10',
  );

  const summary = await runMonitoringCycle({
    store,
    provider,
    notificationService,
    metrics,
    evaluatedAt: event.time || new Date().toISOString(),
    staleThresholdMinutes: Number.isFinite(staleThresholdMinutes)
      ? staleThresholdMinutes
      : 10,
  });

  console.info('MonitoringCycleComplete', JSON.stringify(summary));
  return summary;
}
