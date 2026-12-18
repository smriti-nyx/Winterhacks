import { addMinutesIso, diffMinutes } from '../../shared/time.ts';
import type {
  AlternativeService,
  Journey,
  RiskLevel,
  SimulatorScenarioId,
  TrainDataProvider,
  TrainStatusSnapshot,
} from '../../shared/types.ts';
import { evaluateConnectionRisk } from '../../functions/risk-engine/engine.ts';
import {
  DEFAULT_SIMULATOR_ANCHOR_TIME,
  SIMULATOR_SCENARIOS,
  SIMULATOR_SOURCE_ID,
  createDemoAlternatives,
  createDemoJourney,
  type SimulatorScenarioInfo,
} from './scenarios.ts';

/**
 * Configuration options for `DeterministicTrainSimulator`.
 */
export interface SimulatorOptions {
  scenarioId?: SimulatorScenarioId;
  tick?: number;
  /** Fixed ISO-8601 anchor time for deterministic repeatability. */
  anchorTime?: string;
  /** Optional stale threshold passed when generating scenario timelines. */
  staleThresholdMinutes?: number;
}

/**
 * Single step in a precomputed scenario timeline (useful for UI playback / scrubbers).
 */
export interface SimulatorTimelineStep {
  tick: number;
  observedAt: string;
  incomingSnapshot: TrainStatusSnapshot;
  connectingSnapshot: TrainStatusSnapshot;
  riskLevel: RiskLevel;
  bufferMinutes: number | null;
  summary: string;
}

/**
 * Deterministic, repeatable railway simulator implementing `TrainDataProvider`.
 *
 * Every snapshot and alternative service produced by this class is explicitly
 * flagged with `isSimulated: true` and `source: 'fog-mode-simulator'`.
 */
export class DeterministicTrainSimulator implements TrainDataProvider {
  public readonly providerName = SIMULATOR_SOURCE_ID;
  public readonly isSimulated = true as const;

  private scenarioId: SimulatorScenarioId;
  private tick: number;
  private readonly anchorTime: string;
  private readonly staleThresholdMinutes: number;

  constructor(options?: SimulatorOptions) {
    this.scenarioId = options?.scenarioId ?? 'increasing_delay';
    this.anchorTime = options?.anchorTime ?? DEFAULT_SIMULATOR_ANCHOR_TIME;
    this.staleThresholdMinutes = options?.staleThresholdMinutes ?? 10;
    this.tick = this.clampTick(this.scenarioId, options?.tick ?? 0);
  }

  private clampTick(scenarioId: SimulatorScenarioId, requestedTick: number): number {
    const scenario = SIMULATOR_SCENARIOS[scenarioId];
    const maxTick = scenario.ticks.length - 1;
    if (!Number.isFinite(requestedTick) || requestedTick < 0) {
      return 0;
    }
    return Math.min(Math.floor(requestedTick), maxTick);
  }

  /**
   * Lists metadata for all 7 supported simulator scenarios.
   */
  public listScenarios(): SimulatorScenarioInfo[] {
    return Object.values(SIMULATOR_SCENARIOS).map((s) => s.info);
  }

  /**
   * Returns metadata for the active (or specified) scenario.
   */
  public getScenarioMetadata(
    scenarioId: SimulatorScenarioId = this.scenarioId,
  ): SimulatorScenarioInfo {
    return SIMULATOR_SCENARIOS[scenarioId].info;
  }

  /**
   * Returns the active scenario identifier.
   */
  public getScenarioId(): SimulatorScenarioId {
    return this.scenarioId;
  }

  /**
   * Switches the active scenario and optionally sets the tick (defaults to `0`).
   */
  public setScenario(scenarioId: SimulatorScenarioId, tick: number = 0): void {
    this.scenarioId = scenarioId;
    this.tick = this.clampTick(scenarioId, tick);
  }

  /**
   * Returns the current tick index within the active scenario.
   */
  public getCurrentTick(): number {
    return this.tick;
  }

  /**
   * Sets the current tick index (clamped safely to `[0, totalTicks - 1]`).
   */
  public setTick(tick: number): void {
    this.tick = this.clampTick(this.scenarioId, tick);
  }

  /**
   * Advances the scenario by one tick (clamping at the final tick) and returns the new tick index.
   */
  public advanceTick(): number {
    this.tick = this.clampTick(this.scenarioId, this.tick + 1);
    return this.tick;
  }

  /**
   * Returns the canonical deterministic demo journey for the simulator.
   */
  public getJourney(): Journey {
    return createDemoJourney(this.anchorTime);
  }

