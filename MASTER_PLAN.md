# Fog Mode — Master Plan

**Product:** Predictive Railway Connection Protection Platform  
**Tagline:** *Know when your connection is at risk — and what to do next.*  
**Pitch:** Fog Mode predicts when a train delay threatens a passenger's next connection, explains the risk transparently, surfaces data freshness/uncertainty, and recommends ranked recovery options before the connection is missed.

---

## 1. Project Objectives

1. **Journey-first intelligence:** Evaluate multi-leg itineraries holistically rather than reporting isolated train delays.
2. **Deterministic Connection Risk Engine (Core IP):** Pure, zero-dependency, unit-tested module implementing `Buffer = D2 - ETA1 - Ttransfer`, configurable risk bands (`safe`, `watch`, `high`, `missed`), platform/accessibility adjustments, and explanation-first outputs without fabricated probabilities.
3. **Honest Data Confidence & Freshness:** Distinguish `live`, `delayed`, `stale`, `unknown`, and `simulated` states with explicit `source`, `sourceUpdatedAt`, `observedAt`, and `ageMinutes`. Never present simulated or stale data as fresh live data.
4. **Deterministic Train Simulator & Provider Adapter:** Provider-independent `TrainDataProvider` interface backed by a deterministic scenario simulator (plus optional live provider adapter if permitted and reliable).
5. **Proactive Monitoring & Deduplicated Alerts:** Periodic monitoring via EventBridge, meaningful-transition alert deduplication, SNS delivery, and in-app alert history.
6. **Dynamic Recovery Planner:** Discover and rank alternative services from the transfer station or reachable nearby stations by feasibility, destination arrival time, transfer count, waiting time, and data confidence—never implying ticket booking.
7. **Production-minded AWS Serverless Architecture:** Genuine AWS SAM IaC integrating Amplify Hosting, API Gateway, Lambda (TypeScript), DynamoDB, EventBridge Scheduler, SNS, CloudWatch, and least-privilege IAM.
8. **Interruption-Proof Workflow:** Workspace files (`MASTER_PLAN.md`, `TASK_LEDGER.md`, `PROJECT_STATUS.md`, `SESSION_HANDOFF.md`, `DECISIONS.md`, `CHANGELOG.md`, `TROUBLESHOOTING.md`) serve as the single source of truth.

---

## F-04.1 checkpoint and frontend direction

- Retain the verified F-04 cinematic winter landing; the dashboard uses an original frosted-glass winter workspace inspired by the supplied travel design reference.
- Prioritize F-05 journey builder, shared-contract dashboard/API integration, simulator and recovery before additional cinematic polish.
- All displayed sample data stays visibly simulated until the real backend supplies provenance. No duplicate risk logic in the UI.
- Do not mark local deployment or teammate functionality complete on the basis of this archive.
- Keep shared/src/contracts.ts authoritative; see SHARED_DATA_CONTRACT.md for coordination notes.

## 2. Technology Stack

| Layer | Technology | Rationale |
|---|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, Lucide React, Motion | Fast build, strict typing, cinematic winter landing and accessible glass workspace |
| Backend Compute | Node.js 20+ / TypeScript on AWS Lambda (+ local dev server adapter) | Shares canonical domain types and pure risk engine with frontend & tests |
| API Layer | Amazon API Gateway (HTTP API / REST) | HTTPS JSON contract matching `docs/ARCHITECTURE.md` |
| Persistence | Amazon DynamoDB (`Journeys`, `TrainSnapshots`, `RiskAssessments`, `Alerts`) | Simple, low-latency, clear access patterns with GSIs and TTL |
| Scheduling | Amazon EventBridge Scheduler | Configurable periodic monitoring of active journeys |
| Notifications | Amazon SNS + DynamoDB in-app alert history | Multi-channel proactive alerts with deduplication |
| Observability | Amazon CloudWatch Logs & Metrics | Provider failures, polling latency, alert count, risk transitions |
| Security | AWS IAM (least privilege), Secrets Manager / env vars, strict input validation & CORS | No committed secrets; user-scoped data isolation |
| Infrastructure | AWS SAM (`infrastructure/template.yaml`) | Reproducible serverless deployment |
| Testing | Vitest (unit & integration) | Fast TypeScript test runner for risk engine, simulator, API, recovery |

---

## 3. Repository Structure

