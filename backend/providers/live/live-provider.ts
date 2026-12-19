import type {
  ISOTimestamp,
  JourneyLeg,
} from '../../../shared/src/contracts.ts';
import { addMinutesIso, parseIsoTimestampMs } from '../../shared/time.ts';
import {
  DeterministicTrainSimulator,
  type SimulatedScenarioId,
} from '../simulator/index.ts';

/**
 * Unified adapter contract consumed by API handlers, monitoring jobs, and recovery planner.
 */
export interface TrainProviderAdapter {
  readonly providerName: string;
  readonly isSimulated: boolean;
  /**
   * Refreshes operational status for a single `JourneyLeg`.
   * On failure, implementations must mark data `STALE` or `MISSING` rather than fabricating `LIVE`.
   */
  refreshLeg(leg: JourneyLeg, evaluatedAt?: ISOTimestamp): Promise<JourneyLeg>;
  /**
   * Discovers candidate alternative leg chains departing `fromStation` toward `toStation`
   * strictly at or after `after`.
   */
  findAlternativeLegs(
    fromStation: string,
    toStation: string,
    after: ISOTimestamp,
  ): Promise<JourneyLeg[][]>;
}

export interface SimulatorAdapterOptions {
  scenarioId?: SimulatedScenarioId;
  tick?: number;
  anchorTime?: ISOTimestamp;
}

/**
 * Provider adapter backed by `DeterministicTrainSimulator`.
 * Every returned leg and alternative explicitly carries `isSimulated: true`.
 */
export class SimulatorTrainProviderAdapter implements TrainProviderAdapter {
  public readonly providerName: string;
  public readonly isSimulated = true as const;
  private readonly simulator: DeterministicTrainSimulator;

  constructor(options?: SimulatorAdapterOptions) {
    this.simulator = new DeterministicTrainSimulator(options);
    this.providerName = this.simulator.providerName;
  }

  public getSimulator(): DeterministicTrainSimulator {
    return this.simulator;
  }

  public async refreshLeg(
    leg: JourneyLeg,
    evaluatedAt?: ISOTimestamp,
  ): Promise<JourneyLeg> {
    const simLeg = this.simulator.getLegStatus(leg.trainNumber);
    if (simLeg) {
      return {
        ...leg,
        expectedDeparture: simLeg.expectedDeparture,
        expectedArrival: simLeg.expectedArrival,
        delayMinutes: simLeg.delayMinutes,
        provenance: {
          ...simLeg.provenance,
        },
      };
    }

    // Preserve user-supplied simulated schedule if explicitly marked simulated, otherwise mark MISSING.
    if (leg.provenance.isSimulated && leg.provenance.status === 'SIMULATED') {
      return {
        ...leg,
        provenance: {
          ...leg.provenance,
          fetchedAt: evaluatedAt ?? leg.provenance.fetchedAt,
        },
      };
    }

    return {
      ...leg,
      expectedArrival: null,
      delayMinutes: null,
      provenance: {
        source: this.providerName,
        status: 'MISSING',
        isSimulated: true,
        fetchedAt: evaluatedAt ?? leg.provenance.fetchedAt,
        sourceTimestamp: null,
        note: `SIMULATED: No simulated timetable entry for train ${leg.trainNumber}.`,
      },
    };
  }

  public async findAlternativeLegs(
    fromStation: string,
    toStation: string,
    after: ISOTimestamp,
  ): Promise<JourneyLeg[][]> {
    const normalizedFrom = fromStation.trim().toUpperCase();
    const normalizedTo = toStation.trim().toUpperCase();
    const afterMs = parseIsoTimestampMs(after);

    return this.simulator.getSimulatedAlternativeLegs().filter((chain) => {
      if (chain.length === 0) return false;
      const first = chain[0];
      const last = chain[chain.length - 1];
      if (
        first.originStation.trim().toUpperCase() !== normalizedFrom ||
        last.destinationStation.trim().toUpperCase() !== normalizedTo
      ) {
        return false;
      }
      if (afterMs === null) return true;
      const depMs = parseIsoTimestampMs(first.scheduledDeparture);
      return depMs !== null && depMs >= afterMs;
    });
  }
}

export interface HttpLiveTrainProviderOptions {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  minRequestIntervalMs?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
}

interface LiveTrainStatusApiPayload {
  expectedDeparture?: string | null;
  expectedArrival?: string | null;
  delayMinutes?: number | null;
  sourceTimestamp?: string | null;
  note?: string;
}

/**
 * Live railway API adapter with request timeout, rate-limit spacing, and exponential backoff.
 *
 * Strictly obeys Fog Mode data honesty:
 * - Never fabricates live train data when unconfigured or offline.
 * - On provider failure, retains any prior prediction marked `STALE` (or `MISSING` if none existed).
 */
export class HttpLiveTrainProvider implements TrainProviderAdapter {
  public readonly providerName = 'fog-mode-live-http';
  public readonly isSimulated = false as const;

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly minRequestIntervalMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private lastRequestAtMs = 0;

