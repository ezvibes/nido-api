import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { IngestionCandidate } from '../entities/ingestion-candidate.entity';
import { IngestionJob } from '../entities/ingestion-job.entity';
import { ConcertUpload } from '../entities/concert-upload.entity';
import {
  Concert,
  ConcertCatalogStatus,
} from '../../apis/concerts/entities/concert.entity';
import {
  ConcertBandLineup,
  PerformanceRole,
} from '../../apis/concerts/entities/concert-band-lineup.entity';
import { Venue } from '../../apis/venues/entities/venue.entity';
import { Band } from '../../apis/bands/entities/band.entity';
import { parseEasternDateTime } from '../../common/concert-time';
import { IngestionStage } from '../interfaces/ingestion-enums';
import { generateUniqueConcertSlug } from '../../apis/concerts/concert-slug.util';

export interface PublishCandidateDto {
  title: string;
  date?: string; // YYYY-MM-DD
  time?: string; // HH:mm or HH:mm:ss
  venueId?: string;
  venueName?: string;
  bandIds: string[];
  bandNames?: string[];
  genreIds: string[];
  genre?: string;
  notes?: string;
  description?: string | null;
  ticketUrl?: string | null;
  confirmTicketUrlOverwrite?: boolean;
  reviewDurationMs: number;
}

export interface DuplicateDecisionDto {
  decision: 'link' | 'merge' | 'publish_separately' | 'reject';
  targetConcertId?: string; // required for link and merge
  publishData?: PublishCandidateDto; // required for publish_separately or merge
  reviewDurationMs: number;
  rejectReason?: string;
}

export function isValidTicketUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveValidatedFallbackTicketUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return isValidTicketUrl(trimmed) ? trimmed : null;
}

function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-]+/g, '')
    .replace(/\-\-+/g, '-');
}

@Injectable()
export class IngestionPublicationService {
  private readonly logger = new Logger(IngestionPublicationService.name);

  constructor(private readonly dataSource: DataSource) {}

  private buildStartsAt(dateStr?: string, timeStr?: string): Date {
    const cleanDate = (dateStr || '').trim();
    const rawTime = (timeStr || '').trim();
    if (!cleanDate || !rawTime) {
      throw new BadRequestException(
        `Concert date and time are required (received: "${dateStr}" "${timeStr}")`,
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      throw new BadRequestException(
        `Invalid Eastern concert date format (expected YYYY-MM-DD): ${dateStr}`,
      );
    }
    if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(rawTime)) {
      throw new BadRequestException(
        `Invalid Eastern concert time format (expected HH:mm): ${timeStr}`,
      );
    }
    const timeParts = rawTime.split(':');
    const hh = (timeParts[0] || '').padStart(2, '0');
    const mm = (timeParts[1] || '').padStart(2, '0');
    const ss = (timeParts[2] || '00').padStart(2, '0');
    const parsed = parseEasternDateTime(`${cleanDate}T${hh}:${mm}:${ss}`);
    if (!parsed) {
      throw new BadRequestException(
        `Invalid or nonexistent Eastern concert date/time: ${dateStr} ${timeStr}`,
      );
    }
    return parsed;
  }

  private async resolveVenueIdInTx(
    manager: EntityManager,
    dto: PublishCandidateDto,
    candidate: IngestionCandidate,
    upload?: ConcertUpload | null,
  ): Promise<string | null> {
    if (dto.venueId?.trim()) {
      return dto.venueId.trim();
    }
    if (candidate.suggestedVenueId?.trim()) {
      return candidate.suggestedVenueId.trim();
    }
    const venueName =
      dto.venueName?.trim() ||
      candidate.provenance?.venueExtracted?.rawValue?.trim() ||
      candidate.provenance?.venue?.rawValue?.trim();
    if (!venueName) {
      return upload?.venueId ?? null;
    }

    const venueRepo = manager.getRepository(Venue);
    const cleanCity =
      candidate.provenance?.venueExtracted?.normalizedValue?.city?.trim() ||
      upload?.city?.trim() ||
      'Unknown City';
    const cleanState =
      candidate.provenance?.venueExtracted?.normalizedValue?.state?.trim() ||
      upload?.state?.trim() ||
      'NC';
    const citySlug = slugify(cleanCity) || 'unknown-city';

    const existing = await venueRepo.findOne({
      where: { name: venueName, citySlug },
    });
    if (existing) {
      return existing.id;
    }

    const created = await venueRepo.save(
      venueRepo.create({
        name: venueName,
        city: cleanCity,
        citySlug,
        region: cleanState,
        regionSlug: slugify(cleanState) || 'nc',
      }),
    );
    return created.id;
  }

