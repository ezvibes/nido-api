import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  type AgentUsageTotals,
  ArtifactRef,
  ArtifactRefSchema,
  WorkflowDefinition,
  WorkflowStepContext,
} from '../contracts';
import { mergeAgentUsageTotals } from '../common/ai/gemini-usage.util';
import { AgentOpsPersistenceService } from '../apis/agents/agent-ops-persistence.service';
import { WorkflowRunnerService } from '../apis/agents/workflow-runner.service';
import { AgentApprovalRequest } from '../apis/agents/entities/agent-approval-request.entity';
import { OpsArtifactStore } from '../apis/agents/ops-artifact-store.service';
import { CatalogChangeProposal } from '../apis/concerts/entities/catalog-change-proposal.entity';
import { CatalogSource } from '../apis/concerts/entities/catalog-source.entity';
import { CatalogReconciliationService } from '../concert-sync/services/catalog-reconciliation.service';
import { IcalCalendarClientService } from '../concert-sync/services/ical-calendar-client.service';
import { NewsletterEdition } from './entities/newsletter-edition.entity';
import { WeeklyContentBriefService } from './weekly-content-brief.service';
import { PriorWeekRundownService } from './prior-week-rundown.service';
import { NewsletterService } from './newsletter.service';
import { BeehiivService, UpsertSundayDraftResult } from './beehiiv.service';
import { compileNewsletterDraft } from './newsletter-draft-compiler.util';
import {
  getUpcomingTuesdayWindowKey,
  resolveCanonicalEditionWindow,
} from './newsletter-window.util';

export const SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID =
  'ops.sunday-catalog-intelligence@v1';

export const STEP_7B_INNER_TIMEOUT_MS = 150_000;

export type StarterDraftStatus =
  | 'pending'
  | 'staged'
  | 'fallback_pack_only'
  | 'external_edit_conflict'
  | 'refused_confirmed'
  | 'dry_run_skipped';

export type Step7bBeehiivAction =
  | UpsertSundayDraftResult['action']
  | 'skipped'
  | 'failed';

export interface ChangeDigestSummary {
  generatedAt: string;
  windowKey: string;
  totalPendingProposals: number;
  pendingByType: {
    add: number;
    update: number;
    cancel: number;
  };
  pendingProposalIds: string[];
  activeSourcesSynced: number;
  sourceSyncErrors: string[];
}

export interface DeltaRefreshOptions {
  forceOverwrite?: boolean;
  skipSourceSync?: boolean;
  dryRun?: boolean;
  initiatedByPrincipal?: string | null;
}

export interface DeltaRefreshResult {
  windowKey: string;
  dateRangeLabel: string;
  runId: string | null;
  approvalRequestId: string | null;
  starterDraftStatus: StarterDraftStatus;
  conflict: boolean;
  refusedConfirmed: boolean;
  canForceOverwrite: boolean;
  message: string;
  edition: {
    id: string;
    windowKey: string;
    status: string;
    beehiivPostId: string | null;
    draftStagedAt: string | null;
    featuredConcertIds: string[];
  };
  changeDigest: ChangeDigestSummary;
  editorialPackSummary: {
    totalCandidates: number;
    horizonCandidates: number;
    coBillNotesCount: number;
    socialConceptsCount: number;
  };
  artifacts: ArtifactRef[];
  beehiiv?: {
    action: Step7bBeehiivAction;
    postId: string | null;
    editUrl?: string;
    externalUpdatedAt?: string | null;
  };
}

