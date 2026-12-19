import http from "node:http";
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { loadConfig } from "./config/env.js";
import { createContainer } from "./container.js";
import { createAssessJourneyHandler } from "./handlers/assess-journey.js";
import { createCreateJourneyHandler } from "./handlers/create-journey.js";
import { createGetJourneyHandler } from "./handlers/get-journey.js";
import { createGetRecoveryHandler } from "./handlers/get-recovery.js";
import { createHealthHandler } from "./handlers/health.js";
import { LOCAL_DEV_USER_ID } from "./utils/auth.js";
import { PayloadTooLargeError } from "./utils/errors.js";
import { buildCorsHeaders, errorResponse } from "./utils/http.js";

function toApiGatewayEvent(
  req: http.IncomingMessage,
  body: string,
  pathParameters: Record<string, string> | null
): APIGatewayProxyEvent {
  const url = new URL(req.url ?? "/", "http://localhost");
  const queryStringParameters: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    queryStringParameters[key] = value;
  });

  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") {
      headers[key] = value;
    }
  }

  return {
    body: body.length > 0 ? body : null,
    headers,
    multiValueHeaders: {},
    httpMethod: req.method ?? "GET",
    isBase64Encoded: false,
    path: url.pathname,
    pathParameters,
    queryStringParameters: Object.keys(queryStringParameters).length > 0 ? queryStringParameters : null,
    multiValueQueryStringParameters: null,
    stageVariables: null,
    resource: url.pathname,
    requestContext: {
      accountId: "local",
      apiId: "local",
      authorizer: null,
      protocol: "HTTP/1.1",
      httpMethod: req.method ?? "GET",
      identity: {
        accessKey: null,
        accountId: null,
        apiKey: null,
        apiKeyId: null,
        caller: null,
        clientCert: null,
        cognitoAuthenticationProvider: null,
        cognitoAuthenticationType: null,
        cognitoIdentityId: null,
        cognitoIdentityPoolId: null,
        principalOrgId: null,
        sourceIp: "127.0.0.1",
        user: null,
        userAgent: req.headers["user-agent"] ?? null,
        userArn: null
      },
      path: url.pathname,
      stage: "local",
      requestId: `local-${Date.now()}`,
      requestTimeEpoch: Date.now(),
      resourceId: "local",
      resourcePath: url.pathname
    }
  };
}

function sendResult(res: http.ServerResponse, result: APIGatewayProxyResult): void {
  const headers: Record<string, string> = {};
  if (result.headers) {
    for (const [key, val] of Object.entries(result.headers)) {
      headers[key] = String(val);
    }
  }
  res.writeHead(result.statusCode, headers);
  res.end(result.body);
}

async function readBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;

    req.on("data", (chunk: Buffer) => {
      if (aborted) return;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        aborted = true;
        chunks.length = 0;
        req.resume();
        reject(
          new PayloadTooLargeError(
            `Request body exceeds maximum allowed size (${maxBytes} bytes).`
          )
        );
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!aborted) {
        resolve(Buffer.concat(chunks).toString("utf-8"));
      }
    });
    req.on("error", (err) => {
      if (!aborted) reject(err);
    });
  });
}