  constructor(options?: HttpLiveTrainProviderOptions) {
    this.baseUrl = (options?.baseUrl ?? process.env.LIVE_TRAIN_API_URL ?? '').trim();
    this.apiKey = (options?.apiKey ?? process.env.LIVE_TRAIN_API_KEY ?? '').trim();
    this.timeoutMs = options?.timeoutMs ?? 5000;
    this.maxRetries = options?.maxRetries ?? 2;
    this.baseBackoffMs = options?.baseBackoffMs ?? 150;
    this.minRequestIntervalMs = options?.minRequestIntervalMs ?? 50;
    this.fetchFn = options?.fetchFn ?? fetch;
    this.sleepFn =
      options?.sleepFn ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private async enforceRateLimit(): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestAtMs;
    if (this.lastRequestAtMs > 0 && elapsed < this.minRequestIntervalMs) {
      await this.sleepFn(this.minRequestIntervalMs - elapsed);
    }
    this.lastRequestAtMs = Date.now();
  }

  private async fetchWithRetry(url: string): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      await this.enforceRateLimit();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (this.apiKey) {
          headers.Authorization = `Bearer ${this.apiKey}`;
        }
        const response = await this.fetchFn(url, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (response.ok) {
          return response;
        }
        if (response.status >= 500 && attempt < this.maxRetries) {
          await this.sleepFn(this.baseBackoffMs * 2 ** attempt);
          continue;
        }
        throw new Error(`Live provider returned HTTP ${response.status}`);
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        if (attempt < this.maxRetries) {
          await this.sleepFn(this.baseBackoffMs * 2 ** attempt);
        }
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('Live train provider request failed.');
  }

  public async refreshLeg(
    leg: JourneyLeg,
    evaluatedAt: ISOTimestamp = new Date().toISOString(),
  ): Promise<JourneyLeg> {
    if (!this.baseUrl) {
      return {
        ...leg,
        expectedArrival: null,
        delayMinutes: null,
        provenance: {
          source: this.providerName,
          status: 'MISSING',
          isSimulated: false,
          fetchedAt: evaluatedAt,
          sourceTimestamp: null,
          note: 'Live railway API URL is not configured (LIVE_TRAIN_API_URL unset).',
        },
      };
    }

    const serviceDate = leg.scheduledDeparture.slice(0, 10);
    const url = `${this.baseUrl.replace(/\/$/, '')}/trains/${encodeURIComponent(leg.trainNumber)}?date=${encodeURIComponent(serviceDate)}`;

    try {
      const response = await this.fetchWithRetry(url);
      const payload = (await response.json()) as LiveTrainStatusApiPayload;

      const expectedArrival =
        payload.expectedArrival ??
        (typeof payload.delayMinutes === 'number'
          ? addMinutesIso(leg.scheduledArrival, payload.delayMinutes)
          : null);

      return {
        ...leg,
        expectedDeparture: payload.expectedDeparture ?? leg.scheduledDeparture,
        expectedArrival,
        delayMinutes:
          typeof payload.delayMinutes === 'number' ? payload.delayMinutes : null,
        provenance: {
          source: this.providerName,
          status: expectedArrival === null && payload.delayMinutes == null ? 'MISSING' : 'LIVE',
          isSimulated: false,
          fetchedAt: evaluatedAt,
          sourceTimestamp: payload.sourceTimestamp ?? evaluatedAt,
          note: payload.note,
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown provider error';
      const hadPriorEstimate =
        leg.expectedArrival !== null || leg.delayMinutes !== null;

      return {
        ...leg,
        provenance: {
          source: this.providerName,
          status: hadPriorEstimate ? 'STALE' : 'MISSING',
          isSimulated: false,
          fetchedAt: evaluatedAt,
          sourceTimestamp: leg.provenance.sourceTimestamp ?? null,
          note: `Live provider failed (${message}); ${hadPriorEstimate ? 'retaining last snapshot marked STALE.' : 'no prior estimate available.'}`,
        },
      };
    }
  }

  public async findAlternativeLegs(
    fromStation: string,
    toStation: string,
    after: ISOTimestamp,
  ): Promise<JourneyLeg[][]> {
    if (!this.baseUrl) {
      return [];
    }

    const url = `${this.baseUrl.replace(/\/$/, '')}/alternatives?from=${encodeURIComponent(fromStation)}&to=${encodeURIComponent(toStation)}&after=${encodeURIComponent(after)}`;
    try {
      const response = await this.fetchWithRetry(url);
      const payload = (await response.json()) as { alternatives?: JourneyLeg[][] };
      return Array.isArray(payload.alternatives) ? payload.alternatives : [];
    } catch {
      return [];
    }
  }
}

/**
 * Factory creating the configured `TrainProviderAdapter` (`simulator` by default).
 */
export function createTrainProviderAdapter(
  providerMode: string = process.env.TRAIN_DATA_PROVIDER ?? 'simulator',
): TrainProviderAdapter {
  if (providerMode.trim().toLowerCase() === 'live') {
    return new HttpLiveTrainProvider();
  }
  return new SimulatorTrainProviderAdapter();
}
