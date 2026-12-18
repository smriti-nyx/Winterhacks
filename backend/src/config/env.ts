export type TrainDataProviderMode = "simulator" | "live";
export type PersistenceMode = "dynamodb" | "memory";
export type NotificationMode = "sns" | "local";

export interface AppConfig {
  nodeEnv: string;
  awsRegion: string;
  persistenceMode: PersistenceMode;
  trainDataProvider: TrainDataProviderMode;
  notificationMode: NotificationMode;
  useCachedProvider: boolean;
  staleDataThresholdMinutes: number;
  alertDeduplicationWindowMinutes: number;
  snapshotTtlDays: number;
  journeysTable: string;
  trainSnapshotsTable: string;
  riskAssessmentsTable: string;
  alertsTable: string;
  snsAlertsTopicArn?: string;
  allowedOrigin: string;
  liveProviderBaseUrl?: string;
  liveProviderApiKey?: string;
  simulatorScenario: string;
  port: number;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.toLowerCase() === "true" || value === "1";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const trainDataProvider: TrainDataProviderMode =
    env.TRAIN_DATA_PROVIDER === "live" ? "live" : "simulator";

  const persistenceMode: PersistenceMode =
    env.PERSISTENCE_MODE === "memory" ? "memory" : "dynamodb";

  const notificationMode: NotificationMode =
    env.NOTIFICATION_MODE === "sns" || Boolean(env.SNS_ALERTS_TOPIC_ARN)
      ? env.NOTIFICATION_MODE === "local"
        ? "local"
        : "sns"
      : "local";

  return {
    nodeEnv: env.NODE_ENV ?? "development",
    awsRegion: env.AWS_REGION ?? "ap-south-1",
    persistenceMode,
    trainDataProvider,
    notificationMode,
    useCachedProvider: parseBoolean(env.USE_CACHED_PROVIDER, true),
    staleDataThresholdMinutes: parsePositiveInt(env.STALE_DATA_THRESHOLD_MINUTES, 10),
    alertDeduplicationWindowMinutes: parsePositiveInt(env.ALERT_DEDUP_WINDOW_MINUTES, 30),
    snapshotTtlDays: parsePositiveInt(env.SNAPSHOT_TTL_DAYS, 7),
    journeysTable: env.JOURNEYS_TABLE ?? "FogModeJourneys",
    trainSnapshotsTable: env.TRAIN_SNAPSHOTS_TABLE ?? "FogModeTrainSnapshots",
    riskAssessmentsTable: env.RISK_ASSESSMENTS_TABLE ?? "FogModeRiskAssessments",
    alertsTable: env.ALERTS_TABLE ?? "FogModeAlerts",
    snsAlertsTopicArn: env.SNS_ALERTS_TOPIC_ARN || undefined,
    allowedOrigin: env.ALLOWED_ORIGIN ?? "http://localhost:5173",
    liveProviderBaseUrl: env.LIVE_PROVIDER_BASE_URL || undefined,
    liveProviderApiKey: env.LIVE_PROVIDER_API_KEY || undefined,
    simulatorScenario: env.SIMULATOR_SCENARIO ?? "delayed_incoming",
    port: parsePositiveInt(env.PORT, 3001)
  };
}
