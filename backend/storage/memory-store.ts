import type { ISOTimestamp } from '../../shared/src/contracts.ts';
import { parseIsoTimestampMs } from '../shared/time.ts';
import type {
  FogModeStore,
  RiskAssessmentRecord,
  StoredAlertRecord,
  StoredJourneyRecord,
  TrainSnapshotRecord,
} from './types.ts';

/**
 * Deterministic in-memory implementation of `FogModeStore` for local development
 * and automated unit/integration tests.
 */
export class InMemoryFogModeStore implements FogModeStore {
  private readonly journeys = new Map<string, StoredJourneyRecord>();
  private readonly snapshots = new Map<string, TrainSnapshotRecord[]>();
  private readonly assessments = new Map<string, RiskAssessmentRecord[]>();
  private readonly alerts = new Map<string, StoredAlertRecord[]>();

  public async putJourney(record: StoredJourneyRecord): Promise<void> {
    this.journeys.set(record.journeyId, structuredClone(record));
  }

  public async getJourney(journeyId: string): Promise<StoredJourneyRecord | null> {
    const found = this.journeys.get(journeyId);
    return found ? structuredClone(found) : null;
  }

  public async listJourneysByUser(userId: string): Promise<StoredJourneyRecord[]> {
    return Array.from(this.journeys.values())
      .filter((j) => j.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((j) => structuredClone(j));
  }

  public async listActiveJourneys(): Promise<StoredJourneyRecord[]> {
    return Array.from(this.journeys.values())
      .filter((j) => j.status === 'active')
      .map((j) => structuredClone(j));
  }

  public async putTrainSnapshot(record: TrainSnapshotRecord): Promise<void> {
    const existing = this.snapshots.get(record.trainKey) ?? [];
    existing.push(structuredClone(record));
    existing.sort((a, b) => a.observedAt.localeCompare(b.observedAt));
    this.snapshots.set(record.trainKey, existing);
  }

  public async getLatestTrainSnapshot(
    trainKey: string,
  ): Promise<TrainSnapshotRecord | null> {
    const nowEpoch = Math.floor(Date.now() / 1000);
    const list = (this.snapshots.get(trainKey) ?? []).filter(
      (s) => s.expiresAt > nowEpoch,
    );
    if (list.length === 0) return null;
    return structuredClone(list[list.length - 1]);
  }

  public async putRiskAssessment(record: RiskAssessmentRecord): Promise<void> {
    const existing = this.assessments.get(record.journeyId) ?? [];
    existing.push(structuredClone(record));
    existing.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    this.assessments.set(record.journeyId, existing);
  }

  public async getLatestRiskAssessment(
    journeyId: string,
  ): Promise<RiskAssessmentRecord | null> {
    const list = this.assessments.get(journeyId) ?? [];
    if (list.length === 0) return null;
    return structuredClone(list[list.length - 1]);
  }

  public async listRiskAssessments(
    journeyId: string,
  ): Promise<RiskAssessmentRecord[]> {
    return (this.assessments.get(journeyId) ?? [])
      .slice()
      .reverse()
      .map((a) => structuredClone(a));
  }

  public async putAlert(record: StoredAlertRecord): Promise<void> {
    const existing = this.alerts.get(record.journeyId) ?? [];
    existing.push(structuredClone(record));
    existing.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    this.alerts.set(record.journeyId, existing);
  }

  public async listAlerts(journeyId: string): Promise<StoredAlertRecord[]> {
    return (this.alerts.get(journeyId) ?? [])
      .slice()
      .reverse()
      .map((a) => structuredClone(a));
  }

  public async findRecentAlertByDeduplicationKey(
    journeyId: string,
    deduplicationKey: string,
    sinceIso: ISOTimestamp,
  ): Promise<StoredAlertRecord | null> {
    const list = this.alerts.get(journeyId) ?? [];
    const sinceMs = parseIsoTimestampMs(sinceIso);
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const item = list[i];
      const createdMs = parseIsoTimestampMs(item.createdAt);
      const isRecent =
        sinceMs !== null && createdMs !== null
          ? createdMs >= sinceMs
          : item.createdAt >= sinceIso;

      if (
        item.deduplicationKey === deduplicationKey &&
        isRecent &&
        item.deliveryStatus !== 'failed'
      ) {
        return structuredClone(item);
      }
    }
    return null;
  }
}
