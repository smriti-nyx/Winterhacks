import type {
  DataProvenance,
  DataStatus,
  ISOTimestamp,
  Journey,
  JourneyLeg,
  RiskLevel,
  Transfer,
} from '../../../shared/src/contracts.ts';
import type { ConnectionStatus } from '../../functions/risk-engine/classification.ts';
import { addMinutesIso } from '../../shared/time.ts';

export const SIMULATOR_SOURCE_ID = 'fog-mode-simulator';
export const DEFAULT_SIMULATOR_ANCHOR_TIME: ISOTimestamp = '2026-12-18T14:45:00Z';

/**
 * Seven deterministic simulator scenarios required by Fog Mode Phase 3.
 */
export type SimulatedScenarioId =
  | 'train_on_time'
  | 'minor_delay'
  | 'major_delay'
  | 'severe_delay'
  | 'connecting_train_delayed'
  | 'connection_missed'
  | 'missing_or_stale_data';

export interface SimulatedScenarioInfo {
  id: SimulatedScenarioId;
  name: string;
  description: string;
  expectedStatus: ConnectionStatus;
  expectedRiskLevel: RiskLevel;
  totalTicks: number;
}

export interface SimulatedTickFrame {
  tick: number;
  fetchedOffsetMinutes: number;
  sourceOffsetMinutes: number | null;
  incomingStatus: DataStatus;
  incomingDelayMinutes: number | null;
  omitIncomingExpectedArrival?: boolean;
  connectingDelayMinutes: number;
  connectingStatus?: DataStatus;
  note: string;
}

export interface SimulatedScenarioDefinition {
  info: SimulatedScenarioInfo;
  frames: SimulatedTickFrame[];
}

function buildSimulatedProvenance(params: {
  status: DataStatus;
  fetchedAt: ISOTimestamp;
  sourceTimestamp: ISOTimestamp | null;
  note: string;
}): DataProvenance {
  return {
    source: SIMULATOR_SOURCE_ID,
    status: params.status,
    isSimulated: true,
    fetchedAt: params.fetchedAt,
    sourceTimestamp: params.sourceTimestamp,
    note: params.note.startsWith('SIMULATED:') ? params.note : `SIMULATED: ${params.note}`,
  };
}

/**
 * Builds a deterministic canonical `Journey` (`@winterhacks/shared`) for a given scenario frame.
 */
