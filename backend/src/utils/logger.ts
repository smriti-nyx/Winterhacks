export type LogLevel = "INFO" | "WARN" | "ERROR";

const REDACTED_KEYS = new Set([
  "authorization",
  "apikey",
  "api_key",
  "liveproviderapikey",
  "token",
  "secret",
  "password",
  "aws_secret_access_key",
  "aws_session_token"
]);

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[MAX_DEPTH]";
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(key.toLowerCase())) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redact(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export interface Logger {
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export function createLogger(component: string, silent = false): Logger {
  const write = (level: LogLevel, message: string, context?: Record<string, unknown>) => {
    if (silent) return;
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      component,
      message,
      ...(context ? { context: redact(context) } : {})
    };
    const serialized = JSON.stringify(entry);
    if (level === "ERROR") {
      console.error(serialized);
    } else if (level === "WARN") {
      console.warn(serialized);
    } else {
      console.log(serialized);
    }
  };

  return {
    info: (message, context) => write("INFO", message, context),
    warn: (message, context) => write("WARN", message, context),
    error: (message, context) => write("ERROR", message, context)
  };
}
