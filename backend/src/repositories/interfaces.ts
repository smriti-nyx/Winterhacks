import type {
  AlertRecord,
  JourneyRecord,
  RiskAssessmentRecord,
  TrainSnapshotRecord
} from "../models/backend.js";

export interface JourneyRepository {
  save(record: JourneyRecord): Promise<JourneyRecord>;
  getById(journeyId: string): Promise<JourneyRecord | null>;
  listByUserId(userId: string): Promise<JourneyRecord[]>;
  listActive(): Promise<JourneyRecord[]>;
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

export interface AlertRepository {
  /**
   * Saves an alert only if no alert with the same deduplicationKey has already been persisted.
   * Returns true if inserted, false if skipped as duplicate.
   */
  saveIfNotDuplicate(record: AlertRecord): Promise<boolean>;
  listByJourneyId(journeyId: string, limit?: number): Promise<AlertRecord[]>;
  existsByDeduplicationKey(deduplicationKey: string): Promise<boolean>;
}
