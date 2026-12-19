import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand
} from "@aws-sdk/lib-dynamodb";
import type {
  AlertDeliveryStatus,
  AlertRecord,
  JourneyRecord,
  RiskAssessmentRecord,
  TrainSnapshotRecord
} from "../models/backend.js";
import { ConflictError } from "../utils/errors.js";
import type {
  AlertRepository,
  JourneyRepository,
  RiskAssessmentRepository,
  SaveAlertResult,
  TrainSnapshotRepository
} from "./interfaces.js";

export function createDynamoDocumentClient(region: string): DynamoDBDocumentClient {
  const client = new DynamoDBClient({ region });
  return DynamoDBDocumentClient.from(client, {
    marshallOptions: {
      removeUndefinedValues: true
    }
  });
}

function isConditionalCheckFailed(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: string }).name === "ConditionalCheckFailedException"
  );
}

function isTransactionConditionalFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }
  const name = (error as { name: string }).name;
  if (name === "ConditionalCheckFailedException") return true;
  if (name !== "TransactionCanceledException") return false;
  const reasons = (error as { CancellationReasons?: Array<{ Code?: string }> })
    .CancellationReasons;
  return Boolean(reasons?.some((r) => r.Code === "ConditionalCheckFailed"));
}

export class DynamoJourneyRepository implements JourneyRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string
  ) {}

  async create(record: JourneyRecord): Promise<JourneyRecord> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: record,
          ConditionExpression: "attribute_not_exists(journeyId)"
        })
      );
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        throw new ConflictError(
          `Journey already exists: ${record.journeyId}`,
          "JOURNEY_ALREADY_EXISTS"
        );
      }
      throw error;
    }
    return record;
  }

  async save(record: JourneyRecord): Promise<JourneyRecord> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: record
      })
    );
    return record;
  }

  async getById(journeyId: string): Promise<JourneyRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { journeyId },
        ConsistentRead: true
      })
    );
    return (result.Item as JourneyRecord | undefined) ?? null;
  }

  async listByUserId(userId: string): Promise<JourneyRecord[]> {
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: "userId-createdAt-index",
        KeyConditionExpression: "userId = :userId",
        ExpressionAttributeValues: {
          ":userId": userId
        },
        ScanIndexForward: false
      })
    );
    return (result.Items as JourneyRecord[] | undefined) ?? [];
  }

  async listActive(limit?: number): Promise<JourneyRecord[]> {
    const items: JourneyRecord[] = [];
    let exclusiveStartKey: Record<string, unknown> | undefined;

    do {
      const result = await this.client.send(
        new ScanCommand({
          TableName: this.tableName,
          FilterExpression: "#status = :active",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: { ":active": "active" },
          ExclusiveStartKey: exclusiveStartKey
        })
      );
      if (result.Items) {
        items.push(...(result.Items as JourneyRecord[]));
      }
      exclusiveStartKey = result.LastEvaluatedKey;
    } while (exclusiveStartKey);

    items.sort((a, b) => {
      const lastA = a.lastMonitoredAt ?? "";
      const lastB = b.lastMonitoredAt ?? "";
      if (lastA !== lastB) return lastA.localeCompare(lastB);
      return a.createdAt.localeCompare(b.createdAt);
    });

    return limit !== undefined ? items.slice(0, limit) : items;
  }
}

export class DynamoTrainSnapshotRepository implements TrainSnapshotRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string
  ) {}

  async save(record: TrainSnapshotRecord): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: record
      })
    );
  }

  async getLatest(trainKey: string): Promise<TrainSnapshotRecord | null> {
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: "trainKey = :trainKey",
        ExpressionAttributeValues: {
          ":trainKey": trainKey
        },
        ScanIndexForward: false,
        ConsistentRead: true,
        Limit: 1
      })
    );
    return (result.Items?.[0] as TrainSnapshotRecord | undefined) ?? null;
  }
}

export class DynamoRiskAssessmentRepository implements RiskAssessmentRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string
  ) {}

  async save(record: RiskAssessmentRecord): Promise<void> {
    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: record
      })
    );
  }

  async getLatestByJourneyId(journeyId: string): Promise<RiskAssessmentRecord | null> {
    const items = await this.listByJourneyId(journeyId, 1);
    return items[0] ?? null;
  }

  async listByJourneyId(journeyId: string, limit = 20): Promise<RiskAssessmentRecord[]> {
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: "journeyId = :journeyId",
        ExpressionAttributeValues: {
          ":journeyId": journeyId
        },
        ScanIndexForward: false,
        ConsistentRead: true,
        Limit: limit
      })
    );
    return (result.Items as RiskAssessmentRecord[] | undefined) ?? [];
  }
}

