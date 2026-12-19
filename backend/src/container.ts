import { loadConfig, type AppConfig } from "./config/env.js";
import type { NotificationPublisher } from "./notifications/interfaces.js";
import {
  LocalLogNotificationPublisher,
  SnsNotificationPublisher
} from "./notifications/sns-publisher.js";
import { createTrainDataProvider } from "./providers/factory.js";
import type { TrainDataProvider } from "./providers/interfaces.js";
import {
  createDynamoDocumentClient,
  DynamoAlertRepository,
  DynamoJourneyRepository,
  DynamoRiskAssessmentRepository,
  DynamoTrainSnapshotRepository
} from "./repositories/dynamodb.js";
import {
  InMemoryAlertRepository,
  InMemoryJourneyRepository,
  InMemoryRiskAssessmentRepository,
  InMemoryTrainSnapshotRepository
} from "./repositories/in-memory.js";
import type {
  AlertRepository,
  JourneyRepository,
  RiskAssessmentRepository,
  TrainSnapshotRepository
} from "./repositories/interfaces.js";
import { TeamRiskEngine } from "./risk-engine/team-adapter.js";
import type { RiskEnginePort } from "./risk-engine/port.js";
import { AlertService } from "./services/alert-service.js";
import { AssessmentService } from "./services/assessment-service.js";
import { JourneyService } from "./services/journey-service.js";
import { MonitorService } from "./services/monitor-service.js";
import { RecoveryService } from "./services/recovery-service.js";
import { createLogger, type Logger } from "./utils/logger.js";

export interface AppContainer {
  config: AppConfig;
  logger: Logger;
  repositories: {
    journeys: JourneyRepository;
    snapshots: TrainSnapshotRepository;
    assessments: RiskAssessmentRepository;
    alerts: AlertRepository;
  };
  trainDataProvider: TrainDataProvider;
  riskEngine: RiskEnginePort;
  notificationPublisher: NotificationPublisher;
  services: {
    journeys: JourneyService;
    alerts: AlertService;
    recovery: RecoveryService;
    assessments: AssessmentService;
    monitor: MonitorService;
  };
}

export interface ContainerOverrides {
  config?: AppConfig;
  logger?: Logger;
  trainDataProvider?: TrainDataProvider;
  riskEngine?: RiskEnginePort;
  notificationPublisher?: NotificationPublisher;
  repositories?: Partial<AppContainer["repositories"]>;
  now?: () => Date;
}

export function createContainer(overrides: ContainerOverrides = {}): AppContainer {
  const config = overrides.config ?? loadConfig();
  const logger = overrides.logger ?? createLogger("fog-mode-backend");
  const now = overrides.now ?? (() => new Date());

  let journeys: JourneyRepository;
  let snapshots: TrainSnapshotRepository;
  let assessments: RiskAssessmentRepository;
  let alerts: AlertRepository;

  if (config.persistenceMode === "memory") {
    journeys = overrides.repositories?.journeys ?? new InMemoryJourneyRepository();
    snapshots = overrides.repositories?.snapshots ?? new InMemoryTrainSnapshotRepository();
    assessments = overrides.repositories?.assessments ?? new InMemoryRiskAssessmentRepository();
    alerts = overrides.repositories?.alerts ?? new InMemoryAlertRepository();
  } else {
    const docClient = createDynamoDocumentClient(config.awsRegion);
    journeys =
      overrides.repositories?.journeys ??
      new DynamoJourneyRepository(docClient, config.journeysTable);
    snapshots =
      overrides.repositories?.snapshots ??
      new DynamoTrainSnapshotRepository(docClient, config.trainSnapshotsTable);
    assessments =
      overrides.repositories?.assessments ??
      new DynamoRiskAssessmentRepository(docClient, config.riskAssessmentsTable);
    alerts =
      overrides.repositories?.alerts ??
      new DynamoAlertRepository(docClient, config.alertsTable);
  }

  const trainDataProvider =
    overrides.trainDataProvider ?? createTrainDataProvider(config, snapshots, logger, now);

  // Replace TeamRiskEngine with Developer 2's engine adapter when available.
  const riskEngine = overrides.riskEngine ?? new TeamRiskEngine(now, config.staleDataThresholdMinutes);

  const notificationPublisher =
    overrides.notificationPublisher ??
    (config.notificationMode === "sns" && config.snsAlertsTopicArn
      ? new SnsNotificationPublisher(config.awsRegion, config.snsAlertsTopicArn, logger)
      : new LocalLogNotificationPublisher(logger));

  const journeyService = new JourneyService(journeys, trainDataProvider.isSimulated, now);
  const alertService = new AlertService(
    alerts,
    notificationPublisher,
    config.alertDeduplicationWindowMinutes,
    logger,
    now
  );
  const recoveryService = new RecoveryService(
    journeyService,
    trainDataProvider,
    riskEngine,
    assessments,
    now
  );
  const assessmentService = new AssessmentService(
    journeyService,
    trainDataProvider,
    riskEngine,
    assessments,
    alertService,
    recoveryService,
    config.simulatorScenario,
    now
  );
  const monitorService = new MonitorService(journeyService, assessmentService, logger, {
    maxBatchSize: config.monitorMaxBatchSize,
    timeBudgetMs: config.monitorTimeBudgetMs,
    expiryGraceMinutes: config.journeyExpiryGraceMinutes,
    now
  });

  return {
    config,
    logger,
    repositories: { journeys, snapshots, assessments, alerts },
    trainDataProvider,
    riskEngine,
    notificationPublisher,
    services: {
      journeys: journeyService,
      alerts: alertService,
      recovery: recoveryService,
      assessments: assessmentService,
      monitor: monitorService
    }
  };
}

let cachedContainer: AppContainer | null = null;

export function getDefaultContainer(): AppContainer {
  if (!cachedContainer) {
    cachedContainer = createContainer();
  }
  return cachedContainer;
}

export function resetDefaultContainer(): void {
  cachedContainer = null;
}
