import { VenueScoutCoBillCacheService } from './venue-scout-co-bill-cache.service';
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
  });
});