  private async resolveBandIdsInTx(
    manager: EntityManager,
    dto: PublishCandidateDto,
    candidate: IngestionCandidate,
  ): Promise<string[]> {
    if (Array.isArray(dto.bandNames) && dto.bandNames.length > 0) {
      const bandRepo = manager.getRepository(Band);
      const resolvedIds: string[] = [];
      for (const rawName of dto.bandNames) {
        const name = rawName?.trim();
        if (!name) continue;
        const baseSlug = slugify(name) || 'band';
        let existing: Band | null = null;
        if (typeof bandRepo.createQueryBuilder === 'function') {
          existing = await bandRepo
            .createQueryBuilder('band')
            .where('LOWER(band.name) = LOWER(:name)', { name })
            .getOne();
        }
        if (!existing) {
          existing = await bandRepo.findOne({ where: { slug: baseSlug } });
        }

        if (existing && existing.name?.toLowerCase() === name.toLowerCase()) {
          if (!resolvedIds.includes(existing.id)) {
            resolvedIds.push(existing.id);
          }
        } else {
          let uniqueSlug = baseSlug;
          let counter = 1;
          while (existing && existing.slug === uniqueSlug) {
            uniqueSlug = `${baseSlug}-${counter}`;
            counter++;
            existing = await bandRepo.findOne({ where: { slug: uniqueSlug } });
          }
          const saved = await bandRepo.save(
            bandRepo.create({
              name,
              slug: uniqueSlug,
              genres: [],
            }),
          );
          if (saved?.id && !resolvedIds.includes(saved.id)) {
            resolvedIds.push(saved.id);
          }
        }
      }
      if (resolvedIds.length > 0) {
        return resolvedIds;
      }
    }

    if (Array.isArray(dto.bandIds) && dto.bandIds.length > 0) {
      return Array.from(new Set(dto.bandIds.filter(Boolean)));
    }

    if (
      Array.isArray(candidate.suggestedBandIds) &&
      candidate.suggestedBandIds.length > 0
    ) {
      return Array.from(new Set(candidate.suggestedBandIds.filter(Boolean)));
    }

    return [];
  }

  async publishCandidate(
    candidateId: string,
    dto: PublishCandidateDto,
    reviewedByUserId: number,
  ): Promise<{ publishedConcertId: string }> {
    return this.dataSource.transaction(async (manager) => {
      const candidate = await this.lockCandidate(manager, candidateId);
      return this.publishLockedCandidateInTx(
        manager,
        candidate,
        dto,
        reviewedByUserId,
        'publish',
      );
    });
  }

  private async resolveConcertUploadInTx(
    manager: EntityManager,
    job: IngestionJob,
  ): Promise<ConcertUpload | null> {
    if (job.concertUpload) {
      return job.concertUpload;
    }
    if (job.concertUploadId) {
      const upload = await manager.findOne(ConcertUpload, {
        where: { id: job.concertUploadId },
      });
      if (upload) {
        job.concertUpload = upload;
      }
      return upload;
    }
    return null;
  }

