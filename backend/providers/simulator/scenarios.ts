import { addMinutesIso } from '../../shared/time.ts';
import type {
  AlternativeService,
  ConfidenceLevel,
  Journey,
  RiskLevel,
  SimulatorScenarioId,
  TrainOperationalStatus,
} from '../../shared/types.ts';

/**
 * Default deterministic anchor timestamp used by the simulator ("8:15 PM" demo storyline).
 */
export const DEFAULT_SIMULATOR_ANCHOR_TIME = '2026-12-18T20:15:00+05:30';
export const DEFAULT_SIMULATOR_SERVICE_DATE = '2026-12-18';
export const SIMULATOR_SOURCE_ID = 'fog-mode-simulator';

/**
 * Single deterministic frame within a simulator scenario timeline.
 */
export interface SimulatorTickSpec {
  tick: number;
  /** Minutes offset from the scenario anchor time for `observedAt`. */
  observedOffsetMinutes: number;
  /** Minutes offset from the scenario anchor time for `sourceUpdatedAt` (omit to simulate missing timestamp). */
  sourceUpdatedOffsetMinutes?: number;
  currentStatus: TrainOperationalStatus;
  /** Delay in minutes added to Leg 1 scheduled arrival (omit when unknown/missing). */
  delayMinutes?: number;
  /** Optional explicit omission of estimatedArrival even when delayed/unknown. */
  omitEstimatedArrival?: boolean;
  platform?: string;
  confidence: ConfidenceLevel;
  statusNote: string;
}

/**
 * Metadata describing one of the 7 repeatable demo scenarios.
 */
export interface SimulatorScenarioInfo {
  id: SimulatorScenarioId;
  name: string;
  description: string;
  expectedRiskProgression: RiskLevel[];
  totalTicks: number;
}

export interface ScenarioDefinition {
  info: SimulatorScenarioInfo;
  ticks: SimulatorTickSpec[];
}

/**
 * Creates the canonical 2-leg demo journey aligned with `PROJECT_DETAILS.md`
 * (35 min scheduled transfer at Agra Cantt, 15 min estimated transfer time).
 */
export function createDemoJourney(anchorTime: string = DEFAULT_SIMULATOR_ANCHOR_TIME): Journey {
  const serviceDate = anchorTime.slice(0, 10);
  const leg1Departure = addMinutesIso(anchorTime, -105) ?? '2026-12-18T18:30:00+05:30';
  const leg1Arrival = addMinutesIso(anchorTime, 3) ?? '2026-12-18T20:18:00+05:30';
  const leg2Departure = addMinutesIso(anchorTime, 38) ?? '2026-12-18T20:53:00+05:30';
  const leg2Arrival = addMinutesIso(anchorTime, 175) ?? '2026-12-18T23:10:00+05:30';

  return {
    journeyId: 'demo-journey-01',
    userId: 'demo-user-01',
    title: 'Evening Express Connection (NDLS → AGC → JHS)',
    status: 'active',
    legs: [
      {
        legId: 'leg-01',
        trainNumber: '12051',
        trainName: 'Winter Fog Express',
        originStationCode: 'NDLS',
        originStationName: 'New Delhi',
        destinationStationCode: 'AGC',
        destinationStationName: 'Agra Cantt',
        scheduledDeparture: leg1Departure,
        scheduledArrival: leg1Arrival,
        serviceDate,
        scheduledPlatform: '2',
      },
      {
        legId: 'leg-02',
        trainNumber: '22415',
        trainName: 'Northern Connector',
        originStationCode: 'AGC',
        originStationName: 'Agra Cantt',
        destinationStationCode: 'JHS',
        destinationStationName: 'Jhansi Junction',
        scheduledDeparture: leg2Departure,
        scheduledArrival: leg2Arrival,
        serviceDate,
        scheduledPlatform: '4',
      },
    ],
    transfers: [
      {
        transferId: 'transfer-01',
        fromLegId: 'leg-01',
        toLegId: 'leg-02',
        stationCode: 'AGC',
        stationName: 'Agra Cantt',
        scheduledConnectionMinutes: 35,
        minimumTransferMinutes: 10,
        walkingMinutes: 8,
        walkingMinutesSource: 'station_data',
        platformChange: 'different',
        fromPlatform: '2',
        toPlatform: '4',
      },
    ],
    notificationPreferences: {
      enabled: true,
      channels: ['in_app'],
      notifyOnRiskLevels: ['watch', 'high', 'missed'],
      notifyOnStaleData: true,
      notifyOnPlatformChange: true,
    },
    createdAt: anchorTime,
    updatedAt: anchorTime,
  };
}

