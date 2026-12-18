# Fog Mode — Technical Architecture

**Product:** Predictive Railway Connection Protection Platform  
**Tagline:** Know when your connection is at risk — and what to do next.  
**Architecture version:** 1.0  
**Target:** AWS-powered hackathon MVP with a production-minded design

## 1. Architecture goals

Fog Mode is not a train-tracking clone. It combines journey-level monitoring, connection feasibility analysis, timely alerts, and recovery planning. The architecture must:

- Monitor each leg of a passenger's multi-leg journey.
- Convert train status changes into journey-level risk assessments.
- Explain why a connection is safe, at risk, or unlikely.
- Recommend viable alternatives without presenting uncertain data as fact.
- Support both a live data provider and a clearly labelled demo simulator.
- Keep the core decision logic deterministic, testable, and independent of the UI.

## 2. High-level AWS architecture

```mermaid
flowchart TD
    U[Passenger Web App] --> A[Amazon API Gateway]
    A --> L[AWS Lambda API]
    L --> D[(Amazon DynamoDB)]
    L --> P[Train Data Provider Adapter]
    P --> X[External Railway Data API]
    E[Amazon EventBridge Scheduler] --> M[AWS Lambda Monitor]
    M --> P
    M --> D
    M --> R[AWS Lambda Risk Engine]
    R --> D
    R --> N[Amazon SNS]
    N --> U
    L --> Q[AWS Lambda Recovery Planner]
    Q --> P
    Q --> D
    C[Amazon CloudWatch] -. logs and metrics .-> L
    C -. logs and metrics .-> M
    C -. logs and metrics .-> R
```

### AWS service responsibilities

| Service | Responsibility |
|---|---|
| AWS Amplify Hosting | Deploy and host the responsive web frontend; optional Amplify authentication integration |
| Amazon API Gateway | HTTPS API entry point for the frontend |
| AWS Lambda | Stateless API handlers, monitoring jobs, risk calculations, and recovery planning |
| Amazon DynamoDB | Store users, journeys, legs, train snapshots, risk assessments, and alert history |
| Amazon EventBridge Scheduler | Trigger periodic monitoring for active journeys |
| Amazon SNS | Deliver notifications through configured channels; in-app alerts remain available in the app |
| Amazon CloudWatch | Centralized logs, metrics, alarms, and operational debugging |
| AWS IAM | Least-privilege permissions between services |

**Important:** Use only the AWS services actually integrated in the submitted build. Do not claim a service is used merely because it appears in a proposed diagram.

## 3. Runtime data flow

1. Passenger creates a journey with one or more train legs and transfer stations.
2. Frontend sends the journey to API Gateway.
3. Lambda validates and stores the journey in DynamoDB.
4. EventBridge schedules monitoring for active journeys.
5. A monitoring Lambda requests current train status through the provider adapter.
6. The adapter normalizes provider-specific fields into Fog Mode's canonical train-status model.
7. The risk engine estimates arrival time and transfer feasibility.
8. The resulting assessment, evidence timestamp, and confidence label are stored.
9. If a meaningful risk transition occurs, the notification service sends an alert.
10. When risk crosses a configured threshold, the recovery planner searches for alternatives and ranks feasible options.
11. The frontend displays the assessment, evidence freshness, explanation, and recommended next action.

## 4. Core domain model

### Journey
- `journeyId` — unique identifier
- `userId` — owner
- `status` — draft, active, completed, cancelled
- `legs` — ordered train legs
- `createdAt`, `updatedAt`
- `notificationPreferences`

### Journey leg
- `legId`
- `trainNumber` and `trainName`
- `originStationCode`, `destinationStationCode`
- `scheduledDeparture`, `scheduledArrival`
- `serviceDate`
- `providerReference` — optional provider-specific identifier

### Transfer
- `fromLegId`, `toLegId`
- `stationCode`
- `scheduledConnectionMinutes`
- `minimumTransferMinutes`
- `walkingMinutes` — sourced or user-configured; otherwise use a conservative default and label it
- `platformChange` — unknown, same, different
- `accessibilityRequirements` — optional user-entered constraints

