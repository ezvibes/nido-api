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
  let updateRun: jest.Mock;
  let transitionRunStatus: jest.Mock;
  let mockEditionRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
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
      usageTotals: {
        inputTokens: 4000,
        cachedInputTokens: 3200,
        outputTokens: 600,
        totalTokens: 4600,
        estimatedCostUsd: 0.0021,
        modelName: 'gemini-3.6-flash',
        provider: 'google-gemini',
      },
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
      remoteContentHash: 'r'.repeat(64),
      stagedAt: '2026-04-19T12:00:00.000Z',
      message: 'Created Beehiiv [SUNDAY DRAFT] post_sunday_1.',
    } satisfies UpsertSundayDraftResult);

    mockEditionRepo = {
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

    let runSeq = 0;
    createRun = jest.fn(() => {
      runSeq += 1;
      return Promise.resolve({ id: `run-ops-5-${runSeq}` });
    });
    updateRun = jest.fn().mockResolvedValue(undefined);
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
        updateRun,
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
    expect(result.beehiiv?.action).toBe('refused_confirmed');
  });

  it('propagates usageTotals + aiInvoked, suppresses nested Firenze persistence, returns real beehiivAction, and supersedes prior approval run on replay', async () => {
    const first = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(first.beehiiv?.action).toBe('created');
    expect(generateNewsletter).toHaveBeenCalledWith(
      expect.objectContaining({
        windowKey,
        suppressNestedRunPersistence: true,
        startDate: expect.stringMatching(/^2026-04-21T04:00:00/),
        endDate: expect.stringMatching(/^2026-04-29T03:59:59/),
      }),
    );
    expect(updateRun).toHaveBeenCalledWith(
      'run-ops-5-1',
      expect.objectContaining({
        aiInvoked: true,
        usageTotals: expect.objectContaining({ cachedInputTokens: 3200 }),
      }),
    );
    expect(editionsByWindow.get(windowKey)?.spotlightMetadata).toMatchObject({
      stagedRemoteContentHash: 'r'.repeat(64),
    });

    // Second replay run supersedes run-ops-5-1 and re-links approval to run-ops-5-2
    upsertSundayDraft.mockResolvedValueOnce({
      action: 'updated',
      conflict: false,
      refusedConfirmed: false,
      postId: 'post_sunday_1',
      post: { id: 'post_sunday_1', title: '[SUNDAY DRAFT]', status: 'draft' },
      contentHash: 'b'.repeat(64),
      remoteContentHash: 'r2'.repeat(32),
      stagedAt: '2026-04-20T12:00:00.000Z',
      message: 'Updated.',
    });
    const second = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(second.beehiiv?.action).toBe('updated');
    expect(approvalsStore.get('approval-1')?.runId).toBe('run-ops-5-2');
    expect(transitionRunStatus).toHaveBeenCalledWith(
      'run-ops-5-1',
      'cancelled',
      expect.objectContaining({
        outputSummary: expect.objectContaining({
          supersededByRunId: 'run-ops-5-2',
        }),
      }),
    );
  });

  it('guards against 0 approved concerts and hard pre-flight lint errors without calling Beehiiv', async () => {
    findApprovedConcertEntities.mockResolvedValueOnce([]);
    findApprovedConcertEntities.mockResolvedValueOnce([]);
    const emptyRes = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(emptyRes.starterDraftStatus).toBe('fallback_pack_only');
    expect(emptyRes.beehiiv?.action).toBe('skipped');
    expect(generateNewsletter).not.toHaveBeenCalled();
    expect(upsertSundayDraft).not.toHaveBeenCalled();

    // Now return 1 concert, but Firenze produces a draft missing co-authors (hard lint error)
    generateNewsletter.mockResolvedValueOnce({
      newsletterDraft: '# Broken Draft\nNo co-authors here.',
      concertsCount: 1,
    });
    const lintFailRes = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(lintFailRes.starterDraftStatus).toBe('fallback_pack_only');
    expect(lintFailRes.beehiiv?.action).toBe('failed');
    expect(upsertSundayDraft).not.toHaveBeenCalled();
    expect(
      (editionsByWindow.get(windowKey)?.spotlightMetadata as any)?.lintErrors
        ?.length,
    ).toBeGreaterThan(0);
  });

  it('keeps dryRun strictly read-only without clobbering an existing staged edition', async () => {
    await service.runDeltaRefresh(windowKey, { skipSourceSync: true });
    expect(
      editionsByWindow.get(windowKey)?.spotlightMetadata?.starterDraftStatus,
    ).toBe('staged');

    const saveCallsBefore = mockEditionRepo.save.mock.calls.length;
    const dryRes = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
      dryRun: true,
    });

    expect(dryRes.starterDraftStatus).toBe('dry_run_skipped');
    expect(dryRes.beehiiv?.action).toBe('skipped');
    expect(mockEditionRepo.save.mock.calls.length).toBe(saveCallsBefore);
    expect(
      editionsByWindow.get(windowKey)?.spotlightMetadata?.starterDraftStatus,
    ).toBe('staged');
  });

  it('enforces Step 7b inner timeout with fallback_pack_only and transitions run to failed on uncaught Step 7a error', async () => {
    service.setStep7bInnerTimeoutMsForTesting(25);
    generateNewsletter.mockImplementationOnce(
      () => new Promise(() => undefined), // hangs forever
    );

    const timedOut = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(timedOut.starterDraftStatus).toBe('fallback_pack_only');
    expect(timedOut.beehiiv?.action).toBe('failed');
    expect(timedOut.message).toContain('inner timeout exceeded');

    // Uncaught Step 7a failure marks agent_runs row failed instead of stranding in running
    service.setStep7bInnerTimeoutMsForTesting(150_000);
    findApprovedConcertEntities.mockRejectedValueOnce(new Error('DB down'));
    await expect(
      service.runDeltaRefresh(windowKey, { skipSourceSync: true }),
    ).rejects.toThrow('DB down');
    expect(transitionRunStatus).toHaveBeenCalledWith(
      'run-ops-5-2',
      'failed',
      expect.objectContaining({
        terminalErrorCategory: 'DELTA_REFRESH_ERROR',
      }),
    );
  });

  it('recovers cleanly from Postgres 23505 unique race on newsletter_editions and runs Step 7a source sync deterministically', async () => {
    const existingConcurrent = {
      id: 'edition-race',
      windowKey,
      status: 'draft',
      featuredConcertIds: [],
      spotlightMetadata: {},
    } as unknown as NewsletterEdition;

    mockEditionRepo.save.mockImplementationOnce(() => {
      editionsByWindow.set(windowKey, existingConcurrent);
      const err = new Error('duplicate key value violates unique constraint');
      (err as any).code = '23505';
      return Promise.reject(err);
    });

    const res = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(res.starterDraftStatus).toBe('staged');
    expect(res.edition.id).toBe('edition-race');

    // Step 7a source sync passes deterministicOnly: true to reconciliationService and Step 7b omits inlineArtifacts
    const reconcileFeedEvent = jest.fn().mockResolvedValue({
      proposal: { id: 'p-1' },
      isDuplicate: false,
    });
    const fetchAllEvents = jest.fn().mockResolvedValue({
      items: [
        {
          id: 'evt-ical-1',
          summary: 'Dr. Bacon at Pour House',
          start: { dateTime: '2026-04-24T23:00:00.000Z' },
        },
      ],
    });
    const sourceRepo = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'src-1',
          sourceType: 'ical',
          url: 'https://example.com/cal.ics',
          isActive: true,
        },
      ]),
    };

    const deterministicService = new SundayCatalogIntelligenceWorkflowService(
      new WeeklyContentBriefService({
        findApprovedConcertEntities,
      } as unknown as NewsletterCatalogService),
      { compileRundown } as unknown as PriorWeekRundownService,
      { generateNewsletter } as unknown as NewsletterService,
      { upsertSundayDraft } as unknown as BeehiivService,
      mockEditionRepo as unknown as Repository<NewsletterEdition>,
      undefined,
      sourceRepo as any,
      undefined,
      undefined,
      undefined,
      new OpsArtifactStore(),
      { reconcileFeedEvent } as any,
      { fetchAllEvents } as any,
    );

    const ctx = {
      runId: 'run-det-1',
      workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
      workflowVersion: 'v1',
      windowKey,
      triggerType: 'manual' as const,
      dryRun: false,
      attemptCount: 1,
      signal: new AbortController().signal,
      priorOutputs: {},
      recordUsage: jest.fn(),
      markAiInvoked: jest.fn(),
      markFallbackUsed: jest.fn(),
      reportItemCounts: jest.fn(),
    };
    const step7aOut = await deterministicService.executeStep7a(
      { windowKey, skipSourceSync: false },
      ctx,
    );
    expect(reconcileFeedEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({ sourceId: 'src-1' }),
      }),
      { deterministicOnly: true },
    );

    const step7bOut = await deterministicService.executeStep7b(step7aOut, ctx);
    expect('inlineArtifacts' in step7bOut).toBe(false);
  });
});
