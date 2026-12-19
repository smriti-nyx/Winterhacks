# Fog Mode — API Reference

All endpoints accept and return `application/json` over HTTPS (or HTTP in local development at `http://localhost:3001` via `npm run dev:api`).

> **Authentication Header:** API Gateway JWT authorizer (`claims.sub`) or local development header `x-user-id`.

## Endpoints

| Method | Path | Purpose | Status |
|---|---|---|---|
| `GET` | `/health` | Service health check | Implemented (`backend/functions/journeys/`) |
| `POST` | `/journeys` | Create a multi-leg journey | Implemented (`backend/functions/journeys/`) |
| `GET` | `/journeys` | List current user's journeys | Implemented (`backend/functions/journeys/`) |
| `GET` | `/journeys/{journeyId}` | Retrieve journey details (user-scoped) | Implemented (`backend/functions/journeys/`) |
| `PATCH` | `/journeys/{journeyId}` | Update legs/transfers/preferences or cancel | Implemented (`backend/functions/journeys/`) |
| `GET` | `/journeys/{journeyId}/status` | Refresh & return leg snapshots (`isSimulated` labelled) | Implemented (`backend/functions/journeys/`) |
| `GET` | `/journeys/{journeyId}/risks` | Evaluate & return `RiskAssessment`, explanation & alerts | Implemented (`backend/functions/journeys/`) |
| `GET` | `/journeys/{journeyId}/alternatives` | Get ranked `RecoveryOption[]` & operator verification notice | Implemented (`backend/functions/journeys/`) |
| `POST` | `/journeys/{journeyId}/alerts/test` | Trigger & persist a test alert | Implemented (`backend/functions/journeys/`) |

## Example `GET /journeys/{journeyId}/risks` Response Shape

```json
{
  "journeyId": "int-journey-01",
  "assessment": {
    "journeyId": "int-journey-01",
    "overallRisk": "CRITICAL",
    "confidence": 0.85,
    "transferRisks": [
      {
        "transferId": "transfer-01",
        "riskLevel": "CRITICAL",
        "missProbability": 0.95,
        "reason": "Connection at AGC is MISSED (-10 min buffer)."
      }
    ],
    "provenance": {
      "source": "fog-mode-simulator",
      "status": "SIMULATED",
      "isSimulated": true,
      "fetchedAt": "2026-12-18T14:45:00Z",
      "sourceTimestamp": "2026-12-18T14:44:00Z",
      "note": "Assessment includes simulated train data. Miss indicators are deterministic heuristics."
    },
    "assessedAt": "2026-12-18T14:45:00Z"
  },
  "alerts": []
}
```
