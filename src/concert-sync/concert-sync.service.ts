import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { Between, In, Repository } from 'typeorm';
import { Concert } from '../apis/concerts/entities/concert.entity';
import { ConcertCatalogStatus } from '../apis/concerts/entities/concert.entity';
import { generateUniqueConcertSlug } from '../apis/concerts/concert-slug.util';
import { CatalogSource } from '../apis/concerts/entities/catalog-source.entity';
import {
  ConcertBandLineup,
  PerformanceRole,
} from '../apis/concerts/entities/concert-band-lineup.entity';
import { VenueService } from '../apis/venues/venue.service';
import { BandService } from '../apis/bands/band.service';
import { User } from '../apis/users/entities/user.entity';
import { CreateConcertSyncJobDto } from './dto/create-concert-sync-job.dto';
import {
  ListConcertSyncJobsDto,
  type SyncJobStatus,
} from './dto/list-concert-sync-jobs.dto';
import { RefreshTopPicksDto } from './dto/refresh-top-picks.dto';
import { ConcertSyncEvent } from './entities/concert-sync-event.entity';
import { ConcertSyncJob } from './entities/concert-sync-job.entity';
import { GeminiConcertExtractorService } from './services/gemini-concert-extractor.service';
import { GoogleCalendarClientService } from './services/google-calendar-client.service';
import { IcalCalendarClientService } from './services/ical-calendar-client.service';
import type { ConcertExtractionResult } from './interfaces/concert-extraction.interface';
import type { GoogleCalendarEvent } from './interfaces/google-calendar-event.interface';
import { evaluateConcertCompleteness } from '../apis/concerts/utils/concert-completeness.util';
import { CatalogReconciliationService } from './services/catalog-reconciliation.service';
import { Optional } from '@nestjs/common';

@Injectable()
export class ConcertSyncService {
  private readonly defaultCalendarId = 'primary';

  constructor(
    @InjectRepository(ConcertSyncJob)
    private readonly jobRepository: Repository<ConcertSyncJob>,
    @InjectRepository(ConcertSyncEvent)
    private readonly syncEventRepository: Repository<ConcertSyncEvent>,
    @InjectRepository(Concert)
    private readonly concertRepository: Repository<Concert>,
    private readonly calendarClient: GoogleCalendarClientService,
    private readonly icalCalendarClient: IcalCalendarClientService,
    private readonly geminiExtractor: GeminiConcertExtractorService,
    private readonly configService: ConfigService,
    private readonly venueService: VenueService,
    private readonly bandService: BandService,
    @Optional()
    private readonly reconciliationService?: CatalogReconciliationService,
    @InjectRepository(CatalogSource)
    @Optional()
    private readonly sourceRepository?: Repository<CatalogSource>,
  ) {}

  async resolveCatalogSource(
    calendarId: string,
  ): Promise<CatalogSource | null> {
    if (!this.sourceRepository) {
      return null;
    }
    const trimmed = calendarId.trim();
    const allSources = await this.sourceRepository.find();

    // 1. Exact ID match
    const byId = allSources.find((s) => s.id === trimmed);
    if (byId) return byId;

    // 2. Exact URL match
    const byUrl = allSources.find((s) => s.url === trimmed);
    if (byUrl) return byUrl;

    // 3. Configured GCal calendar IDs
    const configuredGcalId = this.configService
      .get<string>('GOOGLE_CALENDAR_ID')
      ?.trim();
    const configuredGcalEmail =
      this.configService.get<string>('GOOGLE_CALENDAR_EMAIL')?.trim() ||
      'ezvibesinc@gmail.com';
    if (
      trimmed === 'primary' ||
      trimmed === configuredGcalId ||
      trimmed === configuredGcalEmail ||
      trimmed.toLowerCase() === configuredGcalEmail.toLowerCase()
    ) {
      const gcalSource = allSources.find(
        (s) => s.id === 'ezvibes-gcal' || s.sourceType === 'gcal',
      );
      if (gcalSource) return gcalSource;
    }

    // 4. Configured iCal URLs
    const configuredJambaseUrl = this.configService
      .get<string>('JAMBASE_ICAL_URL')
      ?.trim();
    if (configuredJambaseUrl && trimmed === configuredJambaseUrl) {
      const jambaseSource = allSources.find((s) => s.id === 'jambase-nc-ical');
      if (jambaseSource) return jambaseSource;
    }

    return null;
  }

