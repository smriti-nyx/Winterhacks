import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import type { ApiErrorResponse } from '../../../shared/src/contracts.ts';
import { createTrainProviderAdapter } from '../../providers/live/live-provider.ts';
import { DynamoDbFogModeStore } from '../../storage/dynamodb-store.ts';
import { NotificationService, SnsAlertPublisher } from '../notifications/service.ts';
import { JourneyApiError, JourneyApiService } from './service.ts';
import { JourneyValidationError } from './validation.ts';

function getCorsHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': process.env.ALLOWED_ORIGIN ?? 'http://localhost:5173',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,x-user-id',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
  };
}

function jsonResponse(
  statusCode: number,
  body: unknown,
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: getCorsHeaders(),
    body: JSON.stringify(body),
  };
}

function errorResponse(
  statusCode: number,
  code: string,
  message: string,
): APIGatewayProxyStructuredResultV2 {
  const payload: ApiErrorResponse = {
    error: message,
    code,
    timestamp: new Date().toISOString(),
  };
  return jsonResponse(statusCode, payload);
}

function extractUserId(event: APIGatewayProxyEventV2): string | null {
  const claims = (
    event.requestContext as { authorizer?: { jwt?: { claims?: { sub?: string } } } }
  )?.authorizer?.jwt?.claims;
  if (claims?.sub) {
    return claims.sub;
  }
  const headerKey = Object.keys(event.headers ?? {}).find(
    (k) => k.toLowerCase() === 'x-user-id',
  );
  const headerVal = headerKey ? event.headers[headerKey]?.trim() : undefined;
  return headerVal || null;
}

/**
 * Pure request dispatcher usable both by AWS Lambda (`handler`) and local HTTP servers.
 */
export async function routeJourneyRequest(params: {
  method: string;
  path: string;
  userId: string | null;
  bodyText?: string | null;
  service: JourneyApiService;
}): Promise<APIGatewayProxyStructuredResultV2> {
  const method = params.method.toUpperCase();
  const path = params.path.replace(/\/+$/, '') || '/';

  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: getCorsHeaders(), body: '' };
  }

  if (method === 'GET' && path === '/health') {
    return jsonResponse(200, { status: 'ok', service: 'fog-mode-api' });
  }

  if (!params.userId) {
    return errorResponse(
      401,
      'UNAUTHORIZED',
      'Authenticated user identity (JWT sub or x-user-id header) is required.',
    );
  }

  let parsedBody: unknown = undefined;
  if (params.bodyText) {
    try {
      parsedBody = JSON.parse(params.bodyText);
    } catch {
      return errorResponse(400, 'INVALID_JSON', 'Request body is not valid JSON.');
    }
  }

  try {
    if (method === 'POST' && path === '/journeys') {
      const created = await params.service.createJourney(params.userId, parsedBody);
      return jsonResponse(201, created);
    }

    if (method === 'GET' && path === '/journeys') {
      const journeys = await params.service.listJourneys(params.userId);
      return jsonResponse(200, { journeys });
    }

    const matchAlert = /^\/journeys\/([^/]+)\/alerts\/test$/.exec(path);
    if (method === 'POST' && matchAlert) {
      const alert = await params.service.triggerTestAlert(
        params.userId,
        decodeURIComponent(matchAlert[1]),
      );
      return jsonResponse(201, alert);
    }

    const matchSub = /^\/journeys\/([^/]+)\/(status|risks|alternatives)$/.exec(path);
    if (method === 'GET' && matchSub) {
      const journeyId = decodeURIComponent(matchSub[1]);
      const action = matchSub[2];
      if (action === 'status') {
        return jsonResponse(
          200,
          await params.service.getJourneyStatus(params.userId, journeyId),
        );
      }
      if (action === 'risks') {
        return jsonResponse(
          200,
          await params.service.getJourneyRisks(params.userId, journeyId),
        );
      }
      return jsonResponse(
        200,
        await params.service.getJourneyAlternatives(params.userId, journeyId),
      );
    }

    const matchItem = /^\/journeys\/([^/]+)$/.exec(path);
    if (matchItem) {
      const journeyId = decodeURIComponent(matchItem[1]);
      if (method === 'GET') {
        return jsonResponse(
          200,
          await params.service.getJourney(params.userId, journeyId),
        );
      }
      if (method === 'PATCH') {
        return jsonResponse(
          200,
          await params.service.updateJourney(params.userId, journeyId, parsedBody),
        );
      }
    }

    return errorResponse(404, 'ROUTE_NOT_FOUND', `No route for ${method} ${path}.`);
  } catch (err) {
    if (err instanceof JourneyValidationError) {
      return errorResponse(400, err.code, err.message);
    }
    if (err instanceof JourneyApiError) {
      return errorResponse(err.statusCode, err.code, err.message);
    }
    console.error('UnhandledJourneyApiError', err);
    return errorResponse(500, 'INTERNAL_ERROR', 'Internal server error.');
  }
}

let defaultService: JourneyApiService | null = null;

function getDefaultService(): JourneyApiService {
  if (!defaultService) {
    const store = new DynamoDbFogModeStore();
    const provider = createTrainProviderAdapter();
    const notificationService = new NotificationService(store, new SnsAlertPublisher());
    const staleThreshold = Number(process.env.STALE_DATA_THRESHOLD_MINUTES ?? '10');
    defaultService = new JourneyApiService({
      store,
      provider,
      notificationService,
      staleThresholdMinutes: Number.isFinite(staleThreshold) ? staleThreshold : 10,
    });
  }
  return defaultService;
}

export function stripStagePrefix(rawPath: string, stage?: string): string {
  if (!stage || stage === '$default') {
    return rawPath;
  }
  const prefix = `/${stage}`;
  if (rawPath === prefix) {
    return '/';
  }
  if (rawPath.startsWith(`${prefix}/`)) {
    return rawPath.slice(prefix.length);
  }
  return rawPath;
}

/**
 * AWS Lambda HTTP API v2 handler for `/journeys` routes.
 */
export async function handler(
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext?.http?.method ?? 'GET';
  const rawPath = event.rawPath ?? '/';
  const path = stripStagePrefix(rawPath, event.requestContext?.stage);
  const bodyText =
    event.body && event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;

  return routeJourneyRequest({
    method,
    path,
    userId: extractUserId(event),
    bodyText,
    service: getDefaultService(),
  });
}
