export const CONCERT_TIME_ZONE = 'America/New_York';

function createClockFormatter(timeZone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    return easternClock;
  }
}

const easternClock = new Intl.DateTimeFormat('en-US', {
  timeZone: CONCERT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function formatDateTimeInTimeZone(
  date: Date,
  timeZone: string = CONCERT_TIME_ZONE,
): string {
  if (Number.isNaN(date.getTime())) return '';

  const formatter =
    timeZone === CONCERT_TIME_ZONE
      ? easternClock
      : createClockFormatter(timeZone);
  const fields = Object.fromEntries(
    formatter.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}:${fields.second}`;
}

export function formatEasternDateTime(date: Date): string {
  return formatDateTimeInTimeZone(date, CONCERT_TIME_ZONE);
}

export function parseDateTimeInTimeZone(
  value: string,
  timeZone: string = CONCERT_TIME_ZONE,
): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) {
    return null;
  }

  const wallTime = value.length === 16 ? `${value}:00` : value;
  const wallTimeAsUtc = Date.parse(`${wallTime}Z`);
  if (Number.isNaN(wallTimeAsUtc)) return null;

  // Sample both sides of a possible DST transition. A repeated time maps
  // to the earlier instant, and a nonexistent time has no matching instant.
  const halfDay = 12 * 60 * 60 * 1000;
  for (const sample of [wallTimeAsUtc - halfDay, wallTimeAsUtc + halfDay]) {
    const offset =
      Date.parse(`${formatDateTimeInTimeZone(new Date(sample), timeZone)}Z`) -
      sample;
    const instant = new Date(wallTimeAsUtc - offset);
    if (formatDateTimeInTimeZone(instant, timeZone) === wallTime) {
      return instant;
    }
  }

  return null;
}

export function parseEasternDateTime(value: string): Date | null {
  return parseDateTimeInTimeZone(value, CONCERT_TIME_ZONE);
}

/**
 * Anchors a date-only string (YYYY-MM-DD) to local noon (12:00:00) in the
 * target IANA timezone so that rendering in America/New_York (EST or EDT) or
 * any US timezone never shifts the calendar date one day earlier.
 */
export function parseDateOnlyInTimeZone(
  value: string,
  timeZone: string = CONCERT_TIME_ZONE,
  hour = 12,
): Date | null {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return null;
  }

  const hh = String(Math.min(Math.max(Math.trunc(hour), 0), 23)).padStart(
    2,
    '0',
  );
  return parseDateTimeInTimeZone(`${trimmed}T${hh}:00:00`, timeZone);
}
