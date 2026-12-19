import { createServer, type Server } from 'node:http';
import { pathToFileURL } from 'node:url';
import { routeJourneyRequest } from './functions/journeys/handler.ts';
import { JourneyApiService } from './functions/journeys/service.ts';
import {
  InMemoryAlertPublisher,
  NotificationService,
} from './functions/notifications/service.ts';
import {
  SimulatorTrainProviderAdapter,
  type TrainProviderAdapter,
} from './providers/live/live-provider.ts';
import { InMemoryFogModeStore } from './storage/memory-store.ts';
import type { FogModeStore } from './storage/types.ts';

export interface LocalServerOptions {
  store?: FogModeStore;
  provider?: TrainProviderAdapter;
  staleThresholdMinutes?: number;
}

/**
 * Creates a lightweight local HTTP server exposing all 8 Fog Mode API endpoints
 * for frontend development and integration testing without requiring AWS credentials.
 */
export function createLocalServer(options?: LocalServerOptions): {
  server: Server;
  store: FogModeStore;
  provider: TrainProviderAdapter;
  service: JourneyApiService;
} {
  const store = options?.store ?? new InMemoryFogModeStore();
  const provider =
    options?.provider ??
    new SimulatorTrainProviderAdapter({ scenarioId: 'major_delay' });
  const notificationService = new NotificationService(
    store,
    new InMemoryAlertPublisher(),
  );
  const service = new JourneyApiService({
    store,
    provider,
    notificationService,
    staleThresholdMinutes: options?.staleThresholdMinutes ?? 10,
  });

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const bodyText = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null;
    const url = new URL(req.url ?? '/', 'http://localhost');

    const userIdHeader = req.headers['x-user-id'];
    const userId =
      typeof userIdHeader === 'string' && userIdHeader.trim()
        ? userIdHeader.trim()
        : null;

    const result = await routeJourneyRequest({
      method: req.method ?? 'GET',
      path: url.pathname,
      userId,
      bodyText,
      service,
    });

    res.statusCode = result.statusCode ?? 200;
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        if (v !== undefined) {
          res.setHeader(k, String(v));
        }
      }
    }
    res.end(result.body ?? '');
  });

  return { server, store, provider, service };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const port = Number(process.env.PORT ?? '3001');
  const { server } = createLocalServer();
  server.listen(port, () => {
    console.log(`Fog Mode local API listening on http://localhost:${port}`);
  });
}
