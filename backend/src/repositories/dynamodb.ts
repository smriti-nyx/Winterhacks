import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand
} from "@aws-sdk/lib-dynamodb";
import type {
  AlertRecord,
  JourneyRecord,
  RiskAssessmentRecord,
  TrainSnapshotRecord
} from "../models/backend.js";
import type {
  AlertRepository,
  JourneyRepository,
  RiskAssessmentRepository,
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

export class DynamoJourneyRepository implements JourneyRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string
  ) {}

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
        Key: { journeyId }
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

  async listActive(): Promise<JourneyRecord[]> {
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

    return items;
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
        Limit: limit
      })
    );
    return (result.Items as RiskAssessmentRecord[] | undefined) ?? [];
  }
}

function isConditionalCheckFailed(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: string }).name === "ConditionalCheckFailedException"
  );
}

export class DynamoAlertRepository implements AlertRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string
  ) {}

  /**
   * Uses a deterministic sort-key item (`DEDUP#<deduplicationKey>`) with a conditional write
   * so deduplication is atomic per journey without needing a separate lock table or GSI scan.
   * For a hackathon MVP, storing the guard marker in the same partition guarantees strong consistency.
   */
  async saveIfNotDuplicate(record: AlertRecord): Promise<boolean> {
    const dedupSortKey = `DEDUP#${record.deduplicationKey}`;

    try {
      await this.client.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            journeyId: record.journeyId,
            alertSortKey: dedupSortKey,
            deduplicationKey: record.deduplicationKey,
            recordType: "DEDUP_MARKER",
            createdAt: record.createdAt
          },
          ConditionExpression: "attribute_not_exists(alertSortKey)"
        })
      );
    } catch (error) {
      if (isConditionalCheckFailed(error)) {
        return false;
      }
      throw error;
    }

    const alertItem: AlertRecord = {
      ...record,
      alertSortKey: record.alertSortKey.startsWith("ALERT#")
        ? record.alertSortKey
        : `ALERT#${record.alertSortKey}`
    };

    await this.client.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...alertItem,
          recordType: "ALERT"
        }
      })
    );
    return true;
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
