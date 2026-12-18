# Fog Mode — Backend Core Intelligence Interfaces

> **Scope:** Core domain models, data freshness utilities, Connection Risk Engine, and Deterministic 7-Scenario Train Simulator (`backend/shared/`, `backend/functions/risk-engine/`, `backend/providers/simulator/`).
> **Design Principles:** Pure TypeScript, zero React or AWS SDK dependencies, deterministic calculations, explicit `isSimulated` labelling, and honest `unknown` handling for missing/stale/contradictory data.

---

## 1. Canonical Domain Types (`backend/shared/types.ts`)

### Journey & Transfer Models

```ts
export type JourneyStatus = 'draft' | 'active' | 'completed' | 'cancelled';
export type PlatformChangeStatus = 'unknown' | 'same' | 'different';
export type WalkingMinutesSource = 'station_data' | 'user_configured' | 'conservative_default';
export type MobilityAid = 'none' | 'wheelchair' | 'stroller' | 'luggage' | 'elderly_assistance';

export interface AccessibilityRequirements {
  requiresStepFreeAccess?: boolean;
  mobilityAid?: MobilityAid;
  extraTransferMinutes?: number;
  notes?: string;
}

export interface NotificationPreferences {
  enabled: boolean;
  channels: Array<'in_app' | 'email' | 'sms'>;
  notifyOnRiskLevels: RiskLevel[];
  notifyOnStaleData: boolean;
  notifyOnPlatformChange: boolean;
  quietHours?: {
    start: string; // HH:mm
    end: string;   // HH:mm
  };
}

export interface JourneyLeg {
  legId: string;
  trainNumber: string;
  trainName: string;
  originStationCode: string;
  originStationName?: string;
  destinationStationCode: string;
  destinationStationName?: string;
  scheduledDeparture: string; // ISO-8601 with timezone
  scheduledArrival: string;   // ISO-8601 with timezone
  serviceDate: string;        // YYYY-MM-DD
  scheduledPlatform?: string;
  actualPlatform?: string;
  providerReference?: string;
}

export interface Transfer {
  transferId: string;
  fromLegId: string;
  toLegId: string;
  stationCode: string;
  stationName?: string;
  scheduledConnectionMinutes: number;
  minimumTransferMinutes: number;
  walkingMinutes?: number;
  walkingMinutesSource?: WalkingMinutesSource;
  platformChange: PlatformChangeStatus;
  fromPlatform?: string;
  toPlatform?: string;
  accessibilityRequirements?: AccessibilityRequirements;
}

export interface Journey {
  journeyId: string;
  userId: string;
  title?: string;
  status: JourneyStatus;
  legs: JourneyLeg[];
  transfers: Transfer[];
  notificationPreferences: NotificationPreferences;
  createdAt: string;
  updatedAt: string;
}
```

### Train Status & Provider Models

```ts
export type TrainOperationalStatus = 'on_time' | 'delayed' | 'cancelled' | 'unknown';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface TrainStatusSnapshot {
  trainNumber: string;
  serviceDate: string;
  observedAt: string;        // ISO-8601 timestamp when snapshot was recorded
  source: string;            // e.g. 'fog-mode-simulator' or live feed identifier
  sourceUpdatedAt?: string;  // ISO-8601 timestamp of upstream source update
  currentStatus: TrainOperationalStatus;
  scheduledArrival?: string;
  estimatedArrival?: string;
  delayMinutes?: number;
  platform?: string;
  confidence: ConfidenceLevel;
  isSimulated: boolean;      // MUST be true for simulator data; never masquerades as live
  statusNote?: string;
}

export interface AlternativeService {
  alternativeId: string;
  trainNumber: string;
  trainName: string;
  departureStationCode: string;
  departureStationName?: string;
  arrivalStationCode: string;
  arrivalStationName?: string;
  scheduledDeparture: string;
  estimatedDeparture?: string;
  scheduledArrival: string;
  estimatedArrival?: string;
  transfersCount: number;
  platform?: string;
  source: string;
  sourceUpdatedAt?: string;
  observedAt: string;
  confidence: ConfidenceLevel;
  isSimulated: boolean;
  operatorVerificationNotice: string;
}

export interface TrainDataProvider {
  readonly providerName: string;
  readonly isSimulated: boolean;
  getTrainStatus(trainNumber: string, serviceDate: string): Promise<TrainStatusSnapshot>;
  findAlternatives(stationCode: string, after: string): Promise<AlternativeService[]>;
}
```

