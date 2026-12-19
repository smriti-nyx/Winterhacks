# Fog Mode

**Your intelligent railway connection guardian.**

Fog Mode is a predictive railway connection-protection platform. It evaluates multi-leg rail itineraries, predicts when an incoming delay threatens a passenger's connecting train, explains the exact buffer math and data freshness, sends deduplicated proactive alerts, and ranks feasible recovery alternatives.

> Don't just track a delay. Protect the rest of your journey.

---

## Project Status

- **Backend, Risk Engine, Simulator, Recovery, Monitoring & AWS SAM IaC:** Implemented & verified (`36/36` unit + integration tests passing, `tsc` typecheck & build passing).
- **Frontend (`frontend/`):** Vite React + TypeScript starter shell initialized; UI implementation in progress by frontend owner.
- **Progress Tracking:** See [`MASTER_PLAN.md`](MASTER_PLAN.md), [`TASK_LEDGER.md`](TASK_LEDGER.md), [`PROJECT_STATUS.md`](PROJECT_STATUS.md), and [`SESSION_HANDOFF.md`](SESSION_HANDOFF.md).

---

## Core Capabilities

1. **Connection Risk Engine (`backend/functions/risk-engine/`):**
   `Remaining Buffer = Connecting Train Departure - Predicted Arrival - Estimated Transfer Time`
   Classifies connections into configurable `SAFE`, `WATCH`, `HIGH_RISK`, `MISSED`, and `UNKNOWN` bands (mapped to `@winterhacks/shared` `RiskLevel`: `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`) with transparent explanations and provenance freshness checks (`backend/shared/provenance.ts`).
2. **Train Data Provider Adapter & 7-Scenario Simulator (`backend/providers/`):**
   - `DeterministicTrainSimulator` supporting 7 repeatable scenarios with explicit `isSimulated: true` and `SIMULATED` badges.
   - `HttpLiveTrainProvider` with timeout, rate-limit spacing, exponential backoff, and honest `STALE` / `MISSING` fallback.
3. **Recovery Planner (`backend/functions/recovery/`):**
   Discovers feasible single- or multi-leg recovery options, calculates waiting-time deltas, ranks by feasibility/arrival/transfers/wait/confidence, and attaches `OPERATOR_VERIFICATION_NOTICE`.
4. **Serverless API, Persistence, Monitoring & Alerts (`backend/functions/`, `backend/storage/`, `infrastructure/`):**
   - 8 HTTP API routes (`POST/GET/PATCH /journeys`, `/status`, `/risks`, `/alternatives`, `/alerts/test`) plus local dev server (`backend/local-server.ts` on `http://localhost:3001`).
   - `DynamoDbFogModeStore` & `InMemoryFogModeStore` covering `Journeys`, `TrainSnapshots`, `RiskAssessments`, and `Alerts`.
   - EventBridge Scheduler monitoring cycle, CloudWatch metrics, alert deduplication, and Amazon SNS notifications defined in `infrastructure/template.yaml`.

---

## Quick Start (Backend & Local API)

```powershell
# Install workspace dependencies (shared + backend)
npm install

# Run all unit & integration tests (36 tests)
npm test

# Typecheck & compile backend TypeScript
npm run typecheck:backend
npm run build:backend

# Start local HTTP API server on http://localhost:3001
npm run dev:api
```

See [`backend/README.md`](backend/README.md) and [`backend/INTERFACES.md`](backend/INTERFACES.md) for usage examples and TypeScript integration details.

---

## Repository Structure

```text
Winterhacks/
├── shared/                 # Canonical @winterhacks/shared TypeScript contracts
├── backend/                # Risk engine, recovery, simulator, live adapter, storage, Lambda handlers, local server
├── frontend/               # React + TypeScript + Vite app (owned by frontend teammate)
├── infrastructure/         # AWS SAM template (template.yaml)
├── amplify.yml             # AWS Amplify Hosting build spec for frontend/
├── tests/                  # Unit & integration test suites
├── docs/                   # Architecture, API reference, DB schema, deployment guide
├── package.json            # Root npm workspaces & scripts
└── .env.example
```

---

## Data Integrity Commitment

- Simulated data is **always** visibly labelled as simulated (`isSimulated: true`, `SIMULATED`).
- Missing, stale, or contradictory feed data is treated as `UNKNOWN` / `STALE` / `MISSING`, never silently reported as `LIVE` or `SAFE`.
- Recovery options are recommendations only; passengers must verify tickets and availability with the official rail operator.
- **Never commit secrets, API keys, or AWS credentials.**
