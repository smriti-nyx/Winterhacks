# Fog Mode — Project Details

**Tagline:** Your intelligent railway connection guardian.  
**Category:** Travel technology / predictive mobility / decision support  
**One-line pitch:** Fog Mode predicts when a train delay threatens a passenger's next connection, explains the risk, and recommends a practical recovery plan before the connection is missed.

## 1. The problem

A passenger taking a multi-train journey can be affected by a delay on an earlier leg. Most basic train-status experiences focus on an individual train: its location, delay, or expected arrival. But passengers need to understand the consequence for the whole journey.

A train arriving 15 minutes late may be harmless when the transfer window is generous, but disastrous when the connecting service departs soon after. Platform changes, station walking time, stale status updates, and uncertain arrival predictions make the decision harder.

The missing layer is journey-level intelligence: **Will I make my connection, how certain is that assessment, and what should I do now?**

## 2. The solution

Fog Mode is a predictive connection-protection platform for multi-leg rail journeys. A passenger enters the train legs and transfer points. Fog Mode monitors available train status data, estimates whether each transfer remains feasible, highlights uncertainty, and surfaces alternative journeys when risk becomes high.

It does not merely report a delay. It translates operational information into a passenger-centred decision.

## 3. Product principles

1. **Journey-first, not train-first:** assess the impact of a delay on the complete itinerary.
2. **Act before failure:** notify passengers when there is still time to respond.
3. **Explain the assessment:** show arrival estimate, departure time, transfer assumption, buffer, and data timestamp.
4. **Honest uncertainty:** identify stale, missing, simulated, or low-confidence data.
5. **Actionable recovery:** recommend alternatives, but never claim a ticket is booked.
6. **Accessible by design:** support readable alerts, clear language, and optional mobility-aware transfer assumptions.

## 4. The complete feature set

### A. Smart multi-leg journey builder
- Add two or more train legs.
- Specify origin, destination, service date, and transfer station.
- Display a visual journey timeline.
- Calculate the scheduled connection window.
- Allow the passenger to review or edit transfer assumptions.

### B. Journey-aware train monitoring
- Refresh train status for active journey legs.
- Show scheduled and estimated arrival.
- Record source and last-updated timestamp.
- Distinguish live, delayed, stale, unknown, and simulated status.
- Avoid excessive polling and respect provider limits.

### C. Connection Risk Engine — the core feature
For every transfer, calculate the available buffer:

`Buffer = Connecting departure − Predicted arrival − Estimated transfer time`

Classify the connection into transparent risk bands:
- **Safe:** enough buffer under current assumptions.
- **Watch:** connection remains possible but is becoming fragile.
- **High risk:** very little or no practical buffer remains.
- **Missed / unlikely:** current estimate indicates the transfer cannot be made.

Risk thresholds must be configurable and calibrated. The MVP should show the actual buffer and assumptions rather than pretending that a simple rule is a scientifically validated probability.

### D. Predictive connection survival estimate — advanced
A numeric probability can become a compelling differentiator, but only after calibration against historical or simulated arrival and transfer outcomes. The model should estimate the chance that the passenger reaches the next departure in time.

Potential features include delay trend, route, station, time of day, historical prediction error, transfer-time distribution, and data freshness. Evaluate probability calibration and the false-safe rate. Until validated, show a risk band, not a made-up percentage.

### E. Platform and station transition intelligence
- Include platform-change status when a trusted feed provides it.
- Estimate walking time only from sourced station data or an explicitly labelled conservative/user-configured assumption.
- Account for accessibility or mobility needs when supplied by the passenger.
- Increase risk when platform or station information is unknown and materially affects the transfer.

### F. Proactive alerts
- Connection status changed to watch or high risk.
- Connection is now unlikely.
- A platform change materially affects transfer feasibility.
- A better alternative has been identified.
- Data has become stale and the assessment cannot be trusted.

Use alert deduplication and sensible thresholds to avoid spamming passengers. Every alert should explain the reason and provide a next action.

### G. Dynamic recovery planner
- Find later services from the transfer station or a feasible nearby station.
- Compare destination arrival time, waiting time, number of transfers, and confidence.
- Explain why an alternative is recommended.
- Clearly label data source and freshness.
- Let passengers verify tickets and service rules with the official operator.

### H. Data confidence and transparency
Every status and recommendation should show whether it is live, cached/stale, predicted, or simulated. Fog Mode should display the source update time and communicate when data is insufficient to make a reliable recommendation.

### I. Journey dashboard
- At-a-glance journey health.
- Leg-by-leg timeline.
- Connection risk cards.
- Last-updated timestamps.
- Alert history.
- Alternative journey comparison.
- Clear next-best action.

## 5. Example user journey

**Scenario:** A passenger has two train legs and a short transfer.

1. Passenger adds Train A and Train B to Fog Mode.
2. Fog Mode calculates the scheduled transfer window.
3. Train A's status feed reports a delay.
4. Monitoring updates Train A's estimated arrival.
5. The risk engine subtracts estimated transfer time from the remaining window.
6. The connection changes from Safe to Watch or High Risk.
7. Fog Mode explains the calculation and shows how fresh the data is.
8. The recovery planner checks later feasible services.
9. The passenger receives an alert with the best available next action.

