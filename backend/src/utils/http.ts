import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import type { ApiErrorResponse } from "@winterhacks/shared/contracts";
import { AppError, ValidationError } from "./errors.js";
import type { Logger } from "./logger.js";

export function buildCorsHeaders(allowedOrigin: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Request-Id",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "X-Content-Type-Options": "nosniff"
  };
}

export function jsonResponse<T>(
  statusCode: number,
  body: T,
  allowedOrigin: string
): APIGatewayProxyResult {
  return {
    statusCode,
    headers: buildCorsHeaders(allowedOrigin),
    body: JSON.stringify(body)
  };
}

export function errorResponse(
  error: unknown,
  allowedOrigin: string,
  logger?: Logger
): APIGatewayProxyResult {
  const timestamp = new Date().toISOString();

  if (error instanceof AppError) {
    const payload: ApiErrorResponse = {
      error: error.message,
      code: error.code,
      timestamp
    };
    logger?.warn("Request failed with handled error", {
      code: error.code,
      statusCode: error.statusCode,
      message: error.message
    });
    return jsonResponse(error.statusCode, payload, allowedOrigin);
  }

  logger?.error("Unhandled request error", {
    message: error instanceof Error ? error.message : String(error)
  });

  const payload: ApiErrorResponse = {
    error: "An unexpected internal error occurred.",
    code: "INTERNAL_SERVER_ERROR",
    timestamp
  };
  return jsonResponse(500, payload, allowedOrigin);
}

export function parseJsonBody(event: APIGatewayProxyEvent): unknown {
  if (!event.body) {
    return {};
  }
  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf-8")
    : event.body;

  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ValidationError("Request body must be valid JSON.");
  }
}

export function getRequiredPathParam(
  event: APIGatewayProxyEvent,
  name: string
): string {
  const raw = event.pathParameters?.[name];
  if (!raw || raw.trim().length === 0) {
    throw new ValidationError(`Missing required path parameter: ${name}`);
  }
  return decodeURIComponent(raw).trim();
}