  async validateActiveCatalogSource(
    calendarId: string,
  ): Promise<CatalogSource> {
    if (!this.sourceRepository) {
      throw new BadRequestException(
        'Catalog source repository is not configured.',
      );
    }
    const source = await this.resolveCatalogSource(calendarId);
    if (!source) {
      const allSources = await this.sourceRepository.find();
      const known = allSources.map((s) => s.id).join(', ') || 'none';
      throw new BadRequestException(
        `Catalog source "${calendarId}" is not registered in catalog_sources. Known sources: ${known}.`,
      );
    }
    if (!source.isActive) {
      throw new BadRequestException(
        `Catalog source "${source.name}" (${source.id}) is inactive. Enable the source in the catalog source registry before syncing. Triangle Shows remains disabled pending policy approval.`,
      );
    }
    return source;
  }

  async createJobForOwner(owner: User, dto: CreateConcertSyncJobDto) {
    const calendarId = dto.calendarId?.trim() || this.defaultCalendarId;
    const rangeStart = dto.fromDate ? new Date(dto.fromDate) : null;
    const rangeEnd = dto.toDate ? new Date(dto.toDate) : null;
    const sampleEvents = Array.isArray(dto.sampleEvents)
      ? dto.sampleEvents
      : undefined;

    if (rangeStart && rangeEnd && rangeStart > rangeEnd) {
      throw new BadRequestException('fromDate cannot be after toDate.');
    }
    const accessToken =
      dto.googleAccessToken?.trim() || this.getConfiguredCalendarAccessToken();

    if (
      !accessToken &&
      !sampleEvents?.length &&
      !this.isPublicCalendarUrl(calendarId) &&
      !this.calendarClient.hasConfiguredServerCredential()
    ) {
      throw new BadRequestException(
        'Google Calendar access is not configured. Set GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON or GOOGLE_CALENDAR_SERVICE_ACCOUNT_EMAIL and GOOGLE_CALENDAR_SERVICE_ACCOUNT_PRIVATE_KEY.',
      );
    }

    if (!sampleEvents?.length) {
      await this.validateActiveCatalogSource(calendarId);
    }

    const job = await this.jobRepository.save(
      this.jobRepository.create({
        owner,
        calendarId,
        status: 'queued',
        requestedRangeStart: rangeStart,
        requestedRangeEnd: rangeEnd,
        refreshTopPicks: dto.refreshTopPicks ?? true,
        jobMetadata: {
          geminiPrompt: dto.geminiPrompt?.trim() || null,
          geminiContext: dto.geminiContext?.trim() || null,
          dryRun: dto.dryRun ?? false,
          maxEvents: this.resolveMaxEvents(dto.maxEvents),
          geminiEnabled: this.geminiExtractor.isGeminiEnabled(),
          sampleMode: Boolean(sampleEvents?.length),
          autoApproveQualified: false, // D-2 Strict 100% Proposal Queue
          syncSource: sampleEvents?.length
            ? 'sample_events'
            : this.isPublicCalendarUrl(calendarId)
              ? 'ical_calendar'
              : 'google_calendar',
        },
      }),
    );

    void this.runJob(job.id, {
      accessToken,
      customPrompt: dto.geminiPrompt,
      customContext: dto.geminiContext,
      sampleEvents: sampleEvents as GoogleCalendarEvent[] | undefined,
      dryRun: dto.dryRun ?? false,
      maxEvents: this.resolveMaxEvents(dto.maxEvents),
    });

    return this.formatJob(job);
  }

