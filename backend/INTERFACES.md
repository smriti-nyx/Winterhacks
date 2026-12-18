# Fog Mode — Backend Core Intelligence Interfaces

> **Contract Source:** Canonical shared types (`ISOTimestamp`, `RiskLevel`, `DataStatus`, `DataProvenance`, `JourneyLeg`, `Transfer`, `Journey`, `RiskAssessment`, `RecoveryOption`, `Alert`) live in [`shared/src/contracts.ts`](../shared/src/contracts.ts) (`@winterhacks/shared`) and are **never duplicated** in `backend/`.
> **Scope:** Pure TypeScript domain intelligence (`backend/shared/`, `backend/functions/risk-engine/`, `backend/functions/recovery/`, `backend/providers/simulator/`), zero React or AWS SDK dependencies.

---

## 1. Buffer Calculator (`backend/functions/risk-engine/buffer.ts`)

```ts
export interface ConnectionBufferInput {
  connectingDeparture: ISOTimestamp | null | undefined;
  predictedArrival: ISOTimestamp | null | undefined;
  estimatedTransferMinutes: number | null | undefined;
}

export interface ConnectionBufferResult {
  isValid: boolean;
  remainingBufferMinutes: number | null; // Conservative Math.floor(exactBufferMinutes)
  exactBufferMinutes: number | null;
  connectionWindowMinutes: number | null;
  estimatedTransferMinutes: number | null;
  invalidReason?: string;
}

export interface TransferBufferOptions {
  useExpectedConnectingDeparture?: boolean; // default false (conservative)
  estimatedTransferMinutesOverride?: number;
}
```

Exported functions:
- `calculateConnectionBuffer(input)` -> `ConnectionBufferResult`
- `resolvePredictedArrival(leg)` -> `{ predictedArrival, arrivalSource, reason? }`
- `calculateTransferBuffer(incomingLeg, connectingLeg, transfer, options?)` -> `TransferBufferResult`

---

## 2. Provenance & Time Utilities (`backend/shared/`)

- `parseIsoTimestampMs(isoString)` -> `number | null`
- `diffMinutes(laterIso, earlierIso)` -> `number | null`
- `addMinutesIso(isoString, minutes)` -> `ISOTimestamp | null`
- `evaluateProvenanceFreshness(provenance, options?)` -> `ProvenanceFreshnessResult`
  - Evaluates `DataProvenance` for `FRESH` / `AGING` / `STALE` / `UNKNOWN`, enforces `staleThresholdMinutes` (default `10`), and rejects simulated provenance claiming `status: 'LIVE'`.

---

## 3. Classification & Explainable Risk Engine (`backend/functions/risk-engine/`)

```ts
export type ConnectionStatus = 'SAFE' | 'WATCH' | 'HIGH_RISK' | 'MISSED' | 'UNKNOWN';

export interface ConnectionRiskThresholds {
  safeMinBufferMinutes: number;     // default: 20
  watchMinBufferMinutes: number;    // default: 5
  highRiskMinBufferMinutes: number; // default: 0
}
```

Exported functions:
- `classifyConnectionBuffer(bufferMinutes, thresholds?)` -> `ConnectionStatus`
- `toContractRiskLevel(status)` -> `RiskLevel` (`LOW | MEDIUM | HIGH | CRITICAL`)
- `resolveEffectiveTransferMinutes(transfer, assumptions?, allowanceConfig?)` -> `EffectiveTransferResolution`
- `assessTransferConnection(input)` -> `TransferConnectionEvaluation`
- `assessJourneyConnections(input)` -> `JourneyConnectionEvaluation` (includes `contractAssessment: RiskAssessment` and `updatedTransfers: Transfer[]`)

---

## 4. Deterministic 7-Scenario Simulator (`backend/providers/simulator/`)

```ts
export type SimulatedScenarioId =
  | 'train_on_time'
  | 'minor_delay'
  | 'major_delay'
  | 'severe_delay'
  | 'connecting_train_delayed'
  | 'connection_missed'
  | 'missing_or_stale_data';
```

Class: `DeterministicTrainSimulator`
- `listScenarios()`, `getScenarioInfo(id?)`, `setScenario(id, tick?)`, `setTick(tick)`, `advanceTick()`, `getCurrentTick()`
- `getSimulatedJourney(id?, tick?)` -> `Journey`
- `getLegStatus(trainNumber, id?, tick?)` -> `JourneyLeg | null`
- `runScenario(id?, options?)` -> `SimulationRunResult` (`isSimulated: true`, `simulationLabel: 'SIMULATED'`, `journey`, `evaluation`, `contractAssessment`)
- `getScenarioTimeline(id?)` -> `SimulationRunResult[]`
- `getSimulatedAlternativeLegs()` -> `JourneyLeg[][]`

---

## 5. Recovery Engine (`backend/functions/recovery/planner.ts`)

Exported function:
- `planRecoveryOptions(input: PlanRecoveryInput)` -> `RecoveryPlanResult`
  - Returns `options: EvaluatedRecoveryOption[]`, `contractOptions: RecoveryOption[]`, and `rejectedCandidates: RejectedRecoveryCandidate[]`.
  - Ranks candidates by feasibility (`FEASIBLE` > `TIGHT` > `UNCERTAIN`), earliest destination arrival, fewest transfers, shortest station wait, and highest confidence.
  - Always attaches `OPERATOR_VERIFICATION_NOTICE` (never implies a ticket is booked).
