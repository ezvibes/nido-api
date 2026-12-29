import { IngestionTasksDispatcherService } from './services/ingestion-tasks-dispatcher.service';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PassThrough } from 'stream';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ReviewConcertUploadDto } from './dto/review-concert-upload.dto';
import { IngestionService } from './ingestion.service';
import { ConcertUpload } from './entities/concert-upload.entity';
import { IngestionJob } from './entities/ingestion-job.entity';
import { UploadableFile } from './interfaces/uploadable-file.interface';
import {
  Concert,
  ConcertCatalogStatus,
} from '../apis/concerts/entities/concert.entity';
import { VenueService } from '../apis/venues/venue.service';
import { BandService } from '../apis/bands/band.service';
import { IngestionStateMachineService } from './services/ingestion-state-machine.service';
import { GeminiExtractionAdapter } from './services/extraction/gemini-extraction.adapter';

describe('IngestionService', () => {
  let service: IngestionService;

  const concertUploadRepository = {
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    findOneOrFail: jest.fn(),
    manager: {
      transaction: jest.fn(),
    },
  };

  const ingestionJobRepository = {
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const concertRepository = {
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    findOneOrFail: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: {
      delete: jest.fn(),
      save: jest.fn(),
    },
  };
  const venueService = {
    findOrCreateByName: jest
      .fn()
      .mockResolvedValue({ id: 'venue-uuid', name: 'Mock Venue' }),
  };
  const bandService = {
    findOrCreateManyByName: jest
      .fn()
      .mockResolvedValue([{ id: 'band-uuid', name: 'Mock Band' }]),
  };

  const mockManager = {
    create: jest.fn().mockImplementation((entity, val) => val),
    save: jest
      .fn()
      .mockImplementation(async (val) => ({ id: 'job-1', ...val })),
  };

  const mockDataSource = {
    transaction: jest.fn().mockImplementation(async (cb) => cb(mockManager)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    venueService.findOrCreateByName.mockResolvedValue({
      id: 'venue-uuid',
      name: 'Mock Venue',
    });
    bandService.findOrCreateManyByName.mockResolvedValue([
      { id: 'band-uuid', name: 'Mock Band' },
    ]);
    mockManager.create.mockImplementation((entity, val) => val);
    mockManager.save.mockImplementation(async (val) => ({
      id: 'job-1',
      ...val,
    }));
    mockDataSource.transaction.mockImplementation(async (cb) =>
      cb(mockManager),
    );
    concertUploadRepository.manager.transaction.mockImplementation(
      async (callback) =>
        callback({
          getRepository: (entity: unknown) => {
            if (entity === ConcertUpload) return concertUploadRepository;
            if (entity === IngestionJob) return ingestionJobRepository;
            if (entity === Concert) return concertRepository;
            throw new Error('Unexpected repository token');
          },
        }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IngestionService,
        { provide: DataSource, useValue: mockDataSource },
        {
          provide: IngestionTasksDispatcherService,
          useValue: { dispatchJob: jest.fn().mockResolvedValue(true) },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'GCS_INGESTION_BUCKET') return 'test-bucket';
              if (key === 'ADMIN_EMAILS') return 'admin@example.com';
              return undefined;
            }),
          },
        },
        {
          provide: getRepositoryToken(ConcertUpload),
          useValue: concertUploadRepository,
        },
        {
          provide: getRepositoryToken(IngestionJob),
          useValue: ingestionJobRepository,
        },
        {
          provide: getRepositoryToken(Concert),
          useValue: concertRepository,
        },
        {
          provide: IngestionStateMachineService,
          useValue: { transitionTo: jest.fn(), persistCandidates: jest.fn() },
        },
        {
          provide: GeminiExtractionAdapter,
          useValue: { extract: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: VenueService,
          useValue: venueService,
        },
        {
          provide: BandService,
          useValue: bandService,
        },
        {
          provide: IngestionStateMachineService,
          useValue: { transitionTo: jest.fn(), persistCandidates: jest.fn() },
        },
        {
          provide: GeminiExtractionAdapter,
          useValue: { extract: jest.fn().mockResolvedValue([]) },
        },
      ],
    }).compile();

    service = module.get<IngestionService>(IngestionService);
  });

  it('should use NestJS logger.debug and not console.log when uploading an image', async () => {
    const file = {
      originalname: 'poster.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from('image'),
      size: 5,
    } as UploadableFile;

    concertUploadRepository.create.mockImplementation((value) => value);
    concertUploadRepository.save.mockResolvedValue({
      id: 'asset-1',
      ...concertUploadRepository.create.mock.calls[0]?.[0],
    });

    const objectSave = jest.fn().mockResolvedValue(undefined);
    const bucketMock = {
      file: jest.fn().mockReturnValue({ save: objectSave }),
    };

    Object.defineProperty(service as object, 'storage', {
      value: { bucket: jest.fn().mockReturnValue(bucketMock) },
    });

    const loggerDebugSpy = jest
      .spyOn(
        (service as unknown as { logger: { debug: () => void } }).logger,
        'debug',
      )
      .mockImplementation();
    const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();

    await service.uploadImage(file, {}, 'uid-1');

    expect(loggerDebugSpy).toHaveBeenCalledWith(
      'Attempting to upload to bucket: "test-bucket"',
    );
    expect(consoleLogSpy).not.toHaveBeenCalled();

    loggerDebugSpy.mockRestore();
    consoleLogSpy.mockRestore();
  });

  it('should trim, persist, copy, and return a selected upload genre', async () => {
    const file = {
      originalname: 'poster.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from('image'),
      size: 5,
    } as UploadableFile;

    concertUploadRepository.create.mockImplementation((value) => value);
    concertUploadRepository.save.mockResolvedValue({
      id: 'asset-1',
      ...concertUploadRepository.create.mock.calls[0]?.[0],
    });

    const objectSave = jest.fn().mockResolvedValue(undefined);
    const bucketMock = {
      file: jest.fn().mockReturnValue({ save: objectSave }),
    };

    Object.defineProperty(service as object, 'storage', {
      value: { bucket: jest.fn().mockReturnValue(bucketMock) },
    });

    const result = await service.uploadImage(
      file,
      {
        city: 'wilmington',
        state: 'NC',
        genre: '  Electronic  ',
        source: 'flyer_upload',
      },
      'uid-1',
      3,
    );

    expect(concertUploadRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        city: 'wilmington',
        state: 'NC',
        genre: 'Electronic',
        source: 'flyer_upload',
        uploadedByUid: 'uid-1',
        uploadedByUserId: 3,
      }),
    );
    expect(objectSave).toHaveBeenCalledWith(
      file.buffer,
      expect.objectContaining({
        metadata: {
          metadata: expect.objectContaining({
            genre: 'Electronic',
          }),
        },
      }),
    );
    expect(result.concertUploadId).toBe('asset-1');
    expect(result.city).toBe('wilmington');
    expect(result.state).toBe('NC');
    expect(result.genre).toBe('Electronic');
    expect(result.source).toBe('flyer_upload');
    expect(result.uploadedByUserId).toBe(3);
  });

  it.each([undefined, '   '])(
    'should keep uploads working without a non-empty genre (%p)',
    async (genre) => {
      const file = {
        originalname: 'poster.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('image'),
        size: 5,
      } as UploadableFile;
      const objectSave = jest.fn().mockResolvedValue(undefined);

      concertUploadRepository.create.mockImplementation((value) => value);
      concertUploadRepository.save.mockResolvedValue({
        id: 'asset-1',
      });
      Object.defineProperty(service as object, 'storage', {
        value: {
          bucket: jest.fn().mockReturnValue({
            file: jest.fn().mockReturnValue({ save: objectSave }),
          }),
        },
      });

      const result = await service.uploadImage(file, { genre }, 'uid-1');

      expect(concertUploadRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ genre: undefined }),
      );
      const saveOptions = objectSave.mock.calls[0]?.[1];
      expect(saveOptions.metadata.metadata).not.toHaveProperty('genre');
      expect(result.genre).toBeUndefined();
    },
  );

  it('should accept and persist optional concertDate, venueId, and bandId hints', async () => {
    const file = {
      originalname: 'poster.jpg',
      mimetype: 'image/jpeg',
      buffer: Buffer.from('image'),
      size: 5,
    } as UploadableFile;
    const objectSave = jest.fn().mockResolvedValue(undefined);

    concertUploadRepository.create.mockImplementation((value) => value);
    concertUploadRepository.save.mockImplementation(async (value) => ({
      id: 'asset-hints',
      ...value,
    }));
    Object.defineProperty(service as object, 'storage', {
      value: {
        bucket: jest.fn().mockReturnValue({
          file: jest.fn().mockReturnValue({ save: objectSave }),
        }),
      },
    });

    const result = await service.uploadImage(
      file,
      {
        city: 'Durham',
        state: 'NC',
        genre: 'Indie Rock',
        concertDate: '2026-06-15T20:00:00.000Z',
        venueId: 'venue-uuid-1',
        bandId: 'band-uuid-1',
      },
      'uid-1',
      5,
    );

    expect(concertUploadRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        city: 'Durham',
        state: 'NC',
        genre: 'Indie Rock',
        venueId: 'venue-uuid-1',
        bandId: 'band-uuid-1',
        concertDate: expect.any(Date),
      }),
    );
    expect(result.concertDate).toBe('2026-06-15T20:00:00.000Z');
    expect(result.venueId).toBe('venue-uuid-1');
    expect(result.bandId).toBe('band-uuid-1');
  });

  it('should create a queued job for an owned concert upload', async () => {
    const concertUpload = {
      id: 'asset-1',
      storageUri: 'gs://bucket/path/file.jpg',
      objectName: 'path/file.jpg',
      bucket: 'test-bucket',
      mimeType: 'image/jpeg',
      originalFilename: 'poster.jpg',
      city: 'wilmington',
      state: 'NC',
      genre: 'Electronic',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      uploadedByUserId: 3,
      createdAt: new Date(),
    };
    concertUploadRepository.findOne.mockResolvedValue(concertUpload);
    ingestionJobRepository.create.mockImplementation((value) => value);
    ingestionJobRepository.save.mockResolvedValue({
      id: 'job-1',
      concertUploadId: 'asset-1',
      status: 'queued',
      stage: 'queued',
      ocrProvider: 'google_vision',
      parserVersion: 'phase1-skeleton',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const runExtractionSpy = jest.spyOn(service, 'runExtractionPipeline');
    const result = await service.createJob('asset-1', 'uid-1');

    expect(concertUploadRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'asset-1', uploadedByUid: 'uid-1' },
    });
    expect(result.id).toBe('job-1');
    expect(result.concertUpload.id).toBe('asset-1');
    expect(result.concertUpload.genre).toBe('Electronic');
    expect(result.concertUpload.uploadedByUserId).toBe(3);
    // Verifies no post-response void processing in API path
    expect(runExtractionSpy).not.toHaveBeenCalled();
  });

  it('should return an owned concert upload by id', async () => {
    const createdAt = new Date();
    concertUploadRepository.findOne.mockResolvedValue({
      id: 'asset-1',
      storageUri: 'gs://bucket/path/file.jpg',
      objectName: 'path/file.jpg',
      bucket: 'test-bucket',
      mimeType: 'image/jpeg',
      originalFilename: 'poster.jpg',
      city: 'wilmington',
      state: 'NC',
      genre: 'Electronic',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      uploadedByUserId: 3,
      createdAt,
    });

    const result = await service.getConcertUpload('asset-1', 'uid-1');

    expect(concertUploadRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'asset-1', uploadedByUid: 'uid-1' },
    });
    expect(result.concertUploadId).toBe('asset-1');
    expect(result.genre).toBe('Electronic');
    expect(result.uploadedAt).toBe(createdAt.toISOString());
  });

  it.each([
    ['approved', 'completed'],
    ['rejected', 'completed'],
    ['past', 'completed'],
  ] as const)(
    'should complete needs_review jobs when an admin marks an upload %s',
    async (reviewStatus, expectedStage) => {
      const createdAt = new Date('2026-06-07T17:30:54.784Z');
      const upload = {
        id: 'asset-1',
        storageUri: 'gs://bucket/path/file.jpg',
        objectName: 'path/file.jpg',
        bucket: 'test-bucket',
        mimeType: 'image/jpeg',
        originalFilename: 'poster.jpg',
        city: 'raleigh',
        state: 'NC',
        genre: 'Electronic',
        source: 'flyer_upload',
        size: 12,
        uploadedByUid: 'uid-1',
        uploadedByUserId: 3,
        uploadedByUser: { email: 'user@example.local' },
        createdAt,
        reviewStatus: 'submitted',
      };

      concertUploadRepository.findOne.mockResolvedValue(upload);
      concertUploadRepository.save.mockImplementation(async (value) => value);
      concertUploadRepository.findOneOrFail.mockResolvedValue({
        ...upload,
        reviewStatus,
        reviewNotes: 'reviewed',
        reviewedAt: new Date('2026-06-07T17:40:00.000Z'),
        reviewedByUserId: 7,
        reviewedByUser: { email: 'admin@example.local' },
      });

      concertRepository.create.mockImplementation((value) => value);
      concertRepository.save.mockResolvedValue({ id: 'concert-1' });

      const result = await service.adminReviewConcertUpload(
        'asset-1',
        {
          status: reviewStatus,
          notes: 'reviewed',
          concertTitle: reviewStatus === 'approved' ? 'Poster Show' : undefined,
          concertStartsAt:
            reviewStatus === 'approved'
              ? '2026-07-10T23:00:00.000Z'
              : undefined,
          concertVenueName:
            reviewStatus === 'approved' ? 'The Venue' : undefined,
          concertBandName:
            reviewStatus === 'approved' ? 'Poster Band' : undefined,
        },
        7,
      );

      expect(ingestionJobRepository.update).toHaveBeenCalledWith(
        { concertUploadId: 'asset-1', status: 'needs_review' },
        {
          status: 'completed',
          stage: expectedStage,
        },
      );
      expect(result.reviewStatus).toBe(reviewStatus);
      expect(result.genre).toBe('Electronic');
      expect(result.reviewedByUserEmail).toBe('admin@example.local');
      if (reviewStatus === 'approved') {
        expect(concertRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Poster Show',
            startsAt: new Date('2026-07-10T23:00:00.000Z'),
            isAdminApproved: true,
            adminApprovedByUserId: 7,
          }),
        );
      }
    },
  );

  it('falls back to concert title as primary band name when concertBandName is omitted on approval', async () => {
    const createdAt = new Date('2026-06-07T17:30:54.784Z');
    const upload = {
      id: 'asset-1',
      storageUri: 'gs://bucket/path/file.jpg',
      objectName: 'path/file.jpg',
      bucket: 'test-bucket',
      mimeType: 'image/jpeg',
      originalFilename: 'poster.jpg',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      createdAt,
      reviewStatus: 'submitted',
    };

    concertUploadRepository.findOne.mockResolvedValue(upload);
    concertUploadRepository.save.mockImplementation(async (value) => value);
    concertUploadRepository.findOneOrFail.mockResolvedValue({
      ...upload,
      reviewStatus: 'approved',
      reviewedAt: new Date('2026-06-07T17:40:00.000Z'),
      reviewedByUserId: 7,
      concertId: 'new-concert-id',
    });

    await service.adminReviewConcertUpload(
      'asset-1',
      {
        status: 'approved',
        concertTitle: 'Poster Show Title',
        concertGenre: 'Indie Rock',
        concertStartsAt: '2026-07-10T23:00:00.000Z',
        concertVenueName: 'The Venue',
      },
      7,
    );

    expect(bandService.findOrCreateManyByName).toHaveBeenCalledWith([
      'Poster Show Title',
    ]);
  });

  it('reuses existing hinted venue and band when approval names match', async () => {
    const createdAt = new Date('2026-06-07T17:30:54.784Z');
    const existingVenue = {
      id: 'venue-123',
      name: 'The Pour House',
      city: 'Raleigh',
      citySlug: 'raleigh',
      region: 'NC',
      regionSlug: 'nc',
    };
    const existingBand = {
      id: 'band-456',
      name: 'Doctor S',
    };
    const upload = {
      id: 'asset-1',
      storageUri: 'gs://bucket/path/file.jpg',
      objectName: 'path/file.jpg',
      bucket: 'test-bucket',
      mimeType: 'image/jpeg',
      originalFilename: 'poster.jpg',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      createdAt,
      reviewStatus: 'submitted',
      venueId: 'venue-123',
      venue: existingVenue,
      bandId: 'band-456',
      band: existingBand,
    };

    concertUploadRepository.findOne.mockResolvedValue(upload);
    concertUploadRepository.save.mockImplementation(async (value) => value);
    concertUploadRepository.findOneOrFail.mockResolvedValue({
      ...upload,
      reviewStatus: 'approved',
      reviewedAt: new Date('2026-06-07T17:40:00.000Z'),
      reviewedByUserId: 7,
      concertId: 'new-concert-id',
    });

    await service.adminReviewConcertUpload(
      'asset-1',
      {
        status: 'approved',
        concertTitle: 'Doctor S Live',
        concertGenre: 'Jazz',
        concertStartsAt: '2026-07-10T23:00:00.000Z',
        concertVenueName: 'The Pour House',
        concertBandName: 'Doctor S',
      },
      7,
    );

    expect(venueService.findOrCreateByName).not.toHaveBeenCalled();
    expect(bandService.findOrCreateManyByName).not.toHaveBeenCalled();
    expect(concertRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        venue: expect.objectContaining({ id: 'venue-123' }),
      }),
    );
  });

  it('preserves a newer admin edit when linked ingestion approval is stale', async () => {
    const upload = {
      id: 'asset-1',
      concertId: 'concert-1',
      originalFilename: 'poster.jpg',
      city: 'Raleigh',
      state: 'NC',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      uploadedByUserId: 3,
      createdAt: new Date('2026-08-01T12:00:00.000Z'),
      reviewStatus: 'submitted',
    };
    const updateQb: Record<string, jest.Mock> = {};
    ['update', 'set', 'where', 'andWhere'].forEach((method) => {
      updateQb[method] = jest.fn().mockReturnValue(updateQb);
    });
    updateQb.execute = jest.fn().mockResolvedValue({ affected: 0 });

    concertUploadRepository.findOne.mockResolvedValue(upload);
    concertRepository.findOne.mockResolvedValue({
      id: 'concert-1',
      version: 4,
    });
    concertRepository.createQueryBuilder.mockReturnValue(updateQb);

    await expect(
      service.adminReviewConcertUpload(
        'asset-1',
        {
          status: 'approved',
          concertTitle: 'Poster Show',
          concertGenre: 'Rock',
          concertStartsAt: '2026-08-10T23:00:00.000Z',
          concertVenueName: 'The Venue',
          concertBandName: 'Poster Band',
        },
        7,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(updateQb.andWhere).toHaveBeenCalledWith(
      'version = :observedVersion',
      { observedVersion: 4 },
    );
    expect(concertRepository.manager.delete).not.toHaveBeenCalled();
    expect(concertUploadRepository.save).not.toHaveBeenCalled();
  });

  it('preserves previously populated concert details on re-approval when optional fields are omitted', async () => {
    const existingEndsAt = new Date('2026-08-11T03:00:00.000Z');
    const existingConcert = {
      id: 'concert-1',
      version: 2,
      title: 'Curated Show',
      genre: 'Bluegrass',
      startsAt: new Date('2026-08-10T23:30:00.000Z'),
      endsAt: existingEndsAt,
      venueId: 'venue-existing',
      venue: { id: 'venue-existing', name: 'The Pour House' },
      description: 'Doors 19:00 · $15 ADV / $20 DOS',
      ticketUrl: 'https://etix.com/existing-show',
      lineup: [
        {
          performanceOrder: 0,
          band: { id: 'band-1', name: 'Headliner Band' },
        },
        {
          performanceOrder: 1,
          band: { id: 'band-2', name: 'Support Act' },
        },
      ],
    };
    const upload = {
      id: 'asset-1',
      concertId: 'concert-1',
      storageUri: 'gs://bucket/path/file.jpg',
      objectName: 'path/file.jpg',
      bucket: 'test-bucket',
      mimeType: 'image/jpeg',
      originalFilename: 'poster.jpg',
      city: 'Raleigh',
      state: 'NC',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      uploadedByUserId: 3,
      createdAt: new Date('2026-08-01T12:00:00.000Z'),
      reviewStatus: 'approved',
    };
    const updateQb: Record<string, jest.Mock> = {};
    ['update', 'set', 'where', 'andWhere'].forEach((method) => {
      updateQb[method] = jest.fn().mockReturnValue(updateQb);
    });
    updateQb.execute = jest.fn().mockResolvedValue({ affected: 1 });

    concertUploadRepository.findOne.mockResolvedValue(upload);
    concertUploadRepository.save.mockImplementation(async (value) => value);
    concertUploadRepository.findOneOrFail.mockResolvedValue({
      ...upload,
      concert: existingConcert,
    });
    concertRepository.findOne.mockResolvedValue(existingConcert);
    concertRepository.createQueryBuilder.mockReturnValue(updateQb);
    concertRepository.findOneOrFail.mockResolvedValue(existingConcert);

    const result = await service.adminReviewConcertUpload(
      'asset-1',
      {
        status: 'approved',
        concertTitle: 'Curated Show',
        concertStartsAt: '2026-08-10T23:30:00.000Z',
      },
      7,
    );

    expect(updateQb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Curated Show',
        genre: 'Bluegrass',
        endsAt: existingEndsAt,
        venueId: 'venue-existing',
        description: 'Doors 19:00 · $15 ADV / $20 DOS',
        ticketUrl: 'https://etix.com/existing-show',
      }),
    );
    expect(venueService.findOrCreateByName).not.toHaveBeenCalled();
    expect(concertRepository.manager.delete).not.toHaveBeenCalled();
    expect(result.concertTitle).toBe('Curated Show');
    expect(result.concertGenre).toBe('Bluegrass');
    expect(result.concertStartsAt).toBe('2026-08-10T23:30:00.000Z');
    expect(result.concertVenueName).toBe('The Pour House');
    expect(result.concertBandName).toBe('Headliner Band, Support Act');
    expect(result.concertDescription).toBe('Doors 19:00 · $15 ADV / $20 DOS');
    expect(result.concertTicketUrl).toBe('https://etix.com/existing-show');
  });

  it('clears ticketUrl to null on re-approval when concertTicketUrl is explicitly null', async () => {
    const existingConcert = {
      id: 'concert-1',
      version: 2,
      title: 'Curated Show',
      genre: 'Bluegrass',
      startsAt: new Date('2026-08-10T23:30:00.000Z'),
      endsAt: null,
      venueId: 'venue-existing',
      venue: { id: 'venue-existing', name: 'The Pour House' },
      description: 'Doors 19:00',
      ticketUrl: 'https://etix.com/existing-show',
      lineup: [],
    };
    const upload = {
      id: 'asset-1',
      concertId: 'concert-1',
      storageUri: 'gs://bucket/path/file.jpg',
      objectName: 'path/file.jpg',
      bucket: 'test-bucket',
      mimeType: 'image/jpeg',
      originalFilename: 'poster.jpg',
      city: 'Raleigh',
      state: 'NC',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      uploadedByUserId: 3,
      createdAt: new Date('2026-08-01T12:00:00.000Z'),
      reviewStatus: 'approved',
      ticketUrl: 'https://etix.com/fallback-upload',
    };
    const updateQb: Record<string, jest.Mock> = {};
    ['update', 'set', 'where', 'andWhere'].forEach((method) => {
      updateQb[method] = jest.fn().mockReturnValue(updateQb);
    });
    updateQb.execute = jest.fn().mockResolvedValue({ affected: 1 });

    concertUploadRepository.findOne.mockResolvedValue(upload);
    concertUploadRepository.save.mockImplementation(async (value) => value);
    concertUploadRepository.findOneOrFail.mockResolvedValue({
      ...upload,
      concert: { ...existingConcert, ticketUrl: null },
    });
    concertRepository.findOne.mockResolvedValue(existingConcert);
    concertRepository.createQueryBuilder.mockReturnValue(updateQb);
    concertRepository.findOneOrFail.mockResolvedValue({
      ...existingConcert,
      ticketUrl: null,
    });

    const result = await service.adminReviewConcertUpload(
      'asset-1',
      {
        status: 'approved',
        concertTitle: 'Curated Show',
        concertStartsAt: '2026-08-10T23:30:00.000Z',
        concertTicketUrl: null as any,
      },
      7,
    );

    expect(updateQb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        ticketUrl: null,
      }),
    );
    expect(result.concertTicketUrl).toBeNull();
  });

  it('rejects legacy approval when concertTicketUrl is not a valid HTTP/HTTPS URL', async () => {
    const existingConcert = {
      id: 'concert-1',
      version: 2,
      title: 'Curated Show',
      genre: 'Bluegrass',
      startsAt: new Date('2026-08-10T23:30:00.000Z'),
      endsAt: null,
      venueId: 'venue-existing',
      venue: { id: 'venue-existing', name: 'The Pour House' },
      description: 'Doors 19:00',
      ticketUrl: null,
      lineup: [],
    };
    const upload = {
      id: 'asset-1',
      concertId: 'concert-1',
      uploadedByUid: 'uid-1',
      reviewStatus: 'submitted',
    };

    concertUploadRepository.findOne.mockResolvedValue(upload);
    concertRepository.findOne.mockResolvedValue(existingConcert);

    await expect(
      service.adminReviewConcertUpload(
        'asset-1',
        {
          status: 'approved',
          concertTitle: 'Curated Show',
          concertStartsAt: '2026-08-10T23:30:00.000Z',
          concertTicketUrl: 'call-box-office-555',
        },
        7,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should not complete jobs when an admin returns an upload to submitted', async () => {
    const createdAt = new Date('2026-06-07T17:30:54.784Z');
    const upload = {
      id: 'asset-1',
      storageUri: 'gs://bucket/path/file.jpg',
      objectName: 'path/file.jpg',
      bucket: 'test-bucket',
      mimeType: 'image/jpeg',
      originalFilename: 'poster.jpg',
      source: 'flyer_upload',
      size: 12,
      uploadedByUid: 'uid-1',
      createdAt,
      reviewStatus: 'approved',
    };

    concertUploadRepository.findOne.mockResolvedValue(upload);
    concertUploadRepository.save.mockImplementation(async (value) => value);
    concertUploadRepository.findOneOrFail.mockResolvedValue({
      ...upload,
      reviewStatus: 'submitted',
      reviewedAt: new Date('2026-06-07T17:40:00.000Z'),
      reviewedByUserId: 7,
    });

    await service.adminReviewConcertUpload(
      'asset-1',
      { status: 'submitted' },
      7,
    );

    expect(ingestionJobRepository.update).not.toHaveBeenCalled();
  });

  it('should reject upload when the bucket is not configured', async () => {
    const missingBucketModule: TestingModule = await Test.createTestingModule({
      providers: [
        IngestionService,
        { provide: DataSource, useValue: mockDataSource },
        {
          provide: IngestionTasksDispatcherService,
          useValue: { dispatchJob: jest.fn().mockResolvedValue(true) },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn(() => undefined),
          },
        },
        {
          provide: getRepositoryToken(ConcertUpload),
          useValue: concertUploadRepository,
        },
        {
          provide: getRepositoryToken(IngestionJob),
          useValue: ingestionJobRepository,
        },
        {
          provide: getRepositoryToken(Concert),
          useValue: concertRepository,
        },
        {
          provide: VenueService,
          useValue: {
            findOrCreateByName: jest
              .fn()
              .mockResolvedValue({ id: 'venue-uuid', name: 'Mock Venue' }),
          },
        },
        {
          provide: BandService,
          useValue: {
            findOrCreateManyByName: jest
              .fn()
              .mockResolvedValue([{ id: 'band-uuid', name: 'Mock Band' }]),
          },
        },
        {
          provide: IngestionStateMachineService,
          useValue: { transitionTo: jest.fn(), persistCandidates: jest.fn() },
        },
        {
          provide: GeminiExtractionAdapter,
          useValue: { extract: jest.fn().mockResolvedValue([]) },
        },
      ],
    }).compile();

    const missingBucketService =
      missingBucketModule.get<IngestionService>(IngestionService);

    await expect(
      missingBucketService.uploadImage(
        {
          originalname: 'poster.jpg',
          mimetype: 'image/jpeg',
          buffer: Buffer.from('image'),
          size: 5,
        } as UploadableFile,
        {},
        'uid-1',
      ),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('should reject non-image uploads', async () => {
    await expect(
      service.uploadImage(
        {
          originalname: 'flyer.pdf',
          mimetype: 'application/pdf',
          buffer: Buffer.from('pdf'),
          size: 3,
        } as UploadableFile,
        {},
        'uid-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('should reject unknown jobs for the current user', async () => {
    ingestionJobRepository.findOne.mockResolvedValue(null);

    await expect(service.getJob('job-404', 'uid-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('should reject unknown concert uploads when creating a job', async () => {
    concertUploadRepository.findOne.mockResolvedValue(null);

    await expect(
      service.createJob('asset-404', 'uid-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('should reject missing concert upload ids when creating a job', async () => {
    await expect(service.createJob(undefined, 'uid-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(concertUploadRepository.findOne).not.toHaveBeenCalled();
  });

  describe('streamUploadImage', () => {
    const createMockResponse = () => {
      const headers = new Map<string, string>();
      const res = new PassThrough() as PassThrough & {
        setHeader: (name: string, value: string) => void;
        headers: Map<string, string>;
      };
      res.headers = headers;
      res.setHeader = jest.fn((name: string, value: string) => {
        headers.set(name, value);
      });
      return res;
    };

    const mockGcsStream = (payload = 'image-bytes') => {
      const readStream = new PassThrough();
      const fileMock = {
        createReadStream: jest.fn(() => {
          process.nextTick(() => {
            readStream.end(Buffer.from(payload));
          });
          return readStream;
        }),
      };
      const bucketMock = {
        file: jest.fn().mockReturnValue(fileMock),
      };
      (service as any).storage = {
        bucket: jest.fn().mockReturnValue(bucketMock),
      };
      return { bucketMock, fileMock };
    };

    it('throws NotFoundException when upload does not exist', async () => {
      concertUploadRepository.findOne.mockResolvedValue(null);
      const res = createMockResponse();

      await expect(
        service.streamUploadImage('missing-upload', res as any, undefined),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('allows anonymous callers to stream an upload linked to an active, admin-approved concert', async () => {
      concertUploadRepository.findOne.mockResolvedValue({
        id: 'upload-approved',
        bucket: 'test-bucket',
        objectName: 'ingestion/uploads/approved.jpg',
        mimeType: 'image/jpeg',
        originalFilename: 'approved-poster.jpg',
        uploadedByUid: 'owner-uid',
        reviewStatus: 'approved',
        concertId: 'concert-1',
        concert: {
          id: 'concert-1',
          catalogStatus: ConcertCatalogStatus.ACTIVE,
          isAdminApproved: true,
        },
      });
      const { bucketMock, fileMock } = mockGcsStream();
      const res = createMockResponse();

      await service.streamUploadImage('upload-approved', res as any, undefined);

      expect(concertUploadRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'upload-approved' },
        relations: { concert: true },
      });
      expect(res.headers.get('Content-Type')).toBe('image/jpeg');
      expect(res.headers.get('Content-Disposition')).toBe(
        'inline; filename="approved-poster.jpg"',
      );
      expect(res.headers.get('Cache-Control')).toBe('private, max-age=60');
      expect(bucketMock.file).toHaveBeenCalledWith(
        'ingestion/uploads/approved.jpg',
      );
      expect(fileMock.createReadStream).toHaveBeenCalled();
    });

    it.each([
      [
        'pending unlinked upload',
        {
          reviewStatus: 'submitted',
          concertId: null,
          concert: null,
        },
      ],
      [
        'rejected upload',
        {
          reviewStatus: 'rejected',
          concertId: null,
          concert: null,
        },
      ],
      [
        'linked concert not admin-approved',
        {
          reviewStatus: 'submitted',
          concertId: 'concert-2',
          concert: {
            id: 'concert-2',
            catalogStatus: ConcertCatalogStatus.ACTIVE,
            isAdminApproved: false,
          },
        },
      ],
      [
        'linked concert hidden',
        {
          reviewStatus: 'approved',
          concertId: 'concert-3',
          concert: {
            id: 'concert-3',
            catalogStatus: ConcertCatalogStatus.HIDDEN,
            isAdminApproved: true,
          },
        },
      ],
    ])(
      'throws UnauthorizedException for anonymous access to %s',
      async (_label, overrides) => {
        concertUploadRepository.findOne.mockResolvedValue({
          id: 'upload-private',
          bucket: 'test-bucket',
          objectName: 'ingestion/uploads/private.jpg',
          mimeType: 'image/jpeg',
          originalFilename: 'private.jpg',
          uploadedByUid: 'owner-uid',
          ...overrides,
        });
        const res = createMockResponse();

        await expect(
          service.streamUploadImage('upload-private', res as any, undefined),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      },
    );

    it('throws ForbiddenException when a different non-admin user accesses a private upload', async () => {
      concertUploadRepository.findOne.mockResolvedValue({
        id: 'upload-private',
        bucket: 'test-bucket',
        objectName: 'ingestion/uploads/private.jpg',
        mimeType: 'image/jpeg',
        originalFilename: 'private.jpg',
        uploadedByUid: 'owner-uid',
        reviewStatus: 'submitted',
        concertId: null,
        concert: null,
      });
      const res = createMockResponse();

      await expect(
        service.streamUploadImage(
          'upload-private',
          res as any,
          {
            uid: 'other-uid',
            email: 'other@example.com',
            email_verified: true,
          } as any,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws ForbiddenException when an admin email is unverified', async () => {
      concertUploadRepository.findOne.mockResolvedValue({
        id: 'upload-private',
        bucket: 'test-bucket',
        objectName: 'ingestion/uploads/private.jpg',
        mimeType: 'image/jpeg',
        originalFilename: 'private.jpg',
        uploadedByUid: 'owner-uid',
        reviewStatus: 'submitted',
        concertId: null,
        concert: null,
      });
      const res = createMockResponse();

      await expect(
        service.streamUploadImage(
          'upload-private',
          res as any,
          {
            uid: 'other-uid',
            email: 'admin@example.com',
            email_verified: false,
          } as any,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows the original submitter to stream their own pending or rejected upload', async () => {
      concertUploadRepository.findOne.mockResolvedValue({
        id: 'upload-owner',
        bucket: 'test-bucket',
        objectName: 'ingestion/uploads/owner.png',
        mimeType: 'image/png',
        originalFilename: 'owner.png',
        uploadedByUid: 'owner-uid',
        reviewStatus: 'rejected',
        concertId: null,
        concert: null,
      });
      mockGcsStream();
      const res = createMockResponse();

      await service.streamUploadImage(
        'upload-owner',
        res as any,
        {
          uid: 'owner-uid',
          email: 'owner@example.com',
          email_verified: true,
        } as any,
      );

      expect(res.headers.get('Content-Type')).toBe('image/png');
    });

    it('allows an admin to stream a pending, rejected, or unlinked upload', async () => {
      concertUploadRepository.findOne.mockResolvedValue({
        id: 'upload-admin',
        bucket: 'test-bucket',
        objectName: 'ingestion/uploads/admin.webp',
        mimeType: 'image/webp',
        originalFilename: 'admin.webp',
        uploadedByUid: 'owner-uid',
        reviewStatus: 'rejected',
        concertId: null,
        concert: null,
      });
      mockGcsStream();
      const res = createMockResponse();

      await service.streamUploadImage(
        'upload-admin',
        res as any,
        {
          uid: 'admin-uid',
          email: 'ADMIN@EXAMPLE.COM',
          email_verified: true,
        } as any,
      );

      expect(res.headers.get('Content-Type')).toBe('image/webp');
    });
  });

  describe('OPS-7.1 legacy approval data integrity & DTO validation', () => {
    it('rejects new concert approval when genre is missing instead of fabricating Live Music', async () => {
      const upload = {
        id: 'asset-no-genre',
        storageUri: 'gs://bucket/path/file.jpg',
        objectName: 'path/file.jpg',
        bucket: 'test-bucket',
        mimeType: 'image/jpeg',
        originalFilename: 'poster.jpg',
        source: 'flyer_upload',
        size: 12,
        uploadedByUid: 'uid-1',
        createdAt: new Date('2026-06-07T17:30:54.784Z'),
        reviewStatus: 'submitted',
      };
      concertUploadRepository.findOne.mockResolvedValue(upload);

      await expect(
        service.adminReviewConcertUpload(
          'asset-no-genre',
          {
            status: 'approved',
            concertTitle: 'Genreless Show',
            concertStartsAt: '2026-07-10T23:00:00.000Z',
          },
          7,
        ),
      ).rejects.toThrow('concertGenre is required when approving an upload.');
    });

    it('keeps private admin notes out of public concert.description and drops invalid fallback upload ticketUrl', async () => {
      const upload = {
        id: 'asset-private-notes',
        storageUri: 'gs://bucket/path/file.jpg',
        objectName: 'path/file.jpg',
        bucket: 'test-bucket',
        mimeType: 'image/jpeg',
        originalFilename: 'poster.jpg',
        source: 'flyer_upload',
        size: 12,
        uploadedByUid: 'uid-1',
        createdAt: new Date('2026-06-07T17:30:54.784Z'),
        reviewStatus: 'submitted',
        ticketUrl: 'Pay $10 at the door',
      };
      concertUploadRepository.findOne.mockResolvedValue(upload);
      concertUploadRepository.save.mockImplementation(async (value) => value);
      concertUploadRepository.findOneOrFail.mockResolvedValue({
        ...upload,
        reviewStatus: 'approved',
        reviewNotes: 'Private admin note only',
        concertId: 'new-concert-id',
      });

      await service.adminReviewConcertUpload(
        'asset-private-notes',
        {
          status: 'approved',
          notes: 'Private admin note only',
          concertTitle: 'Free Courtyard Show',
          concertGenre: 'Jazz',
          concertStartsAt: '2026-11-07T20:00:00',
        },
        7,
      );

      expect(concertRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          description: null,
          ticketUrl: null,
          startsAt: new Date('2026-11-08T01:00:00.000Z'), // 20:00 EST -> 01:00Z next day
        }),
      );
    });

    it('rejects nonexistent DST spring-forward timestamp and invalid calendar date on legacy approval', async () => {
      const upload = {
        id: 'asset-bad-dst',
        storageUri: 'gs://bucket/path/file.jpg',
        objectName: 'path/file.jpg',
        bucket: 'test-bucket',
        mimeType: 'image/jpeg',
        originalFilename: 'poster.jpg',
        source: 'flyer_upload',
        size: 12,
        uploadedByUid: 'uid-1',
        createdAt: new Date('2026-06-07T17:30:54.784Z'),
        reviewStatus: 'submitted',
      };
      concertUploadRepository.findOne.mockResolvedValue(upload);

      await expect(
        service.adminReviewConcertUpload(
          'asset-bad-dst',
          {
            status: 'approved',
            concertTitle: 'Spring Forward Gap',
            concertGenre: 'Jazz',
            concertStartsAt: '2026-03-08T02:30:00',
          },
          7,
        ),
      ).rejects.toThrow('Invalid or nonexistent Eastern concert date/time');

      await expect(
        service.adminReviewConcertUpload(
          'asset-bad-dst',
          {
            status: 'approved',
            concertTitle: 'Invalid Feb 30',
            concertGenre: 'Jazz',
            concertStartsAt: '2027-02-30T20:00:00Z',
          },
          7,
        ),
      ).rejects.toThrow('Invalid calendar date in concertStartsAt');
    });

    it('transforms empty string to null while preserving undefined on ReviewConcertUploadDto', async () => {
      const clearedDto = plainToInstance(ReviewConcertUploadDto, {
        status: 'approved',
        concertTicketUrl: '   ',
        concertDescription: '',
      });
      expect(clearedDto.concertTicketUrl).toBeNull();
      expect(clearedDto.concertDescription).toBeNull();
      expect(await validate(clearedDto)).toHaveLength(0);

      const explicitNullDto = plainToInstance(ReviewConcertUploadDto, {
        status: 'approved',
        concertTicketUrl: null,
        concertDescription: null,
      });
      expect(explicitNullDto.concertTicketUrl).toBeNull();
      expect(explicitNullDto.concertDescription).toBeNull();
      expect(await validate(explicitNullDto)).toHaveLength(0);

      const omittedDto = plainToInstance(ReviewConcertUploadDto, {
        status: 'approved',
      });
      expect(omittedDto.concertTicketUrl).toBeUndefined();
      expect(omittedDto.concertDescription).toBeUndefined();
      expect(await validate(omittedDto)).toHaveLength(0);
    });
  });
});
