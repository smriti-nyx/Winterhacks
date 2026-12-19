# Shared Data Contract — coordination notes

The single authoritative TypeScript contract is `shared/src/contracts.ts`. This file documents coordination rules, not duplicate type definitions.

- Developers 1, 2 and 3 must import the common Journey, JourneyLeg, Transfer, DataProvenance, RiskAssessment, RecoveryOption and Alert definitions rather than independently redefine them.
- F-04.1 uses only existing sample presentation fixtures and has no domain calculations or backend calls. Its UI-only route labels are not alternate domain interfaces.
- Existing RiskLevel uses LOW, MEDIUM, HIGH and CRITICAL; display labels may be human-readable. A direct journey has no connection to assess; that is not a new shared RiskLevel value.
- DataProvenance distinguishes LIVE, SIMULATED, STALE and MISSING. Missing timestamps/confidence must not be invented. F-04.1 explicitly says it is not live and freshness/confidence are unavailable.
- RiskAssessment currently requires missProbability. Architecture documentation disallows uncalibrated probabilities; resolve this jointly before API integration, never fabricate a numeric prediction in the dashboard.
- F-05 and API integration: agree on creation payload and endpoint response shape with Developers 2 and 3; import shared contracts. Any contract change requires coordination and tests, not a frontend-only edit.
- The F-04.1 patch does not modify shared/src/contracts.ts.


## Fog Mode · Final frontend review · bb4d068

No schema changes. Keep unavailable estimates distinct from zero. Use the backend transfer window and risk. Display provenance and simulation status independently.
