import {
  ExecutionContext,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { AuthService } from '../auth/auth.service';
import { FirebaseAuthGuard } from '../auth/firebase-auth/firebase-auth.guard';
import { AdminEmailGuard } from '../auth/guards/admin-email.guard';
import { SchedulerOrAdminGuard } from '../auth/guards/scheduler-or-admin.guard';
import { WeeklyContentBrief } from '../contracts/content-brief.contract';
import { SocialConceptSchema } from '../contracts/social-concept.contract';
import { BeehiivService } from './beehiiv.service';
import { NewsletterDistributionAuditorService } from './newsletter-distribution-auditor.service';
import { NewsletterFeedbackLoopService } from './newsletter-feedback-loop.service';
import { NewsletterLineupHarvesterService } from './newsletter-lineup-harvester.service';
import { NewsletterController } from './newsletter.controller';
import { NewsletterService } from './newsletter.service';
import { SocialConceptGeneratorService } from './social-concept-generator.service';
import { WeeklyContentBriefService } from './weekly-content-brief.service';

function makeSampleBrief(
  overrides: Partial<WeeklyContentBrief> = {},
): WeeklyContentBrief {
  return {
    generatedAt: '2026-11-25T19:00:00.000Z',
    windowStart: '2026-11-25T19:00:00.000Z',
    windowEnd: '2026-12-02T19:00:00.000Z',
    daysAhead: 7,
    limit: 8,
    campaignTheme: 'Winter Indie NC',
    totalCandidates: 2,
    candidates: [
      {
        concertId: 'concert-1',
        title: 'Indigo Echoes + River Pines',
        artists: ['Indigo Echoes', 'River Pines'],
        venueName: "Cat's Cradle",
        city: 'Carrboro',
        state: 'NC',
        localDate: '2026-11-28',
        confirmedTime: '8:00 PM EST',
        genre: 'Indie Rock',
        editorialTags: ['top-pick', 'co-bill', 'indie rock'],
        sourceUrl: '/concerts/concert-1',
        ticketUrl: 'https://tickets.example.com/concert-1',
        editorialAngle:
          "Weekly Top Pick • Indie Rock bill: Indigo Echoes + River Pines at Cat's Cradle in Carrboro, NC.",
        missingFacts: [],
        mediaRefs: ['/ingestion/uploads/upload-1/image'],
        verifiedCollaborators: [
          {
            bandId: 'band-1',
            bandName: 'Indigo Echoes',
            instagramHandle: '@indigoechoesnc',
          },
        ],
      },
      {
        concertId: 'concert-2',
        title: 'Pinecone Brass',
        artists: ['Pinecone Brass'],
        venueName: 'The Pour House',
        city: 'Raleigh',
        state: 'NC',
        localDate: '2026-11-29',
        confirmedTime: null,
        genre: 'Brass Funk',
        editorialTags: ['featured', 'brass funk'],
        sourceUrl: '/concerts/concert-2',
        ticketUrl: null,
        editorialAngle:
          'Featured show • Brass Funk bill: Pinecone Brass at The Pour House in Raleigh, NC.',
        missingFacts: [
          'missing_ticket_url',
          'unconfirmed_time',
          'missing_poster_media',
          'missing_verified_artist_ig_handle',
        ],
        mediaRefs: [],
        verifiedCollaborators: [],
      },
    ],
    ...overrides,
  };
}

describe('SocialConceptGeneratorService', () => {
  const mockGenerateBrief = jest.fn();
  const mockBriefService = {
    generateBrief: mockGenerateBrief,
  } as unknown as WeeklyContentBriefService;

  let service: SocialConceptGeneratorService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SocialConceptGeneratorService(mockBriefService);
  });

  it('generates 3 distinct concepts aligned to the 3 recurring pillars and supports carousel + reel formats', () => {
    const brief = makeSampleBrief();
    const batch = service.generateFromBrief(brief);

    expect(batch.totalConcepts).toBe(3);
    expect(batch.concepts).toHaveLength(3);

    const pillars = batch.concepts.map((c) => c.pillar);
    expect(new Set(pillars)).toEqual(
      new Set([
        'upcoming_show_guide',
        'artist_festival_spotlight',
        'community_culture_moment',
      ]),
    );

    const formats = batch.concepts.map((c) => c.format);
    expect(formats).toContain('carousel');
    expect(formats).toContain('reel');

    for (const concept of batch.concepts) {
      expect(concept.requiresHumanReview).toBe(true);
      expect(concept.approvalStatus).toBe('pending_review');
      expect(concept.primaryHook.length).toBeGreaterThan(0);
      expect(concept.timelinessRationale.length).toBeGreaterThan(0);
      expect(concept.editableCaptionDraft.length).toBeGreaterThan(0);
      expect(concept.slideOrReelStructure.length).toBeGreaterThanOrEqual(3);
      expect(concept.primaryCta.length).toBeGreaterThan(0);
      expect(concept.accompanyingStory.length).toBeGreaterThan(0);
      expect(concept.newsletterConnection.length).toBeGreaterThan(0);
    }
  });

  it('enforces requiresHumanReview: true in SocialConceptSchema', () => {
    const valid = makeSampleBrief();
    const batch = service.generateFromBrief(valid);
    const first = batch.concepts[0];

    expect(() =>
      SocialConceptSchema.parse({
        ...first,
        requiresHumanReview: false,
      }),
    ).toThrow();
  });

  it('preserves strict source-fact fidelity, verified-only collaborator handles, and flags missing details', () => {
    const brief = makeSampleBrief({
      candidates: [makeSampleBrief().candidates[1]], // concert-2 with missing time, ticketUrl, media, handle
      totalCandidates: 1,
    });

    const batch = service.generateFromBrief(brief);

    for (const concept of batch.concepts) {
      expect(concept.sourceFacts).toEqual([
        {
          concertId: 'concert-2',
          title: 'Pinecone Brass',
          artists: ['Pinecone Brass'],
          venueName: 'The Pour House',
          city: 'Raleigh',
          state: 'NC',
          localDate: '2026-11-29',
          confirmedTime: null,
          ticketUrl: null,
          sourceUrl: '/concerts/concert-2',
        },
      ]);
      expect(concept.verifiedCollaboratorTags).toEqual([]);
      expect(concept.mediaRefs).toEqual([]);
      expect(concept.missingDetails).toEqual(
        expect.arrayContaining([
          'missing_ticket_url',
          'unconfirmed_time',
          'missing_poster_media',
          'missing_verified_artist_ig_handle',
        ]),
      );
      expect(concept.editableCaptionDraft).not.toMatch(/@pinecone/i);
      expect(concept.editableCaptionDraft).not.toMatch(
        /\b\d{1,2}:\d{2}\s?(AM|PM)\b/i,
      );
    }
  });

  it('handles empty candidate briefs without inventing facts', () => {
    const brief = makeSampleBrief({
      totalCandidates: 0,
      candidates: [],
    });

    const batch = service.generateFromBrief(brief);
    expect(batch.concepts).toHaveLength(3);
    for (const concept of batch.concepts) {
      expect(concept.sourceFacts).toEqual([]);
      expect(concept.verifiedCollaboratorTags).toEqual([]);
      expect(concept.mediaRefs).toEqual([]);
      expect(concept.missingDetails).toEqual(
        expect.arrayContaining([
          'no_approved_concerts_in_window',
          'missing_poster_media',
        ]),
      );
      expect(concept.requiresHumanReview).toBe(true);
      expect(concept.approvalStatus).toBe('pending_review');
    }
  });

  it('generateWeeklyConcepts delegates to WeeklyContentBriefService.generateBrief with persistRun: false and generates batch', async () => {
    const brief = makeSampleBrief();
    mockGenerateBrief.mockResolvedValue(brief);

    const batch = await service.generateWeeklyConcepts({
      daysAhead: 10,
      limit: 5,
      campaignTheme: 'Winter Indie NC',
    });

    expect(mockGenerateBrief).toHaveBeenCalledWith({
      daysAhead: 10,
      limit: 5,
      campaignTheme: 'Winter Indie NC',
      persistRun: false,
    });
    expect(batch.totalConcepts).toBe(3);
    expect(batch.campaignTheme).toBe('Winter Indie NC');
    expect(batch.concepts[0].verifiedCollaboratorTags).toEqual([
      {
        bandId: 'band-1',
        bandName: 'Indigo Echoes',
        instagramHandle: '@indigoechoesnc',
      },
    ]);
  });

  it('formats Muse handoff Markdown cleanly', () => {
    const brief = makeSampleBrief();
    const batch = service.generateFromBrief(brief);
    const md = service.formatAsMarkdown(batch);

    expect(md).toContain('# Weekly Social Concepts (Muse Handoff)');
    expect(md).toContain('**Pillar:** upcoming_show_guide');
    expect(md).toContain('**Pillar:** artist_festival_spotlight');
    expect(md).toContain('**Pillar:** community_culture_moment');
    expect(md).toContain('**Format:** carousel');
    expect(md).toContain('**Format:** reel');
    expect(md).toContain('**Requires Human Review:** true');
    expect(md).toContain('**Approval Status:** pending_review');
    expect(md).toContain('@indigoechoesnc');
    expect(md).toContain('### Slide / Reel Structure');
    expect(md).toContain('### Editable Caption Draft');
    expect(md).toContain('### Source Facts');
  });

  it('supports flexible count (1..7), pillar filtering, format cycling, and editorialFocus without fabricating facts', () => {
    const brief = makeSampleBrief();
    const batch = service.generateFromBrief(brief, {
      count: 5,
      pillars: ['artist_festival_spotlight', 'upcoming_show_guide'],
      formats: ['story_sequence', 'single_image'],
      editorialFocus: 'Triangle Indie Weekend',
    });

    expect(batch.totalConcepts).toBe(5);
    expect(batch.concepts).toHaveLength(5);
    expect(batch.editorialFocus).toBe('Triangle Indie Weekend');
    expect(batch.concepts.map((c) => c.pillar)).toEqual([
      'artist_festival_spotlight',
      'upcoming_show_guide',
      'artist_festival_spotlight',
      'upcoming_show_guide',
      'artist_festival_spotlight',
    ]);
    expect(batch.concepts.map((c) => c.format)).toEqual([
      'story_sequence',
      'single_image',
      'story_sequence',
      'single_image',
      'story_sequence',
    ]);

    for (const concept of batch.concepts) {
      expect(concept.primaryHook).toContain('Triangle Indie Weekend');
      expect(concept.timelinessRationale).toContain('Triangle Indie Weekend');
      expect(concept.editableCaptionDraft).toContain('Triangle Indie Weekend');
      // Grounded source facts remain strictly from brief candidates
      for (const fact of concept.sourceFacts) {
        expect(['concert-1', 'concert-2']).toContain(fact.concertId);
      }
    }

    const clampedHigh = service.generateFromBrief(brief, { count: 99 });
    expect(clampedHigh.totalConcepts).toBe(7);

    const clampedLow = service.generateFromBrief(brief, { count: 0 });
    expect(clampedLow.totalConcepts).toBe(1);
  });

  it('is read-only by default (persistRun omitted or false) and writes zero rows to AgentOpsPersistenceService', async () => {
    const brief = makeSampleBrief();
    mockGenerateBrief.mockResolvedValue(brief);

    const mockPersistence = {
      createRun: jest.fn(),
      transitionRunStatus: jest.fn(),
      appendEvent: jest.fn(),
      createApprovalRequest: jest.fn(),
    };

    const previewService = new SocialConceptGeneratorService(
      mockBriefService,
      mockPersistence as any,
    );

    await previewService.generateWeeklyConcepts({ count: 2 });
    await previewService.generateWeeklyConcepts({
      count: 2,
      persistRun: false,
    });

    expect(mockPersistence.createRun).not.toHaveBeenCalled();
    expect(mockPersistence.transitionRunStatus).not.toHaveBeenCalled();
    expect(mockPersistence.appendEvent).not.toHaveBeenCalled();
    expect(mockPersistence.createApprovalRequest).not.toHaveBeenCalled();
  });

  it('records durable AgentRun, events, and per-concept AgentApprovalRequest when persistRun: true is passed', async () => {
    const brief = makeSampleBrief();
    mockGenerateBrief.mockResolvedValue(brief);

    const mockPersistence = {
      createRun: jest.fn().mockResolvedValue({ id: 'run-social-1' }),
      transitionRunStatus: jest.fn().mockResolvedValue({}),
      appendEvent: jest.fn().mockResolvedValue({}),
      createApprovalRequest: jest
        .fn()
        .mockResolvedValueOnce({ id: 'approval-1' })
        .mockResolvedValueOnce({ id: 'approval-2' }),
    };

    const wiredService = new SocialConceptGeneratorService(
      mockBriefService,
      mockPersistence as any,
    );

    const batch = await wiredService.generateWeeklyConcepts({
      count: 2,
      editorialFocus: 'Weekend Picks',
      persistRun: true,
    });

    expect(mockGenerateBrief).toHaveBeenCalledWith(
      expect.objectContaining({ persistRun: false }),
    );

    expect(batch.totalConcepts).toBe(2);
    expect(mockPersistence.createRun).toHaveBeenCalledWith(
      expect.objectContaining({
        agentKey: 'firenze',
        workflowId: 'nido-003.social-concepts',
        missionKey: 'NIDO-003',
      }),
    );
    expect(mockPersistence.transitionRunStatus).toHaveBeenCalledWith(
      'run-social-1',
      'running',
    );
    expect(mockPersistence.createApprovalRequest).toHaveBeenCalledTimes(2);
    expect(mockPersistence.createApprovalRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-social-1',
        outputType: 'social_concept',
        payload: expect.objectContaining({
          timelinessRationale: expect.any(String),
          editableCaptionDraft: expect.any(String),
          slideOrReelStructure: expect.any(Array),
          primaryCta: expect.any(String),
          accompanyingStory: expect.any(String),
          newsletterConnection: expect.any(String),
          verifiedCollaboratorTags: expect.any(Array),
        }),
      }),
    );
    expect(mockPersistence.appendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-social-1',
        eventType: 'run_started',
      }),
    );
    expect(mockPersistence.appendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-social-1',
        eventType: 'step_progress',
      }),
    );
    expect(mockPersistence.appendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-social-1',
        eventType: 'approval_requested',
      }),
    );
    expect(mockPersistence.transitionRunStatus).toHaveBeenCalledWith(
      'run-social-1',
      'waiting_for_approval',
      expect.objectContaining({
        outputSummary: expect.objectContaining({
          totalConcepts: 2,
          approvalRequestIds: ['approval-1', 'approval-2'],
        }),
      }),
    );
  });

  it('still returns social concepts when AgentOpsPersistenceService throws', async () => {
    const brief = makeSampleBrief();
    mockGenerateBrief.mockResolvedValue(brief);

    const failingPersistence = {
      createRun: jest.fn().mockRejectedValue(new Error('SQL write error')),
    };
    const resilientService = new SocialConceptGeneratorService(
      mockBriefService,
      failingPersistence as any,
    );

    const batch = await resilientService.generateWeeklyConcepts({
      count: 2,
      persistRun: true,
    });
    expect(batch.totalConcepts).toBe(2);
    expect(failingPersistence.createRun).toHaveBeenCalledTimes(1);
  });

  it('marks created run as failed when a later AgentOpsPersistenceService call throws', async () => {
    const brief = makeSampleBrief();
    mockGenerateBrief.mockResolvedValue(brief);

    const partialFailingPersistence = {
      createRun: jest.fn().mockResolvedValue({ id: 'run-fail-1' }),
      transitionRunStatus: jest.fn().mockResolvedValue({}),
      appendEvent: jest.fn().mockResolvedValue({}),
      createApprovalRequest: jest
        .fn()
        .mockRejectedValue(new Error('Approval write failed')),
    };
    const resilientService = new SocialConceptGeneratorService(
      mockBriefService,
      partialFailingPersistence as any,
    );

    const batch = await resilientService.generateWeeklyConcepts({
      count: 1,
      persistRun: true,
    });
    expect(batch.totalConcepts).toBe(1);
    expect(partialFailingPersistence.transitionRunStatus).toHaveBeenCalledWith(
      'run-fail-1',
      'failed',
      { terminalErrorCategory: 'persistence_error' },
    );
    expect(partialFailingPersistence.appendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: 'run-fail-1',
        eventType: 'run_failed',
      }),
    );
  });
});