## 6. What makes Fog Mode different?

| Typical train-status app | Fog Mode |
|---|---|
| Reports a train's delay | Explains the effect on the passenger's connection |
| Focuses on one train | Evaluates the complete multi-leg journey |
| Shows status information | Converts status into a risk assessment |
| Leaves recovery research to the passenger | Finds and compares feasible alternatives |
| May hide uncertainty behind a status label | Shows source, timestamp, confidence, and assumptions |

The differentiator is not a map or chatbot. It is the connection-risk decision engine and the recovery workflow built around it.

## 7. Target users

- Passengers taking multi-leg journeys.
- People travelling through unfamiliar or large stations.
- Passengers with tight transfer windows.
- Families coordinating complex journeys.
- Travellers who need earlier warning to make alternate arrangements.

## 8. MVP scope and prioritization

### Must ship
- Responsive journey builder for at least two legs.
- Train status provider interface.
- Deterministic connection-risk calculation.
- Risk explanation and data freshness indicator.
- Journey dashboard and timeline.
- At least one working notification path or in-app alert.
- Recovery planner using a legitimate data source or explicitly simulated alternatives.
- AWS deployment and clear demo data labelling.

### Should ship
- Scheduled monitoring with EventBridge.
- DynamoDB persistence.
- SNS notifications.
- Platform-change input where data exists.
- Alert deduplication.
- Test suite for risk scenarios.

### Stretch goals
- Calibrated connection survival probability.
- Station-specific walking-time data.
- Weather/fog context from a trustworthy source.
- Accessibility-aware route assumptions.
- More than one live railway data provider.

Do not sacrifice a reliable end-to-end journey flow to add unfinished stretch features.

## 9. Demo storyline

Open with a human problem, not a feature list:

"It's 8:15 PM. You're travelling home. Your first train is delayed, and your connecting train leaves in 35 minutes. A normal status app tells you the train is late. But will you make it home?"

Then demonstrate:
1. Create a two-leg journey.
2. Show the original connection buffer.
3. Trigger a delay event.
4. Watch the risk engine recalculate.
5. Show the explanation and data freshness.
6. Display a recovery option.
7. Show an alert arriving before the connection is lost.

Use a deterministic simulator if live data is not dependable during judging. Clearly disclose the simulation. A repeatable, honest demo is stronger than a live integration that fails unpredictably.

## 10. Suggested interface

### Main dashboard
- Header: Fog Mode brand, journey selector, profile/settings.
- Hero: current journey health and next action.
- Timeline: each train leg and transfer.
- Connection cards: risk band, buffer, estimated arrival, next departure.
- Alert panel: recent changes.
- Recovery panel: ranked alternatives.

### Visual language
- Calm, high-contrast travel interface.
- Green for safe, amber for watch, red for high risk.
- Neutral styling for unknown or stale data.
- Never use colour alone; pair every status with text and an icon.
- Make timestamps and uncertainty easy to find.

## 11. Technology direction

Suggested stack:
- Frontend: React + TypeScript, responsive CSS, AWS Amplify Hosting.
- API: Amazon API Gateway.
- Compute: AWS Lambda with TypeScript or Python.
- Storage: Amazon DynamoDB.
- Scheduling: Amazon EventBridge Scheduler.
- Notifications: Amazon SNS plus in-app alert history.
- Monitoring: Amazon CloudWatch.
- Tests: unit tests for risk engine and integration tests for journey flow.

Use a provider adapter so the app is not coupled to one railway API. Keep the risk engine as a pure, testable module.

## 12. Risks and mitigation

| Risk | Mitigation |
|---|---|
| No reliable live train API | Build provider adapter and deterministic demo simulator; disclose simulated data |
| Stale or inconsistent updates | Show timestamps, freshness labels, and unknown state |
| False confidence in risk score | Start with transparent buffer/risk bands; calibrate probabilities before displaying them |
| Too many notifications | Deduplicate and notify only on meaningful transitions |
| Platform data unavailable | Show unknown; use conservative transfer assumptions |
| Scope becomes too large | Prioritize end-to-end MVP before stretch features |
| AWS integration feels superficial | Deploy and genuinely use the services represented in the architecture |

## 13. Success criteria

A strong hackathon submission should demonstrate:
- A complete multi-leg journey can be created and monitored.
- A delay changes the connection assessment in a reproducible way.
- The app explains exactly why the connection is at risk.
- The passenger receives a useful, timely alert.
- At least one recovery option is surfaced with honest source/freshness labels.
- The AWS services in the submission are demonstrably integrated.
- The demo is repeatable and does not misrepresent simulated data.

## 14. The pitch

**Fog Mode is a predictive railway connection-protection platform. It turns train-delay information into journey-level decisions — warning passengers when a transfer is at risk, explaining why, and helping them find a way forward before they are stranded.**

The product's promise is simple: don't just tell passengers their train is late. Help them protect the rest of their journey.