### Data Freshness Models

```ts
export type FreshnessStatus = 'fresh' | 'aging' | 'stale' | 'unknown';
export type DataDisplayState = 'live' | 'delayed' | 'stale' | 'unknown' | 'simulated';

export interface FreshnessThresholds {
  freshMaxAgeMinutes: number;    // default: 5
  staleThresholdMinutes: number; // default: 10
  maxFutureSkewMinutes: number;  // default: 1
}

export interface DataFreshness {
  status: FreshnessStatus;
  displayState: DataDisplayState;
  source: string;
  sourceUpdatedAt?: string;
  observedAt: string;
  evaluatedAt: string;
  ageMinutes: number | null;
  staleThresholdMinutes: number;
  isStale: boolean;
  isSimulated: boolean;
  reason: string;
}
```

### Connection Risk Engine Models

```ts
export type RiskLevel = 'safe' | 'watch' | 'high' | 'missed' | 'unknown';
export type RiskLabel = 'SAFE' | 'WATCH' | 'HIGH RISK' | 'MISSED' | 'UNKNOWN';

export interface RiskThresholds {
  safeMinBufferMinutes: number;  // default: 20 (>= 20 => safe)
  watchMinBufferMinutes: number; // default: 5  (5..19 => watch)
  highMinBufferMinutes: number;  // default: 0  (0..4 => high; < 0 => missed)
}

export interface TransferTimeBreakdown {
  scheduledConnectionMinutes: number | null;
  baseWalkingMinutes: number;
  walkingMinutesSource: WalkingMinutesSource;
  minimumTransferMinutes: number;
  platformChangeMinutes: number;
  accessibilityMinutes: number;
  safetyAllowanceMinutes: number;
  totalEstimatedTransferMinutes: number;
  assumptions: string[];
  unknownFactors: string[];
}

export interface RiskExplanation {
  summary: string;
  reasons: string[];
  assumptions: string[];
  unknownFactors: string[];
  dataUsed: {
    source: string;
    sourceUpdatedAt?: string;
    observedAt: string;
    evaluatedAt: string;
    ageMinutes: number | null;
    isSimulated: boolean;
  };
  recommendedAction: string;
}

export interface RiskAssessment {
  assessmentId: string;
  journeyId: string;
  transferId: string;
  fromLegId: string;
  toLegId: string;
  stationCode: string;
  predictedArrivalAt: string | null;
  nextDepartureAt: string;
  scheduledConnectionMinutes: number | null;
  estimatedTransferMinutes: number;
  transferBreakdown: TransferTimeBreakdown;
  bufferMinutes: number | null;
  rawBufferMinutes: number | null;
  riskLevel: RiskLevel;
  riskLabel: RiskLabel;
  confidence: ConfidenceLevel;
  dataFreshness: DataFreshness;
  isSimulated: boolean;
  explanation: RiskExplanation;
  createdAt: string;
}

export interface JourneyRiskSummary {
  journeyId: string;
  overallRiskLevel: RiskLevel;
  overallRiskLabel: RiskLabel;
  overallConfidence: ConfidenceLevel;
  hasStaleOrMissingData: boolean;
  isSimulated: boolean;
  assessments: RiskAssessment[];
  highestRiskTransferId: string | null;
  evaluatedAt: string;
}
```

---

## 2. Proposed Exported Functions & Contracts

