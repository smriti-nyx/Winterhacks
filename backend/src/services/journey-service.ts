import { randomUUID } from "node:crypto";
import type { Journey, JourneyLeg, Transfer } from "@winterhacks/shared/contracts";
import type { JourneyRecord } from "../models/backend.js";
import type { JourneyRepository } from "../repositories/interfaces.js";
import { ForbiddenError, NotFoundError } from "../utils/errors.js";
import type { CreateJourneyInput } from "../validation/schemas.js";

export function computeScheduledBufferMinutes(fromLeg: JourneyLeg, toLeg: JourneyLeg): number {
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

  async createJourney(
    input: CreateJourneyInput,
    authenticatedUserId: string
  ): Promise<JourneyRecord> {
    const timestamp = this.now().toISOString();
    const journeyId = input.journeyId ?? `jrn-${randomUUID().slice(0, 8)}`;

    const legs: JourneyLeg[] = input.legs.map((leg) => ({
      legId: leg.legId,
      trainNumber: leg.trainNumber,
      trainName: leg.trainName,
      originStation: leg.originStation.trim().toUpperCase(),
      destinationStation: leg.destinationStation.trim().toUpperCase(),
      scheduledDeparture: leg.scheduledDeparture,
      scheduledArrival: leg.scheduledArrival,
      // Never trust client-supplied live provenance or telemetry; start unverified until assessed.
      expectedDeparture: null,
      expectedArrival: null,
      delayMinutes: null,
      provenance: {
        source: this.defaultIsSimulated ? "fog-mode-initial-schedule" : "user-submitted-schedule",
        status: this.defaultIsSimulated ? "SIMULATED" : "MISSING",
        isSimulated: this.defaultIsSimulated,
        fetchedAt: timestamp,
        sourceTimestamp: null,
        note: "Initial unverified schedule; assessment has not run yet."
      }
    }));

    const legMap = new Map(legs.map((leg) => [leg.legId, leg]));

    let transfers: Transfer[];
    if (input.transfers.length === 0 && legs.length > 1) {
      // Safely derive consecutive transfers when omitted (topology validated in schema).
      transfers = [];
      for (let i = 0; i < legs.length - 1; i += 1) {
        const fromLeg = legs[i]!;
        const toLeg = legs[i + 1]!;
        transfers.push({
          transferId: `tr-${i + 1}`,
          stationCode: fromLeg.destinationStation,
          fromLegId: fromLeg.legId,
          toLegId: toLeg.legId,
          scheduledBufferMinutes: computeScheduledBufferMinutes(fromLeg, toLeg),
          effectiveBufferMinutes: null,
          minimumRequiredMinutes: 10,
          riskLevel: "LOW"
        });
      }
    } else {
      transfers = input.transfers.map((transfer, idx) => {
        const fromLeg = legMap.get(transfer.fromLegId)!;
        const toLeg = legMap.get(transfer.toLegId)!;
        return {
          transferId: transfer.transferId ?? `tr-${idx + 1}`,
          stationCode: (transfer.stationCode ?? fromLeg.destinationStation).trim().toUpperCase(),
          fromLegId: transfer.fromLegId,
          toLegId: transfer.toLegId,
          // Always compute scheduledBufferMinutes server-side; clear client-supplied telemetry/risk.
          scheduledBufferMinutes: computeScheduledBufferMinutes(fromLeg, toLeg),
          effectiveBufferMinutes: null,
          minimumRequiredMinutes: transfer.minimumRequiredMinutes ?? 10,
          riskLevel: "LOW"
        };
      });
    }

    const journey: Journey = {
      journeyId,
      legs,
      transfers,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    const record: JourneyRecord = {
      journeyId,
      // Never trust client-provided userId as authenticated identity.
      userId: authenticatedUserId,
      status: input.status,
      journey,
      notificationPreferences: input.notificationPreferences,
      scenario: input.scenario,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    return this.journeys.create(record);
  }

  async getJourneyRecord(
    journeyId: string,
    requesterUserId?: string
  ): Promise<JourneyRecord> {
    const record = await this.journeys.getById(journeyId);
    if (!record) {
      throw new NotFoundError(`Journey not found: ${journeyId}`, "JOURNEY_NOT_FOUND");
    }
    if (requesterUserId !== undefined && record.userId !== requesterUserId) {
      throw new ForbiddenError(
        "You do not have permission to access this journey.",
        "FORBIDDEN"
      );
    }
    return record;
  }

  async getJourney(journeyId: string, requesterUserId?: string): Promise<Journey> {
    const record = await this.getJourneyRecord(journeyId, requesterUserId);
    return record.journey;
  }

  async saveJourney(record: JourneyRecord): Promise<JourneyRecord> {
    return this.journeys.save(record);
  }

  async listActiveJourneys(limit?: number): Promise<JourneyRecord[]> {
    return this.journeys.listActive(limit);
  }
}
