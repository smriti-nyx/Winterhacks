import { it, expect } from "vitest";
import { createContainer } from "../src/container.js";
import { loadConfig } from "../src/config/env.js";

it("ranks alternatives from the more urgent second transfer, keeping both gross windows", async () => {
  const now = () => new Date("2026-12-19T09:00:00Z");
  const app = createContainer({ now, config: loadConfig({
    PERSISTENCE_MODE: "memory", TRAIN_DATA_PROVIDER: "simulator", NOTIFICATION_MODE: "local"
  }) });
  const legs = [
    ["NDLS", "KOTA", "10:00", "11:00"],
    ["KOTA", "BCT", "11:23", "14:00"],
    ["BCT", "PUNE", "14:10", "16:00"]
  ].map(([origin, destination, start, end], i) => ({
    legId: "leg-" + i, trainNumber: String(12001+i),
    originStation: origin!, destinationStation: destination!,
    scheduledDeparture: "2026-12-19T" + start + ":00Z",
    scheduledArrival: "2026-12-19T" + end + ":00Z"
  }));
  const journeyId = "two-transfers";
  await app.services.journeys.createJourney({
    journeyId, userId: "test", legs, status: "active", scenario: "on_time",
    notificationPreferences: { snsEnabled: false, minRiskLevel: "HIGH" },
    transfers: ["KOTA","BCT"].map((stationCode,i) => ({
      transferId: "t"+i, stationCode, fromLegId: "leg-"+i, toLegId: "leg-"+(i+1), minimumRequiredMinutes: 15
    }))
  }, "test");
  const result = await app.services.assessments.assessJourney(journeyId);
  const { journey } = await app.services.journeys.getJourneyRecord(journeyId);
  expect(journey.transfers.map(t => t.effectiveBufferMinutes)).toEqual([23,10]);
  expect(result.assessment.transferRisks.map(t => t.riskLevel)).toEqual(["MEDIUM","CRITICAL"]);
  expect(result.recoveryOptions).toHaveLength(3);
  for (const option of result.recoveryOptions) {
    expect(option.legs[0]?.originStation).toBe("BCT");
    expect(option.legs[0]?.destinationStation).toBe("PUNE");
  }
});

async function kotaDemo() {
  const app = createContainer({
    now: () => new Date("2026-12-20T00:00:00Z"),
    config: loadConfig({ PERSISTENCE_MODE: "memory", TRAIN_DATA_PROVIDER: "simulator", NOTIFICATION_MODE: "local" })
  });
  const journeyId = "release-kota";
  const legs = [
    ["12301","NDLS","KOTA","07:00","11:00"],
    ["12004","KOTA","BCT","11:45","18:00"]
  ] as const;
  await app.services.journeys.createJourney({
    journeyId, userId: "demo", status: "active", scenario: "on_time",
    legs: legs.map(([trainNumber,originStation,destinationStation,start,end],i) => ({
      legId: "leg-"+i, trainNumber, originStation, destinationStation,
      scheduledDeparture: new Date("2026-12-22T"+start+":00+05:30").toISOString(),
      scheduledArrival: new Date("2026-12-22T"+end+":00+05:30").toISOString()
    })),
    transfers: [{ transferId: "kota", stationCode: "KOTA", fromLegId: "leg-0", toLegId: "leg-1", minimumRequiredMinutes: 15 }],
    notificationPreferences: { snsEnabled: false, minRiskLevel: "HIGH" }
  }, "demo");
  return async (scenario: string) => {
    const result = await app.services.assessments.assessJourney(journeyId, {scenario, forceRefresh: true, requesterUserId: "demo"});
    const {journey} = await app.services.journeys.getJourneyRecord(journeyId, "demo");
    return { ...result, journey };
  };
}

it("distinguishes walking shortfall from a train that has already left", async () => {
  const run = await kotaDemo();
  for (const [scenario, delay, window, risk] of [
    ["on_time",0,45,"LOW"], ["delayed_incoming",22,23,"MEDIUM"],
    ["sudden_delay",35,10,"CRITICAL"], ["missed_connection",55,-10,"CRITICAL"]
  ] as const) {
    const {journey,assessment} = await run(scenario);
    expect(journey.legs.map(leg => leg.delayMinutes)).toEqual([delay,0]);
    expect(journey.transfers[0]?.effectiveBufferMinutes).toBe(window);
    expect(assessment.overallRisk).toBe(risk);
  }
});

it("logs one severe alert, suppresses repeats and returns reachable simulated alternatives", async () => {
  const run = await kotaDemo();
  await run("on_time");
  const severe = await run("missed_connection");
  expect(severe.alerts).toHaveLength(1);
  expect((await run("missed_connection")).alerts).toHaveLength(0);
  expect(severe.recoveryOptions).toHaveLength(3);
  const earliest = Date.parse(severe.journey.legs[0]!.expectedArrival!) + 15*60000;
  for (const option of severe.recoveryOptions) {
    const leg = option.legs[0]!;
    expect(leg.originStation).toBe("KOTA");
    expect(leg.destinationStation).toBe("BCT");
    expect(leg.provenance.isSimulated).toBe(true);
    expect(Date.parse(leg.expectedDeparture ?? leg.scheduledDeparture)).toBeGreaterThanOrEqual(earliest);
  }
});

it("keeps outage estimates unknown and restores fresh data on recovery", async () => {
  const run = await kotaDemo();
  expect((await run("stale_data")).journey.legs[0]?.provenance.status).toBe("STALE");
  const {journey} = await run("missing_data");
  expect(journey.legs[0]?.provenance.status).toBe("MISSING");
  expect(journey.legs[0]?.expectedArrival).toBeNull();
  expect(journey.legs[0]?.delayMinutes).toBeNull();
  expect(journey.transfers[0]?.effectiveBufferMinutes).toBeNull();
  const fresh = await run("on_time");
  expect(fresh.assessment.overallRisk).toBe("LOW");
  expect(fresh.journey.transfers[0]?.effectiveBufferMinutes).toBe(45);
});
