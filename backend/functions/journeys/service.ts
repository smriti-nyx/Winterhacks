import type {
  ISOTimestamp,
  Journey,
  JourneyLeg,
  RecoveryOption,
  RiskAssessment,
} from '../../../shared/src/contracts.ts';
import type { TrainProviderAdapter } from '../../providers/live/live-provider.ts';
import type {
  FogModeStore,
  RiskAssessmentRecord,
  StoredAlertRecord,
  StoredJourneyRecord,
} from '../../storage/types.ts';
import type { NotificationService } from '../notifications/service.ts';
import {
  OPERATOR_VERIFICATION_NOTICE,
  planRecoveryOptions,
  type RecoveryPlanResult,
} from '../recovery/planner.ts';
import {
  assessJourneyConnections,
  type JourneyConnectionEvaluation,
} from '../risk-engine/assessment.ts';
import {
  buildOrValidateTransfers,
  normalizeNotificationPreferences,
  validateCreateJourneyPayload,
  validateUpdateJourneyPayload,
} from './validation.ts';

export class JourneyApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface JourneyApiDependencies {
  store: FogModeStore;
  provider: TrainProviderAdapter;
  notificationService: NotificationService;
  staleThresholdMinutes?: number;
}

export interface JourneyStatusResponse {
  journeyId: string;
  status: StoredJourneyRecord['status'];
  isSimulated: boolean;
  legs: JourneyLeg[];
  transfers: Journey['transfers'];
  checkedAt: ISOTimestamp;
}

export interface JourneyRisksResponse {
  journeyId: string;
  assessment: RiskAssessment;
  evaluation: JourneyConnectionEvaluation;
  alerts: StoredAlertRecord[];
}

export interface JourneyAlternativesResponse {
  journeyId: string;
  recoveryNeeded: boolean;
  impactedStationCode: string | null;
  recoveryOptions: RecoveryOption[];
  plan: RecoveryPlanResult;
  operatorVerificationNotice: string;
}

/**
 * Core HTTP-independent service implementing all 8 endpoints from `docs/API_REFERENCE.md`.
 */
export class JourneyApiService {
  private readonly store: FogModeStore;
  private readonly provider: TrainProviderAdapter;
  private readonly notificationService: NotificationService;
  private readonly staleThresholdMinutes: number;

  constructor(deps: JourneyApiDependencies) {
    this.store = deps.store;
    this.provider = deps.provider;
    this.notificationService = deps.notificationService;
    this.staleThresholdMinutes = deps.staleThresholdMinutes ?? 10;
  }

  private async requireAuthorizedJourney(
    userId: string,
    journeyId: string,
  ): Promise<StoredJourneyRecord> {
    const record = await this.store.getJourney(journeyId);
    if (!record) {
      throw new JourneyApiError(
        404,
        'JOURNEY_NOT_FOUND',
        `Journey "${journeyId}" was not found.`,
      );
    }
    if (record.userId !== userId) {
      throw new JourneyApiError(
        403,
        'FORBIDDEN',
        'You do not have permission to access this journey.',
      );
    }
    return record;
  }

