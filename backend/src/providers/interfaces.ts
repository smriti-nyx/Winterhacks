import type {
  DataProvenance,
  ISOTimestamp,
  JourneyLeg
} from "@winterhacks/shared/contracts";

export interface TrainStatusQuery {
  trainNumber: string;
  serviceDate: string;
  scheduledDeparture: ISOTimestamp;
  scheduledArrival: ISOTimestamp;
  originStation: string;
  destinationStation: string;
  scenario?: string;
  forceRefresh?: boolean;
}

export interface TrainStatusUpdate {
  trainNumber: string;
  serviceDate: string;
  expectedDeparture: ISOTimestamp | null;
  expectedArrival: ISOTimestamp | null;
  delayMinutes: number | null;
  provenance: DataProvenance;
}

export interface AlternativeQuery {
  journeyId: string;
  originStation: string;
  destinationStation: string;
  earliestDeparture: ISOTimestamp;
  scenario?: string;
}

export interface TrainDataProvider {
  readonly providerName: string;
  readonly isSimulated: boolean;
  getTrainStatus(query: TrainStatusQuery): Promise<TrainStatusUpdate>;
  findAlternatives(query: AlternativeQuery): Promise<JourneyLeg[]>;
}

export function buildTrainKey(serviceDate: string, trainNumber: string): string {
  return `${serviceDate}#${trainNumber}`;
}

/**
 * Isolated cache key preventing collisions across provider mode (simulated vs live),
 * stations, schedules, and simulation scenarios.
 */
export function buildCacheKey(
  query: TrainStatusQuery,
  providerName: string,
  isSimulated: boolean
): string {
  const mode = isSimulated ? "sim" : "live";
  const scenario = isSimulated ? (query.scenario ?? "default") : "live";
  return [
    mode,
    providerName,
    query.serviceDate,
    query.trainNumber.trim().toUpperCase(),
    query.originStation.trim().toUpperCase(),
    query.destinationStation.trim().toUpperCase(),
    query.scheduledDeparture,
    query.scheduledArrival,
    scenario
  ].join("#");
}

export function extractServiceDate(isoTimestamp: string): string {
  return new Date(isoTimestamp).toISOString().slice(0, 10);
}