const Step7aInputSchema = z
  .object({
    windowKey: z.string().optional(),
    forceOverwrite: z.boolean().optional(),
    skipSourceSync: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .passthrough();

const Step7aOutputSchema = z.object({
  windowKey: z.string(),
  dateRangeLabel: z.string(),
  editionId: z.string(),
  approvalRequestId: z.string().nullable(),
  approvedConcertIds: z.array(z.string()),
  approvedCatalogShows: z
    .array(
      z.object({
        title: z.string(),
        venue: z.string().optional(),
        artists: z.string().optional(),
      }),
    )
    .optional(),
  approvedCandidatesCount: z.number().int().nonnegative(),
  horizonCandidatesCount: z.number().int().nonnegative(),
  coBillNotesCount: z.number().int().nonnegative(),
  socialConceptsCount: z.number().int().nonnegative(),
  changeDigest: z.object({
    generatedAt: z.string(),
    windowKey: z.string(),
    totalPendingProposals: z.number().int().nonnegative(),
    pendingByType: z.object({
      add: z.number().int().nonnegative(),
      update: z.number().int().nonnegative(),
      cancel: z.number().int().nonnegative(),
    }),
    pendingProposalIds: z.array(z.string()),
    activeSourcesSynced: z.number().int().nonnegative(),
    sourceSyncErrors: z.array(z.string()),
  }),
  artifacts: z.array(ArtifactRefSchema),
  inlineArtifacts: z.record(z.string(), z.unknown()).optional(),
  forceOverwrite: z.boolean().optional(),
  dryRun: z.boolean().optional(),
});

const Step7bOutputSchema = z.object({
  windowKey: z.string(),
  dateRangeLabel: z.string(),
  editionId: z.string(),
  approvalRequestId: z.string().nullable(),
  starterDraftStatus: z.enum([
    'pending',
    'staged',
    'fallback_pack_only',
    'external_edit_conflict',
    'refused_confirmed',
    'dry_run_skipped',
  ]),
  beehiivAction: z.enum([
    'created',
    'updated',
    'conflict_external_edit',
    'refused_confirmed',
    'skipped',
    'failed',
  ]),
  conflict: z.boolean(),
  refusedConfirmed: z.boolean(),
  canForceOverwrite: z.boolean(),
  beehiivPostId: z.string().nullable(),
  beehiivEditUrl: z.string().nullable().optional(),
  externalUpdatedAt: z.string().nullable().optional(),
  lintValid: z.boolean().nullable(),
  lintWarningsCount: z.number().int().nonnegative(),
  adkSessionId: z.string().nullable().optional(),
  errorMessage: z.string().nullable(),
  message: z.string(),
  artifacts: z.array(ArtifactRefSchema),
  changeDigest: Step7aOutputSchema.shape.changeDigest,
  approvedCandidatesCount: z.number().int().nonnegative(),
  horizonCandidatesCount: z.number().int().nonnegative(),
  coBillNotesCount: z.number().int().nonnegative(),
  socialConceptsCount: z.number().int().nonnegative(),
});

type Step7aOutput = z.infer<typeof Step7aOutputSchema>;
type Step7bOutput = z.infer<typeof Step7bOutputSchema>;

@Injectable()
export class SundayCatalogIntelligenceWorkflowService implements OnModuleInit {
  private readonly logger = new Logger(
    SundayCatalogIntelligenceWorkflowService.name,
  );
  private step7bInnerTimeoutMs = STEP_7B_INNER_TIMEOUT_MS;

  constructor(
    private readonly weeklyContentBriefService: WeeklyContentBriefService,
    private readonly priorWeekRundownService: PriorWeekRundownService,
    private readonly newsletterService: NewsletterService,
    private readonly beehiivService: BeehiivService,
    @InjectRepository(NewsletterEdition)
    private readonly editionRepository: Repository<NewsletterEdition>,
    @Optional()
    @InjectRepository(CatalogChangeProposal)
    private readonly proposalRepository?: Repository<CatalogChangeProposal>,
    @Optional()
    @InjectRepository(CatalogSource)
    private readonly sourceRepository?: Repository<CatalogSource>,
    @Optional()
    @InjectRepository(AgentApprovalRequest)
    private readonly approvalRepository?: Repository<AgentApprovalRequest>,
    @Optional()
    private readonly workflowRunner?: WorkflowRunnerService,
    @Optional()
    private readonly agentOpsPersistence?: AgentOpsPersistenceService,
    @Optional()
    private readonly artifactStore?: OpsArtifactStore,
    @Optional()
    private readonly reconciliationService?: CatalogReconciliationService,
    @Optional()
    private readonly icalClient?: IcalCalendarClientService,
  ) {}

  /**
   * Test hook to override the inner Step 7b fault-isolation timeout cleanly without real waits.
   */
  setStep7bInnerTimeoutMsForTesting(ms: number): void {
    this.step7bInnerTimeoutMs = ms;
  }

  onModuleInit(): void {
    if (this.workflowRunner) {
      this.workflowRunner.registerWorkflow(this.buildWorkflowDefinition());
      this.logger.log(
        `Registered workflow "${SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID}" with WorkflowRunnerService.`,
      );
    }
  }

  buildWorkflowDefinition(): WorkflowDefinition {
    return {
      workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
      workflowVersion: 'v1',
      agentKey: 'firenze',
      defaultExecutorType: 'hybrid',
      approvalGatePolicy: 'required_before_external_staging',
      defaultMaxAttempts: 2,
      steps: [
        {
          stepKey: 'sunday_pack_commit',
          description:
            'Step 7a (100% Deterministic): Sync active sources into proposals, compute Change Digest + Prior-Week Rundown + Editorial Pack (approved active concerts only), persist SHA-256 artifacts, and upsert 1 newsletter_editions + 1 agent_approval_requests row per windowKey.',
          executorType: 'deterministic',
          timeoutMs: 120_000,
          inputSchema: Step7aInputSchema,
          outputSchema: Step7aOutputSchema,
          execute: (input, ctx) => this.executeStep7a(input, ctx),
        },
        {
          stepKey: 'firenze_sunday_draft',
          description:
            'Step 7b (Fault-Isolated): Compile Firenze prose strictly over approved concerts, validate via compileNewsletterDraft, and upsert at most 1 [SUNDAY DRAFT] in Beehiiv with external edit guard.',
          executorType: 'agent',
          timeoutMs: 180_000,
          inputSchema: Step7aOutputSchema,
          outputSchema: Step7bOutputSchema,
          execute: (input, ctx) => this.executeStep7b(input, ctx),
        },
      ],
    };
  }

  /**
   * Executes Monday Delta Refresh (or manual re-run) for a specific canonical windowKey.
   * Recomputes Step 7a deterministically and runs fault-isolated Step 7b with optional forceOverwrite.
   */
  async runDeltaRefresh(
    rawWindowKey: string,
    options: DeltaRefreshOptions = {},
  ): Promise<DeltaRefreshResult> {
    const canonical = resolveCanonicalEditionWindow(rawWindowKey);
    const run =
      !options.dryRun && this.agentOpsPersistence
        ? await this.agentOpsPersistence.createRun({
            agentKey: 'firenze',
            workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
            workflowVersion: 'v1',
            windowKey: canonical.windowKey,
            triggerType: 'manual',
            executorType: 'hybrid',
            initiatedByPrincipal: options.initiatedByPrincipal ?? null,
            inputSummary: {
              mode: 'delta_refresh',
              windowKey: canonical.windowKey,
              forceOverwrite: Boolean(options.forceOverwrite),
              skipSourceSync: Boolean(options.skipSourceSync),
              dryRun: Boolean(options.dryRun),
            },
          })
        : null;

    if (!options.dryRun && run && this.agentOpsPersistence) {
      await this.agentOpsPersistence.transitionRunStatus(run.id, 'running');
    }

    let accumulatedUsage: AgentUsageTotals | null = null;
    let aiInvoked = false;

    const controller = new AbortController();
    const ctx: WorkflowStepContext = {
      runId: run?.id ?? `delta-${canonical.windowKey}`,
      workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
      workflowVersion: 'v1',
      windowKey: canonical.windowKey,
      triggerType: 'manual',
      dryRun: Boolean(options.dryRun),
      attemptCount: 1,
      signal: controller.signal,
      priorOutputs: {},
      recordUsage: (usage) => {
        accumulatedUsage = accumulatedUsage
          ? mergeAgentUsageTotals(accumulatedUsage, usage)
          : usage;
      },
      markAiInvoked: () => {
        aiInvoked = true;
      },
      markFallbackUsed: () => undefined,
      reportItemCounts: () => undefined,
    };

    try {
      const step7a = await this.executeStep7a(
        {
          windowKey: canonical.windowKey,
          forceOverwrite: Boolean(options.forceOverwrite),
          skipSourceSync: options.skipSourceSync ?? true,
          dryRun: Boolean(options.dryRun),
        },
        ctx,
      );

      const step7b = await this.executeStep7b(step7a, ctx);

      if (run && this.agentOpsPersistence) {
        if (
          aiInvoked &&
          typeof this.agentOpsPersistence.updateRun === 'function'
        ) {
          await this.agentOpsPersistence.updateRun(run.id, {
            aiInvoked: true,
            ...(accumulatedUsage ? { usageTotals: accumulatedUsage } : {}),
          });
        }
        await this.agentOpsPersistence.transitionRunStatus(
          run.id,
          options.dryRun ? 'succeeded' : 'waiting_for_approval',
          {
            ...(step7b.adkSessionId
              ? { externalEvidenceRef: `session:${step7b.adkSessionId}` }
              : {}),
            outputSummary: {
              windowKey: canonical.windowKey,
              starterDraftStatus: step7b.starterDraftStatus,
              beehiivAction: step7b.beehiivAction,
              conflict: step7b.conflict,
              refusedConfirmed: step7b.refusedConfirmed,
              beehiivPostId: step7b.beehiivPostId,
              approvalRequestId: step7b.approvalRequestId,
              ...(step7b.adkSessionId
                ? { adkSessionId: step7b.adkSessionId }
                : {}),
              artifacts: step7a.artifacts,
              ...(step7a.inlineArtifacts
                ? { inlineArtifacts: step7a.inlineArtifacts }
                : {}),
            },
            ...(accumulatedUsage ? { usageTotals: accumulatedUsage } : {}),
          },
        );
      }

      const updatedEdition = await this.editionRepository.findOne({
        where: { windowKey: canonical.windowKey },
      });

      return {
        windowKey: canonical.windowKey,
        dateRangeLabel: canonical.dateRangeLabel,
        runId: run?.id ?? null,
        approvalRequestId: step7b.approvalRequestId,
        starterDraftStatus: step7b.starterDraftStatus,
        conflict: step7b.conflict,
        refusedConfirmed: step7b.refusedConfirmed,
        canForceOverwrite: step7b.canForceOverwrite,
        message: step7b.message,
        edition: {
          id: updatedEdition?.id ?? step7a.editionId,
          windowKey: canonical.windowKey,
          status: updatedEdition?.status ?? 'draft',
          beehiivPostId: updatedEdition?.beehiivPostId ?? step7b.beehiivPostId,
          draftStagedAt: updatedEdition?.draftStagedAt
            ? updatedEdition.draftStagedAt.toISOString()
            : null,
          featuredConcertIds:
            updatedEdition?.featuredConcertIds ?? step7a.approvedConcertIds,
        },
        changeDigest: step7a.changeDigest,
        editorialPackSummary: {
          totalCandidates: step7a.approvedCandidatesCount,
          horizonCandidates: step7a.horizonCandidatesCount,
          coBillNotesCount: step7a.coBillNotesCount,
          socialConceptsCount: step7a.socialConceptsCount,
        },
        artifacts: step7a.artifacts,
        beehiiv: {
          action: step7b.beehiivAction,
          postId: step7b.beehiivPostId,
          editUrl: step7b.beehiivEditUrl ?? undefined,
          externalUpdatedAt: step7b.externalUpdatedAt ?? null,
        },
      };
    } catch (err) {
      if (run && this.agentOpsPersistence) {
        try {
          await this.agentOpsPersistence.transitionRunStatus(run.id, 'failed', {
            terminalErrorCategory: 'DELTA_REFRESH_ERROR',
            outputSummary: {
              windowKey: canonical.windowKey,
              error: err instanceof Error ? err.message : String(err),
            },
            ...(accumulatedUsage ? { usageTotals: accumulatedUsage } : {}),
          });
        } catch (transitionErr) {
          this.logger.warn(
            `Failed to transition run ${run.id} to failed after delta refresh error: ${transitionErr instanceof Error ? transitionErr.message : String(transitionErr)}`,
          );
        }
      }
      throw err;
    }
  }

  /**
   * Step 7a (100% Deterministic):
   * 1. Sync active catalog sources into proposals (proposals only, never auto-approving).
   * 2. Compute Change Digest, Prior-Week Rundown, and Editorial Pack (approved active concerts only).
   * 3. Persist SHA-256 artifacts via OpsArtifactStore (GCS or DB fallback; read-only in dryRun).
   * 4. Upsert 1 newsletter_editions row + 1 agent_approval_requests row per windowKey (skipped in dryRun).
   */
  async executeStep7a(
    input: z.infer<typeof Step7aInputSchema>,
    ctx: WorkflowStepContext,
  ): Promise<Step7aOutput> {
    const windowKey =
      input.windowKey?.trim() ||
      ctx.windowKey?.trim() ||
      getUpcomingTuesdayWindowKey();
    const canonical = resolveCanonicalEditionWindow(windowKey);
    const dryRun = Boolean(input.dryRun ?? ctx.dryRun);
    const skipSourceSync = Boolean(input.skipSourceSync);

    // 1. Active source sync (proposals only — never auto-approves concerts, 100% deterministic)
    const syncOutcome = await this.syncActiveSourcesProposalsOnly({
      dryRun,
      skipSourceSync,
      windowStart: canonical.windowStart,
      windowEnd: canonical.horizonEnd,
    });

    // 2. Change Digest (pending proposals breakdown)
    const changeDigest = await this.buildChangeDigest(
      canonical.windowKey,
      syncOutcome,
    );

    // 3. Prior-Week Rundown (deterministic 0% LLM, excluding active window)
    let priorWeekRundown: unknown = null;
    try {
      priorWeekRundown = await this.priorWeekRundownService.compileRundown({
        includeInstagram: false,
        excludeWindowKey: canonical.windowKey,
      });
    } catch (err) {
      this.logger.warn(
        `PriorWeekRundownService failed during Step 7a: ${err instanceof Error ? err.message : String(err)}`,
      );
      priorWeekRundown = {
        unavailable: true,
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    // 4. Canonical Editorial Pack (strictly active & admin-approved concerts only)
    const editorialPack = await this.weeklyContentBriefService.generateBrief({
      windowKey: canonical.windowKey,
      limit: 30,
      includeHorizon: true,
      includeDistributionAudit: true,
      includeSocialConcepts: true,
      persistRun: false,
    });

    // 5. Persist SHA-256 artifacts via OpsArtifactStore (strictly read-only during dryRun)
    const artifactStore = this.artifactStore ?? new OpsArtifactStore();
    const artifactPayloads: Array<{ kind: string; payload: unknown }> = [
      { kind: 'source_sync_snapshot', payload: syncOutcome },
      { kind: 'change_digest', payload: changeDigest },
      { kind: 'prior_week_rundown', payload: priorWeekRundown },
      { kind: 'editorial_pack', payload: editorialPack },
    ];

    let artifacts: ArtifactRef[];
    const inlineArtifacts: Record<string, unknown> = {};

    if (dryRun) {
      const retrievedAt = new Date().toISOString();
      artifacts = artifactPayloads.map(({ kind, payload }) => {
        const { sha256 } = artifactStore.computeSha256(payload);
        return ArtifactRefSchema.parse({
          kind,
          uri: `dryrun://ops-artifacts/${canonical.windowKey}/${ctx.runId}/${kind}-${sha256.slice(0, 12)}`,
          sha256,
          retrievedAt,
        });
      });
    } else {
      const persistedArtifacts = await Promise.all(
        artifactPayloads.map(({ kind, payload }) =>
          artifactStore.persistArtifact({
            runId: ctx.runId,
            windowKey: canonical.windowKey,
            kind,
            payload,
          }),
        ),
      );
      artifacts = persistedArtifacts.map((a) => a.ref);
      for (const item of persistedArtifacts) {
        if (item.storageBackend === 'db_fallback' && item.inlinePayload) {
          inlineArtifacts[item.ref.kind] = item.inlinePayload;
        }
      }
    }

    const approvedConcertIds = editorialPack.candidates.map((c) => c.concertId);
    const approvedCatalogShows = editorialPack.candidates.map((c) => ({
      title: c.title,
      venue: c.venueName,
      artists: c.artists.length > 0 ? c.artists.join(', ') : undefined,
    }));

    // 6. Upsert 1 newsletter_editions row per windowKey (strictly read-only in dryRun)
    let edition = await this.editionRepository.findOne({
      where: { windowKey: canonical.windowKey },
    });

    let editionId = edition?.id ?? `dryrun-${canonical.windowKey}`;
    let approvalRequestId: string | null = null;

    if (!dryRun) {
      const existingMeta =
        edition?.spotlightMetadata &&
        typeof edition.spotlightMetadata === 'object'
          ? { ...edition.spotlightMetadata }
          : {};

      const nextMeta: Record<string, unknown> = {
        dateRangeLabel: canonical.dateRangeLabel,
        starterDraftStatus:
          (existingMeta.starterDraftStatus as string | undefined) ?? 'pending',
        artifacts,
        changeDigest,
        editorialPackSummary: {
          totalCandidates: editorialPack.totalCandidates,
          horizonCandidates: editorialPack.horizonCandidates?.length ?? 0,
          coBillNotesCount: editorialPack.coBillNotes?.length ?? 0,
          socialConceptsCount: editorialPack.socialConcepts?.length ?? 0,
        },
        lastPackCommittedAt: new Date().toISOString(),
      };

      const isNewEdition = !edition;
      if (!edition) {
        edition = this.editionRepository.create({
          windowKey: canonical.windowKey,
          status: 'draft',
          featuredConcertIds: approvedConcertIds,
          spotlightMetadata: nextMeta,
        });
      } else {
        edition.featuredConcertIds = approvedConcertIds;
        edition.spotlightMetadata = { ...existingMeta, ...nextMeta };
      }

      try {
        if (isNewEdition) {
          edition = await this.editionRepository.save(edition);
        } else {
          await this.updateEditorialPack(edition, nextMeta);
        }
      } catch (saveErr) {
        const pgErr = saveErr as { code?: string };
        if (pgErr?.code !== '23505') {
          throw saveErr;
        }
        // Concurrent insert race on newsletter_editions.window_key — reload and update.
        const reloaded = await this.editionRepository.findOne({
          where: { windowKey: canonical.windowKey },
        });
        if (!reloaded) {
          throw saveErr;
        }
        reloaded.featuredConcertIds = approvedConcertIds;
        reloaded.spotlightMetadata = {
          ...(reloaded.spotlightMetadata ?? {}),
          ...nextMeta,
        };
        await this.updateEditorialPack(reloaded, nextMeta);
        edition = reloaded;
      }
      editionId = edition.id;

      // 7. Upsert 1 agent_approval_requests row per windowKey
      approvalRequestId = await this.upsertWindowApprovalRequest({
        runId: ctx.runId,
        windowKey: canonical.windowKey,
        dateRangeLabel: canonical.dateRangeLabel,
        editionId: edition.id,
        approvedCandidatesCount: editorialPack.totalCandidates,
        horizonCandidatesCount: editorialPack.horizonCandidates?.length ?? 0,
        changeDigest,
        artifacts,
        starterDraftStatus: 'pending',
      });
    }

    ctx.reportItemCounts({
      itemsIn: changeDigest.totalPendingProposals,
      itemsOut: editorialPack.totalCandidates,
    });

    return {
      windowKey: canonical.windowKey,
      dateRangeLabel: canonical.dateRangeLabel,
      editionId,
      approvalRequestId,
      approvedConcertIds,
      approvedCatalogShows,
      approvedCandidatesCount: editorialPack.totalCandidates,
      horizonCandidatesCount: editorialPack.horizonCandidates?.length ?? 0,
      coBillNotesCount: editorialPack.coBillNotes?.length ?? 0,
      socialConceptsCount: editorialPack.socialConcepts?.length ?? 0,
      changeDigest,
      artifacts,
      ...(Object.keys(inlineArtifacts).length > 0 ? { inlineArtifacts } : {}),
      forceOverwrite: Boolean(input.forceOverwrite),
      dryRun,
    };
  }

  /**
   * Step 7b (Fault-Isolated Beehiiv Starter Draft):
   * Compiles Firenze prose strictly over already-approved concerts, validates through
   * compileNewsletterDraft, and upserts at most 1 [SUNDAY DRAFT] in Beehiiv.
   *
   * On Firenze, lint, timeout, or Beehiiv failure, Step 7a's committed edition, artifacts,
   * and approval item remain completely intact with starterDraftStatus = 'fallback_pack_only'.
   */
  async executeStep7b(
    input: Step7aOutput,
    ctx: WorkflowStepContext,
  ): Promise<Step7bOutput> {
    let edition = await this.editionRepository.findOne({
      where: { windowKey: input.windowKey },
    });

    if (input.dryRun || ctx.dryRun) {
      // Strictly read-only: never clobber an existing edition's spotlightMetadata or approval state!
      return this.buildStep7bOutput(input, {
        starterDraftStatus: 'dry_run_skipped',
        beehiivAction: 'skipped',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        beehiivPostId: edition?.beehiivPostId ?? null,
        lintValid: null,
        lintWarningsCount: 0,
        errorMessage: null,
        message: `Dry run: computed deterministic Step 7a Editorial Pack for ${input.windowKey} (read-only) and skipped Firenze/Beehiiv staging.`,
      });
    }

    // Fail fast if Step 7a edition is missing rather than creating an untracked Beehiiv draft.
    if (!edition) {
      const errorMessage = `NewsletterEdition for window ${input.windowKey} was not found; refusing to stage an untracked Beehiiv draft.`;
      ctx.markFallbackUsed();
      return this.finalizeStep7bState(null, input, {
        starterDraftStatus: 'fallback_pack_only',
        beehiivAction: 'failed',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        beehiivPostId: null,
        lintValid: null,
        lintWarningsCount: 0,
        errorMessage,
        message: `Step 7b refused to stage untracked draft (${errorMessage}).`,
      });
    }

    const stagingOwner = randomUUID();
    const claim = await this.editionRepository
      .createQueryBuilder()
      .update(NewsletterEdition)
      .set({
        draftStagingOwner: stagingOwner,
        draftStagingExpiresAt: () => "CURRENT_TIMESTAMP + INTERVAL '4 minutes'",
      })
      .where('id = :id', { id: edition.id })
      .andWhere(
        '(draft_staging_owner IS NULL OR draft_staging_expires_at <= CURRENT_TIMESTAMP)',
      )
      .execute();
    if (claim.affected !== 1) {
      return this.buildStep7bOutput(input, {
        starterDraftStatus: 'fallback_pack_only',
        beehiivAction: 'skipped',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        beehiivPostId: edition.beehiivPostId ?? null,
        lintValid: null,
        lintWarningsCount: 0,
        errorMessage: null,
        message:
          'Another run is staging this edition. Wait for it to finish before retrying.',
      });
    }

    let capturedAdkSessionId: string | null = null;
    try {
      // Reload after acquiring the shared claim: another instance may have staged a post.
      edition = await this.editionRepository.findOneOrFail({
        where: { id: edition.id },
      });
      edition.draftStagingOwner = stagingOwner;
      const claimedEdition = edition;
      if (input.approvedCandidatesCount === 0) {
        ctx.markFallbackUsed();
        return await this.finalizeStep7bState(edition, input, {
          starterDraftStatus: 'fallback_pack_only',
          beehiivAction: 'skipped',
          conflict: false,
          refusedConfirmed: false,
          canForceOverwrite: false,
          beehiivPostId: edition.beehiivPostId ?? null,
          lintValid: null,
          lintWarningsCount: 0,
          adkSessionId: null,
          errorMessage: `No active, admin-approved concerts found for window ${input.windowKey}.`,
          message:
            'Editorial Pack committed with 0 approved concerts. Skipped Beehiiv staging until shows are approved.',
        });
      }
      const canonical = resolveCanonicalEditionWindow(input.windowKey);

      return await this.runWithInnerTimeout(
        Math.min(
          this.step7bInnerTimeoutMs,
          Math.max(0, edition.draftStagingExpiresAt!.getTime() - Date.now()),
        ),
        ctx.signal,
        async (signal) => {
          const edition = claimedEdition;
          await this.assertStagingClaim(edition);
          signal.throwIfAborted();
          ctx.markAiInvoked();

          // Strictly approved catalog concerts only (useDatabase: true, external raw feeds disabled,
          // suppressNestedRunPersistence: true so no shadow agent_runs row is spawned).
          const generated = await this.newsletterService.generateNewsletter({
            startDate: canonical.windowStart.toISOString(),
            endDate: canonical.windowEnd.toISOString(),
            windowKey: input.windowKey,
            editionType: 'weekly',
            dateRangeLabel: input.dateRangeLabel,
            useDatabase: true,
            includeJambaseCalendar: false,
            includeGoogleCalendar: false,
            autoPushToBeehiiv: false,
            suppressNestedRunPersistence: true,
          });

          capturedAdkSessionId = generated.sessionId?.trim() || null;
          if (
            capturedAdkSessionId &&
            this.agentOpsPersistence &&
            typeof this.agentOpsPersistence.updateRun === 'function' &&
            ctx.runId &&
            !ctx.runId.startsWith('delta-')
          ) {
            try {
              await this.agentOpsPersistence.updateRun(ctx.runId, {
                externalEvidenceRef: `session:${capturedAdkSessionId}`,
              });
            } catch (linkErr) {
              this.logger.debug(
                `Best-effort ADK session link on run ${ctx.runId} skipped: ${linkErr instanceof Error ? linkErr.message : String(linkErr)}`,
              );
            }
          }

          signal.throwIfAborted();

          if (generated.usageTotals) {
            ctx.recordUsage(generated.usageTotals);
          }

          const draftTitle = `[SUNDAY DRAFT] EZ Vibes Top Picks: ${input.dateRangeLabel}`;
          const compiled = compileNewsletterDraft(generated.newsletterDraft, {
            title: draftTitle,
            allowedCatalogShows: input.approvedCatalogShows,
          });

          // Hard pre-flight lint gate: never push a broken draft to Beehiiv.
          if (!compiled.lint.valid) {
            const errorMessage = `Pre-flight newsletter lint failed: ${compiled.lint.errors.join('; ')}`;
            ctx.markFallbackUsed();
            edition.spotlightMetadata = {
              ...(edition.spotlightMetadata ?? {}),
              lintValid: false,
              lintErrors: compiled.lint.errors,
              lintWarnings: compiled.lint.warnings,
            };
            return this.finalizeStep7bState(
              edition,
              input,
              {
                starterDraftStatus: 'fallback_pack_only',
                beehiivAction: 'failed',
                conflict: false,
                refusedConfirmed: false,
                canForceOverwrite: false,
                beehiivPostId: edition.beehiivPostId ?? null,
                lintValid: false,
                lintWarningsCount: compiled.lint.warnings.length,
                adkSessionId: capturedAdkSessionId,
                errorMessage,
                message: `Step 7a Editorial Pack committed and waiting for approval. Step 7b blocked Beehiiv staging due to pre-flight lint errors (${compiled.lint.errors.join('; ')}).`,
              },
              { signal },
            );
          }

          const existingMeta =
            edition.spotlightMetadata &&
            typeof edition.spotlightMetadata === 'object'
              ? edition.spotlightMetadata
              : {};
          const lastStagedRemoteContentHash =
            typeof existingMeta.stagedRemoteContentHash === 'string'
              ? existingMeta.stagedRemoteContentHash
              : null;

          const upsertResult = await this.beehiivService.upsertSundayDraft({
            signal,
            beforeWrite: async () => {
              signal.throwIfAborted();
              await this.assertStagingClaim(edition);
              signal.throwIfAborted();
            },
            createAttemptedAt: edition.beehiivCreateAttemptedAt,
            beforeCreate: async () => {
              signal.throwIfAborted();
              const marked = await this.editionRepository
                .createQueryBuilder()
                .update(NewsletterEdition)
                .set({ beehiivCreateAttemptedAt: new Date() })
                .where('id = :id', { id: edition.id })
                .andWhere('draft_staging_owner = :owner', {
                  owner: stagingOwner,
                })
                .andWhere('draft_staging_expires_at > CURRENT_TIMESTAMP')
                .execute();
              if (marked.affected !== 1)
                throw new Error('Draft staging claim was lost.');
            },
            windowKey: input.windowKey,
            existingPostId: edition.beehiivPostId ?? null,
            draftStagedAt: edition.draftStagedAt ?? null,
            lastStagedRemoteContentHash,
            forceOverwrite: Boolean(input.forceOverwrite),
            title: draftTitle,
            subjectLine: `EZ Vibes Top Picks: ${input.dateRangeLabel}`,
            previewText: `${input.approvedCandidatesCount} approved NC shows for ${input.dateRangeLabel}`,
            authors: compiled.metadata.authors,
            htmlContent: compiled.htmlContent,
          });

          signal.throwIfAborted();

          if (upsertResult.action === 'refused_confirmed') {
            return this.finalizeStep7bState(
              edition,
              input,
              {
                starterDraftStatus: 'refused_confirmed',
                beehiivAction: 'refused_confirmed',
                conflict: true,
                refusedConfirmed: true,
                canForceOverwrite: false,
                beehiivPostId: upsertResult.postId,
                lintValid: compiled.lint.valid,
                lintWarningsCount: compiled.lint.warnings.length,
                adkSessionId: capturedAdkSessionId,
                errorMessage: upsertResult.message,
                message: upsertResult.message,
              },
              { signal },
            );
          }

          if (upsertResult.action === 'conflict_external_edit') {
            // If duplicate recovery discovered an untracked postId, persist it immediately
            // so future retries reference the recovered Beehiiv draft cleanly.
            if (!edition.beehiivPostId && upsertResult.postId) {
              edition.beehiivPostId = upsertResult.postId;
            }
            return this.finalizeStep7bState(
              edition,
              input,
              {
                starterDraftStatus: 'external_edit_conflict',
                beehiivAction: 'conflict_external_edit',
                conflict: true,
                refusedConfirmed: false,
                canForceOverwrite: true,
                beehiivPostId: upsertResult.postId,
                externalUpdatedAt: upsertResult.externalUpdatedAt ?? null,
                lintValid: compiled.lint.valid,
                lintWarningsCount: compiled.lint.warnings.length,
                adkSessionId: capturedAdkSessionId,
                errorMessage: upsertResult.message,
                message: upsertResult.message,
              },
              { signal },
            );
          }

          // Persist beehiivPostId and server baseline IMMEDIATELY upon Beehiiv POST/PATCH returning
          // before any later approval finalization step, preventing duplicate drafts on partial failure.
          edition.beehiivPostId = upsertResult.postId;
          edition.draftStagedAt = upsertResult.stagedAt
            ? new Date(upsertResult.stagedAt)
            : new Date();
          edition.spotlightMetadata = {
            ...(edition.spotlightMetadata ?? {}),
            stagedContentHash: upsertResult.contentHash,
            stagedRemoteContentHash: upsertResult.remoteContentHash ?? null,
            title: draftTitle,
            subjectLine: `EZ Vibes Top Picks: ${input.dateRangeLabel}`,
            beehiivEditUrl: upsertResult.post?.edit_url ?? null,
            lintValid: compiled.lint.valid,
            lintErrors: [],
            lintWarnings: compiled.lint.warnings,
            starterDraftStatus: 'staged',
            starterDraftError: null,
            starterDraftUpdatedAt: new Date().toISOString(),
            retryable: false,
          };
          await this.saveClaimedEdition(edition);
          signal.throwIfAborted();

          return this.finalizeStep7bState(
            edition,
            input,
            {
              starterDraftStatus: 'staged',
              beehiivAction: upsertResult.action,
              conflict: false,
              refusedConfirmed: false,
              canForceOverwrite: false,
              beehiivPostId: upsertResult.postId,
              beehiivEditUrl: upsertResult.post?.edit_url ?? null,
              lintValid: compiled.lint.valid,
              lintWarningsCount: compiled.lint.warnings.length,
              adkSessionId: capturedAdkSessionId,
              errorMessage: null,
              message: upsertResult.message,
            },
            { editionAlreadySaved: true, signal },
          );
        },
      );
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Step 7b (Firenze/Beehiiv) failed for window ${input.windowKey}; preserving committed Step 7a Editorial Pack in fallback_pack_only mode: ${errorMessage}`,
      );
      ctx.markFallbackUsed();

      return await this.finalizeStep7bState(edition, input, {
        starterDraftStatus: 'fallback_pack_only',
        beehiivAction: 'failed',
        conflict: false,
        refusedConfirmed: false,
        canForceOverwrite: false,
        beehiivPostId: edition.beehiivPostId ?? null,
        lintValid: null,
        lintWarningsCount: 0,
        adkSessionId: capturedAdkSessionId,
        errorMessage,
        message: `Step 7a Editorial Pack committed and waiting for approval. Step 7b starter draft fell back to pack-only mode (${errorMessage}).`,
      });
    } finally {
      await this.editionRepository.update(
        { windowKey: input.windowKey, draftStagingOwner: stagingOwner },
        { draftStagingOwner: null, draftStagingExpiresAt: null },
      );
    }
  }

  private async updateEditorialPack(
    edition: NewsletterEdition,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const { starterDraftStatus: _status, ...packMetadata } = metadata;
    await this.editionRepository
      .createQueryBuilder()
      .update(NewsletterEdition)
      .set({
        featuredConcertIds: edition.featuredConcertIds,
        spotlightMetadata: () =>
          "COALESCE(spotlight_metadata, '{}'::jsonb) || CAST(:packMetadata AS jsonb)",
      })
      .setParameter('packMetadata', JSON.stringify(packMetadata))
      .where('id = :id', { id: edition.id })
      .execute();
  }

  private async saveClaimedEdition(edition: NewsletterEdition): Promise<void> {
    // Only staging-owned metadata is patched; concurrent pack refreshes keep their artifacts.
    const stagingMetadata = Object.fromEntries(
      Object.entries(edition.spotlightMetadata ?? {}).filter(
        ([key]) =>
          /^(starterDraft|staged|lint)/.test(key) ||
          ['retryable', 'title', 'subjectLine', 'beehiivEditUrl'].includes(key),
      ),
    );
    const saved = await this.editionRepository
      .createQueryBuilder()
      .update(NewsletterEdition)
      .set({
        beehiivPostId: edition.beehiivPostId,
        draftStagedAt: edition.draftStagedAt,
        spotlightMetadata: () =>
          "COALESCE(spotlight_metadata, '{}'::jsonb) || CAST(:stagingMetadata AS jsonb)",
      })
      .setParameter('stagingMetadata', JSON.stringify(stagingMetadata))
      .where('id = :id', { id: edition.id })
      .andWhere('draft_staging_owner = :owner', {
        owner: edition.draftStagingOwner,
      })
      .andWhere('draft_staging_expires_at > CURRENT_TIMESTAMP')
      .execute();
    if (saved.affected !== 1)
      throw new Error('Draft staging claim expired or was replaced.');
  }

  private async assertStagingClaim(edition: NewsletterEdition): Promise<void> {
    const result = await this.editionRepository
      .createQueryBuilder()
      .update(NewsletterEdition)
      .set({ draftStagingOwner: edition.draftStagingOwner })
      .where('id = :id', { id: edition.id })
      .andWhere('draft_staging_owner = :owner', {
        owner: edition.draftStagingOwner,
      })
      .andWhere('draft_staging_expires_at > CURRENT_TIMESTAMP')
      .execute();
    if (result.affected !== 1)
      throw new Error('Draft staging claim expired or was replaced.');
  }

  private async runWithInnerTimeout<T>(
    timeoutMs: number,
    signal: AbortSignal | undefined,
    task: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (signal?.aborted) {
      throw new Error('Step 7b aborted by parent workflow signal.');
    }

    const controller = new AbortController();
    let timeoutHandle: NodeJS.Timeout | null = null;
    let onAbort: (() => void) | null = null;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        const error = new Error(
          `Step 7b inner timeout exceeded (${timeoutMs}ms).`,
        );
        controller.abort(error);
        reject(error);
      }, timeoutMs);

      if (signal) {
        onAbort = () => {
          const error = new Error('Step 7b aborted by parent workflow signal.');
          controller.abort(error);
          reject(error);
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });

    try {
      return await Promise.race([task(controller.signal), timeoutPromise]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  private buildStep7bOutput(
    input: Step7aOutput,
    outcome: {
      starterDraftStatus: StarterDraftStatus;
      beehiivAction: Step7bBeehiivAction;
      conflict: boolean;
      refusedConfirmed: boolean;
      canForceOverwrite: boolean;
      beehiivPostId: string | null;
      beehiivEditUrl?: string | null;
      externalUpdatedAt?: string | null;
      lintValid: boolean | null;
      lintWarningsCount: number;
      adkSessionId?: string | null;
      errorMessage: string | null;
      message: string;
    },
  ): Step7bOutput {
    return {
      windowKey: input.windowKey,
      dateRangeLabel: input.dateRangeLabel,
      editionId: input.editionId,
      approvalRequestId: input.approvalRequestId,
      starterDraftStatus: outcome.starterDraftStatus,
      beehiivAction: outcome.beehiivAction,
      conflict: outcome.conflict,
      refusedConfirmed: outcome.refusedConfirmed,
      canForceOverwrite: outcome.canForceOverwrite,
      beehiivPostId: outcome.beehiivPostId,
      beehiivEditUrl: outcome.beehiivEditUrl ?? null,
      externalUpdatedAt: outcome.externalUpdatedAt ?? null,
      lintValid: outcome.lintValid,
      lintWarningsCount: outcome.lintWarningsCount,
      adkSessionId: outcome.adkSessionId ?? null,
      errorMessage: outcome.errorMessage,
      message: outcome.message,
      artifacts: input.artifacts,
      changeDigest: input.changeDigest,
      approvedCandidatesCount: input.approvedCandidatesCount,
      horizonCandidatesCount: input.horizonCandidatesCount,
      coBillNotesCount: input.coBillNotesCount,
      socialConceptsCount: input.socialConceptsCount,
    };
  }

  private async finalizeStep7bState(
    edition: NewsletterEdition | null,
    input: Step7aOutput,
    outcome: {
      starterDraftStatus: StarterDraftStatus;
      beehiivAction: Step7bBeehiivAction;
      conflict: boolean;
      refusedConfirmed: boolean;
      canForceOverwrite: boolean;
      beehiivPostId: string | null;
      beehiivEditUrl?: string | null;
      externalUpdatedAt?: string | null;
      lintValid: boolean | null;
      lintWarningsCount: number;
      adkSessionId?: string | null;
      errorMessage: string | null;
      message: string;
    },
    options?: { editionAlreadySaved?: boolean; signal?: AbortSignal },
  ): Promise<Step7bOutput> {
    options?.signal?.throwIfAborted();
    if (edition && !options?.editionAlreadySaved) {
      edition.spotlightMetadata = {
        ...(edition.spotlightMetadata ?? {}),
        starterDraftStatus: outcome.starterDraftStatus,
        starterDraftError: outcome.errorMessage,
        starterDraftUpdatedAt: new Date().toISOString(),
        retryable: outcome.starterDraftStatus === 'fallback_pack_only',
      };
      if (edition.draftStagingOwner) {
        await this.saveClaimedEdition(edition);
      } else {
        await this.editionRepository.save(edition);
      }
    }

    options?.signal?.throwIfAborted();
    if (input.approvalRequestId && this.approvalRepository) {
      const approval = await this.approvalRepository.findOne({
        where: { id: input.approvalRequestId },
      });
      options?.signal?.throwIfAborted();
      if (approval) {
        approval.summary = outcome.message;
        approval.payload = {
          ...(approval.payload ?? {}),
          starterDraftStatus: outcome.starterDraftStatus,
          beehiivAction: outcome.beehiivAction,
          conflict: outcome.conflict,
          refusedConfirmed: outcome.refusedConfirmed,
          canForceOverwrite: outcome.canForceOverwrite,
          beehiivPostId: outcome.beehiivPostId,
          beehiivEditUrl: outcome.beehiivEditUrl ?? null,
          externalUpdatedAt: outcome.externalUpdatedAt ?? null,
          retryable: outcome.starterDraftStatus === 'fallback_pack_only',
          errorMessage: outcome.errorMessage,
        };
        if (edition?.draftStagingOwner) {
          await this.approvalRepository
            .createQueryBuilder()
            .update(AgentApprovalRequest)
            .set({
              summary: approval.summary,
              payload: () => 'CAST(:approvalPayload AS jsonb)',
            })
            .setParameter('approvalPayload', JSON.stringify(approval.payload))
            .where('id = :approvalId', { approvalId: approval.id })
            .andWhere(
              `EXISTS (SELECT 1 FROM newsletter_editions e WHERE e.id = :editionId
              AND e.draft_staging_owner = :owner AND e.draft_staging_expires_at > CURRENT_TIMESTAMP)`,
              { editionId: edition.id, owner: edition.draftStagingOwner },
            )
            .execute();
        } else {
          await this.approvalRepository.save(approval);
        }
      }
    }

    return this.buildStep7bOutput(input, outcome);
  }

  private async syncActiveSourcesProposalsOnly(params: {
    dryRun: boolean;
    skipSourceSync: boolean;
    windowStart: Date;
    windowEnd: Date;
  }): Promise<{ activeSourcesSynced: number; sourceSyncErrors: string[] }> {
    if (
      params.dryRun ||
      params.skipSourceSync ||
      !this.sourceRepository ||
      !this.reconciliationService ||
      !this.icalClient
    ) {
      return { activeSourcesSynced: 0, sourceSyncErrors: [] };
    }

    const activeSources = await this.sourceRepository.find({
      where: { isActive: true },
    });

    let activeSourcesSynced = 0;
    const sourceSyncErrors: string[] = [];

    for (const source of activeSources) {
      if (source.sourceType !== 'ical' || !source.url?.trim()) {
        continue;
      }
      try {
        const page = await this.icalClient.fetchAllEvents({
          url: source.url,
          timeMin: params.windowStart.toISOString(),
          timeMax: params.windowEnd.toISOString(),
        });
        const events = (page.items ?? []).slice(0, 100);
        for (const event of events) {
          // D-2 invariant: 100% proposal staging only, never auto-approving concerts,
          // and deterministicOnly: true so Step 7a incurs zero untracked AI calls.
          await this.reconciliationService.reconcileFeedEvent(
            {
              source: {
                sourceId: source.id,
                sourceType: source.sourceType,
                sourceUrl: source.url,
              },
              event: {
                id: event.id,
                summary: event.summary,
                description: event.description,
                location: event.location,
                htmlLink: event.htmlLink,
                status: event.status,
                start: event.start,
                end: event.end,
              },
            },
            { deterministicOnly: true },
          );
        }
        activeSourcesSynced += 1;
      } catch (err) {
        sourceSyncErrors.push(
          `${source.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return { activeSourcesSynced, sourceSyncErrors };
  }

  private async buildChangeDigest(
    windowKey: string,
    syncOutcome: { activeSourcesSynced: number; sourceSyncErrors: string[] },
  ): Promise<ChangeDigestSummary> {
    const pendingByType = { add: 0, update: 0, cancel: 0 };
    const pendingProposalIds: string[] = [];

    if (this.proposalRepository) {
      const pending = await this.proposalRepository.find({
        where: { status: 'pending' },
        order: { createdAt: 'DESC' },
        take: 100,
      });
      for (const proposal of pending) {
        pendingProposalIds.push(proposal.id);
        if (proposal.changeType === 'addition') pendingByType.add += 1;
        else if (proposal.changeType === 'update') pendingByType.update += 1;
        else if (proposal.changeType === 'cancellation')
          pendingByType.cancel += 1;
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      windowKey,
      totalPendingProposals: pendingProposalIds.length,
      pendingByType,
      pendingProposalIds,
      activeSourcesSynced: syncOutcome.activeSourcesSynced,
      sourceSyncErrors: syncOutcome.sourceSyncErrors,
    };
  }

  private async findPendingWindowApproval(
    windowKey: string,
  ): Promise<AgentApprovalRequest | null> {
    if (!this.approvalRepository) {
      return null;
    }

    if (typeof this.approvalRepository.createQueryBuilder === 'function') {
      try {
        return await this.approvalRepository
          .createQueryBuilder('approval')
          .where('approval.outputType = :outputType', {
            outputType: 'newsletter_draft',
          })
          .andWhere('approval.status = :status', { status: 'pending' })
          .andWhere("approval.payload->>'windowKey' = :windowKey", {
            windowKey,
          })
          .orderBy('approval.createdAt', 'DESC')
          .getOne();
      } catch (err) {
        this.logger.debug(
          `QueryBuilder approval lookup fell back to find(): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const existingPending = await this.approvalRepository.find({
      where: {
        outputType: 'newsletter_draft',
        status: 'pending',
      },
      order: { createdAt: 'DESC' },
      take: 100,
    });
    return (
      existingPending.find(
        (req) =>
          (req.payload as Record<string, unknown> | undefined)?.windowKey ===
          windowKey,
      ) ?? null
    );
  }

  private async upsertWindowApprovalRequest(params: {
    runId: string;
    windowKey: string;
    dateRangeLabel: string;
    editionId: string;
    approvedCandidatesCount: number;
    horizonCandidatesCount: number;
    changeDigest: ChangeDigestSummary;
    artifacts: ArtifactRef[];
    starterDraftStatus: StarterDraftStatus;
  }): Promise<string | null> {
    const title = `Sunday Editorial Pack (${params.windowKey})`;
    const summary = `${params.approvedCandidatesCount} approved concert(s) + ${params.horizonCandidatesCount} horizon show(s) for ${params.dateRangeLabel}; ${params.changeDigest.totalPendingProposals} pending proposal(s).`;
    const payload: Record<string, unknown> = {
      windowKey: params.windowKey,
      dateRangeLabel: params.dateRangeLabel,
      editionId: params.editionId,
      approvedCandidatesCount: params.approvedCandidatesCount,
      horizonCandidatesCount: params.horizonCandidatesCount,
      changeDigest: params.changeDigest,
      artifacts: params.artifacts,
      starterDraftStatus: params.starterDraftStatus,
    };

    if (this.approvalRepository) {
      const match = await this.findPendingWindowApproval(params.windowKey);
      if (match) {
        const previousRunId = match.runId;
        match.runId = params.runId;
        match.title = title;
        match.summary = summary;
        match.payload = {
          ...(match.payload ?? {}),
          ...payload,
        };
        const saved = await this.approvalRepository.save(match);

        // Supersede the older waiting_for_approval run so it is never permanently orphaned.
        if (
          previousRunId &&
          previousRunId !== params.runId &&
          this.agentOpsPersistence
        ) {
          try {
            await this.agentOpsPersistence.transitionRunStatus(
              previousRunId,
              'cancelled',
              {
                outputSummary: {
                  supersededByRunId: params.runId,
                  windowKey: params.windowKey,
                },
              },
            );
          } catch (supersedeErr) {
            this.logger.debug(
              `Could not supersede prior run ${previousRunId} for window ${params.windowKey}: ${supersedeErr instanceof Error ? supersedeErr.message : String(supersedeErr)}`,
            );
          }
        }

        return saved.id;
      }
    }

    if (this.agentOpsPersistence) {
      try {
        const created = await this.agentOpsPersistence.createApprovalRequest({
          runId: params.runId,
          outputType: 'newsletter_draft',
          title,
          summary,
          payload,
        });
        return created.id;
      } catch (err) {
        this.logger.warn(
          `Could not create AgentApprovalRequest for window ${params.windowKey}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return null;
  }
}
