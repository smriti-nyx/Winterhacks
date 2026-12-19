# Fog Mode

**Your intelligent railway connection guardian.**

Fog Mode is a predictive railway connection-protection platform. It evaluates multi-leg rail itineraries, predicts when an incoming delay threatens a passenger's connecting train, explains the exact buffer math and data freshness, sends deduplicated proactive alerts, and ranks feasible recovery alternatives.

> Don't just track a delay. Protect the rest of your journey.

---

## Project Status

- **Current Phase:** Phase 0 — Project Initialization (in progress)
- **Progress Tracking:** See [`MASTER_PLAN.md`](MASTER_PLAN.md), [`TASK_LEDGER.md`](TASK_LEDGER.md), [`PROJECT_STATUS.md`](PROJECT_STATUS.md), and [`SESSION_HANDOFF.md`](SESSION_HANDOFF.md).

---

## Core Capabilities (Target Architecture)

1. **Multi-Leg Journey Builder:** Configure train legs, transfer stations, platform-change status, walking time assumptions, and accessibility needs.
2. **Connection Risk Engine (Core IP):** Deterministic buffer calculation:
   `Buffer = Connecting departure - Predicted arrival - Estimated transfer time`
   Classified into configurable `safe`, `watch`, `high`, and `missed` bands (plus explicit `unknown` / `stale` states when evidence is insufficient).
3. **Train Data Provider Adapter & Simulator:** Provider-independent interface supporting a deterministic 7-scenario simulator (with explicit `SIMULATED` labelling) and optional live adapters.
4. **Proactive Monitoring & Alerts:** AWS EventBridge Scheduler + Lambda + SNS + DynamoDB alert deduplication.
5. **Recovery Planner:** Discovers and ranks later feasible services with honest source/freshness labels and operator-verification disclaimers.

---

## Repository Structure

```text
Winterhacks/
├── frontend/               # React + TypeScript + Vite + Tailwind CSS app
├── backend/                # TypeScript AWS Lambda handlers, providers, shared domain
├── infrastructure/         # AWS SAM IaC (API Gateway, Lambda, DynamoDB, EventBridge, SNS, IAM)
├── tests/                  # Unit and integration tests
├── docs/                   # Architecture, project details, API, DB schema, deployment guide
├── MASTER_PLAN.md
├── TASK_LEDGER.md
├── PROJECT_STATUS.md
├── SESSION_HANDOFF.md
├── DECISIONS.md
├── CHANGELOG.md
├── TROUBLESHOOTING.md
└── .env.example
```

---

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System architecture, domain model, DynamoDB tables, API contract, and security principles
- [`docs/PROJECT_DETAILS.md`](docs/PROJECT_DETAILS.md) — Product vision, differentiators, MVP scope, and demo storyline
- [`docs/API_REFERENCE.md`](docs/API_REFERENCE.md) — REST API endpoint specifications
- [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md) — DynamoDB table keys, GSIs, and attributes
- [`docs/DEPLOYMENT_GUIDE.md`](docs/DEPLOYMENT_GUIDE.md) — Local development and AWS SAM / Amplify deployment guide

---

## Data Integrity Commitment

- Simulated data is **always** visibly labelled as simulated (`isSimulated: true`).
- Missing, stale, or contradictory feed data is treated as `unknown`, never silently reported as `on_time` or `safe`.
- Recovery options are recommendations only; passengers must verify tickets and availability with the official rail operator.
- **Never commit secrets, API keys, or AWS credentials.**


## Fog Mode · Final frontend review · bb4d068

Start the local API with npm run dev in backend. In frontend run VITE_API_BASE_URL=http://localhost:3001 npm run dev -- --port 5173 --strictPort. Open Journey Dashboard, Load demo and Severe delay. See [the demo guide](docs/DEMO_SCRIPT.md) and [deployment checks](docs/FRONTEND_DEPLOYMENT_CHECKLIST.md).
