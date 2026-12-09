export const CONCERT_TIME_ZONE = 'America/New_York';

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

export function formatEasternDateTime(date: Date): string {
  if (Number.isNaN(date.getTime())) return '';

  const fields = Object.fromEntries(
    easternClock.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}:${fields.second}`;
}

export function parseEasternDateTime(value: string): Date | null {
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
      Date.parse(`${formatEasternDateTime(new Date(sample))}Z`) - sample;
    const instant = new Date(wallTimeAsUtc - offset);
    if (formatEasternDateTime(instant) === wallTime) return instant;
  }

  return null;
}