  /**
   * Synchronously generates a deterministic `TrainStatusSnapshot` for a train at a given tick.
   * Unknown train numbers or mismatched service dates resolve honestly to `currentStatus: 'unknown'`.
   */
  public getTrainStatusAtTick(
    trainNumber: string,
    serviceDate: string,
    tick: number = this.tick,
  ): TrainStatusSnapshot {
    const journey = this.getJourney();
    const scenario = SIMULATOR_SCENARIOS[this.scenarioId];
    const safeTick = this.clampTick(this.scenarioId, tick);
    const frame = scenario.ticks[safeTick];

    const observedAt =
      addMinutesIso(this.anchorTime, frame.observedOffsetMinutes) ?? this.anchorTime;
    const leg1 = journey.legs[0];
    const leg2 = journey.legs[1];

    if (trainNumber === leg1.trainNumber && serviceDate === leg1.serviceDate) {
      const sourceUpdatedAt =
        frame.sourceUpdatedOffsetMinutes !== undefined
          ? (addMinutesIso(this.anchorTime, frame.sourceUpdatedOffsetMinutes) ?? undefined)
          : undefined;

      let estimatedArrival: string | undefined;
      if (!frame.omitEstimatedArrival && typeof frame.delayMinutes === 'number') {
        estimatedArrival =
          addMinutesIso(leg1.scheduledArrival, frame.delayMinutes) ?? undefined;
      }

      return {
        trainNumber: leg1.trainNumber,
        serviceDate: leg1.serviceDate,
        observedAt,
        source: SIMULATOR_SOURCE_ID,
        sourceUpdatedAt,
        currentStatus: frame.currentStatus,
        scheduledArrival: leg1.scheduledArrival,
        estimatedArrival,
        delayMinutes: frame.delayMinutes,
        platform: frame.platform,
        confidence: frame.confidence,
        isSimulated: true,
        statusNote: frame.statusNote,
      };
    }

    if (trainNumber === leg2.trainNumber && serviceDate === leg2.serviceDate) {
      const connectingUpdatedAt = addMinutesIso(observedAt, -1) ?? observedAt;
      return {
        trainNumber: leg2.trainNumber,
        serviceDate: leg2.serviceDate,
        observedAt,
        source: SIMULATOR_SOURCE_ID,
        sourceUpdatedAt: connectingUpdatedAt,
        currentStatus: 'on_time',
        scheduledArrival: leg2.scheduledArrival,
        estimatedArrival: leg2.scheduledArrival,
        delayMinutes: 0,
        platform: leg2.scheduledPlatform,
        confidence: 'high',
        isSimulated: true,
        statusNote: 'Connecting service scheduled on time at Agra Cantt.',
      };
    }

    return {
      trainNumber,
      serviceDate,
      observedAt,
      source: SIMULATOR_SOURCE_ID,
      sourceUpdatedAt: undefined,
      currentStatus: 'unknown',
      confidence: 'low',
      isSimulated: true,
      statusNote: `No simulated schedule found for train ${trainNumber} on ${serviceDate}.`,
    };
  }

  /**
   * Implements `TrainDataProvider.getTrainStatus` for the active scenario tick.
   */
  public async getTrainStatus(
    trainNumber: string,
    serviceDate: string,
  ): Promise<TrainStatusSnapshot> {
    return this.getTrainStatusAtTick(trainNumber, serviceDate, this.tick);
  }

  /**
   * Returns snapshots for all legs of the demo journey keyed by `${serviceDate}#${trainNumber}`,
   * ready to pass directly into `evaluateJourneyRisk`.
   */
  public getJourneySnapshots(
    tick: number = this.tick,
  ): Record<string, TrainStatusSnapshot> {
    const journey = this.getJourney();
    const map: Record<string, TrainStatusSnapshot> = {};

    for (const leg of journey.legs) {
      const key = `${leg.serviceDate}#${leg.trainNumber}`;
      map[key] = this.getTrainStatusAtTick(leg.trainNumber, leg.serviceDate, tick);
    }

    return map;
  }

  /**
   * Implements `TrainDataProvider.findAlternatives`, returning deterministic simulated
   * services departing `stationCode` strictly at or after `after`.
   */
  public async findAlternatives(
    stationCode: string,
    after: string,
  ): Promise<AlternativeService[]> {
    const normalizedStation = stationCode.trim().toUpperCase();
    const allAlternatives = createDemoAlternatives(this.anchorTime);

    return allAlternatives.filter((alt) => {
      if (alt.departureStationCode.toUpperCase() !== normalizedStation) {
        return false;
      }
      const delta = diffMinutes(alt.scheduledDeparture, after);
      return delta !== null && delta >= 0;
    });
  }

  /**
   * Evaluates and returns every step of a scenario timeline for demo playback or testing.
   */
  public getScenarioTimeline(
    scenarioId: SimulatorScenarioId = this.scenarioId,
  ): SimulatorTimelineStep[] {
    const previousScenario = this.scenarioId;
    const previousTick = this.tick;

    try {
      this.setScenario(scenarioId, 0);
      const journey = this.getJourney();
      const leg1 = journey.legs[0];
      const leg2 = journey.legs[1];
      const transfer = journey.transfers[0];
      const totalTicks = SIMULATOR_SCENARIOS[scenarioId].ticks.length;

      const steps: SimulatorTimelineStep[] = [];
      for (let i = 0; i < totalTicks; i += 1) {
        const incomingSnapshot = this.getTrainStatusAtTick(
          leg1.trainNumber,
          leg1.serviceDate,
          i,
        );
        const connectingSnapshot = this.getTrainStatusAtTick(
          leg2.trainNumber,
          leg2.serviceDate,
          i,
        );

        const assessment = evaluateConnectionRisk({
          journeyId: journey.journeyId,
          incomingLeg: leg1,
          connectingLeg: leg2,
          transfer,
          incomingSnapshot,
          connectingSnapshot,
          evaluatedAt: incomingSnapshot.observedAt,
          config: {
            freshness: {
              staleThresholdMinutes: this.staleThresholdMinutes,
            },
          },
        });

        steps.push({
          tick: i,
          observedAt: incomingSnapshot.observedAt,
          incomingSnapshot,
          connectingSnapshot,
          riskLevel: assessment.riskLevel,
          bufferMinutes: assessment.bufferMinutes,
          summary: assessment.explanation.summary,
        });
      }

      return steps;
    } finally {
      this.scenarioId = previousScenario;
      this.tick = previousTick;
    }
  }
}
