# Project Status

**Last Updated:** 2026-12-19  
**Current Branch:** `pratham`  
**Current Phase:** Backend Core, Serverless APIs, Persistence, Monitoring, Recovery & Infrastructure Complete (Frontend UI & Live AWS Deployment Pending)  
**Overall Health:** Backend verified (`36/36` unit + integration tests passing, `tsc --noEmit` & `tsc` build passing).

---

## Completed Features
- **Shared Contracts (`shared/src/contracts.ts`):** Canonical TypeScript contracts (`@winterhacks/shared`).
- **Workspace Configuration:** Root `package.json` workspaces (`shared`, `backend`), `backend/package.json`, and `backend/tsconfig.json`.
- **Connection Risk Engine (`backend/functions/risk-engine/` & `backend/shared/`):**
  - Deterministic buffer calculator (`buffer.ts`), provenance freshness detection (`provenance.ts`), `SAFE`/`WATCH`/`HIGH_RISK`/`MISSED`/`UNKNOWN` classification (`classification.ts`), and explainable assessments (`assessment.ts`).
- **Deterministic 7-Scenario Simulator & Live Adapter (`backend/providers/`):**
  - `DeterministicTrainSimulator` (`simulator/`) and `HttpLiveTrainProvider` (`live/`) with retry/backoff, timeout, rate-limit spacing, and `STALE`/`MISSING` fallback.
- **Recovery Planner (`backend/functions/recovery/`):**
  - Alternative discovery, feasibility checks, wait-time deltas, multi-criteria ranking, and operator verification disclaimers.
- **Backend API, Persistence, Monitoring & Alerts (`backend/functions/` & `backend/storage/`):**
  - All 8 REST/HTTP endpoints (`journeys/`), `InMemoryFogModeStore` & `DynamoDbFogModeStore` (`storage/`), EventBridge monitoring cycle + CloudWatch metrics (`monitor/`), alert deduplication + SNS publisher (`notifications/`), and local dev server (`backend/local-server.ts` on port `3001`).
- **AWS Infrastructure (`infrastructure/template.yaml`, `amplify.yml`):**
  - SAM template for HTTP API, Lambdas, 4 DynamoDB tables, EventBridge `ScheduleV2`, SNS topic, CloudWatch log groups, and least-privilege IAM.
- **Automated Tests (`tests/unit/` & `tests/integration/`):**
  - 12 suites, 36 tests passing (`npm test`).

## In-Progress / Incomplete Features
- **Frontend UI (`frontend/`):** Still at starter Vite template; left for frontend teammate to implement UI and integrate with backend API (`http://localhost:3001` or deployed SAM API).
- **Live AWS Deployment (Phase 9):** `sam build && sam deploy` and Amplify deployment to be executed once AWS credentials / SAM CLI are ready.

## Working Components
- `backend/` TypeScript build & typecheck (`npm run typecheck:backend && npm run build:backend`)
- Local dev API server (`npm run dev:api` on `http://localhost:3001`)
- Unit + integration test suite (`npm test`: 36/36 passing)

## Known Bugs / Environment Notes
- `aws` and `sam` CLIs are not run in the sandbox; live AWS deployment remains manual via `docs/DEPLOYMENT_GUIDE.md`.

## Last Verified Build Status
- `npm test`: **36/36 passed**
- `npm run typecheck:backend`: **exit code 0**
- `npm run build:backend`: **exit code 0**
