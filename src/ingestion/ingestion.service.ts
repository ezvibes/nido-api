import { IngestionTasksDispatcherService } from './services/ingestion-tasks-dispatcher.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Storage } from '@google-cloud/storage';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { extname } from 'path';
import { DataSource, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Response } from 'express';
import { CreateIngestionUploadDto } from './dto/create-ingestion-upload.dto';
import { ReviewConcertUploadDto } from './dto/review-concert-upload.dto';
import { IngestionJob } from './entities/ingestion-job.entity';
import { ConcertUpload } from './entities/concert-upload.entity';
import { IngestionOutbox } from './entities/ingestion-outbox.entity';
import { IngestionStage } from './interfaces/ingestion-enums';
import { IngestionJobResponse } from './interfaces/ingestion-job-response.interface';
import { IngestionUploadResult } from './interfaces/ingestion-upload-result.interface';
import { generateUniqueConcertSlug } from '../apis/concerts/concert-slug.util';
import type {
  AdminConcertUploadListItem,
  AdminConcertUploadListResponse,
} from './interfaces/admin-concert-upload.interface';
import { UploadableFile } from './interfaces/uploadable-file.interface';
import {
  Concert,
  ConcertCatalogStatus,
} from '../apis/concerts/entities/concert.entity';
import { VenueService } from '../apis/venues/venue.service';
import { BandService } from '../apis/bands/band.service';
import { IngestionStateMachineService } from './services/ingestion-state-machine.service';
import { GeminiExtractionAdapter } from './services/extraction/gemini-extraction.adapter';
import { ExtractionHints } from './services/extraction/iextraction.adapter';
import { IngestionCandidate } from './entities/ingestion-candidate.entity';
import {
  ConcertBandLineup,
  PerformanceRole,
} from '../apis/concerts/entities/concert-band-lineup.entity';
import { isValidTicketUrl } from './services/ingestion-publication.service';
import { parseEasternDateTime } from '../common/concert-time';

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);
  private readonly defaultOcrProvider = 'google_vision';
  private readonly parserVersion = 'phase1-skeleton';
  private readonly bucketName?: string;
  private readonly storage: Storage;

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(ConcertUpload)
    private readonly concertUploadRepository: Repository<ConcertUpload>,
    @InjectRepository(IngestionJob)
    private readonly ingestionJobRepository: Repository<IngestionJob>,
    @InjectRepository(Concert)
    private readonly concertRepository: Repository<Concert>,
    private readonly venueService: VenueService,
    private readonly bandService: BandService,
    private readonly stateMachine: IngestionStateMachineService,
    private readonly tasksDispatcher: IngestionTasksDispatcherService,
    private readonly extractor: GeminiExtractionAdapter,
    private readonly dataSource: DataSource,
  ) {
    this.bucketName =
      this.configService.get<string>('GCS_INGESTION_BUCKET')?.trim() ||
      undefined;

    const serviceAccountFromEnv = this.resolveServiceAccountFromEnv();
    const serviceAccountFromPath = this.resolveServiceAccountFromPath();

    const serviceAccount = serviceAccountFromEnv ?? serviceAccountFromPath;

    const projectId =
      serviceAccount?.project_id ??
      this.configService.get<string>('GCP_PROJECT_ID') ??
      this.configService.get<string>('FIREBASE_PROJECT_ID');
    const clientEmail =
      serviceAccount?.client_email ??
      this.configService.get<string>('GCP_CLIENT_EMAIL') ??
      this.configService.get<string>('FIREBASE_CLIENT_EMAIL');
    const privateKey = serviceAccount?.private_key ?? this.resolvePrivateKey();

    this.storage =
      projectId && clientEmail && privateKey
        ? new Storage({
            projectId,
            credentials: {
              client_email: clientEmail,
              private_key: privateKey.replace(/\\n/g, '\n'),
            },
          })
        : new Storage();
  }

  private resolveServiceAccountFromEnv():
    | { project_id?: string; client_email?: string; private_key?: string }
    | undefined {
    const raw = this.configService.get<string>('GCP_SERVICE_ACCOUNT_JSON');
    if (!raw?.trim()) return undefined;

    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        project_id:
          typeof parsed.project_id === 'string' ? parsed.project_id : undefined,
        client_email:
          typeof parsed.client_email === 'string'
            ? parsed.client_email
            : undefined,
        private_key:
          typeof parsed.private_key === 'string'
            ? parsed.private_key
            : undefined,
      };
    } catch {
      throw new InternalServerErrorException(
        'GCP_SERVICE_ACCOUNT_JSON is set but is not valid JSON.',
      );
    }
  }

  private resolveServiceAccountFromPath():
    | { project_id?: string; client_email?: string; private_key?: string }
    | undefined {
    const path = this.configService.get<string>('GCP_SERVICE_ACCOUNT_PATH');
    if (!path?.trim()) return undefined;

    try {
      const raw = readFileSync(path, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        project_id:
          typeof parsed.project_id === 'string' ? parsed.project_id : undefined,
        client_email:
          typeof parsed.client_email === 'string'
            ? parsed.client_email
            : undefined,
        private_key:
          typeof parsed.private_key === 'string'
            ? parsed.private_key
            : undefined,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      throw new InternalServerErrorException(
        `Failed to load GCP service account from GCP_SERVICE_ACCOUNT_PATH (${path}): ${errorMessage}`,
      );
    }
  }

  private resolvePrivateKey() {
    const directPrivateKey =
      this.configService.get<string>('GCP_PRIVATE_KEY') ??
      this.configService.get<string>('FIREBASE_PRIVATE_KEY');
    if (directPrivateKey) {
      return directPrivateKey.replace(/\\n/g, '\n');
    }

    const legacyFirebasePrivateKey = this.configService.get<string>(
      'FIREBASE_PRIVATE_KEY_ID',
    );
    if (legacyFirebasePrivateKey?.includes('BEGIN PRIVATE KEY')) {
      return legacyFirebasePrivateKey.replace(/\\n/g, '\n');
    }

    return undefined;
  }

  private getTerminalReviewStage(
    status: ReviewConcertUploadDto['status'],
  ): string | undefined {
    switch (status) {
      case 'approved':
        return 'admin_approved';
      case 'rejected':
        return 'admin_rejected';
      case 'past':
        return 'admin_marked_past';
      case 'submitted':
      default:
        return undefined;
    }
  }

  private normalizeReviewStatus(
    status: string | undefined | null,
  ): 'submitted' | 'approved' | 'rejected' | 'past' {
    switch (status) {
      case 'approved':
      case 'rejected':
      case 'past':
      case 'submitted':
        return status;
      case 'pending':
      case 'needs_review':
      default:
        return 'submitted';
    }
  }

  async uploadImage(
    file: UploadableFile | undefined,
    dto: CreateIngestionUploadDto,
    uid: string,
    uploadedByUserId?: number,
  ): Promise<IngestionUploadResult> {
    if (!this.bucketName) {
      throw new InternalServerErrorException(
        'GCS_INGESTION_BUCKET is not configured.',
      );
    }

    if (!file) {
      throw new BadRequestException('An image file is required.');
    }

    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException('Only image uploads are supported.');
    }

    if (!file.buffer?.length) {
      throw new BadRequestException('Uploaded image payload is empty.');
    }

    const uploadedAt = new Date().toISOString();
    const normalizedSource = dto.source ?? 'flyer_upload';
    const normalizedGenre = dto.genre?.trim() || undefined;
    const objectName = this.buildObjectName(file.originalname, uid, uploadedAt);
    const bucket = this.storage.bucket(this.bucketName);
    const object = bucket.file(objectName);

    this.logger.debug(`Attempting to upload to bucket: "${this.bucketName}"`);

    const parsedConcertDate = dto.concertDate
      ? new Date(dto.concertDate)
      : undefined;
    const validConcertDate =
      parsedConcertDate && !Number.isNaN(parsedConcertDate.getTime())
        ? parsedConcertDate
        : undefined;
    const venueId = dto.venueId?.trim() || undefined;
    const bandId = dto.bandId?.trim() || undefined;

    try {
      await object.save(file.buffer, {
        resumable: false,
        contentType: file.mimetype,
        metadata: {
          metadata: {
            uploadedByUid: uid,
            city: dto.city ?? '',
            state: dto.state ?? '',
            ...(normalizedGenre ? { genre: normalizedGenre } : {}),
            ...(validConcertDate
              ? { concertDate: validConcertDate.toISOString() }
              : {}),
            ...(venueId ? { venueId } : {}),
            ...(bandId ? { bandId } : {}),
            source: normalizedSource,
            uploadedByUserId: uploadedByUserId?.toString() ?? '',
            originalFilename: file.originalname,
          },
        },
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown GCS upload error';
      throw new InternalServerErrorException(
        `Failed to upload image to GCS. Verify GCS_INGESTION_BUCKET exists and the configured credentials have storage.objects.create permission. ${errorMessage}`,
      );
    }

    const concertUpload = await this.concertUploadRepository.save(
      this.concertUploadRepository.create({
        storageUri: `gs://${this.bucketName}/${objectName}`,
        objectName,
        bucket: this.bucketName,
        mimeType: file.mimetype,
        originalFilename: file.originalname,
        city: dto.city,
        state: dto.state,
        genre: normalizedGenre,
        concertDate: validConcertDate,
        venueId,
        bandId,
        ticketUrl: dto.ticketUrl ?? null,
        source: normalizedSource,
        reviewStatus: 'submitted',
        uploadedByUid: uid,
        uploadedByUserId,
        size: file.size,
      }),
    );

    return {
      concertUploadId: concertUpload.id,
      bucket: this.bucketName,
      objectName,
      storageUri: `gs://${this.bucketName}/${objectName}`,
      contentType: file.mimetype,
      size: file.size,
      originalFilename: file.originalname,
      city: dto.city,
      state: dto.state,
      genre: normalizedGenre,
      concertDate: validConcertDate?.toISOString(),
      venueId,
      bandId,
      ticketUrl: concertUpload.ticketUrl ?? null,
      source: normalizedSource,
      uploadedByUserId,
      uploadedAt,
    };
  }

  async createJob(
    concertUploadId: string | undefined,
    uid: string,
  ): Promise<IngestionJobResponse> {
    if (!concertUploadId) {
      throw new BadRequestException('concertUploadId is required.');
    }

    const concertUpload = await this.concertUploadRepository.findOne({
      where: { id: concertUploadId, uploadedByUid: uid },
    });

    if (!concertUpload) {
      throw new NotFoundException(
        `Concert upload ${concertUploadId} not found`,
      );
    }

    const existingJob = await this.ingestionJobRepository.findOne({
      where: { concertUploadId: concertUpload.id },
      order: { createdAt: 'DESC' },
    });
    if (
      existingJob &&
      existingJob.status !== 'failed' &&
      existingJob.status !== 'retryable_failure' &&
      existingJob.status !== 'terminal_failure'
    ) {
      return this.getJob(existingJob.id, uid);
    }

    // Atomically persist both IngestionJob and IngestionOutbox in a single transaction
    const ingestionJob = await this.dataSource.transaction(async (manager) => {
      if (existingJob) {
        existingJob.status = 'queued';
        existingJob.stage = IngestionStage.QUEUED;
        existingJob.attemptCount = (existingJob.attemptCount || 0) + 1;
        existingJob.errorMessage = null as any;
        existingJob.leaseOwner = null;
        existingJob.leaseExpiresAt = null;
        await manager.save(existingJob);

        const retryOutbox = manager.create(IngestionOutbox, {
          jobId: existingJob.id,
          destination: 'ingestion_worker',
          payload: { jobId: existingJob.id },
          status: 'pending',
        });
        await manager.save(retryOutbox);
        return existingJob;
      }

      const job = await manager.save(
        manager.create(IngestionJob, {
          concertUploadId: concertUpload.id,
          status: 'queued',
          stage: IngestionStage.QUEUED,
          idempotencyKey: concertUpload.id,
          ocrProvider: this.defaultOcrProvider,
          parserVersion: this.parserVersion,
        }),
      );

      const outbox = manager.create(IngestionOutbox, {
        jobId: job.id,
        destination: 'ingestion_worker',
        payload: { jobId: job.id },
        status: 'pending',
      });
      await manager.save(outbox);

      return job;
    });

    // Dispatch job to Cloud Tasks queue outside DB transaction.
    // If async dispatch is disabled or encounters a transient failure,
    // the committed outbox record remains pending for asynchronous redrive.
    // No post-response void processing remains in the API path.
    await this.tasksDispatcher.dispatchJob(ingestionJob.id);

    return this.mapJobResponse(
      Object.assign(new IngestionJob(), {
        ...ingestionJob,
        concertUpload,
      }),
    );
  }

  async getConcertUpload(
    id: string,
    uid: string,
  ): Promise<IngestionUploadResult> {
    const concertUpload = await this.concertUploadRepository.findOne({
      where: { id, uploadedByUid: uid },
    });

    if (!concertUpload) {
      throw new NotFoundException(`Concert upload ${id} not found`);
    }

    return this.mapConcertUploadResponse(concertUpload);
  }

  async adminListConcertUploads(options?: {
    limit?: number;
    offset?: number;
    reviewStatus?: string;
  }): Promise<AdminConcertUploadListResponse> {
    const requestedLimit = Number.isFinite(options?.limit)
      ? options?.limit
      : undefined;
    const requestedOffset = Number.isFinite(options?.offset)
      ? options?.offset
      : undefined;

    const limit = Math.min(Math.max(requestedLimit ?? 25, 1), 100);
    const offset = Math.max(requestedOffset ?? 0, 0);
    const reviewStatus = options?.reviewStatus?.trim() || undefined;

    const qb = this.concertUploadRepository
      .createQueryBuilder('upload')
      .leftJoinAndSelect('upload.uploadedByUser', 'uploadedByUser')
      .leftJoinAndSelect('uploadedByUser.claimedVenue', 'uploaderClaimedVenue')
      .leftJoinAndSelect('upload.reviewedByUser', 'reviewedByUser')
      .leftJoinAndSelect('upload.venue', 'venue')
      .leftJoinAndSelect('upload.band', 'band')
      .leftJoinAndSelect('upload.concert', 'concert')
      .leftJoinAndSelect('concert.venue', 'concertVenue')
      .leftJoinAndSelect('concert.lineup', 'concertLineup')
      .leftJoinAndSelect('concertLineup.band', 'concertLineupBand')
      .orderBy('upload.createdAt', 'DESC')
      .take(limit)
      .skip(offset);

    if (reviewStatus) {
      if (reviewStatus === 'submitted') {
        qb.andWhere('upload.reviewStatus IN (:...reviewStatuses)', {
          reviewStatuses: ['submitted', 'pending', 'needs_review'],
        });
      } else {
        qb.andWhere('upload.reviewStatus = :reviewStatus', { reviewStatus });
      }
    }

    const [uploads, total] = await qb.getManyAndCount();

    const items = uploads.map((upload) => this.mapAdminConcertUpload(upload));

    return { total, items };
  }

  async adminReviewConcertUpload(
    uploadId: string,
    dto: ReviewConcertUploadDto,
    reviewedByUserId: number,
  ): Promise<AdminConcertUploadListItem> {
    const upload = await this.concertUploadRepository.findOne({
      where: { id: uploadId },
      relations: {
        uploadedByUser: {
          claimedVenue: true,
        },
        reviewedByUser: true,
        venue: true,
        band: true,
      },
    });

    if (!upload) {
      throw new NotFoundException(`Concert upload ${uploadId} not found`);
    }

    const hydrated = await this.concertUploadRepository.manager.transaction(
      async (manager) => {
        const uploadRepository = manager.getRepository(ConcertUpload);
        const ingestionJobRepository = manager.getRepository(IngestionJob);
        const concertRepository = manager.getRepository(Concert);

        upload.reviewStatus = dto.status;
        upload.reviewNotes = dto.notes?.trim() || undefined;
        upload.reviewedAt = new Date();
        upload.reviewedByUserId = reviewedByUserId;

        if (dto.status === 'approved') {
          const concert = await this.publishApprovedUploadAsConcert(
            upload,
            dto,
            reviewedByUserId,
            concertRepository,
          );
          upload.concertId = concert.id;
        }

        const saved = await uploadRepository.save(upload);
        const terminalReviewStage = this.getTerminalReviewStage(dto.status);
        if (terminalReviewStage) {
          await ingestionJobRepository.update(
            { concertUploadId: saved.id, status: 'needs_review' },
            {
              status: 'completed',
              stage: IngestionStage.COMPLETED, // placeholder mapping
            },
          );
        }

        return uploadRepository.findOneOrFail({
          where: { id: saved.id },
          relations: {
            uploadedByUser: {
              claimedVenue: true,
            },
            reviewedByUser: true,
            venue: true,
            band: true,
            concert: {
              venue: true,
              lineup: {
                band: true,
              },
            },
          },
        });
      },
    );

    return this.mapAdminConcertUpload(hydrated);
  }

  private mapAdminConcertUpload(
    upload: ConcertUpload,
  ): AdminConcertUploadListItem {
    const linkedConcert = upload.concert ?? null;
    const orderedLineupNames = Array.isArray(linkedConcert?.lineup)
      ? [...linkedConcert.lineup]
          .sort((a, b) => (a.performanceOrder ?? 0) - (b.performanceOrder ?? 0))
          .map((entry) => entry.band?.name?.trim())
          .filter((name): name is string => Boolean(name))
      : [];

    return {
      id: upload.id,
      storageUri: upload.storageUri,
      bucket: upload.bucket,
      objectName: upload.objectName,
      mimeType: upload.mimeType,
      originalFilename: upload.originalFilename,
      size: Number(upload.size),
      city: upload.city,
      state: upload.state,
      genre: upload.genre ?? undefined,
      concertDate: upload.concertDate
        ? upload.concertDate.toISOString()
        : undefined,
      venueId: upload.venueId ?? undefined,
      venueName: upload.venue?.name ?? undefined,
      bandId: upload.bandId ?? undefined,
      bandName: upload.band?.name ?? undefined,
      ticketUrl: upload.ticketUrl ?? null,
      source: upload.source,
      uploadedByUid: upload.uploadedByUid,
      uploadedByUserId: upload.uploadedByUserId,
      uploadedByUserEmail: upload.uploadedByUser?.email,
      uploaderClaimedVenueId: upload.uploadedByUser?.claimedVenueId ?? null,
      uploaderClaimedVenueName:
        upload.uploadedByUser?.claimedVenue?.name ?? null,
      uploaderVenueClaimStatus: upload.uploadedByUser?.venueClaimStatus ?? null,
      createdAt: upload.createdAt.toISOString(),
      reviewStatus: this.normalizeReviewStatus(upload.reviewStatus),
      reviewNotes: upload.reviewNotes ?? undefined,
      reviewedAt: upload.reviewedAt?.toISOString(),
      reviewedByUserId: upload.reviewedByUserId,
      reviewedByUserEmail: upload.reviewedByUser?.email,
      concertId: upload.concertId ?? undefined,
      concertTitle: linkedConcert?.title ?? undefined,
      concertGenre: linkedConcert?.genre ?? undefined,
      concertStartsAt: linkedConcert?.startsAt
        ? new Date(linkedConcert.startsAt).toISOString()
        : undefined,
      concertVenueName: linkedConcert?.venue?.name ?? undefined,
      concertBandName: orderedLineupNames.length
        ? orderedLineupNames.join(', ')
        : undefined,
      concertDescription: linkedConcert
        ? (linkedConcert.description ?? null)
        : undefined,
      concertTicketUrl: linkedConcert
        ? (linkedConcert.ticketUrl ?? null)
        : undefined,
    };
  }

  private async publishApprovedUploadAsConcert(
    upload: ConcertUpload,
    dto: ReviewConcertUploadDto,
    reviewedByUserId: number,
    concertRepository = this.concertRepository,
  ) {
    const title = dto.concertTitle?.trim();
    const startsAt = dto.concertStartsAt?.trim();

    if (!title || !startsAt) {
      throw new BadRequestException(
        'concertTitle and concertStartsAt are required when approving an upload.',
      );
    }

    const parseConcertStartsAt = (rawStartsAt: string): Date => {
      if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(rawStartsAt)) {
        const parsed = new Date(rawStartsAt);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestException(
            'concertStartsAt must be a valid date.',
          );
        }
        const datePrefixMatch = rawStartsAt.match(/^(\d{4})-(\d{2})-(\d{2})T/);
        if (datePrefixMatch && /Z$/i.test(rawStartsAt)) {
          const expectedPrefix = `${datePrefixMatch[1]}-${datePrefixMatch[2]}-${datePrefixMatch[3]}`;
          if (parsed.toISOString().slice(0, 10) !== expectedPrefix) {
            throw new BadRequestException(
              `Invalid calendar date in concertStartsAt: ${rawStartsAt}`,
            );
          }
        }
        return parsed;
      }

      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(rawStartsAt)) {
        const parsedEastern = parseEasternDateTime(rawStartsAt);
        if (!parsedEastern) {
          throw new BadRequestException(
            `Invalid or nonexistent Eastern concert date/time: ${rawStartsAt}`,
          );
        }
        return parsedEastern;
      }

      throw new BadRequestException(
        'concertStartsAt must be a valid ISO-8601 timestamp or Eastern local date/time.',
      );
    };

    const parsedStartsAt = parseConcertStartsAt(startsAt);

    const ownerId = upload.uploadedByUserId ?? reviewedByUserId;
    const existingConcert = upload.concertId
      ? await concertRepository.findOne({
          where: { id: upload.concertId },
          relations: ['venue', 'lineup', 'lineup.band'],
        })
      : null;
    const genre =
      dto.concertGenre?.trim() ||
      existingConcert?.genre?.trim() ||
      upload.genre?.trim();
    if (!genre) {
      throw new BadRequestException(
        'concertGenre is required when approving an upload.',
      );
    }

    const requestedVenueName = dto.concertVenueName?.trim();
    const resolvedVenue =
      !requestedVenueName && existingConcert?.venue
        ? existingConcert.venue
        : requestedVenueName &&
            existingConcert?.venue &&
            requestedVenueName === existingConcert.venue.name?.trim()
          ? existingConcert.venue
          : upload.venue &&
              upload.venueId &&
              requestedVenueName === upload.venue.name?.trim()
            ? upload.venue
            : requestedVenueName || !existingConcert?.venueId
              ? await this.venueService.findOrCreateByName(
                  requestedVenueName || 'Venue TBD',
                  upload.city || undefined,
                  upload.state || undefined,
                )
              : null;

    const existingLineupNames = Array.isArray(existingConcert?.lineup)
      ? [...existingConcert.lineup]
          .sort((a, b) => (a.performanceOrder ?? 0) - (b.performanceOrder ?? 0))
          .map((entry) => entry.band?.name?.trim())
          .filter((name): name is string => Boolean(name))
      : [];

    const requestedBandNames = dto.concertBandName?.trim()
      ? dto.concertBandName
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean)
      : [];

    const shouldUpdateLineup =
      !existingConcert ||
      (requestedBandNames.length > 0 &&
        (existingLineupNames.length === 0 ||
          requestedBandNames.join(', ').toLowerCase() !==
            existingLineupNames.join(', ').toLowerCase()));

    let lineup: ConcertBandLineup[] = [];
    if (shouldUpdateLineup) {
      const targetBandNames =
        requestedBandNames.length > 0 ? requestedBandNames : [title];
      const resolvedBands =
        targetBandNames.length === 1 &&
        upload.band &&
        upload.bandId &&
        targetBandNames[0] === upload.band.name?.trim()
          ? [upload.band]
          : await this.bandService.findOrCreateManyByName(targetBandNames);

      lineup = resolvedBands.map((band, index) => {
        const cbl = new ConcertBandLineup();
        if (existingConcert) {
          cbl.concertId = existingConcert.id;
        }
        cbl.bandId = band.id;
        cbl.band = band;
        cbl.performanceRole =
          index === 0 ? PerformanceRole.HEADLINER : PerformanceRole.SUPPORT;
        cbl.performanceOrder = index;
        return cbl;
      });
    }

    const description =
      dto.concertDescription === null
        ? null
        : dto.concertDescription !== undefined &&
            dto.concertDescription.trim() !== ''
          ? dto.concertDescription.trim()
          : existingConcert
            ? (existingConcert.description ?? null)
            : null;
    let ticketUrl: string | null;
    if (dto.concertTicketUrl === null) {
      ticketUrl = null;
    } else if (
      dto.concertTicketUrl !== undefined &&
      dto.concertTicketUrl.trim() !== ''
    ) {
      const trimmed = dto.concertTicketUrl.trim();
      if (!isValidTicketUrl(trimmed)) {
        throw new BadRequestException(
          'concertTicketUrl must be a valid HTTP or HTTPS URL',
        );
      }
      ticketUrl = trimmed;
    } else if (existingConcert) {
      ticketUrl = existingConcert.ticketUrl ?? null;
    } else {
      const fallbackUploadUrl = upload.ticketUrl?.trim();
      ticketUrl =
        fallbackUploadUrl && isValidTicketUrl(fallbackUploadUrl)
          ? fallbackUploadUrl
          : null;
    }

    if (existingConcert) {
      const updateResult = await concertRepository
        .createQueryBuilder()
        .update(Concert)
        .set({
          owner: { id: ownerId } as Concert['owner'],
          title,
          genre,
          startsAt: parsedStartsAt,
          endsAt: existingConcert.endsAt ?? null,
          venueId: resolvedVenue?.id ?? existingConcert.venueId ?? null,
          description,
          ticketUrl,
          isAdminApproved: true,
          adminApprovedAt: new Date(),
          adminApprovedByUserId: reviewedByUserId,
        })
        .where('id = :concertId', { concertId: existingConcert.id })
        .andWhere('version = :observedVersion', {
          observedVersion: existingConcert.version,
        })
        .execute();

      if (updateResult.affected !== 1) {
        throw new ConflictException(
          'The linked concert changed during review. Reload the upload before approving it again.',
        );
      }

      if (shouldUpdateLineup) {
        await concertRepository.manager.delete(ConcertBandLineup, {
          concertId: existingConcert.id,
        });
        if (lineup.length) {
          await concertRepository.manager.save(ConcertBandLineup, lineup);
        }
      }

      return concertRepository.findOneOrFail({
        where: { id: existingConcert.id },
        relations: ['venue', 'lineup', 'sets'],
      });
    }

    const slug = await generateUniqueConcertSlug(
      concertRepository,
      title,
      parsedStartsAt,
    );

    const concert = concertRepository.create({
      owner: { id: ownerId },
      title,
      slug,
      genre,
      startsAt: parsedStartsAt,
      endsAt: null,
      venue: resolvedVenue,
      lineup,
      description,
      ticketUrl,
      isAdminApproved: true,
      adminApprovedAt: new Date(),
      adminApprovedByUserId: reviewedByUserId,
    });

    return concertRepository.save(concert);
  }

  async adminStreamUploadImage(uploadId: string, res: Response): Promise<void> {
    const upload = await this.concertUploadRepository.findOne({
      where: { id: uploadId },
    });

    if (!upload) {
      throw new NotFoundException(`Concert upload ${uploadId} not found`);
    }

    return this.streamUploadToResponse(upload, res);
  }

  async streamUploadImage(
    uploadId: string,
    res: Response,
    user?: DecodedIdToken,
  ): Promise<void> {
    const upload = await this.concertUploadRepository.findOne({
      where: { id: uploadId },
      relations: { concert: true },
    });

    if (!upload) {
      throw new NotFoundException(`Concert upload ${uploadId} not found`);
    }

    const isPublicApproved =
      Boolean(upload.concert) &&
      upload.concert?.catalogStatus === ConcertCatalogStatus.ACTIVE &&
      upload.concert?.isAdminApproved === true;

    if (!isPublicApproved) {
      if (!user) {
        throw new UnauthorizedException(
          'Authentication required to view this upload.',
        );
      }

      const isOwner = Boolean(user.uid && upload.uploadedByUid === user.uid);
      const isAdmin = this.isAdminUser(user);

      if (!isOwner && !isAdmin) {
        throw new ForbiddenException(
          'You do not have permission to view this upload.',
        );
      }
    }

    return this.streamUploadToResponse(upload, res);
  }

  private isAdminUser(user?: DecodedIdToken): boolean {
    const email = user?.email?.trim().toLowerCase();
    if (!email || user?.email_verified === false) {
      return false;
    }

    const configured = this.configService.get<string>('ADMIN_EMAILS');
    const allowedEmails = new Set(
      (configured?.trim()
        ? configured.split(',').map((value) => value.trim().toLowerCase())
        : ['ezvibesinc@gmail.com']
      ).filter(Boolean),
    );

    return allowedEmails.has(email);
  }

  private async streamUploadToResponse(
    upload: ConcertUpload,
    res: Response,
  ): Promise<void> {
    try {
      res.setHeader('Content-Type', upload.mimeType);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${encodeURIComponent(upload.originalFilename)}"`,
      );
      res.setHeader('Cache-Control', 'private, max-age=60');

      const bucket = this.storage.bucket(upload.bucket);
      const file = bucket.file(upload.objectName);
      await new Promise<void>((resolve, reject) => {
        const stream = file.createReadStream();
        stream.on('error', reject);
        res.on('error', reject);
        res.on('finish', resolve);
        stream.pipe(res);
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown GCS read error';
      throw new InternalServerErrorException(
        `Failed to read image from GCS. ${errorMessage}`,
      );
    }
  }

  async getJob(id: string, uid: string): Promise<IngestionJobResponse> {
    const job = await this.ingestionJobRepository.findOne({
      where: { id, concertUpload: { uploadedByUid: uid } },
      relations: { concertUpload: true },
    });

    if (!job) {
      throw new NotFoundException(`Ingestion job ${id} not found`);
    }

    let candidates: IngestionCandidate[] = [];
    if (typeof (this.dataSource as any)?.getRepository === 'function') {
      try {
        const candidateRepo = this.dataSource.getRepository(IngestionCandidate);
        if (typeof candidateRepo?.find === 'function') {
          candidates = await candidateRepo.find({
            where: { ingestionJobId: job.id },
            order: { candidateIndex: 'ASC' },
          });
        }
      } catch {
        candidates = [];
      }
    }

    return this.mapJobResponse(job, candidates);
  }

  async getMySubmissions(uid: string): Promise<IngestionJobResponse[]> {
    const jobs = await this.ingestionJobRepository.find({
      where: { concertUpload: { uploadedByUid: uid } },
      relations: { concertUpload: true },
      order: { createdAt: 'DESC' },
      take: 20,
    });

    const results: IngestionJobResponse[] = [];
    for (const job of jobs) {
      let candidates: IngestionCandidate[] = [];
      if (typeof (this.dataSource as any)?.getRepository === 'function') {
        try {
          const candidateRepo =
            this.dataSource.getRepository(IngestionCandidate);
          if (typeof candidateRepo?.find === 'function') {
            candidates = await candidateRepo.find({
              where: { ingestionJobId: job.id },
              order: { candidateIndex: 'ASC' },
            });
          }
        } catch {
          candidates = [];
        }
      }
      results.push(this.mapJobResponse(job, candidates));
    }

    return results;
  }

  private mapJobResponse(
    job: IngestionJob,
    candidates: IngestionCandidate[] = [],
  ): IngestionJobResponse {
    const concertUpload = job.concertUpload;

    return {
      id: job.id,
      status: job.status,
      stage: job.stage,
      ocrProvider: job.ocrProvider,
      ocrConfidence: job.ocrConfidence ?? null,
      parserVersion: job.parserVersion,
      parseConfidence: job.parseConfidence ?? null,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      concertUpload: {
        id: concertUpload.id,
        storageUri: concertUpload.storageUri,
        objectName: concertUpload.objectName,
        bucket: concertUpload.bucket,
        mimeType: concertUpload.mimeType,
        originalFilename: concertUpload.originalFilename,
        city: concertUpload.city,
        state: concertUpload.state,
        genre: concertUpload.genre ?? undefined,
        concertDate: concertUpload.concertDate
          ? concertUpload.concertDate.toISOString()
          : undefined,
        venueId: concertUpload.venueId ?? undefined,
        bandId: concertUpload.bandId ?? undefined,
        source: concertUpload.source,
        size: Number(concertUpload.size),
        uploadedByUid: concertUpload.uploadedByUid,
        uploadedByUserId: concertUpload.uploadedByUserId,
        createdAt: concertUpload.createdAt,
        reviewStatus: concertUpload.reviewStatus,
        concertId: concertUpload.concertId ?? null,
      },
      candidates: candidates.map((c) => ({
        id: c.id,
        candidateIndex: c.candidateIndex,
        status: c.status,
        publishedConcertId: c.publishedConcertId ?? null,
        title: c.provenance?.title?.rawValue,
        date: c.provenance?.date?.rawValue,
        time: c.provenance?.time?.rawValue,
        venueName:
          c.provenance?.venueExtracted?.rawValue ||
          c.provenance?.venue?.rawValue,
        bandNames: Array.isArray(c.provenance?.bands)
          ? c.provenance.bands.map((b: any) => b.rawValue).filter(Boolean)
          : c.provenance?.performerLineup?.rawValue
            ? c.provenance.performerLineup.rawValue
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : [],
        warnings: c.provenance?.date?.warnings ?? [],
      })),
    };
  }

  private mapConcertUploadResponse(
    concertUpload: ConcertUpload,
  ): IngestionUploadResult {
    return {
      concertUploadId: concertUpload.id,
      bucket: concertUpload.bucket,
      objectName: concertUpload.objectName,
      storageUri: concertUpload.storageUri,
      contentType: concertUpload.mimeType,
      size: Number(concertUpload.size),
      originalFilename: concertUpload.originalFilename,
      city: concertUpload.city,
      state: concertUpload.state,
      genre: concertUpload.genre ?? undefined,
      concertDate: concertUpload.concertDate
        ? concertUpload.concertDate.toISOString()
        : undefined,
      venueId: concertUpload.venueId ?? undefined,
      bandId: concertUpload.bandId ?? undefined,
      source: concertUpload.source,
      uploadedByUserId: concertUpload.uploadedByUserId,
      uploadedAt: concertUpload.createdAt.toISOString(),
    };
  }

  public async runExtractionPipeline(jobId: string) {
    try {
      // Load job & upload
      const job = await this.ingestionJobRepository.findOne({
        where: { id: jobId },
        relations: { concertUpload: true },
      });

      if (!job) return;

      const upload = job.concertUpload;

      if (
        job.stage !== IngestionStage.QUEUED &&
        job.stage !== IngestionStage.ASSET_VALIDATED
      ) {
        return; // Idempotency: skip if already extracted or further along
      }

      // Validation state
      await this.stateMachine.transitionTo(
        jobId,
        IngestionStage.ASSET_VALIDATED,
      );

      // OCR/Extraction state
      let resolvedVenueName: string | undefined;
      if (upload.venueId) {
        try {
          const venue = await this.venueService.findOne(upload.venueId);
          if (venue) {
            resolvedVenueName = venue.name;
          }
        } catch {
          // ignore lookup error
        }
      }

      let resolvedBandName: string | undefined;
      if (upload.bandId) {
        try {
          const band = await this.bandService.findOne(upload.bandId);
          if (band) {
            resolvedBandName = band.name;
          }
        } catch {
          // ignore lookup error
        }
      }

      const hints = {
        bandId: upload.bandId ?? undefined,
        bandName: resolvedBandName,
        venueId: upload.venueId ?? undefined,
        venueName: resolvedVenueName,
        date: upload.concertDate
          ? upload.concertDate.toISOString().slice(0, 10)
          : undefined,
        genre: upload.genre ?? undefined,
        city: upload.city ?? undefined,
        state: upload.state ?? undefined,
      };

      let imageBuffer: Buffer | undefined;
      if (
        this.configService.get('NODE_ENV') !== 'test' &&
        this.configService.get('GEMINI_API_KEY') &&
        upload.bucket &&
        upload.objectName
      ) {
        try {
          const [downloaded] = await this.storage
            .bucket(upload.bucket)
            .file(upload.objectName)
            .download();
          imageBuffer = downloaded;
        } catch (downloadErr) {
          this.logger.warn(
            `Could not download poster buffer for ${upload.storageUri}: ${
              downloadErr instanceof Error
                ? downloadErr.message
                : String(downloadErr)
            }`,
          );
          throw downloadErr instanceof Error
            ? downloadErr
            : new Error(
                `Failed to download poster image from ${upload.storageUri}`,
              );
        }
      }

      const extractionResults = await this.extractor.extract(
        upload.storageUri,
        upload.mimeType,
        hints,
        imageBuffer,
      );

      await this.stateMachine.transitionTo(
        jobId,
        IngestionStage.EXTRACTION_COMPLETED,
      );

      // Map to candidates
      const candidatesData: Partial<IngestionCandidate>[] = [];
      for (let idx = 0; idx < extractionResults.length; idx++) {
        const result = extractionResults[idx];

        // Catalog matching
        let suggestedVenueId: string | null = null;
        if (result.venue && result.venue.name) {
          const venues = await this.venueService.findAll();
          const matchedVenues = venues.filter((v) =>
            v.name.toLowerCase().includes(result.venue!.name.toLowerCase()),
          );
          if (matchedVenues.length > 0) {
            suggestedVenueId = matchedVenues[0].id;
          }
        }

        const suggestedBandIds: string[] = [];
        if (result.performers && result.performers.length > 0) {
          for (const p of result.performers) {
            const bands = await this.bandService.findAll({ q: p.name });
            if (bands && bands.length > 0) {
              suggestedBandIds.push(bands[0].id);
            }
          }
        }

        candidatesData.push({
          candidateIndex: idx,
          status: 'pending',
          suggestedVenueId: suggestedVenueId || null,
          suggestedBandIds:
            suggestedBandIds.length > 0 ? suggestedBandIds : null,
          provenance: {
            title: {
              rawValue: result.title,
              source: 'extraction',
              confidence: 0.9,
            },
            date:
              result.dates && result.dates[0]
                ? {
                    rawValue: result.dates[0].date,
                    source: 'extraction',
                    confidence: 0.9,
                    warnings: result.dates[0].warning
                      ? [result.dates[0].warning]
                      : undefined,
                  }
                : undefined,
            time:
              result.dates && result.dates[0] && result.dates[0].startTime
                ? {
                    rawValue: result.dates[0].startTime,
                    source: 'extraction',
                    confidence: 0.9,
                  }
                : undefined,
            doorsTime:
              result.dates && result.dates[0] && result.dates[0].doorsTime
                ? {
                    rawValue: result.dates[0].doorsTime,
                    source: 'extraction',
                    confidence: 0.9,
                  }
                : undefined,
            timezone:
              result.dates && result.dates[0] && result.dates[0].timezone
                ? {
                    rawValue: result.dates[0].timezone,
                    source: 'extraction',
                    confidence: 0.9,
                  }
                : undefined,
            venueExtracted: result.venue
              ? {
                  rawValue: result.venue.name,
                  normalizedValue: result.venue,
                  source: 'extraction',
                  confidence: 0.9,
                }
              : undefined,
            venue: result.venue
              ? {
                  rawValue: result.venue.name,
                  normalizedValue: result.venue,
                  source: 'extraction',
                  confidence: 0.9,
                }
              : undefined,
            performerLineup: result.performers
              ? {
                  rawValue: result.performers
                    .map((p: any) => p.name)
                    .join(', '),
                  normalizedValue: result.performers,
                  source: 'extraction',
                  confidence: 0.9,
                }
              : undefined,
            bands: result.performers
              ? result.performers.map((p: any) => ({
                  rawValue: p.name,
                  normalizedValue: p,
                  source: 'extraction',
                  confidence: 0.9,
                }))
              : undefined,
            genres:
              result.primaryGenre || result.genre
                ? {
                    rawValue: result.primaryGenre || result.genre,
                    source: 'extraction',
                    confidence: 0.9,
                  }
                : undefined,
            primaryGenre: result.primaryGenre
              ? {
                  rawValue: result.primaryGenre,
                  source: 'extraction',
                  confidence: 0.9,
                }
              : undefined,
            genreList:
              result.genres && result.genres.length > 0
                ? result.genres
                : result.primaryGenre
                  ? [result.primaryGenre]
                  : undefined,
            isFestival: Boolean(result.isFestival),
            ticketPrice: result.ticketPrice,
            ageRestriction: result.ageRestriction,
            promotersAndSponsors: result.promotersAndSponsors,
            ticketUrlOrInfo: result.ticketUrlOrInfo,
            rawOcrText: result.rawOcrText,
            modelName:
              this.extractor.getModelName?.() ||
              this.configService.get<string>('GEMINI_MODEL')?.trim() ||
              'gemini-3.8-flash',
          } as any,
        });
      }

      await this.stateMachine.persistCandidates(jobId, candidatesData);

      await this.stateMachine.transitionTo(
        jobId,
        IngestionStage.MATCHES_PROPOSED,
      );

      // Final Needs Review
      await this.stateMachine.transitionTo(jobId, IngestionStage.NEEDS_REVIEW);

      await this.ingestionJobRepository.update(jobId, {
        status: 'needs_review',
        ocrProvider:
          this.extractor.getModelName?.() ||
          this.configService.get<string>('GEMINI_MODEL')?.trim() ||
          'gemini-3.8-flash',
        ocrConfidence: 0.9,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Unknown ingestion pipeline error';
      await this.ingestionJobRepository.update(jobId, {
        status: 'retryable_failure',
        stage: IngestionStage.QUEUED,
        errorMessage,
        leaseOwner: null,
        leaseExpiresAt: null,
      });
      throw error;
    }
  }

  private async runJobSkeleton(jobId: string) {
    try {
      await this.delay(25);
      await this.ingestionJobRepository.update(jobId, {
        status: 'processing',
        stage: IngestionStage.OCR_COMPLETED,
      });

      await this.delay(75);
      await this.ingestionJobRepository.update(jobId, {
        status: 'needs_review',
        stage: IngestionStage.NEEDS_REVIEW,
        ocrText: 'Phase 1 skeleton: OCR pending integration.',
        ocrConfidence: 0,
        parseConfidence: 0,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Unknown ingestion worker error';
      await this.ingestionJobRepository.update(jobId, {
        status: 'failed',
        stage: IngestionStage.QUEUED, // placeholder for failed
        errorMessage,
      });
    }
  }

  private delay(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private buildObjectName(
    originalName: string,
    uid: string,
    uploadedAt: string,
  ): string {
    const datePrefix = uploadedAt.slice(0, 10);
    const safeBaseName = this.sanitizeFilename(originalName);
    return `ingestion/uploads/${datePrefix}/${uid}/${randomUUID()}-${safeBaseName}`;
  }

  private sanitizeFilename(filename: string): string {
    const extension = extname(filename).toLowerCase();
    const name = filename.slice(0, filename.length - extension.length);
    const safeName = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);

    const normalizedExtension = extension.replace(/[^a-z0-9.]/g, '');
    return `${safeName || 'upload'}${normalizedExtension || ''}`;
  }

  async attachPosterToConcert(
    concertId: string,
    file: UploadableFile | undefined,
    uid: string,
    userId: number,
  ): Promise<{ uploadId: string; posterUrl: string }> {
    if (!this.bucketName) {
      throw new InternalServerErrorException(
        'GCS_INGESTION_BUCKET is not configured for image uploads.',
      );
    }
    if (!file) {
      throw new BadRequestException('An image file is required.');
    }
    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException('Only image uploads are supported.');
    }
    if (!file.buffer?.length) {
      throw new BadRequestException('Uploaded image payload is empty.');
    }

    const concert = await this.concertRepository.findOne({
      where: { id: concertId },
      relations: ['venue'],
    });
    if (!concert) {
      throw new NotFoundException('Concert not found.');
    }

    const uploadedAt = new Date().toISOString();
    const objectName = this.buildObjectName(file.originalname, uid, uploadedAt);
    const bucket = this.storage.bucket(this.bucketName);
    const object = bucket.file(objectName);

    try {
      await object.save(file.buffer, {
        resumable: false,
        contentType: file.mimetype,
        metadata: {
          metadata: {
            uploadedByUid: uid,
            city: concert.venue?.city ?? '',
            state: concert.venue?.region ?? '',
            genre: concert.genre ?? '',
            source: 'admin_poster_upload',
            uploadedByUserId: userId.toString(),
            originalFilename: file.originalname,
            concertId: concert.id,
          },
        },
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown GCS upload error';
      throw new InternalServerErrorException(
        `Failed to upload image to GCS. ${errorMessage}`,
      );
    }

    const concertUpload = await this.concertUploadRepository.save(
      this.concertUploadRepository.create({
        storageUri: `gs://${this.bucketName}/${objectName}`,
        objectName,
        bucket: this.bucketName,
        mimeType: file.mimetype,
        originalFilename: file.originalname,
        city: concert.venue?.city ?? undefined,
        state: concert.venue?.region ?? undefined,
        genre: concert.genre ?? undefined,
        source: 'admin_poster_upload',
        reviewStatus: 'approved',
        reviewedAt: new Date(),
        reviewedByUserId: userId,
        uploadedByUid: uid,
        uploadedByUserId: userId,
        concertId: concert.id,
        size: file.size,
      }),
    );

    // Bump the concert version counter and update timestamp
    await this.concertRepository
      .createQueryBuilder()
      .update(Concert)
      .set({
        version: () => 'version + 1',
        updatedAt: new Date(),
      })
      .where('id = :concertId', { concertId: concert.id })
      .execute();

    return {
      uploadId: concertUpload.id,
      posterUrl: `/ingestion/uploads/${concertUpload.id}/image`,
    };
  }
}
