import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { getDefaultContainer, type AppContainer } from "../container.js";
import { resolveAuthenticatedUserId } from "../utils/auth.js";
import {
  errorResponse,
  getRequiredPathParam,
  jsonResponse,
  parseJsonBody
} from "../utils/http.js";
import {
  assessJourneyBodySchema,
  journeyIdSchema,
  parseWithSchema
} from "../validation/schemas.js";

export function createAssessJourneyHandler(container: AppContainer) {
  return async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    try {
      const authenticatedUserId = resolveAuthenticatedUserId(event, container.config.authMode);
      const rawId = getRequiredPathParam(event, "journeyId");
      const journeyId = parseWithSchema(journeyIdSchema, rawId, "journeyId");
      const rawBody = parseJsonBody(event, container.config.maxRequestBodyBytes);
      const body = parseWithSchema(assessJourneyBodySchema, rawBody, "assess request");

      const result = await container.services.assessments.assessJourney(journeyId, {
        overrideJourney: body.journey,
        scenario: body.scenario,
        forceRefresh: body.forceRefresh,
        requesterUserId: authenticatedUserId
      });

      return jsonResponse(200, result, container.config.allowedOrigin);
    } catch (error) {
      return errorResponse(error, container.config.allowedOrigin, container.logger);
    }
  };
}

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return createAssessJourneyHandler(getDefaultContainer())(event);
}