### Train status snapshot
- `trainNumber`
- `observedAt`
- `source`
- `sourceUpdatedAt`
- `currentStatus`
- `estimatedArrival`
- `delayMinutes`
- `confidence` — high, medium, low
- `isSimulated`

### Risk assessment
- `assessmentId`
- `journeyId`, `transferId`
- `predictedArrivalAt`
- `nextDepartureAt`
- `estimatedTransferMinutes`
- `bufferMinutes`
- `survivalProbability` — only when supported by a calibrated model
- `riskLevel` — safe, watch, high, missed
- `explanation`
- `dataFreshness`
- `createdAt`

### Alert
- `alertId`
- `journeyId`
- `riskAssessmentId`
- `type`
- `message`
- `createdAt`
- `deliveryStatus`
- `deduplicationKey`

## 5. DynamoDB table design

For a hackathon MVP, start with a small number of tables and simple access patterns. Avoid premature single-table complexity.

### Suggested tables

**Journeys**
- Partition key: `journeyId`
- Attributes: `userId`, `status`, `legs`, `transfers`, timestamps, preferences
- GSI: `userId-createdAt-index` for listing a user's journeys

**TrainSnapshots**
- Partition key: `trainKey` (`serviceDate#trainNumber`)
- Sort key: `observedAt`
- Attributes: normalized status, source, freshness, simulated flag
- TTL: optional retention expiry for old snapshots

**RiskAssessments**
- Partition key: `journeyId`
- Sort key: `createdAt#transferId`
- Attributes: risk level, explanation, confidence, calculated values

**Alerts**
- Partition key: `journeyId`
- Sort key: `createdAt#alertId`
- Attributes: type, message, delivery status, deduplication key

A single-table design can be considered later if access patterns and scale justify it. For the MVP, clarity and correctness matter more than clever schema compression.

## 6. API contract

All endpoints use JSON over HTTPS. Add authentication and authorization before storing real personal journey data.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/journeys` | Create a journey |
| GET | `/journeys` | List current user's journeys |
| GET | `/journeys/{journeyId}` | Retrieve journey details |
| PATCH | `/journeys/{journeyId}` | Update or cancel a journey |
| GET | `/journeys/{journeyId}/status` | Get latest leg and connection status |
| GET | `/journeys/{journeyId}/risks` | Get latest risk assessments |
| GET | `/journeys/{journeyId}/alternatives` | Get recovery options |
| POST | `/journeys/{journeyId}/alerts/test` | Trigger a test alert in development |

Example risk response:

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

## 7. Connection-risk engine

This is the product's core intellectual property. It should be a standalone module with unit tests and no dependency on AWS SDKs or frontend code.

### Deterministic feasibility calculation

Let:

- `ETA1` = predicted arrival time of incoming train
- `D2` = scheduled departure time of connecting train
- `Ttransfer` = estimated time needed to move between platforms, including a safety allowance
- `B` = remaining buffer

`B = D2 - ETA1 - Ttransfer`

Interpretation:
- Positive buffer: connection may be feasible.
- Near-zero buffer: connection is fragile.
- Negative buffer: connection is unlikely under current estimates.

Use configurable thresholds, for example:
- `safe`: buffer >= 20 minutes
- `watch`: buffer between 5 and 19 minutes
- `high`: buffer between 0 and 4 minutes
- `missed`: buffer < 0 minutes

These are starting product defaults, not universal railway rules. Calibrate them using station-specific transfer information and actual operating data.

### Probability: do not fake precision

A survival probability must not be a hand-written mapping from risk labels. Only show a numeric probability after calibrating a model against historical outcomes or a defensible simulation dataset. Until then, show a transparent risk band and the buffer calculation.

A later probabilistic model can estimate:
`P(actual arrival + transfer time < connecting departure)`

Potential model inputs:
- Current delay and delay trend
- Route and station
- Time of day and day of week
- Weather or fog conditions, only when a trustworthy source is available
- Historical arrival error distribution
- Transfer-time distribution
- Data age and source reliability

Evaluate calibration, Brier score, and false-safe rate. A false-safe prediction is especially costly because it can cause a passenger to rely on a connection they will miss.

### Explanation-first output

Every assessment should expose:
- What data was used and when it was updated
- Predicted arrival
- Next departure
- Transfer-time assumption
- Remaining buffer
- Why the risk band was assigned
- What is unknown

## 8. Recovery planner

When a connection becomes high risk, search for alternative services from the transfer station or another reachable station.

Rank candidates by:
1. Feasibility of reaching the departure station/platform.
2. Arrival time at final destination.
3. Number of transfers.
4. Waiting time.
5. Data freshness and confidence.

Never imply that a ticket is booked or a reservation is secured. The MVP recommends options; the passenger independently verifies availability and ticket rules with the official operator.

If no trustworthy alternative data source is available, show a clearly labelled demo scenario or a manual fallback rather than inventing services.

## 9. Train data provider adapter

Create a provider-independent interface:

```ts
type TrainStatus = {
  trainNumber: string;
  observedAt: string;
  sourceUpdatedAt?: string;
  estimatedArrival?: string;
  delayMinutes?: number;
  status: "on_time" | "delayed" | "unknown";
  confidence: "high" | "medium" | "low";
  isSimulated: boolean;
};

