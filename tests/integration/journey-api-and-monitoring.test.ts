import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  InMemoryAlertPublisher,
  InMemoryFogModeStore,
  InMemoryMetricsEmitter,
  JourneyApiService,
  NotificationService,
  SimulatorTrainProviderAdapter,
  routeJourneyRequest,
  runMonitoringCycle,
  stripStagePrefix,
} from '../../backend/index.ts';
import { createLocalServer } from '../../backend/local-server.ts';

function buildSampleCreateBody(journeyId = 'int-journey-01') {
  return {
    journeyId,
    title: 'Delhi to Jhansi via Agra',
    legs: [
      {
        legId: 'leg-01',
        trainNumber: '12051',
        trainName: 'Winter Fog Express',
        originStation: 'NDLS',
        destinationStation: 'AGC',
        scheduledDeparture: '2026-12-18T13:00:00Z',
        scheduledArrival: '2026-12-18T14:48:00Z',
      },
      {
        legId: 'leg-02',
        trainNumber: '22415',
        trainName: 'Northern Connector',
        originStation: 'AGC',
        destinationStation: 'JHS',
        scheduledDeparture: '2026-12-18T15:23:00Z',
        scheduledArrival: '2026-12-18T17:40:00Z',
      },
    ],
    notificationPreferences: {
      enabled: true,
      channels: ['in_app', 'sns'],
      notifyOnRiskLevels: ['MEDIUM', 'HIGH', 'CRITICAL'],
      notifyOnStaleData: true,
    },
  };
}

