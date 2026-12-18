# Task Ledger

> **Rule:** Never mark a task `[x]` unless it has been implemented and verified.

## Phase 0 — Project Initialization
- [x] 0.1 Inspect workspace (`/Users/smritimishra/Desktop/THE F/Winterhacks /Winterhacks`)
- [x] 0.2 Read all attached documentation (`ARCHITECTURE.md`, `ARCHITECTURE.pdf`, `PROJECT_DETAILS.md`, `PROJECT_DETAILS.pdf`, `README.md`)
- [ ] 0.3 Create project directory structure (`frontend/`, `backend/`, `infrastructure/`, `docs/`, `tests/`)
- [ ] 0.4 Create all progress-management and root docs (`MASTER_PLAN.md`, `PROJECT_STATUS.md`, `TASK_LEDGER.md`, `SESSION_HANDOFF.md`, `DECISIONS.md`, `CHANGELOG.md`, `TROUBLESHOOTING.md`, `README.md`, `.env.example`, `.gitignore`)
- [ ] 0.5 Initialize Git baseline commit
- [ ] 0.6 Set up React, TypeScript, Vite, and Tailwind CSS in `frontend/`
- [ ] 0.7 Verify that the frontend builds and runs locally
- [ ] 0.8 Update handoff and status docs for Phase 1

## Phase 1 — UI Foundation
- [ ] 1.1 Establish design tokens (dark navy/charcoal palette, icy blue/cyan accents, accessible status colors, typography)
- [ ] 1.2 Create application navigation shell and routing
- [ ] 1.3 Build landing page (problem framing, 8:15 PM demo story, architecture/trust highlights, CTA to dashboard/builder)
- [ ] 1.4 Build journey dashboard layout (header, journey selector, hero status summary, grid panels)
- [ ] 1.5 Create reusable UI components (status badges with icon+text, freshness pills, simulated-data banner, metric cards)
- [ ] 1.6 Create visual journey timeline (legs, stations, transfer nodes, platform/walking annotations)
- [ ] 1.7 Create connection risk cards (buffer breakdown, explanation panel, data freshness)
- [ ] 1.8 Verify responsive layout across desktop and mobile viewports

## Phase 2 — Business Logic (Connection Risk Engine)
- [ ] 2.1 Create canonical TypeScript domain models (`Journey`, `JourneyLeg`, `Transfer`, `TrainStatusSnapshot`, `RiskAssessment`, `Alert`, `AlternativeService`)
- [ ] 2.2 Implement deterministic transfer & buffer calculations (`B = D2 - ETA1 - Ttransfer`, platform/accessibility adjustments)
- [ ] 2.3 Implement configurable risk classification (`safe`, `watch`, `high`, `missed`, `unknown` handling)
- [ ] 2.4 Implement explanation-first structured output (used data, timestamps, assumptions, unknowns)
- [ ] 2.5 Add comprehensive unit tests for Connection Risk Engine
- [ ] 2.6 Test edge cases (negative buffer, exact threshold boundaries, stale/missing data, midnight rollover, unknown platform)

## Phase 3 — Train Data & Simulator
- [ ] 3.1 Create provider-independent `TrainDataProvider` interface
- [ ] 3.2 Create deterministic train-event simulator
- [ ] 3.3 Implement all 7 repeatable scenarios (on-time, increasing delay, decreasing delay, sudden delay, missing data, stale data, missed connection)
- [ ] 3.4 Implement data freshness & confidence degradation logic
- [ ] 3.5 Connect simulator to risk engine and UI dashboard (with explicit `SIMULATED` badges)

