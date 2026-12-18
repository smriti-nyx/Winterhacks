import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { Journey, JourneyLeg, Transfer } from '../../shared/src/contracts.ts';
import {
  assessJourneyConnections,
  assessTransferConnection,
  classifyConnectionBuffer,
  evaluateProvenanceFreshness,
  resolveEffectiveTransferMinutes,
  toContractRiskLevel,
} from '../../backend/index.ts';

function makeContractLeg(overrides: Partial<JourneyLeg> = {}): JourneyLeg {
  return {
    legId: 'leg-1',
    trainNumber: '12051',
    trainName: 'Winter Fog Express',
    originStation: 'NDLS',
    destinationStation: 'AGC',
    scheduledDeparture: '2026-12-18T13:00:00Z',
    scheduledArrival: '2026-12-18T14:48:00Z',
    expectedDeparture: '2026-12-18T13:00:00Z',
    expectedArrival: '2026-12-18T14:48:00Z',
    delayMinutes: 0,
    provenance: {
      source: 'national-rail-feed',
      status: 'LIVE',
      isSimulated: false,
      fetchedAt: '2026-12-18T14:45:00Z',
      sourceTimestamp: '2026-12-18T14:44:00Z',
    },
    ...overrides,
  };
}

function makeContractTransfer(overrides: Partial<Transfer> = {}): Transfer {
  return {
    transferId: 'tr-1',
    stationCode: 'AGC',
    fromLegId: 'leg-1',
    toLegId: 'leg-2',
    scheduledBufferMinutes: 20,
    effectiveBufferMinutes: null,
    minimumRequiredMinutes: 15,
    riskLevel: 'LOW',
    ...overrides,
  };
}

describe('Phase 2 provenance freshness evaluation', () => {
  it('verifies FRESH, AGING, STALE, MISSING, and rejects SIMULATED claiming LIVE', () => {
    const fresh = evaluateProvenanceFreshness({
      source: 'national-rail-feed',
      status: 'LIVE',
      isSimulated: false,
      fetchedAt: '2026-12-18T14:45:00Z',
      sourceTimestamp: '2026-12-18T14:42:00Z',
    });
    assert.equal(fresh.effectiveStatus, 'LIVE');
    assert.equal(fresh.freshnessBand, 'FRESH');
    assert.equal(fresh.isTrusted, true);

    const aging = evaluateProvenanceFreshness({
      source: 'national-rail-feed',
      status: 'LIVE',
      isSimulated: false,
      fetchedAt: '2026-12-18T14:50:00Z',
      sourceTimestamp: '2026-12-18T14:42:00Z', // 8 min old
    });
    assert.equal(aging.freshnessBand, 'AGING');
    assert.equal(aging.isTrusted, true);

    const staleByAge = evaluateProvenanceFreshness({
      source: 'national-rail-feed',
      status: 'LIVE',
      isSimulated: false,
      fetchedAt: '2026-12-18T14:55:00Z',
      sourceTimestamp: '2026-12-18T14:42:00Z', // 13 min old > 10m threshold
    });
    assert.equal(staleByAge.effectiveStatus, 'STALE');
    assert.equal(staleByAge.isStale, true);
    assert.equal(staleByAge.isTrusted, false);

    const missing = evaluateProvenanceFreshness({
      source: 'national-rail-feed',
      status: 'MISSING',
      isSimulated: false,
      fetchedAt: '2026-12-18T14:55:00Z',
    });
    assert.equal(missing.isMissing, true);
    assert.equal(missing.isTrusted, false);

    const fakeLiveSim = evaluateProvenanceFreshness({
      source: 'fog-mode-simulator',
      status: 'LIVE',
      isSimulated: true,
      fetchedAt: '2026-12-18T14:55:00Z',
    });
    assert.equal(fakeLiveSim.isSimulated, true);
    assert.equal(fakeLiveSim.isTrusted, false);
  });
});

