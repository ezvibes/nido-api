import { describe, expect, it } from 'vitest';
import {
  addCalendarDaysYmd,
  getUpcomingTuesdayYmdInNewYork,
} from './newsletterDate';

describe('newsletterDate (America/New_York Tuesday window anchor)', () => {
  it('never rolls onto Wednesday/Monday during NC late evening hours (UTC next day)', () => {
    // Monday 2026-04-20 10:30 PM EDT = Tuesday 2026-04-21 02:30:00Z
    expect(
      getUpcomingTuesdayYmdInNewYork(new Date('2026-04-21T02:30:00.000Z')),
    ).toBe('2026-04-21');

    // Tuesday 2026-04-21 10:30 PM EDT = Wednesday 2026-04-22 02:30:00Z
    expect(
      getUpcomingTuesdayYmdInNewYork(new Date('2026-04-22T02:30:00.000Z')),
    ).toBe('2026-04-21');

    // Sunday 2026-04-19 10:30 PM EDT = Monday 2026-04-20 02:30:00Z
    expect(
      getUpcomingTuesdayYmdInNewYork(new Date('2026-04-20T02:30:00.000Z')),
    ).toBe('2026-04-21');

    expect(addCalendarDaysYmd('2026-04-21', 5)).toBe('2026-04-26');
  });
});