/**
 * Deterministic alternative services departing from AGC toward JHS after the missed/at-risk window.
 */
export function createDemoAlternatives(
  anchorTime: string = DEFAULT_SIMULATOR_ANCHOR_TIME,
): AlternativeService[] {
  const observedAt = anchorTime;
  const sourceUpdatedAt = addMinutesIso(anchorTime, -1) ?? anchorTime;
  const notice =
    'Simulated alternative service. Verify real-time availability, platform, and ticket rules with the official rail operator.';

  return [
    {
      alternativeId: 'alt-agc-jhs-01',
      trainNumber: '12628',
      trainName: 'Karnataka Evening Link',
      departureStationCode: 'AGC',
      departureStationName: 'Agra Cantt',
      arrivalStationCode: 'JHS',
      arrivalStationName: 'Jhansi Junction',
      scheduledDeparture: addMinutesIso(anchorTime, 60) ?? '2026-12-18T21:15:00+05:30',
      estimatedDeparture: addMinutesIso(anchorTime, 60) ?? '2026-12-18T21:15:00+05:30',
      scheduledArrival: addMinutesIso(anchorTime, 190) ?? '2026-12-18T23:25:00+05:30',
      estimatedArrival: addMinutesIso(anchorTime, 190) ?? '2026-12-18T23:25:00+05:30',
      transfersCount: 0,
      platform: '3',
      source: SIMULATOR_SOURCE_ID,
      sourceUpdatedAt,
      observedAt,
      confidence: 'high',
      isSimulated: true,
      operatorVerificationNotice: notice,
    },
    {
      alternativeId: 'alt-agc-jhs-02',
      trainNumber: '12156',
      trainName: 'Bhopal Superfast',
      departureStationCode: 'AGC',
      departureStationName: 'Agra Cantt',
      arrivalStationCode: 'JHS',
      arrivalStationName: 'Jhansi Junction',
      scheduledDeparture: addMinutesIso(anchorTime, 90) ?? '2026-12-18T21:45:00+05:30',
      estimatedDeparture: addMinutesIso(anchorTime, 95) ?? '2026-12-18T21:50:00+05:30',
      scheduledArrival: addMinutesIso(anchorTime, 225) ?? '2026-12-19T00:00:00+05:30',
      estimatedArrival: addMinutesIso(anchorTime, 230) ?? '2026-12-19T00:05:00+05:30',
      transfersCount: 0,
      platform: '5',
      source: SIMULATOR_SOURCE_ID,
      sourceUpdatedAt,
      observedAt,
      confidence: 'medium',
      isSimulated: true,
      operatorVerificationNotice: notice,
    },
    {
      alternativeId: 'alt-agc-jhs-03',
      trainNumber: '11078',
      trainName: 'Jhelum Night Special',
      departureStationCode: 'AGC',
      departureStationName: 'Agra Cantt',
      arrivalStationCode: 'JHS',
      arrivalStationName: 'Jhansi Junction',
      scheduledDeparture: addMinutesIso(anchorTime, 125) ?? '2026-12-18T22:20:00+05:30',
      estimatedDeparture: addMinutesIso(anchorTime, 125) ?? '2026-12-18T22:20:00+05:30',
      scheduledArrival: addMinutesIso(anchorTime, 275) ?? '2026-12-19T00:50:00+05:30',
      estimatedArrival: addMinutesIso(anchorTime, 275) ?? '2026-12-19T00:50:00+05:30',
      transfersCount: 0,
      platform: '1',
      source: SIMULATOR_SOURCE_ID,
      sourceUpdatedAt,
      observedAt,
      confidence: 'high',
      isSimulated: true,
      operatorVerificationNotice: notice,
    },
  ];
}

