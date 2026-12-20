import type { JourneyLeg } from "@winterhacks/shared/contracts";
import type { TrainSnapshotRecord } from "../models/backend.js";
import type { TrainSnapshotRepository } from "../repositories/interfaces.js";
import type { Logger } from "../utils/logger.js";
import {
  buildCacheKey,
  type AlternativeQuery,
  type TrainDataProvider,
  type TrainStatusQuery,
  type TrainStatusUpdate
} from "./interfaces.js";

/**
 * Caching decorator backed by TrainSnapshotRepository (DynamoDB in AWS, in-memory locally).
 * Isolates cache keys by provider mode, stations, schedule, and scenario; evaluates BOTH
 * observation age and sourceTimestamp freshness on every cache read; preserves `isSimulated`.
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

  private isSnapshotFresh(cached: TrainSnapshotRecord, nowMs: number): boolean {
    if (cached.provenance.status === "STALE" || cached.provenance.status === "MISSING") {
      return false;
    }
    if (cached.provenance.isSimulated !== this.delegate.isSimulated) {
      return false;
    }

    const maxFreshMs = this.staleThresholdMinutes * 60_000;
    const observedAgeMs = nowMs - Date.parse(cached.observedAt);
    if (!Number.isFinite(observedAgeMs) || observedAgeMs < 0 || observedAgeMs > maxFreshMs) {
      return false;
    }

    const sourceTs = cached.provenance.sourceTimestamp;
    if (sourceTs) {
      const sourceAgeMs = nowMs - Date.parse(sourceTs);
      if (!Number.isFinite(sourceAgeMs) || sourceAgeMs < 0 || sourceAgeMs > maxFreshMs) {
        return false;
      }
    }

    return true;
  }

  async getTrainStatus(query: TrainStatusQuery): Promise<TrainStatusUpdate> {
    const cacheKey = buildCacheKey(query, this.delegate.providerName, this.delegate.isSimulated);
    const nowMs = this.now().getTime();

    if (!query.forceRefresh) {
      const cached = await this.snapshots.getLatest(cacheKey);
      if (cached && this.isSnapshotFresh(cached, nowMs)) {
        return {
          trainNumber: cached.trainNumber,
          serviceDate: cached.serviceDate,
          expectedDeparture: cached.expectedDeparture,
          expectedArrival: cached.expectedArrival,
          delayMinutes: cached.delayMinutes,
          provenance: {
            ...cached.provenance,
            isSimulated: this.delegate.isSimulated,
            note: cached.provenance.note
              ? `${cached.provenance.note} (served from cache)`
              : "Served from recent snapshot cache."
          }
        };
      }
    }

    try {
      const fresh = await this.delegate.getTrainStatus(query);
      const observedAt = this.now().toISOString();
      const normalized = this.applyStalenessCheck(fresh, nowMs);

      await this.snapshots.save({
        trainKey: cacheKey,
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
      const cached = await this.snapshots.getLatest(cacheKey);
      if (cached && cached.provenance.isSimulated === this.delegate.isSimulated) {
        this.logger?.warn("Train provider failed; returning last cached snapshot marked STALE", {
          cacheKey,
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
            status: cached.provenance.status === "MISSING" ? "MISSING" : "STALE",
            isSimulated: this.delegate.isSimulated,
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
      return {
        ...update,
        provenance: {
          ...update.provenance,
          isSimulated: this.delegate.isSimulated
        }
      };
    }

    const normalizedIsSim = this.delegate.isSimulated;
    const sourceTs = update.provenance.sourceTimestamp;
    if (!sourceTs) {
      return {
        ...update,
        provenance: {
          ...update.provenance,
          isSimulated: normalizedIsSim
        }
      };
    }

    const ageMinutes = (nowMs - Date.parse(sourceTs)) / 60_000;
    if (ageMinutes > this.staleThresholdMinutes && update.provenance.status !== "STALE") {
      return {
        ...update,
        provenance: {
          ...update.provenance,
          status: "STALE",
          isSimulated: normalizedIsSim,
          note: `${update.provenance.note ? `${update.provenance.note} ` : ""}Marked STALE (age ${Math.round(ageMinutes)}m > threshold ${this.staleThresholdMinutes}m).`
        }
      };
    }
    return {
      ...update,
      provenance: {
        ...update.provenance,
        isSimulated: normalizedIsSim
      }
    };
  }
}
