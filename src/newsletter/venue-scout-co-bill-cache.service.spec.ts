import {
  MEMORY_HYDRATION_BUDGET,
  VenueScoutCoBillCacheService,
} from './venue-scout-co-bill-cache.service';
import { NewsletterSourceConcert } from './newsletter-catalog.service';

describe('VenueScoutCoBillCacheService', () => {
  let service: VenueScoutCoBillCacheService;

  beforeEach(() => {
    service = new VenueScoutCoBillCacheService();
  });

  it('extracts comma-separated lineups without w/ or with artifacts', () => {
    expect(service.extractCleanLineup('Yarn w/ Dune Dogs')).toEqual([
      'Yarn',
      'Dune Dogs',
    ]);
    expect(
      service.extractCleanLineup(
        'Story of the Year with Silverstein, Stand Atlantic & Footballhead',
      ),
    ).toEqual([
      'Story of the Year',
      'Silverstein',
      'Stand Atlantic',
      'Footballhead',
    ]);
    expect(
      service.extractCleanLineup('Big Something + 65 North Pickers'),
    ).toEqual(['Big Something', '65 North Pickers']);
  });

  it('extracts verified door times, showtimes, and primary ticket URLs from concert metadata', () => {
    const concert: NewsletterSourceConcert = {
      title: 'Yarn w/ Dune Dogs',
      date: 'Saturday, Dec 19, 2026',
      venue: 'Lincoln Theatre (Raleigh, NC)',
      description:
        'Doors: 6:30 PM | Show: 7:30 PM. Follow us on https://instagram.com/ezvibesinc and grab tix at https://lincolntheatre.com/event/yarn-w-dune-dogs',
      isTopPick: true,
      topPickScore: 95,
      isHighlightArtist: true,
      isPartnerArtist: true,
      source: 'Google Calendar',
    };

    const entries = service.hydrateAndCache([concert]);
    expect(entries).toHaveLength(1);
    expect(entries[0].cleanLineup).toBe('Yarn, Dune Dogs');
    expect(entries[0].doorsTime).toBe('6:30 PM');
    expect(entries[0].showTime).toBe('7:30 PM');
    expect(entries[0].ticketUrl).toBe(
      'https://lincolntheatre.com/event/yarn-w-dune-dogs',
    );
    expect(entries[0].isCoBill).toBe(true);
    expect(service.getCachedEntry(entries[0].key)).toEqual(entries[0]);
  });

  it('formats prompt hydration context surfacing co-bill spotlight candidates and clean showtimes', () => {
    const concerts: NewsletterSourceConcert[] = [
      {
        title: 'Yarn w/ Dune Dogs',
        date: 'Saturday, Dec 19, 2026',
        venue: 'Lincoln Theatre (Raleigh, NC)',
        description:
          'Doors 6:30 PM / Show 7:30 PM. Tickets: https://lincolntheatre.com/yarn',
        isTopPick: true,
        topPickScore: 90,
        isHighlightArtist: true,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
      {
        title: 'The Connells',
        date: 'Friday, Dec 4, 2026',
        venue: "Cat's Cradle (Carrboro, NC)",
        description: 'Doors: 7:00 PM | Show: 8:00 PM',
        ticketUrl: 'https://catscradle.com/connells',
        isTopPick: false,
        topPickScore: 70,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
    ];

    const context = service.formatPromptHydrationContext(concerts);
    expect(context).toContain(
      'Recommended Co-Bill & Featured Spotlight Candidates',
    );
    expect(context).toContain('Yarn, Dune Dogs');
    expect(context).not.toContain('Yarn w/ Dune Dogs');
    expect(context).toContain('Doors 6:30 PM / Show 7:30 PM');
    expect(context).toContain('https://lincolntheatre.com/yarn');
    expect(context).toContain('https://catscradle.com/connells');
    // Spotlighted co-bill is not duplicated in the secondary showtimes list
    const secondarySection = context.split(
      '**Cached Venue Scout Showtimes & Clean Lineups:**',
    )[1];
    expect(secondarySection).toContain('The Connells');
    expect(secondarySection).not.toContain('Yarn, Dune Dogs');
  });

  it('filters hydrated concerts strictly to the active date window', () => {
    const concerts: NewsletterSourceConcert[] = [
      {
        title: 'In-Window Display Date Show',
        date: 'Friday, Dec 4, 2026',
        venue: 'Lincoln Theatre (Raleigh, NC)',
        isTopPick: true,
        topPickScore: 80,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
      {
        title: 'In-Window ISO Timestamp Show',
        date: '2026-12-06T20:00:00.000Z',
        venue: "Cat's Cradle (Carrboro, NC)",
        isTopPick: false,
        topPickScore: 60,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Google Calendar',
      },
      {
        title: 'Out-Of-Window Future Show',
        date: 'Saturday, Dec 19, 2026',
        venue: 'The Pour House (Raleigh, NC)',
        isTopPick: true,
        topPickScore: 95,
        isHighlightArtist: true,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
      {
        title: 'Out-Of-Window Past Show',
        date: '2026-11-15T20:00:00.000Z',
        venue: 'Motorco Music Hall (Durham, NC)',
        isTopPick: false,
        topPickScore: 50,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
    ];

    const context = service.formatPromptHydrationContext(concerts, {
      windowStart: '2026-12-01T00:00:00.000Z',
      windowEnd: '2026-12-07T23:59:59.999Z',
    });

    expect(context).toContain('In-Window Display Date Show');
    expect(context).toContain('In-Window ISO Timestamp Show');
    expect(context).not.toContain('Out-Of-Window Future Show');
    expect(context).not.toContain('Out-Of-Window Past Show');
  });

  it('enforces the character budget with line-boundary truncation and deterministic ordering', () => {
    expect(MEMORY_HYDRATION_BUDGET).toEqual({
      maxCoBillSpotlights: 5,
      maxEnrichedEntries: 20,
      maxTotalChars: 4_000,
    });

    const manyConcerts: NewsletterSourceConcert[] = Array.from(
      { length: 30 },
      (_, index) => ({
        title: `Band ${String(index + 1).padStart(2, '0')} w/ Support Act ${index + 1}`,
        date: `2026-12-${String((index % 20) + 1).padStart(2, '0')}T20:00:00.000Z`,
        venue: `Long Regional Venue Name Number ${index + 1} (Raleigh, NC)`,
        description: `Doors 7:00 PM / Show 8:00 PM. Tickets: https://tickets.example.com/show-${index + 1}-very-long-slug-path`,
        isTopPick: index < 5,
        topPickScore: 90 - index,
        isHighlightArtist: index < 3,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      }),
    );

    const bounded = service.formatPromptHydrationContext(manyConcerts, {
      maxTotalChars: 500,
    });
    expect(bounded.length).toBeLessThanOrEqual(500);
    expect(bounded).toContain('... (truncated to memory hydration budget)');

    // Deterministic output regardless of input ordering
    const reversed = [...manyConcerts].reverse();
    const runA = service.formatPromptHydrationContext(manyConcerts);
    const runB = service.formatPromptHydrationContext(reversed);
    expect(runA).toBe(runB);
    expect(runA.length).toBeLessThanOrEqual(
      MEMORY_HYDRATION_BUDGET.maxTotalChars,
    );
  });
});
