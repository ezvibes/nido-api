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
    findOneOrFail: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
    createQueryBuilder: jest.Mock;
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
      findOneOrFail: jest.fn(async ({ where }) => {
        const edition = Array.from(editionsByWindow.values()).find(
          (ed) => ed.id === where.id,
        );
        if (!edition) throw new Error('Edition not found');
        return {
          ...edition,
          spotlightMetadata: { ...edition.spotlightMetadata },
        };
      }),
      update: jest.fn(async (criteria, values) => {
        const edition = Array.from(editionsByWindow.values()).find((ed) =>
          Object.entries(criteria).every(([key, value]) => ed[key] === value),
        );
        if (!edition) return { affected: 0 };
        Object.assign(edition, values);
        return { affected: 1 };
      }),
      createQueryBuilder: jest.fn(() => {
        let values: Record<string, any> = {};
        const parameters: Record<string, any> = {};
        const conditions: string[] = [];
        const builder = {
          update: jest.fn().mockReturnThis(),
          set: jest.fn((value) => {
            values = value;
            return builder;
          }),
          setParameter: jest.fn((key, value) => {
            parameters[key] = value;
            return builder;
          }),
          where: jest.fn((sql, params) => {
            conditions.push(sql);
            Object.assign(parameters, params);
            return builder;
          }),
          andWhere: jest.fn((sql, params) => {
            conditions.push(sql);
            Object.assign(parameters, params);
            return builder;
          }),
          execute: jest.fn(async () => {
            const edition = Array.from(editionsByWindow.values()).find(
              (ed) => ed.id === parameters.id,
            );
            if (!edition) return { affected: 0 };
            if (
              !parameters.owner &&
              values.draftStagingOwner &&
              edition.draftStagingOwner &&
              edition.draftStagingExpiresAt &&
              edition.draftStagingExpiresAt > new Date()
            )
              return { affected: 0 };
            if (
              parameters.owner &&
              (edition.draftStagingOwner !== parameters.owner ||
                !edition.draftStagingExpiresAt ||
                edition.draftStagingExpiresAt <= new Date())
            )
              return { affected: 0 };
            for (const [key, value] of Object.entries(values)) {
              if (key === 'spotlightMetadata') {
                edition.spotlightMetadata = {
                  ...edition.spotlightMetadata,
                  ...JSON.parse(
                    parameters.packMetadata ?? parameters.stagingMetadata,
                  ),
                };
              } else if (
                key === 'draftStagingExpiresAt' &&
                typeof value === 'function'
              ) {
                edition.draftStagingExpiresAt = new Date(Date.now() + 240_000);
              } else if (value !== undefined) edition[key] = value;
            }
            return { affected: 1 };
          }),
        };
        return builder;
      }),
    };

    const mockProposalRepo = {
      find: jest.fn(() => Promise.resolve(pendingProposals)),
    };

    const mockApprovalRepo = {
      find: jest.fn(() => Promise.resolve(Array.from(approvalsStore.values()))),
      findOne: jest.fn(async ({ where }: { where: { id: string } }) => {
        const row = approvalsStore.get(where.id);
        return row ? { ...row, payload: { ...row.payload } } : null;
      }),
      save: jest.fn((req: AgentApprovalRequest) => {
        approvalsStore.set(req.id, req);
        return Promise.resolve(req);
      }),
      createQueryBuilder: jest.fn(() => {
        let values: any;
        const params: any = {};
        const builder = {
          update: jest.fn().mockReturnThis(),
          setParameter: jest.fn((key, value) => {
            params[key] = value;
            return builder;
          }),
          set: jest.fn((value) => {
            values = value;
            return builder;
          }),
          where: jest.fn((_sql, bindings) => {
            Object.assign(params, bindings);
            return builder;
          }),
          andWhere: jest.fn((_sql, bindings) => {
            Object.assign(params, bindings);
            return builder;
          }),
          execute: jest.fn(async () => {
            const edition = Array.from(editionsByWindow.values()).find(
              (ed) => ed.id === params.editionId,
            );
            if (
              edition?.draftStagingOwner !== params.owner ||
              !edition?.draftStagingExpiresAt ||
              edition.draftStagingExpiresAt <= new Date()
            )
              return { affected: 0 };
            const row = approvalsStore.get(params.approvalId);
            if (!row) return { affected: 0 };
            Object.assign(row, values, {
              payload: JSON.parse(params.approvalPayload),
            });
            return { affected: 1 };
          }),
        };
        return builder;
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

  it('never stages or changes the edition when generation resolves after timeout', async () => {
    const generated = await generateNewsletter();
    let finish!: (value: typeof generated) => void;
    generateNewsletter.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    service.setStep7bInnerTimeoutMsForTesting(10);

    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(result.starterDraftStatus).toBe('fallback_pack_only');
    finish(generated);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(upsertSundayDraft).not.toHaveBeenCalled();
    expect(
      editionsByWindow.get(windowKey)?.spotlightMetadata?.starterDraftStatus,
    ).toBe('fallback_pack_only');
    expect(editionsByWindow.get(windowKey)?.draftStagingOwner).toBeNull();
  });

  it('aborts the Beehiiv request and fences late results after timeout', async () => {
    const staged = await upsertSundayDraft();
    upsertSundayDraft.mockClear();
    let finish!: (value: typeof staged) => void;
    let requestSignal!: AbortSignal;
    upsertSundayDraft.mockImplementationOnce(({ signal }) => {
      requestSignal = signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    service.setStep7bInnerTimeoutMsForTesting(10);
    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(result.starterDraftStatus).toBe('fallback_pack_only');
    expect(requestSignal.aborted).toBe(true);
    finish(staged);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(editionsByWindow.get(windowKey)?.beehiivPostId).toBeUndefined();
    expect(
      editionsByWindow.get(windowKey)?.spotlightMetadata?.starterDraftStatus,
    ).toBe('fallback_pack_only');
  });

  it('shares a per-edition claim across instances and reloads the saved post on retry', async () => {
    const generated = await generateNewsletter();
    generateNewsletter.mockClear();
    let finish!: (value: typeof generated) => void;
    generateNewsletter.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = service.runDeltaRefresh(windowKey, { skipSourceSync: true });
    while (!finish) await new Promise((resolve) => setTimeout(resolve, 1));
    const second = new SundayCatalogIntelligenceWorkflowService(
      (service as any).weeklyContentBriefService,
      (service as any).priorWeekRundownService,
      (service as any).newsletterService,
      (service as any).beehiivService,
      mockEditionRepo as any,
      (service as any).proposalRepository,
      undefined,
      (service as any).approvalRepository,
      undefined,
      (service as any).agentOpsPersistence,
      (service as any).artifactStore,
    );
    const overlapping = await second.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(overlapping.beehiiv?.action).toBe('skipped');
    expect(generateNewsletter).toHaveBeenCalledTimes(1);
    finish(generated);
    await first;
    expect(upsertSundayDraft).toHaveBeenCalledTimes(1);
    await second.runDeltaRefresh(windowKey, { skipSourceSync: true });
    expect(upsertSundayDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ existingPostId: 'post_sunday_1' }),
    );
  });

  it('does not overwrite fallback approval state when an approval read completes after timeout', async () => {
    const repo = (service as any).approvalRepository;
    let resume!: () => void;
    repo.findOne.mockImplementationOnce(
      ({ where }) =>
        new Promise((resolve) => {
          resume = () =>
            resolve({ ...approvalsStore.get(where.id), payload: {} });
        }),
    );
    service.setStep7bInnerTimeoutMsForTesting(10);
    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });
    expect(result.starterDraftStatus).toBe('fallback_pack_only');
    resume();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      Array.from(approvalsStore.values())[0].payload.starterDraftStatus,
    ).toBe('fallback_pack_only');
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

  it('performs strictly zero persistence mutations when runDeltaRefresh is called with dryRun: true', async () => {
    const agentOpsPersistence = (service as any).agentOpsPersistence;
    const approvalRepo = (service as any).approvalRepository;
    const artifactStore = (service as any).artifactStore;
    const persistArtifactSpy = jest.spyOn(artifactStore, 'persistArtifact');

    const result = await service.runDeltaRefresh(windowKey, {
      dryRun: true,
      skipSourceSync: true,
      initiatedByPrincipal: 'evan@ezvibes.us',
    });

    expect(result.runId).toBeNull();
    expect(result.starterDraftStatus).toBe('dry_run_skipped');
    expect(agentOpsPersistence.createRun).not.toHaveBeenCalled();
    expect(agentOpsPersistence.transitionRunStatus).not.toHaveBeenCalled();
    expect(mockEditionRepo.save).not.toHaveBeenCalled();
    expect(approvalRepo.save).not.toHaveBeenCalled();
    expect(persistArtifactSpy).not.toHaveBeenCalled();
    expect(upsertSundayDraft).not.toHaveBeenCalled();
    expect(generateNewsletter).not.toHaveBeenCalled();
  });

  it('propagates nested ADK sessionId to parent AgentRun and strips LLM preamble/HTML Snippet before staging (#279)', async () => {
    const agentOpsPersistence = (service as any).agentOpsPersistence;
    generateNewsletter.mockResolvedValueOnce({
      newsletterDraft: [
        'Here is the drafted weekly live music newsletter for April 21 – April 28, 2026.',
        '',
        'HTML Snippet',
        '```markdown',
        '# EZ Vibes Weekly Top Picks: Apr 21 – Apr 28',
        '**Evan Bonertz & Camille Tate**',
        '',
        '## Top Picks Schedule',
        '### Friday, April 24',
        '[**Dr. Bacon**](https://tickets.example.com/dr-bacon)',
        '**The Pour House** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
        '**_The Vibe:_** _Brass-heavy Raleigh funk grooves all night._',
        '```',
      ].join('\n'),
      concertsCount: 1,
      sessionId: 'adk-session-ops5-279',
    });

    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });

    expect(result.starterDraftStatus).toBe('staged');
    const stagedPayload = upsertSundayDraft.mock.calls[0][0];
    expect(stagedPayload.htmlContent).not.toContain('Here is the drafted');
    expect(stagedPayload.htmlContent).not.toContain('HTML Snippet');
    expect(stagedPayload.htmlContent).toContain('Dr. Bacon');

    expect(agentOpsPersistence.transitionRunStatus).toHaveBeenCalledWith(
      expect.any(String),
      'waiting_for_approval',
      expect.objectContaining({
        externalEvidenceRef: 'session:adk-session-ops5-279',
        outputSummary: expect.objectContaining({
          adkSessionId: 'adk-session-ops5-279',
        }),
      }),
    );
  });

  it('blocks Beehiiv staging in Step 7b (fallback_pack_only) when Firenze outputs ungrounded/fabricated shows not in the approved catalog (#279 Stage 2)', async () => {
    generateNewsletter.mockResolvedValueOnce({
      newsletterDraft: [
        '# EZ Vibes Weekly Top Picks: Apr 21 – Apr 28, 2026',
        '**Evan Bonertz & Camille Tate**',
        '',
        '## Weekly Top Picks Schedule',
        '### Friday, April 24',
        '[**Dr. Bacon**](https://tickets.example.com/concert-approved-1), Big Fur',
        '**The Pour House Music Hall** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
        '**_The Vibe:_** _Brass-heavy Raleigh funk heater._',
        '',
        '### Saturday, April 25',
        '[**Toubab Krewe**](https://example.com/fake-toubab)',
        "**Cat's Cradle** – Carrboro, NC • Doors 7:00 PM / Show 8:00 PM",
        '**_The Vibe:_** _Fabricated show padded from Priority Artist Radar._',
      ].join('\n'),
      concertsCount: 1,
      sessionId: 'adk-session-hallucinated-279',
    });

    const result = await service.runDeltaRefresh(windowKey, {
      skipSourceSync: true,
    });

    expect(result.starterDraftStatus).toBe('fallback_pack_only');
    expect(result.beehiiv?.action).toBe('failed');
    expect(result.message).toContain(
      'Ungrounded show in Top Picks Schedule: "Toubab Krewe"',
    );
    expect(upsertSundayDraft).not.toHaveBeenCalled();

    const edition = editionsByWindow.get(windowKey);
    expect(edition?.spotlightMetadata?.lintValid).toBe(false);
    expect(edition?.spotlightMetadata?.lintErrors).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'Ungrounded show in Top Picks Schedule: "Toubab Krewe"',
        ),
      ]),
    );
  });
});
