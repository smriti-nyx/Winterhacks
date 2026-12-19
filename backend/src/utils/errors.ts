export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode: number, code: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 400, "VALIDATION_ERROR", details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required.", code = "UNAUTHORIZED") {
    super(message, 401, code);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Access denied.", code = "FORBIDDEN") {
    super(message, 403, code);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "Request body exceeds maximum allowed size.", code = "PAYLOAD_TOO_LARGE") {
    super(message, 413, code);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, code = "NOT_FOUND") {
    super(message, 404, code);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = "CONFLICT") {
    super(message, 409, code);
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string, code = "CONFIGURATION_ERROR") {
    super(message, 503, code);
  }
}

export class UpstreamProviderError extends AppError {
  constructor(message: string, code = "PROVIDER_UNAVAILABLE", details?: unknown) {
    super(message, 502, code, details);
  }
}
