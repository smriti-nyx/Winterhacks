import type {
  AlertDeliveryStatus,
  AlertRecord,
  JourneyRecord,
  RiskAssessmentRecord,
  TrainSnapshotRecord
} from "../models/backend.js";

export interface JourneyRepository {
  /** Creates a new journey atomically; throws ConflictError (409) if journeyId exists. */
  create(record: JourneyRecord): Promise<JourneyRecord>;
  /** Saves/updates an existing journey record (used during reassessment). */
  save(record: JourneyRecord): Promise<JourneyRecord>;
  getById(journeyId: string): Promise<JourneyRecord | null>;
  listByUserId(userId: string): Promise<JourneyRecord[]>;
  listActive(limit?: number): Promise<JourneyRecord[]>;
}

export interface TrainSnapshotRepository {
  save(record: TrainSnapshotRecord): Promise<void>;
  getLatest(trainKey: string): Promise<TrainSnapshotRecord | null>;
}

export interface RiskAssessmentRepository {
  save(record: RiskAssessmentRecord): Promise<void>;
  getLatestByJourneyId(journeyId: string): Promise<RiskAssessmentRecord | null>;
  listByJourneyId(journeyId: string, limit?: number): Promise<RiskAssessmentRecord[]>;
}

export interface SaveAlertResult {
  created: boolean;
  existing?: AlertRecord;
}

export interface AlertRepository {
  /**
   * Atomically creates a deduplication marker and PENDING alert record.
   * If a marker already exists for the same deduplicationKey, returns { created: false, existing }
   * so callers can decide whether to suppress (SENT/LOGGED_LOCAL) or retry (FAILED/PENDING).
   */
  saveIfNotDuplicate(record: AlertRecord): Promise<SaveAlertResult>;
  /**
   * Atomically claims an alert for delivery using a conditional lease transition.
   * Succeeds when status is PENDING/FAILED, or SENDING with an expired lease,
   * and deliveryAttempts < maxAttempts. Returns updated record or null if not claimable.
   */
  claimForDelivery(
    journeyId: string,
    alertSortKey: string,
    leaseToken: string,
    nowIso: string,
    leaseExpiresAt: string,
    maxAttempts: number
  ): Promise<AlertRecord | null>;
  /**
   * Conditionally updates delivery status only if the caller still owns the active leaseToken.
   */
  completeDelivery(
    journeyId: string,
    alertSortKey: string,
    leaseToken: string,
    status: AlertDeliveryStatus,
    lastError?: string
  ): Promise<boolean>;
  listByJourneyId(journeyId: string, limit?: number): Promise<AlertRecord[]>;
  existsByDeduplicationKey(deduplicationKey: string): Promise<boolean>;
}
