import type { JourneyLeg } from "@winterhacks/shared/contracts";
import type { TrainSnapshotRepository } from "../repositories/interfaces.js";
import type { Logger } from "../utils/logger.js";
import {
  buildTrainKey,
  type AlternativeQuery,
  type TrainDataProvider,
  type TrainStatusQuery,
  type TrainStatusUpdate
} from "./interfaces.js";

/**
 * Caching decorator backed by TrainSnapshotRepository (DynamoDB in AWS, in-memory locally).
 * Preserves the delegate's `isSimulated` flag faithfully so cached simulated data
 * is NEVER represented as live.
 */
export class CachedTrainDataProvider implements TrainDataProvider {
  public readonly providerName: string;
  public readonly isSimulated: boolean;

  constructor(
    private readonly delegate: TrainDataProvider,
    private readonly snapshots: TrainSnapshotRepository,
    private readonly staleThresholdMinutes: number,
    private readonly snapshotTtlDays: number,
    private readonly logger?: Logger,
    private readonly now: () => Date = () => new Date()
  ) {
    this.providerName = `cached(${delegate.providerName})`;
    this.isSimulated = delegate.isSimulated;
  }

  async getTrainStatus(query: TrainStatusQuery): Promise<TrainStatusUpdate> {
    const trainKey = buildTrainKey(query.serviceDate, query.trainNumber);
    const nowMs = this.now().getTime();

    if (!query.forceRefresh && !query.scenario) {
      const cached = await this.snapshots.getLatest(trainKey);
      if (cached) {
        const ageMs = nowMs - Date.parse(cached.observedAt);
        const maxFreshMs = this.staleThresholdMinutes * 60_000;
        if (ageMs >= 0 && ageMs <= maxFreshMs) {
          return {
            trainNumber: cached.trainNumber,
            serviceDate: cached.serviceDate,
            expectedDeparture: cached.expectedDeparture,
            expectedArrival: cached.expectedArrival,
            delayMinutes: cached.delayMinutes,
            provenance: {
              ...cached.provenance,
              note: cached.provenance.note
                ? `${cached.provenance.note} (served from cache)`
                : "Served from recent snapshot cache."
            }
          };
        }
      }
    }

    try {
      const fresh = await this.delegate.getTrainStatus(query);
      const observedAt = this.now().toISOString();
      const normalized = this.applyStalenessCheck(fresh, nowMs);

      await this.snapshots.save({
        trainKey,
        observedAt,
        trainNumber: normalized.trainNumber,
        serviceDate: normalized.serviceDate,
        expectedDeparture: normalized.expectedDeparture,
        expectedArrival: normalized.expectedArrival,
        delayMinutes: normalized.delayMinutes,
        provenance: normalized.provenance,
        expiresAt: Math.floor(nowMs / 1000) + this.snapshotTtlDays * 86_400
      });

      return normalized;
    } catch (error) {
      const cached = await this.snapshots.getLatest(trainKey);
      if (cached) {
        this.logger?.warn("Train provider failed; returning last cached snapshot marked STALE", {
          trainKey,
          error: error instanceof Error ? error.message : String(error)
        });
        return {
          trainNumber: cached.trainNumber,
          serviceDate: cached.serviceDate,
          expectedDeparture: cached.expectedDeparture,
          expectedArrival: cached.expectedArrival,
          delayMinutes: cached.delayMinutes,
          provenance: {
            ...cached.provenance,
            status: "STALE",
            fetchedAt: this.now().toISOString(),
            note: `Upstream provider unavailable; showing last cached snapshot from ${cached.observedAt}.`
          }
        };
      }
      throw error;
    }
  }

  async findAlternatives(query: AlternativeQuery): Promise<JourneyLeg[]> {
    return this.delegate.findAlternatives(query);
  }

  private applyStalenessCheck(update: TrainStatusUpdate, nowMs: number): TrainStatusUpdate {
    if (update.provenance.status === "MISSING") {
      return update;
    }
    const sourceTs = update.provenance.sourceTimestamp;
    if (!sourceTs) {
      return update;
    }
    const ageMinutes = (nowMs - Date.parse(sourceTs)) / 60_000;
    if (ageMinutes > this.staleThresholdMinutes && update.provenance.status !== "STALE") {
      return {
        ...update,
        provenance: {
          ...update.provenance,
          status: "STALE",
          note: `${update.provenance.note ? `${update.provenance.note} ` : ""}Marked STALE (age ${Math.round(ageMinutes)}m > threshold ${this.staleThresholdMinutes}m).`
        }
      };
    }
    return update;
  }
}
