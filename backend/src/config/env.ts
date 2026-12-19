export type TrainDataProviderMode = "simulator" | "live";
export type PersistenceMode = "dynamodb" | "memory";
export type NotificationMode = "sns" | "local";
export type AuthMode = "required" | "local";

export const VALID_SIMULATOR_SCENARIOS = [
  "on_time",
  "delayed_incoming",
  "sudden_delay",
  "missed_connection",
  "stale_data",
  "missing_data"
] as const;

export type SimulatorScenarioName = (typeof VALID_SIMULATOR_SCENARIOS)[number];

export interface AppConfig {
  nodeEnv: string;
  awsRegion: string;
  persistenceMode: PersistenceMode;
  trainDataProvider: TrainDataProviderMode;
  notificationMode: NotificationMode;
  authMode: AuthMode;
  useCachedProvider: boolean;
  staleDataThresholdMinutes: number;
  alertDeduplicationWindowMinutes: number;
  snapshotTtlDays: number;
  monitorMaxBatchSize: number;
  monitorTimeBudgetMs: number;
  journeyExpiryGraceMinutes: number;
  journeysTable: string;
  trainSnapshotsTable: string;
  riskAssessmentsTable: string;
  alertsTable: string;
  snsAlertsTopicArn?: string;
  allowedOrigin: string;
  liveProviderBaseUrl?: string;
  liveProviderApiKey?: string;
  simulatorScenario: SimulatorScenarioName;
  maxRequestBodyBytes: number;
  host: string;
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

function parseScenario(value: string | undefined): SimulatorScenarioName {
  if (!value) return "delayed_incoming";
  if ((VALID_SIMULATOR_SCENARIOS as readonly string[]).includes(value)) {
    return value as SimulatorScenarioName;
  }
  throw new Error(
    `Invalid SIMULATOR_SCENARIO "${value}". Must be one of: ${VALID_SIMULATOR_SCENARIOS.join(", ")}`
  );
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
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

  // Fail closed in cloud/non-memory/production environments.
  const authMode: AuthMode =
    env.AUTH_MODE === "local" && persistenceMode === "memory" && nodeEnv !== "production"
      ? "local"
      : env.AUTH_MODE === "required"
        ? "required"
        : persistenceMode === "memory" && nodeEnv !== "production"
          ? "local"
          : "required";

  return {
    nodeEnv,
    awsRegion: env.AWS_REGION ?? "ap-south-1",
    persistenceMode,
    trainDataProvider,
    notificationMode,
    authMode,
    useCachedProvider: parseBoolean(env.USE_CACHED_PROVIDER, true),
    staleDataThresholdMinutes: parsePositiveInt(env.STALE_DATA_THRESHOLD_MINUTES, 10),
    alertDeduplicationWindowMinutes: parsePositiveInt(env.ALERT_DEDUP_WINDOW_MINUTES, 30),
    snapshotTtlDays: parsePositiveInt(env.SNAPSHOT_TTL_DAYS, 7),
    monitorMaxBatchSize: parsePositiveInt(env.MONITOR_MAX_BATCH_SIZE, 25),
    monitorTimeBudgetMs: parsePositiveInt(env.MONITOR_TIME_BUDGET_MS, 45_000),
    journeyExpiryGraceMinutes: parsePositiveInt(env.JOURNEY_EXPIRY_GRACE_MINUTES, 60),
    journeysTable: env.JOURNEYS_TABLE ?? "FogModeJourneys",
    trainSnapshotsTable: env.TRAIN_SNAPSHOTS_TABLE ?? "FogModeTrainSnapshots",
    riskAssessmentsTable: env.RISK_ASSESSMENTS_TABLE ?? "FogModeRiskAssessments",
    alertsTable: env.ALERTS_TABLE ?? "FogModeAlerts",
    snsAlertsTopicArn: env.SNS_ALERTS_TOPIC_ARN || undefined,
    allowedOrigin: env.ALLOWED_ORIGIN ?? "http://localhost:5173",
    liveProviderBaseUrl: env.LIVE_PROVIDER_BASE_URL || undefined,
    liveProviderApiKey: env.LIVE_PROVIDER_API_KEY || undefined,
    simulatorScenario: parseScenario(env.SIMULATOR_SCENARIO),
    maxRequestBodyBytes: parsePositiveInt(env.MAX_REQUEST_BODY_BYTES, 100 * 1024),
    host: env.HOST ?? "127.0.0.1",
    port: parsePositiveInt(env.PORT, 3001)
  };
}
