# Fog Mode — DynamoDB Database Schema

> **Implementation Status:** Blueprint specification aligned with `docs/ARCHITECTURE.md`. Tables will be provisioned via AWS SAM (`infrastructure/template.yaml`) in Phase 4 / Phase 9.

## 1. `Journeys`
- **Partition Key:** `journeyId` (String)
- **GSI:** `userId-createdAt-index` (PK: `userId` String, SK: `createdAt` String)
- **Attributes:** `userId`, `status` (`draft` | `active` | `completed` | `cancelled`), `legs`, `transfers`, `notificationPreferences`, `createdAt`, `updatedAt`

## 2. `TrainSnapshots`
- **Partition Key:** `trainKey` (String: `${serviceDate}#${trainNumber}`)
- **Sort Key:** `observedAt` (String: ISO-8601 timestamp)
- **TTL:** `expiresAt` (Number: epoch seconds)
- **Attributes:** `trainNumber`, `serviceDate`, `source`, `sourceUpdatedAt`, `currentStatus`, `estimatedArrival`, `delayMinutes`, `confidence`, `isSimulated`

## 3. `RiskAssessments`
- **Partition Key:** `journeyId` (String)
- **Sort Key:** `createdAt#transferId` (String)
- **Attributes:** `assessmentId`, `transferId`, `predictedArrivalAt`, `nextDepartureAt`, `estimatedTransferMinutes`, `bufferMinutes`, `riskLevel`, `confidence`, `dataFreshness`, `explanation`, `isSimulated`, `createdAt`

## 4. `Alerts`
- **Partition Key:** `journeyId` (String)
- **Sort Key:** `createdAt#alertId` (String)
- **Attributes:** `alertId`, `riskAssessmentId`, `type`, `message`, `deliveryStatus`, `deduplicationKey`, `createdAt`
