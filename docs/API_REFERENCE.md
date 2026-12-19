# Fog Mode — API Reference

All endpoints accept and return `application/json` over HTTPS (or HTTP on `127.0.0.1:3001` in local development).

> **Implementation Status:** Implemented and verified **locally** on branch `prince`. **Not yet deployed to AWS.**

---

## Authentication

- **Cloud (`AUTH_MODE=required`, default with DynamoDB/production):** Every endpoint except `GET /health` requires verified API Gateway authorizer context (`requestContext.authorizer.claims.sub`, `jwt.claims.sub`, or `principalId`). Missing identity returns `401 UNAUTHORIZED`. Accessing another user's journey returns `403 FORBIDDEN`. Client-provided `userId` values are **never** trusted as identity.
- **AWS Configuration:** `infrastructure/template.yaml` does **not** provision Cognito. Supply an existing User Pool ARN via the `CognitoUserPoolArn` parameter to attach the REST API authorizer.
- **Local Development (`AUTH_MODE=local`, only allowed with `PERSISTENCE_MODE=memory` and `NODE_ENV != production`):** Resolves caller identity to `local-dev-user`.

---

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/health` | None | Backend configuration status (does **not** claim verified AWS connectivity) |
| `POST` | `/journeys` | Required | Create a multi-leg journey (returns `409` on duplicate `journeyId`) |
| `GET` | `/journeys/{journeyId}` | Required (owner) | Retrieve journey details |
| `POST` | `/journeys/{journeyId}/assess` | Required (owner) | Fetch train status, calculate risk, persist assessment, emit deduplicated alert, return recovery options when risk ≥ `MEDIUM` |
| `GET` | `/journeys/{journeyId}/recovery` | Required (owner) | Return ranked feasible recovery options for the actual threatened connection |

---

## Shared Error Format (`ApiErrorResponse`)

```json
{
  "error": "Journey already exists: demo-journey-01",
  "code": "JOURNEY_ALREADY_EXISTS",
  "timestamp": "2026-12-19T09:10:00.000Z"
}
```

| HTTP | Code | Cause |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Malformed JSON, invalid `journeyId`, invalid scenario, station discontinuity, duplicate leg/transfer ID, chronological inconsistency, or missing transfer coverage |
| `401` | `UNAUTHORIZED` | Missing verified authorizer identity in cloud mode |
| `403` | `FORBIDDEN` | Caller does not own the requested journey |
| `404` | `JOURNEY_NOT_FOUND` | Journey does not exist |
| `409` | `JOURNEY_ALREADY_EXISTS` | Duplicate `journeyId` on `POST /journeys` |
| `413` | `PAYLOAD_TOO_LARGE` | Request body exceeds `MAX_REQUEST_BODY_BYTES` (default 100 KB) |
| `500` | `INTERNAL_SERVER_ERROR` | Unhandled server error |
| `502` | `PROVIDER_UNAVAILABLE` | Upstream train-data provider failure without cache fallback |
| `503` | `LIVE_PROVIDER_NOT_CONFIGURED` / `LIVE_PROVIDER_NOT_IMPLEMENTED` | `TRAIN_DATA_PROVIDER=live` selected without live credentials/integration |

---

## Examples

### `GET /health` → `200 OK`

```json
{
  "status": "ok",
  "service": "fog-mode-backend",
  "timestamp": "2026-12-19T09:10:00.000Z",
  "persistenceMode": "memory",
  "trainDataProvider": "simulator",
  "notificationMode": "local",
  "authMode": "local",
  "riskEngine": "mock-adapter",
  "connectivityVerified": false,
  "checks": {
    "dynamodb": "not_applicable",
    "sns": "not_applicable"
  }
}
```

### `POST /journeys` → `201 Created`

Request:
```json
{
  "journeyId": "demo-journey-01",
  "status": "active",
  "scenario": "delayed_incoming",
  "legs": [
    {
      "legId": "leg-1",
      "trainNumber": "12301",
      "trainName": "Howrah Rajdhani (Demo)",
      "originStation": "CNB",
      "destinationStation": "NDLS",
      "scheduledDeparture": "2026-12-19T08:00:00Z",
      "scheduledArrival": "2026-12-19T11:00:00Z"
    },
    {
      "legId": "leg-2",
      "trainNumber": "12004",
      "trainName": "Shatabdi Express (Demo)",
      "originStation": "NDLS",
      "destinationStation": "CDG",
      "scheduledDeparture": "2026-12-19T11:30:00Z",
      "scheduledArrival": "2026-12-19T14:35:00Z"
    }
  ],
  "transfers": [
    {
      "transferId": "transfer-01",
      "stationCode": "NDLS",
      "fromLegId": "leg-1",
      "toLegId": "leg-2",
      "minimumRequiredMinutes": 15
    }
  ]
}
```
Notes:
- `journeyId` is optional (server generates one if omitted). When provided, it must match `/^[a-zA-Z0-9_-]+$/` (1–100 chars).
- `scheduledBufferMinutes` is always calculated server-side.
- If `transfers` is omitted on a multi-leg journey with continuous stations and valid chronological order, consecutive transfers are derived automatically.
- Valid `scenario` values: `on_time`, `delayed_incoming`, `sudden_delay`, `missed_connection`, `stale_data`, `missing_data`.

### `POST /journeys/{journeyId}/assess` → `200 OK`

Request (all fields optional):
```json
{
  "scenario": "delayed_incoming",
  "forceRefresh": true
}
```
Response (`AssessJourneyResponse` from `@winterhacks/shared/contracts`):
```json
{
  "assessment": {
    "journeyId": "demo-journey-01",
    "overallRisk": "HIGH",
    "confidence": 0.75,
    "transferRisks": [
      {
        "transferId": "transfer-01",
        "riskLevel": "HIGH",
        "missProbability": 0.72,
        "reason": "Effective buffer (8 min) is below required transfer time (15 min). (mock-adapter)"
      }
    ],
    "provenance": {
      "source": "mock-risk-engine-adapter",
      "status": "SIMULATED",
      "isSimulated": true,
      "fetchedAt": "2026-12-19T09:10:00.000Z",
      "sourceTimestamp": "2026-12-19T09:09:00.000Z",
      "note": "MOCK ADAPTER assessment using SIMULATED data. Replace with Developer 2 risk engine when available."
    },
    "assessedAt": "2026-12-19T09:10:00.000Z"
  },
  "recoveryOptions": [],
  "alerts": []
}
```

### `GET /journeys/{journeyId}/recovery` → `200 OK`

Returns ranked feasible alternatives departing from the **most threatened transfer station** at or after `max(now, expectedArrival + minimumRequiredMinutes)` (or conservatively from `max(now, scheduledArrival + minimumRequiredMinutes)` when incoming telemetry is missing), always including `isSimulated` and an official railway operator verification `disclaimer`.

---

## Scheduled Monitoring (`infrastructure/template.yaml`)

- EventBridge schedule is **disabled by default** (`MonitorEnabled=false`) for deployment preparation.
- When enabled, monitoring stops reassessing completed/cancelled/expired journeys and bounds each run by `MONITOR_MAX_BATCH_SIZE` (default `25`) and `MONITOR_TIME_BUDGET_MS` (default `45000`).
