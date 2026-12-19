import type { APIGatewayProxyEvent } from "aws-lambda";
import { describe, expect, it, vi } from "vitest";
import type { Journey, RiskAssessment } from "@winterhacks/shared/contracts";
import { loadConfig } from "../src/config/env.js";
import { createContainer } from "../src/container.js";
import { createCreateJourneyHandler } from "../src/handlers/create-journey.js";
import type { NotificationPublisher } from "../src/notifications/interfaces.js";
import { InMemoryAlertRepository } from "../src/repositories/in-memory.js";
import type { RiskEnginePort } from "../src/risk-engine/port.js";
import { AlertService } from "../src/services/alert-service.js";
import { createLogger } from "../src/utils/logger.js";

function makeEvent(body: unknown): APIGatewayProxyEvent {
  return {
    body: JSON.stringify(body),
    headers: {},
    multiValueHeaders: {},
    httpMethod: "POST",
    isBase64Encoded: false,
    path: "/journeys",
    pathParameters: null,
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    stageVariables: null,
    resource: "/journeys",
    requestContext: {} as APIGatewayProxyEvent["requestContext"]
  };
}

const BASE_TWO_LEG = {
  journeyId: "def-01",
  status: "active" as const,
  notificationPreferences: { snsEnabled: true, minRiskLevel: "HIGH" as const },
  legs: [
    {
      legId: "leg-1",
      trainNumber: "12301",
      originStation: "CNB",
      destinationStation: "NDLS",
      scheduledDeparture: "2026-12-19T08:00:00Z",
      scheduledArrival: "2026-12-19T11:00:00Z"
    },
    {
      legId: "leg-2",
      trainNumber: "12004",
      originStation: "NDLS",
      destinationStation: "CDG",
      scheduledDeparture: "2026-12-19T11:30:00Z",
      scheduledArrival: "2026-12-19T14:30:00Z"
    }
  ],
  transfers: [
    {
      transferId: "tr-1",
      stationCode: "NDLS",
      fromLegId: "leg-1",
      toLegId: "leg-2",
      minimumRequiredMinutes: 15
    }
  ]
};

