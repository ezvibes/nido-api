import { BadRequestException } from '@nestjs/common';
import {
  getUpcomingTuesdayWindowKey,
  resolveCanonicalEditionWindow,
} from './newsletter-window.util';

describe('newsletter-window.util (D-6 DST-safe canonical windows)', () => {
  it('computes upcoming Tuesday windowKey in America/New_York', () => {
    // Sunday 2026-04-19 07:00 ET (11:00 UTC) -> Tuesday 2026-04-21
    expect(
      getUpcomingTuesdayWindowKey(new Date('2026-04-19T11:00:00.000Z')),
    ).toBe('2026-04-21');

    // Monday 2026-04-20 09:00 ET -> Tuesday 2026-04-21
    expect(
      getUpcomingTuesdayWindowKey(new Date('2026-04-20T13:00:00.000Z')),
    ).toBe('2026-04-21');

    // Tuesday 2026-04-21 10:00 ET -> Tuesday 2026-04-21
    expect(
      getUpcomingTuesdayWindowKey(new Date('2026-04-21T14:00:00.000Z')),
    ).toBe('2026-04-21');

    // Wednesday 2026-04-22 10:00 ET -> next Tuesday 2026-04-28
    expect(
      getUpcomingTuesdayWindowKey(new Date('2026-04-22T14:00:00.000Z')),
    ).toBe('2026-04-28');
  });

  it('resolves EDT (summer) Tue T 00:00 ET .. Tue T+7d 23:59:59.999 ET and T+8d..21d horizon', () => {
    const win = resolveCanonicalEditionWindow('2026-07-07');
    expect(win.windowKey).toBe('2026-07-07');
    // EDT is UTC-4
    expect(win.windowStart.toISOString()).toBe('2026-07-07T04:00:00.000Z');
    expect(win.windowEnd.toISOString()).toBe('2026-07-15T03:59:59.999Z');
    expect(win.horizonStart.toISOString()).toBe('2026-07-15T04:00:00.000Z');
    expect(win.horizonEnd.toISOString()).toBe('2026-07-29T03:59:59.999Z');
    expect(win.dateRangeLabel).toContain('Tuesday, Jul 7, 2026');
    expect(win.dateRangeLabel).toContain('Tuesday, Jul 14, 2026');
  });

  it('resolves EST (winter) Tue T 00:00 ET .. Tue T+7d 23:59:59.999 ET', () => {
    const win = resolveCanonicalEditionWindow('2026-01-13');
    // EST is UTC-5
    expect(win.windowStart.toISOString()).toBe('2026-01-13T05:00:00.000Z');
    expect(win.windowEnd.toISOString()).toBe('2026-01-21T04:59:59.999Z');
    expect(win.horizonStart.toISOString()).toBe('2026-01-21T05:00:00.000Z');
    expect(win.horizonEnd.toISOString()).toBe('2026-02-04T04:59:59.999Z');
  });

  it('handles Spring-Forward DST boundary (March 8, 2026) safely', () => {
    // Tue 2026-03-03 is EST (UTC-5), Tue 2026-03-10 is EDT (UTC-4)
    const win = resolveCanonicalEditionWindow('2026-03-03');
    expect(win.windowStart.toISOString()).toBe('2026-03-03T05:00:00.000Z');
    expect(win.windowEnd.toISOString()).toBe('2026-03-11T03:59:59.999Z');
  });

  it('handles Fall-Back DST boundary (November 1, 2026) safely', () => {
    // Tue 2026-10-27 is EDT (UTC-4), Tue 2026-11-03 is EST (UTC-5)
    const win = resolveCanonicalEditionWindow('2026-10-27');
    expect(win.windowStart.toISOString()).toBe('2026-10-27T04:00:00.000Z');
    expect(win.windowEnd.toISOString()).toBe('2026-11-04T04:59:59.999Z');
  });

  it('rejects malformed windowKey and non-Tuesday dates unless explicitly allowed', () => {
    expect(() => resolveCanonicalEditionWindow('not-a-date')).toThrow(
      BadRequestException,
    );
    // 2026-04-22 is a Wednesday in America/New_York
    expect(() => resolveCanonicalEditionWindow('2026-04-22')).toThrow(
      BadRequestException,
    );
    expect(
      resolveCanonicalEditionWindow('2026-04-22', new Date(), {
        allowNonTuesday: true,
      }).windowKey,
    ).toBe('2026-04-22');
  });
});
