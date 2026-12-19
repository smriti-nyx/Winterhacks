import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import type { ApiErrorResponse } from "@winterhacks/shared/contracts";
import { AppError, PayloadTooLargeError, ValidationError } from "./errors.js";
import type { Logger } from "./logger.js";

export const DEFAULT_MAX_BODY_BYTES = 100 * 1024;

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

export function parseJsonBody(
  event: APIGatewayProxyEvent,
  maxBytes = DEFAULT_MAX_BODY_BYTES
): unknown {
  if (!event.body) {
    return {};
  }
  const rawBytes = event.isBase64Encoded
    ? Buffer.from(event.body, "base64")
    : Buffer.from(event.body, "utf-8");

  if (rawBytes.byteLength > maxBytes) {
    throw new PayloadTooLargeError(
      `Request body (${rawBytes.byteLength} bytes) exceeds limit (${maxBytes} bytes).`
    );
  }

  try {
    return JSON.parse(rawBytes.toString("utf-8"));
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
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    throw new ValidationError(`Malformed URL encoding in path parameter: ${name}`);
  }
}