/**
 * Seven repeatable, deterministic demo scenarios covering all required Fog Mode behaviors.
 */
export const SIMULATOR_SCENARIOS: Readonly<Record<SimulatorScenarioId, ScenarioDefinition>> = {
  on_time: {
    info: {
      id: 'on_time',
      name: 'On-Time Operations',
      description: 'Incoming train runs on schedule; 20-minute buffer remains SAFE across ticks.',
      expectedRiskProgression: ['safe', 'safe', 'safe'],
      totalTicks: 3,
    },
    ticks: [
      {
        tick: 0,
        observedOffsetMinutes: 0,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Train 12051 running on schedule approaching Agra Cantt.',
      },
      {
        tick: 1,
        observedOffsetMinutes: 1,
        sourceUpdatedOffsetMinutes: 0,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Clear signal ahead; arrival estimate confirmed on time.',
      },
      {
        tick: 2,
        observedOffsetMinutes: 2,
        sourceUpdatedOffsetMinutes: 1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Approaching platform 2 on time.',
      },
    ],
  },

  increasing_delay: {
    info: {
      id: 'increasing_delay',
      name: 'Increasing Fog Delay',
      description:
        'Delay worsens progressively from 0 min (SAFE) to +10 min (WATCH), +17 min (HIGH RISK), and +27 min (MISSED).',
      expectedRiskProgression: ['safe', 'watch', 'high', 'missed'],
      totalTicks: 4,
    },
    ticks: [
      {
        tick: 0,
        observedOffsetMinutes: 0,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Departed prior junction on schedule.',
      },
      {
        tick: 1,
        observedOffsetMinutes: 3,
        sourceUpdatedOffsetMinutes: 2,
        currentStatus: 'delayed',
        delayMinutes: 10,
        platform: '2',
        confidence: 'high',
        statusNote: 'Reduced speed due to dense winter fog corridor (+10 min).',
      },
      {
        tick: 2,
        observedOffsetMinutes: 6,
        sourceUpdatedOffsetMinutes: 5,
        currentStatus: 'delayed',
        delayMinutes: 17,
        platform: '2',
        confidence: 'medium',
        statusNote: 'Signal queueing outside AGC; delay increased to +17 min.',
      },
      {
        tick: 3,
        observedOffsetMinutes: 10,
        sourceUpdatedOffsetMinutes: 9,
        currentStatus: 'delayed',
        delayMinutes: 27,
        platform: '2',
        confidence: 'medium',
        statusNote: 'Held at outer signal; delay reached +27 min (-7 min buffer).',
      },
    ],
  },

  decreasing_delay: {
    info: {
      id: 'decreasing_delay',
      name: 'Recovering Delay',
      description:
        'Train starts +19 min late (HIGH RISK) and recovers slack across ticks back to WATCH and SAFE.',
      expectedRiskProgression: ['high', 'watch', 'safe'],
      totalTicks: 3,
    },
    ticks: [
      {
        tick: 0,
        observedOffsetMinutes: 0,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'delayed',
        delayMinutes: 19,
        platform: '2',
        confidence: 'medium',
        statusNote: 'Initial +19 min delay reported after earlier congestion.',
      },
      {
        tick: 1,
        observedOffsetMinutes: 3,
        sourceUpdatedOffsetMinutes: 2,
        currentStatus: 'delayed',
        delayMinutes: 11,
        platform: '2',
        confidence: 'high',
        statusNote: 'Cleared congestion; making up time (+11 min delay).',
      },
      {
        tick: 2,
        observedOffsetMinutes: 6,
        sourceUpdatedOffsetMinutes: 5,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Schedule padding absorbed delay; back on time.',
      },
    ],
  },

  sudden_delay: {
    info: {
      id: 'sudden_delay',
      name: 'Sudden Disruption',
      description:
        'Train runs on time initially before an abrupt fog/signal restriction pushes risk from SAFE directly to HIGH RISK and MISSED.',
      expectedRiskProgression: ['safe', 'safe', 'high', 'missed'],
      totalTicks: 4,
    },
    ticks: [
      {
        tick: 0,
        observedOffsetMinutes: 0,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Normal running; no restrictions reported.',
      },
      {
        tick: 1,
        observedOffsetMinutes: 2,
        sourceUpdatedOffsetMinutes: 1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Maintaining scheduled speed.',
      },
      {
        tick: 2,
        observedOffsetMinutes: 4,
        sourceUpdatedOffsetMinutes: 3,
        currentStatus: 'delayed',
        delayMinutes: 18,
        platform: '6',
        confidence: 'medium',
        statusNote: 'Sudden fog restriction & platform diversion to platform 6 (+18 min).',
      },
      {
        tick: 3,
        observedOffsetMinutes: 7,
        sourceUpdatedOffsetMinutes: 6,
        currentStatus: 'delayed',
        delayMinutes: 24,
        platform: '6',
        confidence: 'medium',
        statusNote: 'Extended single-line caution order (+24 min).',
      },
    ],
  },

  missing_data: {
    info: {
      id: 'missing_data',
      name: 'Missing Telemetry',
      description:
        'Upstream feed drops arrival estimate and status; Fog Mode surfaces UNKNOWN rather than guessing on-time.',
      expectedRiskProgression: ['safe', 'unknown', 'unknown'],
      totalTicks: 3,
    },
    ticks: [
      {
        tick: 0,
        observedOffsetMinutes: 0,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Initial telemetry available and on time.',
      },
      {
        tick: 1,
        observedOffsetMinutes: 3,
        sourceUpdatedOffsetMinutes: undefined,
        currentStatus: 'unknown',
        delayMinutes: undefined,
        omitEstimatedArrival: true,
        platform: undefined,
        confidence: 'low',
        statusNote: 'Upstream telemetry feed unavailable; ETA and delay omitted.',
      },
      {
        tick: 2,
        observedOffsetMinutes: 6,
        sourceUpdatedOffsetMinutes: undefined,
        currentStatus: 'unknown',
        delayMinutes: undefined,
        omitEstimatedArrival: true,
        platform: undefined,
        confidence: 'low',
        statusNote: 'Telemetry blackout continues; status remains unknown.',
      },
    ],
  },

  stale_data: {
    info: {
      id: 'stale_data',
      name: 'Stale Upstream Snapshot',
      description:
        'Upstream source stops updating while observation clock advances, aging past the 10-minute threshold into UNKNOWN.',
      expectedRiskProgression: ['safe', 'safe', 'unknown'],
      totalTicks: 3,
    },
    ticks: [
      {
        tick: 0,
        observedOffsetMinutes: 0,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Fresh telemetry received (1 min old).',
      },
      {
        tick: 1,
        observedOffsetMinutes: 6,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'No new upstream update (7 min old; aging).',
      },
      {
        tick: 2,
        observedOffsetMinutes: 14,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'on_time',
        delayMinutes: 0,
        platform: '2',
        confidence: 'high',
        statusNote: 'Last upstream update was 15 min ago; data is stale and untrusted.',
      },
    ],
  },

  missed_connection: {
    info: {
      id: 'missed_connection',
      name: 'Missed Connection',
      description:
        'Severe incoming delay produces a negative buffer (-7 min -> MISSED) with simulated recovery alternatives.',
      expectedRiskProgression: ['missed', 'missed'],
      totalTicks: 2,
    },
    ticks: [
      {
        tick: 0,
        observedOffsetMinutes: 0,
        sourceUpdatedOffsetMinutes: -1,
        currentStatus: 'delayed',
        delayMinutes: 27,
        platform: '2',
        confidence: 'high',
        statusNote: 'Train 12051 delayed +27 min; predicted arrival leaves -7 min buffer.',
      },
      {
        tick: 1,
        observedOffsetMinutes: 5,
        sourceUpdatedOffsetMinutes: 4,
        currentStatus: 'delayed',
        delayMinutes: 30,
        platform: '2',
        confidence: 'high',
        statusNote: 'Delay confirmed at +30 min; connecting train 22415 cannot be caught.',
      },
    ],
  },
};
