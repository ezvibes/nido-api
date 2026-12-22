import { Repository } from 'typeorm';
import {
  Concert,
  ConcertCatalogStatus,
} from '../apis/concerts/entities/concert.entity';
import { CatalogChangeProposal } from '../apis/concerts/entities/catalog-change-proposal.entity';
import { AgentApprovalRequest } from '../apis/agents/entities/agent-approval-request.entity';
import { OpsArtifactStore } from '../apis/agents/ops-artifact-store.service';
import { NewsletterEdition } from './entities/newsletter-edition.entity';
import { NewsletterCatalogService } from './newsletter-catalog.service';
import { WeeklyContentBriefService } from './weekly-content-brief.service';
import { PriorWeekRundownService } from './prior-week-rundown.service';
import { NewsletterService } from './newsletter.service';
import { BeehiivService, UpsertSundayDraftResult } from './beehiiv.service';
import {
  SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
  SundayCatalogIntelligenceWorkflowService,
} from './sunday-catalog-intelligence.workflow';
import { AgentOpsPersistenceService } from '../apis/agents/agent-ops-persistence.service';

describe('SundayCatalogIntelligenceWorkflowService (OPS-5 D-6/D-7)', () => {
  const windowKey = '2026-04-21';

  let editionsByWindow: Map<string, NewsletterEdition>;
  let approvalsStore: Map<string, AgentApprovalRequest>;
  let pendingProposals: CatalogChangeProposal[];
  let findApprovedConcertEntities: jest.Mock;
  let compileRundown: jest.Mock;
  let generateNewsletter: jest.Mock;
  let upsertSundayDraft: jest.Mock;
  let createApprovalRequest: jest.Mock;
  let createRun: jest.Mock;
  let transitionRunStatus: jest.Mock;
  let service: SundayCatalogIntelligenceWorkflowService;

  const makeApprovedConcert = (id: string, title: string, startsAt: Date) =>
    ({
      id,
      title,
      genre: 'Funk',
      startsAt,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      isAdminApproved: true,
      isFeatured: true,
      isTopPick: true,
      ticketUrl: `https://tickets.example.com/${id}`,
      venue: {
        id: 'venue-1',
        name: 'The Pour House Music Hall',
        city: 'Raleigh',
        region: 'NC',
      },
      lineup: [
        {
          performanceOrder: 0,
          band: { id: 'b-1', name: 'Dr. Bacon', instagramHandle: '@drbacon' },
        },
        {
          performanceOrder: 1,
          band: { id: 'b-2', name: 'Big Fur', instagramHandle: '@bigfur' },
        },
      ],
    }) as unknown as Concert;

  beforeEach(() => {
    editionsByWindow = new Map();
    approvalsStore = new Map();
    pendingProposals = [
      {
        id: 'prop-add-1',
        status: 'pending',
        changeType: 'addition',
      } as unknown as CatalogChangeProposal,
      {
        id: 'prop-cancel-1',
        status: 'pending',
        changeType: 'cancellation',
      } as unknown as CatalogChangeProposal,
    ];

    const primaryConcert = makeApprovedConcert(
      'concert-approved-1',
      'Dr. Bacon, Big Fur',
      new Date('2026-04-24T23:00:00.000Z'),
    );
    const cancelledConcert = {
      ...makeApprovedConcert(
        'concert-cancelled-1',
        'Cancelled Band',
        new Date('2026-04-25T23:00:00.000Z'),
      ),
      catalogStatus: ConcertCatalogStatus.CANCELLED,
    } as unknown as Concert;
    const unapprovedConcert = {
      ...makeApprovedConcert(
        'concert-unapproved-1',
        'Unapproved Band',
        new Date('2026-04-25T23:00:00.000Z'),
      ),
      isAdminApproved: false,
    } as unknown as Concert;
    const horizonConcert = makeApprovedConcert(
      'concert-horizon-1',
      'Toubab Krewe',
      new Date('2026-05-05T23:00:00.000Z'),
    );

    findApprovedConcertEntities = jest.fn(({ start }: { start: Date }) => {
      if (start.toISOString().startsWith('2026-04-21')) {
        return Promise.resolve([
          primaryConcert,
          cancelledConcert,
          unapprovedConcert,
        ]);
      }
      return Promise.resolve([horizonConcert]);
    });

    const briefService = new WeeklyContentBriefService({
      findApprovedConcertEntities,
    } as unknown as NewsletterCatalogService);

    compileRundown = jest.fn().mockResolvedValue({
      generatedAt: new Date().toISOString(),
      verifiedFacts: {
        edition: {
          source: 'newsletter_editions',
          windowKey: '2026-04-14',
          beehiivPostId: 'post_prior_1',
          status: 'confirmed',
          title: 'Prior Edition',
          webUrl: null,
          draftStagedAt: null,
          publishedAt: '2026-04-14T12:00:00.000Z',
        },
        featuredConcerts: [],
        spotlights: null,
      },
      measuredSignals: {
        beehiiv: {
          postId: 'post_prior_1',
          recipientsCount: 'unavailable',
          openRate: 'unavailable',
          clickRate: 'unavailable',
          totalClicks: 'unavailable',
          uniqueClicks: 'unavailable',
          unsubscribes: 'unavailable',
          topLinks: [],
          editorialDiff: null,
          engagementAffinity: null,
        },
        instagram: { status: 'unavailable', mediaCount: 0, recentMedia: [] },
      },
      unavailableSignals: [],
      markdownSummary: '# Prior-Week Rundown',
    });

    generateNewsletter = jest.fn().mockResolvedValue({
      newsletterDraft: [
        '# EZ Vibes Weekly Top Picks: Tuesday, Apr 21, 2026 - Tuesday, Apr 28, 2026',
        '**Evan Bonertz & Camille Tate**',
        '',
        '### The EZ Vibes Update',
        '[EDITOR RECAP PLACEHOLDER]',
        '',
        '### Top Picks Schedule',
        '### Friday, April 24',
        '[**Dr. Bacon**, Big Fur](https://tickets.example.com/concert-approved-1)',
        'The Pour House Music Hall – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
        '*The Vibe:* Brass-heavy Raleigh funk heater with tight pocket grooves all night.',
      ].join('\n'),
      concertsCount: 1,
    });

    upsertSundayDraft = jest.fn().mockResolvedValue({
      action: 'created',
      conflict: false,
      refusedConfirmed: false,
      postId: 'post_sunday_1',
      post: {
        id: 'post_sunday_1',
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
        status: 'draft',
        edit_url: 'https://app.beehiiv.com/posts/sunday_1/edit',
      },
      contentHash: 'a'.repeat(64),
      message: 'Created Beehiiv [SUNDAY DRAFT] post_sunday_1.',
    } satisfies UpsertSundayDraftResult);

    const mockEditionRepo = {
      findOne: jest.fn(({ where }: { where: { windowKey: string } }) =>
        Promise.resolve(editionsByWindow.get(where.windowKey) ?? null),
      ),
      create: jest.fn((data: Partial<NewsletterEdition>) => ({
        id: 'edition-1',
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      })),
      save: jest.fn((ed: NewsletterEdition) => {
        editionsByWindow.set(ed.windowKey, ed);
        return Promise.resolve(ed);
      }),
    };

    const mockProposalRepo = {
      find: jest.fn(() => Promise.resolve(pendingProposals)),
    };

    const mockApprovalRepo = {
      find: jest.fn(() => Promise.resolve(Array.from(approvalsStore.values()))),
      findOne: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(approvalsStore.get(where.id) ?? null),
      ),
      save: jest.fn((req: AgentApprovalRequest) => {
        approvalsStore.set(req.id, req);
        return Promise.resolve(req);
      }),
    };

    createApprovalRequest = jest.fn((input: any) => {
      const created: AgentApprovalRequest = {
        id: `approval-${approvalsStore.size + 1}`,
        runId: input.runId,
        status: 'pending',
        outputType: input.outputType,
        title: input.title,
        summary: input.summary,
        payload: input.payload,
        decidedByUserId: null,
        decisionNote: null,
        decidedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      approvalsStore.set(created.id, created);
      return Promise.resolve(created);
    });

    createRun = jest.fn().mockResolvedValue({ id: 'run-ops-5-1' });
    transitionRunStatus = jest.fn().mockResolvedValue(undefined);

    service = new SundayCatalogIntelligenceWorkflowService(
      briefService,
      { compileRundown } as unknown as PriorWeekRundownService,
      { generateNewsletter } as unknown as NewsletterService,
      { upsertSundayDraft } as unknown as BeehiivService,
      mockEditionRepo as unknown as Repository<NewsletterEdition>,
      mockProposalRepo as unknown as Repository<CatalogChangeProposal>,
      undefined,
      mockApprovalRepo as unknown as Repository<AgentApprovalRequest>,
      undefined,
      {
        createRun,
        transitionRunStatus,
        createApprovalRequest,
      } as unknown as AgentOpsPersistenceService,
      new OpsArtifactStore(),
    );
  });

  it('registers ops.sunday-catalog-intelligence@v1 with deterministic Step 7a and fault-isolated Step 7b', () => {
    const def = service.buildWorkflowDefinition();
    expect(def.workflowId).toBe(SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID);
    expect(def.approvalGatePolicy).toBe('required_before_external_staging');
    expect(def.steps.map((s) => s.stepKey)).toEqual([
      'sunday_pack_commit',
      'firenze_sunday_draft',
    ]);
    expect(def.steps[0].executorType).toBe('deterministic');
    expect(def.steps[1].executorType).toBe('agent');
  });

  it('excludes unapproved proposals and cancelled concerts, commits SHA-256 artifacts, and stages exactly 1 Beehiiv draft', async () => {
    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });

    expect(result.windowKey).toBe(windowKey);
    expect(result.starterDraftStatus).toBe('staged');
    expect(result.conflict).toBe(false);
    expect(result.editorialPackSummary.totalCandidates).toBe(1);
    expect(result.editorialPackSummary.horizonCandidates).toBe(1);
    expect(result.edition.featuredConcertIds).toEqual(['concert-approved-1']);
    expect(result.edition.beehiivPostId).toBe('post_sunday_1');
    expect(result.changeDigest.totalPendingProposals).toBe(2);
    expect(result.changeDigest.pendingByType).toEqual({
      add: 1,
      update: 0,
      cancel: 1,
    });
    expect(result.artifacts).toHaveLength(4);
    expect(result.artifacts.every((a) => /^[a-f0-9]{64}$/.test(a.sha256))).toBe(
      true,
    );
    expect(approvalsStore.size).toBe(1);
    expect(transitionRunStatus).toHaveBeenLastCalledWith(
      'run-ops-5-1',
      'waiting_for_approval',
      expect.any(Object),
    );
  });

  it('fault-isolates Step 7b Firenze/Beehiiv failures while keeping Step 7a artifacts, edition, and approval intact in fallback_pack_only', async () => {
    generateNewsletter.mockRejectedValueOnce(
      new Error('Gemini upstream timeout'),
    );

    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });

    expect(result.starterDraftStatus).toBe('fallback_pack_only');
    expect(result.editorialPackSummary.totalCandidates).toBe(1);
    expect(result.artifacts).toHaveLength(4);
    expect(result.approvalRequestId).toBe('approval-1');
    expect(editionsByWindow.get(windowKey)?.spotlightMetadata).toMatchObject({
      starterDraftStatus: 'fallback_pack_only',
      retryable: true,
    });
    expect(approvalsStore.get('approval-1')?.payload).toMatchObject({
      starterDraftStatus: 'fallback_pack_only',
      retryable: true,
    });
    expect(transitionRunStatus).toHaveBeenLastCalledWith(
      'run-ops-5-1',
      'waiting_for_approval',
      expect.any(Object),
    );
  });

  it('surfaces external edit conflict without overwriting Beehiiv draft until forceOverwrite is true, and never duplicates approval rows', async () => {
    // First Sunday run creates draft + 1 approval
    await service.runDeltaRefresh(windowKey, { skipSourceSync: true });
    expect(approvalsStore.size).toBe(1);

    // Second Monday run detects external edit in Beehiiv
    upsertSundayDraft.mockResolvedValueOnce({
      action: 'conflict_external_edit',
      conflict: true,
      refusedConfirmed: false,
      postId: 'post_sunday_1',
      contentHash: 'b'.repeat(64),
      externalUpdatedAt: '2026-04-20T15:00:00.000Z',
      message: 'Beehiiv draft was edited externally.',
    } satisfies UpsertSundayDraftResult);

    const conflictResult = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });

    expect(conflictResult.starterDraftStatus).toBe('external_edit_conflict');
    expect(conflictResult.conflict).toBe(true);
    expect(conflictResult.canForceOverwrite).toBe(true);
    expect(approvalsStore.size).toBe(1);

    // Confirmed retry with forceOverwrite: true patches the existing post
    upsertSundayDraft.mockResolvedValueOnce({
      action: 'updated',
      conflict: false,
      refusedConfirmed: false,
      postId: 'post_sunday_1',
      post: {
        id: 'post_sunday_1',
        title: '[SUNDAY DRAFT] EZ Vibes Top Picks',
        status: 'draft',
      },
      contentHash: 'b'.repeat(64),
      message: 'Updated Beehiiv [SUNDAY DRAFT] post_sunday_1.',
    } satisfies UpsertSundayDraftResult);

    const forcedResult = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
      forceOverwrite: true,
    });

    expect(upsertSundayDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        existingPostId: 'post_sunday_1',
        forceOverwrite: true,
      }),
    );
    expect(forcedResult.starterDraftStatus).toBe('staged');
    expect(forcedResult.conflict).toBe(false);
    expect(approvalsStore.size).toBe(1);
  });

  it('refuses to mutate a confirmed/published Beehiiv post', async () => {
    await service.runDeltaRefresh(windowKey, { skipSourceSync: true });

    upsertSundayDraft.mockResolvedValueOnce({
      action: 'refused_confirmed',
      conflict: true,
      refusedConfirmed: true,
      postId: 'post_sunday_1',
      contentHash: 'c'.repeat(64),
      message: 'Refused to mutate confirmed Beehiiv post.',
    } satisfies UpsertSundayDraftResult);

    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
      forceOverwrite: true,
    });

    expect(result.starterDraftStatus).toBe('refused_confirmed');
    expect(result.refusedConfirmed).toBe(true);
    expect(result.canForceOverwrite).toBe(false);
  });
});
