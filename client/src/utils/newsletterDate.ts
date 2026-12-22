const NEWSLETTER_TIME_ZONE = 'America/New_York';

export function formatYmdInNewYork(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: NEWSLETTER_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function addCalendarDaysYmd(ymd: string, deltaDays: number): string {
  const [y = 1970, m = 1, d = 1] = ymd.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getWeekdayIndexInNewYork(date: Date = new Date()): number {
  const short = new Intl.DateTimeFormat('en-US', {
    timeZone: NEWSLETTER_TIME_ZONE,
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

/**
 * Returns the canonical YYYY-MM-DD Tuesday anchor in America/New_York
 * (never rolling onto Wednesday/Monday during NC evening runs).
 */
export function getUpcomingTuesdayYmdInNewYork(
  referenceDate: Date = new Date(),
  includeTodayIfTuesday = true,
): string {
  const todayYmd = formatYmdInNewYork(referenceDate);
  const weekday = getWeekdayIndexInNewYork(referenceDate);
  let daysUntilTuesday = (2 - weekday + 7) % 7;
  if (!includeTodayIfTuesday && daysUntilTuesday === 0) {
    daysUntilTuesday = 7;
  }
  return addCalendarDaysYmd(todayYmd, daysUntilTuesday);
}