export function buildSimulatedJourneyForFrame(
  scenarioId: SimulatedScenarioId,
  frame: SimulatedTickFrame,
  anchorTime: ISOTimestamp = DEFAULT_SIMULATOR_ANCHOR_TIME,
): Journey {
  const fetchedAt =
    addMinutesIso(anchorTime, frame.fetchedOffsetMinutes) ?? anchorTime;
  const sourceTimestamp =
    frame.sourceOffsetMinutes !== null
      ? addMinutesIso(anchorTime, frame.sourceOffsetMinutes)
      : null;

  // Leg 1: NDLS -> AGC (scheduled arrival = anchor + 3 min; e.g. 14:48Z)
  const leg1ScheduledDeparture = addMinutesIso(anchorTime, -105) ?? '2026-12-18T13:00:00Z';
  const leg1ScheduledArrival = addMinutesIso(anchorTime, 3) ?? '2026-12-18T14:48:00Z';
  const leg1ExpectedArrival =
    !frame.omitIncomingExpectedArrival && frame.incomingDelayMinutes !== null
      ? addMinutesIso(leg1ScheduledArrival, frame.incomingDelayMinutes)
      : null;

  // Leg 2: AGC -> JHS (scheduled departure = anchor + 38 min; 35 min after leg 1 arrival)
  const leg2ScheduledDeparture = addMinutesIso(anchorTime, 38) ?? '2026-12-18T15:23:00Z';
  const leg2ScheduledArrival = addMinutesIso(anchorTime, 175) ?? '2026-12-18T17:40:00Z';
  const leg2ExpectedDeparture = addMinutesIso(
    leg2ScheduledDeparture,
    frame.connectingDelayMinutes,
  );
  const leg2ExpectedArrival = addMinutesIso(
    leg2ScheduledArrival,
    frame.connectingDelayMinutes,
  );

  const leg1: JourneyLeg = {
    legId: 'leg-01',
    trainNumber: '12051',
    trainName: 'Winter Fog Express (Simulated)',
    originStation: 'NDLS',
    destinationStation: 'AGC',
    scheduledDeparture: leg1ScheduledDeparture,
    scheduledArrival: leg1ScheduledArrival,
    expectedDeparture: leg1ScheduledDeparture,
    expectedArrival: leg1ExpectedArrival,
    delayMinutes: frame.incomingDelayMinutes,
    provenance: buildSimulatedProvenance({
      status: frame.incomingStatus,
      fetchedAt,
      sourceTimestamp,
      note: frame.note,
    }),
  };

  const leg2: JourneyLeg = {
    legId: 'leg-02',
    trainNumber: '22415',
    trainName: 'Northern Connector (Simulated)',
    originStation: 'AGC',
    destinationStation: 'JHS',
    scheduledDeparture: leg2ScheduledDeparture,
    scheduledArrival: leg2ScheduledArrival,
    expectedDeparture: leg2ExpectedDeparture,
    expectedArrival: leg2ExpectedArrival,
    delayMinutes: frame.connectingDelayMinutes,
    provenance: buildSimulatedProvenance({
      status: frame.connectingStatus ?? 'SIMULATED',
      fetchedAt,
      sourceTimestamp: addMinutesIso(fetchedAt, -1) ?? fetchedAt,
      note:
        frame.connectingDelayMinutes > 0
          ? `Connecting service delayed +${frame.connectingDelayMinutes} min.`
          : 'Connecting service running on schedule.',
    }),
  };

  const transfer: Transfer = {
    transferId: 'transfer-01',
    stationCode: 'AGC',
    fromLegId: leg1.legId,
    toLegId: leg2.legId,
    scheduledBufferMinutes: 20,
    effectiveBufferMinutes: null,
    minimumRequiredMinutes: 15,
    riskLevel: 'LOW',
  };

  return {
    journeyId: `sim-${scenarioId}-t${frame.tick}`,
    legs: [leg1, leg2],
    transfers: [transfer],
    createdAt: anchorTime,
    updatedAt: fetchedAt,
  };
}

/**
 * Deterministic alternative candidate legs from AGC -> JHS used by Recovery Engine & simulator.
 * Every leg explicitly carries `isSimulated: true`.
 */