export class DynamoAlertRepository implements AlertRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string
  ) {}

  /**
   * Atomically writes both the deduplication marker (`DEDUP#<key>`) and the alert item
   * (`ALERT#<createdAt>#<alertId>`) in a single DynamoDB transaction so partial failures
   * cannot leave an orphaned dedup lock without an alert record.
   */
  async saveIfNotDuplicate(record: AlertRecord): Promise<SaveAlertResult> {
    const dedupSortKey = `DEDUP#${record.deduplicationKey}`;
    const alertSortKey = record.alertSortKey.startsWith("ALERT#")
      ? record.alertSortKey
      : `ALERT#${record.alertSortKey}`;

    const alertItem: AlertRecord = {
      ...record,
      alertSortKey
    };

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Put: {
                TableName: this.tableName,
                Item: {
                  journeyId: record.journeyId,
                  alertSortKey: dedupSortKey,
                  deduplicationKey: record.deduplicationKey,
                  linkedAlertSortKey: alertSortKey,
                  recordType: "DEDUP_MARKER",
                  createdAt: record.createdAt
                },
                ConditionExpression: "attribute_not_exists(alertSortKey)"
              }
            },
            {
              Put: {
                TableName: this.tableName,
                Item: {
                  ...alertItem,
                  recordType: "ALERT"
                },
                ConditionExpression: "attribute_not_exists(alertSortKey)"
              }
            }
          ]
        })
      );
      return { created: true };
    } catch (error) {
      if (!isTransactionConditionalFailure(error)) {
        throw error;
      }

      const markerResult = await this.client.send(
        new GetCommand({
          TableName: this.tableName,
          Key: { journeyId: record.journeyId, alertSortKey: dedupSortKey },
          ConsistentRead: true
        })
      );
      const linkedSortKey = (markerResult.Item as { linkedAlertSortKey?: string } | undefined)
        ?.linkedAlertSortKey;
      if (!linkedSortKey) {
        return { created: false };
      }

      const existingResult = await this.client.send(
        new GetCommand({
          TableName: this.tableName,
          Key: { journeyId: record.journeyId, alertSortKey: linkedSortKey },
          ConsistentRead: true
        })
      );
      return {
        created: false,
        existing: existingResult.Item as AlertRecord | undefined
      };
    }
  }

  async claimForDelivery(
    journeyId: string,
    alertSortKey: string,
    leaseToken: string,
    nowIso: string,
    leaseExpiresAt: string,
    maxAttempts: number
  ): Promise<AlertRecord | null> {
    try {
      const result = await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { journeyId, alertSortKey },
          UpdateExpression:
            "SET deliveryStatus = :sending, leaseToken = :leaseToken, leaseExpiresAt = :leaseExpiresAt, deliveryAttempts = if_not_exists(deliveryAttempts, :zero) + :one",
          ConditionExpression:
            "(deliveryStatus IN (:pending, :failed) OR (deliveryStatus = :sending AND leaseExpiresAt <= :nowIso)) AND (attribute_not_exists(deliveryAttempts) OR deliveryAttempts < :maxAttempts)",
          ExpressionAttributeValues: {
            ":sending": "SENDING",
            ":pending": "PENDING",
            ":failed": "FAILED",
            ":leaseToken": leaseToken,
            ":leaseExpiresAt": leaseExpiresAt,
            ":nowIso": nowIso,
            ":zero": 0,
            ":one": 1,
            ":maxAttempts": maxAttempts
          },
          ReturnValues: "ALL_NEW"
        })
      );
      return (result.Attributes as AlertRecord | undefined) ?? null;
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        return null;
      }
      throw error;
    }
  }

  async completeDelivery(
    journeyId: string,
    alertSortKey: string,
    leaseToken: string,
    status: AlertDeliveryStatus,
    lastError?: string
  ): Promise<boolean> {
    const updateExpr =
      lastError !== undefined
        ? "SET deliveryStatus = :status, lastError = :lastError REMOVE leaseToken, leaseExpiresAt"
        : "SET deliveryStatus = :status REMOVE leaseToken, leaseExpiresAt, lastError";

    const values: Record<string, unknown> = {
      ":status": status,
      ":sending": "SENDING",
      ":leaseToken": leaseToken
    };
    if (lastError !== undefined) {
      values[":lastError"] = lastError;
    }

    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { journeyId, alertSortKey },
          UpdateExpression: updateExpr,
          ConditionExpression: "deliveryStatus = :sending AND leaseToken = :leaseToken",
          ExpressionAttributeValues: values
        })
      );
      return true;
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        return false;
      }
      throw error;
    }
  }

  async listByJourneyId(journeyId: string, limit = 50): Promise<AlertRecord[]> {
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        KeyConditionExpression: "journeyId = :journeyId AND begins_with(alertSortKey, :prefix)",
        ExpressionAttributeValues: {
          ":journeyId": journeyId,
          ":prefix": "ALERT#"
        },
        ScanIndexForward: false,
        ConsistentRead: true,
        Limit: limit
      })
    );
    return (result.Items as AlertRecord[] | undefined) ?? [];
  }

  async existsByDeduplicationKey(deduplicationKey: string): Promise<boolean> {
    const result = await this.client.send(
      new QueryCommand({
        TableName: this.tableName,
        IndexName: "deduplicationKey-index",
        KeyConditionExpression: "deduplicationKey = :key",
        ExpressionAttributeValues: {
          ":key": deduplicationKey
        },
        Limit: 1
      })
    );
    return Boolean(result.Items && result.Items.length > 0);
  }
}
