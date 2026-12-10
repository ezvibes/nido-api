import { GeminiConcertExtractorService } from './gemini-concert-extractor.service';

describe('GeminiConcertExtractorService', () => {
  const configService = {
    get: jest.fn(),
  };

  let service: GeminiConcertExtractorService;

  beforeEach(() => {
    jest.clearAllMocks();
    configService.get.mockReturnValue(undefined);
    service = new GeminiConcertExtractorService(configService as any);
  });

  it('parses Google location strings into clean fallback venue fields', async () => {
    const extraction = await service.extractConcert(
      {
        id: 'event-1',
        status: 'confirmed',
        summary: 'Beer & Banjos',
        location:
          'Bowstring Brewyard, 1930 Wake Forest Rd, Raleigh, NC 27608, USA',
        start: {
          dateTime: '2026-06-09T18:00:00-04:00',
          timeZone: 'America/New_York',
        },
      },
      {},
    );

    expect(extraction.venues).toEqual([
      {
        name: 'Bowstring Brewyard',
        city: 'Raleigh',
        state: 'NC',
        country: 'USA',
      },
    ]);
  });

  it('uses heuristic extraction with the current default model when Gemini is disabled', async () => {
    configService.get.mockImplementation((key: string) =>
      key === 'CONCERT_SYNC_GEMINI_ENABLED' ? 'false' : undefined,
    );

    const extraction = await service.extractConcert(
      {
        id: 'event-2',
        status: 'confirmed',
        summary: 'Doctor S Presents: Neon Tide with DJ Luna',
        location: 'The Evening Muse, Charlotte, NC',
        start: {
          dateTime: '2026-07-10T20:00:00-04:00',
          timeZone: 'America/New_York',
        },
      },
      {},
    );

    expect(extraction).toMatchObject({
      extractionSource: 'heuristic',
      fallbackReason: 'gemini_disabled',
      model: 'gemini-3.6-flash',
    });
  });

  describe('JamBase and calendar title/artist sanitization', () => {
    beforeEach(() => {
      configService.get.mockImplementation((key: string) =>
        key === 'CONCERT_SYNC_GEMINI_ENABLED' ? 'false' : undefined,
      );
    });

    it('strips trailing parenthesized dates and venue suffixes from JamBase-style titles and artists', async () => {
      const extraction = await service.extractConcert(
        {
          id: 'jambase-1',
          status: 'confirmed',
          summary: 'Yarn at Lincoln Theatre (Dec 19, 2026)',
          location: 'Lincoln Theatre, Raleigh, NC',
          start: { date: '2026-12-19' },
        },
        {},
      );

      expect(extraction.title).toBe('Yarn');
      expect(extraction.artists).toEqual([{ name: 'Yarn' }]);
    });

    it('strips JamBase-style venue and date suffixes even when event.location is omitted', async () => {
      const extraction = await service.extractConcert(
        {
          id: 'jambase-2',
          status: 'confirmed',
          summary: 'Chatham County Line at Haw River Ballroom (Dec 12, 2026)',
          start: { date: '2026-12-12' },
        },
        {},
      );

      expect(extraction.title).toBe('Chatham County Line');
      expect(extraction.artists).toEqual([{ name: 'Chatham County Line' }]);
    });

    it('normalizes w/ and with co-bill separators into comma-separated titles and distinct artists', async () => {
      const wSlash = await service.extractConcert(
        {
          id: 'jambase-3',
          status: 'confirmed',
          summary: 'Yarn w/ Dune Dogs at Lincoln Theatre (Dec 19, 2026)',
          location: 'Lincoln Theatre, Raleigh, NC',
          start: { date: '2026-12-19' },
        },
        {},
      );

      expect(wSlash.title).toBe('Yarn, Dune Dogs');
      expect(wSlash.artists).toEqual([{ name: 'Yarn' }, { name: 'Dune Dogs' }]);

      const withWord = await service.extractConcert(
        {
          id: 'jambase-4',
          status: 'confirmed',
          summary: 'Yarn with Dune Dogs (12/19/2026)',
          location: 'Lincoln Theatre, Raleigh, NC',
          start: { date: '2026-12-19' },
        },
        {},
      );

      expect(withWord.title).toBe('Yarn, Dune Dogs');
      expect(withWord.artists).toEqual([
        { name: 'Yarn' },
        { name: 'Dune Dogs' },
      ]);
    });

    it('preserves clean titles, band names with &, and band names containing "at" when not a venue suffix', async () => {
      for (const bandName of [
        'Tedeschi Trucks Band',
        'Beer & Banjos',
        'Watchhouse',
        'Big Something',
        'Panic! at the Disco',
      ]) {
        const extraction = await service.extractConcert(
          {
            id: `clean-${bandName}`,
            status: 'confirmed',
            summary: bandName,
            location: 'Red Hat Amphitheater, Raleigh, NC',
            start: {
              dateTime: '2026-08-14T20:00:00-04:00',
              timeZone: 'America/New_York',
            },
          },
          {},
        );

        expect(extraction.title).toBe(bandName);
        expect(extraction.artists).toEqual([{ name: bandName }]);
      }

      const panicAtVenue = await service.extractConcert(
        {
          id: 'panic-at-venue',
          status: 'confirmed',
          summary: 'Panic! at the Disco at Lincoln Theatre (Dec 19, 2026)',
          location: 'Lincoln Theatre, Raleigh, NC',
          start: { date: '2026-12-19' },
        },
        {},
      );

      expect(panicAtVenue.title).toBe('Panic! at the Disco');
      expect(panicAtVenue.artists).toEqual([{ name: 'Panic! at the Disco' }]);
    });

    it('applies deterministic sanitization and date anchoring to Gemini JSON responses in normalizeExtraction', async () => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'GEMINI_API_KEY') return 'test-key';
        return undefined;
      });

      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title:
                          'Yarn w/ Dune Dogs at Lincoln Theatre (Dec 19, 2026)',
                        genre: 'Country',
                        startsAt: '2026-12-19T00:00:00.000Z',
                        endsAt: null,
                        description: 'Holiday show',
                        artists: [
                          {
                            name: 'Yarn w/ Dune Dogs at Lincoln Theatre (Dec 19, 2026)',
                          },
                        ],
                        venues: [
                          {
                            name: 'Lincoln Theatre',
                            city: 'Raleigh',
                            state: 'NC',
                          },
                        ],
                        confidence: 0.92,
                        needsGuidance: false,
                        guidanceQuestions: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
      }) as unknown as typeof fetch;

      try {
        const extraction = await service.extractConcert(
          {
            id: 'gemini-sanitized-1',
            status: 'confirmed',
            summary: 'Yarn w/ Dune Dogs at Lincoln Theatre (Dec 19, 2026)',
            location: 'Lincoln Theatre, Raleigh, NC',
            start: { date: '2026-12-19' },
          },
          {},
        );

        expect(extraction.extractionSource).toBe('gemini');
        expect(extraction.title).toBe('Yarn, Dune Dogs');
        expect(extraction.artists).toEqual([
          { name: 'Yarn', role: undefined, genre: undefined },
          { name: 'Dune Dogs', role: undefined, genre: undefined },
        ]);
        expect(extraction.startsAt).toBe('2026-12-19T17:00:00.000Z');
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('all-day calendar event timezone anchoring', () => {
    beforeEach(() => {
      configService.get.mockImplementation((key: string) =>
        key === 'CONCERT_SYNC_GEMINI_ENABLED' ? 'false' : undefined,
      );
    });

    it('anchors EST all-day events (2026-12-19) so America/New_York renders Dec 19, 2026 without 1-day shift', async () => {
      const extraction = await service.extractConcert(
        {
          id: 'all-day-est',
          status: 'confirmed',
          summary: 'Yarn',
          location: 'Lincoln Theatre, Raleigh, NC',
          start: { date: '2026-12-19' },
        },
        {},
      );

      expect(extraction.startsAt).toBe('2026-12-19T17:00:00.000Z');
      const formattedNy = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(extraction.startsAt));
      expect(formattedNy).toBe('Saturday, Dec 19, 2026');
    });

    it('anchors EDT all-day events (2026-07-19) so America/New_York renders Jul 19, 2026 without 1-day shift', async () => {
      const extraction = await service.extractConcert(
        {
          id: 'all-day-edt',
          status: 'confirmed',
          summary: 'Watchhouse',
          location: 'Cat’s Cradle, Carrboro, NC',
          start: { date: '2026-07-19' },
        },
        {},
      );

      expect(extraction.startsAt).toBe('2026-07-19T16:00:00.000Z');
      const formattedNy = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(extraction.startsAt));
      expect(formattedNy).toBe('Sunday, Jul 19, 2026');
    });
  });
});
