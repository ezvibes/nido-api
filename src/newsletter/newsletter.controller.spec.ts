import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NewsletterController } from './newsletter.controller';
import { NewsletterService } from './newsletter.service';
import { BeehiivService } from './beehiiv.service';
import { NewsletterDistributionAuditorService } from './newsletter-distribution-auditor.service';
import { NewsletterLineupHarvesterService } from './newsletter-lineup-harvester.service';
import { NewsletterFeedbackLoopService } from './newsletter-feedback-loop.service';
import { WeeklyContentBriefService } from './weekly-content-brief.service';
import { SocialConceptGeneratorService } from './social-concept-generator.service';
import { EditorialPreferencesService } from './editorial-preferences.service';
import {
  SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
  SundayCatalogIntelligenceWorkflowService,
} from './sunday-catalog-intelligence.workflow';
import { getUpcomingTuesdayWindowKey } from './newsletter-window.util';
import { WorkflowRunnerService } from '../apis/agents/workflow-runner.service';
import { WorkflowTasksDispatcherService } from '../apis/agents/workflow-tasks-dispatcher.service';
import type { AuthenticatedRequest } from '../auth/interfaces/caller-principal.interface';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth/auth.service';

describe('NewsletterController', () => {
  let controller: NewsletterController;

  const mockNewsletterService = {
    generateNewsletter: jest.fn(),
    previewNewsletterSources: jest.fn(),
    convertMarkdownToHtml: jest.fn((text: string) => text),
  };

  const mockBeehiivService = {
    createDraftFromHtml: jest.fn(),
    getPost: jest.fn(),
    getPostStats: jest.fn(),
  };

  const mockAuditorService = {
    auditDistribution: jest.fn(),
  };

  const mockHarvesterService = {
    extractSupportActs: jest.fn(),
    parseFestivalLineup: jest.fn(),
    processDiscoveredArtists: jest.fn(),
  };

  const mockFeedbackService = {
    diffDraftVsPublished: jest.fn(),
    calculateEngagementAffinities: jest.fn(),
  };

  const mockWeeklyContentBriefService = {
    generateBrief: jest.fn(),
    formatAsMarkdown: jest.fn(),
  };

  const mockSocialConceptGeneratorService = {
    generateWeeklyConcepts: jest.fn(),
    generateFromBrief: jest.fn(),
    formatAsMarkdown: jest.fn(),
  };

  const mockAuthService = {
    verifyIdToken: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn(),
  };

  const mockEditorialPreferencesService = {
    getPreferences: jest.fn(),
    getWeeklyNotesForWindow: jest.fn(),
    upsertPreferences: jest.fn(),
  };

  const mockSundayWorkflowService = {
    runDeltaRefresh: jest.fn(),
  };

  const mockWorkflowRunner = {
    startOrDeduplicateRun: jest.fn(),
  };

  const mockWorkflowTasksDispatcher = {
    assertConfigured: jest.fn(),
    dispatchRun: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [NewsletterController],
      providers: [
        {
          provide: NewsletterService,
          useValue: mockNewsletterService,
        },
        {
          provide: BeehiivService,
          useValue: mockBeehiivService,
        },
        {
          provide: NewsletterDistributionAuditorService,
          useValue: mockAuditorService,
        },
        {
          provide: NewsletterLineupHarvesterService,
          useValue: mockHarvesterService,
        },
        {
          provide: NewsletterFeedbackLoopService,
          useValue: mockFeedbackService,
        },
        {
          provide: WeeklyContentBriefService,
          useValue: mockWeeklyContentBriefService,
        },
        {
          provide: SocialConceptGeneratorService,
          useValue: mockSocialConceptGeneratorService,
        },
        {
          provide: EditorialPreferencesService,
          useValue: mockEditorialPreferencesService,
        },
        {
          provide: SundayCatalogIntelligenceWorkflowService,
          useValue: mockSundayWorkflowService,
        },
        {
          provide: WorkflowRunnerService,
          useValue: mockWorkflowRunner,
        },
        {
          provide: WorkflowTasksDispatcherService,
          useValue: mockWorkflowTasksDispatcher,
        },
        {
          provide: AuthService,
          useValue: mockAuthService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    controller = module.get<NewsletterController>(NewsletterController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('generateWeekly', () => {
    it('should delegate generation to NewsletterService', async () => {
      const dto = { editionType: 'weekly' as any };
      const mockResult = {
        newsletterDraft: '# Draft',
        concertsCount: 5,
      };

      mockNewsletterService.generateNewsletter.mockResolvedValue(mockResult);

      const result = await controller.generateWeekly(dto);

      expect(mockNewsletterService.generateNewsletter).toHaveBeenCalledWith(
        dto,
      );
      expect(result).toEqual(mockResult);
    });
  });

  describe('previewSources', () => {
    it('should delegate source preview to NewsletterService', async () => {
      const dto = { editionType: 'weekly' as any };
      const mockResult = {
        dateRangeLabel: 'Tuesday, Sep 8 - Sunday, Sep 13, 2026',
        concerts: [],
        calendarEvents: [],
        concertsCount: 0,
        calendarEventsCount: 0,
        totalCount: 0,
      };

      mockNewsletterService.previewNewsletterSources.mockResolvedValue(
        mockResult,
      );

      const result = await controller.previewSources(dto);

      expect(
        mockNewsletterService.previewNewsletterSources,
      ).toHaveBeenCalledWith(dto);
      expect(result).toEqual(mockResult);
    });
  });

  describe('pushBeehiivDraft', () => {
    it('should delegate draft creation to BeehiivService', async () => {
      const dto = {
        title: 'EZ Vibes Top Picks',
        htmlContent: '<p>HTML content</p>',
        postTemplateId: 'tpl_123',
      };

      const mockBeehiivResult = {
        id: 'post_123',
        title: 'EZ Vibes Top Picks',
        status: 'draft',
      };

      mockBeehiivService.createDraftFromHtml.mockResolvedValue(
        mockBeehiivResult,
      );

      const result = await controller.pushBeehiivDraft(dto);

      expect(mockBeehiivService.createDraftFromHtml).toHaveBeenCalledWith({
        title: dto.title,
        htmlContent: dto.htmlContent,
        postTemplateId: dto.postTemplateId,
        publicationId: undefined,
      });
      expect(result).toEqual(mockBeehiivResult);
    });
  });

  describe('previewSources', () => {
    it('should call service previewNewsletterSources method', async () => {
      const dto = {
        startDate: '2026-08-11T00:00:00Z',
        endDate: '2026-08-16T23:59:59Z',
      };

      const expectedResponse = {
        dateRangeLabel: 'Tuesday, Aug 11 - Sunday, Aug 16, 2026',
        concerts: [],
        calendarEvents: [],
        concertsCount: 0,
        calendarEventsCount: 0,
        totalCount: 0,
      };

      mockNewsletterService.previewNewsletterSources.mockResolvedValue(
        expectedResponse,
      );

      const result = await controller.previewSources(dto);

      expect(
        mockNewsletterService.previewNewsletterSources,
      ).toHaveBeenCalledWith(dto);
      expect(result).toEqual(expectedResponse);
    });
  });

  describe('auditDistribution', () => {
    it('should invoke auditorService.auditDistribution', async () => {
      const dto = {
        events: [
          {
            artistName: 'Big Something',
            venueName: 'Lincoln Theatre',
            city: 'Raleigh',
            genres: ['Jam'],
          },
        ],
      };
      const mockReport = { totalEvents: 1, isBalanced: false };
      mockAuditorService.auditDistribution.mockReturnValue(mockReport);

      const result = await controller.auditDistribution(dto as any);
      expect(mockAuditorService.auditDistribution).toHaveBeenCalledWith(
        dto.events,
      );
      expect(result).toEqual(mockReport);
    });
  });

  describe('harvestLineup', () => {
    it('should harvest support acts from concert title', async () => {
      const dto = {
        sourceType: 'support_act' as any,
        rawText: 'Big Something w/ The Fritz',
        autoCreateInDb: false,
      };
      mockHarvesterService.extractSupportActs.mockReturnValue({
        headliner: 'Big Something',
        supportingActs: ['The Fritz'],
      });
      mockHarvesterService.processDiscoveredArtists.mockResolvedValue({
        totalExtracted: 2,
        newDiscoveriesCount: 1,
      });

      const result = await controller.harvestLineup(dto);
      expect(mockHarvesterService.extractSupportActs).toHaveBeenCalledWith(
        dto.rawText,
      );
      expect(
        mockHarvesterService.processDiscoveredArtists,
      ).toHaveBeenCalledWith(
        ['Big Something', 'The Fritz'],
        'support_act',
        undefined,
        false,
      );
      expect(result).toEqual({ totalExtracted: 2, newDiscoveriesCount: 1 });
    });

    it('should harvest festival lineup', async () => {
      const dto = {
        sourceType: 'festival_lineup' as any,
        rawText: 'Bela Fleck, Billy Strings, Sierra Hull',
        sourceTitle: 'MerleFest',
        autoCreateInDb: true,
      };
      mockHarvesterService.parseFestivalLineup.mockReturnValue([
        'Bela Fleck',
        'Billy Strings',
        'Sierra Hull',
      ]);
      mockHarvesterService.processDiscoveredArtists.mockResolvedValue({
        totalExtracted: 3,
        newDiscoveriesCount: 1,
      });

      const result = await controller.harvestLineup(dto);
      expect(mockHarvesterService.parseFestivalLineup).toHaveBeenCalledWith(
        dto.rawText,
      );
      expect(
        mockHarvesterService.processDiscoveredArtists,
      ).toHaveBeenCalledWith(
        ['Bela Fleck', 'Billy Strings', 'Sierra Hull'],
        'festival_lineup',
        'MerleFest',
        true,
      );
      expect(result).toEqual({ totalExtracted: 3, newDiscoveriesCount: 1 });
    });
  });

  describe('diffDraftVsPublished', () => {
    it('should fetch published post and run diff comparison', async () => {
      const dto = {
        postId: 'post_abc',
        draftContent: 'Draft copy',
        publicationId: 'pub_xyz',
      };
      mockBeehiivService.getPost.mockResolvedValue({
        id: 'post_abc',
        content: { free: { web: '<p>Published copy</p>' } },
      });
      mockFeedbackService.diffDraftVsPublished.mockReturnValue({
        postId: 'post_abc',
        retainedShows: [],
        addedShows: ['Big Something'],
      });

      const result = await controller.diffDraftVsPublished(dto);
      expect(mockBeehiivService.getPost).toHaveBeenCalledWith(
        'post_abc',
        'pub_xyz',
      );
      expect(mockFeedbackService.diffDraftVsPublished).toHaveBeenCalledWith(
        'post_abc',
        'Draft copy',
        '<p>Published copy</p>',
      );
      expect(result).toEqual({
        postId: 'post_abc',
        retainedShows: [],
        addedShows: ['Big Something'],
      });
    });
  });

  describe('getPostFeedbackStats', () => {
    it('should fetch post stats and calculate engagement affinities', async () => {
      const stats = { id: 'post_123', total_clicks: 45, links: [] };
      mockBeehiivService.getPostStats.mockResolvedValue(stats);
      mockFeedbackService.calculateEngagementAffinities.mockReturnValue({
        postId: 'post_123',
        entityAffinities: [],
      });

      const result = await controller.getPostFeedbackStats('post_123');
      expect(mockBeehiivService.getPostStats).toHaveBeenCalledWith('post_123');
      expect(
        mockFeedbackService.calculateEngagementAffinities,
      ).toHaveBeenCalledWith(stats);
      expect(result).toEqual({
        postId: 'post_123',
        entityAffinities: [],
      });
    });
  });

  describe('editorial-preferences & delta-refresh endpoints (OPS-5)', () => {
    it('GET /editorial-preferences validates windowKey format and returns activeWeeklyNotes', async () => {
      mockEditorialPreferencesService.getPreferences.mockResolvedValue({
        priorityArtists: ['Dr. Bacon'],
        partnerVenues: ['The Pour House'],
        preferredRegions: ['Triangle'],
        preferredGenres: ['Funk'],
        weeklyNotes: { '2026-04-21': { weekendRecap: 'Great set!' } },
      });
      mockEditorialPreferencesService.getWeeklyNotesForWindow.mockReturnValue({
        weekendRecap: 'Great set!',
      });

      const res = await controller.getEditorialPreferences('2026-04-21');
      expect(res.activeWeeklyNotes).toEqual({ weekendRecap: 'Great set!' });
      expect(
        mockEditorialPreferencesService.getWeeklyNotesForWindow,
      ).toHaveBeenCalledWith(expect.any(Object), '2026-04-21');

      await expect(
        controller.getEditorialPreferences('../invalid'),
      ).rejects.toThrow(BadRequestException);
    });

    it('PUT /editorial-preferences validates strict schema and rejects weeklyNotes without windowKey', async () => {
      mockEditorialPreferencesService.upsertPreferences.mockResolvedValue({
        priorityArtists: ['Dr. Bacon'],
        partnerVenues: [],
        preferredRegions: [],
        preferredGenres: [],
        weeklyNotes: {},
      });

      const saved = await controller.updateEditorialPreferences(
        {
          priorityArtists: ['Dr. Bacon'],
          windowKey: '2026-04-21',
          weeklyNotes: { weekendRecap: 'Funk night' },
        },
        { user: { email: 'evan@ezvibes.us' } } as any,
      );
      expect(saved.priorityArtists).toEqual(['Dr. Bacon']);
      expect(
        mockEditorialPreferencesService.upsertPreferences,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ windowKey: '2026-04-21' }),
        'evan@ezvibes.us',
      );

      await expect(
        controller.updateEditorialPreferences({
          weeklyNotes: { weekendRecap: 'Missing windowKey' },
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        controller.updateEditorialPreferences({
          unknownKey: true,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('POST /editions/:windowKey/delta-refresh validates windowKey and delegates to SundayCatalogIntelligenceWorkflowService', async () => {
      mockSundayWorkflowService.runDeltaRefresh.mockResolvedValue({
        windowKey: '2026-04-21',
        starterDraftStatus: 'staged',
      });

      const res = await controller.deltaRefreshEdition(
        '2026-04-21',
        { forceOverwrite: true, skipSourceSync: true },
        { user: { email: 'camille@ezvibes.us' } } as any,
      );

      expect(res).toMatchObject({
        windowKey: '2026-04-21',
        starterDraftStatus: 'staged',
      });
      expect(mockSundayWorkflowService.runDeltaRefresh).toHaveBeenCalledWith(
        '2026-04-21',
        {
          forceOverwrite: true,
          skipSourceSync: true,
          dryRun: undefined,
          initiatedByPrincipal: 'camille@ezvibes.us',
        },
      );

      await expect(
        controller.deltaRefreshEdition('not-a-date', {}),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('POST /editions/sunday-pack/trigger (OPS-6)', () => {
    it('resolves the default upcoming Tuesday windowKey in America/New_York and dispatches a durable workflow run', async () => {
      const expectedWindowKey = getUpcomingTuesdayWindowKey();
      mockWorkflowRunner.startOrDeduplicateRun.mockResolvedValue({
        deduplicated: false,
        run: {
          id: 'run-sunday-1',
          status: 'queued',
        },
      });
      mockWorkflowTasksDispatcher.dispatchRun.mockResolvedValue(undefined);

      const response = await controller.triggerSundayPack(undefined, {
        callerPrincipal: {
          type: 'oidc_sa',
          identifier:
            'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
        },
      } as unknown as AuthenticatedRequest);

      expect(
        mockWorkflowTasksDispatcher.assertConfigured,
      ).toHaveBeenCalledTimes(1);
      expect(mockWorkflowRunner.startOrDeduplicateRun).toHaveBeenCalledWith({
        workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
        windowKey: expectedWindowKey,
        triggerType: 'cron',
        missionKey: 'NIDO-OPS-001',
        initiatedByPrincipal:
          'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
        inputSummary: {
          windowKey: expectedWindowKey,
          dryRun: false,
          skipSourceSync: false,
          forceOverwrite: false,
        },
      });
      expect(mockWorkflowTasksDispatcher.dispatchRun).toHaveBeenCalledWith(
        'run-sunday-1',
      );
      expect(response).toEqual({
        accepted: true,
        dryRun: false,
        deduplicated: false,
        runId: 'run-sunday-1',
        workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
        windowKey: expectedWindowKey,
        status: 'queued',
        dispatched: true,
      });
    });

    it('deduplicates repeat scheduled deliveries and skips re-dispatch when run is already running or succeeded', async () => {
      mockWorkflowRunner.startOrDeduplicateRun
        .mockResolvedValueOnce({
          deduplicated: false,
          run: { id: 'run-sunday-2', status: 'queued' },
        })
        .mockResolvedValueOnce({
          deduplicated: true,
          run: { id: 'run-sunday-2', status: 'running' },
        })
        .mockResolvedValueOnce({
          deduplicated: true,
          run: { id: 'run-sunday-2', status: 'succeeded' },
        });
      mockWorkflowTasksDispatcher.dispatchRun.mockResolvedValue(undefined);

      const req = {
        callerPrincipal: {
          type: 'oidc_sa',
          identifier:
            'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
        },
      } as unknown as AuthenticatedRequest;

      const first = await controller.triggerSundayPack(
        { windowKey: '2026-04-21', dryRun: false },
        req,
      );
      const second = await controller.triggerSundayPack(
        { windowKey: '2026-04-21', dryRun: false },
        req,
      );
      const third = await controller.triggerSundayPack(
        { windowKey: '2026-04-21', dryRun: false },
        req,
      );

      expect(first).toMatchObject({
        accepted: true,
        deduplicated: false,
        runId: 'run-sunday-2',
        windowKey: '2026-04-21',
        dispatched: true,
      });
      expect(second).toMatchObject({
        accepted: true,
        deduplicated: true,
        runId: 'run-sunday-2',
        windowKey: '2026-04-21',
        status: 'running',
        dispatched: false,
      });
      expect(third).toMatchObject({
        accepted: true,
        deduplicated: true,
        runId: 'run-sunday-2',
        windowKey: '2026-04-21',
        status: 'succeeded',
        dispatched: false,
      });
      expect(mockWorkflowTasksDispatcher.dispatchRun).toHaveBeenCalledTimes(1);
      expect(mockSundayWorkflowService.runDeltaRefresh).not.toHaveBeenCalled();
    });

    it('re-dispatches a deduplicated run still in queued status as a recovery path', async () => {
      mockWorkflowRunner.startOrDeduplicateRun.mockResolvedValueOnce({
        deduplicated: true,
        run: { id: 'run-sunday-queued', status: 'queued' },
      });
      mockWorkflowTasksDispatcher.dispatchRun.mockResolvedValueOnce(undefined);

      const response = await controller.triggerSundayPack(
        { windowKey: '2026-04-21', dryRun: false },
        {
          callerPrincipal: {
            type: 'oidc_sa',
            identifier:
              'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
          },
        } as unknown as AuthenticatedRequest,
      );

      expect(mockWorkflowTasksDispatcher.dispatchRun).toHaveBeenCalledWith(
        'run-sunday-queued',
      );
      expect(response).toMatchObject({
        accepted: true,
        deduplicated: true,
        runId: 'run-sunday-queued',
        status: 'queued',
        dispatched: true,
      });
    });

    it('keeps intentional Monday POST /editions/:windowKey/delta-refresh distinct from scheduled Sunday trigger', async () => {
      mockSundayWorkflowService.runDeltaRefresh.mockResolvedValue({
        windowKey: '2026-04-21',
        starterDraftStatus: 'staged',
      });

      const refreshResult = await controller.deltaRefreshEdition(
        '2026-04-21',
        { skipSourceSync: false },
        { user: { email: 'evan@ezvibes.us' } } as any,
      );

      expect(refreshResult).toMatchObject({
        windowKey: '2026-04-21',
        starterDraftStatus: 'staged',
      });
      expect(mockWorkflowRunner.startOrDeduplicateRun).not.toHaveBeenCalled();
      expect(mockWorkflowTasksDispatcher.dispatchRun).not.toHaveBeenCalled();
    });

    it('executes dryRun: true in read-only mode without starting or dispatching a durable workflow run', async () => {
      const dryRunResult = {
        windowKey: '2026-04-21',
        starterDraftStatus: 'dry_run_skipped',
        runId: null,
      };
      mockSundayWorkflowService.runDeltaRefresh.mockResolvedValue(dryRunResult);

      const response = await controller.triggerSundayPack(
        { dryRun: true, windowKey: '2026-04-21' },
        {
          callerPrincipal: {
            type: 'admin_user',
            identifier: 'evan@ezvibes.us',
          },
        } as unknown as AuthenticatedRequest,
      );

      expect(mockSundayWorkflowService.runDeltaRefresh).toHaveBeenCalledWith(
        '2026-04-21',
        {
          dryRun: true,
          skipSourceSync: true,
          initiatedByPrincipal: 'evan@ezvibes.us',
        },
      );
      expect(
        mockWorkflowTasksDispatcher.assertConfigured,
      ).not.toHaveBeenCalled();
      expect(mockWorkflowRunner.startOrDeduplicateRun).not.toHaveBeenCalled();
      expect(mockWorkflowTasksDispatcher.dispatchRun).not.toHaveBeenCalled();
      expect(response).toEqual({
        accepted: true,
        dryRun: true,
        deduplicated: false,
        windowKey: '2026-04-21',
        workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
        dispatched: false,
        result: dryRunResult,
      });
    });

    it('rejects invalid or non-Tuesday windowKey values with 400 BadRequestException', async () => {
      await expect(
        controller.triggerSundayPack({ windowKey: 'not-a-date' }),
      ).rejects.toThrow(BadRequestException);

      // 2026-04-22 is a Wednesday, not a canonical Tuesday anchor
      await expect(
        controller.triggerSundayPack({ windowKey: '2026-04-22' }),
      ).rejects.toThrow(BadRequestException);

      expect(mockWorkflowRunner.startOrDeduplicateRun).not.toHaveBeenCalled();
      expect(mockWorkflowTasksDispatcher.dispatchRun).not.toHaveBeenCalled();
    });

    it('fails fast with 503 before creating a run when task dispatch is misconfigured', async () => {
      mockWorkflowTasksDispatcher.assertConfigured.mockImplementation(() => {
        throw new ServiceUnavailableException(
          'Workflow task dispatch unavailable.',
        );
      });

      await expect(
        controller.triggerSundayPack({ windowKey: '2026-04-21' }),
      ).rejects.toThrow(ServiceUnavailableException);

      expect(mockWorkflowRunner.startOrDeduplicateRun).not.toHaveBeenCalled();
      expect(mockWorkflowTasksDispatcher.dispatchRun).not.toHaveBeenCalled();
    });
  });
});
