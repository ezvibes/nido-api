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

  it('prefers etix.com over social links and strips trailing prose punctuation from extracted URLs', () => {
    const etixUrl = 'https://www.etix.com/ticket/p/123456/yarn-raleigh';
    const concert: NewsletterSourceConcert = {
      title: 'Yarn',
      date: 'Friday, Dec 4, 2026',
      venue: 'Lincoln Theatre (Raleigh, NC)',
      description: `Follow https://instagram.com/ezvibesinc and https://x.com/ezvibes for set times. Tickets at ${etixUrl}.`,
      isTopPick: true,
      topPickScore: 90,
      isHighlightArtist: false,
      isPartnerArtist: false,
      source: 'Nido Concert Database',
    };

    expect(service.extractPrimaryTicketUrl(concert)).toBe(etixUrl);
  });

  it('handles America/New_York EST and UTC midnight window boundaries accurately', () => {
    const estBoundaryConcerts: NewsletterSourceConcert[] = [
      {
        title: 'Sunday Night Show',
        date: 'Sunday, Nov 15, 2026',
        venue: 'Lincoln Theatre (Raleigh, NC)',
        isTopPick: false,
        topPickScore: 70,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
      {
        title: 'Monday Next Week Show',
        date: 'Monday, Nov 16, 2026',
        venue: 'The Pour House (Raleigh, NC)',
        isTopPick: false,
        topPickScore: 70,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
    ];

    // 2026-11-13 00:00 EST -> 2026-11-15 23:59:59 EST
    const estContext = service.formatPromptHydrationContext(
      estBoundaryConcerts,
      {
        windowStart: '2026-11-13T05:00:00.000Z',
        windowEnd: '2026-11-16T04:59:59.999Z',
      },
    );
    expect(estContext).toContain('Sunday Night Show');
    expect(estContext).not.toContain('Monday Next Week Show');

    const utcMidnightConcerts: NewsletterSourceConcert[] = [
      {
        title: 'Monday Nov 30 Show',
        date: 'Monday, Nov 30, 2026',
        venue: "Cat's Cradle (Carrboro, NC)",
        isTopPick: false,
        topPickScore: 75,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
      {
        title: 'Tuesday Dec 1 Show',
        date: 'Tuesday, Dec 1, 2026',
        venue: 'Motorco Music Hall (Durham, NC)',
        isTopPick: false,
        topPickScore: 75,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
    ];

    // 2026-12-01T00:00:00.000Z is 2026-11-30 19:00 EST
    const utcContext = service.formatPromptHydrationContext(
      utcMidnightConcerts,
      {
        windowStart: '2026-11-24T05:00:00.000Z',
        windowEnd: '2026-12-01T00:00:00.000Z',
      },
    );
    expect(utcContext).toContain('Monday Nov 30 Show');
    expect(utcContext).not.toContain('Tuesday Dec 1 Show');
  });

  it('deduplicates identical concerts, sorts chronologically by date, and avoids dangling headers on truncation', () => {
    const concerts: NewsletterSourceConcert[] = [
      {
        title: 'Yarn w/ Dune Dogs',
        date: 'Saturday, Dec 5, 2026',
        venue: 'Lincoln Theatre (Raleigh, NC)',
        description: 'Doors 7:00 PM / Show 8:00 PM',
        isTopPick: true,
        topPickScore: 95,
        isHighlightArtist: true,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
      // Duplicate co-bill entry
      {
        title: 'Yarn w/ Dune Dogs',
        date: 'Saturday, Dec 5, 2026',
        venue: 'Lincoln Theatre (Raleigh, NC)',
        description: 'Doors 7:00 PM / Show 8:00 PM',
        isTopPick: true,
        topPickScore: 95,
        isHighlightArtist: true,
        isPartnerArtist: false,
        source: 'Google Calendar',
      },
      {
        title: 'Friday Show',
        date: 'Friday, Dec 4, 2026',
        venue: 'The Pour House (Raleigh, NC)',
        isTopPick: false,
        topPickScore: 60,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
      {
        title: 'Tuesday Earlier Show',
        date: 'Tuesday, Dec 1, 2026',
        venue: "Cat's Cradle (Carrboro, NC)",
        isTopPick: false,
        topPickScore: 60,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Nido Concert Database',
      },
    ];

    const full = service.formatPromptHydrationContext(concerts);
    // Duplicate co-bill only occupies one spotlight slot
    expect(full.match(/^- \*\*Yarn, Dune Dogs\*\*/gm)).toHaveLength(1);
    // Chronological order: Tuesday Dec 1 appears BEFORE Friday Dec 4 (not alphabetical by weekday)
    expect(full.indexOf('Tuesday Earlier Show')).toBeLessThan(
      full.indexOf('Friday Show'),
    );

    // Choose a budget that fits the spotlight section + secondary header, but NOT the first secondary entry
    const spotlightOnly = full.split(
      '\n\n**Cached Venue Scout Showtimes & Clean Lineups:**',
    )[0];
    const tightBudget =
      spotlightOnly.length +
      '\n\n**Cached Venue Scout Showtimes & Clean Lineups:**'.length +
      '\n... (truncated to memory hydration budget)'.length +
      10;
    const truncated = service.formatPromptHydrationContext(concerts, {
      maxTotalChars: tightBudget,
    });
    expect(truncated.length).toBeLessThanOrEqual(tightBudget);
    expect(truncated).toContain('... (truncated to memory hydration budget)');
    expect(truncated).not.toContain(
      '**Cached Venue Scout Showtimes & Clean Lineups:**',
    );
  });
});
