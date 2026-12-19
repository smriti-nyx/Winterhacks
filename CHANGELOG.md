# Changelog

All notable changes to Fog Mode will be documented in this file.

## [Unreleased]

### Added
- Extracted original project documentation (`ARCHITECTURE.md`, `ARCHITECTURE.pdf`, `PROJECT_DETAILS.md`, `PROJECT_DETAILS.pdf`) into `docs/`.
- Created interruption-proof project management files: `MASTER_PLAN.md`, `TASK_LEDGER.md`, `PROJECT_STATUS.md`, `SESSION_HANDOFF.md`, `DECISIONS.md`, `TROUBLESHOOTING.md`, `CHANGELOG.md`, and `README.md`.
- Created `.env.example`, `.gitignore`, and initial `docs/API_REFERENCE.md`, `docs/DATABASE_SCHEMA.md`, and `docs/DEPLOYMENT_GUIDE.md`.
- Implemented workspace configuration (`package.json`, `backend/package.json`, `backend/tsconfig.json`) linking `@winterhacks/shared` and AWS SDK v3 dependencies.
- Implemented pure Connection Risk Engine (`backend/functions/risk-engine/`, `backend/shared/`) with deterministic buffer calculation, provenance freshness checks, `SAFE`/`WATCH`/`HIGH_RISK`/`MISSED`/`UNKNOWN` classification, and explainable outputs.
- Implemented Deterministic 7-Scenario Train Simulator (`backend/providers/simulator/`) and resilient `HttpLiveTrainProvider` (`backend/providers/live/`).
- Implemented Recovery Engine (`backend/functions/recovery/`) with multi-criteria ranking and operator verification notices.
- Implemented Journey CRUD/status/risks/alternatives/test-alert API handlers (`backend/functions/journeys/`), local HTTP dev server (`backend/local-server.ts`), DynamoDB & in-memory stores (`backend/storage/`), EventBridge monitoring (`backend/functions/monitor/`), and deduplicated SNS alerts (`backend/functions/notifications/`).
- Added AWS SAM template (`infrastructure/template.yaml`) and Amplify build spec (`amplify.yml`).
- Added comprehensive unit and integration test suites (`tests/unit/`, `tests/integration/`) and `backend/README.md` / `backend/INTERFACES.md`.