describe('Integration: Journey API lifecycle & authorization', () => {
  it('handles CRUD, validation, user isolation, status, risks, alternatives, and test alerts', async () => {
    const store = new InMemoryFogModeStore();
    const provider = new SimulatorTrainProviderAdapter({
      scenarioId: 'connection_missed',
    });
    const publisher = new InMemoryAlertPublisher();
    const notificationService = new NotificationService(store, publisher);
    const service = new JourneyApiService({ store, provider, notificationService });

    // 1. Unauthorized without userId
    const unauth = await routeJourneyRequest({
      method: 'GET',
      path: '/journeys',
      userId: null,
      service,
    });
    assert.equal(unauth.statusCode, 401);

    // 2. Invalid payload -> 400
    const badCreate = await routeJourneyRequest({
      method: 'POST',
      path: '/journeys',
      userId: 'user-a',
      bodyText: JSON.stringify({ legs: [] }),
      service,
    });
    assert.equal(badCreate.statusCode, 400);

    // 3. Create journey -> 201
    const created = await routeJourneyRequest({
      method: 'POST',
      path: '/journeys',
      userId: 'user-a',
      bodyText: JSON.stringify(buildSampleCreateBody()),
      service,
    });
    assert.equal(created.statusCode, 201);

    // 4. User isolation -> 403 for user-b
    const forbidden = await routeJourneyRequest({
      method: 'GET',
      path: '/journeys/int-journey-01',
      userId: 'user-b',
      service,
    });
    assert.equal(forbidden.statusCode, 403);

    // 5. Status & Risks & Alternatives
    const statusRes = await routeJourneyRequest({
      method: 'GET',
      path: '/journeys/int-journey-01/status',
      userId: 'user-a',
      service,
    });
    assert.equal(statusRes.statusCode, 200);
    const statusBody = JSON.parse(statusRes.body!);
    assert.equal(statusBody.isSimulated, true);

    const risksRes = await routeJourneyRequest({
      method: 'GET',
      path: '/journeys/int-journey-01/risks',
      userId: 'user-a',
      service,
    });
    assert.equal(risksRes.statusCode, 200);
    const risksBody = JSON.parse(risksRes.body!);
    assert.equal(risksBody.assessment.overallRisk, 'CRITICAL');

    const altRes = await routeJourneyRequest({
      method: 'GET',
      path: '/journeys/int-journey-01/alternatives',
      userId: 'user-a',
      service,
    });
    assert.equal(altRes.statusCode, 200);
    const altBody = JSON.parse(altRes.body!);
    assert.equal(altBody.recoveryNeeded, true);
    assert.equal(altBody.recoveryOptions.length, 3);

    // 6. Test alert endpoint
    const testAlertRes = await routeJourneyRequest({
      method: 'POST',
      path: '/journeys/int-journey-01/alerts/test',
      userId: 'user-a',
      service,
    });
    assert.equal(testAlertRes.statusCode, 201);
    assert.ok(publisher.published.some((a) => a.type === 'test'));

    // 7. Cancel journey via PATCH
    const patchRes = await routeJourneyRequest({
      method: 'PATCH',
      path: '/journeys/int-journey-01',
      userId: 'user-a',
      bodyText: JSON.stringify({ status: 'cancelled' }),
      service,
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(JSON.parse(patchRes.body!).status, 'cancelled');

    // 8. Reject malformed expectedArrival in POST /journeys
    const badExpectedArrival = await routeJourneyRequest({
      method: 'POST',
      path: '/journeys',
      userId: 'user-a',
      bodyText: JSON.stringify({
        legs: [
          {
            ...buildSampleCreateBody().legs[0],
            expectedArrival: 'invalid-timestamp',
          },
        ],
      }),
      service,
    });
    assert.equal(badExpectedArrival.statusCode, 400);

    // 9. API Gateway stage prefix stripping
    assert.equal(stripStagePrefix('/dev/journeys', 'dev'), '/journeys');
    assert.equal(
      stripStagePrefix('/prod/journeys/j-1/risks', 'prod'),
      '/journeys/j-1/risks',
    );
    assert.equal(stripStagePrefix('/journeys', '$default'), '/journeys');
  });
});

describe('Integration: Monitoring cycle & alert deduplication', () => {
  it('detects risk transitions, deduplicates repeat polls, and records metrics', async () => {
    const store = new InMemoryFogModeStore();
    const provider = new SimulatorTrainProviderAdapter({ scenarioId: 'train_on_time' });
    const publisher = new InMemoryAlertPublisher();
    const notificationService = new NotificationService(store, publisher, 30);
    const metrics = new InMemoryMetricsEmitter();
    const service = new JourneyApiService({ store, provider, notificationService });

    await service.createJourney(
      'user-mon',
      buildSampleCreateBody('mon-journey-01'),
      '2026-12-18T14:40:00Z',
    );

    // Poll 1: SAFE -> no alert emitted
    const cycle1 = await runMonitoringCycle({
      store,
      provider,
      notificationService,
      metrics,
      evaluatedAt: '2026-12-18T14:45:00Z',
    });
    assert.equal(cycle1.activeJourneysCount, 1);
    assert.equal(cycle1.assessmentsSaved, 1);
    assert.equal(cycle1.alertsEmitted, 0);

    // Poll 2: escalate to major_delay (HIGH_RISK) -> 1 alert emitted
    provider.getSimulator().setScenario('major_delay');
    const cycle2 = await runMonitoringCycle({
      store,
      provider,
      notificationService,
      metrics,
      evaluatedAt: '2026-12-18T14:47:00Z',
    });
    assert.equal(cycle2.riskTransitions, 1);
    assert.equal(cycle2.alertsEmitted, 1);

    // Poll 3: stays major_delay -> 0 duplicate alerts emitted
    const cycle3 = await runMonitoringCycle({
      store,
      provider,
      notificationService,
      metrics,
      evaluatedAt: '2026-12-18T14:49:00Z',
    });
    assert.equal(cycle3.riskTransitions, 0);
    assert.equal(cycle3.alertsEmitted, 0);

    // Poll 4: escalates to connection_missed (MISSED) -> new alert emitted
    provider.getSimulator().setScenario('connection_missed');
    const cycle4 = await runMonitoringCycle({
      store,
      provider,
      notificationService,
      metrics,
      evaluatedAt: '2026-12-18T14:51:00Z',
    });
    assert.equal(cycle4.riskTransitions, 1);
    assert.equal(cycle4.alertsEmitted, 1);
    assert.equal(publisher.published.length, 2);

    const savedAlerts = await store.listAlerts('mon-journey-01');
    assert.equal(savedAlerts.length, 2);

    // Timezone-mixed deduplication check (+05:30 vs Z)
    const tzDedup = await store.findRecentAlertByDeduplicationKey(
      'mon-journey-01',
      savedAlerts[0].deduplicationKey,
      '2026-12-18T19:51:00+05:30', // == 14:21Z
    );
    assert.notEqual(tzDedup, null);
  });

  it('targets the impacted second transfer on a 3-leg journey when calling getJourneyAlternatives', async () => {
    const store = new InMemoryFogModeStore();
    const simProvider = new SimulatorTrainProviderAdapter({ scenarioId: 'train_on_time' });
    // Custom provider preserving user-supplied legs and returning JHS->BPL alternative
    const customProvider = {
      providerName: 'custom-test-provider',
      isSimulated: true,
      refreshLeg: async (leg: any) => leg,
      findAlternativeLegs: async (fromStation: string, toStation: string) => {
        if (fromStation === 'JHS' && toStation === 'BPL') {
          return [
            [
              {
                legId: 'alt-jhs-bpl',
                trainNumber: '12616',
                trainName: 'Grand Trunk Link',
                originStation: 'JHS',
                destinationStation: 'BPL',
                scheduledDeparture: '2026-12-18T18:10:00Z',
                scheduledArrival: '2026-12-18T20:20:00Z',
                expectedDeparture: '2026-12-18T18:10:00Z',
                expectedArrival: '2026-12-18T20:20:00Z',
                delayMinutes: 0,
                provenance: {
                  source: 'fog-mode-simulator',
                  status: 'SIMULATED' as const,
                  isSimulated: true,
                  fetchedAt: '2026-12-18T14:45:00Z',
                  sourceTimestamp: '2026-12-18T14:44:00Z',
                },
              },
            ],
          ];
        }
        return simProvider.findAlternativeLegs(fromStation, toStation, '2026-12-18T14:45:00Z');
      },
    };

    const notificationService = new NotificationService(
      store,
      new InMemoryAlertPublisher(),
    );
    const service = new JourneyApiService({
      store,
      provider: customProvider,
      notificationService,
    });

    const simProv = {
      source: 'fog-mode-simulator',
      status: 'SIMULATED' as const,
      isSimulated: true,
      fetchedAt: '2026-12-18T14:45:00Z',
      sourceTimestamp: '2026-12-18T14:44:00Z',
    };

    await service.createJourney('user-3leg', {
      journeyId: 'j-3leg-api',
      legs: [
        {
          legId: 'l1',
          trainNumber: '12051',
          originStation: 'NDLS',
          destinationStation: 'AGC',
          scheduledDeparture: '2026-12-18T12:00:00Z',
          scheduledArrival: '2026-12-18T14:00:00Z',
          expectedDeparture: '2026-12-18T12:00:00Z',
          expectedArrival: '2026-12-18T14:00:00Z',
          delayMinutes: 0,
          provenance: simProv,
        },
        {
          legId: 'l2',
          trainNumber: '22415',
          originStation: 'AGC',
          destinationStation: 'JHS',
          scheduledDeparture: '2026-12-18T14:40:00Z', // 40m window -> SAFE
          scheduledArrival: '2026-12-18T17:00:00Z',
          expectedDeparture: '2026-12-18T14:40:00Z',
          expectedArrival: '2026-12-18T17:35:00Z', // +35m delay -> misses l3
          delayMinutes: 35,
          provenance: simProv,
        },
        {
          legId: 'l3',
          trainNumber: '12951',
          originStation: 'JHS',
          destinationStation: 'BPL',
          scheduledDeparture: '2026-12-18T17:40:00Z',
          scheduledArrival: '2026-12-18T20:00:00Z',
          expectedDeparture: '2026-12-18T17:40:00Z',
          expectedArrival: '2026-12-18T20:00:00Z',
          delayMinutes: 0,
          provenance: simProv,
        },
      ],
    });

    const altRes = await service.getJourneyAlternatives('user-3leg', 'j-3leg-api');
    assert.equal(altRes.recoveryNeeded, true);
    assert.equal(altRes.impactedStationCode, 'JHS');
    assert.equal(altRes.recoveryOptions.length, 1);
    assert.equal(altRes.recoveryOptions[0].legs[0].trainNumber, '12616');
  });
});

describe('Integration: Local HTTP server', () => {
  it('serves /health and journey endpoints over HTTP', async () => {
    const { server } = createLocalServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as { status: string };
      assert.equal(healthBody.status, 'ok');

      const createRes = await fetch(`${baseUrl}/journeys`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': 'http-user',
        },
        body: JSON.stringify(buildSampleCreateBody('http-j-01')),
      });
      assert.equal(createRes.status, 201);

      const risksRes = await fetch(`${baseUrl}/journeys/http-j-01/risks`, {
        headers: { 'x-user-id': 'http-user' },
      });
      assert.equal(risksRes.status, 200);
      const risksPayload = (await risksRes.json()) as {
        assessment: { overallRisk: string };
      };
      assert.equal(risksPayload.assessment.overallRisk, 'HIGH');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });
});
