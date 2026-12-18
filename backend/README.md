# Fog Mode — Core Risk Intelligence Engine (`backend/`)

Deterministic, UI-independent, AWS-independent TypeScript domain intelligence for **Fog Mode**.

This module consumes canonical contracts directly from [`shared/src/contracts.ts`](../shared/src/contracts.ts) (`@winterhacks/shared`) without duplicating shared interfaces.

---

## Module Layout

```text
backend/
├── index.ts                              # Public barrel entrypoint
├── INTERFACES.md                         # TypeScript contract & frontend integration guide
├── README.md                             # Usage guide & example inputs/outputs
├── shared/
│   ├── time.ts                           # ISO-8601 parsing, timezone-safe math & rollover helpers
│   └── provenance.ts                     # DataProvenance freshness, stale/missing & origin checks
├── functions/
│   ├── risk-engine/
│   │   ├── buffer.ts                     # Deterministic buffer calculator (D2 - ETA1 - Ttransfer)
│   │   ├── classification.ts             # SAFE/WATCH/HIGH_RISK/MISSED/UNKNOWN & RiskLevel mapping
│   │   └── assessment.ts                 # Explainable transfer & journey risk assessment
│   └── recovery/
│       └── planner.ts                    # Alternative discovery, feasibility, wait time & ranking
└── providers/
    └── simulator/
        ├── scenarios.ts                  # 7 deterministic repeatable demo scenarios
        └── simulator-provider.ts         # DeterministicTrainSimulator (SIMULATED-labelled)
```

---

## Core Formula & Classification

```text
Remaining Buffer = Connecting Train Departure - Predicted Arrival - Estimated Transfer Time
```

| Connection Status | Default Buffer Rule | Shared Contract `RiskLevel` |
|---|---|---|
| `SAFE` | `>= 20` min | `LOW` |
| `WATCH` | `5..19` min | `MEDIUM` |
| `HIGH_RISK` | `0..4` min | `HIGH` |
| `MISSED` | `< 0` min | `CRITICAL` |
| `UNKNOWN` | `STALE` / `MISSING` / contradictory / invalid | `HIGH` (conservative) |

- Thresholds are configurable via `ConnectionRiskThresholds`.
- Fractional buffers are floored conservatively (`Math.floor`) so tight transfers never round upward into a safer band.
- Missing, stale (`> 10` min default), or contradictory data always resolves to `UNKNOWN` — never silently to `SAFE` or on-time.

---

## Usage Examples

### 1. Run the Deterministic 7-Scenario Simulator

```ts
import { DeterministicTrainSimulator } from './index.ts';

const simulator = new DeterministicTrainSimulator({ scenarioId: 'major_delay' });
const result = simulator.runScenario();

console.log(result.simulationLabel);                 // 'SIMULATED'
console.log(result.evaluation.overallStatus);        // 'HIGH_RISK'
console.log(result.contractAssessment.overallRisk);  // 'HIGH'
console.log(result.evaluation.transferEvaluations[0].explanation.summary);
```

Supported scenarios:
- `train_on_time` (`SAFE`)
- `minor_delay` (`WATCH`)
- `major_delay` (`HIGH_RISK`)
- `severe_delay` (`MISSED`)
- `connecting_train_delayed` (conservative `MISSED` vs `useExpectedConnectingDeparture: true` `WATCH`)
- `connection_missed` (`MISSED`)
- `missing_or_stale_data` (Tick `0` = `STALE`, Tick `1` = `MISSING` -> `UNKNOWN`)

### 2. Evaluate a Live or Simulated `Journey`

```ts
import type { Journey } from '../shared/src/contracts.ts';
import { assessJourneyConnections } from './index.ts';

const evaluation = assessJourneyConnections({
  journey,
  thresholds: { safeMinBufferMinutes: 20, watchMinBufferMinutes: 5, highRiskMinBufferMinutes: 0 },
  staleThresholdMinutes: 10,
});

// Send `evaluation.contractAssessment` (`RiskAssessment`) over the API
// or render `evaluation.transferEvaluations[i].explanation` in the dashboard.
```

### 3. Plan Ranked Recovery Options

