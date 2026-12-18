import type {
  ISOTimestamp,
  Journey,
  JourneyLeg,
  RiskAssessment,
} from '../../../shared/src/contracts.ts';
import {
  assessJourneyConnections,
  type JourneyConnectionEvaluation,
} from '../../functions/risk-engine/assessment.ts';
import {
  DEFAULT_SIMULATOR_ANCHOR_TIME,
  SIMULATED_SCENARIOS,
  SIMULATOR_SOURCE_ID,
  buildSimulatedAlternativeCandidates,
  buildSimulatedJourneyForFrame,
  type SimulatedScenarioId,
  type SimulatedScenarioInfo,
} from './scenarios.ts';

export interface TrainSimulatorOptions {
  scenarioId?: SimulatedScenarioId;
  tick?: number;
  anchorTime?: ISOTimestamp;
  staleThresholdMinutes?: number;
}

export interface RunSimulationOptions {
  tick?: number;
  useExpectedConnectingDeparture?: boolean;
  staleThresholdMinutes?: number;
}

export interface SimulationRunResult {
  scenario: SimulatedScenarioInfo;
  tick: number;
  /** Always `true`; simulated outputs must never be presented as live data. */
  isSimulated: true;
  /** Explicit display badge required on all simulated results. */
  simulationLabel: 'SIMULATED';
  journey: Journey;
  evaluation: JourneyConnectionEvaluation;
  contractAssessment: RiskAssessment;
}

/**
 * Deterministic, repeatable 7-scenario train simulator built directly on
 * `@winterhacks/shared` contracts (`Journey`, `JourneyLeg`, `Transfer`, `RiskAssessment`).
 *
 * Every simulated leg, journey, and evaluation explicitly sets `isSimulated: true`
 * and `simulationLabel: 'SIMULATED'`.
 */
export class DeterministicTrainSimulator {
  public readonly providerName = SIMULATOR_SOURCE_ID;
  public readonly isSimulated = true as const;

  private scenarioId: SimulatedScenarioId;
  private tick: number;
  private readonly anchorTime: ISOTimestamp;
  private readonly defaultStaleThresholdMinutes: number;

  constructor(options?: TrainSimulatorOptions) {
    this.scenarioId = options?.scenarioId ?? 'train_on_time';
    this.anchorTime = options?.anchorTime ?? DEFAULT_SIMULATOR_ANCHOR_TIME;
    this.defaultStaleThresholdMinutes = options?.staleThresholdMinutes ?? 10;
    this.tick = this.clampTick(this.scenarioId, options?.tick ?? 0);
  }

  private clampTick(scenarioId: SimulatedScenarioId, requestedTick: number): number {
    const frames = SIMULATED_SCENARIOS[scenarioId].frames;
    if (!Number.isFinite(requestedTick) || requestedTick < 0) {
      return 0;
    }
    return Math.min(Math.floor(requestedTick), frames.length - 1);
  }

  /**
   * Lists metadata for all 7 supported deterministic scenarios.
   */
  public listScenarios(): SimulatedScenarioInfo[] {
    return Object.values(SIMULATED_SCENARIOS).map((s) => s.info);
  }

  /**
   * Returns metadata for the active or specified scenario.
   */
  public getScenarioInfo(
    scenarioId: SimulatedScenarioId = this.scenarioId,
  ): SimulatedScenarioInfo {
    return SIMULATED_SCENARIOS[scenarioId].info;
  }

  /**
   * Returns the active scenario identifier.
   */
  public getScenarioId(): SimulatedScenarioId {
    return this.scenarioId;
  }

  /**
   * Switches the active scenario and optionally resets/sets the tick index.
   */
  public setScenario(scenarioId: SimulatedScenarioId, tick: number = 0): void {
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
   * Advances the active scenario by one tick (clamped at the final tick).
   */
  public advanceTick(): number {
    this.tick = this.clampTick(this.scenarioId, this.tick + 1);
    return this.tick;
  }

  /**
   * Returns the canonical `Journey` for a scenario and tick without running assessment.
   */
  public getSimulatedJourney(
    scenarioId: SimulatedScenarioId = this.scenarioId,
    tick: number = scenarioId === this.scenarioId ? this.tick : 0,
  ): Journey {
    const safeTick = this.clampTick(scenarioId, tick);
    const frame = SIMULATED_SCENARIOS[scenarioId].frames[safeTick];
    return buildSimulatedJourneyForFrame(scenarioId, frame, this.anchorTime);
  }

  /**
   * Looks up a single simulated `JourneyLeg` by `trainNumber` for the given scenario/tick.
   * Returns `null` for unknown trains (never fabricates a missing train).
   */
  public getLegStatus(
    trainNumber: string,
    scenarioId: SimulatedScenarioId = this.scenarioId,
    tick: number = scenarioId === this.scenarioId ? this.tick : 0,
  ): JourneyLeg | null {
    const journey = this.getSimulatedJourney(scenarioId, tick);
    return journey.legs.find((leg) => leg.trainNumber === trainNumber) ?? null;
  }

  /**
   * Runs a deterministic simulation and evaluates its connection risks.
   */
  public runScenario(
    scenarioId: SimulatedScenarioId = this.scenarioId,
    options?: RunSimulationOptions,
  ): SimulationRunResult {
    const safeTick = this.clampTick(
      scenarioId,
      options?.tick ?? (scenarioId === this.scenarioId ? this.tick : 0),
    );
    const scenario = SIMULATED_SCENARIOS[scenarioId];
    const frame = scenario.frames[safeTick];
    const rawJourney = buildSimulatedJourneyForFrame(scenarioId, frame, this.anchorTime);

    const evaluation = assessJourneyConnections({
      journey: rawJourney,
      staleThresholdMinutes:
        options?.staleThresholdMinutes ?? this.defaultStaleThresholdMinutes,
      useExpectedConnectingDeparture: options?.useExpectedConnectingDeparture,
    });

    const evaluatedJourney: Journey = {
      ...rawJourney,
      transfers: evaluation.updatedTransfers,
    };

    return {
      scenario: scenario.info,
      tick: safeTick,
      isSimulated: true,
      simulationLabel: 'SIMULATED',
      journey: evaluatedJourney,
      evaluation,
      contractAssessment: evaluation.contractAssessment,
    };
  }

  /**
   * Returns every deterministic frame evaluation across a scenario's timeline.
   */
  public getScenarioTimeline(
    scenarioId: SimulatedScenarioId = this.scenarioId,
  ): SimulationRunResult[] {
    const total = SIMULATED_SCENARIOS[scenarioId].frames.length;
    const results: SimulationRunResult[] = [];
    for (let i = 0; i < total; i += 1) {
      results.push(this.runScenario(scenarioId, { tick: i }));
    }
    return results;
  }

  /**
   * Returns deterministic simulated alternative leg chains for recovery testing.
   */
  public getSimulatedAlternativeLegs(): JourneyLeg[][] {
    return buildSimulatedAlternativeCandidates(this.anchorTime);
  }
}
