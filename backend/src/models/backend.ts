import type {
  Alert,
  DataProvenance,
  DataStatus,
  ISOTimestamp,
  Journey,
  RecoveryOption,
  RiskAssessment,
  RiskLevel
} from "@winterhacks/shared/contracts";

export type {
  Alert,
  DataProvenance,
  DataStatus,
  ISOTimestamp,
  Journey,
  RecoveryOption,
  RiskAssessment,
  RiskLevel
};

export type JourneyLifecycleStatus = "draft" | "active" | "completed" | "cancelled";

/**
 * Persistence record wrapping the shared Journey contract with backend-only metadata
 * required by DynamoDB (docs/DATABASE_SCHEMA.md) and scheduled monitoring.
 */
export interface JourneyRecord {
  journeyId: string;
  userId: string;
  status: JourneyLifecycleStatus;
  journey: Journey;
  notificationPreferences: {
    snsEnabled: boolean;
    minRiskLevel: RiskLevel;
  };
  /** Optional demo scenario tag used strictly by the simulated train-data provider. */
  scenario?: string;
  /** Timestamp when scheduled monitoring last attempted this journey (used for fair batch ordering). */
  lastMonitoredAt?: ISOTimestamp;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

/**
 * Persistence record for the TrainSnapshots table.
 * PK: trainKey (`${serviceDate}#${trainNumber}`), SK: observedAt (ISO-8601).
 */
export interface TrainSnapshotRecord {
  trainKey: string;
  observedAt: ISOTimestamp;
  trainNumber: string;
  serviceDate: string;
  expectedDeparture: ISOTimestamp | null;
  expectedArrival: ISOTimestamp | null;
  delayMinutes: number | null;
  provenance: DataProvenance;
  /** DynamoDB TTL in epoch seconds. */
  expiresAt: number;
}

/**
 * Persistence record for the RiskAssessments table.
 * PK: journeyId, SK: assessmentSortKey (`${assessedAt}#${assessmentId}`).
 */
export interface RiskAssessmentRecord {
  journeyId: string;
  assessmentSortKey: string;
  assessmentId: string;
  assessedAt: ISOTimestamp;
  assessment: RiskAssessment;
}

export type AlertDeliveryStatus =
  | "PENDING"
  | "SENDING"
  | "SENT"
  | "LOGGED_LOCAL"
  | "FAILED"
  | "SKIPPED_DUPLICATE";

/**
 * Persistence record for the Alerts table.
 * PK: journeyId, SK: alertSortKey (`ALERT#${createdAt}#${alertId}`).
 */
export interface AlertRecord {
  journeyId: string;
  alertSortKey: string;
  alertId: string;
  deduplicationKey: string;
  deliveryStatus: AlertDeliveryStatus;
  deliveryAttempts?: number;
  leaseToken?: string;
  leaseExpiresAt?: ISOTimestamp;
  lastError?: string;
  alert: Alert;
  createdAt: ISOTimestamp;
}

export interface RecoveryResponse {
  journeyId: string;
  generatedAt: ISOTimestamp;
  isSimulated: boolean;
  disclaimer: string;
  recoveryOptions: RecoveryOption[];
  latestAssessment?: RiskAssessment;
}

export interface HealthResponse {
  status: "ok";
  service: "fog-mode-backend";
  timestamp: ISOTimestamp;
  persistenceMode: "dynamodb" | "memory";
  trainDataProvider: "simulator" | "live";
  notificationMode: "sns" | "local";
  authMode: "required" | "local";
  riskEngine: "mock-adapter" | "external";
  connectivityVerified: false;
  checks: {
    dynamodb: "not_checked" | "not_applicable";
    sns: "not_checked" | "not_applicable";
  };
}