  async listJobsForOwner(owner: User, query: ListConcertSyncJobsDto) {
    const qb = this.jobRepository
      .createQueryBuilder('job')
      .leftJoinAndSelect('job.owner', 'owner')
      .where('job.owner_id = :ownerId', { ownerId: owner.id })
      .orderBy('job.createdAt', 'DESC')
      .take(query.limit)
      .skip(query.offset);

    if (query.status) {
      qb.andWhere('job.status = :status', { status: query.status });
    }

    const [jobs, total] = await qb.getManyAndCount();

    return {
      total,
      items: jobs.map((job) => this.formatJob(job)),
    };
  }

  async getJobForOwner(id: string, owner: User) {
    const job = await this.findOwnerJob(id, owner.id);

    const recentMappings = await this.syncEventRepository.find({
      where: { lastJob: { id: job.id }, owner: { id: owner.id } },
      order: { updatedAt: 'DESC' },
      take: 10,
      relations: { concert: true },
    });

    return {
      ...this.formatJob(job),
      recentEvents: recentMappings.map((mapping) => ({
        calendarEventId: mapping.calendarEventId,
        concertId: mapping.concert?.id ?? null,
        concertTitle: mapping.concert?.title ?? null,
        isAdminApproved: mapping.concert?.isAdminApproved ?? false,
        extractionConfidence: mapping.extractionConfidence ?? null,
        needsGuidance: mapping.needsGuidance,
        extractionWarnings: mapping.extractionWarnings,
        updatedAt: mapping.updatedAt,
      })),
    };
  }

