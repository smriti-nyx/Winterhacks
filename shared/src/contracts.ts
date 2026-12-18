// shared/src/contracts.ts

/** ISO 8601 UTC timestamp string, e.g. "2026-12-18T14:30:00Z" */
export type ISOTimestamp = string;

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type DataStatus = "LIVE" | "SIMULATED" | "STALE" | "MISSING";

export interface DataProvenance {
  source: string;
  status: DataStatus;
  isSimulated: boolean;
  fetchedAt: ISOTimestamp;
  sourceTimestamp?: ISOTimestamp | null;
  note?: string;
}

export interface JourneyLeg {
  legId: string;
  trainNumber: string;
  trainName?: string;
  originStation: string;
  destinationStation: string;
  scheduledDeparture: ISOTimestamp;
  scheduledArrival: ISOTimestamp;
  expectedDeparture: ISOTimestamp | null;
  expectedArrival: ISOTimestamp | null;
  delayMinutes: number | null;
  provenance: DataProvenance;
}

export interface Transfer {
  transferId: string;
  stationCode: string;
  fromLegId: string;
  toLegId: string;
  scheduledBufferMinutes: number;
  effectiveBufferMinutes: number | null;
  minimumRequiredMinutes: number;
  riskLevel: RiskLevel;
}

export interface Journey {
  journeyId: string;
  legs: JourneyLeg[];
  transfers: Transfer[];
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface RiskAssessment {
  journeyId: string;
  overallRisk: RiskLevel;
  confidence: number;
  transferRisks: Array<{
    transferId: string;
    riskLevel: RiskLevel;
    missProbability: number;
    reason: string;
  }>;
  provenance: DataProvenance;
  assessedAt: ISOTimestamp;
}

export interface RecoveryOption {
  optionId: string;
  journeyId: string;
  summary: string;
  estimatedArrival: ISOTimestamp;
  extraWaitMinutes: number;
  riskLevel: RiskLevel;
  legs: JourneyLeg[];
}

export interface Alert {
  alertId: string;
  journeyId: string;
  severity: RiskLevel;
  title: string;
  message: string;
  createdAt: ISOTimestamp;
  acknowledged: boolean;
}

export interface AssessJourneyRequest {
  journey: Journey;
}

export interface AssessJourneyResponse {
  assessment: RiskAssessment;
  recoveryOptions: RecoveryOption[];
  alerts: Alert[];
}

export interface ApiErrorResponse {
  error: string;
  code: string;
  timestamp: ISOTimestamp;
}
