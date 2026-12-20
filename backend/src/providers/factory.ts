import type { AppConfig } from "../config/env.js";
import type { TrainSnapshotRepository } from "../repositories/interfaces.js";
import type { Logger } from "../utils/logger.js";
import { CachedTrainDataProvider } from "./cached-provider.js";
import type { TrainDataProvider } from "./interfaces.js";
import { LiveTrainDataProvider } from "./live-provider.js";
import { SimulatedTrainDataProvider } from "./simulated-provider.js";

export function createTrainDataProvider(
  config: AppConfig,
  snapshots: TrainSnapshotRepository,
  logger?: Logger, now = () => new Date()
): TrainDataProvider {
  const baseProvider: TrainDataProvider =
    config.trainDataProvider === "live"
      ? new LiveTrainDataProvider({
          baseUrl: config.liveProviderBaseUrl,
          apiKey: config.liveProviderApiKey
        })
      : new SimulatedTrainDataProvider(config.simulatorScenario, now);

  if (!config.useCachedProvider) {
    return baseProvider;
  }

  return new CachedTrainDataProvider(
    baseProvider,
    snapshots,
    config.staleDataThresholdMinutes,
    config.snapshotTtlDays,
    logger, now
  );
}