  private async runJob(
    jobId: string,
    options: {
      accessToken?: string;
      customPrompt?: string;
      customContext?: string;
      sampleEvents?: GoogleCalendarEvent[];
      dryRun?: boolean;
      maxEvents?: number;
    },
  ): Promise<void> {
    const job = await this.jobRepository.findOne({
      where: { id: jobId },
      relations: { owner: true },
    });

    if (!job) {
      return;
    }

    try {
      job.status = 'processing';
      job.startedAt = new Date();
      job.errorMessage = null;
      await this.jobRepository.save(job);

      let resolvedSource: CatalogSource | undefined;
      if (!options.sampleEvents?.length) {
        resolvedSource = await this.validateActiveCatalogSource(job.calendarId);
      }

      const fetchCalendarId =
        resolvedSource?.sourceType === 'ical'
          ? resolvedSource.url
          : resolvedSource && job.calendarId === resolvedSource.id
            ? this.configService.get<string>('GOOGLE_CALENDAR_ID')?.trim() ||
              this.configService.get<string>('GOOGLE_CALENDAR_EMAIL')?.trim() ||
              resolvedSource.url
            : job.calendarId;
      const page = await this.loadSourceEvents(
        { ...job, calendarId: fetchCalendarId },
        options,
      );

      if (resolvedSource && this.sourceRepository) {
        resolvedSource.lastFetchedAt = new Date();
        await this.sourceRepository.save(resolvedSource);
      }

      job.calendarTimezone = page.timeZone || job.calendarTimezone;
      job.totalEventsFetched = page.items.length;
      await this.jobRepository.save(job);

      const processableEvents = page.items.filter((event) =>
        this.isProcessableEvent(event),
      );
      const liveEvents = processableEvents.slice(0, options.maxEvents);
      const eventsLimited = processableEvents.length > liveEvents.length;
      if (!liveEvents.length) {
        job.status = 'completed';
        job.completedAt = new Date();
        job.jobMetadata = {
          ...(job.jobMetadata || {}),
          eventsLimited,
          processableEvents: processableEvents.length,
        };
        await this.jobRepository.save(job);
        return;
      }

      if (options.dryRun) {
        job.eventsProcessed = liveEvents.length;
        job.eventsSkipped = Math.max(
          0,
          processableEvents.length - liveEvents.length,
        );
        job.status = 'completed';
        job.completedAt = new Date();
        job.jobMetadata = {
          ...(job.jobMetadata || {}),
          dryRun: true,
          eventsLimited,
          processableEvents: processableEvents.length,
          dryRunEvents: liveEvents.slice(0, 10).map((event) => ({
            id: event.id,
            summary: event.summary ?? null,
            sanitizedEvent:
              this.geminiExtractor.getSanitizedEventPreview(event),
            promptPreview: this.geminiExtractor.buildPromptPreview(event, {
              customPrompt: options.customPrompt,
              customContext: options.customContext,
            }),
          })),
        };
        await this.jobRepository.save(job);
        return;
      }

      const mappingByEventId = await this.fetchMappingsForEvents(
        job.owner.id,
        job.calendarId,
        liveEvents.map((event) => event.id),
      );

      let created = 0;
      let updated = 0;
      let skipped = 0;
      let processed = 0;
      const autoApproved = 0;
      let needsReview = 0;
      const extractionWarnings = new Set<string>();
      const fallbackReasons = new Map<string, number>();
      const geminiExtractions = 0;
      const heuristicExtractions = 0;

      for (const event of liveEvents) {
        if (!this.reconciliationService) {
          throw new Error(
            'Catalog reconciliation is required for feed imports.',
          );
        }
        const result = await this.reconciliationService.reconcileFeedEvent({
          source: {
            sourceId: resolvedSource ? resolvedSource.id : job.calendarId,
            sourceType: resolvedSource
              ? resolvedSource.sourceType
              : this.isPublicCalendarUrl(job.calendarId)
                ? 'ical'
                : 'gcal',
            sourceUrl:
              this.toValidHttpUrl(
                resolvedSource ? resolvedSource.url : job.calendarId,
              ) ?? this.toValidHttpUrl(event.htmlLink),
          },
          event: { ...event },
          targetConcertId: mappingByEventId.get(event.id)?.concert?.id,
          retrievedAt: new Date().toISOString(),
        });
        processed += 1;
        if (result.isDuplicate) skipped += 1;
        else {
          needsReview += 1;
          if (result.proposal.changeType === 'addition') created += 1;
          else updated += 1;
        }
      }

      job.eventsCreated = created;
      job.eventsUpdated = updated;
      job.eventsSkipped = skipped;
      job.eventsProcessed = processed;

      job.status = 'completed';
      job.jobMetadata = {
        ...(job.jobMetadata || {}),
        eventsLimited,
        processableEvents: processableEvents.length,
        geminiExtractions,
        heuristicExtractions,
        autoApprovedCount: autoApproved,
        needsReviewCount: needsReview,
        fallbackReasons: Object.fromEntries(fallbackReasons),
        extractionWarnings: Array.from(extractionWarnings).slice(0, 20),
      };

      if (job.refreshTopPicks) {
        const topPicksResult = await this.refreshTopPicks(job.owner.id, {
          horizonDays: 90,
          limit: 100,
          onlyUpcoming: true,
        });

        job.jobMetadata = {
          ...(job.jobMetadata || {}),
          topPicksRefresh: topPicksResult,
        };
      }

      job.completedAt = new Date();
      await this.jobRepository.save(job);
    } catch (error) {
      job.status = 'failed';
      job.completedAt = new Date();
      job.errorMessage =
        error instanceof Error
          ? error.message.slice(0, 500)
          : 'Unknown concert sync failure';
      await this.jobRepository.update(job.id, {
        status: 'failed',
        completedAt: job.completedAt,
        errorMessage: job.errorMessage,
      });
    }
  }