  private async publishLockedCandidateInTx(
    manager: EntityManager,
    candidate: IngestionCandidate,
    dto: PublishCandidateDto,
    reviewedByUserId: number,
    decisionLabel: 'publish' | 'publish_separately' = 'publish',
    preloadedJob?: IngestionJob | null,
  ): Promise<{ publishedConcertId: string }> {
    if (candidate.status === 'published' && candidate.publishedConcertId) {
      return { publishedConcertId: candidate.publishedConcertId };
    }

    if (candidate.status !== 'pending') {
      throw new ConflictException(
        `Candidate ${candidate.id} cannot be published, status is ${candidate.status}`,
      );
    }

    const job =
      preloadedJob ??
      (await manager.findOne(IngestionJob, {
        where: { id: candidate.ingestionJobId },
        relations: { concertUpload: true },
      }));
    if (!job) {
      throw new NotFoundException(
        `Job for candidate ${candidate.id} not found`,
      );
    }

    const startsAt = this.buildStartsAt(dto.date, dto.time);
    const resolvedVenueId = await this.resolveVenueIdInTx(
      manager,
      dto,
      candidate,
      job.concertUpload,
    );
    const resolvedBandIds = await this.resolveBandIdsInTx(
      manager,
      dto,
      candidate,
    );
    const resolvedGenre =
      dto.genre?.trim() ||
      dto.genreIds?.[0]?.trim() ||
      candidate.provenance?.primaryGenre?.rawValue?.trim() ||
      candidate.provenance?.genres?.rawValue?.trim() ||
      job.concertUpload?.genre?.trim();
    if (!resolvedGenre) {
      throw new BadRequestException(
        'Genre is required. Please select or verify a genre.',
      );
    }
    let resolvedTicketUrl: string | null;
    if (dto.ticketUrl === null) {
      resolvedTicketUrl = null;
    } else if (dto.ticketUrl !== undefined && dto.ticketUrl.trim() !== '') {
      const trimmed = dto.ticketUrl.trim();
      if (!isValidTicketUrl(trimmed)) {
        throw new BadRequestException(
          'ticketUrl must be a valid HTTP or HTTPS URL',
        );
      }
      resolvedTicketUrl = trimmed;
    } else {
      resolvedTicketUrl = resolveValidatedFallbackTicketUrl(
        job.concertUpload?.ticketUrl,
      );
    }

    // 3. Create canonical Concert entity
    const concertRepository = manager.getRepository(Concert);
    const slug = await generateUniqueConcertSlug(
      concertRepository,
      dto.title,
      startsAt,
    );

    const newConcert = concertRepository.create({
      owner: {
        id: job.concertUpload?.uploadedByUserId || reviewedByUserId,
      } as any,
      title: dto.title,
      slug,
      genre: resolvedGenre,
      venueId: resolvedVenueId ?? undefined,
      venue: resolvedVenueId ? ({ id: resolvedVenueId } as any) : null,
      startsAt,
      description:
        dto.description !== undefined ? dto.description?.trim() || null : null,
      ticketUrl: resolvedTicketUrl,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      isAdminApproved: true,
      adminApprovedAt: new Date(),
      adminApprovedByUserId: reviewedByUserId,
      version: 1,
    });
    const savedConcert = await concertRepository.save(newConcert);

    // Create lineup
    if (resolvedBandIds.length > 0) {
      const lineupRepo = manager.getRepository(ConcertBandLineup);
      const lineups = resolvedBandIds.map((bandId, index) => {
        return lineupRepo.create({
          concertId: savedConcert.id,
          bandId: bandId,
          performanceOrder: index,
          performanceRole:
            index === 0 ? PerformanceRole.HEADLINER : PerformanceRole.SUPPORT,
        });
      });
      await lineupRepo.save(lineups);
    }

    // Update Candidate (reviewAudit requested by Code Review)
    candidate.status = 'published';
    candidate.publishedConcertId = savedConcert.id;
    if (!candidate.provenance) candidate.provenance = {};
    candidate.provenance.reviewAudit = {
      reviewDurationMs: dto.reviewDurationMs,
      decision: decisionLabel,
      reviewNotes: dto.notes?.trim() || undefined,
      reviewedAt: new Date().toISOString(),
      reviewedByUserId,
    };
    await manager.save(candidate);

    // Update Upload
    const concertUpload = await this.resolveConcertUploadInTx(manager, job);
    if (concertUpload) {
      concertUpload.reviewStatus = 'approved';
      if (dto.notes?.trim()) {
        concertUpload.reviewNotes = dto.notes.trim();
      }
      concertUpload.reviewedAt = new Date();
      concertUpload.reviewedByUserId = reviewedByUserId;
      if (!concertUpload.concertId) {
        concertUpload.concertId = savedConcert.id; // Link primary poster image without overwriting earlier multi-day concert link
      }
      await manager.save(concertUpload);
    }

    // Update Job
    job.stage = IngestionStage.COMPLETED;
    job.status = IngestionStage.COMPLETED;
    await manager.save(job);

    return { publishedConcertId: savedConcert.id };
  }

