import { describe, expect, it, vi } from "vitest";
import type { Journey } from "@winterhacks/shared/contracts";
import { CachedTrainDataProvider } from "../src/providers/cached-provider.js";
import type { TrainDataProvider, TrainStatusQuery } from "../src/providers/interfaces.js";
import { LiveTrainDataProvider } from "../src/providers/live-provider.js";
import { SimulatedTrainDataProvider } from "../src/providers/simulated-provider.js";
import { InMemoryTrainSnapshotRepository } from "../src/repositories/in-memory.js";
import { MockRiskEngineAdapter } from "../src/risk-engine/mock-adapter.js";
import { ConfigurationError } from "../src/utils/errors.js";

const BASE_QUERY: TrainStatusQuery = {
  trainNumber: "12301",
  serviceDate: "2026-12-18",
  scheduledDeparture: "2026-12-18T17:15:00Z",
  scheduledArrival: "2026-12-18T20:20:00Z",
  originStation: "CNB",
  destinationStation: "NDLS"
};

describe("TrainDataProvider adapters & staleness handling", () => {
  it("SimulatedTrainDataProvider always marks data as simulated and never LIVE", async () => {
    const provider = new SimulatedTrainDataProvider("on_time");
    for (const scenario of [
      "on_time",
      "delayed_incoming",
      "sudden_delay",
      "missed_connection",
      "stale_data",
      "missing_data"
    ]) {
      const update = await provider.getTrainStatus({ ...BASE_QUERY, scenario });
      expect(update.provenance.isSimulated).toBe(true);
      expect(update.provenance.status).not.toBe("LIVE");
    }
  });

  it("LiveTrainDataProvider throws ConfigurationError when unconfigured instead of faking live data", async () => {
    const provider = new LiveTrainDataProvider({});
    await expect(provider.getTrainStatus(BASE_QUERY)).rejects.toBeInstanceOf(ConfigurationError);
    await expect(
      provider.findAlternatives({
        journeyId: "j1",
        originStation: "NDLS",
        destinationStation: "CDG",
        earliestDeparture: "2026-12-18T21:00:00Z"
      })
    ).rejects.toBeInstanceOf(ConfigurationError);
  });

  it("CachedTrainDataProvider serves fresh cache and falls back to STALE snapshot on upstream failure", async () => {
    let currentTime = new Date("2026-12-18T18:00:00Z");
    const repo = new InMemoryTrainSnapshotRepository();
    const delegate: TrainDataProvider = {
      providerName: "test-sim",
      isSimulated: true,
      getTrainStatus: vi.fn().mockResolvedValue({
        trainNumber: "12301",
        serviceDate: "2026-12-18",
        expectedDeparture: "2026-12-18T17:25:00Z",
        expectedArrival: "2026-12-18T20:30:00Z",
        delayMinutes: 10,
        provenance: {
          source: "test-sim",
          status: "SIMULATED",
          isSimulated: true,
          fetchedAt: currentTime.toISOString(),
          sourceTimestamp: currentTime.toISOString()
        }
      }),
      findAlternatives: vi.fn().mockResolvedValue([])
    };

    const cached = new CachedTrainDataProvider(delegate, repo, 10, 7, undefined, () => currentTime);

    // 1. Cold cache fetches from delegate
    const first = await cached.getTrainStatus(BASE_QUERY);
    expect(first.provenance.status).toBe("SIMULATED");
    expect(first.provenance.isSimulated).toBe(true);
    expect(delegate.getTrainStatus).toHaveBeenCalledTimes(1);

    // 2. Warm cache within 10 minutes serves cached snapshot without calling delegate
    currentTime = new Date("2026-12-18T18:05:00Z");
    const second = await cached.getTrainStatus(BASE_QUERY);
    expect(delegate.getTrainStatus).toHaveBeenCalledTimes(1);
    expect(second.provenance.note).toContain("cache");
    expect(second.provenance.isSimulated).toBe(true);

    // 3. Past threshold, delegate throws -> fallback returns STALE snapshot
    currentTime = new Date("2026-12-18T18:30:00Z");
    vi.mocked(delegate.getTrainStatus).mockRejectedValueOnce(new Error("Upstream timeout"));
    const fallback = await cached.getTrainStatus(BASE_QUERY);
    expect(fallback.provenance.status).toBe("STALE");
    expect(fallback.provenance.isSimulated).toBe(true);
    expect(fallback.provenance.note).toContain("Upstream provider unavailable");
  });

  it("CachedTrainDataProvider marks old sourceTimestamp responses as STALE", async () => {
    const now = new Date("2026-12-18T18:00:00Z");
    const oldTs = "2026-12-18T17:00:00Z"; // 60 minutes old
    const repo = new InMemoryTrainSnapshotRepository();
    const delegate: TrainDataProvider = {
      providerName: "test-sim",
      isSimulated: true,
      getTrainStatus: vi.fn().mockResolvedValue({
        trainNumber: "12301",
        serviceDate: "2026-12-18",
        expectedDeparture: "2026-12-18T17:15:00Z",
        expectedArrival: "2026-12-18T20:20:00Z",
        delayMinutes: 0,
        provenance: {
          source: "test-sim",
          status: "SIMULATED",
          isSimulated: true,
          fetchedAt: now.toISOString(),
          sourceTimestamp: oldTs
        }
      }),
      findAlternatives: vi.fn().mockResolvedValue([])
    };

    const cached = new CachedTrainDataProvider(delegate, repo, 10, 7, undefined, () => now);
    const res = await cached.getTrainStatus(BASE_QUERY);
    expect(res.provenance.status).toBe("STALE");
  });

  it("MockRiskEngineAdapter never classifies STALE or MISSING data as LOW risk", async () => {
    const engine = new MockRiskEngineAdapter(() => new Date("2026-12-18T18:00:00Z"));
    const baseJourney: Journey = {
      journeyId: "j-stale",
      createdAt: "2026-12-18T16:00:00Z",
      updatedAt: "2026-12-18T18:00:00Z",
      legs: [
        {
          legId: "l1",
          trainNumber: "12301",
          originStation: "CNB",
          destinationStation: "NDLS",
          scheduledDeparture: "2026-12-18T17:15:00Z",
          scheduledArrival: "2026-12-18T20:00:00Z",
          expectedDeparture: "2026-12-18T17:15:00Z",
          expectedArrival: "2026-12-18T20:00:00Z",
          delayMinutes: 0,
          provenance: {
            source: "sim",
            status: "STALE",
            isSimulated: true,
            fetchedAt: "2026-12-18T18:00:00Z",
            sourceTimestamp: "2026-12-18T17:00:00Z"
          }
        },
        {
          legId: "l2",
          trainNumber: "12004",
          originStation: "NDLS",
          destinationStation: "CDG",
          scheduledDeparture: "2026-12-18T21:00:00Z",
          scheduledArrival: "2026-12-18T23:55:00Z",
          expectedDeparture: "2026-12-18T21:00:00Z",
          expectedArrival: "2026-12-18T23:55:00Z",
          delayMinutes: 0,
          provenance: {
            source: "sim",
            status: "SIMULATED",
            isSimulated: true,
            fetchedAt: "2026-12-18T18:00:00Z"
          }
        }
      ],
      transfers: [
        {
          transferId: "t1",
          stationCode: "NDLS",
          fromLegId: "l1",
          toLegId: "l2",
          scheduledBufferMinutes: 60,
          effectiveBufferMinutes: 60,
          minimumRequiredMinutes: 15,
          riskLevel: "LOW"
        }
      ]
    };

    const staleAssessment = await engine.assessJourney(baseJourney);
    expect(staleAssessment.overallRisk).not.toBe("LOW");
    expect(staleAssessment.provenance.status).toBe("STALE");

    const missingJourney: Journey = {
      ...baseJourney,
      legs: [
        {
          ...baseJourney.legs[0]!,
          expectedArrival: null,
          delayMinutes: null,
          provenance: { ...baseJourney.legs[0]!.provenance, status: "MISSING" }
        },
        baseJourney.legs[1]!
      ]
    };
    const missingAssessment = await engine.assessJourney(missingJourney);
    expect(missingAssessment.overallRisk).toBe("HIGH");
    expect(missingAssessment.provenance.status).toBe("MISSING");
  });
});
