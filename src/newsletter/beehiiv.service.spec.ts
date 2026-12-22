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

    it('should send POST request to Beehiiv v2 publications endpoint with html block format', async () => {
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
        blocks: [
          {
            type: 'html',
            html: '<h1>Weekly Top Picks</h1><p>Check out Papadosio live!</p>',
          },
        ],
      });

      expect(result.id).toBe('post_beehiiv_abc123');
      expect(result.edit_url).toBe(
        'https://app.beehiiv.com/posts/beehiiv_abc123/edit',
      );
      expect(result.status).toBe('draft');
    });

    it('should send custom modular blocks when params.blocks is provided', async () => {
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
        { type: 'html', html: '<p>Top Picks content</p>' },
      ];

      const result = await service.createDraftFromHtml({
        title: 'Modular Draft',
        htmlContent: '<p>Top Picks content</p>',
        blocks: customBlocks,
      });

      const fetchCallArgs = mockFetch.mock.calls[0][1];
      const parsedBody = JSON.parse(fetchCallArgs.body);
      expect(parsedBody.blocks).toEqual(customBlocks);
      expect(result.id).toBe('post_beehiiv_mod123');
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
    it('POSTs once when existingPostId is absent and overrides subject_line / preview_text', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_sunday_1',
            title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
            status: 'draft',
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
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][1].method).toBe('POST');
      const sentBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(sentBody.status).toBe('draft');
      expect(sentBody.email_settings).toEqual({
        subject_line: 'EZ Vibes Top Picks: Apr 21 - Apr 28',
        preview_text: '12 approved NC shows this week',
      });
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

    it('blocks silent overwrite when Beehiiv draft was edited externally, and PATCHes when forceOverwrite is true', async () => {
      const stagedAt = new Date('2026-04-19T12:00:00.000Z');
      const externalUpdatedSec = Math.floor(
        new Date('2026-04-20T09:00:00.000Z').getTime() / 1000,
      );

      // First attempt without forceOverwrite -> conflict, no PATCH
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            id: 'post_sunday_1',
            title: '[SUNDAY DRAFT] Edited by Camille',
            status: 'draft',
            updated_at: externalUpdatedSec,
          },
        }),
      });

      const conflict = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_sunday_1',
        draftStagedAt: stagedAt,
        title: '[SUNDAY DRAFT] Monday Refresh',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(conflict.action).toBe('conflict_external_edit');
      expect(conflict.conflict).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Second attempt with forceOverwrite: true -> GET then PATCH
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            data: {
              id: 'post_sunday_1',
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
              id: 'post_sunday_1',
              title: '[SUNDAY DRAFT] Monday Refresh',
              status: 'draft',
            },
          }),
        });

      const updated = await service.upsertSundayDraft({
        windowKey: '2026-04-21',
        existingPostId: 'post_sunday_1',
        draftStagedAt: stagedAt,
        forceOverwrite: true,
        title: '[SUNDAY DRAFT] Monday Refresh',
        subjectLine: 'Updated Subject',
        htmlContent: '<h1>Refreshed</h1>',
      });

      expect(updated.action).toBe('updated');
      expect(updated.conflict).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockFetch.mock.calls[2][1].method).toBe('PATCH');
      const patchBody = JSON.parse(mockFetch.mock.calls[2][1].body);
      expect(patchBody.status).toBe('draft');
      expect(patchBody.email_settings).toEqual({
        subject_line: 'Updated Subject',
      });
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
