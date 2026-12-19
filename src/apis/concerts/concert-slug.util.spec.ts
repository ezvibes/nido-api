import {
  buildConcertSlugBase,
  CONCERT_SLUG_MAX_LENGTH,
  generateUniqueConcertSlug,
  isConcertUuid,
  resolveUniqueConcertSlug,
} from './concert-slug.util';

describe('concert-slug.util', () => {
  it('formats YYYY-MM-DD in America/New_York even when UTC is the next day', () => {
    // 2026-12-23T01:30:00Z is 2026-12-22 20:30:00 EST (America/New_York)
    const slug = buildConcertSlugBase(
      'A Clockwork Christmas',
      new Date('2026-12-23T01:30:00.000Z'),
    );
    expect(slug).toBe('2026-12-22-a-clockwork-christmas');
  });

  it('normalizes diacritics, apostrophes, and punctuation', () => {
    const slug = buildConcertSlugBase(
      "Café Wha? Presents: Don't Stop — Live!",
      '2026-07-04T20:00:00.000Z',
    );
    expect(slug).toBe('2026-07-04-cafe-wha-presents-dont-stop-live');
  });

  it('bounds slug length to <= 180 characters without trailing hyphens', () => {
    const longTitle = `${'very-long-band-name-'.repeat(12)}live`;
    const slug = buildConcertSlugBase(longTitle, '2026-08-15T23:00:00.000Z');
    expect(slug.length).toBeLessThanOrEqual(CONCERT_SLUG_MAX_LENGTH);
    expect(slug.endsWith('-')).toBe(false);
  });

  it('appends collision suffixes (-2, -3) while respecting max length', () => {
    const base = '2026-12-22-a-clockwork-christmas';
    expect(resolveUniqueConcertSlug(base, [])).toBe(base);
    expect(resolveUniqueConcertSlug(base, [base])).toBe(`${base}-2`);
    expect(resolveUniqueConcertSlug(base, [base, `${base}-2`])).toBe(
      `${base}-3`,
    );

    const maxBase = '2026-12-22-' + 'a'.repeat(169);
    expect(maxBase.length).toBe(180);
    const collided = resolveUniqueConcertSlug(maxBase, [maxBase]);
    expect(collided.length).toBe(180);
    expect(collided.endsWith('-2')).toBe(true);
  });

  it('detects UUIDs accurately', () => {
    expect(isConcertUuid('74c3bcf1-f13e-40d6-bf25-3c27954f5f1e')).toBe(true);
    expect(isConcertUuid('2026-12-22-a-clockwork-christmas')).toBe(false);
  });

  it('queries existing slugs and avoids collisions in generateUniqueConcertSlug', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest
        .fn()
        .mockResolvedValue([
          { slug: '2026-12-22-a-clockwork-christmas' },
          { slug: '2026-12-22-a-clockwork-christmas-2' },
        ]),
    };
    const repo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };

    const slug = await generateUniqueConcertSlug(
      repo as never,
      'A Clockwork Christmas',
      '2026-12-23T01:30:00.000Z',
      'concert-uuid-1',
    );

    expect(slug).toBe('2026-12-22-a-clockwork-christmas-3');
    expect(qb.andWhere).toHaveBeenCalledWith(
      'concert.id != :excludeConcertId',
      { excludeConcertId: 'concert-uuid-1' },
    );
  });
});
