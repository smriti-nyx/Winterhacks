import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import type { Alert } from "@winterhacks/shared/contracts";
import type { AlertDeliveryStatus } from "../models/backend.js";
import type { Logger } from "../utils/logger.js";
import type { NotificationPublisher } from "./interfaces.js";

export class SnsNotificationPublisher implements NotificationPublisher {
  private readonly client: SNSClient;

  constructor(
    region: string,
    private readonly topicArn: string,
    private readonly logger?: Logger,
    client?: SNSClient
  ) {
    this.client = client ?? new SNSClient({ region });
  }

  async publish(
    alert: Alert,
    metadata?: { isSimulated?: boolean }
  ): Promise<AlertDeliveryStatus> {
    const prefix = metadata?.isSimulated ? "[SIMULATED] " : "";
    try {
      await this.client.send(
        new PublishCommand({
          TopicArn: this.topicArn,
          Subject: `${prefix}Fog Mode Alert (${alert.severity}): ${alert.title}`.slice(0, 100),
          Message: JSON.stringify({
            alertId: alert.alertId,
            journeyId: alert.journeyId,
            severity: alert.severity,
            title: `${prefix}${alert.title}`,
            message: alert.message,
            isSimulated: Boolean(metadata?.isSimulated),
            createdAt: alert.createdAt
          }),
          MessageAttributes: {
            severity: {
              DataType: "String",
              StringValue: alert.severity
            },
            journeyId: {
              DataType: "String",
              StringValue: alert.journeyId
            },
            isSimulated: {
              DataType: "String",
              StringValue: String(Boolean(metadata?.isSimulated))
            }
          }
        })
      );
      this.logger?.info("Published alert to SNS", {
        alertId: alert.alertId,
        journeyId: alert.journeyId,
        severity: alert.severity
      });
      return "SENT";
    } catch (error) {
      this.logger?.error("Failed to publish alert to SNS", {
        alertId: alert.alertId,
        journeyId: alert.journeyId,
        error: error instanceof Error ? error.message : String(error)
      });
      return "FAILED";
    }
  }
}

export class LocalLogNotificationPublisher implements NotificationPublisher {
  public readonly published: Alert[] = [];

  constructor(private readonly logger?: Logger) {}

  async publish(
    alert: Alert,
    metadata?: { isSimulated?: boolean }
  ): Promise<AlertDeliveryStatus> {
    this.published.push(alert);
    this.logger?.info("Local notification logged (SNS not configured)", {
      alertId: alert.alertId,
      journeyId: alert.journeyId,
      severity: alert.severity,
      title: alert.title,
      isSimulated: Boolean(metadata?.isSimulated)
    });
    return "LOGGED_LOCAL";
  }
}
