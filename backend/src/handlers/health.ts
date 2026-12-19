import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { getDefaultContainer, type AppContainer } from "../container.js";
import type { HealthResponse } from "../models/backend.js";
import { errorResponse, jsonResponse } from "../utils/http.js";

export function createHealthHandler(container: AppContainer) {
  return async (_event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    try {
      const payload: HealthResponse = {
        status: "ok",
        service: "fog-mode-backend",
        timestamp: new Date().toISOString(),
        persistenceMode: container.config.persistenceMode,
        trainDataProvider: container.config.trainDataProvider,
        notificationMode: container.config.notificationMode,
        authMode: container.config.authMode,
        riskEngine: container.riskEngine.engineKind,
        connectivityVerified: false,
        checks: {
          dynamodb: container.config.persistenceMode === "dynamodb" ? "not_checked" : "not_applicable",
          sns: container.config.notificationMode === "sns" ? "not_checked" : "not_applicable"
        }
      };
      return jsonResponse(200, payload, container.config.allowedOrigin);
    } catch (error) {
      return errorResponse(error, container.config.allowedOrigin, container.logger);
    }
  };
}

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return createHealthHandler(getDefaultContainer())(event);
}
