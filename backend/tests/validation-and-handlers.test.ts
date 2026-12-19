import type { APIGatewayProxyEvent } from "aws-lambda";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { createContainer } from "../src/container.js";
import { createAssessJourneyHandler } from "../src/handlers/assess-journey.js";
import { createCreateJourneyHandler } from "../src/handlers/create-journey.js";
import { createGetJourneyHandler } from "../src/handlers/get-journey.js";
import { createGetRecoveryHandler } from "../src/handlers/get-recovery.js";
import { createHealthHandler } from "../src/handlers/health.js";
import { createLogger } from "../src/utils/logger.js";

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

function makeTestContainer(nowIso = "2026-12-18T18:00:00Z") {
  const config = loadConfig({
    PERSISTENCE_MODE: "memory",
    TRAIN_DATA_PROVIDER: "simulator",
    NOTIFICATION_MODE: "local",
    ALLOWED_ORIGIN: "http://localhost:5173"
  });
  return createContainer({
    config,
    logger: createLogger("test", true),
    now: () => new Date(nowIso)
  });
}

const VALID_JOURNEY_PAYLOAD = {
  journeyId: "test-journey-01",
  userId: "user-1",
  status: "active",
  scenario: "delayed_incoming",
  legs: [
    {
      legId: "leg-1",
      trainNumber: "12301",
      trainName: "Rajdhani Express",
      originStation: "CNB",
      destinationStation: "NDLS",
      scheduledDeparture: "2026-12-18T17:15:00Z",
      scheduledArrival: "2026-12-18T20:20:00Z"
    },
    {
      legId: "leg-2",
      trainNumber: "12004",
      trainName: "Shatabdi Express",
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
      minimumRequiredMinutes: 15
    }
  ]
};

describe("Lambda API handlers integration", () => {
  it("GET /health reports backend modes and mock risk engine", async () => {
    const container = makeTestContainer();
    const res = await createHealthHandler(container)(makeEvent({ path: "/health" }));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe("ok");
    expect(body.persistenceMode).toBe("memory");
    expect(body.trainDataProvider).toBe("simulator");
    expect(body.riskEngine).toBe("external");
  });

  it("POST /journeys creates and GET /journeys/{id} retrieves a valid journey", async () => {
    const container = makeTestContainer();
    const createRes = await createCreateJourneyHandler(container)(
      makeEvent({
        httpMethod: "POST",
        path: "/journeys",
        body: JSON.stringify(VALID_JOURNEY_PAYLOAD)
      })
    );
    expect(createRes.statusCode).toBe(201);
    const created = JSON.parse(createRes.body);
    expect(created.journeyId).toBe("test-journey-01");
    expect(created.transfers[0].scheduledBufferMinutes).toBe(30);
    expect(created.legs[0].provenance.isSimulated).toBe(true);

    const getRes = await createGetJourneyHandler(container)(
      makeEvent({
        httpMethod: "GET",
        path: "/journeys/test-journey-01",
        pathParameters: { journeyId: "test-journey-01" }
      })
    );
    expect(getRes.statusCode).toBe(200);
    expect(JSON.parse(getRes.body).journeyId).toBe("test-journey-01");
  });

  it("rejects invalid JSON, invalid schedules, unknown transfer legs, and invalid journeyId", async () => {
    const container = makeTestContainer();
    const createHandler = createCreateJourneyHandler(container);
    const getHandler = createGetJourneyHandler(container);

    const badJson = await createHandler(makeEvent({ body: "{not-json" }));
    expect(badJson.statusCode).toBe(400);
    expect(JSON.parse(badJson.body).code).toBe("VALIDATION_ERROR");

    const badSchedule = await createHandler(
      makeEvent({
        body: JSON.stringify({
          ...VALID_JOURNEY_PAYLOAD,
          legs: [
            {
              ...VALID_JOURNEY_PAYLOAD.legs[0],
              scheduledDeparture: "2026-12-18T21:00:00Z",
              scheduledArrival: "2026-12-18T20:00:00Z"
            }
          ],
          transfers: []
        })
      })
    );
    expect(badSchedule.statusCode).toBe(400);

    const badTransfer = await createHandler(
      makeEvent({
        body: JSON.stringify({
          ...VALID_JOURNEY_PAYLOAD,
          transfers: [
            {
              transferId: "tr-bad",
              stationCode: "NDLS",
              fromLegId: "leg-1",
              toLegId: "leg-999",
              minimumRequiredMinutes: 10
            }
          ]
        })
      })
    );
    expect(badTransfer.statusCode).toBe(400);

    const badId = await getHandler(
      makeEvent({ pathParameters: { journeyId: "../secret!" } })
    );
    expect(badId.statusCode).toBe(400);

    const missing = await getHandler(
      makeEvent({ pathParameters: { journeyId: "does-not-exist" } })
    );
    expect(missing.statusCode).toBe(404);
    expect(JSON.parse(missing.body).code).toBe("JOURNEY_NOT_FOUND");
  });

  it("assesses a delayed incoming train as CRITICAL risk, generates alert and recovery alternatives", async () => {
    const container = makeTestContainer();
    await createCreateJourneyHandler(container)(
      makeEvent({ body: JSON.stringify(VALID_JOURNEY_PAYLOAD) })
    );

    const assessRes = await createAssessJourneyHandler(container)(
      makeEvent({
        httpMethod: "POST",
        pathParameters: { journeyId: "test-journey-01" },
        body: JSON.stringify({ scenario: "delayed_incoming" })
      })
    );
    expect(assessRes.statusCode).toBe(200);
    const body = JSON.parse(assessRes.body);
    // Scheduled buffer is 30 min; simulated delay is 22 min -> effective buffer 8 min < 15 min minimum -> CRITICAL
    expect(body.assessment.overallRisk).toBe("CRITICAL");
    expect(body.assessment.provenance.isSimulated).toBe(true);
    expect(body.assessment.provenance.status).toBe("SIMULATED");
    expect(body.alerts).toHaveLength(1);
    expect(body.recoveryOptions.length).toBeGreaterThan(0);

    const recoveryRes = await createGetRecoveryHandler(container)(
      makeEvent({
        httpMethod: "GET",
        pathParameters: { journeyId: "test-journey-01" }
      })
    );
    expect(recoveryRes.statusCode).toBe(200);
    const recovery = JSON.parse(recoveryRes.body);
    expect(recovery.isSimulated).toBe(true);
    expect(recovery.disclaimer).toContain("official railway operator");
    expect(recovery.recoveryOptions.length).toBeGreaterThanOrEqual(2);
    // Options should be sorted by ascending estimatedArrival
    const arrivals = recovery.recoveryOptions.map((o: { estimatedArrival: string }) =>
      Date.parse(o.estimatedArrival)
    );
    expect(arrivals).toEqual([...arrivals].sort((a, b) => a - b));
  });

  it("rejects unexpected fields on POST /journeys/{id}/assess", async () => {
    const container = makeTestContainer();
    const res = await createAssessJourneyHandler(container)(
      makeEvent({
        pathParameters: { journeyId: "test-journey-01" },
        body: JSON.stringify({ unexpectedField: true })
      })
    );
    expect(res.statusCode).toBe(400);
  });
});