```text
Winterhacks/
├── README.md
├── MASTER_PLAN.md
├── PROJECT_STATUS.md
├── TASK_LEDGER.md
├── SESSION_HANDOFF.md
├── DECISIONS.md
├── CHANGELOG.md
├── TROUBLESHOOTING.md
├── .env.example
├── .gitignore
├── docs/
│   ├── ARCHITECTURE.md
│   ├── ARCHITECTURE.pdf
│   ├── PROJECT_DETAILS.md
│   ├── PROJECT_DETAILS.pdf
│   ├── API_REFERENCE.md
│   ├── DATABASE_SCHEMA.md
│   └── DEPLOYMENT_GUIDE.md
├── frontend/
├── backend/
│   ├── shared/
│   ├── providers/
│   │   ├── live/
│   │   └── simulator/
│   └── functions/
│       ├── journeys/
│       ├── monitor/
│       ├── risk-engine/
│       ├── recovery/
│       └── notifications/
├── infrastructure/
└── tests/
    ├── unit/
    └── integration/
```

---

## 4. Development Phases & Checkpoints

- **Phase 0 — Project Initialization:** Inspect workspace & docs, establish project-management files, scaffold React + TypeScript + Vite + Tailwind frontend, verify build, initialize Git baseline.
- **Phase 1 — UI Foundation:** Design tokens (dark navy/charcoal, icy blue/cyan, accessible status badges), navigation, landing page, dashboard layout, reusable components, journey timeline, risk status cards, responsive design with clearly labelled sample data.
- **Phase 2 — Business Logic (Risk Engine):** Canonical TypeScript domain models, transfer buffer & platform/accessibility math, configurable risk classifications (`safe`, `watch`, `high`, `missed`), explanation-first output, comprehensive unit tests and edge cases.
- **Phase 3 — Train Data & Simulator:** `TrainDataProvider` interface, deterministic event simulator, repeatable demo scenarios (on-time, increasing delay, decreasing delay, sudden delay, missing data, stale data, missed connection), freshness logic, wire simulator to UI.
- **Phase 4 — Backend & Persistence:** Backend project setup, API Gateway + Lambda handlers, DynamoDB tables (`Journeys`, `TrainSnapshots`, `RiskAssessments`, `Alerts`), journey CRUD & status endpoints, persistence tests.
- **Phase 5 — Monitoring & Alerts:** EventBridge Scheduler, monitoring Lambda, provider polling with backoff/timeout, automatic risk recalculation, SNS integration, alert deduplication, CloudWatch metrics.
- **Phase 6 — Recovery Planner:** Alternative service discovery, feasibility calculation, multi-criteria ranking, explanation & operator-verification disclaimers, recovery UI integration.
- **Phase 7 — Full Integration:** Connect frontend to backend APIs, remove obsolete mocks, end-to-end verification of journey creation, persistence, monitoring, alerts, and recovery.
- **Phase 8 — Quality Assurance:** Full unit & integration test suites, responsive & accessibility QA, error handling, security & performance review, critical bug fixes.
- **Phase 9 — Deployment & Demo Readiness:** AWS SAM deployment, Amplify frontend deployment, live AWS verification (API, DynamoDB, EventBridge, SNS), repeatable demo scripts, final documentation.

---

## 5. Feature Priorities

- **P1 (Must Ship):** Multi-leg Journey Builder, Journey Dashboard & Timeline, Pure Connection Risk Engine with transparent explanations, Data Freshness & Uncertainty indicators, Deterministic Train Simulator, Recovery Planner, Working alerts (in-app + AWS SNS).
- **P2 (Should Ship):** EventBridge scheduled monitoring, DynamoDB persistence, alert deduplication, platform-change & accessibility-aware transfer assumptions, CloudWatch metrics.
- **P3 (Stretch — only if core is rock solid):** Station-specific walking times, external weather/fog context from a trusted source, calibrated survival probability (only if backed by validation dataset).

---

## 6. Final Acceptance Criteria

- [ ] Landing page and responsive dashboard work cleanly on desktop and mobile.
- [ ] Multi-leg journey builder supports adding, editing, and saving >= 2 legs and transfer assumptions.
- [ ] Journeys persist via backend API and DynamoDB (with local fallback documented if offline).
- [ ] Provider-independent train interface & deterministic simulator work with all 7 required scenarios.
- [ ] Connection Risk Engine passes unit tests including edge cases (stale, missing, negative buffer, platform change, accessibility).
- [ ] Every risk assessment explains exact calculation, assumptions, unknown factors, and data freshness.
- [ ] Simulated data is always visibly labelled as simulated.
- [ ] Scheduled monitoring, SNS notifications, and alert deduplication work and are verified.
- [ ] Recovery planner ranks feasible alternatives with source, freshness, and operator-verification notice.
- [ ] AWS SAM infrastructure & Amplify deployment are configured and verified (or documented with exact manual steps if credentials are absent).
- [ ] Production build succeeds with zero TypeScript/build errors.
- [ ] `README.md` and `docs/` accurately reflect implemented functionality only.


## Fog Mode · Final frontend review · bb4d068

Rehearse the simulated transfer, then verify the six cloud services against docs/AWS_SERVICE_MATRIX.md.