describe('Phase 2 classification & transfer-time handling', () => {
  it('classifies SAFE, WATCH, HIGH_RISK, MISSED, and UNKNOWN with contract RiskLevel mapping', () => {
    assert.equal(classifyConnectionBuffer(20), 'SAFE');
    assert.equal(classifyConnectionBuffer(19), 'WATCH');
    assert.equal(classifyConnectionBuffer(5), 'WATCH');
    assert.equal(classifyConnectionBuffer(4), 'HIGH_RISK');
    assert.equal(classifyConnectionBuffer(0), 'HIGH_RISK');
    assert.equal(classifyConnectionBuffer(-1), 'MISSED');
    assert.equal(classifyConnectionBuffer(null), 'UNKNOWN');

    assert.equal(toContractRiskLevel('SAFE'), 'LOW');
    assert.equal(toContractRiskLevel('WATCH'), 'MEDIUM');
    assert.equal(toContractRiskLevel('HIGH_RISK'), 'HIGH');
    assert.equal(toContractRiskLevel('MISSED'), 'CRITICAL');
    assert.equal(toContractRiskLevel('UNKNOWN'), 'HIGH');
  });

  it('resolves station transfer minutes with platform, accessibility, and safety allowances', () => {
    const transfer = makeContractTransfer({ minimumRequiredMinutes: 10 });

    const baseline = resolveEffectiveTransferMinutes(transfer);
    assert.equal(baseline.isValid, true);
    assert.equal(baseline.effectiveTransferMinutes, 10);

    const adjusted = resolveEffectiveTransferMinutes(transfer, {
      platformChange: 'DIFFERENT',
      walkingMinutesOverride: 8,
      accessibilityExtraMinutes: 4,
      safetyAllowanceMinutes: 2,
    });
    // 8 + 5 + 4 + 2 = 19
    assert.equal(adjusted.isValid, true);
    assert.equal(adjusted.effectiveTransferMinutes, 19);

    const unknownPlatform = resolveEffectiveTransferMinutes(transfer, {
      platformChange: 'UNKNOWN',
    });
    // 10 + 4 = 14
    assert.equal(unknownPlatform.effectiveTransferMinutes, 14);
    assert.equal(unknownPlatform.unknownFactors.length, 1);
  });
});

