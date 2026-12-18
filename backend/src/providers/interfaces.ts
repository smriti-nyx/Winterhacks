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

export function extractServiceDate(isoTimestamp: string): string {
  return new Date(isoTimestamp).toISOString().slice(0, 10);
}