  private async refreshTopPicks(ownerId: number, dto: RefreshTopPicksDto = {}) {
    const horizonDays = dto.horizonDays ?? 90;
    const limit = dto.limit ?? 100;
    const onlyUpcoming = dto.onlyUpcoming ?? true;
    const horizonEnd = new Date();
    horizonEnd.setDate(horizonEnd.getDate() + horizonDays);

    const qb = this.concertRepository
      .createQueryBuilder('concert')
      .where('concert.owner_id = :ownerId', { ownerId })
      .andWhere('concert.isAdminApproved = true')
      .andWhere('concert.catalogStatus = :activeCatalogStatus', {
        activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
      })
      .leftJoin('concert_upvotes', 'upvote', 'upvote.concert_id = concert.id')
      .addSelect('COUNT(DISTINCT upvote.id)', 'upvote_count')
      .groupBy('concert.id')
      .orderBy('concert.startsAt', 'ASC');

    if (onlyUpcoming) {
      qb.andWhere('concert.startsAt >= :now', {
        now: new Date().toISOString(),
      });
    }

    qb.andWhere('concert.startsAt <= :horizonEnd', {
      horizonEnd: horizonEnd.toISOString(),
    });

    const { entities, raw } = await qb.getRawAndEntities();
    if (!entities.length) {
      await this.clearStaleTopPicks(ownerId, []);
      return {
        evaluated: 0,
        topPicks: 0,
        horizonDays,
      };
    }

    const upvoteMap = new Map<string, number>(
      raw.map((entry) => {
        const typedEntry = entry as Record<string, unknown>;
        return [
          String(typedEntry.concert_id),
          Number(typedEntry.upvote_count ?? 0),
        ];
      }),
    );

    const now = Date.now();
    const ranked = entities
      .map((concert) => {
        const startsAtMillis = concert.startsAt?.getTime() ?? now;
        const daysUntil = Math.max(
          0,
          (startsAtMillis - now) / (1000 * 60 * 60 * 24),
        );
        const freshnessScore = 1 / (1 + daysUntil / 14);
        const upvoteScore = Math.log2(1 + (upvoteMap.get(concert.id) ?? 0));
        const score = Number(
          (freshnessScore * 0.6 + upvoteScore * 0.4).toFixed(4),
        );

        return {
          concert,
          score,
        };
      })
      .sort((a, b) => b.score - a.score);

    const topConcertIds = new Set(
      ranked.slice(0, Math.min(limit, 50)).map((row) => row.concert.id),
    );

    let updatedTopPicks = 0;
    for (const row of ranked) {
      const isTopPick = topConcertIds.has(row.concert.id);
      const result = await this.concertRepository
        .createQueryBuilder()
        .update(Concert)
        .set({
          isTopPick,
          topPickScore: row.score,
          topPickRefreshedAt: new Date(),
        })
        .where('id = :concertId', { concertId: row.concert.id })
        .andWhere('version = :observedVersion', {
          observedVersion: row.concert.version,
        })
        .andWhere('catalog_status = :activeCatalogStatus', {
          activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
        })
        .andWhere('is_admin_approved = true')
        .execute();

      if (isTopPick && result.affected === 1) {
        updatedTopPicks += 1;
      }
    }

    await this.clearStaleTopPicks(
      ownerId,
      ranked.map((row) => row.concert.id),
    );

    return {
      evaluated: ranked.length,
      topPicks: updatedTopPicks,
      horizonDays,
    };
  }

  private async clearStaleTopPicks(
    ownerId: number,
    retainedConcertIds: string[],
  ) {
    const qb = this.concertRepository
      .createQueryBuilder()
      .update(Concert)
      .set({
        isTopPick: false,
        topPickScore: null,
        topPickRefreshedAt: new Date(),
      })
      .where('owner_id = :ownerId', { ownerId })
      .andWhere('(is_top_pick = true OR top_pick_score IS NOT NULL)');

    if (retainedConcertIds.length) {
      qb.andWhere('id NOT IN (:...retainedConcertIds)', {
        retainedConcertIds,
      });
    }

    await qb.execute();
  }

