import { BadRequestException } from '@nestjs/common';
import {
  CONCERT_TIME_ZONE,
  parseDateTimeInTimeZone,
} from '../common/concert-time';

export const EDITION_WINDOW_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface CanonicalEditionWindow {
  windowKey: string;
  windowStart: Date;
  windowEnd: Date;
  horizonStart: Date;
  horizonEnd: Date;
  dateRangeLabel: string;
}

function addCalendarDays(ymd: string, deltaDays: number): string {
  const [yearStr, monthStr, dayStr] = ymd.split('-');
  const utc = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr) + deltaDays),
  );
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatYmdInNewYork(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CONCERT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getWeekdayIndexInNewYork(date: Date): number {
  const short = new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    weekday: 'short',
  }).format(date);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[short] ?? 0;
}

function formatDisplayDateInNewYork(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/**
 * Returns the canonical YYYY-MM-DD Tuesday anchor in America/New_York
 * for the upcoming Tuesday (or today if today is Tuesday in ET).
 */
export function getUpcomingTuesdayWindowKey(
  referenceDate: Date = new Date(),
): string {
  const todayYmd = formatYmdInNewYork(referenceDate);
  const weekday = getWeekdayIndexInNewYork(referenceDate);
  // Tuesday = 2. Sun(0)->+2, Mon(1)->+1, Tue(2)->0, Wed(3)->+6, ..., Sat(6)->+3
  const daysUntilTuesday = (2 - weekday + 7) % 7;
  return addCalendarDays(todayYmd, daysUntilTuesday);
}

/**
 * Resolves a DST-safe canonical edition window anchored on a YYYY-MM-DD date in America/New_York:
 * - Primary window: Tue T 00:00:00 ET .. Tue T+7d 23:59:59.999 ET
 * - Horizon bucket ("Just Announced / Horizon"): T+8d 00:00:00 ET .. T+21d 23:59:59.999 ET
 */
export function resolveCanonicalEditionWindow(
  windowKey?: string,
  referenceDate: Date = new Date(),
  options?: { allowNonTuesday?: boolean },
): CanonicalEditionWindow {
  const resolvedKey = windowKey?.trim()
    ? windowKey.trim()
    : getUpcomingTuesdayWindowKey(referenceDate);

  if (!EDITION_WINDOW_KEY_REGEX.test(resolvedKey)) {
    throw new BadRequestException(
      `Invalid windowKey "${resolvedKey}". Expected YYYY-MM-DD Tuesday anchor.`,
    );
  }

  const windowStart = parseDateTimeInTimeZone(
    `${resolvedKey}T00:00:00`,
    CONCERT_TIME_ZONE,
  );
  if (!windowStart) {
    throw new BadRequestException(
      `Invalid calendar date for windowKey "${resolvedKey}".`,
    );
  }

  if (
    options?.allowNonTuesday !== true &&
    getWeekdayIndexInNewYork(windowStart) !== 2
  ) {
    throw new BadRequestException(
      `Invalid windowKey "${resolvedKey}". Canonical edition windowKey must be a Tuesday in ${CONCERT_TIME_ZONE}.`,
    );
  }

  const primaryEndYmd = addCalendarDays(resolvedKey, 7);
  const windowEndBase = parseDateTimeInTimeZone(
    `${primaryEndYmd}T23:59:59`,
    CONCERT_TIME_ZONE,
  );
  if (!windowEndBase) {
    throw new BadRequestException(
      `Could not resolve canonical window end for windowKey "${resolvedKey}".`,
    );
  }
  const windowEnd = new Date(windowEndBase.getTime() + 999);

  const horizonStartYmd = addCalendarDays(resolvedKey, 8);
  const horizonEndYmd = addCalendarDays(resolvedKey, 21);
  const horizonStart = parseDateTimeInTimeZone(
    `${horizonStartYmd}T00:00:00`,
    CONCERT_TIME_ZONE,
  );
  const horizonEndBase = parseDateTimeInTimeZone(
    `${horizonEndYmd}T23:59:59`,
    CONCERT_TIME_ZONE,
  );
  if (!horizonStart || !horizonEndBase) {
    throw new BadRequestException(
      `Could not resolve horizon window for windowKey "${resolvedKey}".`,
    );
  }
  const horizonEnd = new Date(horizonEndBase.getTime() + 999);

  const dateRangeLabel = `${formatDisplayDateInNewYork(windowStart)} - ${formatDisplayDateInNewYork(windowEnd)}`;

  return {
    windowKey: resolvedKey,
    windowStart,
    windowEnd,
    horizonStart,
    horizonEnd,
    dateRangeLabel,
  };
}
