import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Between, In, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import {
  CONCERT_TIME_ZONE,
  parseDateOnlyInTimeZone,
} from '../../common/concert-time';
import { generateUniqueConcertSlug } from '../../apis/concerts/concert-slug.util';
import {
  FeedEventInput,
  FeedSourceIdentity,
  ProposalProvenance,
  ProposedConcertPatch,
  ProposedVenuePatch,
  ReconciliationAdditionInput,
  ReconciliationAdditionInputSchema,
  ReconciliationSummary,
  ReconciliationSummarySchema,
  VerificationMode,
  WorkflowStepContract,
} from '../../contracts';
import { CatalogChangeProposal } from '../../apis/concerts/entities/catalog-change-proposal.entity';
import {
  Concert,
  ConcertCatalogStatus,
} from '../../apis/concerts/entities/concert.entity';
import { CatalogSource } from '../../apis/concerts/entities/catalog-source.entity';
import { User } from '../../apis/users/entities/user.entity';
import { VenueService } from '../../apis/venues/venue.service';
import { BandService } from '../../apis/bands/band.service';
import {
  ConcertBandLineup,
  PerformanceRole,
} from '../../apis/concerts/entities/concert-band-lineup.entity';
import { TicketUrlVerificationService } from './ticket-url-verification.service';
import { GeminiConcertExtractorService } from './gemini-concert-extractor.service';
import { evaluateConcertCompleteness } from '../../apis/concerts/utils/concert-completeness.util';

const TRAILING_DATE_PAREN_RE =
  /\s*\((?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{4}-\d{2}-\d{2})\)\s*$/i;

const ARTIST_SPLIT_RE = /\s+(?:with|w\/|\+|feat\.?|featuring|\/)\s+|\s*,\s*/i;

