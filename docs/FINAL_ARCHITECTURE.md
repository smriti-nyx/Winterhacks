# Journey protection flow

The React dashboard submits an itinerary, requests a scenario assessment and fetches the corresponding journey. It renders the returned transfer, linked reasons, confidence, alternatives and alerts. A journey ID ties those views together. Shared TypeScript types live in shared/src/contracts.ts.

The backend obtains estimates through a provider adapter. The engine assesses the transfer and supplies recovery suggestions. Scheduled monitoring and delivery are separate from the interactive browser simulation. Session history alone cannot establish that a notification reached a passenger.

The local demo uses an in-memory API, simulator and local notifications. The AWS path and required evidence are listed in [the service matrix](AWS_SERVICE_MATRIX.md).