describe('Phase 2 explainable risk assessment', () => {
  const connectingLeg = makeContractLeg({
    legId: 'leg-2',
    trainNumber: '22415',
    originStation: 'AGC',
    destinationStation: 'JHS',
    scheduledDeparture: '2026-12-18T15:23:00Z',
    scheduledArrival: '2026-12-18T17:40:00Z',
    expectedDeparture: '2026-12-18T15:23:00Z',
    expectedArrival: '2026-12-18T17:40:00Z',
  });
  const transfer = makeContractTransfer();

  it('produces SAFE, WATCH, HIGH_RISK, and MISSED explainable assessments', () => {
    // On time: 15:23 - 14:48 - 15 = 20 min => SAFE
    const safeEval = assessTransferConnection({
      journeyId: 'j-1',
      incomingLeg: makeContractLeg(),
      connectingLeg,
      transfer,
    });
    assert.equal(safeEval.connectionStatus, 'SAFE');
    assert.equal(safeEval.contractRiskLevel, 'LOW');
    assert.equal(safeEval.remainingBufferMinutes, 20);
    assert.ok(safeEval.explanation.summary.includes('SAFE'));

    // +10 min delay: 14:58 arrival => 25 - 15 = 10 min => WATCH
    const watchEval = assessTransferConnection({
      journeyId: 'j-1',
      incomingLeg: makeContractLeg({
        expectedArrival: '2026-12-18T14:58:00Z',
        delayMinutes: 10,
      }),
      connectingLeg,
      transfer,
    });
    assert.equal(watchEval.connectionStatus, 'WATCH');
    assert.equal(watchEval.contractRiskLevel, 'MEDIUM');
    assert.equal(watchEval.remainingBufferMinutes, 10);

    // +18 min delay: 15:06 arrival => 17 - 15 = 2 min => HIGH_RISK
    const highEval = assessTransferConnection({
      journeyId: 'j-1',
      incomingLeg: makeContractLeg({
        expectedArrival: '2026-12-18T15:06:00Z',
        delayMinutes: 18,
      }),
      connectingLeg,
      transfer,
    });
    assert.equal(highEval.connectionStatus, 'HIGH_RISK');
    assert.equal(highEval.contractRiskLevel, 'HIGH');
    assert.equal(highEval.remainingBufferMinutes, 2);

    // +27 min delay: 15:15 arrival => 8 - 15 = -7 min => MISSED
    const missedEval = assessTransferConnection({
      journeyId: 'j-1',
      incomingLeg: makeContractLeg({
        expectedArrival: '2026-12-18T15:15:00Z',
        delayMinutes: 27,
      }),
      connectingLeg,
      transfer,
    });
    assert.equal(missedEval.connectionStatus, 'MISSED');
    assert.equal(missedEval.contractRiskLevel, 'CRITICAL');
    assert.equal(missedEval.remainingBufferMinutes, -7);
  });

  it('forces UNKNOWN on STALE, MISSING, and contradictory leg data (never SAFE)', () => {
    const staleEval = assessTransferConnection({
      journeyId: 'j-stale',
      incomingLeg: makeContractLeg({
        provenance: {
          source: 'national-rail-feed',
          status: 'LIVE',
          isSimulated: false,
          fetchedAt: '2026-12-18T14:45:00Z',
          sourceTimestamp: '2026-12-18T14:20:00Z', // 25 min old
        },
      }),
      connectingLeg,
      transfer,
    });
    assert.equal(staleEval.connectionStatus, 'UNKNOWN');
    assert.equal(staleEval.remainingBufferMinutes, null);
    assert.equal(staleEval.rawDiagnosticBufferMinutes, 20);
    assert.equal(staleEval.freshness.isStale, true);

    const contradictoryEval = assessTransferConnection({
      journeyId: 'j-contra',
      incomingLeg: makeContractLeg({
        expectedArrival: '2026-12-18T15:18:00Z', // +30m
        delayMinutes: 2, // contradicts +30m
      }),
      connectingLeg,
      transfer,
    });
    assert.equal(contradictoryEval.connectionStatus, 'UNKNOWN');
    assert.equal(contradictoryEval.remainingBufferMinutes, null);
  });

  it('evaluates full Journey and populates shared RiskAssessment and Transfer contracts', () => {
    const leg3 = makeContractLeg({
      legId: 'leg-3',
      trainNumber: '12951',
      originStation: 'JHS',
      destinationStation: 'BPL',
      scheduledDeparture: '2026-12-18T18:10:00Z',
      scheduledArrival: '2026-12-18T21:00:00Z',
      expectedDeparture: '2026-12-18T18:10:00Z',
      expectedArrival: '2026-12-18T21:00:00Z',
    });
    const transfer2 = makeContractTransfer({
      transferId: 'tr-2',
      stationCode: 'JHS',
      fromLegId: 'leg-2',
      toLegId: 'leg-3',
      scheduledBufferMinutes: 20,
      minimumRequiredMinutes: 10,
    });

    const delayedLeg2 = makeContractLeg({
      ...connectingLeg,
      expectedArrival: '2026-12-18T17:58:00Z', // 12 min before 18:10; minus 10 = 2 min (HIGH_RISK)
      delayMinutes: 18,
      provenance: {
        source: 'fog-mode-simulator',
        status: 'SIMULATED',
        isSimulated: true,
        fetchedAt: '2026-12-18T14:45:00Z',
        sourceTimestamp: '2026-12-18T14:44:00Z',
      },
    });

    const journey: Journey = {
      journeyId: 'journey-multi-1',
      legs: [makeContractLeg(), delayedLeg2, leg3],
      transfers: [transfer, transfer2],
      createdAt: '2026-12-18T12:00:00Z',
      updatedAt: '2026-12-18T14:45:00Z',
    };

    const result = assessJourneyConnections({ journey });

    assert.equal(result.overallStatus, 'HIGH_RISK');
    assert.equal(result.overallRiskLevel, 'HIGH');
    assert.equal(result.isSimulated, true);
    assert.equal(result.updatedTransfers[0].effectiveBufferMinutes, 20);
    assert.equal(result.updatedTransfers[0].riskLevel, 'LOW');
    assert.equal(result.updatedTransfers[1].effectiveBufferMinutes, 2);
    assert.equal(result.updatedTransfers[1].riskLevel, 'HIGH');
    assert.equal(result.contractAssessment.overallRisk, 'HIGH');
    assert.equal(result.contractAssessment.transferRisks.length, 2);
    assert.equal(result.contractAssessment.provenance.isSimulated, true);
  });
});
