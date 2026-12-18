import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { getDefaultContainer, type AppContainer } from "../container.js";
import { errorResponse, getRequiredPathParam, jsonResponse } from "../utils/http.js";
import { journeyIdSchema, parseWithSchema } from "../validation/schemas.js";

export function createGetRecoveryHandler(container: AppContainer) {
  return async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    try {
      const rawId = getRequiredPathParam(event, "journeyId");
      const journeyId = parseWithSchema(journeyIdSchema, rawId, "journeyId");
      const response = await container.services.recovery.getRecoveryResponse(journeyId);

      return jsonResponse(200, response, container.config.allowedOrigin);
    } catch (error) {
      return errorResponse(error, container.config.allowedOrigin, container.logger);
    }
  };
}

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return createGetRecoveryHandler(getDefaultContainer())(event);
}