describe("Reproduced defects regression suite", () => {
  it("Defect 3: prevents concurrent duplicate SNS sends via conditional lease, recovers expired lease, and bounds retries", async () => {
    let nowMs = Date.parse("2026-12-19T10:00:00Z");
    const alerts = new InMemoryAlertRepository();
    let releasePublish!: () => void;
    const publishGate = new Promise<void>((resolve) => {
      releasePublish = resolve;
    });
    const publish = vi.fn<NotificationPublisher["publish"]>(async () => {
      await publishGate;
      return "SENT";
    });

    const service = new AlertService(
      alerts,
      { publish },
      30,
      createLogger("test", true),
      () => new Date(nowMs),
      { leaseDurationMs: 60_000, maxDeliveryAttempts: 2 }
    );

    const journeyRecord = {
      journeyId: "conc-1",
      userId: "u1",
      status: "active" as const,
      notificationPreferences: { snsEnabled: true, minRiskLevel: "HIGH" as const },
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
      journey: {
        journeyId: "conc-1",
        legs: [],
        transfers: [],
        createdAt: new Date(nowMs).toISOString(),
        updatedAt: new Date(nowMs).toISOString()
      }
    };

    const assessment: RiskAssessment = {
      journeyId: "conc-1",
      overallRisk: "HIGH",
      confidence: 0.75,
      transferRisks: [{ transferId: "tr-1", riskLevel: "HIGH", missProbability: 0.7, reason: "Tight" }],
      provenance: { source: "sim", status: "SIMULATED", isSimulated: true, fetchedAt: new Date(nowMs).toISOString() },
      assessedAt: new Date(nowMs).toISOString()
    };

    const p1 = service.evaluateAndDispatch(journeyRecord, null, assessment);
    const p2 = service.evaluateAndDispatch(journeyRecord, null, assessment);
    // Allow microtasks to attempt concurrent claims before releasing SNS call.
    await new Promise((r) => setTimeout(r, 10));
    releasePublish();
    await Promise.all([p1, p2]);

    expect(publish).toHaveBeenCalledTimes(1);
    const saved = await alerts.listByJourneyId("conc-1");
    expect(saved).toHaveLength(1);
    expect(saved[0]?.deliveryStatus).toBe("SENT");
    expect(saved[0]?.deliveryAttempts).toBe(1);

    // Expired SENDING lease recovery + bounded retry exhaustion check.
    const alerts2 = new InMemoryAlertRepository();
    const failPublish = vi.fn<NotificationPublisher["publish"]>().mockResolvedValue("FAILED");
    const service2 = new AlertService(
      alerts2,
      { publish: failPublish },
      30,
      createLogger("test", true),
      () => new Date(nowMs),
      { leaseDurationMs: 1_000, maxDeliveryAttempts: 2 }
    );

    await alerts2.saveIfNotDuplicate({
      journeyId: "conc-2",
      alertSortKey: "ALERT#2026-12-19T10:00:00.000Z#alt-exp",
      alertId: "alt-exp",
      deduplicationKey: "conc-2:NONE->HIGH:w1",
      deliveryStatus: "SENDING",
      deliveryAttempts: 1,
      leaseToken: "stale-token",
      leaseExpiresAt: new Date(nowMs - 5_000).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
      alert: {
        alertId: "alt-exp",
        journeyId: "conc-2",
        severity: "HIGH",
        title: "Stuck alert",
        message: "Lease expired",
        createdAt: new Date(nowMs).toISOString(),
        acknowledged: false
      }
    });

    // New caller recovers the expired lease; old owner's late status update must return false.
    const recovered = await alerts2.claimForDelivery(
      "conc-2",
      "ALERT#2026-12-19T10:00:00.000Z#alt-exp",
      "new-token",
      new Date(nowMs).toISOString(),
      new Date(nowMs + 60_000).toISOString(),
      3
    );
    expect(recovered?.leaseToken).toBe("new-token");
    expect(recovered?.deliveryAttempts).toBe(2);
    expect(
      await alerts2.completeDelivery(
        "conc-2",
        "ALERT#2026-12-19T10:00:00.000Z#alt-exp",
        "stale-token",
        "SENT"
      )
    ).toBe(false);
    expect(
      await alerts2.completeDelivery(
        "conc-2",
        "ALERT#2026-12-19T10:00:00.000Z#alt-exp",
        "new-token",
        "SENT"
      )
    ).toBe(true);

    // Reset to expired SENDING to verify recovery & maxDeliveryAttempts = 2 stops 3rd send.
    await alerts2.saveIfNotDuplicate({
      journeyId: "conc-3",
      alertSortKey: "ALERT#2026-12-19T10:00:00.000Z#alt-max",
      alertId: "alt-max",
      deduplicationKey: "conc-3:NONE->HIGH:w1",
      deliveryStatus: "FAILED",
      deliveryAttempts: 1,
      createdAt: new Date(nowMs).toISOString(),
      alert: {
        alertId: "alt-max",
        journeyId: "conc-3",
        severity: "HIGH",
        title: "Retry alert",
        message: "Retry once",
        createdAt: new Date(nowMs).toISOString(),
        acknowledged: false
      }
    });

    const j3 = { ...journeyRecord, journeyId: "conc-3" };
    const a3 = { ...assessment, journeyId: "conc-3" };
    await service2.evaluateAndDispatch(j3, a3, a3); // attempt 2 -> FAILED (max reached)
    await service2.evaluateAndDispatch(j3, a3, a3); // blocked by maxDeliveryAttempts=2
    expect(failPublish).toHaveBeenCalledTimes(1);
    const saved3 = await alerts2.listByJourneyId("conc-3");
    expect(saved3[0]?.deliveryAttempts).toBe(2);
    expect(saved3[0]?.deliveryStatus).toBe("FAILED");
  });

  it("Defect 4: rotates 3 active journeys fairly with batch size 2 across consecutive cycles", async () => {
    let nowMs = Date.parse("2026-12-19T06:00:00Z");
    const assessedOrder: string[] = [];
    const spyEngine: RiskEnginePort = {
      engineKind: "external",
      assessJourney: vi.fn(async (journey: Journey): Promise<RiskAssessment> => {
        assessedOrder.push(journey.journeyId);
        return {
          journeyId: journey.journeyId,
          overallRisk: "LOW",
          confidence: 0.8,
          transferRisks: [],
          provenance: { source: "ext", status: "SIMULATED", isSimulated: true, fetchedAt: new Date(nowMs).toISOString() },
          assessedAt: new Date(nowMs).toISOString()
        };
      }),
      rankRecoveryOptions: vi.fn(async () => [])
    };

    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        AUTH_MODE: "local",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "local",
        MONITOR_MAX_BATCH_SIZE: "2"
      }),
      logger: createLogger("test", true),
      riskEngine: spyEngine,
      now: () => new Date(nowMs)
    });

    for (const id of ["fair-1", "fair-2", "fair-3"]) {
      await container.services.journeys.createJourney(
        {
          journeyId: id,
          status: "active",
          notificationPreferences: { snsEnabled: false, minRiskLevel: "HIGH" },
          legs: [
            {
              legId: "l1",
              trainNumber: "12301",
              originStation: "CNB",
              destinationStation: "NDLS",
              scheduledDeparture: "2026-12-19T12:00:00Z",
              scheduledArrival: "2026-12-19T15:00:00Z"
            }
          ],
          transfers: []
        },
        "local-dev-user"
      );
      nowMs += 1000;
    }

    await container.services.monitor.runMonitoringCycle();
    expect(assessedOrder.slice(0, 2)).toEqual(["fair-1", "fair-2"]);

    nowMs += 60_000;
    await container.services.monitor.runMonitoringCycle();
    expect(assessedOrder.slice(2, 4)).toEqual(["fair-3", "fair-1"]);
    expect(new Set(assessedOrder)).toEqual(new Set(["fair-1", "fair-2", "fair-3"]));
  });

  it("Defect 5: calculates updated transfer buffers BEFORE invoking the risk engine", async () => {
    const receivedBuffers: Array<number | null> = [];
    const externalEngine: RiskEnginePort = {
      engineKind: "external",
      assessJourney: vi.fn(async (journey: Journey): Promise<RiskAssessment> => {
        receivedBuffers.push(journey.transfers[0]?.effectiveBufferMinutes ?? null);
        return {
          journeyId: journey.journeyId,
          overallRisk: "LOW",
          confidence: 0.9,
          transferRisks: [
            {
              transferId: "tr-1",
              riskLevel: "LOW",
              missProbability: 0.1,
              reason: "External check"
            }
          ],
          provenance: { source: "external", status: "SIMULATED", isSimulated: true, fetchedAt: "2026-12-19T07:00:00Z" },
          assessedAt: "2026-12-19T07:00:00Z"
        };
      }),
      rankRecoveryOptions: vi.fn(async () => [])
    };

    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        AUTH_MODE: "local",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "local"
      }),
      logger: createLogger("test", true),
      riskEngine: externalEngine,
      now: () => new Date("2026-12-19T07:00:00Z")
    });

    await container.services.journeys.createJourney(BASE_TWO_LEG, "local-dev-user");

    await container.services.assessments.assessJourney("def-01", {
      scenario: "delayed_incoming",
      forceRefresh: true
    });
    await container.services.assessments.assessJourney("def-01", {
      scenario: "on_time",
      forceRefresh: true
    });

    expect(receivedBuffers).toEqual([8, 30]);
  });

  it("Defect 6: ignores client-supplied LIVE provenance and telemetry on journey creation", async () => {
    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        AUTH_MODE: "local",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "local"
      }),
      logger: createLogger("test", true),
      now: () => new Date("2026-12-19T07:00:00Z")
    });

    const createRes = await createCreateJourneyHandler(container)(
      makeEvent({
        ...BASE_TWO_LEG,
        legs: [
          {
            ...BASE_TWO_LEG.legs[0],
            expectedDeparture: "2026-12-19T08:00:00Z",
            expectedArrival: "2026-12-19T11:00:00Z",
            delayMinutes: 0,
            provenance: {
              source: "spoofed-live-feed",
              status: "LIVE",
              isSimulated: false,
              fetchedAt: "2026-12-19T07:00:00Z"
            }
          },
          BASE_TWO_LEG.legs[1]
        ],
        transfers: [
          {
            ...BASE_TWO_LEG.transfers[0],
            effectiveBufferMinutes: 99,
            riskLevel: "CRITICAL"
          }
        ]
      })
    );

    expect(createRes.statusCode).toBe(201);
    const created = JSON.parse(createRes.body) as Journey;
    expect(created.legs[0]?.provenance.status).not.toBe("LIVE");
    expect(created.legs[0]?.provenance.isSimulated).toBe(true);
    expect(created.legs[0]?.provenance.source).toBe("fog-mode-initial-schedule");
    expect(created.legs[0]?.expectedDeparture).toBeNull();
    expect(created.legs[0]?.expectedArrival).toBeNull();
    expect(created.legs[0]?.delayMinutes).toBeNull();
    expect(created.transfers[0]?.effectiveBufferMinutes).toBeNull();
    expect(created.transfers[0]?.riskLevel).toBe("LOW");
  });

  it("Defect 7: downgrades recovery risk and assessment confidence for STALE incoming telemetry", async () => {
    const now = new Date("2026-12-19T09:00:00Z");
    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        AUTH_MODE: "local",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "local"
      }),
      logger: createLogger("test", true),
      now: () => now
    });

    await container.services.journeys.createJourney(BASE_TWO_LEG, "local-dev-user");
    const record = await container.services.journeys.getJourneyRecord("def-01");
    await container.services.journeys.saveJourney({
      ...record,
      journey: {
        ...record.journey,
        legs: [
          {
            ...record.journey.legs[0]!,
            expectedArrival: "2026-12-19T11:05:00Z",
            provenance: {
              source: "sim",
              status: "STALE",
              isSimulated: true,
              fetchedAt: now.toISOString(),
              sourceTimestamp: "2026-12-19T08:00:00Z"
            }
          },
          record.journey.legs[1]!
        ]
      }
    });

    const response = await container.services.recovery.getRecoveryResponse("def-01", "local-dev-user");
    expect(response.latestAssessment?.confidence).toBeLessThanOrEqual(0.45);
    expect(response.latestAssessment?.provenance.status).toBe("STALE");
    expect(response.recoveryOptions.length).toBeGreaterThan(0);
    for (const opt of response.recoveryOptions) {
      expect(opt.riskLevel).not.toBe("LOW");
      expect(opt.summary).toContain("stale");
    }
  });

  it("Defect 8: rejects nonconsecutive extra transfers", async () => {
    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        AUTH_MODE: "local",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "local"
      }),
      logger: createLogger("test", true)
    });

    const res = await createCreateJourneyHandler(container)(
      makeEvent({
        journeyId: "nonconsec-01",
        legs: [
          ...BASE_TWO_LEG.legs,
          {
            legId: "leg-3",
            trainNumber: "12006",
            originStation: "CDG",
            destinationStation: "ASR",
            scheduledDeparture: "2026-12-19T15:00:00Z",
            scheduledArrival: "2026-12-19T18:00:00Z"
          }
        ],
        transfers: [
          { transferId: "t1", stationCode: "NDLS", fromLegId: "leg-1", toLegId: "leg-2", minimumRequiredMinutes: 10 },
          { transferId: "t2", stationCode: "CDG", fromLegId: "leg-2", toLegId: "leg-3", minimumRequiredMinutes: 10 },
          { transferId: "t-extra", stationCode: "NDLS", fromLegId: "leg-1", toLegId: "leg-3", minimumRequiredMinutes: 10 }
        ]
      })
    );

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toContain("consecutive");
  });
});
