import { formatEasternDateTime, parseEasternDateTime } from './concert-time';

describe('Eastern concert time', () => {
  it.each([
    ['2026-12-18T19:00', '2026-12-19T00:00:00.000Z'],
    ['2027-01-23T17:00', '2027-01-23T22:00:00.000Z'],
    ['2027-07-23T19:00', '2027-07-23T23:00:00.000Z'],
    ['2027-11-07T01:30', '2027-11-07T05:30:00.000Z'],
  ])('round-trips %s through UTC', (input, iso) => {
    expect(parseEasternDateTime(input)?.toISOString()).toBe(iso);
    expect(formatEasternDateTime(new Date(iso)).slice(0, 16)).toBe(input);
  });

  it.each(['2027-02-30T19:00', '2027-03-14T02:30', '2027-01-23T24:00'])(
    'rejects invalid Eastern time %s',
    (input) => {
      expect(parseEasternDateTime(input)).toBeNull();
    },
  );
});
