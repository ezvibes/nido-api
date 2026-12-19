import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { PriorWeekRundownService } from './prior-week-rundown.service';
import { NewsletterFeedbackLoopService } from './newsletter-feedback-loop.service';
import { BeehiivService } from './beehiiv.service';
import { CreateNewsletterEditions1760000030000 } from '../migrations/1760000030000-CreateNewsletterEditions';

describe('PriorWeekRundownService', () => {
  const mockEditionRepository = {
    findOne: jest.fn(),
  };

  const mockConcertRepository = {
    find: jest.fn(),
  };

  const mockBeehiivService = {
    findLatestConfirmedTuesdayEdition: jest.fn(),
    getPostStats: jest.fn(),
    getPost: jest.fn(),
  };

  const mockInstagramMediaService = {
    listOwnMedia: jest.fn(),
    getMediaInsights: jest.fn(),
  };

  let feedbackLoopService: NewsletterFeedbackLoopService;

  beforeEach(() => {
    jest.clearAllMocks();
    feedbackLoopService = new NewsletterFeedbackLoopService(
      mockBeehiivService as unknown as BeehiivService,
    );
  });

  it('completes deterministically (0 LLM calls) when Beehiiv stats return unavailable/403-normalized and Instagram OAuth is unconfigured', async () => {
    mockEditionRepository.findOne.mockResolvedValue({
      id: 'ed_1',
      windowKey: '2026-12-08',
      beehiivPostId: 'post_tue_123',
      status: 'confirmed',
      featuredConcertIds: ['concert_1'],
      spotlightMetadata: { heroArtist: 'Big Something' },
      draftStagedAt: new Date('2026-12-07T16:00:00.000Z'),
      publishedAt: new Date('2026-12-08T15:00:00.000Z'),
    });

    mockConcertRepository.find.mockResolvedValue([
      {
        id: 'concert_1',
        title: 'Big Something at Lincoln Theatre',
        startsAt: new Date('2026-12-12T01:00:00.000Z'),
        venue: { name: 'Lincoln Theatre', city: 'Raleigh' },
        ticketUrl: 'https://etix.com/tickets/big-something',
      },
    ]);

    // Simulated 403/empty normalized response from BeehiivService.getPostStats()
    mockBeehiivService.getPostStats.mockResolvedValue({
      id: 'post_tue_123',
      recipients_count: 'unavailable',
      open_rate: 'unavailable',
      click_rate: 'unavailable',
      total_clicks: 'unavailable',
      unique_clicks: 'unavailable',
      unsubscribes: 'unavailable',
      links: [],
    });

    // Simulated unconfigured Instagram OAuth
    mockInstagramMediaService.listOwnMedia.mockRejectedValue(
      new UnauthorizedException('Instagram Business account is not connected.'),
    );

    const service = new PriorWeekRundownService(
      mockEditionRepository as any,
      mockConcertRepository as any,
      mockBeehiivService as any,
      feedbackLoopService,
      mockInstagramMediaService as any,
    );

    const rundown = await service.compileRundown();

    expect(rundown.verifiedFacts.edition).toEqual(
      expect.objectContaining({
        source: 'newsletter_editions',
        windowKey: '2026-12-08',
        beehiivPostId: 'post_tue_123',
        status: 'confirmed',
      }),
    );
    expect(rundown.verifiedFacts.featuredConcerts).toHaveLength(1);
    expect(rundown.verifiedFacts.featuredConcerts[0].title).toBe(
      'Big Something at Lincoln Theatre',
    );
    expect(rundown.verifiedFacts.spotlights).toEqual({
      heroArtist: 'Big Something',
    });

    expect(rundown.measuredSignals.beehiiv.openRate).toBe('unavailable');
    expect(rundown.measuredSignals.beehiiv.totalClicks).toBe('unavailable');
    expect(rundown.measuredSignals.beehiiv.engagementAffinity).toBeNull();
    expect(rundown.measuredSignals.instagram).toEqual({
      status: 'unavailable',
      mediaCount: 0,
      recentMedia: [],
    });

    expect(rundown.unavailableSignals.length).toBeGreaterThanOrEqual(7);
    expect(
      rundown.unavailableSignals.some(
        (s) => s.source === 'beehiiv' && s.signal === 'open_rate',
      ),
    ).toBe(true);
    expect(
      rundown.unavailableSignals.some(
        (s) => s.source === 'instagram' && s.signal === 'recent_media_insights',
      ),
    ).toBe(true);

    expect(rundown.markdownSummary).toContain('# Prior-Week EZ Vibes Rundown');
    expect(rundown.markdownSummary).toContain(
      'Big Something at Lincoln Theatre',
    );
    expect(rundown.markdownSummary).toContain('## Unavailable Signals');
  });

  it('discovers prior confirmed Tuesday Beehiiv edition automatically when newsletter_editions has no row', async () => {
    mockEditionRepository.findOne.mockResolvedValue(null);
    mockBeehiivService.findLatestConfirmedTuesdayEdition.mockResolvedValue({
      id: 'post_discovered_tue',
      title: 'EZ Vibes Top Picks: Dec 8',
      status: 'confirmed',
      web_url: 'https://ezvibes.beehiiv.com/p/dec-8',
      publish_date: 1765206000,
    });
    mockBeehiivService.getPostStats.mockResolvedValue({
      id: 'post_discovered_tue',
      recipients_count: 500,
      open_rate: 0.45,
      click_rate: 0.12,
      total_clicks: 60,
      unique_clicks: 50,
      unsubscribes: 0,
      links: [
        {
          url: 'https://etix.com/tickets/dogs-in-a-pile',
          clicks: 30,
          unique_clicks: 25,
        },
      ],
    });

    // Omit InstagramMediaService entirely (optional injection unconfigured)
    const service = new PriorWeekRundownService(
      mockEditionRepository as any,
      mockConcertRepository as any,
      mockBeehiivService as any,
      feedbackLoopService,
      undefined,
    );

    const rundown = await service.compileRundown();

    expect(
      mockBeehiivService.findLatestConfirmedTuesdayEdition,
    ).toHaveBeenCalledTimes(1);
    expect(rundown.verifiedFacts.edition.source).toBe('beehiiv_discovery');
    expect(rundown.verifiedFacts.edition.beehiivPostId).toBe(
      'post_discovered_tue',
    );
    expect(rundown.measuredSignals.beehiiv.recipientsCount).toBe(500);
    expect(rundown.measuredSignals.beehiiv.unsubscribes).toBe(0);
    expect(
      rundown.measuredSignals.beehiiv.engagementAffinity?.ticketLinkClicks,
    ).toBe(30);
    expect(rundown.measuredSignals.instagram.status).toBe('unavailable');
    expect(
      rundown.unavailableSignals.some(
        (s) => s.source === 'instagram' && s.signal === 'recent_media_insights',
      ),
    ).toBe(true);
  });

  describe('CreateNewsletterEditions1760000030000 migration reversibility', () => {
    it('executes up() with IF NOT EXISTS guards and down() in reverse order with IF EXISTS guards', async () => {
      const queries: string[] = [];
      const mockQueryRunner = {
        query: jest.fn(async (sql: string) => {
          queries.push(sql.replace(/\s+/g, ' ').trim());
        }),
      };

      const migration = new CreateNewsletterEditions1760000030000();
      await migration.up(mockQueryRunner as any);

      expect(queries[0]).toContain(
        'CREATE TABLE IF NOT EXISTS "newsletter_editions"',
      );
      expect(queries[0]).toContain('"window_key" varchar(64) NOT NULL');
      expect(queries[0]).toContain('"beehiiv_post_id" varchar(128) NULL');
      expect(queries[0]).toContain(
        "CHECK (\"status\" IN ('draft', 'confirmed'))",
      );
      expect(queries[0]).toContain('"featured_concert_ids" jsonb NOT NULL');
      expect(queries[0]).toContain('"spotlight_metadata" jsonb NOT NULL');
      expect(queries[1]).toContain(
        'CREATE UNIQUE INDEX IF NOT EXISTS "UQ_newsletter_editions_window_key"',
      );

      const upCount = queries.length;
      await migration.down(mockQueryRunner as any);

      const downQueries = queries.slice(upCount);
      expect(downQueries).toEqual([
        'DROP INDEX IF EXISTS "public"."IDX_newsletter_editions_status_published_at"',
        'DROP INDEX IF EXISTS "public"."IDX_newsletter_editions_beehiiv_post_id"',
        'DROP INDEX IF EXISTS "public"."UQ_newsletter_editions_window_key"',
        'DROP TABLE IF EXISTS "newsletter_editions"',
      ]);
    });
  });

  describe('Prior-week isolation & future-cutoff regression guards', () => {
    it('does not mix edition A ledger facts with edition B stats when explicit beehiivPostId is passed', async () => {
      mockEditionRepository.findOne.mockResolvedValue(null);
      mockBeehiivService.getPostStats.mockResolvedValue({
        id: 'post-B',
        recipients_count: 300,
        open_rate: 0.5,
        click_rate: 0.15,
        total_clicks: 45,
        unique_clicks: 40,
        unsubscribes: 0,
        links: [],
      });

      const service = new PriorWeekRundownService(
        mockEditionRepository as any,
        mockConcertRepository as any,
        mockBeehiivService as any,
        feedbackLoopService,
        undefined,
      );

      const rundown = await service.compileRundown({
        beehiivPostId: 'post-B',
      });

      expect(mockEditionRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            beehiivPostId: 'post-B',
          }),
        }),
      );
      expect(rundown.verifiedFacts.edition.beehiivPostId).toBe('post-B');
      expect(rundown.verifiedFacts.edition.windowKey).toBeNull();
      expect(rundown.verifiedFacts.edition.publishedAt).toBeNull();
      expect(rundown.verifiedFacts.featuredConcerts).toEqual([]);
      expect(rundown.verifiedFacts.spotlights).toBeNull();
      expect(rundown.measuredSignals.beehiiv.postId).toBe('post-B');
      expect(rundown.measuredSignals.beehiiv.recipientsCount).toBe(300);
    });

    it('rejects conflicting windowKey and beehiivPostId identifiers', async () => {
      mockEditionRepository.findOne.mockResolvedValue({
        id: 'ed_a',
        windowKey: '2026-12-08',
        beehiivPostId: 'post-A',
        status: 'confirmed',
        featuredConcertIds: [],
        spotlightMetadata: {},
        publishedAt: new Date('2026-12-08T15:00:00.000Z'),
      });

      const service = new PriorWeekRundownService(
        mockEditionRepository as any,
        mockConcertRepository as any,
        mockBeehiivService as any,
        feedbackLoopService,
        undefined,
      );

      await expect(
        service.compileRundown({
          windowKey: '2026-12-08',
          beehiivPostId: 'post-B',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('excludes future scheduled ledger rows (publishedAt > reportingCutoff) and passes cutoff to Beehiiv discovery', async () => {
      const cutoff = new Date('2026-12-16T12:00:00.000Z');
      // Even if a mock returns a future row, JS guard rejects it
      mockEditionRepository.findOne.mockResolvedValue({
        id: 'ed_future',
        windowKey: '2026-12-22',
        beehiivPostId: 'post_future',
        status: 'confirmed',
        featuredConcertIds: ['concert_future'],
        spotlightMetadata: {},
        publishedAt: new Date('2026-12-22T15:00:00.000Z'),
      });
      mockBeehiivService.findLatestConfirmedTuesdayEdition.mockResolvedValue({
        id: 'post_past_tue',
        title: 'Sent Tuesday Edition',
        status: 'confirmed',
        publish_date: Math.floor(
          new Date('2026-12-15T15:00:00.000Z').getTime() / 1000,
        ),
      });
      mockBeehiivService.getPostStats.mockResolvedValue({
        id: 'post_past_tue',
        recipients_count: 100,
        open_rate: 0.4,
        click_rate: 0.1,
        total_clicks: 10,
        unique_clicks: 9,
        unsubscribes: 0,
        links: [],
      });

      const service = new PriorWeekRundownService(
        mockEditionRepository as any,
        mockConcertRepository as any,
        mockBeehiivService as any,
        feedbackLoopService,
        undefined,
      );

      const rundown = await service.compileRundown({
        reportingCutoff: cutoff,
      });

      expect(
        mockBeehiivService.findLatestConfirmedTuesdayEdition,
      ).toHaveBeenCalledWith(undefined, cutoff);
      expect(rundown.verifiedFacts.edition.source).toBe('beehiiv_discovery');
      expect(rundown.verifiedFacts.edition.beehiivPostId).toBe('post_past_tue');
      expect(rundown.verifiedFacts.featuredConcerts).toEqual([]);
    });
  });
});
