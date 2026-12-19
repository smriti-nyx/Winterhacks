import type { APIGatewayProxyEvent } from "aws-lambda";
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it, vi } from "vitest";
import type { Journey, JourneyLeg, RiskAssessment } from "@winterhacks/shared/contracts";
import { loadConfig } from "../src/config/env.js";
import { createContainer } from "../src/container.js";
import { createAssessJourneyHandler } from "../src/handlers/assess-journey.js";
import { createCreateJourneyHandler } from "../src/handlers/create-journey.js";
import { createGetJourneyHandler } from "../src/handlers/get-journey.js";
import { createGetRecoveryHandler } from "../src/handlers/get-recovery.js";
import { createHealthHandler } from "../src/handlers/health.js";
import type { NotificationPublisher } from "../src/notifications/interfaces.js";
import { CachedTrainDataProvider } from "../src/providers/cached-provider.js";
import { buildCacheKey, type TrainDataProvider, type TrainStatusQuery } from "../src/providers/interfaces.js";
import { SimulatedTrainDataProvider } from "../src/providers/simulated-provider.js";
import { DynamoJourneyRepository } from "../src/repositories/dynamodb.js";
import { InMemoryTrainSnapshotRepository } from "../src/repositories/in-memory.js";
import { MockRiskEngineAdapter } from "../src/risk-engine/mock-adapter.js";
import { createLogger } from "../src/utils/logger.js";
import { ConflictError, ValidationError } from "../src/utils/errors.js";

function makeEvent(overrides: Partial<APIGatewayProxyEvent> = {}): APIGatewayProxyEvent {
  return {
    body: null,
    headers: {},
    multiValueHeaders: {},
    httpMethod: "GET",
    isBase64Encoded: false,
    path: "/",
    pathParameters: null,
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    stageVariables: null,
    resource: "/",
    requestContext: {} as APIGatewayProxyEvent["requestContext"],
    ...overrides
  };
}

function makeAuthEvent(
  sub: string,
  overrides: Partial<APIGatewayProxyEvent> = {}
): APIGatewayProxyEvent {
  return makeEvent({
    ...overrides,
    requestContext: {
      authorizer: { claims: { sub } }
    } as unknown as APIGatewayProxyEvent["requestContext"]
  });
}

const NOW_ISO = "2026-12-18T18:00:00Z";

function makeLocalContainer(envOverrides: Record<string, string> = {}, now = () => new Date(NOW_ISO)) {
  const config = loadConfig({
    PERSISTENCE_MODE: "memory",
    AUTH_MODE: "local",
    TRAIN_DATA_PROVIDER: "simulator",
    NOTIFICATION_MODE: "local",
    ...envOverrides
  });
  return createContainer({
    config,
    logger: createLogger("test", true),
    now
  });
}

const BASE_TWO_LEG_PAYLOAD = {
  journeyId: "reg-journey-01",
  userId: "spoofed-client-user",
  status: "active",
  legs: [
    {
      legId: "leg-1",
      trainNumber: "12301",
      originStation: "CNB",
      destinationStation: "NDLS",
      scheduledDeparture: "2026-12-18T17:15:00Z",
      scheduledArrival: "2026-12-18T20:20:00Z"
    },
    {
      legId: "leg-2",
      trainNumber: "12004",
      originStation: "NDLS",
      destinationStation: "CDG",
      scheduledDeparture: "2026-12-18T20:50:00Z",
      scheduledArrival: "2026-12-18T23:55:00Z"
    }
  ],
  transfers: [
    {
      transferId: "tr-1",
      stationCode: "NDLS",
      fromLegId: "leg-1",
      toLegId: "leg-2",
      scheduledBufferMinutes: 999,
      minimumRequiredMinutes: 15
    }
  ]
};

