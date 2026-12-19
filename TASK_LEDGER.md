# Task Ledger

> **Rule:** Never mark a task `[x]` unless it has been implemented and verified.

## Phase 0 — Project Initialization
- [x] 0.1 Inspect workspace
- [x] 0.2 Read all attached documentation (`ARCHITECTURE.md`, `ARCHITECTURE.pdf`, `PROJECT_DETAILS.md`, `PROJECT_DETAILS.pdf`, `README.md`)
- [x] 0.3 Create project directory structure (`frontend/`, `backend/`, `infrastructure/`, `docs/`, `tests/`)
- [x] 0.4 Create all progress-management and root docs (`MASTER_PLAN.md`, `PROJECT_STATUS.md`, `TASK_LEDGER.md`, `SESSION_HANDOFF.md`, `DECISIONS.md`, `CHANGELOG.md`, `TROUBLESHOOTING.md`, `README.md`, `.env.example`, `.gitignore`)
- [x] 0.5 Initialize Git baseline commit
- [x] 0.6 Set up React, TypeScript, Vite, and Tailwind CSS in `frontend/` (Vite React+TS template initialized on `main`; Tailwind/UI left to frontend teammate)
- [ ] 0.7 Verify that the frontend builds and runs locally
- [x] 0.8 Update handoff and status docs

## Phase 1 — UI Foundation (Assigned to Frontend Teammate)
- [ ] 1.1 Establish design tokens (dark navy/charcoal palette, icy blue/cyan accents, accessible status colors, typography)
- [ ] 1.2 Create application navigation shell and routing
- [ ] 1.3 Build landing page (problem framing, 8:15 PM demo story, architecture/trust highlights, CTA to dashboard/builder)
- [ ] 1.4 Build journey dashboard layout (header, journey selector, hero status summary, grid panels)
- [ ] 1.5 Create reusable UI components (status badges with icon+text, freshness pills, simulated-data banner, metric cards)
- [ ] 1.6 Create visual journey timeline (legs, stations, transfer nodes, platform/walking annotations)
- [ ] 1.7 Create connection risk cards (buffer breakdown, explanation panel, data freshness)
- [ ] 1.8 Verify responsive layout across desktop and mobile viewports

## Phase 2 — Business Logic (Connection Risk Engine)
- [x] 2.1 Align with canonical TypeScript domain contracts (`shared/src/contracts.ts`)
- [x] 2.2 Implement deterministic transfer & buffer calculations (`Remaining Buffer = Connecting Departure - Predicted Arrival - Estimated Transfer Time`, platform/accessibility adjustments)
- [x] 2.3 Implement configurable risk classification (`SAFE`, `WATCH`, `HIGH_RISK`, `MISSED`, `UNKNOWN` mapped to `@winterhacks/shared` `RiskLevel`)
- [x] 2.4 Implement explanation-first structured output (used data, timestamps, assumptions, unknowns)
- [x] 2.5 Add comprehensive unit tests for Connection Risk Engine
- [x] 2.6 Test edge cases (negative buffer, exact threshold boundaries, stale/missing data, midnight/New Year rollover, unknown platform)

## Phase 3 — Train Data & Simulator
- [x] 3.1 Create provider-independent `TrainProviderAdapter` interface (`backend/providers/live/` + `simulator/`)
- [x] 3.2 Create deterministic train simulator (`DeterministicTrainSimulator`)
- [x] 3.3 Implement all 7 repeatable scenarios (`train_on_time`, `minor_delay`, `major_delay`, `severe_delay`, `connecting_train_delayed`, `connection_missed`, `missing_or_stale_data`)
- [x] 3.4 Implement `DataProvenance` freshness & confidence degradation logic (`backend/shared/provenance.ts`)
- [ ] 3.5 Connect simulator to frontend UI dashboard (backend API & local dev server ready; UI pending frontend work)

## Phase 4 — AWS Backend & Persistence
- [x] 4.1 Initialize root & backend TypeScript workspace (`package.json`, `backend/package.json`, `backend/tsconfig.json`)
- [x] 4.2 Define AWS SAM template (`infrastructure/template.yaml`) for API Gateway, Lambda, DynamoDB, IAM, plus `amplify.yml`
- [x] 4.3 Create Lambda & local HTTP handlers (`POST /journeys`, `GET /journeys`, `GET /journeys/{id}`, `PATCH /journeys/{id}`, `/status`, `/risks`, `/alternatives`, `/alerts/test`)
- [x] 4.4 Define DynamoDB schema/store (`Journeys`, `TrainSnapshots`, `RiskAssessments`, `Alerts`) + `InMemoryFogModeStore`
- [x] 4.5 Implement journey CRUD and validation logic
- [x] 4.6 Implement status & risk evaluation APIs
- [x] 4.7 Test persistence and local HTTP API execution

## Phase 5 — Monitoring and Alerts
- [x] 5.1 Configure EventBridge Scheduler (`ScheduleV2`) rule in `infrastructure/template.yaml`
- [x] 5.2 Implement monitoring Lambda & cycle (`backend/functions/monitor/`) for active journeys
- [x] 5.3 Connect train provider adapter (`HttpLiveTrainProvider`) with timeout, rate-limit, and exponential backoff
- [x] 5.4 Recalculate risk automatically and persist snapshots/assessments
- [x] 5.5 Configure Amazon SNS topic and publisher helper (`SnsAlertPublisher` + `InMemoryAlertPublisher`)
- [x] 5.6 Implement alert deduplication (journey, transfer, risk transition, time window)
- [x] 5.7 Verify notification generation, deduplication, and CloudWatch metrics emission via integration tests

## Phase 6 — Recovery Planner
- [x] 6.1 Implement alternative-service discovery via `TrainProviderAdapter`
- [x] 6.2 Implement feasibility calculations (catch buffer, internal multi-leg hops, reachable station origin)
- [x] 6.3 Implement multi-factor ranking (feasibility, destination arrival, transfers, waiting time, confidence)
- [x] 6.4 Add clear explanations and operator-verification disclaimer (`OPERATOR_VERIFICATION_NOTICE`)
- [ ] 6.5 Integrate Recovery Planner UI into Journey Dashboard (pending frontend work)

## Phase 7 — Full Integration
- [ ] 7.1 Connect frontend API client to backend endpoints (`http://localhost:3001` or deployed API Gateway URL)
- [ ] 7.2 Replace static Phase 1 UI fixtures with live/simulated backend state
- [ ] 7.3–7.7 End-to-end UI flow verification

## Phase 8 — Quality Assurance
- [x] 8.1 Run full unit test suite (risk engine, buffer, provenance, simulator, recovery)
- [x] 8.2 Run integration test suite (API lifecycle, authorization, monitoring cycle, alert deduplication, local HTTP server, live provider resilience)
- [ ] 8.3 Perform frontend responsive and accessibility review
- [x] 8.4 Verify backend error handling (400/401/403/404/409, malformed input, stale/missing provider responses)
- [x] 8.5 Perform backend security review (CORS, input validation, no committed secrets, user-scoped isolation, least-privilege SAM IAM)
- [ ] 8.6 Perform frontend performance review
- [x] 8.7 Fix discovered bugs (`dynamodb-store.ts` spread keys, simulator timestamp drift in `refreshLeg`)

## Phase 9 — Deployment
- [ ] 9.1 Verify AWS CLI / SAM CLI setup and credentials
- [ ] 9.2 Deploy backend infrastructure via AWS SAM
- [ ] 9.3 Deploy frontend via AWS Amplify Hosting
- [ ] 9.4–9.9 Verify live deployed AWS stack and final demo walkthrough