interface TrainDataProvider {
  getTrainStatus(trainNumber: string, serviceDate: string): Promise<TrainStatus>;
  findAlternatives(stationCode: string, after: string): Promise<AlternativeService[]>;
}
```

Implement one of:
- A legitimate live provider with documented access and permitted use; or
- A deterministic event simulator for the hackathon demo.

The UI must visibly label simulated data. Store provider source and update timestamps with every snapshot. Treat missing, stale, contradictory, or malformed data as unknown — never as on-time.

## 10. Monitoring, alerts, and resilience

- Monitor only active journeys within a relevant time window.
- Use EventBridge to trigger polling at a configurable cadence.
- Apply provider rate limits, exponential backoff, and request timeouts.
- Deduplicate alerts by journey, transfer, risk transition, and time window.
- Notify only on meaningful state changes or actionable thresholds.
- If a provider fails, retain the last snapshot but mark it stale.
- Never silently convert stale data into a fresh status.
- Add CloudWatch metrics for provider failures, polling latency, alert count, and risk transitions.

## 11. Security and privacy

- Use least-privilege IAM roles.
- Keep provider credentials in AWS Secrets Manager or secure environment configuration; never commit secrets.
- Authenticate users before exposing private journeys.
- Validate and sanitize all input.
- Restrict CORS to deployed frontend origins.
- Avoid storing unnecessary personal information.
- Do not expose one user's journey to another user.
- Use HTTPS and protect logs from leaking tokens or sensitive data.

## 12. Recommended repository structure

```text
fog-mode/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── services/
│   │   └── styles/
│   └── package.json
├── backend/
│   ├── functions/
│   │   ├── journeys/
│   │   ├── monitor/
│   │   ├── risk-engine/
│   │   ├── recovery/
│   │   └── notifications/
│   ├── providers/
│   │   ├── live/
│   │   └── simulator/
│   └── shared/
├── infrastructure/
├── docs/
│   ├── ARCHITECTURE.md
│   └── PROJECT_DETAILS.md
├── tests/
│   ├── unit/
│   └── integration/
├── .env.example
├── README.md
└── LICENSE
```

## 13. Build sequence

1. Define canonical journey, train status, transfer, and risk types.
2. Build and test the deterministic risk engine with hand-crafted scenarios.
3. Build the train simulator and repeatable event scripts.
4. Build journey CRUD APIs and persistence.
5. Build the frontend journey builder and status dashboard.
6. Add scheduled monitoring and risk reassessment.
7. Add alert deduplication and notifications.
8. Add recovery alternatives.
9. Integrate a live data provider only if access is reliable and permitted.
10. Add observability, security checks, demo seed data, and deployment documentation.

## 14. Definition of done

- A user can create and view a multi-leg journey.
- Train status is clearly sourced and timestamped.
- Stale or missing data is visibly identified.
- Risk calculations are reproducible and unit-tested.
- The app explains every risk assessment.
- Alerts are deduplicated and actionable.
- Recovery options are labelled with source and freshness.
- Simulated data is never presented as live.
- AWS services shown in the final architecture are genuinely deployed and used.