export function buildSimulatedAlternativeCandidates(
  anchorTime: ISOTimestamp = DEFAULT_SIMULATOR_ANCHOR_TIME,
): JourneyLeg[][] {
  const fetchedAt = anchorTime;
  const sourceTimestamp = addMinutesIso(anchorTime, -1) ?? anchorTime;

  const makeAltLeg = (params: {
    legId: string;
    trainNumber: string;
    trainName: string;
    depOffsetMin: number;
    arrOffsetMin: number;
    delayMinutes: number;
    status?: DataStatus;
    sourceAgeOffsetMin?: number;
  }): JourneyLeg => {
    const scheduledDeparture = addMinutesIso(anchorTime, params.depOffsetMin) ?? anchorTime;
    const scheduledArrival = addMinutesIso(anchorTime, params.arrOffsetMin) ?? anchorTime;
    const expectedDeparture = addMinutesIso(scheduledDeparture, params.delayMinutes);
    const expectedArrival = addMinutesIso(scheduledArrival, params.delayMinutes);

    return {
      legId: params.legId,
      trainNumber: params.trainNumber,
      trainName: params.trainName,
      originStation: 'AGC',
      destinationStation: 'JHS',
      scheduledDeparture,
      scheduledArrival,
      expectedDeparture,
      expectedArrival,
      delayMinutes: params.delayMinutes,
      provenance: buildSimulatedProvenance({
        status: params.status ?? 'SIMULATED',
        fetchedAt,
        sourceTimestamp:
          params.sourceAgeOffsetMin !== undefined
            ? addMinutesIso(anchorTime, params.sourceAgeOffsetMin)
            : sourceTimestamp,
        note: `Alternative simulated service ${params.trainNumber} (${params.trainName}).`,
      }),
    };
  };

  return [
    [
      makeAltLeg({
        legId: 'alt-leg-early',
        trainNumber: '12002',
        trainName: 'Shatabdi Express (Simulated)',
        depOffsetMin: 40,
        arrOffsetMin: 160,
        delayMinutes: 0,
      }),
    ],
    [
      makeAltLeg({
        legId: 'alt-leg-12628',
        trainNumber: '12628',
        trainName: 'Karnataka Evening Link (Simulated)',
        depOffsetMin: 65,
        arrOffsetMin: 195,
        delayMinutes: 0,
      }),
    ],
    [
      makeAltLeg({
        legId: 'alt-leg-12156',
        trainNumber: '12156',
        trainName: 'Bhopal Superfast (Simulated)',
        depOffsetMin: 55,
        arrOffsetMin: 220,
        delayMinutes: 5,
      }),
    ],
    [
      makeAltLeg({
        legId: 'alt-leg-11078',
        trainNumber: '11078',
        trainName: 'Jhelum Night Special (Simulated)',
        depOffsetMin: 110,
        arrOffsetMin: 260,
        delayMinutes: 0,
      }),
    ],
  ];
}

/**
 * Registry of all 7 deterministic scenarios.
 */
export const SIMULATED_SCENARIOS: Readonly<
  Record<SimulatedScenarioId, SimulatedScenarioDefinition>