describe("Audit regression suite (F02–F11 & safeguards)", () => {
  it("F02: cloud auth fails closed (401), ignores body userId, enforces ownership (403)", async () => {
    const config = loadConfig({
      NODE_ENV: "production",
      PERSISTENCE_MODE: "memory",
      AUTH_MODE: "required",
      TRAIN_DATA_PROVIDER: "simulator",
      NOTIFICATION_MODE: "local"
    });
    const container = createContainer({
      config,
      logger: createLogger("test", true),
      now: () => new Date(NOW_ISO)
    });

    const createHandler = createCreateJourneyHandler(container);
    const getHandler = createGetJourneyHandler(container);
    const assessHandler = createAssessJourneyHandler(container);
    const recoveryHandler = createGetRecoveryHandler(container);

    const unauth = await createHandler(makeEvent({ body: JSON.stringify(BASE_TWO_LEG_PAYLOAD) }));
    expect(unauth.statusCode).toBe(401);

    const created = await createHandler(
      makeAuthEvent("alice-sub", { body: JSON.stringify(BASE_TWO_LEG_PAYLOAD) })
    );
    expect(created.statusCode).toBe(201);

    const stored = await container.repositories.journeys.getById("reg-journey-01");
    expect(stored?.userId).toBe("alice-sub");

    const otherGet = await getHandler(
      makeAuthEvent("bob-sub", { pathParameters: { journeyId: "reg-journey-01" } })
    );
    expect(otherGet.statusCode).toBe(403);

    const otherAssess = await assessHandler(
      makeAuthEvent("bob-sub", { pathParameters: { journeyId: "reg-journey-01" }, body: "{}" })
    );
    expect(otherAssess.statusCode).toBe(403);

    const otherRecovery = await recoveryHandler(
      makeAuthEvent("bob-sub", { pathParameters: { journeyId: "reg-journey-01" } })
    );
    expect(otherRecovery.statusCode).toBe(403);

    const ownerGet = await getHandler(
      makeAuthEvent("alice-sub", { pathParameters: { journeyId: "reg-journey-01" } })
    );
    expect(ownerGet.statusCode).toBe(200);
  });

  it("F03 & F10: rejects duplicate journeyId (409) and invalid creation journeyId (400)", async () => {
    const container = makeLocalContainer();
    const createHandler = createCreateJourneyHandler(container);

    const badId = await createHandler(
      makeEvent({ body: JSON.stringify({ ...BASE_TWO_LEG_PAYLOAD, journeyId: "../bad!" }) })
    );
    expect(badId.statusCode).toBe(400);

    const first = await createHandler(makeEvent({ body: JSON.stringify(BASE_TWO_LEG_PAYLOAD) }));
    expect(first.statusCode).toBe(201);

    const dup = await createHandler(makeEvent({ body: JSON.stringify(BASE_TWO_LEG_PAYLOAD) }));
    expect(dup.statusCode).toBe(409);
    expect(JSON.parse(dup.body).code).toBe("JOURNEY_ALREADY_EXISTS");

    // DynamoDB conditional create maps ConditionalCheckFailedException to ConflictError (409)
    const fakeSend = vi.fn().mockRejectedValueOnce(
      Object.assign(new Error("exists"), { name: "ConditionalCheckFailedException" })
    );
    const dynamoRepo = new DynamoJourneyRepository(
      { send: fakeSend } as unknown as DynamoDBDocumentClient,
      "FogModeJourneys-dev"
    );
    const existing = (await container.repositories.journeys.getById("reg-journey-01"))!;
    await expect(dynamoRepo.create(existing)).rejects.toBeInstanceOf(ConflictError);
  });

  it("F04: auto-derives valid transfers, recalculates buffer server-side, rejects invalid topology", async () => {
    const container = makeLocalContainer();
    const createHandler = createCreateJourneyHandler(container);

    // Server ignores client-forged scheduledBufferMinutes (999 -> 30).
    const createdRes = await createHandler(
      makeEvent({ body: JSON.stringify(BASE_TWO_LEG_PAYLOAD) })
    );
    expect(createdRes.statusCode).toBe(201);
    expect(JSON.parse(createdRes.body).transfers[0].scheduledBufferMinutes).toBe(30);

    // Auto-derives transfer when omitted for continuous consecutive legs.
    const autoRes = await createHandler(
      makeEvent({
        body: JSON.stringify({
          ...BASE_TWO_LEG_PAYLOAD,
          journeyId: "auto-transfer-01",
          transfers: []
        })
      })
    );
    expect(autoRes.statusCode).toBe(201);
    const autoJourney = JSON.parse(autoRes.body) as Journey;
    expect(autoJourney.transfers).toHaveLength(1);
    expect(autoJourney.transfers[0]?.stationCode).toBe("NDLS");
    expect(autoJourney.transfers[0]?.scheduledBufferMinutes).toBe(30);

    // Station discontinuity rejected.
    const badStation = await createHandler(
      makeEvent({
        body: JSON.stringify({
          ...BASE_TWO_LEG_PAYLOAD,
          journeyId: "bad-station",
          legs: [
            BASE_TWO_LEG_PAYLOAD.legs[0],
            { ...BASE_TWO_LEG_PAYLOAD.legs[1], originStation: "BPL" }
          ],
          transfers: []
        })
      })
    );
    expect(badStation.statusCode).toBe(400);

    // Duplicate transferId rejected.
    const dupTransfer = await createHandler(
      makeEvent({
        body: JSON.stringify({
          ...BASE_TWO_LEG_PAYLOAD,
          journeyId: "dup-tr",
          legs: [
            ...BASE_TWO_LEG_PAYLOAD.legs,
            {
              legId: "leg-3",
              trainNumber: "12006",
              originStation: "CDG",
              destinationStation: "ASR",
              scheduledDeparture: "2026-12-19T00:30:00Z",
              scheduledArrival: "2026-12-19T04:00:00Z"
            }
          ],
          transfers: [
            BASE_TWO_LEG_PAYLOAD.transfers[0],
            {
              transferId: "tr-1",
              stationCode: "CDG",
              fromLegId: "leg-2",
              toLegId: "leg-3",
              minimumRequiredMinutes: 10
            }
          ]
        })
      })
    );
    expect(dupTransfer.statusCode).toBe(400);

    // MockRiskEngineAdapter never returns LOW for multi-leg journey missing transfers.
    const engine = new MockRiskEngineAdapter(() => new Date(NOW_ISO));
    const assessment = await engine.assessJourney({ ...autoJourney, transfers: [] });
    expect(assessment.overallRisk).not.toBe("LOW");
  });

  it("F05: default delayed_incoming scenario delays ONLY leg 0 and rejects invalid scenario names", async () => {
    const container = makeLocalContainer({ SIMULATOR_SCENARIO: "delayed_incoming" });
    await createCreateJourneyHandler(container)(
      makeEvent({ body: JSON.stringify(BASE_TWO_LEG_PAYLOAD) })
    );

    const assessRes = await createAssessJourneyHandler(container)(
      makeEvent({ pathParameters: { journeyId: "reg-journey-01" }, body: "{}" })
    );
    expect(assessRes.statusCode).toBe(200);
    const journey = await container.services.journeys.getJourney("reg-journey-01");
    expect(journey.legs[0]?.delayMinutes).toBe(22);
    expect(journey.legs[1]?.delayMinutes).toBe(0);

    const invalidScenario = await createAssessJourneyHandler(container)(
      makeEvent({
        pathParameters: { journeyId: "reg-journey-01" },
        body: JSON.stringify({ scenario: "bogus_scenario" })
      })
    );
    expect(invalidScenario.statusCode).toBe(400);

    const sim = new SimulatedTrainDataProvider("on_time");
    await expect(
      sim.getTrainStatus({
        trainNumber: "12301",
        serviceDate: "2026-12-18",
        scheduledDeparture: "2026-12-18T17:15:00Z",
        scheduledArrival: "2026-12-18T20:20:00Z",
        originStation: "CNB",
        destinationStation: "NDLS",
        scenario: "unknown_mode"
      })
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("F06 & F11: isolates cache keys across scenario/station/mode and checks sourceTimestamp freshness on read", async () => {
    const baseQuery: TrainStatusQuery = {
      trainNumber: "12301",
      serviceDate: "2026-12-18",
      scheduledDeparture: "2026-12-18T17:15:00Z",
      scheduledArrival: "2026-12-18T20:20:00Z",
      originStation: "CNB",
      destinationStation: "NDLS",
      scenario: "on_time"
    };

    const kSimOnTime = buildCacheKey(baseQuery, "sim", true);
    const kSimDelayed = buildCacheKey({ ...baseQuery, scenario: "delayed_incoming" }, "sim", true);
    const kDiffStation = buildCacheKey({ ...baseQuery, destinationStation: "BPL" }, "sim", true);
    const kLive = buildCacheKey(baseQuery, "live", false);
    expect(new Set([kSimOnTime, kSimDelayed, kDiffStation, kLive]).size).toBe(4);

    // Source timestamp staleness enforced on every cache read even if observedAt is recent.
    let now = new Date("2026-12-18T18:00:00Z");
    const repo = new InMemoryTrainSnapshotRepository();
    await repo.save({
      trainKey: buildCacheKey(baseQuery, "sim", true),
      observedAt: "2026-12-18T17:59:00Z", // observed 1 min ago
      trainNumber: "12301",
      serviceDate: "2026-12-18",
      expectedDeparture: "2026-12-18T17:15:00Z",
      expectedArrival: "2026-12-18T20:20:00Z",
      delayMinutes: 0,
      provenance: {
        source: "sim",
        status: "SIMULATED",
        isSimulated: true,
        fetchedAt: "2026-12-18T17:59:00Z",
        sourceTimestamp: "2026-12-18T17:00:00Z" // source is 60 min old!
      },
      expiresAt: Math.floor(now.getTime() / 1000) + 86400
    });

    const delegate: TrainDataProvider = {
      providerName: "sim",
      isSimulated: true,
      getTrainStatus: vi.fn().mockResolvedValue({
        trainNumber: "12301",
        serviceDate: "2026-12-18",
        expectedDeparture: "2026-12-18T17:20:00Z",
        expectedArrival: "2026-12-18T20:25:00Z",
        delayMinutes: 5,
        provenance: {
          source: "sim",
          status: "SIMULATED",
          isSimulated: true,
          fetchedAt: now.toISOString(),
          sourceTimestamp: now.toISOString()
        }
      }),
      findAlternatives: vi.fn().mockResolvedValue([])
    };

    const cached = new CachedTrainDataProvider(delegate, repo, 10, 7, undefined, () => now);
    const result = await cached.getTrainStatus(baseQuery);
    expect(delegate.getTrainStatus).toHaveBeenCalledTimes(1);
    expect(result.delayMinutes).toBe(5);
  });

  it("F07: persists PENDING -> FAILED on SNS failure and retries cleanly to SENT without duplicating", async () => {
    const publish = vi
      .fn<NotificationPublisher["publish"]>()
      .mockResolvedValueOnce("FAILED")
      .mockResolvedValueOnce("SENT");

    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        AUTH_MODE: "local",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "sns",
        SNS_ALERTS_TOPIC_ARN: "arn:aws:sns:ap-south-1:123456789012:test"
      }),
      logger: createLogger("test", true),
      notificationPublisher: { publish },
      now: () => new Date(NOW_ISO)
    });

    await createCreateJourneyHandler(container)(
      makeEvent({ body: JSON.stringify({ ...BASE_TWO_LEG_PAYLOAD, scenario: "delayed_incoming" }) })
    );

    await container.services.assessments.assessJourney("reg-journey-01");
    let stored = await container.repositories.alerts.listByJourneyId("reg-journey-01");
    expect(stored).toHaveLength(1);
    expect(stored[0]?.deliveryStatus).toBe("FAILED");
    expect(stored[0]?.deliveryAttempts).toBe(1);

    // Next assessment retries the failed alert without creating a duplicate record.
    await container.services.assessments.assessJourney("reg-journey-01");
    stored = await container.repositories.alerts.listByJourneyId("reg-journey-01");
    expect(stored).toHaveLength(1);
    expect(stored[0]?.deliveryStatus).toBe("SENT");
    expect(stored[0]?.deliveryAttempts).toBe(2);
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it("F08: targets actual threatened transfer, filters infeasible/expired options, handles missing telemetry conservatively", async () => {
    const now = new Date("2026-12-18T18:00:00Z");
    const findAlternatives = vi.fn(async (query): Promise<JourneyLeg[]> => [
      {
        legId: "alt-expired",
        trainNumber: "EXP-1",
        originStation: query.originStation,
        destinationStation: query.destinationStation,
        scheduledDeparture: "2026-12-18T17:00:00Z", // expired
        scheduledArrival: "2026-12-18T23:00:00Z",
        expectedDeparture: "2026-12-18T17:00:00Z",
        expectedArrival: "2026-12-18T23:00:00Z",
        delayMinutes: 0,
        provenance: { source: "sim", status: "SIMULATED", isSimulated: true, fetchedAt: now.toISOString() }
      },
      {
        legId: "alt-wrong-origin",
        trainNumber: "BAD-1",
        originStation: "XYZ",
        destinationStation: query.destinationStation,
        scheduledDeparture: "2026-12-19T02:00:00Z",
        scheduledArrival: "2026-12-19T05:00:00Z",
        expectedDeparture: "2026-12-19T02:00:00Z",
        expectedArrival: "2026-12-19T05:00:00Z",
        delayMinutes: 0,
        provenance: { source: "sim", status: "SIMULATED", isSimulated: true, fetchedAt: now.toISOString() }
      },
      {
        legId: "alt-valid",
        trainNumber: "OK-1",
        originStation: query.originStation,
        destinationStation: query.destinationStation,
        scheduledDeparture: new Date(Date.parse(query.earliestDeparture) + 30 * 60_000).toISOString(),
        scheduledArrival: new Date(Date.parse(query.earliestDeparture) + 210 * 60_000).toISOString(),
        expectedDeparture: new Date(Date.parse(query.earliestDeparture) + 30 * 60_000).toISOString(),
        expectedArrival: new Date(Date.parse(query.earliestDeparture) + 210 * 60_000).toISOString(),
        delayMinutes: 0,
        provenance: { source: "sim", status: "SIMULATED", isSimulated: true, fetchedAt: now.toISOString() }
      }
    ]);

    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        AUTH_MODE: "local",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "local"
      }),
      logger: createLogger("test", true),
      trainDataProvider: {
        providerName: "test-sim",
        isSimulated: true,
        getTrainStatus: vi.fn(),
        findAlternatives
      },
      now: () => now
    });

    const multiLeg: Journey = {
      journeyId: "multi-1",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      legs: [
        {
          legId: "l1",
          trainNumber: "1",
          originStation: "CNB",
          destinationStation: "NDLS",
          scheduledDeparture: "2026-12-18T17:00:00Z",
          scheduledArrival: "2026-12-18T19:00:00Z",
          expectedDeparture: "2026-12-18T17:00:00Z",
          expectedArrival: "2026-12-18T19:00:00Z",
          delayMinutes: 0,
          provenance: { source: "sim", status: "SIMULATED", isSimulated: true, fetchedAt: now.toISOString() }
        },
        {
          legId: "l2",
          trainNumber: "2",
          originStation: "NDLS",
          destinationStation: "CDG",
          scheduledDeparture: "2026-12-18T19:40:00Z",
          scheduledArrival: "2026-12-18T22:00:00Z",
          expectedDeparture: "2026-12-18T19:40:00Z",
          expectedArrival: null, // missing incoming telemetry for threatened transfer 2
          delayMinutes: null,
          provenance: { source: "sim", status: "MISSING", isSimulated: true, fetchedAt: now.toISOString() }
        },
        {
          legId: "l3",
          trainNumber: "3",
          originStation: "CDG",
          destinationStation: "ASR",
          scheduledDeparture: "2026-12-18T22:25:00Z",
          scheduledArrival: "2026-12-19T01:30:00Z",
          expectedDeparture: "2026-12-18T22:25:00Z",
          expectedArrival: "2026-12-19T01:30:00Z",
          delayMinutes: 0,
          provenance: { source: "sim", status: "SIMULATED", isSimulated: true, fetchedAt: now.toISOString() }
        }
      ],
      transfers: [
        {
          transferId: "t1",
          stationCode: "NDLS",
          fromLegId: "l1",
          toLegId: "l2",
          scheduledBufferMinutes: 40,
          effectiveBufferMinutes: 40,
          minimumRequiredMinutes: 15,
          riskLevel: "LOW"
        },
        {
          transferId: "t2",
          stationCode: "CDG",
          fromLegId: "l2",
          toLegId: "l3",
          scheduledBufferMinutes: 25,
          effectiveBufferMinutes: null,
          minimumRequiredMinutes: 20,
          riskLevel: "CRITICAL"
        }
      ]
    };

    const assessment: RiskAssessment = {
      journeyId: "multi-1",
      overallRisk: "CRITICAL",
      confidence: 0.2,
      transferRisks: [
        { transferId: "t1", riskLevel: "LOW", missProbability: 0.05, reason: "Safe" },
        { transferId: "t2", riskLevel: "CRITICAL", missProbability: 0.9, reason: "Threatened" }
      ],
      provenance: { source: "sim", status: "MISSING", isSimulated: true, fetchedAt: now.toISOString() },
      assessedAt: now.toISOString()
    };

    const options = await container.services.recovery.findOptions(multiLeg, assessment);
    expect(findAlternatives).toHaveBeenCalledWith(
      expect.objectContaining({
        originStation: "CDG",
        destinationStation: "ASR",
        earliestDeparture: "2026-12-18T22:20:00.000Z" // scheduledArrival 22:00 + 20m min transfer
      })
    );
    expect(options).toHaveLength(1);
    expect(options[0]?.legs[0]?.trainNumber).toBe("OK-1");
    expect(options[0]?.riskLevel).toBe("HIGH"); // conservative due to missing incoming telemetry
  });

  it("F09: monitor marks expired active journeys completed and respects batch limits", async () => {
    const container = makeLocalContainer(
      { MONITOR_MAX_BATCH_SIZE: "2", JOURNEY_EXPIRY_GRACE_MINUTES: "30" },
      () => new Date("2026-12-19T12:00:00Z")
    );

    // Expired journey (arrival was yesterday)
    await container.services.journeys.createJourney(
      {
        journeyId: "expired-1",
        status: "active",
        notificationPreferences: { snsEnabled: true, minRiskLevel: "HIGH" },
        legs: [
          {
            legId: "l1",
            trainNumber: "100",
            originStation: "CNB",
            destinationStation: "NDLS",
            scheduledDeparture: "2026-12-18T10:00:00Z",
            scheduledArrival: "2026-12-18T13:00:00Z"
          }
        ],
        transfers: []
      },
      "local-dev-user"
    );

    // Active future journey
    await container.services.journeys.createJourney(
      {
        journeyId: "future-1",
        status: "active",
        notificationPreferences: { snsEnabled: true, minRiskLevel: "HIGH" },
        legs: [
          {
            legId: "l1",
            trainNumber: "200",
            originStation: "CNB",
            destinationStation: "NDLS",
            scheduledDeparture: "2026-12-19T14:00:00Z",
            scheduledArrival: "2026-12-19T17:00:00Z"
          }
        ],
        transfers: []
      },
      "local-dev-user"
    );

    // Extra active journey exceeding batch size 2
    await container.services.journeys.createJourney(
      {
        journeyId: "future-2",
        status: "active",
        notificationPreferences: { snsEnabled: true, minRiskLevel: "HIGH" },
        legs: [
          {
            legId: "l1",
            trainNumber: "300",
            originStation: "CNB",
            destinationStation: "NDLS",
            scheduledDeparture: "2026-12-19T15:00:00Z",
            scheduledArrival: "2026-12-19T18:00:00Z"
          }
        ],
        transfers: []
      },
      "local-dev-user"
    );

    const cycle = await container.services.monitor.runMonitoringCycle();
    expect(cycle.expiredCompleted).toBe(1);
    expect(cycle.checkedJourneys).toBe(1); // capped by MONITOR_MAX_BATCH_SIZE=2
    const expired = await container.repositories.journeys.getById("expired-1");
    expect(expired?.status).toBe("completed");
  });

  it("Safeguards: enforces body size limit (413) and honest /health connectivity reporting", async () => {
    const container = makeLocalContainer({ MAX_REQUEST_BODY_BYTES: "256" });
    const createRes = await createCreateJourneyHandler(container)(
      makeEvent({ body: JSON.stringify({ pad: "x".repeat(400) }) })
    );
    expect(createRes.statusCode).toBe(413);
    expect(JSON.parse(createRes.body).code).toBe("PAYLOAD_TOO_LARGE");

    const cloudHealthContainer = createContainer({
      config: loadConfig({
        NODE_ENV: "production",
        PERSISTENCE_MODE: "dynamodb",
        NOTIFICATION_MODE: "sns",
        SNS_ALERTS_TOPIC_ARN: "arn:aws:sns:ap-south-1:123456789012:alerts"
      }),
      logger: createLogger("test", true),
      repositories: {
        journeys: container.repositories.journeys,
        snapshots: container.repositories.snapshots,
        assessments: container.repositories.assessments,
        alerts: container.repositories.alerts
      }
    });
    const healthRes = await createHealthHandler(cloudHealthContainer)(makeEvent({ path: "/health" }));
    const health = JSON.parse(healthRes.body);
    expect(health.connectivityVerified).toBe(false);
    expect(health.checks.dynamodb).toBe("not_checked");
    expect(health.checks.sns).toBe("not_checked");
  });
});
