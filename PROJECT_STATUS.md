# Project Status

**Last Updated:** 2026-12-18  
**Current Branch:** `prince`  
**Current Phase:** Phases 4 & 5 — AWS Backend, Persistence, Monitoring & Alerts (Implemented & Verified Locally; Not Yet Deployed to AWS)  
**Overall Health:** Backend foundation, DynamoDB layer, train-data adapter, risk-engine port/mock adapter, EventBridge monitor handler, SNS publisher, SAM template, Amplify config, and test suite all pass locally.

---

## Completed Features (Branch `prince`)
- `backend/` TypeScript package using AWS SDK v3, Zod validation, and `@winterhacks/shared/contracts` (no contract duplication or edits).
- Thin Lambda handlers with separated business services:
  - `GET /health`
  - `POST /journeys`
  - `GET /journeys/{journeyId}`
  - `POST /journeys/{journeyId}/assess`
  - `GET /journeys/{journeyId}/recovery`
  - EventBridge scheduled monitor (`monitor-journeys.ts`)
- Four DynamoDB tables modeled and implemented (AWS SDK v3 + in-memory adapters): `Journeys`, `TrainSnapshots` (TTL), `RiskAssessments`, `Alerts` (atomic `DEDUP#` conditional writes).
- Provider-independent `TrainDataProvider` with `SIMULATED` (6 scenarios, always `isSimulated: true`), `CACHED` (staleness threshold + `STALE` fallback), and gated `LIVE` placeholder (throws `ConfigurationError` when unconfigured).
- Replaceable `RiskEnginePort` seam with isolated `MockRiskEngineAdapter` (ready to swap in Developer 2's real engine in `backend/src/container.ts`).
- `SnsNotificationPublisher` (+ `LocalLogNotificationPublisher` fallback for local dev) and escalation-only, deduplicated `AlertService`.
- Infrastructure-as-Code authored locally: `infrastructure/template.yaml` (AWS SAM, Free Tier-conscious `PAY_PER_REQUEST`, least-privilege IAM, 7-day log retention) and `amplify.yml`.
- Local dev server (`backend/src/local-server.ts`) seeded with `demo-journey-01`, verified via `curl` smoke test.
- 13/13 Vitest unit & integration tests passing (`typecheck`, `build`, `test` all exit `0`).

## In-Progress / Pending
- Integrating Developer 2's real risk engine once pushed to the repo (swap inside `backend/src/container.ts`).
- Connecting Developer 1's React frontend to `http://localhost:3001` (or deployed API Gateway URL).
- Live AWS deployment via `sam build && sam deploy --guided` and AWS Amplify Hosting setup.
- Aligning `docs/API_REFERENCE.md` / `docs/ARCHITECTURE.md` with the implemented endpoints and `shared/src/contracts.ts` risk levels (`LOW | MEDIUM | HIGH | CRITICAL`).

## Working Components
- `backend/` local server (`npm --prefix backend run dev`) and all 6 Lambda handlers.
- `backend/` automated test suite (`npm --prefix backend test`).

## Known Environment Notes
- `aws` CLI and `sam` CLI are **not installed** in this environment; AWS resources are defined in `infrastructure/template.yaml` and **not yet deployed**.
- `frontend/` and `shared/src/contracts.ts` were intentionally left untouched per team division rules.

## Last Verified Build Status
- `npm --prefix backend run typecheck` — PASS (exit 0)
- `npm --prefix backend run build` — PASS (exit 0)
- `npm --prefix backend test` — PASS (3 test files, 13 tests)
- Local smoke test (`GET /health`, `POST /journeys/demo-journey-01/assess`, `GET /journeys/demo-journey-01/recovery`) — PASS (exit 0)