> = {
  train_on_time: {
    info: {
      id: 'train_on_time',
      name: 'Train On Time',
      description: 'Incoming train runs on schedule; remaining buffer is 20 min (SAFE).',
      expectedStatus: 'SAFE',
      expectedRiskLevel: 'LOW',
      totalTicks: 2,
    },
    frames: [
      {
        tick: 0,
        fetchedOffsetMinutes: 0,
        sourceOffsetMinutes: -1,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 0,
        connectingDelayMinutes: 0,
        note: 'Train 12051 running on time approaching AGC.',
      },
      {
        tick: 1,
        fetchedOffsetMinutes: 2,
        sourceOffsetMinutes: 1,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 0,
        connectingDelayMinutes: 0,
        note: 'Final approach clear; confirmed on schedule.',
      },
    ],
  },

  minor_delay: {
    info: {
      id: 'minor_delay',
      name: 'Minor Delay',
      description: 'Incoming train delayed +10 min; remaining buffer drops to 10 min (WATCH).',
      expectedStatus: 'WATCH',
      expectedRiskLevel: 'MEDIUM',
      totalTicks: 2,
    },
    frames: [
      {
        tick: 0,
        fetchedOffsetMinutes: 0,
        sourceOffsetMinutes: -1,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 10,
        connectingDelayMinutes: 0,
        note: 'Mild winter fog speed restriction (+10 min delay).',
      },
      {
        tick: 1,
        fetchedOffsetMinutes: 3,
        sourceOffsetMinutes: 2,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 12,
        connectingDelayMinutes: 0,
        note: 'Delay steady at +12 min; 8 min buffer remaining.',
      },
    ],
  },

  major_delay: {
    info: {
      id: 'major_delay',
      name: 'Major Delay',
      description: 'Incoming train delayed +18 min; remaining buffer is 2 min (HIGH_RISK).',
      expectedStatus: 'HIGH_RISK',
      expectedRiskLevel: 'HIGH',
      totalTicks: 2,
    },
    frames: [
      {
        tick: 0,
        fetchedOffsetMinutes: 0,
        sourceOffsetMinutes: -1,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 18,
        connectingDelayMinutes: 0,
        note: 'Heavy fog corridor queueing (+18 min delay; tight 2 min buffer).',
      },
      {
        tick: 1,
        fetchedOffsetMinutes: 3,
        sourceOffsetMinutes: 2,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 19,
        connectingDelayMinutes: 0,
        note: 'Outer signal hold (+19 min delay; 1 min buffer remaining).',
      },
    ],
  },

  severe_delay: {
    info: {
      id: 'severe_delay',
      name: 'Severe Delay',
      description: 'Incoming train delayed +25 min; remaining buffer is -5 min (MISSED).',
      expectedStatus: 'MISSED',
      expectedRiskLevel: 'CRITICAL',
      totalTicks: 2,
    },
    frames: [
      {
        tick: 0,
        fetchedOffsetMinutes: 0,
        sourceOffsetMinutes: -1,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 25,
        connectingDelayMinutes: 0,
        note: 'Dense fog speed caution (+25 min delay; -5 min buffer).',
      },
      {
        tick: 1,
        fetchedOffsetMinutes: 4,
        sourceOffsetMinutes: 3,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 28,
        connectingDelayMinutes: 0,
        note: 'Delay worsened to +28 min (-8 min buffer).',
      },
    ],
  },

  connecting_train_delayed: {
    info: {
      id: 'connecting_train_delayed',
      name: 'Connecting Train Delayed',
      description:
        'Incoming train delayed +22 min while connecting train is delayed +15 min (conservative MISSED vs expected-departure WATCH).',
      expectedStatus: 'MISSED',
      expectedRiskLevel: 'CRITICAL',
      totalTicks: 1,
    },
    frames: [
      {
        tick: 0,
        fetchedOffsetMinutes: 0,
        sourceOffsetMinutes: -1,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 22,
        connectingDelayMinutes: 15,
        note: 'Incoming +22 min delay; connecting train 22415 also delayed +15 min.',
      },
    ],
  },

  connection_missed: {
    info: {
      id: 'connection_missed',
      name: 'Connection Missed',
      description:
        'Incoming train delayed +30 min leaving -10 min buffer (MISSED); triggers recovery options.',
      expectedStatus: 'MISSED',
      expectedRiskLevel: 'CRITICAL',
      totalTicks: 2,
    },
    frames: [
      {
        tick: 0,
        fetchedOffsetMinutes: 0,
        sourceOffsetMinutes: -1,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 30,
        connectingDelayMinutes: 0,
        note: 'Incoming train delayed +30 min; transfer at AGC missed (-10 min buffer).',
      },
      {
        tick: 1,
        fetchedOffsetMinutes: 5,
        sourceOffsetMinutes: 4,
        incomingStatus: 'SIMULATED',
        incomingDelayMinutes: 32,
        connectingDelayMinutes: 0,
        note: 'Confirmed missed connection (+32 min delay).',
      },
    ],
  },

  missing_or_stale_data: {
    info: {
      id: 'missing_or_stale_data',
      name: 'Missing or Stale Train Data',
      description:
        'Tick 0 simulates STALE upstream snapshot (18 min old); Tick 1 simulates MISSING arrival telemetry. Both resolve to UNKNOWN.',
      expectedStatus: 'UNKNOWN',
      expectedRiskLevel: 'HIGH',
      totalTicks: 2,
    },
    frames: [
      {
        tick: 0,
        fetchedOffsetMinutes: 0,
        sourceOffsetMinutes: -18,
        incomingStatus: 'STALE',
        incomingDelayMinutes: 0,
        connectingDelayMinutes: 0,
        note: 'Upstream feed stalled 18 minutes ago; data is STALE.',
      },
      {
        tick: 1,
        fetchedOffsetMinutes: 3,
        sourceOffsetMinutes: null,
        incomingStatus: 'MISSING',
        incomingDelayMinutes: null,
        omitIncomingExpectedArrival: true,
        connectingDelayMinutes: 0,
        note: 'Telemetry blackout; expectedArrival and delayMinutes are MISSING.',
      },
    ],
  },
};