describe('NewsletterController social concepts endpoints', () => {
  let app: INestApplication;
  const mockBriefService = {
    generateBrief: jest.fn(),
    formatAsMarkdown: jest.fn(),
  };
  const mockSocialConceptService = {
    generateWeeklyConcepts: jest.fn(),
    generateFromBrief: jest.fn(),
    recordSocialConceptsRun: jest.fn(),
    formatAsMarkdown: jest.fn(),
  };

  let mockAuthPasses = true;
  let mockAdminEmail = 'ezvibesinc@gmail.com';
  const mockVerifyIdToken = jest.fn();

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAuthPasses = true;
    mockAdminEmail = 'ezvibesinc@gmail.com';
    mockVerifyIdToken.mockImplementation(async () => ({
      uid: 'admin-uid',
      email: mockAdminEmail,
      email_verified: true,
    }));

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [NewsletterController],
      providers: [
        { provide: NewsletterService, useValue: {} },
        { provide: BeehiivService, useValue: {} },
        { provide: NewsletterDistributionAuditorService, useValue: {} },
        { provide: NewsletterLineupHarvesterService, useValue: {} },
        { provide: NewsletterFeedbackLoopService, useValue: {} },
        { provide: WeeklyContentBriefService, useValue: mockBriefService },
        {
          provide: SocialConceptGeneratorService,
          useValue: mockSocialConceptService,
        },
        {
          provide: AuthService,
          useValue: { verifyIdToken: mockVerifyIdToken },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'ADMIN_EMAILS' ? 'ezvibesinc@gmail.com' : undefined,
            ),
          },
        },
      ],
    })
      .overrideGuard(FirebaseAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          if (!mockAuthPasses) {
            throw new ForbiddenException('Missing auth');
          }
          const req = context.switchToHttp().getRequest();
          req.user = { email: mockAdminEmail };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('protects social concept endpoints with appropriate guards', () => {
    const getGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      NewsletterController.prototype.getSocialConcepts,
    );
    const stagePostGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      NewsletterController.prototype.stageSocialConcepts,
    );
    const fromBriefPostGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      NewsletterController.prototype.generateSocialConceptsFromBrief,
    );
    expect(getGuards).toEqual([FirebaseAuthGuard, AdminEmailGuard]);
    expect(stagePostGuards).toEqual([SchedulerOrAdminGuard]);
    expect(fromBriefPostGuards).toEqual([FirebaseAuthGuard, AdminEmailGuard]);
  });

  it('rejects non-admin users with 403 on GET and POST', async () => {
    mockAdminEmail = 'reader@example.com';

    await request(app.getHttpServer())
      .get('/newsletter/social-concepts')
      .expect(403);

    await request(app.getHttpServer())
      .post('/newsletter/social-concepts')
      .set('Authorization', 'Bearer reader-token')
      .send({})
      .expect(403);

    await request(app.getHttpServer())
      .post('/newsletter/social-concepts/from-brief')
      .send(makeSampleBrief())
      .expect(403);

    expect(
      mockSocialConceptService.generateWeeklyConcepts,
    ).not.toHaveBeenCalled();
    expect(mockSocialConceptService.generateFromBrief).not.toHaveBeenCalled();
  });

  it('GET /newsletter/social-concepts returns read-only JSON batch (persistRun: false) and passes query params', async () => {
    const realService = new SocialConceptGeneratorService(
      mockBriefService as unknown as WeeklyContentBriefService,
    );
    const batch = realService.generateFromBrief(makeSampleBrief());
    mockSocialConceptService.generateWeeklyConcepts.mockResolvedValue(batch);

    const res = await request(app.getHttpServer())
      .get(
        '/newsletter/social-concepts?daysAhead=10&limit=5&campaignTheme=Winter%20Indie%20NC',
      )
      .expect(200);

    expect(
      mockSocialConceptService.generateWeeklyConcepts,
    ).toHaveBeenCalledWith({
      daysAhead: 10,
      limit: 5,
      campaignTheme: 'Winter Indie NC',
      count: undefined,
      pillars: undefined,
      formats: undefined,
      editorialFocus: undefined,
      persistRun: false,
    });
    expect(res.body.totalConcepts).toBe(3);
  });

  it('POST /newsletter/social-concepts stages a durable run (persistRun: true)', async () => {
    const realService = new SocialConceptGeneratorService(
      mockBriefService as unknown as WeeklyContentBriefService,
    );
    const batch = realService.generateFromBrief(makeSampleBrief(), {
      count: 2,
      pillars: ['upcoming_show_guide'],
      formats: ['carousel'],
      editorialFocus: 'Triangle Picks',
    });
    mockSocialConceptService.generateWeeklyConcepts.mockResolvedValue(batch);

    const res = await request(app.getHttpServer())
      .post('/newsletter/social-concepts')
      .set('Authorization', 'Bearer admin-token')
      .send({
        daysAhead: 7,
        limit: 8,
        campaignTheme: 'Winter Indie NC',
        count: 2,
        pillars: ['upcoming_show_guide'],
        formats: ['carousel'],
        editorialFocus: 'Triangle Picks',
      })
      .expect(200);

    expect(
      mockSocialConceptService.generateWeeklyConcepts,
    ).toHaveBeenCalledWith({
      daysAhead: 7,
      limit: 8,
      campaignTheme: 'Winter Indie NC',
      count: 2,
      pillars: ['upcoming_show_guide'],
      formats: ['carousel'],
      editorialFocus: 'Triangle Picks',
      persistRun: true,
    });
    expect(res.body.totalConcepts).toBe(2);
  });

  it('GET /newsletter/social-concepts passes flexible count, pillars, formats, and editorialFocus with persistRun: false', async () => {
    const realService = new SocialConceptGeneratorService(
      mockBriefService as unknown as WeeklyContentBriefService,
    );
    const batch = realService.generateFromBrief(makeSampleBrief(), {
      count: 2,
      pillars: ['upcoming_show_guide'],
      formats: ['reel'],
      editorialFocus: 'Local Venues',
    });
    mockSocialConceptService.generateWeeklyConcepts.mockResolvedValue(batch);

    const res = await request(app.getHttpServer())
      .get(
        '/newsletter/social-concepts?count=2&pillars=upcoming_show_guide&formats=reel&editorialFocus=Local%20Venues',
      )
      .expect(200);

    expect(
      mockSocialConceptService.generateWeeklyConcepts,
    ).toHaveBeenCalledWith({
      daysAhead: undefined,
      limit: undefined,
      campaignTheme: undefined,
      count: 2,
      pillars: ['upcoming_show_guide'],
      formats: ['reel'],
      editorialFocus: 'Local Venues',
      persistRun: false,
    });
    expect(res.body.totalConcepts).toBe(2);
  });

  it('GET /newsletter/social-concepts?format=markdown returns text/markdown', async () => {
    const realService = new SocialConceptGeneratorService(
      mockBriefService as unknown as WeeklyContentBriefService,
    );
    const batch = realService.generateFromBrief(makeSampleBrief());
    mockSocialConceptService.generateWeeklyConcepts.mockResolvedValue(batch);
    mockSocialConceptService.formatAsMarkdown.mockReturnValue(
      '# Weekly Social Concepts (Muse Handoff)',
    );

    const res = await request(app.getHttpServer())
      .get('/newsletter/social-concepts?format=markdown')
      .expect(200);

    expect(res.headers['content-type']).toContain('text/markdown');
    expect(res.text).toContain('# Weekly Social Concepts (Muse Handoff)');
  });

  it('GET /newsletter/social-concepts rejects invalid format with 400', async () => {
    await request(app.getHttpServer())
      .get('/newsletter/social-concepts?format=xml')
      .expect(400);
  });

  it('POST /newsletter/social-concepts/from-brief validates brief and returns batch', async () => {
    const brief = makeSampleBrief();
    const realService = new SocialConceptGeneratorService(
      mockBriefService as unknown as WeeklyContentBriefService,
    );
    const batch = realService.generateFromBrief(brief);
    mockSocialConceptService.generateFromBrief.mockReturnValue(batch);

    const res = await request(app.getHttpServer())
      .post('/newsletter/social-concepts/from-brief')
      .send(brief)
      .expect(200);

    expect(mockSocialConceptService.generateFromBrief).toHaveBeenCalledWith(
      brief,
      {
        count: undefined,
        pillars: undefined,
        formats: undefined,
        editorialFocus: undefined,
      },
    );
    expect(res.body.totalConcepts).toBe(3);
  });

  it('POST /newsletter/social-concepts/from-brief accepts wrapped { brief, count, pillars, formats, editorialFocus } payload', async () => {
    const brief = makeSampleBrief();
    const realService = new SocialConceptGeneratorService(
      mockBriefService as unknown as WeeklyContentBriefService,
    );
    const batch = realService.generateFromBrief(brief, {
      count: 4,
      pillars: ['artist_festival_spotlight', 'community_culture_moment'],
      formats: ['carousel'],
      editorialFocus: 'Fall Tour',
    });
    mockSocialConceptService.generateFromBrief.mockReturnValue(batch);

    const res = await request(app.getHttpServer())
      .post('/newsletter/social-concepts/from-brief')
      .send({
        brief,
        count: 4,
        pillars: ['artist_festival_spotlight', 'community_culture_moment'],
        formats: ['carousel'],
        editorialFocus: 'Fall Tour',
      })
      .expect(200);

    expect(mockSocialConceptService.generateFromBrief).toHaveBeenCalledWith(
      brief,
      {
        count: 4,
        pillars: ['artist_festival_spotlight', 'community_culture_moment'],
        formats: ['carousel'],
        editorialFocus: 'Fall Tour',
      },
    );
    expect(
      mockSocialConceptService.recordSocialConceptsRun,
    ).toHaveBeenCalledTimes(1);
    expect(res.body.totalConcepts).toBe(4);
  });

  it('POST /newsletter/social-concepts/from-brief rejects invalid brief payload with 400', async () => {
    await request(app.getHttpServer())
      .post('/newsletter/social-concepts/from-brief')
      .send({ invalid: true })
      .expect(400);

    expect(mockSocialConceptService.generateFromBrief).not.toHaveBeenCalled();
  });
});