### Time & Freshness (`backend/shared/`)
- `parseIsoTimestampMs(isoString)` -> `number | null`
- `diffMinutes(laterIso, earlierIso)` -> `number | null`
- `addMinutesIso(isoString, minutes)` -> `string | null`
- `evaluateDataFreshness(snapshot, options?)` -> `DataFreshness`
- `degradeConfidenceByFreshness(baseConfidence, freshness)` -> `ConfidenceLevel`
- `assertValidDataOrigin(snapshot)` -> `void`

### Transfer & Connection Risk Engine (`backend/functions/risk-engine/`)
- `calculateScheduledConnectionMinutes(incomingLeg, connectingLeg)` -> `number | null`
- `calculateTransferTime(transfer, config?, scheduledConnectionMinutes?)` -> `TransferTimeBreakdown`
- `classifyBuffer(bufferMinutes, thresholds?)` -> `'safe' | 'watch' | 'high' | 'missed'`
- `formatRiskLabel(riskLevel)` -> `RiskLabel`
- `evaluateConnectionRisk(input)` -> `RiskAssessment`
- `evaluateJourneyRisk(input)` -> `JourneyRiskSummary`

### Deterministic Simulator (`backend/providers/simulator/`)
- `SIMULATOR_SCENARIOS`, `DEFAULT_SIMULATOR_ANCHOR_TIME`, `DEFAULT_SIMULATOR_SERVICE_DATE`, `SIMULATOR_SOURCE_ID`
- `createDemoJourney(anchorTime?)` -> `Journey`
- `createDemoAlternatives(anchorTime?)` -> `AlternativeService[]`
- `DeterministicTrainSimulator` (implements `TrainDataProvider`)
  - Scenarios: `'on_time' | 'increasing_delay' | 'decreasing_delay' | 'sudden_delay' | 'missing_data' | 'stale_data' | 'missed_connection'`
  - Methods: `getTrainStatus`, `findAlternatives`, `getJourney`, `getJourneySnapshots`, `getTrainStatusAtTick`, `setScenario`, `setTick`, `advanceTick`, `getCurrentTick`, `getScenarioId`, `getScenarioMetadata`, `getScenarioTimeline`, `listScenarios`

---

## 3. Frontend & Backend Integration Instructions

1. **Importing Types & Engine:**
   - Import directly from `backend/index.ts` (or sub-barrels `backend/shared/index.ts`, `backend/functions/risk-engine/index.ts`, `backend/providers/index.ts`).
   - All files use standard TypeScript with zero React or AWS SDK dependencies and `.ts` relative imports (ensure `allowImportingTsExtensions: true` is enabled in Vite/TypeScript `tsconfig.json`, or bundle via Vite).
2. **Evaluating a Journey with the Simulator:**
   ```ts
   import {
     DeterministicTrainSimulator,
     evaluateJourneyRisk,
   } from '../backend/index.ts';

   const simulator = new DeterministicTrainSimulator({ scenarioId: 'increasing_delay' });
   const journey = simulator.getJourney();
   const snapshotsByKey = simulator.getJourneySnapshots();
   const summary = evaluateJourneyRisk({ journey, snapshotsByKey });
   ```
3. **Displaying Data Honesty & Badges:**
   - Always render a visible `SIMULATED` badge whenever `assessment.isSimulated` or `assessment.dataFreshness.isSimulated` is `true`.
   - Use `assessment.riskLabel` (`SAFE`, `WATCH`, `HIGH RISK`, `MISSED`, `UNKNOWN`) paired with icon + text (never color alone).
   - Render `assessment.dataFreshness.displayState`, `ageMinutes`, `sourceUpdatedAt`, `explanation.summary`, `explanation.assumptions`, and `explanation.unknownFactors`.
   - If `riskLevel === 'high'` or `'missed'`, call `simulator.findAlternatives(transfer.stationCode, predictedArrivalAt)` and display `operatorVerificationNotice`.
4. **Running Unit Tests:**
   ```sh
   node --test tests/unit/*.test.ts
   ```
