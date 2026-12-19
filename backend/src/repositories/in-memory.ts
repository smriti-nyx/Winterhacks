import type {
  AlertDeliveryStatus,
  AlertRecord,
  JourneyRecord,
  RiskAssessmentRecord,
  TrainSnapshotRecord
} from "../models/backend.js";
import { ConflictError } from "../utils/errors.js";
import type {
  AlertRepository,
  JourneyRepository,
  RiskAssessmentRepository,
  SaveAlertResult,
  TrainSnapshotRepository
} from "./interfaces.js";

export class InMemoryJourneyRepository implements JourneyRepository {
  private readonly store = new Map<string, JourneyRecord>();

  async create(record: JourneyRecord): Promise<JourneyRecord> {
    if (this.store.has(record.journeyId)) {
      throw new ConflictError(
        `Journey already exists: ${record.journeyId}`,
        "JOURNEY_ALREADY_EXISTS"
      );
    }
    const clone = structuredClone(record);
    this.store.set(clone.journeyId, clone);
    return structuredClone(clone);
  }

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

  async listActive(limit?: number): Promise<JourneyRecord[]> {
    const active = Array.from(this.store.values())
      .filter((record) => record.status === "active")
      .sort((a, b) => {
        const lastA = a.lastMonitoredAt ?? "";
        const lastB = b.lastMonitoredAt ?? "";
        if (lastA !== lastB) return lastA.localeCompare(lastB);
        return a.createdAt.localeCompare(b.createdAt);
      });
    const sliced = limit !== undefined ? active.slice(0, limit) : active;
    return sliced.map((record) => structuredClone(record));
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
  private readonly byDedupKey = new Map<string, AlertRecord>();

  async saveIfNotDuplicate(record: AlertRecord): Promise<SaveAlertResult> {
    const existing = this.byDedupKey.get(record.deduplicationKey);
    if (existing) {
      return { created: false, existing: structuredClone(existing) };
    }
    const normalized: AlertRecord = structuredClone({
      ...record,
      alertSortKey: record.alertSortKey.startsWith("ALERT#")
        ? record.alertSortKey
        : `ALERT#${record.alertSortKey}`
    });
    this.byDedupKey.set(normalized.deduplicationKey, normalized);
    const list = this.byJourney.get(normalized.journeyId) ?? [];
    list.push(normalized);
    list.sort((a, b) => b.alertSortKey.localeCompare(a.alertSortKey));
    this.byJourney.set(normalized.journeyId, list);
    return { created: true };
  }

  async claimForDelivery(
    journeyId: string,
    alertSortKey: string,
    leaseToken: string,
    nowIso: string,
    leaseExpiresAt: string,
    maxAttempts: number
  ): Promise<AlertRecord | null> {
    const list = this.byJourney.get(journeyId) ?? [];
    const target = list.find((item) => item.alertSortKey === alertSortKey);
    if (!target) return null;

    const attempts = target.deliveryAttempts ?? 0;
    if (attempts >= maxAttempts) return null;

    const isRetryableStatus =
      target.deliveryStatus === "PENDING" || target.deliveryStatus === "FAILED";
    const isExpiredLease =
      target.deliveryStatus === "SENDING" &&
      Boolean(target.leaseExpiresAt && target.leaseExpiresAt <= nowIso);

    if (!isRetryableStatus && !isExpiredLease) {
      return null;
    }

    target.deliveryStatus = "SENDING";
    target.deliveryAttempts = attempts + 1;
    target.leaseToken = leaseToken;
    target.leaseExpiresAt = leaseExpiresAt;
    return structuredClone(target);
  }

  async completeDelivery(
    journeyId: string,
    alertSortKey: string,
    leaseToken: string,
    status: AlertDeliveryStatus,
    lastError?: string
  ): Promise<boolean> {
    const list = this.byJourney.get(journeyId) ?? [];
    const target = list.find((item) => item.alertSortKey === alertSortKey);
    if (!target) return false;
    if (target.deliveryStatus !== "SENDING" || target.leaseToken !== leaseToken) {
      return false;
    }

    target.deliveryStatus = status;
    delete target.leaseToken;
    delete target.leaseExpiresAt;
    if (lastError !== undefined) {
      target.lastError = lastError;
    } else {
      delete target.lastError;
    }
    return true;
  }

  async listByJourneyId(journeyId: string, limit = 50): Promise<AlertRecord[]> {
    const list = this.byJourney.get(journeyId) ?? [];
    return list.slice(0, limit).map((record) => structuredClone(record));
  }

  async existsByDeduplicationKey(deduplicationKey: string): Promise<boolean> {
    return this.byDedupKey.has(deduplicationKey);
  }
}
