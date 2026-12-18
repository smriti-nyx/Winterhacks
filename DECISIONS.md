# Technical Decisions Log (DECISIONS.md)

Record all meaningful architectural, product, and tooling decisions here so future sessions never contradict prior choices.

---

## ADR-001: Consistent TypeScript Stack Across Frontend, Backend, and Shared Domain Logic
- **Date:** 2026-12-18
- **Status:** Accepted
- **Context:** `ARCHITECTURE.md` permits TypeScript or Python for AWS Lambda. The frontend is React + TypeScript, and the Connection Risk Engine must be a pure, unit-tested module shared or reusable without UI/AWS SDK coupling.
- **Decision:** Use TypeScript consistently for `frontend/`, `backend/`, and `tests/`, with a pure `shared/` + `risk-engine/` core module.
- **Consequences:** Single type system for canonical domain models (`Journey`, `JourneyLeg`, `Transfer`, `TrainStatusSnapshot`, `RiskAssessment`, `Alert`, `AlternativeService`), zero schema drift between frontend and Lambda handlers, and unified Vitest testing.

## ADR-002: AWS SAM for Infrastructure as Code
- **Date:** 2026-12-18
- **Status:** Accepted
- **Context:** The architecture requires API Gateway, Lambda, DynamoDB, EventBridge Scheduler, SNS, CloudWatch, and IAM, plus Amplify Hosting for the frontend.
- **Decision:** Use AWS SAM (`infrastructure/template.yaml`) for backend serverless resources and IAM roles, paired with Amplify Hosting (`amplify.yml`) for the frontend.
- **Consequences:** Declarative, reproducible IaC that maps 1:1 to `docs/ARCHITECTURE.md` and can be deployed via `sam build && sam deploy` once AWS credentials are configured.

## ADR-003: Four Explicit DynamoDB Tables for MVP Clarity
- **Date:** 2026-12-18
- **Status:** Accepted
- **Context:** `ARCHITECTURE.md` recommends avoiding premature single-table complexity for the hackathon MVP.
- **Decision:** Implement four distinct tables: `Journeys` (PK `journeyId`, GSI `userId-createdAt-index`), `TrainSnapshots` (PK `trainKey`, SK `observedAt`, TTL enabled), `RiskAssessments` (PK `journeyId`, SK `createdAt#transferId`), and `Alerts` (PK `journeyId`, SK `createdAt#alertId`).
- **Consequences:** Straightforward queries, easy debugging in AWS Console, clean separation of concerns.

## ADR-004: Configurable Connection Risk Thresholds & Honest Uncertainty
- **Date:** 2026-12-18
- **Status:** Accepted
- **Context:** Core formula is `Buffer = D2 - ETA1 - Ttransfer`. False-safe predictions are dangerous. Numeric probabilities must not be fabricated.
- **Decision:**
  - Starting default thresholds (configurable per assessment/config):
    - `safe`: `bufferMinutes >= 20`
    - `watch`: `5 <= bufferMinutes <= 19`
    - `high`: `0 <= bufferMinutes <= 4`
    - `missed`: `bufferMinutes < 0`
  - Missing, stale (> threshold age), or contradictory status data resolves to `unknown` risk/confidence state—never silently treated as `on_time` or `safe`.
  - Do NOT display a fake `survivalProbability` percentage in MVP; display transparent buffer math, assumptions, and risk band.
- **Consequences:** High explainability and zero fabricated precision.

## ADR-005: Deterministic Train Simulator + Provider Adapter Pattern
- **Date:** 2026-12-18
- **Status:** Accepted
- **Context:** External live rail APIs often require paid/restricted keys or fail unpredictably during hackathon demos.
- **Decision:** Build a strict `TrainDataProvider` interface in `backend/providers/` with a deterministic scenario simulator (`backend/providers/simulator/`) supporting all 7 required scenarios, always setting `isSimulated: true` and explicit timestamps. Leave a clean plug-in point in `backend/providers/live/` for optional live adapters.
- **Consequences:** Repeatable, reliable demos that obey the product's honesty principles.
