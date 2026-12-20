import type { Alert } from "@winterhacks/shared/contracts";
import type { AlertDeliveryStatus } from "../models/backend.js";

export interface NotificationPublisher {
  publish(alert: Alert, metadata?: { isSimulated?: boolean }): Promise<AlertDeliveryStatus>;
}
