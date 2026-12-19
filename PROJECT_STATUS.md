# Project Status

**Last Updated:** 2026-12-19
**Current Branch:** `prince`  
**Current Phase:** Phases 4 & 5 — AWS Backend Audit Remediation Complete (Verified Locally; Not Yet Deployed to AWS)
**Overall Health:** All audited defects (F01–F12 + safeguards) remediated and verified locally.

---

## Completed Features (Branch `prince`)
- `backend/` TypeScript package using AWS SDK v3, Zod validation, and `@winterhacks/shared/contracts` (no contract duplication or edits).
- CJS `.cjs` Lambda packaging in `infrastructure/template.yaml` (all 6 handlers verified via `esbuild` bundle + `require()` + `health.cjs` invocation).
- Fail-closed cloud authentication (`AUTH_MODE=required`) with configurable `CognitoUserPoolArn` parameter and journey ownership enforcement (`401`/`403`); isolated `AUTH_MODE=local` for local dev.
- Conditional journey creation returning HTTP `409 JOURNEY_ALREADY_EXISTS` on duplicate `journeyId` (DynamoDB + in-memory).
- Full journey topology validation (unique leg/transfer IDs, station continuity, chronology, auto-derived consecutive transfers, server-side `scheduledBufferMinutes`, assessment override validation).
- Strict simulator scenario validation; default scenario resolved before enriching legs so `delayed_incoming` delays only leg 0.
- Isolated cache keys across mode/provider/stations/schedule/scenario, with `sourceTimestamp` + `observedAt` freshness checked on every cache read.
- Atomic alert creation (`TransactWriteCommand` for `DEDUP#` + `ALERT#`), `PENDING` initial status, real delivery status persistence, and retry support for `FAILED`/`PENDING` alerts without duplicating alert rows.
- Recovery feasibility targeting the actual threatened transfer, conservative missing-telemetry handling, and filtering of expired/disconnected/infeasible options.
- Monitoring lifecycle skips completed/cancelled/draft journeys, marks expired active journeys `completed`, enforces `MONITOR_MAX_BATCH_SIZE` and `MONITOR_TIME_BUDGET_MS`, and defaults `MonitorEnabled=false` in SAM.
- Safeguards: 100 KB request body limit (`413`), localhost binding (`127.0.0.1`), dynamic demo journey timestamps, `ConsistentRead: true` on key reads, honest `/health` (`connectivityVerified: false`).
- Updated `docs/API_REFERENCE.md` with actual endpoints, auth, examples, and error codes.

## In-Progress / Pending
- Swap `MockRiskEngineAdapter` in `backend/src/container.ts` once Developer 2 pushes the real risk engine.
- Connect Developer 1's React frontend (`VITE_API_BASE_URL=http://127.0.0.1:3001` locally).
- Supply existing Cognito User Pool ARN (`CognitoUserPoolArn`) and run `sam validate && sam build && sam deploy --guided` from an environment with AWS CLI v2 and SAM CLI.
- Note on SAM packaging with `file:../shared`: verify `sam build` copies or resolves `@winterhacks/shared` (type-only imports are erased by `esbuild`).

## Known Environment Notes
- `aws` CLI and `sam` CLI are **not installed** in this environment; AWS resources are defined in `infrastructure/template.yaml` and **not yet deployed**.
- `frontend/` and `shared/src/contracts.ts` were intentionally left untouched.

## Last Verified Build Status
- `npm --prefix backend ci` — PASS (exit 0)
- `npm --prefix backend run typecheck` — PASS (exit 0)
- `npm --prefix backend test` — PASS (4 files, 22 tests)
- `npm --prefix backend run build` — PASS (exit 0)
- `npm --prefix backend audit` & `--omit=dev` — PASS (0 vulnerabilities)
- `esbuild` CJS `.cjs` bundle check (all 6 handlers + `health.cjs` invocation) — PASS (exit 0)
- Local smoke test (`127.0.0.1:3001`, all 5 endpoints + duplicate `409`) — PASS (exit 0)
- `git diff --check` — PASS (exit 0)
