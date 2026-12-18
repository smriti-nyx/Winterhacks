# Fog Mode — AWS Backend & Integration

TypeScript serverless backend connecting the Fog Mode React frontend, provider-independent train-data adapter, risk intelligence engine, DynamoDB persistence, EventBridge monitoring, and SNS notifications.

> **Deployment Status:** Implemented and verified **locally** with simulated data and mocked AWS SDK clients. **Not yet deployed to AWS** (`aws` and `sam` CLIs are not installed in this development environment).

---

## Architecture

- **API Gateway (REST API)** → Lambda handlers in [`src/handlers/`](src/handlers/)
  - `GET /health`
  - `POST /journeys`
  - `GET /journeys/{journeyId}`
  - `POST /journeys/{journeyId}/assess`
  - `GET /journeys/{journeyId}/recovery`
- **EventBridge Schedule** → `src/handlers/monitor-journeys.ts`
- **Amazon DynamoDB** (`PAY_PER_REQUEST`, 4 tables in [`../infrastructure/template.yaml`](../infrastructure/template.yaml)):
  - `FogModeJourneys-{env}` (PK: `journeyId`, GSI: `userId-createdAt-index`)
  - `FogModeTrainSnapshots-{env}` (PK: `trainKey` = `serviceDate#trainNumber`, SK: `observedAt`, TTL: `expiresAt`)
  - `FogModeRiskAssessments-{env}` (PK: `journeyId`, SK: `assessmentSortKey`)
  - `FogModeAlerts-{env}` (PK: `journeyId`, SK: `alertSortKey`, GSI: `deduplicationKey-index`) — atomic deduplication using `DEDUP#<key>` conditional `PutItem`
- **Amazon SNS** → `src/notifications/sns-publisher.ts` (with `LocalLogNotificationPublisher` fallback locally)
- **Train-Data Adapter** → `src/providers/`
  - `SIMULATED` (`SimulatedTrainDataProvider`): deterministic demo scenarios (`on_time`, `delayed_incoming`, `sudden_delay`, `missed_connection`, `stale_data`, `missing_data`). Always sets `isSimulated: true`.
  - `CACHED` (`CachedTrainDataProvider`): caches snapshots in `TrainSnapshots`, enforces `STALE_DATA_THRESHOLD_MINUTES`, preserves `isSimulated` truthfully, and falls back to `STALE` snapshot if upstream fails.
  - `LIVE` (`LiveTrainDataProvider`): safe placeholder that explicitly throws `ConfigurationError` until a reliable external API is integrated.
- **Risk Engine Integration** → `src/risk-engine/`
  - `RiskEnginePort` seam so Developer 2's risk engine can be plugged in via [`src/container.ts`](src/container.ts) without rewriting handlers or services.
  - `MockRiskEngineAdapter` is clearly isolated and labeled `mock-adapter`.
- **Shared Contracts** → Imported directly from `@winterhacks/shared/contracts` ([`../shared/src/contracts.ts`](../shared/src/contracts.ts)); never redefined.

---

## Local Setup & Demo Workflow

```bash
cd backend
npm install
npm run typecheck
npm test
npm run dev
```

The local server starts at `http://localhost:3001` using in-memory persistence, `SIMULATED` data, and local notification logging — seeded with `demo-journey-01`.

### Try the Demo Flow

```bash
# 1. Health check
curl http://localhost:3001/health

# 2. Fetch the seeded demo journey
curl http://localhost:3001/journeys/demo-journey-01

# 3. Assess the journey (default scenario: delayed_incoming -> 22 min delay, HIGH risk)
curl -X POST http://localhost:3001/journeys/demo-journey-01/assess \
  -H "Content-Type: application/json" \
  -d '{"scenario":"delayed_incoming"}'

# 4. Assess again in the same window -> duplicate alert suppressed
curl -X POST http://localhost:3001/journeys/demo-journey-01/assess \
  -H "Content-Type: application/json" \
  -d '{"scenario":"delayed_incoming"}'

# 5. Fetch ranked recovery options
curl http://localhost:3001/journeys/demo-journey-01/recovery
```

---

## AWS Deployment (Not Yet Executed)

Prerequisites: AWS CLI v2, AWS SAM CLI, configured AWS credentials (never committed to Git).

```bash
cd infrastructure
sam build
sam deploy --guided
```

Set `VITE_API_BASE_URL` in AWS Amplify Console (configured via [`../amplify.yml`](../amplify.yml)) to the `ApiBaseUrl` CloudFormation output, and pass the Amplify URL as `AllowedOrigin` to tighten CORS.

---

## Cost, Quotas & Security Notes

- **Free Tier-conscious choices:**
  - DynamoDB `PAY_PER_REQUEST` (no idle provisioned RCU/WCU cost; free tier covers 25 GB storage and generous request allowance for hackathon traffic).
  - Lambda `arm64`, 256 MB memory, short timeouts (1M free requests/month).
  - CloudWatch Log Groups set to **7-day retention**.
  - EventBridge monitoring defaults to `rate(15 minutes)` (keep conservative to avoid unnecessary Lambda/DynamoDB invocations).
  - API Gateway REST API: first 1M calls/month free for 12 months on new accounts.
  - SNS: first 1M publishes/month free; email subscriptions are free (1,000/month).
- **Quotas / caveats:**
  - DynamoDB `Scan` is used by `listActive()` for MVP simplicity; for production scale, add a `status-updatedAt-index` GSI or schedule-per-journey pattern.
  - Never commit `.env`, API keys, or AWS credentials.
  - IAM policies in `infrastructure/template.yaml` follow least-privilege per Lambda function.
  - Add API Gateway authentication (e.g., Cognito/JWT authorizer) before storing real personal passenger data.
