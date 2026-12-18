# Fog Mode — API Reference

All endpoints accept and return `application/json` over HTTPS (or HTTP in local development).

> **Implementation Status:** Blueprint specification aligned with `docs/ARCHITECTURE.md`. Endpoints will be implemented in Phase 4 and verified in Phase 7.

## Endpoints

| Method | Path | Purpose | Status |
|---|---|---|---|
| `POST` | `/journeys` | Create a multi-leg journey | Planned (Phase 4) |
| `GET` | `/journeys` | List current user's journeys | Planned (Phase 4) |
| `GET` | `/journeys/{journeyId}` | Retrieve journey details | Planned (Phase 4) |
| `PATCH` | `/journeys/{journeyId}` | Update or cancel a journey | Planned (Phase 4) |
| `GET` | `/journeys/{journeyId}/status` | Get latest leg snapshots and connection status | Planned (Phase 4) |
| `GET` | `/journeys/{journeyId}/risks` | Get latest risk assessments and explanations | Planned (Phase 4) |
| `GET` | `/journeys/{journeyId}/alternatives` | Get ranked recovery options | Planned (Phase 6) |
| `POST` | `/journeys/{journeyId}/alerts/test` | Trigger a test alert in development | Planned (Phase 5) |

## Example Risk Response

```json
{
  "journeyId": "demo-journey-01",
  "transferId": "transfer-01",
  "riskLevel": "high",
  "predictedArrivalAt": "2026-12-18T20:42:00+05:30",
  "nextDepartureAt": "2026-12-18T20:50:00+05:30",
  "estimatedTransferMinutes": 15,
  "bufferMinutes": -7,
  "confidence": "medium",
  "dataFreshness": {
    "sourceUpdatedAt": "2026-12-18T20:20:00+05:30",
    "ageMinutes": 2
  },
  "isSimulated": true,
  "explanation": "The predicted arrival leaves less time than the estimated transfer requirement."
}
```
