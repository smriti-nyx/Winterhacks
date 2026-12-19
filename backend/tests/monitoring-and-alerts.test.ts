import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { SNSClient } from "@aws-sdk/client-sns";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config/env.js";
import { createContainer } from "../src/container.js";
import { createMonitorJourneysHandler } from "../src/handlers/monitor-journeys.js";
import { LocalLogNotificationPublisher, SnsNotificationPublisher } from "../src/notifications/sns-publisher.js";
import { DynamoAlertRepository } from "../src/repositories/dynamodb.js";
import { createLogger } from "../src/utils/logger.js";

function makeMonitorEvent() {
  return {
    version: "0",
    id: "evt-1",
    "detail-type": "Scheduled Event",
    source: "aws.events",
    account: "123456789012",
    time: "2026-12-18T18:00:00Z",
    region: "ap-south-1",
    resources: ["arn:aws:events:ap-south-1:123456789012:rule/fog-mode-monitor"],
    detail: {}
  };
}

describe("Monitoring, duplicate alert prevention, and SNS notifications", () => {
  it("suppresses duplicate alerts across repeated assessments and monitor runs in same window", async () => {
    const fixedNow = new Date("2026-12-18T18:00:00Z");
    const publisher = new LocalLogNotificationPublisher(createLogger("test", true));
    const container = createContainer({
      config: loadConfig({
        PERSISTENCE_MODE: "memory",
        TRAIN_DATA_PROVIDER: "simulator",
        NOTIFICATION_MODE: "local",
        ALERT_DEDUP_WINDOW_MINUTES: "30"
      }),
      logger: createLogger("test", true),
      notificationPublisher: publisher,
      now: () => fixedNow
    });

    await container.services.journeys.createJourney({
      journeyId: "mon-1",
      userId: "u1",
      status: "active",
      scenario: "delayed_incoming",
      notificationPreferences: { snsEnabled: true, minRiskLevel: "HIGH" },
      legs: [
        {
          legId: "l1",
          trainNumber: "12301",
          originStation: "CNB",
          destinationStation: "NDLS",
          scheduledDeparture: "2026-12-18T17:15:00Z",
          scheduledArrival: "2026-12-18T20:20:00Z"
        },
        {
          legId: "l2",
          trainNumber: "12004",
          originStation: "NDLS",
          destinationStation: "CDG",
          scheduledDeparture: "2026-12-18T20:50:00Z",
          scheduledArrival: "2026-12-18T23:55:00Z"
        }
      ],
      transfers: [
        {
          transferId: "t1",
          stationCode: "NDLS",
          fromLegId: "l1",
          toLegId: "l2",
          minimumRequiredMinutes: 15
        }
      ]
    }, "u1");

    // Draft journey must NOT be reassessed by scheduled monitor.
    await container.services.journeys.createJourney({
      journeyId: "mon-draft",
      userId: "u1",
      status: "draft",
      scenario: "missed_connection",
      notificationPreferences: { snsEnabled: true, minRiskLevel: "HIGH" },
      legs: [
        {
          legId: "l1",
          trainNumber: "12302",
          originStation: "CNB",
          destinationStation: "NDLS",
          scheduledDeparture: "2026-12-18T17:15:00Z",
          scheduledArrival: "2026-12-18T20:20:00Z"
        }
      ],
      transfers: []
    }, "u1");

    // Initial assessment transitions NONE -> HIGH and triggers 1 alert.
    const first = await container.services.assessments.assessJourney("mon-1");
    expect(first.assessment.overallRisk).toBe("HIGH");
    expect(first.alerts).toHaveLength(1);
    expect(publisher.published).toHaveLength(1);

    // Repeat assessment in same window: NONE -> HIGH wouldn't recur; HIGH -> HIGH is deduplicated.
    const second = await container.services.assessments.assessJourney("mon-1");
    expect(second.assessment.overallRisk).toBe("HIGH");
    expect(second.alerts).toHaveLength(0);
    expect(publisher.published).toHaveLength(1);

    // Running monitor handler reassesses active journey only; still deduplicated.
    const monitorHandler = createMonitorJourneysHandler(container);
    const cycle1 = await monitorHandler(makeMonitorEvent());
    expect(cycle1.checkedJourneys).toBe(1);
    expect(cycle1.succeeded).toBe(1);
    expect(cycle1.alertsTriggered).toBe(0);
    expect(publisher.published).toHaveLength(1);

    // Risk escalates to CRITICAL (missed connection) -> NEW alert is emitted!
    const missed = await container.services.assessments.assessJourney("mon-1", {
      scenario: "missed_connection",
      forceRefresh: true
    });
    expect(missed.assessment.overallRisk).toBe("CRITICAL");
    expect(missed.alerts).toHaveLength(1);
    expect(publisher.published).toHaveLength(2);
  });

  it("DynamoAlertRepository enforces atomic deduplication via TransactWriteCommand", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({}) // first atomic transaction succeeds
      .mockRejectedValueOnce(
        Object.assign(new Error("tx canceled"), {
          name: "TransactionCanceledException",
          CancellationReasons: [{ Code: "ConditionalCheckFailed" }, { Code: "None" }]
        })
      )
      .mockResolvedValueOnce({ Item: undefined }); // dedup marker lookup

    const fakeDocClient = { send } as unknown as DynamoDBDocumentClient;
    const repo = new DynamoAlertRepository(fakeDocClient, "FogModeAlerts-dev");

    const record = {
      journeyId: "j-1",
      alertSortKey: "ALERT#2026-12-18T18:00:00Z#alt-1",
      alertId: "alt-1",
      deduplicationKey: "j-1:NONE->HIGH:w100",
      deliveryStatus: "PENDING" as const,
      createdAt: "2026-12-18T18:00:00Z",
      alert: {
        alertId: "alt-1",
        journeyId: "j-1",
        severity: "HIGH" as const,
        title: "Risk HIGH",
        message: "Tight buffer",
        createdAt: "2026-12-18T18:00:00Z",
        acknowledged: false
      }
    };

    expect((await repo.saveIfNotDuplicate(record)).created).toBe(true);
    expect((await repo.saveIfNotDuplicate(record)).created).toBe(false);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("SnsNotificationPublisher sends simulated-labeled message and handles failure safely", async () => {
    const send = vi.fn().mockResolvedValueOnce({ MessageId: "msg-1" });
    const fakeSns = { send } as unknown as SNSClient;
    const publisher = new SnsNotificationPublisher(
      "ap-south-1",
      "arn:aws:sns:ap-south-1:123456789012:fog-mode-alerts-dev",
      createLogger("test", true),
      fakeSns
    );

    const status = await publisher.publish(
      {
        alertId: "alt-1",
        journeyId: "j-1",
        severity: "CRITICAL",
        title: "Missed connection",
        message: "Incoming train delayed 55m",
        createdAt: "2026-12-18T18:00:00Z",
        acknowledged: false
      },
      { isSimulated: true }
    );
    expect(status).toBe("SENT");
    expect(send).toHaveBeenCalledTimes(1);

    send.mockRejectedValueOnce(new Error("SNS unavailable"));
    const failStatus = await publisher.publish({
      alertId: "alt-2",
      journeyId: "j-1",
      severity: "HIGH",
      title: "Tight connection",
      message: "Buffer 5m",
      createdAt: "2026-12-18T18:05:00Z",
      acknowledged: false
    });
    expect(failStatus).toBe("FAILED");
  });
});