  /** `POST /journeys` */
  public async createJourney(
    userId: string,
    body: unknown,
    now: ISOTimestamp = new Date().toISOString(),
  ): Promise<StoredJourneyRecord> {
    const input = validateCreateJourneyPayload(body);
    const journeyId =
      input.journeyId ?? `jrn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const existing = await this.store.getJourney(journeyId);
    if (existing) {
      throw new JourneyApiError(
        409,
        'JOURNEY_EXISTS',
        `Journey "${journeyId}" already exists.`,
      );
    }

    const journey: Journey = {
      journeyId,
      legs: input.legs,
      transfers: input.transfers ?? [],
      createdAt: now,
      updatedAt: now,
    };

    const record: StoredJourneyRecord = {
      journeyId,
      userId,
      status: input.status ?? 'active',
      title: input.title,
      journey,
      notificationPreferences: normalizeNotificationPreferences(
        input.notificationPreferences,
      ),
      createdAt: now,
      updatedAt: now,
    };

    await this.store.putJourney(record);
    return record;
  }

  /** `GET /journeys` */
  public async listJourneys(userId: string): Promise<StoredJourneyRecord[]> {
    return this.store.listJourneysByUser(userId);
  }

  /** `GET /journeys/{journeyId}` */
  public async getJourney(
    userId: string,
    journeyId: string,
  ): Promise<StoredJourneyRecord> {
    return this.requireAuthorizedJourney(userId, journeyId);
  }

  /** `PATCH /journeys/{journeyId}` */
  public async updateJourney(
    userId: string,
    journeyId: string,
    body: unknown,
    now: ISOTimestamp = new Date().toISOString(),
  ): Promise<StoredJourneyRecord> {
    const existing = await this.requireAuthorizedJourney(userId, journeyId);
    const patch = validateUpdateJourneyPayload(body);

    const updatedLegs = patch.legs ?? existing.journey.legs;
    const updatedTransfers = patch.transfers
      ? patch.transfers
      : patch.legs
        ? buildOrValidateTransfers(updatedLegs, undefined)
        : existing.journey.transfers;

    const updated: StoredJourneyRecord = {
      ...existing,
      title: patch.title ?? existing.title,
      status: patch.status ?? existing.status,
      notificationPreferences: patch.notificationPreferences
        ? normalizeNotificationPreferences({
            ...existing.notificationPreferences,
            ...patch.notificationPreferences,
          })
        : existing.notificationPreferences,
      journey: {
        ...existing.journey,
        legs: updatedLegs,
        transfers: updatedTransfers,
        updatedAt: now,
      },
      updatedAt: now,
    };

    await this.store.putJourney(updated);
    return updated;
  }

  /** `GET /journeys/{journeyId}/status` */
  public async getJourneyStatus(
    userId: string,
    journeyId: string,
    now: ISOTimestamp = new Date().toISOString(),
  ): Promise<JourneyStatusResponse> {
    const record = await this.requireAuthorizedJourney(userId, journeyId);
    const refreshedLegs: JourneyLeg[] = [];

    for (const leg of record.journey.legs) {
      const updatedLeg = await this.provider.refreshLeg(leg, now);
      const serviceDate = updatedLeg.scheduledDeparture.slice(0, 10);
      await this.store.putTrainSnapshot({
        trainKey: `${serviceDate}#${updatedLeg.trainNumber}`,
        observedAt: now,
        expiresAt: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
        trainNumber: updatedLeg.trainNumber,
        serviceDate,
        leg: updatedLeg,
        provenance: updatedLeg.provenance,
      });
      refreshedLegs.push(updatedLeg);
    }

    const updatedRecord: StoredJourneyRecord = {
      ...record,
      journey: {
        ...record.journey,
        legs: refreshedLegs,
        updatedAt: now,
      },
      updatedAt: now,
    };
    await this.store.putJourney(updatedRecord);

    return {
      journeyId: record.journeyId,
      status: updatedRecord.status,
      isSimulated: refreshedLegs.some((l) => l.provenance.isSimulated),
      legs: refreshedLegs,
      transfers: updatedRecord.journey.transfers,
      checkedAt: now,
    };
  }

  /** `GET /journeys/{journeyId}/risks` */
  public async getJourneyRisks(
    userId: string,
    journeyId: string,
    now: ISOTimestamp = new Date().toISOString(),
  ): Promise<JourneyRisksResponse> {
    const statusRes = await this.getJourneyStatus(userId, journeyId, now);
    const record = await this.requireAuthorizedJourney(userId, journeyId);

    const previous = await this.store.getLatestRiskAssessment(journeyId);
    const evaluation = assessJourneyConnections({
      journey: record.journey,
      evaluatedAt: statusRes.legs[0]?.provenance.fetchedAt ?? now,
      staleThresholdMinutes: this.staleThresholdMinutes,
    });

    const primaryTransferId =
      evaluation.transferEvaluations[0]?.transferId ?? 'summary';
    const assessmentId = `assess-${journeyId}-${Date.parse(evaluation.assessedAt) || Date.now()}`;

    const assessmentRecord: RiskAssessmentRecord = {
      journeyId,
      sortKey: `${evaluation.assessedAt}#${primaryTransferId}`,
      assessmentId,
      transferId: primaryTransferId,
      createdAt: evaluation.assessedAt,
      contractAssessment: evaluation.contractAssessment,
      evaluation,
    };

    await this.store.putRiskAssessment(assessmentRecord);
    await this.store.putJourney({
      ...record,
      journey: {
        ...record.journey,
        transfers: evaluation.updatedTransfers,
        updatedAt: now,
      },
      updatedAt: now,
    });

    await this.notificationService.notifyRiskTransition({
      journey: record,
      previousEvaluation: previous?.evaluation ?? null,
      currentEvaluation: evaluation,
      assessmentId,
      now: evaluation.assessedAt,
    });

    const alerts = await this.store.listAlerts(journeyId);

    return {
      journeyId,
      assessment: evaluation.contractAssessment,
      evaluation,
      alerts,
    };
  }

  /** `GET /journeys/{journeyId}/alternatives` */
  public async getJourneyAlternatives(
    userId: string,
    journeyId: string,
    now: ISOTimestamp = new Date().toISOString(),
  ): Promise<JourneyAlternativesResponse> {
    const risks = await this.getJourneyRisks(userId, journeyId, now);
    const record = await this.requireAuthorizedJourney(userId, journeyId);

    const legs = record.journey.legs;
    const impactedEval =
      risks.evaluation.transferEvaluations.find((ev) =>
        ev.connectionStatus === 'HIGH_RISK' ||
        ev.connectionStatus === 'MISSED' ||
        ev.connectionStatus === 'UNKNOWN',
      ) ?? risks.evaluation.transferEvaluations[0];

    const impactedIncomingLeg = impactedEval
      ? legs.find((l) => l.legId === impactedEval.fromLegId)
      : legs[0];

    const fromStation =
      impactedEval?.stationCode ??
      record.journey.transfers[0]?.stationCode ??
      legs[0]?.originStation ??
      '';
    const toStation = legs[legs.length - 1]?.destinationStation ?? '';
    const afterTime =
      impactedEval?.predictedArrivalAt ??
      impactedIncomingLeg?.expectedArrival ??
      impactedIncomingLeg?.scheduledArrival ??
      now;

    const candidateLegs = await this.provider.findAlternativeLegs(
      fromStation,
      toStation,
      afterTime,
    );

    const plan = planRecoveryOptions({
      journey: record.journey,
      evaluation: risks.evaluation,
      candidateLegs,
      options: {
        evaluatedAt: risks.evaluation.assessedAt,
        staleThresholdMinutes: this.staleThresholdMinutes,
      },
    });

    return {
      journeyId,
      recoveryNeeded: plan.recoveryNeeded,
      impactedStationCode: plan.impactedStationCode,
      recoveryOptions: plan.contractOptions,
      plan,
      operatorVerificationNotice: OPERATOR_VERIFICATION_NOTICE,
    };
  }

  /** `POST /journeys/{journeyId}/alerts/test` */
  public async triggerTestAlert(
    userId: string,
    journeyId: string,
    now: ISOTimestamp = new Date().toISOString(),
  ): Promise<StoredAlertRecord> {
    const record = await this.requireAuthorizedJourney(userId, journeyId);
    return this.notificationService.sendTestAlert(record, now);
  }
}
