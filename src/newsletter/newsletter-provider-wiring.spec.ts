import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AgentModule } from '../apis/agents/agent.module';
import { WorkflowRunnerService } from '../apis/agents/workflow-runner.service';
import { WorkflowTasksDispatcherService } from '../apis/agents/workflow-tasks-dispatcher.service';
import { AgentApprovalRequest } from '../apis/agents/entities/agent-approval-request.entity';
import { CatalogChangeProposal } from '../apis/concerts/entities/catalog-change-proposal.entity';
import { CatalogSource } from '../apis/concerts/entities/catalog-source.entity';
import { AuthService } from '../auth/auth.service';
import { BeehiivService } from './beehiiv.service';
import { NewsletterEdition } from './entities/newsletter-edition.entity';
import { NewsletterCatalogService } from './newsletter-catalog.service';
import { NewsletterController } from './newsletter.controller';
import { NewsletterDistributionAuditorService } from './newsletter-distribution-auditor.service';
import { NewsletterFeedbackLoopService } from './newsletter-feedback-loop.service';
import { NewsletterLineupHarvesterService } from './newsletter-lineup-harvester.service';
import { NewsletterService } from './newsletter.service';
import { PriorWeekRundownService } from './prior-week-rundown.service';
import { SocialConceptGeneratorService } from './social-concept-generator.service';
import {
  SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
  SundayCatalogIntelligenceWorkflowService,
} from './sunday-catalog-intelligence.workflow';
import { WeeklyContentBriefService } from './weekly-content-brief.service';

describe('Newsletter provider startup wiring', () => {
  it('boots the real brief and social providers and generates a canonical pack', async () => {
    const module = await Test.createTestingModule({
      providers: [
        WeeklyContentBriefService,
        SocialConceptGeneratorService,
        {
          provide: NewsletterCatalogService,
          useValue: {
            findApprovedConcertEntities: jest.fn().mockResolvedValue([]),
          },
        },
      ],
    }).compile();

    try {
      await module.init();
      const brief = module.get(WeeklyContentBriefService);
      const social = module.get(SocialConceptGeneratorService);
      await expect(
        brief.generateBrief({ windowKey: '2026-12-29' }),
      ).resolves.toMatchObject({ windowKey: '2026-12-29', totalCandidates: 0 });
      const concepts = await social.generateWeeklyConcepts({
        windowKey: '2026-12-29',
      });
      expect(concepts.totalConcepts).toBe(3);
      expect(
        concepts.concepts.every((concept) => concept.requiresHumanReview),
      ).toBe(true);
    } finally {
      await module.close();
    }
  });

  it('boots NewsletterController with SundayCatalogIntelligenceWorkflowService, WorkflowTasksDispatcherService, and AgentModule exports cleanly', async () => {
    const rawExports: unknown = Reflect.getMetadata(
      MODULE_METADATA.EXPORTS,
      AgentModule,
    );
    const agentModuleExports: unknown[] = Array.isArray(rawExports)
      ? rawExports
      : [];
    expect(agentModuleExports).toContain(WorkflowRunnerService);
    expect(agentModuleExports).toContain(WorkflowTasksDispatcherService);

    const registerWorkflow = jest.fn();
    const emptyRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: unknown) => value),
      save: jest.fn((value: unknown) => Promise.resolve(value)),
    };

    const module = await Test.createTestingModule({
      controllers: [NewsletterController],
      providers: [
        WeeklyContentBriefService,
        SocialConceptGeneratorService,
        SundayCatalogIntelligenceWorkflowService,
        WorkflowTasksDispatcherService,
        {
          provide: NewsletterCatalogService,
          useValue: {
            findApprovedConcertEntities: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: NewsletterService,
          useValue: {
            generateNewsletter: jest.fn(),
            previewNewsletterSources: jest.fn(),
            convertMarkdownToHtml: jest.fn((text: string) => text),
          },
        },
        {
          provide: PriorWeekRundownService,
          useValue: {
            compileRundown: jest.fn(),
          },
        },
        {
          provide: BeehiivService,
          useValue: {
            createDraftFromHtml: jest.fn(),
            getPost: jest.fn(),
            getPostStats: jest.fn(),
          },
        },
        {
          provide: NewsletterDistributionAuditorService,
          useValue: { auditDistribution: jest.fn() },
        },
        {
          provide: NewsletterLineupHarvesterService,
          useValue: {
            extractSupportActs: jest.fn(),
            parseFestivalLineup: jest.fn(),
            processDiscoveredArtists: jest.fn(),
          },
        },
        {
          provide: NewsletterFeedbackLoopService,
          useValue: {
            diffDraftVsPublished: jest.fn(),
            calculateEngagementAffinities: jest.fn(),
          },
        },
        {
          provide: WorkflowRunnerService,
          useValue: {
            registerWorkflow,
            startOrDeduplicateRun: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn() },
        },
        {
          provide: AuthService,
          useValue: { verifyIdToken: jest.fn() },
        },
        {
          provide: getRepositoryToken(NewsletterEdition),
          useValue: emptyRepo,
        },
        {
          provide: getRepositoryToken(CatalogChangeProposal),
          useValue: emptyRepo,
        },
        {
          provide: getRepositoryToken(CatalogSource),
          useValue: emptyRepo,
        },
        {
          provide: getRepositoryToken(AgentApprovalRequest),
          useValue: emptyRepo,
        },
      ],
    }).compile();

    try {
      await module.init();
      const controller = module.get(NewsletterController);
      const workflow = module.get(SundayCatalogIntelligenceWorkflowService);
      const dispatcher = module.get(WorkflowTasksDispatcherService);
      expect(controller).toBeDefined();
      expect(workflow).toBeDefined();
      expect(dispatcher).toBeDefined();
      expect(registerWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
        }),
      );
    } finally {
      await module.close();
    }
  });
});