  private async loadSourceEvents(
    job: ConcertSyncJob,
    options: {
      accessToken?: string;
      sampleEvents?: GoogleCalendarEvent[];
    },
  ) {
    if (options.sampleEvents?.length) {
      return {
        items: options.sampleEvents,
        timeZone: 'UTC',
      };
    }

    if (this.isPublicCalendarUrl(job.calendarId)) {
      return this.icalCalendarClient.fetchAllEvents({
        url: job.calendarId,
        timeMin: job.requestedRangeStart?.toISOString(),
        timeMax: job.requestedRangeEnd?.toISOString(),
      });
    }

    const accessToken =
      options.accessToken?.trim() || this.getConfiguredCalendarAccessToken();

    if (!accessToken && !this.calendarClient.hasConfiguredServerCredential()) {
      throw new BadRequestException(
        'Google Calendar access is not configured for google_calendar sync runs.',
      );
    }

    return this.calendarClient.fetchAllEvents({
      accessToken,
      calendarId: job.calendarId,
      timeMin: job.requestedRangeStart?.toISOString(),
      timeMax: job.requestedRangeEnd?.toISOString(),
    });
  }

  private resolveMaxEvents(requestedMaxEvents?: number) {
    const configured = Number(
      this.configService.get<string>('CONCERT_SYNC_MAX_EVENTS_PER_JOB'),
    );
    const fallback = Number.isFinite(configured) ? configured : 25;
    const value = requestedMaxEvents ?? fallback;
    return Math.min(Math.max(Math.trunc(value), 1), 100);
  }

  private getConfiguredCalendarAccessToken() {
    return this.configService
      .get<string>('GOOGLE_CALENDAR_ACCESS_TOKEN')
      ?.trim();
  }

  private isPublicCalendarUrl(value: string) {
    return /^https?:\/\//i.test(value.trim());
  }

  private toValidHttpUrl(value?: string): string | undefined {
    const trimmed = value?.trim();
    if (!trimmed || !this.isPublicCalendarUrl(trimmed)) {
      return undefined;
    }
    try {
      new URL(trimmed);
      return trimmed.length <= 2048 ? trimmed : undefined;
    } catch {
      return undefined;
    }
  }

