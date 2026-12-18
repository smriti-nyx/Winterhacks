import type {
  AlertRecord,
  JourneyRecord,
  RiskAssessmentRecord,
  TrainSnapshotRecord
} from "../models/backend.js";
import type {
  AlertRepository,
  JourneyRepository,
  RiskAssessmentRepository,
  TrainSnapshotRepository
} from "./interfaces.js";

export class InMemoryJourneyRepository implements JourneyRepository {
  private readonly store = new Map<string, JourneyRecord>();

  async save(record: JourneyRecord): Promise<JourneyRecord> {
    const clone = structuredClone(record);
    this.store.set(clone.journeyId, clone);
    return structuredClone(clone);
  }

  async getById(journeyId: string): Promise<JourneyRecord | null> {
    const found = this.store.get(journeyId);
    return found ? structuredClone(found) : null;
  }

  async listByUserId(userId: string): Promise<JourneyRecord[]> {
    return Array.from(this.store.values())
      .filter((record) => record.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((record) => structuredClone(record));
  }

  async listActive(): Promise<JourneyRecord[]> {
    return Array.from(this.store.values())
      .filter((record) => record.status === "active")
      .map((record) => structuredClone(record));
  }
}

export class InMemoryTrainSnapshotRepository implements TrainSnapshotRepository {
  private readonly store = new Map<string, TrainSnapshotRecord[]>();

  async save(record: TrainSnapshotRecord): Promise<void> {
    const list = this.store.get(record.trainKey) ?? [];
    list.push(structuredClone(record));
    list.sort((a, b) => b.observedAt.localeCompare(a.observedAt));
    this.store.set(record.trainKey, list);
  }

  async getLatest(trainKey: string): Promise<TrainSnapshotRecord | null> {
    const list = this.store.get(trainKey);
    if (!list || list.length === 0) return null;
    const latest = list[0];
    return latest ? structuredClone(latest) : null;
  }
}

export class InMemoryRiskAssessmentRepository implements RiskAssessmentRepository {
  private readonly store = new Map<string, RiskAssessmentRecord[]>();

  async save(record: RiskAssessmentRecord): Promise<void> {
    const list = this.store.get(record.journeyId) ?? [];
    list.push(structuredClone(record));
    list.sort((a, b) => b.assessmentSortKey.localeCompare(a.assessmentSortKey));
    this.store.set(record.journeyId, list);
  }

  async getLatestByJourneyId(journeyId: string): Promise<RiskAssessmentRecord | null> {
    const list = await this.listByJourneyId(journeyId, 1);
    return list[0] ?? null;
  }

  async listByJourneyId(journeyId: string, limit = 20): Promise<RiskAssessmentRecord[]> {
    const list = this.store.get(journeyId) ?? [];
    return list.slice(0, limit).map((record) => structuredClone(record));
  }
}

export class InMemoryAlertRepository implements AlertRepository {
  private readonly byJourney = new Map<string, AlertRecord[]>();
  private readonly dedupKeys = new Set<string>();

  async saveIfNotDuplicate(record: AlertRecord): Promise<boolean> {
    if (this.dedupKeys.has(record.deduplicationKey)) {
      return false;
    }
    this.dedupKeys.add(record.deduplicationKey);
    const list = this.byJourney.get(record.journeyId) ?? [];
    list.push(structuredClone(record));
    list.sort((a, b) => b.alertSortKey.localeCompare(a.alertSortKey));
    this.byJourney.set(record.journeyId, list);
    return true;
  }

  async listByJourneyId(journeyId: string, limit = 50): Promise<AlertRecord[]> {
    const list = this.byJourney.get(journeyId) ?? [];
    return list.slice(0, limit).map((record) => structuredClone(record));
  }

  async existsByDeduplicationKey(deduplicationKey: string): Promise<boolean> {
    return this.dedupKeys.has(deduplicationKey);
  }
}