  private async lockCandidate(
    manager: EntityManager,
    candidateId: string,
  ): Promise<IngestionCandidate> {
    const candidate = await manager.findOne(IngestionCandidate, {
      where: { id: candidateId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!candidate) {
      throw new NotFoundException(`Candidate ${candidateId} not found`);
    }
    return candidate;
  }

  async handleDuplicateDecision(
    candidateId: string,
    dto: DuplicateDecisionDto,
    reviewedByUserId: number,
  ): Promise<{ publishedConcertId?: string; status: string }> {
    return this.dataSource.transaction(async (manager) => {
      const candidate = await this.lockCandidate(manager, candidateId);

      if (candidate.status !== 'pending') {
        throw new ConflictException(
          `Candidate ${candidateId} cannot be modified, status is ${candidate.status}`,
        );
      }

      const job = await manager.findOne(IngestionJob, {
        where: { id: candidate.ingestionJobId },
        relations: { concertUpload: true },
      });
      if (!job) {
        throw new NotFoundException(
          `Job for candidate ${candidateId} not found`,
        );
      }

      if (dto.decision === 'reject') {
        candidate.status = 'rejected';
        if (!candidate.provenance) candidate.provenance = {};
        candidate.provenance.reviewAudit = {
          reviewDurationMs: dto.reviewDurationMs,
          decision: 'reject',
          rejectReason: dto.rejectReason,
          reviewedAt: new Date().toISOString(),
          reviewedByUserId,
        };
        await manager.save(candidate);

        const candidateRepo = manager.getRepository(IngestionCandidate);
        const siblingCandidates =
          typeof candidateRepo.find === 'function'
            ? await candidateRepo.find({
                where: { ingestionJobId: candidate.ingestionJobId },
              })
            : [];
        const hasPublishedSibling = siblingCandidates.some(
          (c) => c.id !== candidate.id && c.status === 'published',
        );
        const hasPendingSibling = siblingCandidates.some(
          (c) => c.id !== candidate.id && c.status === 'pending',
        );

        const concertUpload = await this.resolveConcertUploadInTx(manager, job);
        if (concertUpload && !hasPublishedSibling && !hasPendingSibling) {
          concertUpload.reviewStatus = 'rejected';
          if (dto.rejectReason?.trim()) {
            concertUpload.reviewNotes = dto.rejectReason.trim();
          }
          concertUpload.reviewedAt = new Date();
          concertUpload.reviewedByUserId = reviewedByUserId;
          await manager.save(concertUpload);
        }

        if (!hasPendingSibling) {
          job.stage = IngestionStage.COMPLETED;
          job.status = IngestionStage.COMPLETED;
          await manager.save(job);
        }

        return { status: 'rejected' };
      }

      if (dto.decision === 'link' || dto.decision === 'merge') {
        if (!dto.targetConcertId) {
          throw new BadRequestException(
            'targetConcertId is required for link or merge',
          );
        }

        const concert = await manager.findOne(Concert, {
          where: { id: dto.targetConcertId },
          relations: { lineup: { band: true } },
        });
        if (!concert) {
          throw new NotFoundException(
            `Target concert ${dto.targetConcertId} not found`,
          );
        }

        if (dto.decision === 'link') {
          concert.isAdminApproved = true;
          concert.adminApprovedAt = concert.adminApprovedAt || new Date();
          concert.adminApprovedByUserId =
            concert.adminApprovedByUserId || reviewedByUserId;
          await manager.save(concert);
        }

        if (dto.decision === 'merge' && dto.publishData) {
          let startsAt: Date | null = null;
          if (dto.publishData.date?.trim() && dto.publishData.time?.trim()) {
            startsAt = this.buildStartsAt(
              dto.publishData.date,
              dto.publishData.time,
            );
          }
          const resolvedVenueId = await this.resolveVenueIdInTx(
            manager,
            dto.publishData,
            candidate,
            job.concertUpload,
          );
          const hasExplicitLineupInput =
            (Array.isArray(dto.publishData.bandNames) &&
              dto.publishData.bandNames.some((name) =>
                Boolean(name?.trim()),
              )) ||
            (Array.isArray(dto.publishData.bandIds) &&
              dto.publishData.bandIds.some(Boolean));
          const resolvedBandIds = hasExplicitLineupInput
            ? await this.resolveBandIdsInTx(manager, dto.publishData, candidate)
            : [];

          concert.title = dto.publishData.title || concert.title;
          concert.startsAt = startsAt || concert.startsAt;
          if (dto.publishData.genre?.trim()) {
            concert.genre = dto.publishData.genre.trim();
          } else if (dto.publishData.genreIds?.[0]?.trim()) {
            concert.genre = dto.publishData.genreIds[0].trim();
          } else if (!concert.genre?.trim()) {
            const fallbackGenre =
              candidate.provenance?.primaryGenre?.rawValue?.trim() ||
              candidate.provenance?.genres?.rawValue?.trim() ||
              job.concertUpload?.genre?.trim();
            if (fallbackGenre) {
              concert.genre = fallbackGenre;
            } else {
              throw new BadRequestException(
                'Genre is required. Please select or verify a genre.',
              );
            }
          }
          if (resolvedVenueId) {
            concert.venueId = resolvedVenueId;
            concert.venue = { id: resolvedVenueId } as any;
          }
          const existingTicketUrl = concert.ticketUrl?.trim() || null;
          if (dto.publishData.ticketUrl === null) {
            if (
              existingTicketUrl &&
              !dto.publishData.confirmTicketUrlOverwrite
            ) {
              throw new BadRequestException(
                'Explicit confirmation is required to remove an existing concert ticket URL during merge.',
              );
            }
            concert.ticketUrl = null;
          } else if (
            dto.publishData.ticketUrl !== undefined &&
            dto.publishData.ticketUrl.trim() !== ''
          ) {
            const trimmed = dto.publishData.ticketUrl.trim();
            if (!isValidTicketUrl(trimmed)) {
              throw new BadRequestException(
                'ticketUrl must be a valid HTTP or HTTPS URL',
              );
            }
            if (
              existingTicketUrl &&
              trimmed !== existingTicketUrl &&
              !dto.publishData.confirmTicketUrlOverwrite
            ) {
              throw new BadRequestException(
                'Explicit confirmation is required to replace an existing concert ticket URL during merge.',
              );
            }
            concert.ticketUrl = trimmed;
          } else if (!existingTicketUrl) {
            concert.ticketUrl = resolveValidatedFallbackTicketUrl(
              job.concertUpload?.ticketUrl,
            );
          }
          if (dto.publishData.description !== undefined) {
            concert.description = dto.publishData.description?.trim() || null;
          }
          concert.isAdminApproved = true;
          concert.adminApprovedAt = new Date();
          concert.adminApprovedByUserId = reviewedByUserId;
          concert.editorialLockedAt = new Date();
          await manager.save(concert);

          // Update lineup only when explicitly provided and changed from existing curated lineup
          if (resolvedBandIds.length > 0) {
            const existingOrderedBandIds = Array.isArray(concert.lineup)
              ? [...concert.lineup]
                  .sort(
                    (a, b) =>
                      (a.performanceOrder ?? 0) - (b.performanceOrder ?? 0),
                  )
                  .map((entry) => entry.bandId || entry.band?.id)
                  .filter((id): id is string => Boolean(id))
              : [];
            const lineupUnchanged =
              existingOrderedBandIds.length > 0 &&
              existingOrderedBandIds.length === resolvedBandIds.length &&
              existingOrderedBandIds.every(
                (id, idx) => id === resolvedBandIds[idx],
              );

            if (!lineupUnchanged) {
              const lineupRepo = manager.getRepository(ConcertBandLineup);
              if (typeof lineupRepo.delete === 'function') {
                await lineupRepo.delete({ concertId: concert.id });
              }
              const lineups = resolvedBandIds.map((bandId, index) => {
                return lineupRepo.create({
                  concertId: concert.id,
                  bandId: bandId,
                  performanceOrder: index,
                  performanceRole:
                    index === 0
                      ? PerformanceRole.HEADLINER
                      : PerformanceRole.SUPPORT,
                });
              });
              await lineupRepo.save(lineups);
            }
          }
        }

        candidate.status = 'published';
        candidate.publishedConcertId = concert.id;
        if (!candidate.provenance) candidate.provenance = {};
        candidate.provenance.reviewAudit = {
          reviewDurationMs: dto.reviewDurationMs,
          decision: dto.decision,
          reviewNotes: dto.publishData?.notes?.trim() || undefined,
          reviewedAt: new Date().toISOString(),
          reviewedByUserId,
        };
        await manager.save(candidate);

        const concertUpload = await this.resolveConcertUploadInTx(manager, job);
        if (concertUpload) {
          concertUpload.reviewStatus = 'approved';
          if (dto.publishData?.notes?.trim()) {
            concertUpload.reviewNotes = dto.publishData.notes.trim();
          }
          concertUpload.reviewedAt = new Date();
          concertUpload.reviewedByUserId = reviewedByUserId;
          if (!concertUpload.concertId) {
            concertUpload.concertId = concert.id;
          }
          await manager.save(concertUpload);
        }

        job.stage = IngestionStage.COMPLETED;
        job.status = IngestionStage.COMPLETED;
        await manager.save(job);

        return { publishedConcertId: concert.id, status: 'published' };
      }

      if (dto.decision === 'publish_separately') {
        if (!dto.publishData) {
          throw new BadRequestException(
            'publishData is required for publish_separately',
          );
        }
        const { publishedConcertId } = await this.publishLockedCandidateInTx(
          manager,
          candidate,
          dto.publishData,
          reviewedByUserId,
          'publish_separately',
          job,
        );
        return { publishedConcertId, status: 'published' };
      }

      throw new BadRequestException(`Invalid decision ${dto.decision}`);
    });
  }

  async rejectCandidate(
    candidateId: string,
    reason: string,
    reviewedByUserId: number,
  ): Promise<{ status: string }> {
    return this.handleDuplicateDecision(
      candidateId,
      { decision: 'reject', rejectReason: reason, reviewDurationMs: 0 },
      reviewedByUserId,
    );
  }

  async listCandidates(options: {
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: any[]; total: number }> {
    const candidateRepo = this.dataSource.getRepository(IngestionCandidate);
    const query = candidateRepo
      .createQueryBuilder('candidate')
      .leftJoinAndSelect('candidate.ingestionJob', 'job')
      .leftJoinAndSelect('job.concertUpload', 'upload')
      .leftJoinAndSelect('upload.uploadedByUser', 'uploader')
      .leftJoinAndSelect('uploader.claimedVenue', 'uploaderClaimedVenue')
      .orderBy('candidate.createdAt', 'DESC')
      .take(options.limit ?? 50)
      .skip(options.offset ?? 0);

    if (options.status && options.status !== 'all') {
      query.andWhere('candidate.status = :status', { status: options.status });
    }

    const [items, total] = await query.getManyAndCount();
    return {
      total,
      items: items.map((c) => ({
        id: c.id,
        status: c.status,
        candidateIndex: c.candidateIndex,
        ingestionJobId: c.ingestionJobId,
        publishedConcertId: c.publishedConcertId,
        provenance: c.provenance,
        suggestedVenueId: c.suggestedVenueId,
        suggestedBandIds: c.suggestedBandIds,
        suggestedGenreIds: c.suggestedGenreIds,
        createdAt: c.createdAt,
        upload: this.mapCandidateUpload(c.ingestionJob?.concertUpload),
      })),
    };
  }

  async getCandidate(candidateId: string): Promise<any> {
    const candidateRepo = this.dataSource.getRepository(IngestionCandidate);
    const candidate = await candidateRepo.findOne({
      where: { id: candidateId },
      relations: {
        ingestionJob: {
          concertUpload: {
            uploadedByUser: {
              claimedVenue: true,
            },
          },
        },
      },
    });

    if (!candidate) {
      throw new NotFoundException(`Candidate ${candidateId} not found`);
    }

    // Load linked canonical published concert (preserving immutable raw OCR provenance)
    const concertRepo = this.dataSource.getRepository(Concert);
    let publishedConcert: {
      id: string;
      slug: string | null;
      title: string;
      genre: string | null;
      startsAt: string | null;
      venueId: string | null;
      venueName: string | null;
      ticketUrl: string | null;
      description: string | null;
      lineupNames: string[];
      lineup: Array<{
        bandId: string;
        bandName: string;
        performanceOrder: number;
        performanceRole: string;
      }>;
      isAdminApproved: boolean;
    } | null = null;

    if (candidate.publishedConcertId) {
      const linkedConcert = await concertRepo.findOne({
        where: { id: candidate.publishedConcertId },
        relations: {
          venue: true,
          lineup: {
            band: true,
          },
        },
      });
      if (linkedConcert) {
        const sortedLineup = Array.isArray(linkedConcert.lineup)
          ? [...linkedConcert.lineup].sort(
              (a, b) => (a.performanceOrder ?? 0) - (b.performanceOrder ?? 0),
            )
          : [];
        const mappedLineup = sortedLineup
          .filter((entry) => Boolean(entry.band?.name?.trim()))
          .map((entry) => ({
            bandId: entry.bandId || entry.band?.id || '',
            bandName: entry.band.name.trim(),
            performanceOrder: entry.performanceOrder ?? 0,
            performanceRole: entry.performanceRole ?? PerformanceRole.SUPPORT,
          }));
        publishedConcert = {
          id: linkedConcert.id,
          slug: linkedConcert.slug ?? null,
          title: linkedConcert.title,
          genre: linkedConcert.genre ?? null,
          startsAt: linkedConcert.startsAt
            ? new Date(linkedConcert.startsAt).toISOString()
            : null,
          venueId: linkedConcert.venueId ?? linkedConcert.venue?.id ?? null,
          venueName: linkedConcert.venue?.name ?? null,
          ticketUrl: linkedConcert.ticketUrl ?? null,
          description: linkedConcert.description ?? null,
          lineupNames: mappedLineup.map((entry) => entry.bandName),
          lineup: mappedLineup,
          isAdminApproved: Boolean(linkedConcert.isAdminApproved),
        };
      }
    }

    // Search for probable duplicates in Concert catalog (skip for already-published candidates)
    let probableDuplicates: Concert[] = [];

    const extractedDate = candidate.provenance?.date?.rawValue?.trim();
    if (
      candidate.status !== 'published' &&
      extractedDate &&
      /^\d{4}-\d{2}-\d{2}$/.test(extractedDate)
    ) {
      const startDay = parseEasternDateTime(`${extractedDate}T00:00:00`);
      const endDay = parseEasternDateTime(`${extractedDate}T23:59:59`);
      if (startDay && endDay) {
        endDay.setUTCMilliseconds(999);

        const dupQuery = concertRepo
          .createQueryBuilder('concert')
          .leftJoinAndSelect('concert.venue', 'venue')
          .leftJoinAndSelect('concert.lineup', 'lineup')
          .leftJoinAndSelect('lineup.band', 'band');

        const extractedVenueName =
          candidate.provenance?.venue?.rawValue?.trim() ||
          candidate.provenance?.venueExtracted?.rawValue?.trim();
        const extractedTitle = candidate.provenance?.title?.rawValue?.trim();

        if (candidate.suggestedVenueId) {
          dupQuery.where(
            'concert.venueId = :venueId AND concert.startsAt BETWEEN :rangeStart AND :rangeEnd',
            {
              venueId: candidate.suggestedVenueId,
              rangeStart: new Date(startDay.getTime() - 24 * 60 * 60 * 1000),
              rangeEnd: new Date(endDay.getTime() + 24 * 60 * 60 * 1000),
            },
          );
          if (extractedTitle) {
            dupQuery.orWhere(
              'concert.startsAt BETWEEN :startDay AND :endDay AND LOWER(concert.title) = LOWER(:title)',
              { startDay, endDay, title: extractedTitle },
            );
          }
        } else if (extractedVenueName) {
          dupQuery.where(
            'concert.startsAt BETWEEN :startDay AND :endDay AND LOWER(venue.name) = LOWER(:venueName)',
            { startDay, endDay, venueName: extractedVenueName },
          );
          if (extractedTitle) {
            dupQuery.orWhere(
              'concert.startsAt BETWEEN :startDay AND :endDay AND LOWER(concert.title) = LOWER(:title)',
              { startDay, endDay, title: extractedTitle },
            );
          }
        } else {
          dupQuery.where('concert.startsAt BETWEEN :startDay AND :endDay', {
            startDay,
            endDay,
          });
        }

        if (candidate.publishedConcertId) {
          dupQuery.andWhere('concert.id != :publishedConcertId', {
            publishedConcertId: candidate.publishedConcertId,
          });
        }

        const matchedDuplicates = await dupQuery.take(5).getMany();
        probableDuplicates = candidate.publishedConcertId
          ? matchedDuplicates.filter(
              (dup) => dup.id !== candidate.publishedConcertId,
            )
          : matchedDuplicates;
      }
    }

    return {
      candidate,
      probableDuplicates,
      publishedConcert,
      upload: this.mapCandidateUpload(candidate.ingestionJob?.concertUpload),
    };
  }

  private mapCandidateUpload(upload?: ConcertUpload | null) {
    if (!upload) {
      return null;
    }

    return {
      id: upload.id,
      originalFilename: upload.originalFilename,
      city: upload.city,
      state: upload.state,
      genre: upload.genre,
      ticketUrl: upload.ticketUrl ?? null,
      concertDate: upload.concertDate?.toISOString?.() ?? upload.concertDate,
      uploadedByUid: upload.uploadedByUid,
      uploadedByUserEmail: upload.uploadedByUser?.email,
      uploaderClaimedVenueId: upload.uploadedByUser?.claimedVenueId ?? null,
      uploaderClaimedVenueName:
        upload.uploadedByUser?.claimedVenue?.name ?? null,
      uploaderVenueClaimStatus: upload.uploadedByUser?.venueClaimStatus ?? null,
      createdAt: upload.createdAt,
      reviewStatus: upload.reviewStatus,
      concertId: upload.concertId ?? null,
      posterUrl: `/ingestion/uploads/${upload.id}/image`,
    };
  }
}
