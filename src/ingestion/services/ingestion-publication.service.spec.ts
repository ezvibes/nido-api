import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, EntityManager } from 'typeorm';
import { IngestionPublicationService } from './ingestion-publication.service';
import { IngestionCandidate } from '../entities/ingestion-candidate.entity';
import { IngestionJob } from '../entities/ingestion-job.entity';
import {
  Concert,
  ConcertCatalogStatus,
} from '../../apis/concerts/entities/concert.entity';
import { ConflictException } from '@nestjs/common';
import { PerformanceRole } from '../../apis/concerts/entities/concert-band-lineup.entity';

describe('IngestionPublicationService', () => {
  let service: IngestionPublicationService;
  let dataSource: jest.Mocked<DataSource>;
  let manager: jest.Mocked<EntityManager>;

  beforeEach(async () => {
    const mockQueryBuilder = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orWhere: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      getMany: jest.fn().mockResolvedValue([]),
      getOne: jest.fn().mockResolvedValue(null),
    };

    const mockRepo = {
      create: jest.fn().mockImplementation((val) => val),
      save: jest.fn().mockImplementation(async (val) => {
        if (Array.isArray(val)) return val;
        return { id: 'new-id', ...val };
      }),
      findOne: jest.fn(),
      createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
    };

    manager = {
      findOne: jest.fn(),
      getRepository: jest.fn().mockReturnValue(mockRepo),
      save: jest.fn().mockImplementation(async (val) => val),
    } as any;

    dataSource = {
      transaction: jest.fn().mockImplementation(async (cb) => cb(manager)),
      getRepository: jest.fn().mockReturnValue(mockRepo),
    } as any;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IngestionPublicationService,
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<IngestionPublicationService>(
      IngestionPublicationService,
    );
  });

  it('should publish candidate in transaction', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-1';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-1';

    manager.findOne.mockResolvedValueOnce(candidate);

    const job = new IngestionJob();
    job.id = 'job-1';
    job.concertUpload = {} as any;
    manager.findOne.mockResolvedValueOnce(job);

    const result = await service.publishCandidate(
      'cand-1',
      {
        title: 'Test',
        date: '2026-01-01',
        time: '20:00',
        bandIds: ['band-1'],
        genreIds: [],
        genre: 'Rock',
        reviewDurationMs: 5000,
      },
      1,
    );

    expect(result.publishedConcertId).toBeDefined();
    expect(candidate.status).toBe('published');
    expect(manager.save).toHaveBeenCalledWith(candidate);
    expect(manager.getRepository(Concert).create).toHaveBeenCalledWith(
      expect.objectContaining({
        startsAt: new Date('2026-01-02T01:00:00.000Z'),
      }),
    );
  });

  it('should return idempotent result if already published', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-1';
    candidate.status = 'published';
    candidate.publishedConcertId = 'existing-concert-id';

    manager.findOne.mockResolvedValueOnce(candidate);

    const result = await service.publishCandidate(
      'cand-1',
      {
        title: 'Test',
        date: '2026-01-01',
        time: '20:00',
        bandIds: [],
        genreIds: [],
        reviewDurationMs: 5000,
      },
      1,
    );

    expect(result.publishedConcertId).toBe('existing-concert-id');
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('should handle duplicate decision: reject', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-1';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-1';

    manager.findOne.mockResolvedValueOnce(candidate);

    const job = new IngestionJob();
    job.id = 'job-1';
    manager.findOne.mockResolvedValueOnce(job);

    const result = await service.handleDuplicateDecision(
      'cand-1',
      {
        decision: 'reject',
        rejectReason: 'duplicate',
        reviewDurationMs: 5000,
      },
      1,
    );

    expect(result.status).toBe('rejected');
    expect(candidate.status).toBe('rejected');
    expect(manager.save).toHaveBeenCalledWith(candidate);
  });

  it('should list candidates with pagination and status filter', async () => {
    const result = await service.listCandidates({
      status: 'pending',
      limit: 10,
      offset: 0,
    });
    expect(result).toEqual({ total: 0, items: [] });
  });

  it('should get candidate details with probable duplicates query and public posterUrl', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-1';
    candidate.provenance = {
      date: { rawValue: '2026-11-07' },
    } as any;
    candidate.ingestionJob = {
      concertUpload: {
        id: 'upload-123',
        originalFilename: 'poster.jpg',
        createdAt: new Date(),
        uploadedByUser: {
          email: 'matt@bowstring.com',
          claimedVenueId: 'bowstring-raleigh',
          venueClaimStatus: 'pending',
          claimedVenue: {
            id: 'bowstring-raleigh',
            name: 'Bowstring Brewyard',
          },
        },
      },
    } as any;

    (
      dataSource.getRepository(IngestionCandidate) as any
    ).findOne.mockResolvedValueOnce(candidate);

    const result = await service.getCandidate('cand-1');
    expect(result.candidate.id).toBe('cand-1');
    expect(result.probableDuplicates).toEqual([]);
    expect(result.upload?.posterUrl).toBe(
      '/ingestion/uploads/upload-123/image',
    );
    expect(result.upload?.uploaderClaimedVenueId).toBe('bowstring-raleigh');
    expect(result.upload?.uploaderClaimedVenueName).toBe('Bowstring Brewyard');
    expect(result.upload?.uploaderVenueClaimStatus).toBe('pending');
  });

  it('should parse HH:mm:ss time strings and resolve venueName and bandNames in transaction', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-2';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-2';

    manager.findOne.mockResolvedValueOnce(candidate);

    const job = new IngestionJob();
    job.id = 'job-2';
    job.concertUpload = {
      city: 'Raleigh',
      state: 'NC',
      genre: 'Indie Rock',
    } as any;
    manager.findOne.mockResolvedValueOnce(job);

    const result = await service.publishCandidate(
      'cand-2',
      {
        title: 'Sylvan Esso Live',
        date: '2026-11-07',
        time: '20:30:00',
        venueName: 'The Pour House',
        bandIds: [],
        bandNames: ['Sylvan Esso', 'Indigo De Souza'],
        genreIds: [],
        genre: 'Electronic',
        reviewDurationMs: 4200,
      },
      1,
    );

    expect(result.publishedConcertId).toBeDefined();
    expect(candidate.status).toBe('published');
  });

  it('should handle duplicate decision: publish_separately without nested transaction deadlock', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-sep';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-sep';

    manager.findOne.mockResolvedValueOnce(candidate);

    const job = new IngestionJob();
    job.id = 'job-sep';
    job.concertUpload = {} as any;
    manager.findOne.mockResolvedValueOnce(job);

    const result = await service.handleDuplicateDecision(
      'cand-sep',
      {
        decision: 'publish_separately',
        publishData: {
          title: 'Late Night Set',
          date: '2026-11-07',
          time: '23:00',
          bandIds: ['band-1'],
          genreIds: [],
          genre: 'Electronic',
          reviewDurationMs: 3100,
        },
        reviewDurationMs: 3100,
      },
      1,
    );

    expect(result.status).toBe('published');
    expect(result.publishedConcertId).toBeDefined();
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('should update ticketUrl and description on duplicate merge when intentionally edited', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-merge-1';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-merge-1';

    const job = new IngestionJob();
    job.id = 'job-merge-1';
    job.concertUpload = {
      ticketUrl: 'https://upload-fallback.example/tix',
    } as any;

    const existingConcert = new Concert();
    existingConcert.id = 'concert-existing';
    existingConcert.title = 'Old Title';
    existingConcert.genre = 'Rock';
    existingConcert.ticketUrl = null;
    existingConcert.description = null;

    manager.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(existingConcert);

    const result = await service.handleDuplicateDecision(
      'cand-merge-1',
      {
        decision: 'merge',
        targetConcertId: 'concert-existing',
        publishData: {
          title: 'Merged Show',
          date: '2026-11-07',
          time: '20:00',
          bandIds: ['band-1'],
          genreIds: [],
          ticketUrl: 'https://etix.com/merged-show',
          description: 'Updated public editorial description',
          notes: 'Doors 19:00 · $15 ADV / $20 DOS',
          reviewDurationMs: 2500,
        },
        reviewDurationMs: 2500,
      },
      1,
    );

    expect(result).toEqual({
      publishedConcertId: 'concert-existing',
      status: 'published',
    });
    expect(existingConcert.ticketUrl).toBe('https://etix.com/merged-show');
    expect(existingConcert.description).toBe(
      'Updated public editorial description',
    );
    expect(job.concertUpload.reviewNotes).toBe(
      'Doors 19:00 · $15 ADV / $20 DOS',
    );
  });

  it('should preserve existing concert ticketUrl and description on duplicate merge when ticketUrl is omitted and only automatic notes are present', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-merge-2';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-merge-2';

    const job = new IngestionJob();
    job.id = 'job-merge-2';
    job.concertUpload = {} as any;

    const existingConcert = new Concert();
    existingConcert.id = 'concert-existing-2';
    existingConcert.title = 'Existing Show';
    existingConcert.genre = 'Jazz';
    existingConcert.ticketUrl = 'https://dice.fm/existing-show';
    existingConcert.description = 'Existing curated description';

    manager.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(existingConcert);

    await service.handleDuplicateDecision(
      'cand-merge-2',
      {
        decision: 'merge',
        targetConcertId: 'concert-existing-2',
        publishData: {
          title: 'Existing Show',
          date: '2026-11-07',
          time: '20:00',
          bandIds: ['band-1'],
          genreIds: [],
          notes: 'Doors 19:00 · $15 ADV',
          reviewDurationMs: 1800,
        },
        reviewDurationMs: 1800,
      },
      1,
    );

    expect(existingConcert.ticketUrl).toBe('https://dice.fm/existing-show');
    expect(existingConcert.description).toBe('Existing curated description');
    expect(job.concertUpload.reviewNotes).toBe('Doors 19:00 · $15 ADV');
  });

  it('should allow explicitly clearing ticketUrl to null on duplicate merge', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-merge-clear-url';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-merge-clear-url';

    const job = new IngestionJob();
    job.id = 'job-merge-clear-url';
    job.concertUpload = {} as any;

    const existingConcert = new Concert();
    existingConcert.id = 'concert-existing-3';
    existingConcert.title = 'Existing Show';
    existingConcert.genre = 'Indie';
    existingConcert.ticketUrl = 'https://dice.fm/existing-show';
    existingConcert.description = 'Existing curated description';

    manager.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(existingConcert);

    await service.handleDuplicateDecision(
      'cand-merge-clear-url',
      {
        decision: 'merge',
        targetConcertId: 'concert-existing-3',
        publishData: {
          title: 'Existing Show',
          date: '2026-11-07',
          time: '20:00',
          bandIds: ['band-1'],
          genreIds: [],
          ticketUrl: null,
          reviewDurationMs: 1800,
        },
        reviewDurationMs: 1800,
      },
      1,
    );

    expect(existingConcert.ticketUrl).toBeNull();
    expect(existingConcert.description).toBe('Existing curated description');
  });

  it('should allow explicitly clearing ticketUrl to null on publish without falling back to upload ticketUrl', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-clear-url';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-clear-url';

    const job = new IngestionJob();
    job.id = 'job-clear-url';
    job.concertUpload = {
      ticketUrl: 'https://bad-submitter-url.example/old',
    } as any;

    manager.findOne.mockResolvedValueOnce(candidate).mockResolvedValueOnce(job);

    await service.publishCandidate(
      'cand-clear-url',
      {
        title: 'Free Show at the Door',
        date: '2026-11-07',
        time: '20:00',
        bandIds: ['band-1'],
        genreIds: [],
        genre: 'Americana',
        ticketUrl: null,
        notes: 'Free · All Ages',
        reviewDurationMs: 2000,
      },
      1,
    );

    expect(manager.getRepository(Concert).create).toHaveBeenCalledWith(
      expect.objectContaining({
        ticketUrl: null,
        genre: 'Americana',
        description: 'Free · All Ages',
      }),
    );
  });

  it('should reject publish when time is missing instead of fabricating 19:00', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-missing-time';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-missing-time';

    const job = new IngestionJob();
    job.id = 'job-missing-time';
    job.concertUpload = {} as any;

    manager.findOne.mockResolvedValueOnce(candidate).mockResolvedValueOnce(job);

    await expect(
      service.publishCandidate(
        'cand-missing-time',
        {
          title: 'Missing Time Show',
          date: '2026-11-07',
          time: '',
          bandIds: ['band-1'],
          genreIds: [],
          genre: 'Rock',
          reviewDurationMs: 1000,
        },
        1,
      ),
    ).rejects.toThrow('Concert date and time are required');
  });

  it('should reject publish when genre is missing without guessing Live Music', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-missing-genre';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-missing-genre';

    const job = new IngestionJob();
    job.id = 'job-missing-genre';
    job.concertUpload = {} as any;

    manager.findOne.mockResolvedValueOnce(candidate).mockResolvedValueOnce(job);

    await expect(
      service.publishCandidate(
        'cand-missing-genre',
        {
          title: 'Missing Genre Show',
          date: '2026-11-07',
          time: '20:00',
          bandIds: ['band-1'],
          genreIds: [],
          reviewDurationMs: 1000,
        },
        1,
      ),
    ).rejects.toThrow('Genre is required. Please select or verify a genre.');
  });

  it('should reject publish when ticketUrl is not a valid HTTP or HTTPS URL', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-invalid-url';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-invalid-url';

    const job = new IngestionJob();
    job.id = 'job-invalid-url';
    job.concertUpload = {} as any;

    manager.findOne.mockResolvedValueOnce(candidate).mockResolvedValueOnce(job);

    await expect(
      service.publishCandidate(
        'cand-invalid-url',
        {
          title: 'Invalid URL Show',
          date: '2026-11-07',
          time: '20:00',
          bandIds: ['band-1'],
          genreIds: [],
          genre: 'Rock',
          ticketUrl: 'call 919-555-1234 for tickets',
          reviewDurationMs: 1000,
        },
        1,
      ),
    ).rejects.toThrow('ticketUrl must be a valid HTTP or HTTPS URL');
  });
});
