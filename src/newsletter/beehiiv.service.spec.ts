import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BeehiivService } from './beehiiv.service';
import { NewsletterController } from './newsletter.controller';

const mockFetch = jest.fn();
(global as any).fetch = mockFetch;

describe('BeehiivService', () => {
  let service: BeehiivService;

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'BEEHIIV_API_KEY') return 'test-beehiiv-key';
      if (key === 'BEEHIIV_PUBLICATION_ID') return 'pub_12345';
      if (key === 'BEEHIIV_POST_TEMPLATE_ID') return 'tpl_67890';
      return null;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'BEEHIIV_API_KEY') return 'test-beehiiv-key';
      if (key === 'BEEHIIV_PUBLICATION_ID') return 'pub_12345';
      if (key === 'BEEHIIV_POST_TEMPLATE_ID') return 'tpl_67890';
      return null;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BeehiivService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    service = module.get<BeehiivService>(BeehiivService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createDraftFromHtml', () => {
    it('should throw Error if BEEHIIV_API_KEY is missing', async () => {
      jest.spyOn(mockConfigService, 'get').mockReturnValue(null);

      await expect(
        service.createDraftFromHtml({
          title: 'Test Title',
          htmlContent: '<p>Test</p>',
        }),
      ).rejects.toThrow('BEEHIIV_API_KEY is not configured');
    });

    it('should send POST request to Beehiiv v2 publications endpoint with body_content and without blocks', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_beehiiv_abc123',
            title: 'EZ Vibes Top Picks: Sep 10 - Sep 15, 2026',
            status: 'draft',
            web_url: 'https://beehiiv.com/posts/post_beehiiv_abc123',
          },
        }),
      });

      const result = await service.createDraftFromHtml({
        title: 'EZ Vibes Top Picks: Sep 10 - Sep 15, 2026',
        htmlContent:
          '<h1>Weekly Top Picks</h1><p>Check out Papadosio live!</p>',
        subjectLine: 'Top Picks Subject',
        previewText: 'Top Picks Preview',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.beehiiv.com/v2/publications/pub_12345/posts',
        expect.objectContaining({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-beehiiv-key',
          },
        }),
      );

      const fetchCallArgs = mockFetch.mock.calls[0][1];
      const parsedBody = JSON.parse(fetchCallArgs.body);
      expect(parsedBody).toEqual({
        title: 'EZ Vibes Top Picks: Sep 10 - Sep 15, 2026',
        post_template_id: 'tpl_67890',
        status: 'draft',
        body_content:
          '<h1>Weekly Top Picks</h1><p>Check out Papadosio live!</p>',
        email_settings: {
          email_subject_line: 'Top Picks Subject',
          email_preview_text: 'Top Picks Preview',
        },
      });
      expect(parsedBody.blocks).toBeUndefined();

      expect(result.id).toBe('post_beehiiv_abc123');
      expect(result.edit_url).toBe(
        'https://app.beehiiv.com/posts/beehiiv_abc123/edit',
      );
      expect(result.status).toBe('draft');
    });

    it('omits blocks whenever htmlContent is provided, and URL-encodes publicationId/postId', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_beehiiv_mod123',
            title: 'Modular Draft',
            status: 'draft',
            web_url: 'https://beehiiv.com/posts/post_beehiiv_mod123',
          },
        }),
      });

      const customBlocks = [
        { type: 'heading', level: 2, text: 'Quick Hits' },
        { type: 'poll', question: 'Which show?', options: ['A', 'B'] },
      ];

      const result = await service.createDraftFromHtml({
        publicationId: 'pub/special id',
        title: 'Modular Draft',
        htmlContent: '<p>Top Picks content</p>',
        blocks: customBlocks,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.beehiiv.com/v2/publications/pub%2Fspecial%20id/posts',
        expect.objectContaining({ method: 'POST' }),
      );
      const parsedBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(parsedBody.body_content).toBe('<p>Top Picks content</p>');
      expect(parsedBody.blocks).toBeUndefined();
      expect(result.id).toBe('post_beehiiv_mod123');
    });

    it('sends blocks without body_content only when htmlContent is empty', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_blocks_only',
            title: 'Blocks Only Draft',
            status: 'draft',
          },
        }),
      });

      const customBlocks = [
        { type: 'heading', level: 2, text: 'Quick Hits' },
        { type: 'html', html: '<p>Top Picks content</p>' },
      ];

      await service.createDraftFromHtml({
        title: 'Blocks Only Draft',
        htmlContent: '',
        blocks: customBlocks,
      });

      const parsedBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(parsedBody.blocks).toEqual(customBlocks);
      expect(parsedBody.body_content).toBeUndefined();
    });

    it('omits post_template_id by default when neither params.postTemplateId nor BEEHIIV_POST_TEMPLATE_ID is configured (#279)', async () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'BEEHIIV_API_KEY') return 'test-beehiiv-key';
        if (key === 'BEEHIIV_PUBLICATION_ID') return 'pub_12345';
        return null;
      });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_no_template_1',
            title: 'Clean Draft Without Template',
            status: 'draft',
            created: 1798459200,
          },
        }),
      });

      const result = await service.createDraftFromHtml({
        title: 'Clean Draft Without Template',
        htmlContent: '<h1>Clean Copy</h1><p>No April template bleed.</p>',
      });

      const parsedBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(parsedBody.post_template_id).toBeUndefined();
      expect(parsedBody.body_content).toBe(
        '<h1>Clean Copy</h1><p>No April template bleed.</p>',
      );
      expect(result.id).toBe('post_no_template_1');
    });

    it('should handle Beehiiv API errors gracefully', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 422,
        text: async () =>
          JSON.stringify({
            errors: [{ message: 'Invalid template ID specified' }],
          }),
      });

      await expect(
        service.createDraftFromHtml({
          title: 'Test Title',
          htmlContent: '<p>Test</p>',
        }),
      ).rejects.toThrow('Beehiiv API error (422)');
    });
  });

  describe('getPost', () => {
    it('should fetch published post content from Beehiiv v2 publications endpoint', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_123',
            title: 'Published Weekly Top Picks',
            status: 'confirmed',
            content: { free: { web: '<p>Published copy</p>' } },
          },
        }),
      });

      const result = await service.getPost('post_123');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.beehiiv.com/v2/publications/pub_12345/posts/post_123?expand[]=free_web_content',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            Authorization: 'Bearer test-beehiiv-key',
          }),
        }),
      );
      expect(result.id).toBe('post_123');
      expect(result.status).toBe('confirmed');
    });
  });

  describe('getPostStats', () => {
    it('should fetch post stats and link click records', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_123',
            stats: {
              open_rate: 0.48,
              click_rate: 0.14,
              total_clicks: 120,
              links: [
                {
                  url: 'https://etix.com/tickets/1',
                  clicks: 50,
                  unique_clicks: 45,
                },
              ],
            },
          },
        }),
      });

      const result = await service.getPostStats('post_123');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.beehiiv.com/v2/publications/pub_12345/posts/post_123?expand[]=stats',
        expect.objectContaining({
          method: 'GET',
        }),
      );
      expect(result.id).toBe('post_123');
      expect(result.total_clicks).toBe(120);
      expect(result.links).toHaveLength(1);
    });

    it('preserves genuine numeric 0 values while normalizing missing or null fields to unavailable', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_zero_and_missing',
            stats: {
              recipients_count: 0,
              open_rate: 0,
              click_rate: null,
              total_clicks: 0,
              // unique_clicks omitted
              unsubscribes: 0,
            },
          },
        }),
      });

      const result = await service.getPostStats('post_zero_and_missing');

      expect(result).toEqual({
        id: 'post_zero_and_missing',
        recipients_count: 0,
        open_rate: 0,
        click_rate: 'unavailable',
        total_clicks: 0,
        unique_clicks: 'unavailable',
        unsubscribes: 0,
        links: [],
      });
    });

    it('normalizes empty stats object to unavailable instead of coercing to 0', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_empty_stats',
            stats: {},
          },
        }),
      });

      const result = await service.getPostStats('post_empty_stats');

      expect(result).toEqual({
        id: 'post_empty_stats',
        recipients_count: 'unavailable',
        open_rate: 'unavailable',
        click_rate: 'unavailable',
        total_clicks: 'unavailable',
        unique_clicks: 'unavailable',
        unsubscribes: 'unavailable',
        links: [],
      });
    });

    it('normalizes tier-restricted 403 responses to unavailable for all stats fields', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => 'Forbidden: stats require higher plan tier',
      });

      const result = await service.getPostStats('post_tier_403');

      expect(result).toEqual({
        id: 'post_tier_403',
        recipients_count: 'unavailable',
        open_rate: 'unavailable',
        click_rate: 'unavailable',
        total_clicks: 'unavailable',
        unique_clicks: 'unavailable',
        unsubscribes: 'unavailable',
        links: [],
      });
    });
  });

  describe('listPosts & findLatestConfirmedTuesdayEdition', () => {
    it('lists posts with status, limit, order_by, and direction query params', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            {
              id: 'post_tue_1',
              title: 'EZ Vibes Weekly Top Picks',
              status: 'confirmed',
              publish_date: 1765285200, // Tue Dec 9, 2025 10:00:00 EST
            },
          ],
        }),
      });

      const posts = await service.listPosts({
        status: 'confirmed',
        limit: 10,
        orderBy: 'publish_date',
        direction: 'desc',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.beehiiv.com/v2/publications/pub_12345/posts?status=confirmed&limit=10&order_by=publish_date&direction=desc',
        expect.objectContaining({ method: 'GET' }),
      );
      expect(posts).toHaveLength(1);
      expect(posts[0].id).toBe('post_tue_1');
    });

    it('discovers the most recent confirmed Tuesday Beehiiv edition in America/New_York time', async () => {
      // 2026-12-16 15:00:00 UTC = Wed Dec 16 2026 10:00 EST
      const wednesdayTs = Math.floor(Date.UTC(2026, 11, 16, 15, 0, 0) / 1000);
      // 2026-12-15 15:00:00 UTC = Tue Dec 15 2026 10:00 EST
      const tuesdayTs = Math.floor(Date.UTC(2026, 11, 15, 15, 0, 0) / 1000);
      // 2026-12-08 15:00:00 UTC = Tue Dec 8 2026 10:00 EST
      const olderTuesdayTs = Math.floor(Date.UTC(2026, 11, 8, 15, 0, 0) / 1000);

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            {
              id: 'post_wed_special',
              title: 'Wednesday Bonus',
              status: 'confirmed',
              publish_date: wednesdayTs,
            },
            {
              id: 'post_tue_latest',
              title: 'Tuesday Top Picks',
              status: 'confirmed',
              publish_date: tuesdayTs,
            },
            {
              id: 'post_tue_older',
              title: 'Older Tuesday Top Picks',
              status: 'confirmed',
              publish_date: olderTuesdayTs,
            },
          ],
        }),
      });

      const edition = await service.findLatestConfirmedTuesdayEdition();

      expect(edition?.id).toBe('post_tue_latest');
      expect(edition?.title).toBe('Tuesday Top Picks');
    });

    it('returns null when no confirmed Tuesday edition is present', async () => {
      const fridayTs = Math.floor(Date.UTC(2026, 11, 18, 15, 0, 0) / 1000);
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            {
              id: 'post_fri',
              title: 'Friday Note',
              status: 'confirmed',
              publish_date: fridayTs,
            },
          ],
        }),
      });

      const edition = await service.findLatestConfirmedTuesdayEdition();
      expect(edition).toBeNull();
    });

    it('excludes future scheduled confirmed Tuesday posts after reportingCutoff', async () => {
      const cutoff = new Date(Date.UTC(2026, 11, 16, 12, 0, 0)); // Wed Dec 16 2026 12:00 UTC
      const futureTuesdayTs = Math.floor(
        Date.UTC(2026, 11, 22, 15, 0, 0) / 1000, // Tue Dec 22 2026 (scheduled future)
      );
      const pastTuesdayTs = Math.floor(
        Date.UTC(2026, 11, 15, 15, 0, 0) / 1000, // Tue Dec 15 2026 (already sent)
      );

      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          data: [
            {
              id: 'post_tue_scheduled_future',
              title: 'Future Scheduled Tuesday Top Picks',
              status: 'confirmed',
              publish_date: futureTuesdayTs,
            },
            {
              id: 'post_tue_past',
              title: 'Sent Tuesday Top Picks',
              status: 'confirmed',
              publish_date: pastTuesdayTs,
            },
          ],
        }),
      });

      const edition = await service.findLatestConfirmedTuesdayEdition(
        undefined,
        cutoff,
      );

      expect(edition?.id).toBe('post_tue_past');
      expect(edition?.title).toBe('Sent Tuesday Top Picks');
    });
  });

  describe('subscribeEmail', () => {
    it('subscribes email to Beehiiv v2 subscriptions endpoint when credentials are configured', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ data: { id: 'sub_123', status: 'active' } }),
      });

      const result = await service.subscribeEmail({
        email: ' Fan@Example.com ',
        utmSource: 'nido_concert_detail',
        utmCampaign: 'weekly_top_picks',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.beehiiv.com/v2/publications/pub_12345/subscriptions',
        expect.objectContaining({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer test-beehiiv-key',
          },
        }),
      );
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body).toEqual({
        email: 'fan@example.com',
        reactivate_existing: true,
        send_welcome_email: true,
        utm_source: 'nido_concert_detail',
        utm_medium: 'organic',
        utm_campaign: 'weekly_top_picks',
      });
      expect(result).toEqual({
        subscribed: true,
        status: 'active',
        subscriptionId: 'sub_123',
      });
    });

    it('rejects with InternalServerErrorException if Beehiiv 200 response is missing a confirmed subscription ID', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ data: {} }),
      });

      await expect(
        service.subscribeEmail({
          email: 'fan@example.com',
        }),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it('rejects with ServiceUnavailableException when Beehiiv credentials are missing so unpersisted signups are never confirmed', async () => {
      mockConfigService.get.mockReturnValue(null);

      await expect(
        service.subscribeEmail({
          email: 'local@example.com',
        }),
      ).rejects.toThrow(ServiceUnavailableException);

      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('upsertSundayDraft & updateDraft (OPS-5 safe upsert + edit guard)', () => {
    it.each([null, 'post_existing'])(
      'checks claim ownership immediately before writing (%s)',
      async (existingPostId) => {
        jest.spyOn(service, 'listPosts').mockResolvedValue([]);
        jest.spyOn(service, 'getPost').mockResolvedValue({
          id: 'post_existing',
          title: 'draft',
          status: 'draft',
          updated_at: '2026-04-19T12:00:00.000Z',
        });
        const beforeWrite = jest.fn(async () => {
          throw new Error('Draft staging claim expired or was replaced.');
        });
        await expect(
          service.upsertSundayDraft({
            windowKey: '2026-04-21',
            title: '[SUNDAY DRAFT] Apr 21',
            htmlContent: 'draft',
            existingPostId,
            draftStagedAt: '2026-04-19T12:00:00.000Z',
            beforeWrite,
          }),
        ).rejects.toThrow('claim expired');
        expect(beforeWrite).toHaveBeenCalledTimes(1);
        expect(mockFetch).not.toHaveBeenCalled();
      },
    );

    it('fails closed when duplicate recovery is unavailable', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network unavailable'));
      await expect(
        service.upsertSundayDraft({
          windowKey: '2026-04-21',
          title: '[SUNDAY DRAFT] Apr 21',
          htmlContent: 'draft',
        }),
      ).rejects.toThrow('Cannot safely recover');
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][1].method).toBe('GET');
    });

    it('never repeats POST after a previous create request has an unknown outcome, even with forceOverwrite', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: [] }),
      });
      await expect(
        service.upsertSundayDraft({
          windowKey: '2026-04-21',
          title: '[SUNDAY DRAFT] Apr 21',
          htmlContent: 'draft',
          createAttemptedAt: new Date(),
          forceOverwrite: true,
        }),
      ).rejects.toThrow('unknown outcome');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('records create intent before POST and passes cancellation to the request', async () => {
      const controller = new AbortController();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: [] }),
      });
      const beforeCreate = jest.fn(async () => {
        controller.abort(new Error('Timed out'));
      });
      await expect(
        service.upsertSundayDraft({
          windowKey: '2026-04-21',
          title: '[SUNDAY DRAFT] Apr 21',
          htmlContent: 'draft',
          signal: controller.signal,
          beforeCreate,
        }),
      ).rejects.toThrow('Timed out');
      expect(beforeCreate).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][1].signal).toBe(controller.signal);
    });

    it('POSTs once when existingPostId is absent, uses v2 email_settings keys, omits blocks, and captures remote baseline', async () => {
      const serverUpdatedAt = '2026-04-19T12:00:00.000Z';
      const templateWrappedHtml =
        '<div class="beehiiv-tpl"><h1>Draft</h1></div>';

      // 1. listPosts duplicate-recovery check -> empty
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: [] }),
        })
        // 2. POST createDraftFromHtml
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_sunday_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
              status: 'draft',
              updated_at: serverUpdatedAt,
            },
          }),
        })
        // 3. Readback getPost for template-wrapped content.free.web
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_sunday_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
              status: 'draft',
              updated_at: serverUpdatedAt,
              content: { free: { web: templateWrappedHtml } },
            },
          }),
        });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
        subjectLine: 'EZ Vibes Top Picks: Apr 21 - Apr 28',
        previewText: '12 approved NC shows this week',
        htmlContent: '<h1>Draft</h1>',
      });

      expect(res.action).toBe('created');
      expect(res.postId).toBe('post_sunday_1');
      expect(res.stagedAt).toBe(serverUpdatedAt);
      expect(res.remoteContentHash).toBe(
        service.computeRemoteDraftSnapshotHash({
          title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
          content: { free: { web: templateWrappedHtml } },
        }),
      );
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockFetch.mock.calls[1][1].method).toBe('POST');
      const sentBody = JSON.parse(mockFetch.mock.calls[1][1].body);
      expect(sentBody.status).toBe('draft');
      expect(sentBody.body_content).toBe('<h1>Draft</h1>');
      expect(sentBody.blocks).toBeUndefined();
      expect(sentBody.email_settings).toEqual({
        email_subject_line: 'EZ Vibes Top Picks: Apr 21 - Apr 28',
        email_preview_text: '12 approved NC shows this week',
      });
    });

    it('recovers an existing [SUNDAY DRAFT] matching title when existingPostId is null instead of creating a duplicate', async () => {
      const templateHtml = '<div class="tpl"><h1>Old</h1></div>';
      const stagedAt = '2026-04-19T12:00:00.000Z';

      // 1. listPosts finds matching [SUNDAY DRAFT]
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: [
              {
                id: 'post_existing_dup',
                title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
                status: 'draft',
              },
            ],
          }),
        })
        // 2. getPost inspects recovered draft -> fails closed since no baseline yet
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_existing_dup',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
              status: 'draft',
              updated_at: stagedAt,
              content: { free: { web: templateHtml } },
            },
          }),
        });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
        htmlContent: '<h1>New</h1>',
      });

      expect(res.action).toBe('conflict_external_edit');
      expect(res.postId).toBe('post_existing_dup');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('refuses to mutate a confirmed/published Beehiiv post without calling PATCH', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_published_1',
            title: 'Already Sent',
            status: 'confirmed',
          },
        }),
      });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_published_1',
        forceOverwrite: true,
        title: '[SUNDAY DRAFT] Updated',
        htmlContent: '<h1>Updated</h1>',
      });

      expect(res.action).toBe('refused_confirmed');
      expect(res.refusedConfirmed).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][1].method).toBe('GET');
    });

    it('allows PATCH without false conflict when template-wrapped content.free.web matches stagedRemoteContentHash', async () => {
      const stagedAt = '2026-04-19T12:00:00.000Z';
      const templateWrappedHtml =
        '<section class="beehiiv-wrapper"><h1>Draft</h1></section>';
      const remoteHash = service.computeRemoteDraftSnapshotHash({
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
        content: { free: { web: templateWrappedHtml } },
      });
      const updatedTemplateHtml =
        '<section class="beehiiv-wrapper"><h1>Refreshed</h1></section>';

      mockFetch
        // 1. getPost inspection
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_sunday_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
              status: 'draft',
              updated_at: stagedAt,
              content: { free: { web: templateWrappedHtml } },
            },
          }),
        })
        // 2. PATCH updateDraft
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_sunday_1',
              title: '[SUNDAY DRAFT] Monday Refresh',
              status: 'draft',
              updated_at: '2026-04-20T12:00:00.000Z',
              content: { free: { web: updatedTemplateHtml } },
            },
          }),
        });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_sunday_1',
        draftStagedAt: stagedAt,
        lastStagedRemoteContentHash: remoteHash,
        title: '[SUNDAY DRAFT] Monday Refresh',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(res.action).toBe('updated');
      expect(res.conflict).toBe(false);
      expect(res.remoteContentHash).toBe(
        service.computeRemoteDraftSnapshotHash({
          title: '[SUNDAY DRAFT] Monday Refresh',
          content: { free: { web: updatedTemplateHtml } },
        }),
      );
      expect(mockFetch.mock.calls[1][1].method).toBe('PATCH');
    });

    it('detects conflict when content.free.web was modified externally in Beehiiv', async () => {
      const stagedAt = '2026-04-19T12:00:00.000Z';
      const originalHash = service.computeContentHash('<div>Original</div>');

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_sunday_1',
            title: '[SUNDAY DRAFT] Edited',
            status: 'draft',
            updated_at: stagedAt,
            content: { free: { web: '<div>Camille edited copy</div>' } },
          },
        }),
      });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_sunday_1',
        draftStagedAt: stagedAt,
        lastStagedRemoteContentHash: originalHash,
        title: '[SUNDAY DRAFT] Monday Refresh',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(res.action).toBe('conflict_external_edit');
      expect(res.conflict).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('detects conflict when ISO-8601 updated_at is newer than draftStagedAt', async () => {
      const stagedAt = '2026-04-19T12:00:00.000Z';

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_sunday_1',
            title: '[SUNDAY DRAFT] Edited',
            status: 'draft',
            updated_at: '2026-04-20T09:15:00.000Z',
          },
        }),
      });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_sunday_1',
        draftStagedAt: stagedAt,
        title: '[SUNDAY DRAFT] Monday Refresh',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(res.action).toBe('conflict_external_edit');
      expect(res.conflict).toBe(true);
      expect(res.externalUpdatedAt).toBe('2026-04-20T09:15:00.000Z');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('fails closed when existing draft has neither updated_at nor remote hash baseline', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_sunday_no_meta',
            title: '[SUNDAY DRAFT] No Metadata',
            status: 'draft',
          },
        }),
      });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_sunday_no_meta',
        title: '[SUNDAY DRAFT] Monday Refresh',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(res.action).toBe('conflict_external_edit');
      expect(res.conflict).toBe(true);
      expect(res.message).toMatch(/baseline|forceOverwrite/i);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('blocks silent overwrite when Beehiiv draft was edited externally, and PATCHes with v2 email_settings & URL encoding when forceOverwrite is true', async () => {
      const stagedAt = new Date('2026-04-19T12:00:00.000Z');
      const externalUpdatedSec = Math.floor(
        new Date('2026-04-20T09:00:00.000Z').getTime() / 1000,
      );

      // First attempt without forceOverwrite -> conflict, no PATCH
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post/sunday 1',
            title: '[SUNDAY DRAFT] Edited by Camille',
            status: 'draft',
            updated_at: externalUpdatedSec,
          },
        }),
      });

      const conflict = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post/sunday 1',
        draftStagedAt: stagedAt,
        title: '[SUNDAY DRAFT] Monday Refresh',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(conflict.action).toBe('conflict_external_edit');
      expect(conflict.conflict).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toContain(
        '/posts/post%2Fsunday%201?expand[]=free_web_content',
      );

      // Second attempt with forceOverwrite: true -> GET then PATCH (response includes updated_at + content so no extra readback needed)
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post/sunday 1',
              title: '[SUNDAY DRAFT] Edited by Camille',
              status: 'draft',
              updated_at: externalUpdatedSec,
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post/sunday 1',
              title: '[SUNDAY DRAFT] Monday Refresh',
              status: 'draft',
              updated_at: '2026-04-20T12:00:00.000Z',
              content: { free: { web: '<div><h1>Refreshed</h1></div>' } },
            },
          }),
        });

      const updated = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post/sunday 1',
        draftStagedAt: stagedAt,
        forceOverwrite: true,
        title: '[SUNDAY DRAFT] Monday Refresh',
        subjectLine: 'Updated Subject',
        previewText: 'Updated Preview',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(updated.action).toBe('updated');
      expect(updated.conflict).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockFetch.mock.calls[2][0]).toBe(
        'https://api.beehiiv.com/v2/publications/pub_12345/posts/post%2Fsunday%201',
      );
      expect(mockFetch.mock.calls[2][1].method).toBe('PATCH');
      const patchBody = JSON.parse(mockFetch.mock.calls[2][1].body);
      expect('status' in patchBody).toBe(false);
      expect(patchBody.status).toBeUndefined();
      expect(patchBody.body_content).toBe('<h1>Refreshed</h1>');
      expect(patchBody.blocks).toBeUndefined();
      expect(patchBody.email_settings).toEqual({
        email_subject_line: 'Updated Subject',
        email_preview_text: 'Updated Preview',
      });
    });

    it('captures remote snapshot hash via bounded readback when live Beehiiv omits updated_at, allows unedited repeat PATCH, and blocks body/metadata edits (#279)', async () => {
      service.setReadbackRetryDelaysMsForTesting([0, 0]);
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'BEEHIIV_API_KEY') return 'test-beehiiv-key';
        if (key === 'BEEHIIV_PUBLICATION_ID') return 'pub_12345';
        // Explicitly unconfigured so no stale template is attached
        return null;
      });

      // Representative redacted live Beehiiv POST /posts response (no updated_at, no content.free.web yet)
      const livePostCreateFixture = {
        id: 'post_live_279',
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Dec 29 – Jan 5',
        subtitle: null,
        subject_line: 'EZ Vibes Top Picks: Dec 29 – Jan 5',
        preview_text: '6 approved NC shows for Dec 29 – Jan 5',
        status: 'draft',
        created: 1798459200,
        web_url: 'https://ezvibes.beehiiv.com/p/sunday-draft-dec-29',
      };

      const renderedBodyHtml =
        '<div id="content-blocks"><h1>EZ Vibes Top Picks</h1><p>Dr. Bacon at The Pour House</p></div>';

      // Representative redacted live Beehiiv GET /posts/{id}?expand[]=free_web_content (NO updated_at)
      const liveGetPostFixture = {
        ...livePostCreateFixture,
        content: {
          free: {
            web: renderedBodyHtml,
          },
        },
      };

      // 1) Initial create: listPosts -> POST -> getPost (initially empty web) -> retry getPost (populated web)
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: livePostCreateFixture }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: { ...livePostCreateFixture, content: { free: { web: '' } } },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: liveGetPostFixture }),
        });

      const created = await service.upsertSundayDraft({
        windowKey: '2026-12-29',
        title: livePostCreateFixture.title,
        subjectLine: livePostCreateFixture.subject_line,
        previewText: livePostCreateFixture.preview_text,
        htmlContent:
          '<h1>EZ Vibes Top Picks</h1><p>Dr. Bacon at The Pour House</p>',
      });

      expect(created.action).toBe('created');
      expect(created.postId).toBe('post_live_279');
      expect(created.remoteContentHash).toBe(
        service.computeRemoteDraftSnapshotHash(liveGetPostFixture),
      );
      expect(created.stagedAt).toBe(new Date(1798459200 * 1000).toISOString());
      // Verify POST omitted stale default template
      const createPayload = JSON.parse(mockFetch.mock.calls[1][1].body);
      expect(createPayload.post_template_id).toBeUndefined();

      // 2) Unedited repeat upsertSundayDraft (forceOverwrite: false, NO updated_at) -> matches snapshot & PATCHes cleanly
      const refreshedRenderedHtml =
        '<div id="content-blocks"><h1>EZ Vibes Top Picks</h1><p>Dr. Bacon + Yarn</p></div>';
      const livePatchFixture = {
        ...livePostCreateFixture,
        content: { free: { web: refreshedRenderedHtml } },
      };

      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: liveGetPostFixture }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: livePatchFixture }),
        })
        // Single readback check because PATCH response omitted updated_at
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ data: livePatchFixture }),
        });

      const updated = await service.upsertSundayDraft({
        windowKey: '2026-12-29',
        existingPostId: 'post_live_279',
        draftStagedAt: created.stagedAt,
        lastStagedRemoteContentHash: created.remoteContentHash,
        forceOverwrite: false,
        title: livePostCreateFixture.title,
        subjectLine: livePostCreateFixture.subject_line,
        previewText: livePostCreateFixture.preview_text,
        htmlContent: '<h1>EZ Vibes Top Picks</h1><p>Dr. Bacon + Yarn</p>',
      });

      expect(updated.action).toBe('updated');
      expect(updated.conflict).toBe(false);
      expect(updated.postId).toBe('post_live_279');
      expect(updated.remoteContentHash).toBe(
        service.computeRemoteDraftSnapshotHash(livePatchFixture),
      );
      expect(mockFetch.mock.calls[5][1].method).toBe('PATCH');

      // 3) Real manual body edit in Beehiiv (still NO updated_at) -> blocked
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            ...livePatchFixture,
            content: {
              free: {
                web: '<div id="content-blocks"><h1>EZ Vibes Top Picks</h1><p>Camille custom intro</p></div>',
              },
            },
          },
        }),
      });

      const bodyConflict = await service.upsertSundayDraft({
        windowKey: '2026-12-29',
        existingPostId: 'post_live_279',
        draftStagedAt: updated.stagedAt,
        lastStagedRemoteContentHash: updated.remoteContentHash,
        forceOverwrite: false,
        title: livePostCreateFixture.title,
        htmlContent: '<h1>Refreshed again</h1>',
      });

      expect(bodyConflict.action).toBe('conflict_external_edit');
      expect(bodyConflict.conflict).toBe(true);

      // 4) Real manual metadata edit (subject_line changed in Beehiiv, identical body HTML, NO updated_at) -> blocked
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            ...livePatchFixture,
            subject_line: 'Evan Hand-Crafted Subject Line',
          },
        }),
      });

      const metadataConflict = await service.upsertSundayDraft({
        windowKey: '2026-12-29',
        existingPostId: 'post_live_279',
        draftStagedAt: updated.stagedAt,
        lastStagedRemoteContentHash: updated.remoteContentHash,
        forceOverwrite: false,
        title: livePostCreateFixture.title,
        htmlContent: '<h1>Refreshed again</h1>',
      });

      expect(metadataConflict.action).toBe('conflict_external_edit');
      expect(metadataConflict.conflict).toBe(true);

      // 5) Missing baseline (empty content.free.web and NO updated_at) -> still fails closed
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            ...livePostCreateFixture,
            content: { free: { web: '' } },
          },
        }),
      });

      const missingBaselineConflict = await service.upsertSundayDraft({
        windowKey: '2026-12-29',
        existingPostId: 'post_live_279',
        draftStagedAt: updated.stagedAt,
        lastStagedRemoteContentHash: updated.remoteContentHash,
        forceOverwrite: false,
        title: livePostCreateFixture.title,
        htmlContent: '<h1>Refreshed again</h1>',
      });

      expect(missingBaselineConflict.action).toBe('conflict_external_edit');
      expect(missingBaselineConflict.conflict).toBe(true);
    });

    it('prefers readback.updated_at over fallback post.created on PATCH when PATCH omits updated_at (#279)', async () => {
      service.setReadbackRetryDelaysMsForTesting([0, 0]);
      const sundayCreatedSec = Math.floor(
        Date.parse('2026-04-19T12:00:00.000Z') / 1000,
      );
      const mondayUpdatedIso = '2026-04-20T14:30:00.000Z';
      const initialBody = '<div><h1>Sunday Draft</h1></div>';
      const refreshedBody = '<div><h1>Monday Refresh</h1></div>';
      const initialHash = service.computeRemoteDraftSnapshotHash({
        title: '[SUNDAY DRAFT] Apr 21',
        content: { free: { web: initialBody } },
      });

      mockFetch
        // 1. Pre-PATCH getPost inspection
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_patch_ts_1',
              title: '[SUNDAY DRAFT] Apr 21',
              status: 'draft',
              created: sundayCreatedSec,
              content: { free: { web: initialBody } },
            },
          }),
        })
        // 2. PATCH returns created: Sunday and content.free.web, but omits updated_at
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_patch_ts_1',
              title: '[SUNDAY DRAFT] Apr 21',
              status: 'draft',
              created: sundayCreatedSec,
              content: { free: { web: refreshedBody } },
            },
          }),
        })
        // 3. Readback getPost returns Monday updated_at
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_patch_ts_1',
              title: '[SUNDAY DRAFT] Apr 21',
              status: 'draft',
              created: sundayCreatedSec,
              updated_at: mondayUpdatedIso,
              content: { free: { web: refreshedBody } },
            },
          }),
        });

      const res = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_patch_ts_1',
        draftStagedAt: '2026-04-19T12:00:00.000Z',
        lastStagedRemoteContentHash: initialHash,
        title: '[SUNDAY DRAFT] Apr 21',
        htmlContent: '<h1>Monday Refresh</h1>',
      });

      expect(res.action).toBe('updated');
      expect(res.stagedAt).toBe(mondayUpdatedIso);
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it('omits status from updateDraft PATCH payload to satisfy Beehiiv API v2 status-transition rules', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_patch_no_status',
            title: '[SUNDAY DRAFT] Clean Patch',
            status: 'draft',
          },
        }),
      });

      const result = await service.updateDraft('post_patch_no_status', {
        title: '[SUNDAY DRAFT] Clean Patch',
        htmlContent: '<h1>Clean Patch</h1>',
        subjectLine: 'Subject',
        previewText: 'Preview',
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][1].method).toBe('PATCH');
      const patchBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect('status' in patchBody).toBe(false);
      expect(patchBody.status).toBeUndefined();
      expect(patchBody.title).toBe('[SUNDAY DRAFT] Clean Patch');
      expect(patchBody.body_content).toBe('<h1>Clean Patch</h1>');
      expect(result.id).toBe('post_patch_no_status');
      expect(result.status).toBe('draft');
    });

    it('supports full upsertSundayDraft lifecycle: create -> unedited PATCH -> manual edit conflict -> forceOverwrite PATCH (no status on PATCH) and keeps confirmed posts immutable', async () => {
      service.setReadbackRetryDelaysMsForTesting([0, 0]);
      const createdAtSec = Math.floor(
        Date.parse('2027-01-17T12:00:00.000Z') / 1000,
      );
      const initialWebHtml = '<div><h1>V1 Draft</h1></div>';
      const v2WebHtml = '<div><h1>V2 Unedited Refresh</h1></div>';
      const manualWebHtml = '<div><h1>Camille Manual Edit</h1></div>';
      const v3WebHtml = '<div><h1>V3 Forced Overwrite</h1></div>';

      // Step 1: Create (POST includes status: 'draft')
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_lifecycle_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
              status: 'draft',
              created: createdAtSec,
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_lifecycle_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
              status: 'draft',
              created: createdAtSec,
              content: { free: { web: initialWebHtml } },
            },
          }),
        });

      const step1 = await service.upsertSundayDraft({
        windowKey: '2027-01-19',
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
        htmlContent: '<h1>V1 Draft</h1>',
      });
      expect(step1.action).toBe('created');
      expect(step1.postId).toBe('post_lifecycle_1');
      expect(JSON.parse(mockFetch.mock.calls[1][1].body).status).toBe('draft');

      // Step 2: Unedited repeat PATCH -> action: 'updated', NO status property in PATCH payload
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_lifecycle_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
              status: 'draft',
              created: createdAtSec,
              content: { free: { web: initialWebHtml } },
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_lifecycle_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
              status: 'draft',
              created: createdAtSec,
              content: { free: { web: v2WebHtml } },
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_lifecycle_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
              status: 'draft',
              created: createdAtSec,
              content: { free: { web: v2WebHtml } },
            },
          }),
        });

      const step2 = await service.upsertSundayDraft({
        windowKey: '2027-01-19',
        existingPostId: step1.postId,
        draftStagedAt: step1.stagedAt,
        lastStagedRemoteContentHash: step1.remoteContentHash,
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
        htmlContent: '<h1>V2 Unedited Refresh</h1>',
      });
      expect(step2.action).toBe('updated');
      expect(step2.conflict).toBe(false);
      const step2PatchCall = mockFetch.mock.calls[4][1];
      expect(step2PatchCall.method).toBe('PATCH');
      const step2PatchBody = JSON.parse(step2PatchCall.body);
      expect('status' in step2PatchBody).toBe(false);
      expect(step2PatchBody.status).toBeUndefined();

      // Step 3: Manual edit in Beehiiv -> conflict_external_edit (no PATCH issued)
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_lifecycle_1',
            title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
            status: 'draft',
            created: createdAtSec,
            content: { free: { web: manualWebHtml } },
          },
        }),
      });

      const step3 = await service.upsertSundayDraft({
        windowKey: '2027-01-19',
        existingPostId: step2.postId,
        draftStagedAt: step2.stagedAt,
        lastStagedRemoteContentHash: step2.remoteContentHash,
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
        htmlContent: '<h1>V3 Forced Overwrite</h1>',
      });
      expect(step3.action).toBe('conflict_external_edit');
      expect(step3.conflict).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(7);

      // Step 4: forceOverwrite: true -> PATCHes cleanly, refreshes baseline, NO status in PATCH payload
      const expectedV3RemoteHash = service.computeRemoteDraftSnapshotHash({
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
        content: { free: { web: v3WebHtml } },
      });
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_lifecycle_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
              status: 'draft',
              created: createdAtSec,
              content: { free: { web: manualWebHtml } },
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_lifecycle_1',
              title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
              status: 'draft',
              updated_at: '2027-01-18T14:00:00.000Z',
              content: { free: { web: v3WebHtml } },
            },
          }),
        });

      const step4 = await service.upsertSundayDraft({
        windowKey: '2027-01-19',
        existingPostId: step2.postId,
        draftStagedAt: step2.stagedAt,
        lastStagedRemoteContentHash: step2.remoteContentHash,
        forceOverwrite: true,
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
        htmlContent: '<h1>V3 Forced Overwrite</h1>',
      });
      expect(step4.action).toBe('updated');
      expect(step4.conflict).toBe(false);
      expect(step4.remoteContentHash).toBe(expectedV3RemoteHash);
      expect(step4.stagedAt).toBe('2027-01-18T14:00:00.000Z');
      const step4PatchCall = mockFetch.mock.calls[8][1];
      expect(step4PatchCall.method).toBe('PATCH');
      const step4PatchBody = JSON.parse(step4PatchCall.body);
      expect('status' in step4PatchBody).toBe(false);
      expect(step4PatchBody.status).toBeUndefined();

      // Step 5: Once confirmed/published, even forceOverwrite: true refuses without calling PATCH
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_lifecycle_1',
            title: '[SUNDAY DRAFT] EZ Vibes Top Picks: Jan 19 – Jan 26',
            status: 'confirmed',
          },
        }),
      });

      const step5 = await service.upsertSundayDraft({
        windowKey: '2027-01-19',
        existingPostId: step4.postId,
        draftStagedAt: step4.stagedAt,
        lastStagedRemoteContentHash: step4.remoteContentHash,
        forceOverwrite: true,
        title: '[SUNDAY DRAFT] Should Never Patch Confirmed',
        htmlContent: '<h1>Should Never Patch</h1>',
      });
      expect(step5.action).toBe('refused_confirmed');
      expect(step5.refusedConfirmed).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(10);
      expect(mockFetch.mock.calls[9][1].method).toBe('GET');
    });
  });

  describe('NewsletterController.subscribe abuse protection', () => {
    it('rejects honeypot bot submissions and rate-limits repeated attempts from the same IP', async () => {
      const mockSubscribe = jest.fn().mockResolvedValue({
        subscribed: true,
        status: 'active',
        subscriptionId: 'sub_123',
      });
      const controller = new NewsletterController(
        {} as any,
        { subscribeEmail: mockSubscribe } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      await expect(
        controller.subscribe(
          { email: 'bot@example.com', website: 'https://spam.invalid' },
          { ip: '203.0.113.10' } as any,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockSubscribe).not.toHaveBeenCalled();

      for (let i = 0; i < 5; i += 1) {
        await controller.subscribe({ email: `fan${i}@example.com` }, {
          ip: '203.0.113.55',
        } as any);
      }
      expect(mockSubscribe).toHaveBeenCalledTimes(5);

      await expect(
        controller.subscribe({ email: 'fan6@example.com' }, {
          ip: '203.0.113.55',
        } as any),
      ).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });

      controller.resetSubscribeRateLimits();
    });
  });
});