const URL_EXTRACT_RE = /https?:\/\/[^\s"'<>]+/i;

export const MAX_AI_ITEMS_PER_RUN = 15;
export const GEMINI_TIMEOUT_MS = 15_000;

export interface BatchApprovalResult {
  totalRequested: number;
  approvedCount: number;
  rejectedCount: number;
  approvedIds: string[];
}

@Injectable()
export class CatalogReconciliationService {
  private readonly logger = new Logger(CatalogReconciliationService.name);
  private aiCallsCount = 0;

  constructor(
    @InjectRepository(CatalogChangeProposal)
    private readonly proposalRepository: Repository<CatalogChangeProposal>,
    @Optional()
    @InjectRepository(Concert)
    private readonly concertRepository?: Repository<Concert>,
    @Optional()
    @InjectRepository(CatalogSource)
    private readonly sourceRepository?: Repository<CatalogSource>,
    @Optional()
    private readonly ticketUrlVerifier?: TicketUrlVerificationService,
    @Optional()
    private readonly geminiExtractor?: GeminiConcertExtractorService,
    @Optional()
    private readonly venueService?: VenueService,
    @Optional()
    private readonly bandService?: BandService,
  ) {}

  resetAiRunCounter(): void {
    this.aiCallsCount = 0;
  }

  getAiCallsCount(): number {
    return this.aiCallsCount;
  }

  /**
   * Deterministic, offline ingestion path: stages a feed event into catalog_change_proposals.
   * Backward-compatible entrypoint.
   */
  async stagePendingAdditionFromFeed(
    rawInput: ReconciliationAdditionInput,
  ): Promise<{
    proposal: CatalogChangeProposal;
    isDuplicate: boolean;
  }> {
    const input = ReconciliationAdditionInputSchema.parse(rawInput);
    return this.reconcileFeedEvent(input);
  }

  /**
   * Universal reconciliation engine:
   * Handles additions, updates on approved concerts, and cancellations.
   *
   * Invariants:
   * 1. 100% of feed discoveries stage into catalog_change_proposals (D-2).
   * 2. Zero automated feed sync writes set concerts.isAdminApproved = true.
   * 3. Zero unapproved bands rows created prior to admin sign-off (#228).
   * 4. Updates and STATUS:CANCELLED produce reviewable proposals with field diffs.
   * 5. Rules-first verification; Gemini called strictly on ambiguous tail (capped at 15).
   */
  async reconcileFeedEvent(
    rawInput: ReconciliationAdditionInput,
    options?: { deterministicOnly?: boolean },
  ): Promise<{
    proposal: CatalogChangeProposal;
    isDuplicate: boolean;
  }> {
    const input = ReconciliationAdditionInputSchema.parse(rawInput);
    const fingerprint = this.computeSourceFingerprint(input.event);

    const existingProposal = await this.proposalRepository.findOne({
      where: {
        sourceId: input.source.sourceId,
        sourceEventId: input.event.id,
      },
      order: { createdAt: 'DESC', id: 'DESC' },
    });

    const targetConcert = await this.findMatchingConcert(
      input.targetConcertId || existingProposal?.targetConcertId || undefined,
      input.event,
    );
    const originalFingerprint = existingProposal?.sourceFingerprint;
    if (existingProposal && originalFingerprint !== fingerprint) {
      const replay = await this.proposalRepository.findOne({
        where: {
          sourceId: input.source.sourceId,
          sourceEventId: input.event.id,
          sourceFingerprint: fingerprint,
        },
      });
      if (replay?.sourceFingerprint === fingerprint)
        return { proposal: replay, isDuplicate: true };
    }

    if (existingProposal) {
      if (existingProposal.sourceFingerprint === fingerprint) {
        this.logger.debug(
          `Skipping identical proposal for ${input.source.sourceId}:${input.event.id} (fingerprint: ${fingerprint})`,
        );
        return { proposal: existingProposal, isDuplicate: true };
      }

      // If pending proposal exists with updated event content, update patch and provenance
      if (
        existingProposal.status === 'pending' &&
        !this.isCancelledEvent(input.event)
      ) {
        const patch = await this.buildProposedPatchWithVerification(
          input.event,
          targetConcert,
          options?.deterministicOnly,
        );
        const provenance = this.buildProvenance(
          input.source,
          input.event,
          input.retrievedAt,
          patch.verificationMode,
        );

        existingProposal.proposedPatch = patch.patch;
        existingProposal.fieldDiffs = patch.fieldDiffs;
        existingProposal.completenessPassed = patch.completenessPassed;
        existingProposal.verificationMode = patch.verificationMode;
        existingProposal.provenance = provenance;
        existingProposal.sourceFingerprint = fingerprint;
        existingProposal.changeType = patch.changeType;
        existingProposal.targetConcertId = targetConcert?.id || null;
        existingProposal.sourceUrl = input.source.sourceUrl || null;
        existingProposal.retrievedAt = input.retrievedAt
          ? new Date(input.retrievedAt)
          : new Date();
        const result = await this.proposalRepository.update(
          {
            id: existingProposal.id,
            status: 'pending',
            sourceFingerprint: originalFingerprint,
          },
          {
            proposedPatch: existingProposal.proposedPatch,
            fieldDiffs: existingProposal.fieldDiffs,
            completenessPassed: existingProposal.completenessPassed,
            verificationMode: existingProposal.verificationMode,
            provenance: existingProposal.provenance,
            sourceFingerprint: fingerprint,
            changeType: existingProposal.changeType,
            targetConcertId: existingProposal.targetConcertId,
            sourceUrl: existingProposal.sourceUrl,
            retrievedAt: existingProposal.retrievedAt,
          } as QueryDeepPartialEntity<CatalogChangeProposal>,
        );
        if (!result.affected)
          throw new ConflictException(
            'Proposal changed during reconciliation; retry the event.',
          );
        return { proposal: existingProposal, isDuplicate: false };
      }
    }

    const isCancelled = this.isCancelledEvent(input.event);

    if (isCancelled) {
      const cancellationResult = await this.stageCancellationProposal(
        input,
        targetConcert,
        fingerprint,
        existingProposal?.status === 'pending' ? existingProposal : undefined,
      );
      return cancellationResult;
    }

    const {
      patch,
      fieldDiffs,
      completenessPassed,
      verificationMode,
      changeType,
    } = await this.buildProposedPatchWithVerification(
      input.event,
      targetConcert,
      options?.deterministicOnly,
    );

    const provenance = this.buildProvenance(
      input.source,
      input.event,
      input.retrievedAt,
      verificationMode,
    );

    const proposal = this.proposalRepository.create({
      sourceId: input.source.sourceId,
      sourceEventId: input.event.id,
      sourceFingerprint: fingerprint,
      changeType,
      status: 'pending',
      proposedPatch: patch,
      fieldDiffs,
      completenessPassed,
      verificationMode,
      sourceUrl: input.source.sourceUrl || null,
      retrievedAt: input.retrievedAt ? new Date(input.retrievedAt) : new Date(),
      provenance,
      targetConcertId: targetConcert?.id || undefined,
    });

    let saved: CatalogChangeProposal;
    try {
      saved = await this.proposalRepository.save(proposal);
    } catch (error) {
      const failure = error as { code?: string; constraint?: string };
      if (
        failure.code !== '23505' ||
        failure.constraint !== 'UQ_catalog_change_proposals_source_event'
      ) {
        throw error;
      }
      const winner = await this.proposalRepository.findOne({
        where: {
          sourceId: input.source.sourceId,
          sourceEventId: input.event.id,
          sourceFingerprint: fingerprint,
        },
      });
      if (!winner) throw error;
      return { proposal: winner, isDuplicate: true };
    }

    this.logger.log(
      `Staged pending ${saved.changeType} proposal ${saved.id} for source ${input.source.sourceId}:${input.event.id}`,
    );

    return { proposal: saved, isDuplicate: false };
  }

  /**
   * Helper to load a checked-in fixture from disk or an object, and stage a proposal.
   */
  async stagePendingAdditionFromFixture(
    fixtureOrPath: string | ReconciliationAdditionInput,
  ): Promise<{
    proposal: CatalogChangeProposal;
    isDuplicate: boolean;
  }> {
    let input: ReconciliationAdditionInput;

    if (typeof fixtureOrPath === 'string') {
      const resolvedPath = path.isAbsolute(fixtureOrPath)
        ? fixtureOrPath
        : path.resolve(process.cwd(), fixtureOrPath);
      const rawText = fs.readFileSync(resolvedPath, 'utf8');
      input = JSON.parse(rawText) as ReconciliationAdditionInput;
    } else {
      input = fixtureOrPath;
    }

    return this.reconcileFeedEvent(input);
  }

  /**
   * 1-Click Batch Approval for human reviewer:
   * - additions: creates canonical Concert, and NOW creates canonical Band entities (#228 guard).
   * - updates: applies field diffs to target concert.
   * - cancellations: sets target concert catalogStatus = 'cancelled'.
   */
  async batchApproveProposals(
    proposalIds: string[],
    reviewer: User,
  ): Promise<BatchApprovalResult> {
    if (!proposalIds || proposalIds.length === 0) {
      throw new BadRequestException('proposalIds must not be empty.');
    }

    return this.proposalRepository.manager
      .transaction(async (manager) => {
        const proposalsRepo = manager.getRepository(CatalogChangeProposal);
        const worker = new CatalogReconciliationService(
          proposalsRepo,
          manager.getRepository(Concert),
          manager.getRepository(CatalogSource),
          this.ticketUrlVerifier,
          this.geminiExtractor,
          this.venueService,
          this.bandService,
        );
        const proposals = await proposalsRepo.find({
          where: proposalIds.map((id) => ({ id })),
          relations: ['targetConcert'],
          order: { id: 'ASC' },
        });
        if (proposals.length !== new Set(proposalIds).size)
          throw new NotFoundException('One or more proposals no longer exist.');

        const approvedIds: string[] = [];
        const rejectedCount = 0;

        for (const proposal of proposals) {
          if (proposal.status !== 'pending') {
            continue;
          }
          if (!proposal.completenessPassed)
            throw new BadRequestException(
              'Incomplete proposals cannot be approved.',
            );
          const claim = await proposalsRepo.update(
            {
              id: proposal.id,
              status: 'pending',
              sourceFingerprint: proposal.sourceFingerprint,
            },
            {
              status: 'approved',
              decidedAt: new Date(),
              decidedByUserId: reviewer.id,
            },
          );
          if (!claim.affected) continue;

          if (proposal.changeType === 'addition') {
            const concert = await worker.approveAdditionProposal(
              proposal,
              reviewer,
            );
            proposal.status = 'approved';
            proposal.targetConcertId = concert.id;
            proposal.decidedAt = new Date();
            proposal.decidedByUserId = reviewer.id;
            await proposalsRepo.save(proposal);
            approvedIds.push(proposal.id);
          } else if (proposal.changeType === 'update') {
            await worker.approveUpdateProposal(proposal, reviewer);
            proposal.status = 'approved';
            proposal.decidedAt = new Date();
            proposal.decidedByUserId = reviewer.id;
            await proposalsRepo.save(proposal);
            approvedIds.push(proposal.id);
          } else if (proposal.changeType === 'cancellation') {
            await worker.approveCancellationProposal(proposal, reviewer);
            proposal.status = 'approved';
            proposal.decidedAt = new Date();
            proposal.decidedByUserId = reviewer.id;
            await proposalsRepo.save(proposal);
            approvedIds.push(proposal.id);
          } else if (proposal.changeType === 'duplicate') {
            proposal.status = 'approved';
            proposal.decidedAt = new Date();
            proposal.decidedByUserId = reviewer.id;
            await proposalsRepo.save(proposal);
            approvedIds.push(proposal.id);
          }
        }

        return {
          totalRequested: proposalIds.length,
          approvedCount: approvedIds.length,
          rejectedCount,
          approvedIds,
        };
      })
      .catch((error: unknown) => {
        const failure = error as { code?: string; constraint?: string };
        if (
          failure.code === '23505' &&
          failure.constraint === 'UQ_catalog_approved_addition_source_event'
        ) {
          throw new ConflictException(
            'Another revision of this source event is already published. Reject the duplicate proposal and review changes against the published concert.',
          );
        }
        throw error;
      });
  }

  /**
   * Rejects a proposal with optional decision note.
   */
  async rejectProposal(
    proposalId: string,
    reviewer: User,
    decisionNote?: string,
  ): Promise<CatalogChangeProposal> {
    const proposal = await this.proposalRepository.findOne({
      where: { id: proposalId },
    });
    if (!proposal) {
      throw new NotFoundException(`Proposal ${proposalId} not found.`);
    }

    if (proposal.status !== 'pending')
      throw new ConflictException('Only pending proposals can be rejected.');
    proposal.status = 'rejected';
    proposal.decisionNote = decisionNote || null;
    proposal.decidedAt = new Date();
    proposal.decidedByUserId = reviewer.id;

    const rejected = await this.proposalRepository.update(
      {
        id: proposalId,
        status: 'pending',
        sourceFingerprint: proposal.sourceFingerprint,
      },
      {
        status: 'rejected',
        decisionNote: proposal.decisionNote,
        decidedAt: proposal.decidedAt,
        decidedByUserId: reviewer.id,
      },
    );
    if (!rejected.affected)
      throw new ConflictException('Proposal was already decided.');
    return proposal;
  }

  /**
   * Lists catalog sources.
   */
  async listSources(activeOnly = false): Promise<CatalogSource[]> {
    if (!this.sourceRepository) return [];
    if (activeOnly) {
      return this.sourceRepository.find({
        where: { isActive: true },
        order: { name: 'ASC' },
      });
    }
    return this.sourceRepository.find({ order: { name: 'ASC' } });
  }

  /**
   * Creates a typed WorkflowStepContract executing this deterministic step.
   */
  asWorkflowStep(): WorkflowStepContract<
    ReconciliationAdditionInput,
    ReconciliationSummary
  > {
    return {
      stepKey: 'reconcile_catalog_proposals',
      description:
        'Deterministic catalog reconciliation: stages feed additions, updates, and cancellations into catalog_change_proposals without publishing concerts or creating bands.',
      executorType: 'deterministic',
      timeoutMs: 30_000,
      inputSchema: ReconciliationAdditionInputSchema,
      outputSchema: ReconciliationSummarySchema,
      execute: async (input) => {
        const { proposal, isDuplicate } = await this.reconcileFeedEvent(input);
        return {
          proposalId: proposal.id,
          sourceId: proposal.sourceId,
          sourceEventId: proposal.sourceEventId,
          changeType: proposal.changeType,
          status: proposal.status,
          isDuplicate,
          completenessPassed: proposal.completenessPassed,
          verificationMode: proposal.verificationMode,
        };
      },
    };
  }

  /**
   * Deterministic SHA-256 fingerprint over core feed event fields.
   */
  computeSourceFingerprint(event: FeedEventInput): string {
    const payload = JSON.stringify({
      id: event.id,
      summary: event.summary?.trim() ?? '',
      location: event.location?.trim() ?? '',
      start: event.start ?? null,
      end: event.end ?? null,
      description: event.description?.trim() ?? '',
      htmlLink: event.htmlLink?.trim() ?? '',
      status: event.status?.trim() ?? '',
      updated: event.updated ?? '',
    });

    return createHash('sha256').update(payload).digest('hex');
  }

  private isCancelledEvent(event: FeedEventInput): boolean {
    const status = (event.status || '').toLowerCase().trim();
    if (status === 'cancelled' || status === 'canceled') {
      return true;
    }
    const summary = (event.summary || '').toLowerCase();
    if (summary.includes('[cancelled]') || summary.includes('[canceled]')) {
      return true;
    }
    return false;
  }

  private async stageCancellationProposal(
    input: ReconciliationAdditionInput,
    targetConcert: Concert | null,
    fingerprint: string,
    pending?: CatalogChangeProposal,
  ): Promise<{ proposal: CatalogChangeProposal; isDuplicate: boolean }> {
    const startsAt = input.event.start
      ? this.resolveStartDate(input.event)
      : targetConcert?.startsAt.toISOString() ||
        pending?.proposedPatch.startsAt;
    if (!startsAt)
      throw new BadRequestException(
        'Cancellation requires a known concert or valid start date.',
      );
    const endsAt = this.resolveEndDate(input.event);
    const venue = this.parseVenueFromLocation(input.event.location);

    const patch: ProposedConcertPatch = {
      title: input.event.summary?.trim() || 'Cancelled Concert',
      startsAt,
      endsAt,
      venue,
      artistNames: [input.event.summary?.trim() || 'Cancelled Concert'],
      genre: null,
      description: input.event.description?.trim() || null,
      ticketUrl: null,
      ageRestriction: null,
      price: null,
      catalogStatus: 'cancelled',
    };

    const fieldDiffs: Record<string, { oldValue: unknown; newValue: unknown }> =
      {};
    if (targetConcert) {
      fieldDiffs.catalogStatus = {
        oldValue: targetConcert.catalogStatus,
        newValue: ConcertCatalogStatus.CANCELLED,
      };
    }

    const provenance = this.buildProvenance(
      input.source,
      input.event,
      input.retrievedAt,
      'deterministic',
    );

    const proposal = this.proposalRepository.create({
      sourceId: input.source.sourceId,
      sourceEventId: input.event.id,
      sourceFingerprint: fingerprint,
      changeType: 'cancellation',
      status: 'pending',
      proposedPatch: patch,
      fieldDiffs,
      completenessPassed: Boolean(targetConcert),
      verificationMode: 'deterministic',
      sourceUrl: input.source.sourceUrl || null,
      retrievedAt: input.retrievedAt ? new Date(input.retrievedAt) : new Date(),
      provenance,
      targetConcertId: targetConcert?.id || undefined,
    });

    if (pending) {
      const result = await this.proposalRepository.update(
        {
          id: pending.id,
          status: 'pending',
          sourceFingerprint: pending.sourceFingerprint,
        },
        {
          changeType: proposal.changeType,
          proposedPatch: proposal.proposedPatch,
          fieldDiffs: proposal.fieldDiffs,
          completenessPassed: proposal.completenessPassed,
          verificationMode: proposal.verificationMode,
          sourceUrl: proposal.sourceUrl,
          retrievedAt: proposal.retrievedAt,
          provenance: proposal.provenance,
          targetConcertId: proposal.targetConcertId || null,
          sourceFingerprint: fingerprint,
        } as QueryDeepPartialEntity<CatalogChangeProposal>,
      );
      if (!result.affected)
        throw new ConflictException(
          'Proposal changed during reconciliation; retry the event.',
        );
      return {
        proposal: Object.assign(pending, proposal, { id: pending.id }),
        isDuplicate: false,
      };
    }
    let saved: CatalogChangeProposal;
    try {
      saved = await this.proposalRepository.save(proposal);
    } catch (error) {
      const failure = error as { code?: string; constraint?: string };
      if (
        failure.code !== '23505' ||
        failure.constraint !== 'UQ_catalog_change_proposals_source_event'
      )
        throw error;
      const winner = await this.proposalRepository.findOne({
        where: {
          sourceId: input.source.sourceId,
          sourceEventId: input.event.id,
          sourceFingerprint: fingerprint,
        },
      });
      if (!winner) throw error;
      return { proposal: winner, isDuplicate: true };
    }
    return { proposal: saved, isDuplicate: false };
  }

  private async buildProposedPatchWithVerification(
    event: FeedEventInput,
    targetConcert?: Concert | null,
    deterministicOnly = false,
  ): Promise<{
    patch: ProposedConcertPatch;
    fieldDiffs: Record<string, { oldValue: unknown; newValue: unknown }>;
    completenessPassed: boolean;
    verificationMode: VerificationMode;
    changeType: 'addition' | 'update' | 'duplicate';
  }> {
    const rawVenue = this.parseVenueFromLocation(event.location);
    const rawTitle = (event.summary || 'Untitled show').trim();
    const startsAt = this.resolveStartDate(event);
    const endsAt = this.resolveEndDate(event);

    // 1. Rules-First deterministic parsing
    let title = this.sanitizeConcertTitle(
      rawTitle,
      rawVenue?.name ? [rawVenue.name] : [],
    );
    let artistNames = this.extractArtistNames(rawTitle, rawVenue?.name);
    let venue = rawVenue;

    // Ticket URL extraction & DNS-pinned verification
    let ticketUrl = this.extractTicketUrl(event.description, event.htmlLink);
    if (ticketUrl && this.ticketUrlVerifier) {
      const verified = await this.ticketUrlVerifier.verifyTicketUrl(ticketUrl);
      if (!verified.isValid) {
        this.logger.warn(
          `Broken or disallowed ticket URL "${ticketUrl}": ${verified.failureReason}`,
        );
        ticketUrl = null;
      }
    }

    const venueResolved = Boolean(venue?.name && (venue?.city || venue?.state));
    const hasMultiActDelimiterAmbiguity =
      rawTitle.includes('/') ||
      /(?:\/|&|\+|w\/)\b[^\s]+/i.test(rawTitle) ||
      ((rawTitle.match(/,/g) || []).length > 0 &&
        (rawTitle.match(/\b(?:with|w\/|\+|&)\b/i) || []).length > 0 &&
        artistNames.length < 2) ||
      ((rawTitle.includes('&') || rawTitle.includes('+')) &&
        rawTitle.toLowerCase().includes('with'));

    let heuristicConfidence = 1.0;
    if (!venueResolved) heuristicConfidence -= 0.3;
    if (artistNames.length === 0) heuristicConfidence -= 0.4;
    if (!event.summary?.trim()) heuristicConfidence -= 0.5;
    if (hasMultiActDelimiterAmbiguity) heuristicConfidence -= 0.3;
    heuristicConfidence = Math.max(0, Math.min(1, heuristicConfidence));

    // 2. Strict AI Gating Predicate:
    // Invoke Gemini strictly on the ambiguous tail (< 10%), disabled when deterministicOnly === true
    const shouldInvokeGemini =
      !deterministicOnly &&
      Boolean(this.geminiExtractor?.isGeminiEnabled?.()) &&
      (!venueResolved ||
        artistNames.length === 0 ||
        heuristicConfidence < 0.75 ||
        hasMultiActDelimiterAmbiguity);

    let verificationMode: VerificationMode = 'deterministic';

    if (shouldInvokeGemini) {
      if (this.aiCallsCount < MAX_AI_ITEMS_PER_RUN && this.geminiExtractor) {
        this.aiCallsCount += 1;
        let timeoutHandle: NodeJS.Timeout | null = null;
        try {
          const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(
              () => reject(new Error('Gemini timeout exceeded 15s')),
              GEMINI_TIMEOUT_MS,
            );
          });

          // Bounded 15s execution
          const geminiResult = await Promise.race([
            this.geminiExtractor.extractConcert(event as any, {}),
            timeoutPromise,
          ]);

          if (geminiResult && geminiResult.extractionSource === 'gemini') {
            title = geminiResult.title || title;
            if (geminiResult.artists?.length) {
              artistNames = geminiResult.artists.map((a) => a.name);
            }
            if (geminiResult.venues?.length) {
              const first = geminiResult.venues[0];
              venue = {
                name: first.name,
                city: first.city || venue?.city || 'Raleigh',
                state: first.state || venue?.state || 'NC',
                country: first.country || venue?.country || 'USA',
              };
            }
            verificationMode = 'gemini';
          } else {
            verificationMode = 'deterministic_fallback';
          }
        } catch (error) {
          this.logger.warn(
            `Gemini ambiguous resolution failed, falling back to heuristics: ${error}`,
          );
          verificationMode = 'deterministic_fallback';
        } finally {
          if (timeoutHandle) {
            clearTimeout(timeoutHandle);
          }
        }
      } else {
        verificationMode = 'deterministic_fallback';
      }
    }

    const completeness = evaluateConcertCompleteness({
      title,
      genre: 'Live Music',
      startsAt: new Date(startsAt),
      venue: venue
        ? ({
            name: venue.name,
            city: venue.city || '',
            region: venue.state || '',
          } as any)
        : null,
    });

    const patch: ProposedConcertPatch = {
      title,
      startsAt,
      endsAt,
      venue,
      artistNames: artistNames.length ? artistNames : [title],
      genre: 'Live Music',
      description: event.description?.trim() || null,
      ticketUrl,
      ageRestriction: this.extractAgeRestriction(event.description),
      price: null,
    };

    // 3. Diff detection against target concert
    const fieldDiffs: Record<string, { oldValue: unknown; newValue: unknown }> =
      {};
    let changeType: 'addition' | 'update' | 'duplicate' = 'addition';

    if (targetConcert) {
      const startsAtChanged =
        Math.abs(
          new Date(targetConcert.startsAt).getTime() -
            new Date(startsAt).getTime(),
        ) > 60_000;
      const venueChanged =
        venue?.name &&
        targetConcert.venue?.name &&
        venue.name.toLowerCase() !== targetConcert.venue.name.toLowerCase();
      const targetSanitized = this.sanitizeConcertTitle(
        targetConcert.title || '',
        targetConcert.venue?.name ? [targetConcert.venue.name] : [],
      );
      const titleChanged =
        title.toLowerCase() !== (targetConcert.title || '').toLowerCase() &&
        title.toLowerCase() !== targetSanitized.toLowerCase();
      const ticketUrlChanged =
        ticketUrl &&
        targetConcert.ticketUrl &&
        ticketUrl !== targetConcert.ticketUrl;

      const existingArtists = (targetConcert.lineup || [])
        .map((l) => l.band?.name)
        .filter(Boolean);
      const lineupChanged =
        artistNames.length > 0 &&
        existingArtists.length > 0 &&
        artistNames.join(', ').toLowerCase() !==
          existingArtists.join(', ').toLowerCase();

      if (startsAtChanged) {
        fieldDiffs.startsAt = {
          oldValue: targetConcert.startsAt.toISOString(),
          newValue: startsAt,
        };
      }
      if (venueChanged) {
        fieldDiffs.venue = {
          oldValue: targetConcert.venue?.name || null,
          newValue: venue?.name || null,
        };
      }
      if (titleChanged) {
        fieldDiffs.title = {
          oldValue: targetConcert.title,
          newValue: title,
        };
      }
      if (ticketUrlChanged) {
        fieldDiffs.ticketUrl = {
          oldValue: targetConcert.ticketUrl || null,
          newValue: ticketUrl,
        };
      }
      if (lineupChanged) {
        fieldDiffs.lineup = {
          oldValue: existingArtists,
          newValue: artistNames,
        };
      }

      if (Object.keys(fieldDiffs).length > 0) {
        changeType = 'update';
      } else {
        changeType = 'duplicate';
      }
    }

    return {
      patch,
      fieldDiffs,
      completenessPassed: completeness.isComplete,
      verificationMode,
      changeType,
    };
  }

  private async findMatchingConcert(
    targetConcertId?: string,
    event?: FeedEventInput,
  ): Promise<Concert | null> {
    if (!this.concertRepository) return null;

    if (targetConcertId) {
      const byId = await this.concertRepository.findOne({
        where: { id: targetConcertId },
        relations: ['venue', 'lineup', 'lineup.band'],
      });
      if (byId) return byId;
    }

    if (!event) return null;

    let startsAt: Date;
    try {
      startsAt = new Date(this.resolveStartDate(event));
    } catch {
      return null;
    }

    const windowStart = new Date(startsAt.getTime() - 36 * 60 * 60 * 1000);
    const windowEnd = new Date(startsAt.getTime() + 36 * 60 * 60 * 1000);

    let candidates: Concert[];
    if (typeof this.concertRepository.createQueryBuilder === 'function') {
      const candidateRows = await this.concertRepository
        .createQueryBuilder('concert')
        .select(['concert.id', 'concert.startsAt', 'concert.title'])
        .where(
          'concert.startsAt >= :windowStart AND concert.startsAt <= :windowEnd',
          { windowStart, windowEnd },
        )
        .getMany();

      if (!candidateRows.length) {
        return null;
      }

      candidates = await this.concertRepository.find({
        where: { id: In(candidateRows.map((c) => c.id)) },
        relations: ['venue', 'lineup', 'lineup.band'],
      });
    } else {
      candidates = await this.concertRepository.find({
        where: { startsAt: Between(windowStart, windowEnd) },
        relations: ['venue', 'lineup', 'lineup.band'],
      });
    }

    const eventVenueName = (event.location || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const eventSanitized = this.sanitizeConcertTitle(event.summary || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const eventArtists = this.extractArtistNames(event.summary || '').map((a) =>
      a.toLowerCase().replace(/[^a-z0-9]/g, ''),
    );
    const eventHeadliner = eventArtists[0] || eventSanitized;

    for (const c of candidates) {
      if (c.startsAt >= windowStart && c.startsAt <= windowEnd) {
        const candidateSanitized = this.sanitizeConcertTitle(
          c.title || '',
          c.venue?.name ? [c.venue.name] : [],
        )
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '');
        const candidateArtists = (c.lineup || [])
          .map((l) => l.band?.name?.toLowerCase().replace(/[^a-z0-9]/g, ''))
          .filter(Boolean);
        const candidateHeadliner = candidateArtists[0] || candidateSanitized;

        const candidateVenueName = (c.venue?.name || '').toLowerCase();
        const venueMatches =
          !eventVenueName ||
          !candidateVenueName ||
          candidateVenueName.includes(eventVenueName) ||
          eventVenueName.includes(candidateVenueName);

        const titleMatches =
          (candidateSanitized &&
            eventSanitized &&
            (candidateSanitized.includes(eventSanitized) ||
              eventSanitized.includes(candidateSanitized))) ||
          (candidateHeadliner &&
            eventHeadliner &&
            (candidateHeadliner.includes(eventHeadliner) ||
              eventHeadliner.includes(candidateHeadliner))) ||
          (eventArtists.length > 0 &&
            candidateArtists.length > 0 &&
            eventArtists.some((ea) => candidateArtists.includes(ea)));

        if (venueMatches && titleMatches) {
          return c;
        }
      }
    }

    return null;
  }

  private async approveAdditionProposal(
    proposal: CatalogChangeProposal,
    reviewer: User,
  ): Promise<Concert> {
    if (!this.concertRepository) {
      throw new Error('ConcertRepository not configured.');
    }

    const patch = proposal.proposedPatch;

    // 1. Resolve or create venue
    let venueEntity: any = null;
    if (patch.venue?.name && this.venueService) {
      venueEntity = await this.venueService.findOrCreateByName(
        patch.venue.name,
        patch.venue.city || undefined,
        patch.venue.state || undefined,
        this.concertRepository.manager,
      );
    }

    // 2. Resolve or create canonical bands ONLY at approval time (#228 guard)
    const artistNames = patch.artistNames?.length
      ? patch.artistNames
      : [patch.title];
    let bandEntities: any[] = [];
    if (this.bandService) {
      bandEntities = await this.bandService.findOrCreateManyByName(
        artistNames,
        this.concertRepository.manager,
      );
    }
    if (!venueEntity || !bandEntities.length)
      throw new BadRequestException(
        'Approval requires a resolved venue and lineup.',
      );

    const parsedStartsAt = new Date(patch.startsAt);
    const slug = await generateUniqueConcertSlug(
      this.concertRepository,
      patch.title,
      parsedStartsAt,
    );

    const concert = this.concertRepository.create({
      owner: reviewer,
      title: patch.title,
      slug,
      genre: patch.genre || 'Live Music',
      startsAt: parsedStartsAt,
      endsAt: patch.endsAt ? new Date(patch.endsAt) : null,
      venue: venueEntity,
      description: patch.description || null,
      ticketUrl: patch.ticketUrl || null,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      isAdminApproved: true,
      adminApprovedAt: new Date(),
      adminApprovedByUserId: reviewer.id,
    });

    const savedConcert = await this.concertRepository.save(concert);

    if (bandEntities.length > 0) {
      const lineups = bandEntities.map((band, idx) => {
        const cbl = new ConcertBandLineup();
        cbl.concertId = savedConcert.id;
        cbl.bandId = band.id;
        cbl.performanceRole = PerformanceRole.HEADLINER;
        cbl.performanceOrder = idx;
        return cbl;
      });
      await this.concertRepository.manager.save(ConcertBandLineup, lineups);
    }

    return savedConcert;
  }

  private async approveUpdateProposal(
    proposal: CatalogChangeProposal,
    reviewer: User,
  ): Promise<void> {
    if (!this.concertRepository || !proposal.targetConcertId)
      throw new NotFoundException('Proposal target concert is missing.');

    const concert = await this.concertRepository.findOne({
      where: { id: proposal.targetConcertId },
      relations: ['venue', 'lineup', 'lineup.band'],
    });
    if (!concert)
      throw new NotFoundException('Proposal target concert is missing.');

    this.assertCurrentDiffs(proposal, concert);

    const patch = proposal.proposedPatch;
    const changes: Partial<Concert> = { version: concert.version + 1 };
    const changed = (field: string) =>
      Object.prototype.hasOwnProperty.call(proposal.fieldDiffs, field);
    if (changed('title')) changes.title = patch.title;
    if (changed('startsAt')) changes.startsAt = new Date(patch.startsAt);
    if (changed('ticketUrl')) changes.ticketUrl = patch.ticketUrl;

    if (changed('venue') && patch.venue?.name && this.venueService) {
      const venue = await this.venueService.findOrCreateByName(
        patch.venue.name,
        patch.venue.city || undefined,
        patch.venue.state || undefined,
        this.concertRepository.manager,
      );
      changes.venueId = venue.id;
    }

    if (changed('lineup') && patch.artistNames?.length && this.bandService) {
      const bands = await this.bandService.findOrCreateManyByName(
        patch.artistNames,
        this.concertRepository.manager,
      );
      await this.concertRepository.manager.delete(ConcertBandLineup, {
        concertId: concert.id,
      });
      const lineups = bands.map((band, idx) => {
        const cbl = new ConcertBandLineup();
        cbl.concertId = concert.id;
        cbl.bandId = band.id;
        cbl.performanceRole = PerformanceRole.HEADLINER;
        cbl.performanceOrder = idx;
        return cbl;
      });
      await this.concertRepository.manager.save(ConcertBandLineup, lineups);
    }

    const updated = await this.concertRepository.update(
      { id: concert.id, version: concert.version },
      changes,
    );
    if (!updated.affected)
      throw new ConflictException(
        'Concert changed during approval; review the latest details.',
      );
  }

  private async approveCancellationProposal(
    proposal: CatalogChangeProposal,
    reviewer: User,
  ): Promise<void> {
    if (!this.concertRepository || !proposal.targetConcertId)
      throw new NotFoundException('Proposal target concert is missing.');

    const concert = await this.concertRepository.findOne({
      where: { id: proposal.targetConcertId },
    });
    if (!concert)
      throw new NotFoundException('Proposal target concert is missing.');
    this.assertCurrentDiffs(proposal, concert);
    const updated = await this.concertRepository.update(
      { id: concert.id, version: concert.version },
      {
        catalogStatus: ConcertCatalogStatus.CANCELLED,
      },
    );
    if (!updated.affected)
      throw new ConflictException(
        'Concert changed during approval; review the latest details.',
      );
  }

  private assertCurrentDiffs(
    proposal: CatalogChangeProposal,
    concert: Concert,
  ): void {
    const current: Record<string, unknown> = {
      title: concert.title,
      startsAt: concert.startsAt.toISOString(),
      venue: concert.venue?.name || null,
      ticketUrl: concert.ticketUrl || null,
      lineup: (concert.lineup || [])
        .map((entry) => entry.band?.name)
        .filter(Boolean),
      catalogStatus: concert.catalogStatus,
    };
    for (const [field, diff] of Object.entries(proposal.fieldDiffs)) {
      if (JSON.stringify(current[field]) !== JSON.stringify(diff.oldValue)) {
        throw new ConflictException(
          `Concert ${field} changed since proposal creation; review again.`,
        );
      }
    }
  }

  private buildProvenance(
    source: FeedSourceIdentity,
    event: FeedEventInput,
    retrievedAt?: string,
    verificationMode: VerificationMode = 'deterministic',
  ): ProposalProvenance {
    return {
      sourceId: source.sourceId,
      sourceType: source.sourceType,
      sourceUrl: source.sourceUrl || null,
      sourceName: source.sourceName || null,
      sourceEventId: event.id,
      retrievedAt: retrievedAt ?? new Date().toISOString(),
      rawEvent: event as Record<string, unknown>,
      extractionMethod: verificationMode,
      confidence: verificationMode === 'deterministic' ? 1.0 : 0.85,
      warnings: [],
    };
  }

  private parseVenueFromLocation(location?: string): ProposedVenuePatch | null {
    if (!location?.trim()) return null;

    const parts = location
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);

    if (!parts.length) return null;

    const name = parts[0];
    let city: string | undefined;
    let state: string | undefined;
    let postalCode: string | undefined;
    let address: string | undefined;

    if (parts.length >= 2) {
      for (let i = 1; i < parts.length; i += 1) {
        const part = parts[i];
        const stateZipMatch = part.match(
          /\b([A-Z]{2})\b(?:\s+(\d{5}(?:-\d{4})?))?/,
        );
        if (stateZipMatch) {
          state = stateZipMatch[1];
          if (stateZipMatch[2]) {
            postalCode = stateZipMatch[2];
          }
          if (i > 1 && !city) {
            city = parts[i - 1];
          }
        }
      }

      if (!city && parts.length >= 3) {
        city = parts[parts.length - 2];
      }

      if (parts.length >= 4) {
        address = parts.slice(1, parts.length - 2).join(', ');
      }
    }

    return {
      name,
      address,
      city,
      state: state ?? 'NC',
      postalCode,
      country: 'USA',
    };
  }

  private sanitizeConcertTitle(
    rawTitle: string,
    venueNames: string[] = [],
  ): string {
    let current = rawTitle.trim();
    current = current.replace(/^\s*\[(?:cancelled|canceled)\]\s*/i, '').trim();

    while (TRAILING_DATE_PAREN_RE.test(current)) {
      current = current.replace(TRAILING_DATE_PAREN_RE, '').trim();
    }

    for (const venueName of venueNames) {
      if (!venueName) continue;
      const escaped = venueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const venuePattern = new RegExp(
        `\\s+(?:at|@)\\s+${escaped}(?:\\s*[-–—|,].*)?$`,
        'i',
      );
      current = current.replace(venuePattern, '').trim();
    }

    return current || rawTitle;
  }

  private extractArtistNames(rawTitle: string, venueName?: string): string[] {
    const cleanedTitle = this.sanitizeConcertTitle(
      rawTitle,
      venueName ? [venueName] : [],
    );

    const tokens = cleanedTitle
      .split(ARTIST_SPLIT_RE)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const unique: string[] = [];
    const seen = new Set<string>();

    for (const token of tokens) {
      const key = token.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(token);
      }
    }

    return unique.length ? unique : [cleanedTitle];
  }

  private resolveStartDate(event: FeedEventInput): string {
    if (event.start?.dateTime) {
      const parsed = new Date(event.start.dateTime);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString();
      }
    }

    if (event.start?.date) {
      const timeZone = event.start.timeZone ?? CONCERT_TIME_ZONE;
      const parsed = parseDateOnlyInTimeZone(event.start.date, timeZone);
      if (parsed) {
        return parsed.toISOString();
      }
    }

    throw new Error('Feed event requires a valid start date or dateTime');
  }

  private resolveEndDate(event: FeedEventInput): string | null {
    if (event.end?.dateTime) {
      const parsed = new Date(event.end.dateTime);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString();
      }
    }

    if (event.end?.date) {
      const timeZone = event.end.timeZone ?? CONCERT_TIME_ZONE;
      const parsed = parseDateOnlyInTimeZone(event.end.date, timeZone);
      if (parsed) {
        return parsed.toISOString();
      }
    }

    return null;
  }

  private extractTicketUrl(
    description?: string,
    htmlLink?: string,
  ): string | null {
    if (description) {
      const match = description.match(URL_EXTRACT_RE);
      if (match) {
        return match[0].replace(/[.,;:!?)>]+$/, '');
      }
    }

    if (htmlLink && /^https?:\/\//i.test(htmlLink)) {
      return htmlLink.trim().replace(/[.,;:!?)>]+$/, '');
    }

    return null;
  }

  private extractAgeRestriction(description?: string): string | null {
    if (!description) return null;
    if (/\ball\s+ages\b/i.test(description)) {
      return 'All Ages';
    }
    if (/\b(?:18\+|18\s+and\s+over|18\s+and\s+up)\b/i.test(description)) {
      return '18+';
    }
    if (/\b(?:21\+|21\s+and\s+over|21\s+and\s+up)\b/i.test(description)) {
      return '21+';
    }
    return null;
  }
}