```ts
import { DeterministicTrainSimulator, planRecoveryOptions } from './index.ts';

const sim = new DeterministicTrainSimulator({ scenarioId: 'connection_missed' });
const simResult = sim.runScenario();

const recoveryPlan = planRecoveryOptions({
  journey: simResult.journey,
  evaluation: simResult.evaluation,
  candidateLegs: sim.getSimulatedAlternativeLegs(),
});

console.log(recoveryPlan.contractOptions); // Ranked RecoveryOption[]
```

---

## Example Input & Output

### Example Input (`Journey` for `major_delay` scenario)

```json
{
  "journeyId": "sim-major_delay-t0",
  "legs": [
    {
      "legId": "leg-01",
      "trainNumber": "12051",
      "originStation": "NDLS",
      "destinationStation": "AGC",
      "scheduledDeparture": "2026-12-18T13:00:00Z",
      "scheduledArrival": "2026-12-18T14:48:00Z",
      "expectedDeparture": "2026-12-18T13:00:00Z",
      "expectedArrival": "2026-12-18T15:06:00Z",
      "delayMinutes": 18,
      "provenance": {
        "source": "fog-mode-simulator",
        "status": "SIMULATED",
        "isSimulated": true,
        "fetchedAt": "2026-12-18T14:45:00Z",
        "sourceTimestamp": "2026-12-18T14:44:00Z",
        "note": "SIMULATED: Heavy fog corridor queueing (+18 min delay; tight 2 min buffer)."
      }
    },
    {
      "legId": "leg-02",
      "trainNumber": "22415",
      "originStation": "AGC",
      "destinationStation": "JHS",
      "scheduledDeparture": "2026-12-18T15:23:00Z",
      "scheduledArrival": "2026-12-18T17:40:00Z",
      "expectedDeparture": "2026-12-18T15:23:00Z",
      "expectedArrival": "2026-12-18T17:40:00Z",
      "delayMinutes": 0,
      "provenance": {
        "source": "fog-mode-simulator",
        "status": "SIMULATED",
        "isSimulated": true,
        "fetchedAt": "2026-12-18T14:45:00Z",
        "sourceTimestamp": "2026-12-18T14:44:00Z",
        "note": "SIMULATED: Connecting service running on schedule."
      }
    }
  ],
  "transfers": [
    {
      "transferId": "transfer-01",
      "stationCode": "AGC",
      "fromLegId": "leg-01",
      "toLegId": "leg-02",
      "scheduledBufferMinutes": 20,
      "effectiveBufferMinutes": null,
      "minimumRequiredMinutes": 15,
      "riskLevel": "LOW"
    }
  ],
  "createdAt": "2026-12-18T14:45:00Z",
  "updatedAt": "2026-12-18T14:45:00Z"
}
```

### Example Output (`contractAssessment` from `assessJourneyConnections`)

```json
{
  "journeyId": "sim-major_delay-t0",
  "overallRisk": "HIGH",
  "confidence": 0.85,
  "transferRisks": [
    {
      "transferId": "transfer-01",
      "riskLevel": "HIGH",
      "missProbability": 0.7,
      "reason": "Connection at AGC is HIGH RISK with only 2 min buffer remaining."
    }
  ],
  "provenance": {
    "source": "fog-mode-simulator",
    "status": "SIMULATED",
    "isSimulated": true,
    "fetchedAt": "2026-12-18T14:45:00Z",
    "sourceTimestamp": "2026-12-18T14:44:00Z",
    "note": "Assessment includes simulated train data. Miss indicators are deterministic heuristics."
  },
  "assessedAt": "2026-12-18T14:45:00Z"
}
```

### Example Recovery Output (`contractOptions[0]` for `connection_missed`)

```json
{
  "optionId": "rec-sim-connection_missed-t0-12628",
  "journeyId": "sim-connection_missed-t0",
  "summary": "[SIMULATED] 12628 (Karnataka Evening Link (Simulated)) — feasible option arriving 2026-12-18T18:00:00Z (0 transfers, +0 min extra wait).",
  "estimatedArrival": "2026-12-18T18:00:00Z",
  "extraWaitMinutes": 0,
  "riskLevel": "LOW",
  "legs": [ "..." ]
}
```

---

## Running Unit Tests

Requires Node.js `22.18+` / `24+` / `26+` (no external build step required):

```powershell
node --test tests/unit/time-utils.test.ts tests/unit/buffer-calculator.test.ts tests/unit/phase2-risk-assessment.test.ts tests/unit/train-simulator.test.ts tests/unit/recovery-engine.test.ts tests/unit/phase5-edge-cases.test.ts
```