## Phase 4 — AWS Backend & Persistence
- [x] 4.1 Initialize backend TypeScript package and shared module bindings (`@winterhacks/shared/contracts`)
- [x] 4.2 Define AWS SAM template (`infrastructure/template.yaml`) for API Gateway, Lambda, DynamoDB, IAM (authored locally; not yet deployed to AWS)
- [x] 4.3 Create Lambda handlers (`POST /journeys`, `GET /journeys/{journeyId}`, `POST /journeys/{journeyId}/assess`, `GET /journeys/{journeyId}/recovery`, `GET /health`)
- [x] 4.4 Define DynamoDB tables (`Journeys`, `TrainSnapshots`, `RiskAssessments`, `Alerts`) and AWS SDK v3 repositories + in-memory adapters
- [x] 4.5 Implement journey CRUD and Zod validation logic
- [x] 4.6 Implement assessment, risk-engine port (`MockRiskEngineAdapter`), and recovery APIs
- [x] 4.7 Test persistence and local API execution (`vitest` + `local-server.ts` smoke test)

## Phase 5 — Monitoring and Alerts
- [x] 5.1 Configure EventBridge scheduled rule in SAM template (not yet deployed to AWS)
- [x] 5.2 Implement monitoring Lambda (`monitor-journeys.ts`) for active journeys
- [x] 5.3 Connect train provider adapter (`SIMULATED`, `CACHED`, gated `LIVE` placeholder) with staleness checks and fallback
- [x] 5.4 Recalculate risk automatically and persist snapshots/assessments
- [x] 5.5 Configure Amazon SNS topic (in SAM) and `SnsNotificationPublisher` (+ local log publisher)
- [x] 5.6 Implement alert deduplication (journey + transition + time window, atomic DynamoDB conditional write)
- [ ] 5.7 Verify notification generation, deduplication, and CloudWatch logging/metrics in live AWS (local unit/integration tests pass)

## Phase 6 — Recovery Planner
- [ ] 6.1 Implement alternative-service discovery via `TrainDataProvider`
- [ ] 6.2 Implement feasibility calculations (reachable transfer/nearby station, minimum transfer time)
- [ ] 6.3 Implement multi-factor ranking (feasibility, destination arrival, transfers, waiting time, confidence/freshness)
- [ ] 6.4 Add clear explanations and operator-verification disclaimer
- [ ] 6.5 Integrate Recovery Planner UI into Journey Dashboard

## Phase 7 — Full Integration
- [ ] 7.1 Connect frontend API client to backend endpoints (with configurable local/AWS base URL)
- [ ] 7.2 Replace static Phase 1 UI fixtures with live/simulated backend state
- [ ] 7.3 Test complete journey creation and editing flow (Journey Builder -> Persistence -> Dashboard)
- [ ] 7.4 Test persistence across reloads
- [ ] 7.5 Test monitoring cycle & risk transition updates
- [ ] 7.6 Test alert delivery and in-app alert history
- [ ] 7.7 Test recovery planner end-to-end

## Phase 8 — Quality Assurance
- [ ] 8.1 Run full unit test suite (risk engine, simulator, recovery, deduplication)
- [ ] 8.2 Run integration test suite (journey lifecycle, scenario transitions)
- [ ] 8.3 Perform responsive and accessibility review (keyboard nav, contrast, icon+text status)
- [ ] 8.4 Verify error handling (network failure, malformed input, stale/missing provider responses)
- [ ] 8.5 Perform security review (CORS, input validation, no secrets, least-privilege IAM)
- [ ] 8.6 Perform performance review (bundle size, render efficiency)
- [ ] 8.7 Fix any discovered critical bugs

## Phase 9 — Deployment
- [ ] 9.1 Verify AWS CLI / SAM CLI setup and credentials
- [ ] 9.2 Deploy backend infrastructure via AWS SAM
- [ ] 9.3 Deploy frontend via AWS Amplify Hosting
- [ ] 9.4 Verify deployed API Gateway endpoints
- [ ] 9.5 Verify DynamoDB read/write operations
- [ ] 9.6 Verify EventBridge scheduled monitoring & CloudWatch metrics
- [ ] 9.7 Verify SNS notifications
- [ ] 9.8 Prepare repeatable demo scenarios & seed data
- [ ] 9.9 Update `README.md`, `docs/`, and handoff files with deployed URLs and documented limitations
