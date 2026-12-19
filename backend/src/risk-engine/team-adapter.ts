
import type {
  Journey, JourneyLeg, RiskAssessment
} from '@winterhacks/shared/contracts';
import { assessJourneyConnections }
  from '../intelligence/functions/risk-engine/assessment.js';
import { planRecoveryOptions }
  from '../intelligence/functions/recovery/planner.js';
import type { RiskEnginePort } from './port.js';

export class TeamRiskEngine implements RiskEnginePort {
  readonly engineKind = 'external' as const;

  constructor(
    private now: () => Date,
    private staleThresholdMinutes: number
  ) {}

  private evaluate(journey: Journey, evaluatedAt: string) {
    return assessJourneyConnections({
      journey,
      evaluatedAt,
      staleThresholdMinutes: this.staleThresholdMinutes,
      useExpectedConnectingDeparture: true
    });
  }

  async assessJourney(journey: Journey) {
    return this.evaluate(
      journey, this.now().toISOString()
    ).contractAssessment;
  }

  async rankRecoveryOptions(
    j: Journey,
    a: RiskAssessment,
    legs: JourneyLeg[],
    id?: string
  ) {
    const transfers = j.transfers.filter(
      t => t.transferId === id
    );

    if (a.journeyId !== j.journeyId ||
        transfers.length !== 1) return [];

    const journey = {...j, transfers};

    return planRecoveryOptions({
      journey,
      evaluation: this.evaluate(journey, a.assessedAt),
      candidateLegs: legs.map(l => [l]),
      options: {
        evaluatedAt: a.assessedAt,
        staleThresholdMinutes: this.staleThresholdMinutes,
        triggerStatuses: [
          'WATCH','HIGH_RISK','MISSED','UNKNOWN'
        ]
      }
    }).contractOptions;
  }
}
