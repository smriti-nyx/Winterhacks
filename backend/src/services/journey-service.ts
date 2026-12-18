import { randomUUID } from "node:crypto";
import type { Journey, JourneyLeg, Transfer } from "@winterhacks/shared/contracts";
import type { JourneyRecord } from "../models/backend.js";
import type { JourneyRepository } from "../repositories/interfaces.js";
import { NotFoundError } from "../utils/errors.js";
import type { CreateJourneyInput } from "../validation/schemas.js";

function computeScheduledBufferMinutes(fromLeg: JourneyLeg, toLeg: JourneyLeg): number {
  return Math.round(
    (Date.parse(toLeg.scheduledDeparture) - Date.parse(fromLeg.scheduledArrival)) / 60_000
  );
}

export class JourneyService {
  constructor(
    private readonly journeys: JourneyRepository,
    private readonly defaultIsSimulated: boolean,
    private readonly now: () => Date = () => new Date()
  ) {}

  async createJourney(input: CreateJourneyInput): Promise<JourneyRecord> {
    const timestamp = this.now().toISOString();
    const journeyId = input.journeyId ?? `jrn-${randomUUID().slice(0, 8)}`;

    const legs: JourneyLeg[] = input.legs.map((leg) => ({
      legId: leg.legId!,
      trainNumber: leg.trainNumber!,
      trainName: leg.trainName,
      originStation: leg.originStation!,
      destinationStation: leg.destinationStation!,
      scheduledDeparture: leg.scheduledDeparture!,
      scheduledArrival: leg.scheduledArrival!,
      expectedDeparture: leg.expectedDeparture ?? leg.scheduledDeparture!,
      expectedArrival: leg.expectedArrival ?? leg.scheduledArrival!,
      delayMinutes: leg.delayMinutes ?? null,
      provenance: leg.provenance ?? {
        source: this.defaultIsSimulated ? "fog-mode-initial-schedule" : "user-submitted-schedule",
        status: this.defaultIsSimulated ? "SIMULATED" : "MISSING",
        isSimulated: this.defaultIsSimulated,
        fetchedAt: timestamp,
        sourceTimestamp: null,
        note: "Initial journey schedule; live assessment has not run yet."
      }
    }));

    const legMap = new Map(legs.map((leg) => [leg.legId, leg]));

    const transfers: Transfer[] = input.transfers.map((transfer, idx) => {
      const fromLeg = legMap.get(transfer.fromLegId!)!;
      const toLeg = legMap.get(transfer.toLegId!)!;
      const scheduledBufferMinutes =
        transfer.scheduledBufferMinutes ?? computeScheduledBufferMinutes(fromLeg, toLeg);

      return {
        transferId: transfer.transferId ?? `tr-${idx + 1}`,
        stationCode: transfer.stationCode ?? fromLeg.destinationStation,
        fromLegId: transfer.fromLegId!,
        toLegId: transfer.toLegId!,
        scheduledBufferMinutes,
        effectiveBufferMinutes: transfer.effectiveBufferMinutes ?? null,
        minimumRequiredMinutes: transfer.minimumRequiredMinutes ?? 10,
        riskLevel: transfer.riskLevel ?? "LOW"
      };
    });

    const journey: Journey = {
      journeyId,
      legs,
      transfers,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    const record: JourneyRecord = {
      journeyId,
      userId: input.userId,
      status: input.status,
      journey,
      notificationPreferences: input.notificationPreferences,
      scenario: input.scenario,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    return this.journeys.save(record);
  }

  async getJourneyRecord(journeyId: string): Promise<JourneyRecord> {
    const record = await this.journeys.getById(journeyId);
    if (!record) {
      throw new NotFoundError(`Journey not found: ${journeyId}`, "JOURNEY_NOT_FOUND");
    }
    return record;
  }

  async getJourney(journeyId: string): Promise<Journey> {
    const record = await this.getJourneyRecord(journeyId);
    return record.journey;
  }

  async saveJourney(record: JourneyRecord): Promise<JourneyRecord> {
    return this.journeys.save(record);
  }

  async listActiveJourneys(): Promise<JourneyRecord[]> {
    return this.journeys.listActive();
  }
}
