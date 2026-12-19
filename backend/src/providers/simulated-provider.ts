import type { JourneyLeg } from "@winterhacks/shared/contracts";
import {
  VALID_SIMULATOR_SCENARIOS,
  type SimulatorScenarioName
} from "../config/env.js";
import { ValidationError } from "../utils/errors.js";
import type {
  AlternativeQuery,
  TrainDataProvider,
  TrainStatusQuery,
  TrainStatusUpdate
} from "./interfaces.js";

export type SimulatorScenario = SimulatorScenarioName;

interface ScenarioBehavior {
  delayMinutes: number | null;
  status: "SIMULATED" | "STALE" | "MISSING";
  sourceAgeMinutes: number;
  note: string;
}

const SCENARIO_MAP: Record<SimulatorScenario, ScenarioBehavior> = {
  on_time: {
    delayMinutes: 0,
    status: "SIMULATED",
    sourceAgeMinutes: 1,
    note: "Simulated on-time train movement for demo verification."
  },
  delayed_incoming: {
    delayMinutes: 22,
    status: "SIMULATED",
    sourceAgeMinutes: 2,
    note: "Simulated fog-related 22-minute delay on incoming service."
  },
  sudden_delay: {
    delayMinutes: 35,
    status: "SIMULATED",
    sourceAgeMinutes: 1,
    note: "Simulated sudden 35-minute signal/fog delay."
  },
  missed_connection: {
    delayMinutes: 55,
    status: "SIMULATED",
    sourceAgeMinutes: 2,
    note: "Simulated severe 55-minute delay causing missed connection."
  },
  stale_data: {
    delayMinutes: 5,
    status: "STALE",
    sourceAgeMinutes: 45,
    note: "Simulated stale telemetry (45 minutes old); do not treat as current."
  },
  missing_data: {
    delayMinutes: null,
    status: "MISSING",
    sourceAgeMinutes: 0,
    note: "Simulated telemetry outage; live arrival estimate unavailable."
  }
};

function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

function resolveScenario(input: string): SimulatorScenario {
  if ((VALID_SIMULATOR_SCENARIOS as readonly string[]).includes(input)) {
    return input as SimulatorScenario;
  }
  throw new ValidationError(
    `Unsupported simulator scenario: "${input}". Valid scenarios: ${VALID_SIMULATOR_SCENARIOS.join(", ")}.`
  );
}

/**
 * Deterministic train-data simulator for hackathon demos and tests.
 * ALWAYS sets `isSimulated: true` and never reports status as "LIVE".
 */
export class SimulatedTrainDataProvider implements TrainDataProvider {
  public readonly providerName = "fog-mode-simulator";
  public readonly isSimulated = true;
  public readonly defaultScenario: SimulatorScenario;

  constructor(
    defaultScenario: string = "delayed_incoming",
    private readonly now: () => Date = () => new Date()
  ) {
    this.defaultScenario = resolveScenario(defaultScenario);
  }

  async getTrainStatus(query: TrainStatusQuery): Promise<TrainStatusUpdate> {
    const scenario = resolveScenario(query.scenario ?? this.defaultScenario);
    const behavior = SCENARIO_MAP[scenario];
    const fetchedAt = this.now().toISOString();

    if (behavior.status === "MISSING" || behavior.delayMinutes === null) {
      return {
        trainNumber: query.trainNumber,
        serviceDate: query.serviceDate,
        expectedDeparture: null,
        expectedArrival: null,
        delayMinutes: null,
        provenance: {
          source: this.providerName,
          status: "MISSING",
          isSimulated: true,
          fetchedAt,
          sourceTimestamp: null,
          note: behavior.note
        }
      };
    }

    const sourceTimestamp = addMinutes(fetchedAt, -behavior.sourceAgeMinutes);
    return {
      trainNumber: query.trainNumber,
      serviceDate: query.serviceDate,
      expectedDeparture: addMinutes(query.scheduledDeparture, behavior.delayMinutes),
      expectedArrival: addMinutes(query.scheduledArrival, behavior.delayMinutes),
      delayMinutes: behavior.delayMinutes,
      provenance: {
        source: this.providerName,
        status: behavior.status,
        isSimulated: true,
        fetchedAt,
        sourceTimestamp,
        note: behavior.note
      }
    };
  }

  async findAlternatives(query: AlternativeQuery): Promise<JourneyLeg[]> {
    const fetchedAt = this.now().toISOString();
    const baseDep = Date.parse(query.earliestDeparture);

    const options: Array<{
      suffix: string;
      trainName: string;
      waitMinutes: number;
      durationMinutes: number;
      delayMinutes: number;
    }> = [
      { suffix: "A", trainName: "Fog Mode Relief Express (Simulated)", waitMinutes: 25, durationMinutes: 165, delayMinutes: 0 },
      { suffix: "B", trainName: "Northern Corridor Special (Simulated)", waitMinutes: 55, durationMinutes: 150, delayMinutes: 5 },
      { suffix: "C", trainName: "Night Intercity Backup (Simulated)", waitMinutes: 110, durationMinutes: 145, delayMinutes: 0 }
    ];

    return options.map((opt, idx) => {
      const scheduledDeparture = new Date(baseDep + opt.waitMinutes * 60_000).toISOString();
      const scheduledArrival = new Date(
        baseDep + (opt.waitMinutes + opt.durationMinutes) * 60_000
      ).toISOString();
      const expectedDeparture = addMinutes(scheduledDeparture, opt.delayMinutes);
      const expectedArrival = addMinutes(scheduledArrival, opt.delayMinutes);

      return {
        legId: `alt-${idx + 1}-${opt.suffix}`,
        trainNumber: `SIM-ALT-${100 + idx}`,
        trainName: opt.trainName,
        originStation: query.originStation,
        destinationStation: query.destinationStation,
        scheduledDeparture,
        scheduledArrival,
        expectedDeparture,
        expectedArrival,
        delayMinutes: opt.delayMinutes,
        provenance: {
          source: this.providerName,
          status: "SIMULATED",
          isSimulated: true,
          fetchedAt,
          sourceTimestamp: fetchedAt,
          note: "Simulated recovery alternative; verify schedule and tickets with official operator."
        }
      };
    });
  }
}
