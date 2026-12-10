import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Repository } from 'typeorm';
import {
  CONCERT_TIME_ZONE,
  parseDateOnlyInTimeZone,
} from '../../common/concert-time';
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
  WorkflowStepContract,
} from '../../contracts';
import { CatalogChangeProposal } from '../../apis/concerts/entities/catalog-change-proposal.entity';

const TRAILING_DATE_PAREN_RE =
  /\s*\((?:(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{4}-\d{2}-\d{2})\)\s*$/i;

const ARTIST_SPLIT_RE = /\s+(?:with|w\/|\+|&|feat\.?|featuring|\/)\s+|\s*,\s*/i;

const URL_EXTRACT_RE = /https?:\/\/[^\s"'<>]+/i;

@Injectable()
export class CatalogReconciliationService {
  private readonly logger = new Logger(CatalogReconciliationService.name);

  constructor(
    @InjectRepository(CatalogChangeProposal)
    private readonly proposalRepository: Repository<CatalogChangeProposal>,
  ) {}

  /**
   * Deterministic, offline ingestion path: takes a feed event fixture
   * and stages exactly one pending addition proposal for admin review.
   *
   * Invariants:
   * 1. 100% deterministic (0% LLM, zero Gemini calls).
   * 2. Zero network calls (offline & fixture compatible).
   * 3. Zero writes to canonical `concerts` table (does not publish).
   * 4. Zero writes to canonical `bands` table (does not create bands).
   * 5. Preserves complete source identity and provenance.
   * 6. Idempotent: repeat runs return existing proposal without duplicating.
   */
  async stagePendingAdditionFromFeed(
    rawInput: ReconciliationAdditionInput,
  ): Promise<{
    proposal: CatalogChangeProposal;
    isDuplicate: boolean;
  }> {
    const input = ReconciliationAdditionInputSchema.parse(rawInput);
    const fingerprint = this.computeSourceFingerprint(input.event);

    const existing = await this.proposalRepository.findOne({
      where: {
        sourceId: input.source.sourceId,
        sourceEventId: input.event.id,
      },
    });

    if (existing) {
      if (existing.sourceFingerprint === fingerprint) {
        this.logger.debug(
          `Skipping identical proposal for ${input.source.sourceId}:${input.event.id} (fingerprint: ${fingerprint})`,
        );
        return { proposal: existing, isDuplicate: true };
      }

      // If pending proposal exists with updated event content, update patch and provenance
      if (existing.status === 'pending') {
        const patch = this.buildProposedPatch(input.event);
        const provenance = this.buildProvenance(
          input.source,
          input.event,
          input.retrievedAt,
        );
        existing.proposedPatch = patch;
        existing.provenance = provenance;
        existing.sourceFingerprint = fingerprint;
        const saved = await this.proposalRepository.save(existing);
        return { proposal: saved, isDuplicate: false };
      }

      return { proposal: existing, isDuplicate: true };
    }

    const proposedPatch = this.buildProposedPatch(input.event);
    const provenance = this.buildProvenance(
      input.source,
      input.event,
      input.retrievedAt,
    );

    const proposal = this.proposalRepository.create({
      sourceId: input.source.sourceId,
      sourceEventId: input.event.id,
      sourceFingerprint: fingerprint,
      changeType: 'addition',
      status: 'pending',
      proposedPatch,
      provenance,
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
      // Another delivery inserted this source event first; return its proposal.
      const winner = await this.proposalRepository.findOne({
        where: {
          sourceId: input.source.sourceId,
          sourceEventId: input.event.id,
        },
      });
      if (!winner) throw error;
      return { proposal: winner, isDuplicate: true };
    }
    this.logger.log(
      `Staged pending addition proposal ${saved.id} for source ${input.source.sourceId}:${input.event.id}`,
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

    return this.stagePendingAdditionFromFeed(input);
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
        'Deterministic catalog reconciliation: stages feed additions into catalog_change_proposals without publishing concerts or creating bands.',
      executorType: 'deterministic',
      timeoutMs: 30_000,
      inputSchema: ReconciliationAdditionInputSchema,
      outputSchema: ReconciliationSummarySchema,
      execute: async (input) => {
        const { proposal, isDuplicate } =
          await this.stagePendingAdditionFromFeed(input);
        return {
          proposalId: proposal.id,
          sourceId: proposal.sourceId,
          sourceEventId: proposal.sourceEventId,
          changeType: proposal.changeType,
          status: proposal.status,
          isDuplicate,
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
    });

    return createHash('sha256').update(payload).digest('hex');
  }

  private buildProposedPatch(event: FeedEventInput): ProposedConcertPatch {
    const venue = this.parseVenueFromLocation(event.location);
    const rawTitle = (event.summary || 'Untitled show').trim();
    const title = this.sanitizeConcertTitle(
      rawTitle,
      venue?.name ? [venue.name] : [],
    );
    const artistNames = this.extractArtistNames(rawTitle, venue?.name);

    const startsAt = this.resolveStartDate(event);
    const endsAt = this.resolveEndDate(event);
    const ticketUrl = this.extractTicketUrl(event.description, event.htmlLink);

    return {
      title,
      startsAt,
      endsAt,
      venue,
      artistNames: artistNames.length ? artistNames : [title],
      genre: null,
      description: event.description?.trim() || null,
      ticketUrl,
      ageRestriction: this.extractAgeRestriction(event.description),
      price: null,
    };
  }

  private buildProvenance(
    source: FeedSourceIdentity,
    event: FeedEventInput,
    retrievedAt?: string,
  ): ProposalProvenance {
    return {
      sourceId: source.sourceId,
      sourceType: source.sourceType,
      sourceUrl: source.sourceUrl,
      sourceName: source.sourceName,
      sourceEventId: event.id,
      retrievedAt: retrievedAt ?? new Date().toISOString(),
      rawEvent: event as Record<string, unknown>,
      extractionMethod: 'deterministic',
      confidence: 1.0,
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
      // Check for state / zip in later parts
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

    // Strip trailing date in parens
    while (TRAILING_DATE_PAREN_RE.test(current)) {
      current = current.replace(TRAILING_DATE_PAREN_RE, '').trim();
    }

    // Strip trailing venue suffix, e.g. " at Cat's Cradle" or " @ Cat's Cradle"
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
