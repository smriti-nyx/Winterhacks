import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { getDefaultContainer, type AppContainer } from "../container.js";
import { errorResponse, jsonResponse, parseJsonBody } from "../utils/http.js";
import { createJourneyInputSchema, parseWithSchema } from "../validation/schemas.js";

export function createCreateJourneyHandler(container: AppContainer) {
  return async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    try {
      const rawBody = parseJsonBody(event);
      const input = parseWithSchema(createJourneyInputSchema, rawBody, "journey payload");
      const created = await container.services.journeys.createJourney(input);

      return jsonResponse(201, created.journey, container.config.allowedOrigin);
    } catch (error) {
      return errorResponse(error, container.config.allowedOrigin, container.logger);
    }
  };
}

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return createCreateJourneyHandler(getDefaultContainer())(event);
}
