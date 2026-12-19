import type { APIGatewayProxyEvent } from "aws-lambda";
import type { AuthMode } from "../config/env.js";
import { UnauthorizedError } from "./errors.js";

export const LOCAL_DEV_USER_ID = "local-dev-user";

function extractSubFromClaims(claims: unknown): string | null {
  if (!claims || typeof claims !== "object") return null;
  const sub = (claims as Record<string, unknown>).sub;
  if (typeof sub === "string" && sub.trim().length > 0) {
    return sub.trim();
  }
  return null;
}

/**
 * Resolves the caller's authenticated user ID from API Gateway authorizer context.
 * Never trusts client-provided `userId` in headers, query params, or request bodies.
 * Fails closed (401) whenever `authMode === "required"`.
 */
export function resolveAuthenticatedUserId(
  event: APIGatewayProxyEvent,
  authMode: AuthMode
): string {
  const authorizer = event.requestContext?.authorizer as Record<string, unknown> | null | undefined;

  if (authorizer) {
    const restCognitoSub = extractSubFromClaims(authorizer.claims);
    if (restCognitoSub) return restCognitoSub;

    const jwtObj = authorizer.jwt as Record<string, unknown> | undefined;
    const httpJwtSub = extractSubFromClaims(jwtObj?.claims);
    if (httpJwtSub) return httpJwtSub;

    const principalId = authorizer.principalId;
    if (typeof principalId === "string" && principalId.trim().length > 0) {
      return principalId.trim();
    }
  }

  if (authMode === "local") {
    return LOCAL_DEV_USER_ID;
  }

  throw new UnauthorizedError(
    "Missing verified API Gateway authorizer identity.",
    "UNAUTHORIZED"
  );
}
