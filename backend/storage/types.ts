import type {
  Alert,
  DataProvenance,
  ISOTimestamp,
  Journey,
  JourneyLeg,
  RiskAssessment,
} from '../../shared/src/contracts.ts';
import type { JourneyConnectionEvaluation } from '../functions/risk-engine/assessment.ts';

export type JourneyLifecycleStatus = 'draft' | 'active' | 'completed' | 'cancelled';

export interface NotificationPreferences {
  enabled: boolean;
  channels: Array<'in_app' | 'sns'>;
  notifyOnRiskLevels: Array<'MEDIUM' | 'HIGH' | 'CRITICAL'>;
  notifyOnStaleData: boolean;
  quietHours?: {
    start: string;
    end: string;
  };
}

/**
 * Stored Journey record aligned with `docs/DATABASE_SCHEMA.md` (`Journeys` table).
 */
export interface StoredJourneyRecord {
  journeyId: string;
  userId: string;
  status: JourneyLifecycleStatus;
  title?: string;
  journey: Journey;
  notificationPreferences: NotificationPreferences;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

/**
 * Stored TrainSnapshot record aligned with `docs/DATABASE_SCHEMA.md` (`TrainSnapshots` table).
 */
export interface TrainSnapshotRecord {
  /** Partition key `${serviceDate}#${trainNumber}`. */
  trainKey: string;
  /** Sort key ISO-8601 timestamp. */
  observedAt: ISOTimestamp;
  /** DynamoDB TTL epoch seconds. */
  expiresAt: number;
  trainNumber: string;
  serviceDate: string;
  leg: JourneyLeg;
  provenance: DataProvenance;
}

/**
 * Stored RiskAssessment record aligned with `docs/DATABASE_SCHEMA.md` (`RiskAssessments` table).
 */
export interface RiskAssessmentRecord {
  journeyId: string;
  /** Sort key `${createdAt}#${transferId}`. */
  sortKey: string;
  assessmentId: string;
  transferId: string;
  createdAt: ISOTimestamp;
  contractAssessment: RiskAssessment;
  evaluation: JourneyConnectionEvaluation;
}

export type AlertType =
  | 'risk_escalation'
  | 'connection_missed'
  | 'stale_data'
  | 'test';

export type AlertDeliveryStatus = 'pending' | 'sent' | 'failed' | 'suppressed';

/**
 * Stored Alert record extending `@winterhacks/shared` `Alert` with DynamoDB metadata.
 */
export interface StoredAlertRecord extends Alert {
  /** Sort key `${createdAt}#${alertId}`. */
  sortKey: string;
  riskAssessmentId: string;
  type: AlertType;
  deliveryStatus: AlertDeliveryStatus;
  deduplicationKey: string;
}

/**
 * Persistence contract implemented by both `InMemoryFogModeStore` and `DynamoDbFogModeStore`.
 */
export interface FogModeStore {
  putJourney(record: StoredJourneyRecord): Promise<void>;
  getJourney(journeyId: string): Promise<StoredJourneyRecord | null>;
  listJourneysByUser(userId: string): Promise<StoredJourneyRecord[]>;
  listActiveJourneys(): Promise<StoredJourneyRecord[]>;

  putTrainSnapshot(record: TrainSnapshotRecord): Promise<void>;
  getLatestTrainSnapshot(trainKey: string): Promise<TrainSnapshotRecord | null>;

  putRiskAssessment(record: RiskAssessmentRecord): Promise<void>;
  getLatestRiskAssessment(journeyId: string): Promise<RiskAssessmentRecord | null>;
  listRiskAssessments(journeyId: string): Promise<RiskAssessmentRecord[]>;

  putAlert(record: StoredAlertRecord): Promise<void>;
  listAlerts(journeyId: string): Promise<StoredAlertRecord[]>;
  findRecentAlertByDeduplicationKey(
    journeyId: string,
    deduplicationKey: string,
    sinceIso: ISOTimestamp,
  ): Promise<StoredAlertRecord | null>;
}