async function startServer(): Promise<void> {
  const config = loadConfig({
    ...process.env,
    PERSISTENCE_MODE: process.env.PERSISTENCE_MODE ?? "memory",
    TRAIN_DATA_PROVIDER: process.env.TRAIN_DATA_PROVIDER ?? "simulator",
    NOTIFICATION_MODE: process.env.NOTIFICATION_MODE ?? "local",
    AUTH_MODE: process.env.AUTH_MODE ?? "local"
  });

  const container = createContainer({ config });

  // Generate demo journey timestamps dynamically relative to now so it stays active.
  const baseMs = Date.now();
  const relIso = (offsetMinutes: number) => new Date(baseMs + offsetMinutes * 60_000).toISOString();

  await container.services.journeys.createJourney(
    {
      journeyId: "demo-journey-01",
      status: "active",
      scenario: "delayed_incoming",
      notificationPreferences: {
        snsEnabled: true,
        minRiskLevel: "HIGH"
      },
      legs: [
        {
          legId: "leg-1",
          trainNumber: "12301",
          trainName: "Howrah Rajdhani (Demo)",
          originStation: "CNB",
          destinationStation: "NDLS",
          scheduledDeparture: relIso(-90),
          scheduledArrival: relIso(90)
        },
        {
          legId: "leg-2",
          trainNumber: "12004",
          trainName: "Shatabdi Express (Demo)",
          originStation: "NDLS",
          destinationStation: "CDG",
          scheduledDeparture: relIso(120),
          scheduledArrival: relIso(305)
        }
      ],
      transfers: [
        {
          transferId: "transfer-01",
          stationCode: "NDLS",
          fromLegId: "leg-1",
          toLegId: "leg-2",
          minimumRequiredMinutes: 15
        }
      ]
    },
    LOCAL_DEV_USER_ID
  );

  const healthHandler = createHealthHandler(container);
  const createJourneyHandler = createCreateJourneyHandler(container);
  const getJourneyHandler = createGetJourneyHandler(container);
  const assessJourneyHandler = createAssessJourneyHandler(container);
  const getRecoveryHandler = createGetRecoveryHandler(container);

  const server = http.createServer(async (req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;

    if (method === "OPTIONS") {
      res.writeHead(204, buildCorsHeaders(config.allowedOrigin));
      res.end();
      return;
    }

    let body: string;
    try {
      body = await readBody(req, config.maxRequestBodyBytes);
    } catch (error) {
      sendResult(res, errorResponse(error, config.allowedOrigin, container.logger));
      return;
    }

    if (method === "GET" && pathname === "/health") {
      sendResult(res, await healthHandler(toApiGatewayEvent(req, body, null)));
      return;
    }

    if (method === "POST" && pathname === "/journeys") {
      sendResult(res, await createJourneyHandler(toApiGatewayEvent(req, body, null)));
      return;
    }

    const journeyMatch = pathname.match(/^\/journeys\/([^/]+)$/);
    if (method === "GET" && journeyMatch?.[1]) {
      sendResult(
        res,
        await getJourneyHandler(toApiGatewayEvent(req, body, { journeyId: journeyMatch[1] }))
      );
      return;
    }

    const assessMatch = pathname.match(/^\/journeys\/([^/]+)\/assess$/);
    if (method === "POST" && assessMatch?.[1]) {
      sendResult(
        res,
        await assessJourneyHandler(toApiGatewayEvent(req, body, { journeyId: assessMatch[1] }))
      );
      return;
    }

    const recoveryMatch = pathname.match(/^\/journeys\/([^/]+)\/recovery$/);
    if (method === "GET" && recoveryMatch?.[1]) {
      sendResult(
        res,
        await getRecoveryHandler(toApiGatewayEvent(req, body, { journeyId: recoveryMatch[1] }))
      );
      return;
    }

    res.writeHead(404, buildCorsHeaders(config.allowedOrigin));
    res.end(
      JSON.stringify({
        error: `Route not found: ${method} ${pathname}`,
        code: "ROUTE_NOT_FOUND",
        timestamp: new Date().toISOString()
      })
    );
  });

  server.listen(config.port, config.host, () => {
    container.logger.info("Fog Mode local backend server started", {
      url: `http://${config.host}:${config.port}`,
      persistenceMode: config.persistenceMode,
      trainDataProvider: config.trainDataProvider,
      notificationMode: config.notificationMode,
      authMode: config.authMode,
      seededJourneyId: "demo-journey-01"
    });
  });
}

startServer().catch((err) => {
  console.error("Failed to start local backend server:", err);
  process.exit(1);
});