  private async upsertConcertFromEvent(
    owner: User,
    extraction: ConcertExtractionResult,
    existingConcertId?: string,
    autoApproveQualified = true,
  ) {
    let concert = existingConcertId
      ? await this.concertRepository.findOne({
          where: { id: existingConcertId, owner: { id: owner.id } },
        })
      : null;

    if (!concert) {
      concert = await this.findLikelyDuplicateConcert(owner, extraction);
    }

    if (concert && this.isProtectedFromSync(concert)) {
      return {
        concert,
        wasCreated: false,
        wasSkipped: true,
        wasAutoApproved: Boolean(concert.isAdminApproved),
      };
    }

    const firstVenue = extraction.venues?.[0];
    const resolvedVenue = firstVenue
      ? await this.venueService.findOrCreateByName(
          firstVenue.name,
          firstVenue.city || undefined,
          firstVenue.state || undefined,
        )
      : null;

    const artistNames = extraction.artists?.map((a) => a.name) || [];
    if (artistNames.length === 0) {
      artistNames.push(extraction.title);
    }
    const resolvedBands =
      await this.bandService.findOrCreateManyByName(artistNames);

    const buildLineup = (concertId?: string) =>
      resolvedBands.map((band, index) => {
        const cbl = new ConcertBandLineup();
        if (concertId) {
          cbl.concertId = concertId;
        }
        cbl.bandId = band.id;
        cbl.band = band;
        cbl.performanceRole = PerformanceRole.HEADLINER;
        cbl.performanceOrder = index;
        return cbl;
      });

    const completeness = evaluateConcertCompleteness({
      title: extraction.title,
      genre: extraction.genre,
      startsAt: new Date(extraction.startsAt),
      venue: resolvedVenue,
    });
    const shouldAutoApprove = autoApproveQualified && completeness.isComplete;

    if (!concert) {
      const parsedStartsAt = new Date(extraction.startsAt);
      const slug = await generateUniqueConcertSlug(
        this.concertRepository,
        extraction.title,
        parsedStartsAt,
      );
      concert = this.concertRepository.create({
        owner,
        title: extraction.title,
        slug,
        genre: extraction.genre,
        startsAt: parsedStartsAt,
        endsAt: extraction.endsAt ? new Date(extraction.endsAt) : null,
        venue: resolvedVenue,
        lineup: buildLineup(),
        description: extraction.description ?? null,
        isAdminApproved: shouldAutoApprove,
        adminApprovedAt: shouldAutoApprove ? new Date() : null,
        adminApprovedByUserId: shouldAutoApprove ? owner.id : null,
      });

      const saved = await this.concertRepository.save(concert);
      return {
        concert: saved,
        wasCreated: true,
        wasSkipped: false,
        wasAutoApproved: shouldAutoApprove,
      };
    }

    const existingConcert = concert;
    const saved = await this.concertRepository.manager.transaction(
      async (manager) => {
        const updateResult = await manager
          .createQueryBuilder()
          .update(Concert)
          .set({
            title: extraction.title,
            genre: extraction.genre,
            startsAt: new Date(extraction.startsAt),
            endsAt: extraction.endsAt ? new Date(extraction.endsAt) : null,
            venueId: resolvedVenue?.id ?? null,
            description: extraction.description ?? null,
            ...(shouldAutoApprove
              ? {
                  isAdminApproved: true,
                  adminApprovedAt: new Date(),
                  adminApprovedByUserId: owner.id,
                }
              : {}),
          })
          .where('id = :concertId', { concertId: existingConcert.id })
          .andWhere('owner_id = :ownerId', { ownerId: owner.id })
          .andWhere('version = :observedVersion', {
            observedVersion: existingConcert.version,
          })
          .andWhere('editorial_locked_at IS NULL')
          .andWhere('is_admin_approved = false')
          .andWhere('catalog_status <> :archivedCatalogStatus', {
            archivedCatalogStatus: ConcertCatalogStatus.ARCHIVED,
          })
          .execute();

        if (updateResult.affected !== 1) {
          return null;
        }

        await manager.delete(ConcertBandLineup, {
          concertId: existingConcert.id,
        });
        const lineup = buildLineup(existingConcert.id);
        if (lineup.length) {
          await manager.save(ConcertBandLineup, lineup);
        }

        return manager.findOne(Concert, {
          where: { id: existingConcert.id, owner: { id: owner.id } },
          relations: ['venue', 'lineup', 'sets'],
        });
      },
    );

    if (!saved) {
      return {
        concert: existingConcert,
        wasCreated: false,
        wasSkipped: true,
        wasAutoApproved: Boolean(existingConcert.isAdminApproved),
      };
    }

    return {
      concert: saved,
      wasCreated: false,
      wasSkipped: false,
      wasAutoApproved: Boolean(saved.isAdminApproved),
    };
  }

  private async findLikelyDuplicateConcert(
    owner: User,
    extraction: ConcertExtractionResult,
  ) {
    const startsAt = new Date(extraction.startsAt);
    if (Number.isNaN(startsAt.getTime())) {
      return null;
    }

    const windowStart = new Date(startsAt.getTime() - 2 * 60 * 60 * 1000);
    const windowEnd = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
    const normalizedTitle = this.normalizeDuplicateText(extraction.title);
    const venueName = this.normalizeDuplicateText(extraction.venues[0]?.name);

    const candidates = await this.concertRepository.find({
      where: {
        owner: { id: owner.id },
        startsAt: Between(windowStart, windowEnd),
      },
      take: 25,
    });

    return (
      candidates.find((candidate) => {
        if (this.normalizeDuplicateText(candidate.title) !== normalizedTitle) {
          return false;
        }

        const candidateVenue = this.normalizeDuplicateText(
          candidate.venue?.name,
        );
        return this.hasVenueOverlap(candidateVenue, venueName);
      }) ?? null
    );
  }

  private isProtectedFromSync(concert?: Concert | null) {
    return (
      Boolean(concert?.editorialLockedAt) ||
      Boolean(concert?.isAdminApproved) ||
      concert?.catalogStatus === ConcertCatalogStatus.ARCHIVED
    );
  }

