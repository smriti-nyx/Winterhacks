import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import type { ISOTimestamp } from '../../shared/src/contracts.ts';
import type {
  FogModeStore,
  RiskAssessmentRecord,
  StoredAlertRecord,
  StoredJourneyRecord,
  TrainSnapshotRecord,
} from './types.ts';

export interface DynamoDbTableNames {
  journeysTable: string;
  trainSnapshotsTable: string;
  riskAssessmentsTable: string;
  alertsTable: string;
}

export function getDefaultTableNames(): DynamoDbTableNames {
  return {
    journeysTable: process.env.JOURNEYS_TABLE ?? 'FogModeJourneys',
    trainSnapshotsTable: process.env.TRAIN_SNAPSHOTS_TABLE ?? 'FogModeTrainSnapshots',
    riskAssessmentsTable: process.env.RISK_ASSESSMENTS_TABLE ?? 'FogModeRiskAssessments',
    alertsTable: process.env.ALERTS_TABLE ?? 'FogModeAlerts',
  };
}

/**
 * AWS DynamoDB implementation of `FogModeStore` matching `docs/DATABASE_SCHEMA.md`.
 */
export class DynamoDbFogModeStore implements FogModeStore {
  private readonly docClient: DynamoDBDocumentClient;
  private readonly tables: DynamoDbTableNames;

  constructor(
    tables: DynamoDbTableNames = getDefaultTableNames(),
    docClient?: DynamoDBDocumentClient,
  ) {
    this.tables = tables;
    this.docClient =
      docClient ??
      DynamoDBDocumentClient.from(
        new DynamoDBClient({ region: process.env.AWS_REGION ?? 'ap-south-1' }),
        { marshallOptions: { removeUndefinedValues: true } },
      );
  }

  public async putJourney(record: StoredJourneyRecord): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tables.journeysTable,
        Item: {
          journeyId: record.journeyId,
          userId: record.userId,
          status: record.status,
          title: record.title,
          legs: record.journey.legs,
          transfers: record.journey.transfers,
          notificationPreferences: record.notificationPreferences,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        },
      }),
    );
  }

  public async getJourney(journeyId: string): Promise<StoredJourneyRecord | null> {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tables.journeysTable,
        Key: { journeyId },
      }),
    );
    if (!res.Item) return null;
    const item = res.Item;
    return {
      journeyId: String(item.journeyId),
      userId: String(item.userId),
      status: item.status,
      title: item.title,
      journey: {
        journeyId: String(item.journeyId),
        legs: item.legs ?? [],
        transfers: item.transfers ?? [],
        createdAt: String(item.createdAt),
        updatedAt: String(item.updatedAt),
      },
      notificationPreferences: item.notificationPreferences,
      createdAt: String(item.createdAt),
      updatedAt: String(item.updatedAt),
    };
  }

  public async listJourneysByUser(userId: string): Promise<StoredJourneyRecord[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tables.journeysTable,
        IndexName: 'userId-createdAt-index',
        KeyConditionExpression: 'userId = :uid',
        ExpressionAttributeValues: { ':uid': userId },
        ScanIndexForward: false,
      }),
    );
    return (res.Items ?? []).map((item) => ({
      journeyId: String(item.journeyId),
      userId: String(item.userId),
      status: item.status,
      title: item.title,
      journey: {
        journeyId: String(item.journeyId),
        legs: item.legs ?? [],
        transfers: item.transfers ?? [],
        createdAt: String(item.createdAt),
        updatedAt: String(item.updatedAt),
      },
      notificationPreferences: item.notificationPreferences,
      createdAt: String(item.createdAt),
      updatedAt: String(item.updatedAt),
    }));
  }

  public async listActiveJourneys(): Promise<StoredJourneyRecord[]> {
    const res = await this.docClient.send(
      new ScanCommand({
        TableName: this.tables.journeysTable,
        FilterExpression: '#st = :active',
        ExpressionAttributeNames: { '#st': 'status' },
        ExpressionAttributeValues: { ':active': 'active' },
      }),
    );
    return (res.Items ?? []).map((item) => ({
      journeyId: String(item.journeyId),
      userId: String(item.userId),
      status: item.status,
      title: item.title,
      journey: {
        journeyId: String(item.journeyId),
        legs: item.legs ?? [],
        transfers: item.transfers ?? [],
        createdAt: String(item.createdAt),
        updatedAt: String(item.updatedAt),
      },
      notificationPreferences: item.notificationPreferences,
      createdAt: String(item.createdAt),
      updatedAt: String(item.updatedAt),
    }));
  }

  public async putTrainSnapshot(record: TrainSnapshotRecord): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tables.trainSnapshotsTable,
        Item: record,
      }),
    );
  }

  public async getLatestTrainSnapshot(
    trainKey: string,
  ): Promise<TrainSnapshotRecord | null> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tables.trainSnapshotsTable,
        KeyConditionExpression: 'trainKey = :tk',
        ExpressionAttributeValues: { ':tk': trainKey },
        ScanIndexForward: false,
        Limit: 1,
      }),
    );
    return (res.Items?.[0] as TrainSnapshotRecord | undefined) ?? null;
  }

  public async putRiskAssessment(record: RiskAssessmentRecord): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tables.riskAssessmentsTable,
        Item: {
          ...record,
          'createdAt#transferId': record.sortKey,
        },
      }),
    );
  }

  public async getLatestRiskAssessment(
    journeyId: string,
  ): Promise<RiskAssessmentRecord | null> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tables.riskAssessmentsTable,
        KeyConditionExpression: 'journeyId = :jid',
        ExpressionAttributeValues: { ':jid': journeyId },
        ScanIndexForward: false,
        Limit: 1,
      }),
    );
    return (res.Items?.[0] as RiskAssessmentRecord | undefined) ?? null;
  }

  public async listRiskAssessments(
    journeyId: string,
  ): Promise<RiskAssessmentRecord[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tables.riskAssessmentsTable,
        KeyConditionExpression: 'journeyId = :jid',
        ExpressionAttributeValues: { ':jid': journeyId },
        ScanIndexForward: false,
      }),
    );
    return (res.Items ?? []) as RiskAssessmentRecord[];
  }

  public async putAlert(record: StoredAlertRecord): Promise<void> {
    await this.docClient.send(
      new PutCommand({
        TableName: this.tables.alertsTable,
        Item: {
          ...record,
          'createdAt#alertId': record.sortKey,
        },
      }),
    );
  }

  public async listAlerts(journeyId: string): Promise<StoredAlertRecord[]> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tables.alertsTable,
        KeyConditionExpression: 'journeyId = :jid',
        ExpressionAttributeValues: { ':jid': journeyId },
        ScanIndexForward: false,
      }),
    );
    return (res.Items ?? []) as StoredAlertRecord[];
  }

  public async findRecentAlertByDeduplicationKey(
    journeyId: string,
    deduplicationKey: string,
    sinceIso: ISOTimestamp,
  ): Promise<StoredAlertRecord | null> {
    const res = await this.docClient.send(
      new QueryCommand({
        TableName: this.tables.alertsTable,
        KeyConditionExpression:
          'journeyId = :jid AND #sk >= :since',
        FilterExpression: 'deduplicationKey = :dk AND deliveryStatus <> :failed',
        ExpressionAttributeNames: { '#sk': 'createdAt#alertId' },
        ExpressionAttributeValues: {
          ':jid': journeyId,
          ':since': sinceIso,
          ':dk': deduplicationKey,
          ':failed': 'failed',
        },
        ScanIndexForward: false,
      }),
    );
    return (res.Items?.[0] as StoredAlertRecord | undefined) ?? null;
  }
}
