import type { JourneyLeg } from "@winterhacks/shared/contracts";
import { ConfigurationError } from "../utils/errors.js";
import type {
  AlternativeQuery,
  TrainDataProvider,
  TrainStatusQuery,
  TrainStatusUpdate
} from "./interfaces.js";

export interface LiveProviderConfig {
  baseUrl?: string;
  apiKey?: string;
}

/**
 * Placeholder live railway data adapter.
 * Intentionally refuses to fabricate live data until a real, reliable, permitted
 * external provider is configured and integrated.
 */
export class LiveTrainDataProvider implements TrainDataProvider {
  public readonly providerName = "live-railway-provider";
  public readonly isSimulated = false;

  constructor(private readonly config: LiveProviderConfig) {}

  private assertConfigured(): void {
    if (!this.config.baseUrl || !this.config.apiKey) {
      throw new ConfigurationError(
        "LIVE train data provider is selected, but LIVE_PROVIDER_BASE_URL and LIVE_PROVIDER_API_KEY are not configured. Set TRAIN_DATA_PROVIDER=simulator for demo mode.",
        "LIVE_PROVIDER_NOT_CONFIGURED"
      );
    }
  }

  async getTrainStatus(_query: TrainStatusQuery): Promise<TrainStatusUpdate> {
    this.assertConfigured();
    throw new ConfigurationError(
      "LIVE train data provider integration has not been implemented yet. Use TRAIN_DATA_PROVIDER=simulator until a reliable provider contract is verified.",
      "LIVE_PROVIDER_NOT_IMPLEMENTED"
    );
  }

  async findAlternatives(_query: AlternativeQuery): Promise<JourneyLeg[]> {
    this.assertConfigured();
    throw new ConfigurationError(
      "LIVE alternative-service lookup has not been implemented yet. Use TRAIN_DATA_PROVIDER=simulator until a reliable provider contract is verified.",
      "LIVE_PROVIDER_NOT_IMPLEMENTED"
    );
  }
}