  private normalizeDuplicateText(value?: string | null) {
    return (value ?? '')
      .toLowerCase()
      .replace(/&/g, 'and')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  private hasVenueOverlap(left: string, right: string) {
    if (!left || !right) return false;
    if (left === right) return true;
    if (left.includes(right) || right.includes(left)) return true;

    const leftTokens = new Set(
      left.split(' ').filter((token) => token.length >= 4),
    );
    const rightTokens = right.split(' ').filter((token) => token.length >= 4);
    if (!leftTokens.size || !rightTokens.length) return false;

    const matches = rightTokens.filter((token) => leftTokens.has(token)).length;
    return matches / Math.max(leftTokens.size, rightTokens.length) >= 0.6;
  }

  private async upsertSyncMapping(params: {
    owner: User;
    job: ConcertSyncJob;
    event: GoogleCalendarEvent;
    eventFingerprint: string;
    extraction: ConcertExtractionResult;
    concert: Concert;
    mapping?: ConcertSyncEvent;
  }) {
    const mapping =
      params.mapping ??
      this.syncEventRepository.create({
        owner: params.owner,
        calendarId: params.job.calendarId,
        calendarEventId: params.event.id,
      });

    mapping.concert = params.concert;
    mapping.lastJob = params.job;
    mapping.eventFingerprint = params.eventFingerprint;
    mapping.sourceUpdatedAt = params.event.updated
      ? new Date(params.event.updated)
      : null;
    mapping.lastSyncedAt = new Date();
    mapping.extractionConfidence = params.extraction.confidence;
    mapping.needsGuidance = params.extraction.needsGuidance;
    mapping.extractionWarnings = params.extraction.guidanceQuestions;
    mapping.rawEvent = params.event as unknown as Record<string, unknown>;

    await this.syncEventRepository.save(mapping);
  }

  private async fetchMappingsForEvents(
    ownerId: number,
    calendarId: string,
    eventIds: string[],
  ) {
    if (!eventIds.length) {
      return new Map<string, ConcertSyncEvent>();
    }

    const mappings = await this.syncEventRepository.find({
      where: {
        owner: { id: ownerId },
        calendarId,
        calendarEventId: In(eventIds),
      },
      relations: { concert: true },
    });

    return new Map(
      mappings.map((mapping) => [mapping.calendarEventId, mapping]),
    );
  }

  private buildEventFingerprint(event: GoogleCalendarEvent): string {
    const payload = {
      id: event.id,
      summary: event.summary,
      description: event.description,
      location: event.location,
      start: event.start,
      end: event.end,
      updated: event.updated,
    };

    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private isProcessableEvent(event: GoogleCalendarEvent) {
    if (!event?.id) return false;
    if (event.status === 'cancelled' || event.status === 'canceled')
      return true;

    const start = event.start?.dateTime || event.start?.date;
    if (!start) return false;

    return true;
  }

  private async findOwnerJob(id: string, ownerId: number) {
    const job = await this.jobRepository.findOne({
      where: { id, owner: { id: ownerId } },
      relations: { owner: true },
    });

    if (!job) {
      throw new NotFoundException(`Concert sync job ${id} not found`);
    }

    return job;
  }

  private formatJob(job: ConcertSyncJob) {
    return {
      id: job.id,
      status: job.status as SyncJobStatus,
      performedByUserId: job.owner?.id ?? null,
      performedByUserEmail: job.owner?.email ?? null,
      calendarId: job.calendarId,
      calendarTimezone: job.calendarTimezone ?? null,
      requestedRangeStart: job.requestedRangeStart,
      requestedRangeEnd: job.requestedRangeEnd,
      refreshTopPicks: job.refreshTopPicks,
      totalEventsFetched: job.totalEventsFetched,
      eventsProcessed: job.eventsProcessed,
      eventsCreated: job.eventsCreated,
      eventsUpdated: job.eventsUpdated,
      eventsSkipped: job.eventsSkipped,
      errorMessage: job.errorMessage ?? null,
      metadata: job.jobMetadata,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }
}
