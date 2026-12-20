/**
 * Pure ISO-8601 timestamp parsing and duration calculation helpers.
 * Handles midnight and date rollovers deterministically using UTC epoch math.
 */

const ISO_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/;

interface ParsedIsoParts {
  epochMs: number;
  offsetStr: string;
  offsetMinutes: number;
}

function parseIsoParts(isoString: string | undefined | null): ParsedIsoParts | null {
  if (typeof isoString !== 'string') {
    return null;
  }

  const trimmed = isoString.trim();
  const match = ISO_TIMESTAMP_REGEX.exec(trimmed);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const millis = match[7] ? Number(match[7].padEnd(3, '0')) : 0;
  const offsetStr = match[8]!;

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  // Validate real calendar date (rejects e.g. Feb 30 or Apr 31).
  const checkUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millis));
  if (
    checkUtc.getUTCFullYear() !== year ||
    checkUtc.getUTCMonth() !== month - 1 ||
    checkUtc.getUTCDate() !== day
  ) {
    return null;
  }

  let offsetMinutes = 0;
  if (offsetStr !== 'Z') {
    const sign = match[9] === '-' ? -1 : 1;
    const offHours = Number(match[10]);
    const offMins = Number(match[11]);
    if (offHours > 23 || offMins > 59) {
      return null;
    }
    offsetMinutes = sign * (offHours * 60 + offMins);
  }

  const epochMs = checkUtc.getTime() - offsetMinutes * 60_000;
  return { epochMs, offsetStr, offsetMinutes };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Parses an ISO-8601 timestamp string (requiring explicit timezone `Z` or `±HH:MM`)
 * into UTC epoch milliseconds.
 *
 * @param isoString - Candidate ISO-8601 timestamp string.
 * @returns Epoch milliseconds if valid, or `null` if missing, malformed, or an invalid calendar date.
 */
export function parseIsoTimestampMs(isoString: string | undefined | null): number | null {
  const parts = parseIsoParts(isoString);
  return parts ? parts.epochMs : null;
}

/**
 * Computes the signed time difference `(laterIso - earlierIso)` in minutes.
 * Safely handles midnight, month, and year rollovers across timezones.
 *
 * @param laterIso - End ISO-8601 timestamp.
 * @param earlierIso - Start ISO-8601 timestamp.
 * @returns Signed difference in minutes, or `null` if either timestamp is invalid.
 */
export function diffMinutes(
  laterIso: string | undefined | null,
  earlierIso: string | undefined | null,
): number | null {
  const laterMs = parseIsoTimestampMs(laterIso);
  const earlierMs = parseIsoTimestampMs(earlierIso);

  if (laterMs === null || earlierMs === null) {
    return null;
  }

  return (laterMs - earlierMs) / 60_000;
}

/**
 * Adds a signed number of minutes to a valid ISO-8601 timestamp,
 * preserving the original timezone offset (`Z` or `±HH:MM`).
 *
 * @param isoString - Base ISO-8601 timestamp.
 * @param minutes - Minutes to add (may be negative or fractional).
 * @returns Resulting ISO-8601 timestamp string, or `null` if input is invalid.
 */
export function addMinutesIso(
  isoString: string | undefined | null,
  minutes: number,
): string | null {
  if (!Number.isFinite(minutes)) {
    return null;
  }

  const parts = parseIsoParts(isoString);
  if (!parts) {
    return null;
  }

  const shiftedUtcMs = parts.epochMs + Math.round(minutes * 60_000);
  const localView = new Date(shiftedUtcMs + parts.offsetMinutes * 60_000);

  const yyyy = localView.getUTCFullYear();
  const mm = pad2(localView.getUTCMonth() + 1);
  const dd = pad2(localView.getUTCDate());
  const hh = pad2(localView.getUTCHours());
  const min = pad2(localView.getUTCMinutes());
  const ss = pad2(localView.getUTCSeconds());

  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}${parts.offsetStr}`;
}
