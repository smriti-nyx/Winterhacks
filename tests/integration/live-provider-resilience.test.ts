import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { JourneyLeg } from '../../shared/src/contracts.ts';
import { HttpLiveTrainProvider } from '../../backend/index.ts';

function makeLiveLeg(overrides: Partial<JourneyLeg> = {}): JourneyLeg {
  return {
    legId: 'leg-live-1',
    trainNumber: '12051',
    originStation: 'NDLS',
    destinationStation: 'AGC',
    scheduledDeparture: '2026-12-18T13:00:00Z',
    scheduledArrival: '2026-12-18T14:48:00Z',
    expectedDeparture: '2026-12-18T13:00:00Z',
    expectedArrival: '2026-12-18T14:48:00Z',
    delayMinutes: 0,
    provenance: {
      source: 'fog-mode-live-http',
      status: 'LIVE',
      isSimulated: false,
      fetchedAt: '2026-12-18T14:40:00Z',
      sourceTimestamp: '2026-12-18T14:39:00Z',
    },
    ...overrides,
  };
}

describe('Integration: HttpLiveTrainProvider resilience', () => {
  it('marks data MISSING when LIVE_TRAIN_API_URL is unconfigured (never fabricates LIVE)', async () => {
    const provider = new HttpLiveTrainProvider({ baseUrl: '' });
    const refreshed = await provider.refreshLeg(makeLiveLeg(), '2026-12-18T14:45:00Z');

    assert.equal(refreshed.provenance.isSimulated, false);
    assert.equal(refreshed.provenance.status, 'MISSING');
    assert.equal(refreshed.expectedArrival, null);
  });

  it('retries transient 5xx failures and retains prior snapshot marked STALE on persistent outage', async () => {
    let attempts = 0;
    const provider = new HttpLiveTrainProvider({
      baseUrl: 'https://railway-feed.example.test',
      maxRetries: 2,
      baseBackoffMs: 1,
      minRequestIntervalMs: 0,
      sleepFn: async () => {},
      fetchFn: async () => {
        attempts += 1;
        return new Response('Service Unavailable', { status: 503 });
      },
    });

    const refreshed = await provider.refreshLeg(makeLiveLeg(), '2026-12-18T14:50:00Z');

    assert.equal(attempts, 3);
    assert.equal(refreshed.provenance.status, 'STALE');
    assert.equal(refreshed.provenance.isSimulated, false);
    assert.equal(refreshed.expectedArrival, '2026-12-18T14:48:00Z');
  });

  it('returns LIVE provenance when upstream responds cleanly', async () => {
    const provider = new HttpLiveTrainProvider({
      baseUrl: 'https://railway-feed.example.test',
      minRequestIntervalMs: 0,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            delayMinutes: 12,
            sourceTimestamp: '2026-12-18T14:49:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    const refreshed = await provider.refreshLeg(makeLiveLeg(), '2026-12-18T14:50:00Z');

    assert.equal(refreshed.provenance.status, 'LIVE');
    assert.equal(refreshed.provenance.isSimulated, false);
    assert.equal(refreshed.delayMinutes, 12);
    assert.equal(refreshed.expectedArrival, '2026-12-18T15:00:00Z');
  });
});
