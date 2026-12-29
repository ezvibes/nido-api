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

  it('should reject replacing or clearing an existing ticketUrl on duplicate merge without explicit confirmation', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-merge-unconfirmed-url';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-merge-unconfirmed-url';

    const job = new IngestionJob();
    job.id = 'job-merge-unconfirmed-url';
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

    await expect(
      service.handleDuplicateDecision(
        'cand-merge-unconfirmed-url',
        {
          decision: 'merge',
          targetConcertId: 'concert-existing-3',
          publishData: {
            title: 'Existing Show',
            date: '2026-11-07',
            time: '20:00',
            bandIds: ['band-1'],
            genreIds: [],
            ticketUrl: 'https://etix.com/conflicting-url',
            reviewDurationMs: 1800,
          },
          reviewDurationMs: 1800,
        },
        1,
      ),
    ).rejects.toThrow(
      'Explicit confirmation is required to replace an existing concert ticket URL during merge.',
    );

    manager.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(existingConcert);

    await expect(
      service.handleDuplicateDecision(
        'cand-merge-unconfirmed-url',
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
      ),
    ).rejects.toThrow(
      'Explicit confirmation is required to remove an existing concert ticket URL during merge.',
    );
  });

  it('should allow explicitly clearing or replacing ticketUrl on duplicate merge when confirmTicketUrlOverwrite is true', async () => {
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
          confirmTicketUrlOverwrite: true,
          description: 'Updated public description',
          notes: 'Private admin merge note',
          reviewDurationMs: 1800,
        },
        reviewDurationMs: 1800,
      },
      1,
    );

    expect(existingConcert.ticketUrl).toBeNull();
    expect(existingConcert.description).toBe('Updated public description');
    expect(job.concertUpload.reviewNotes).toBe('Private admin merge note');
  });

  it('should preserve existing curated multi-band lineup and roles during duplicate merge when lineup is unchanged', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-merge-lineup';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-merge-lineup';

    const job = new IngestionJob();
    job.id = 'job-merge-lineup';
    job.concertUpload = {} as any;

    const existingConcert = new Concert();
    existingConcert.id = 'concert-existing-lineup';
    existingConcert.title = 'Curated Multi-Band Show';
    existingConcert.genre = 'Jazz';
    existingConcert.ticketUrl = 'https://dice.fm/existing-show';
    existingConcert.lineup = [
      {
        bandId: 'band-1',
        performanceOrder: 0,
        performanceRole: 'headliner',
      } as any,
      {
        bandId: 'band-2',
        performanceOrder: 1,
        performanceRole: 'support',
      } as any,
    ];

    const lineupRepo = {
      delete: jest.fn(),
      create: jest.fn((x) => x),
      save: jest.fn(),
    };
    const origGetRepository = manager.getRepository.getMockImplementation();
    manager.getRepository.mockImplementation(((entity: any) => {
      if (entity?.name === 'ConcertBandLineup') {
        return lineupRepo;
      }
      return origGetRepository ? origGetRepository(entity) : ({} as any);
    }) as any);

    manager.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(existingConcert);

    await service.handleDuplicateDecision(
      'cand-merge-lineup',
      {
        decision: 'merge',
        targetConcertId: 'concert-existing-lineup',
        publishData: {
          title: 'Curated Multi-Band Show',
          bandIds: ['band-1', 'band-2'],
          genreIds: [],
          reviewDurationMs: 1200,
        },
        reviewDurationMs: 1200,
      },
      1,
    );

    expect(lineupRepo.delete).not.toHaveBeenCalled();
    expect(lineupRepo.save).not.toHaveBeenCalled();
  });

  it('should allow explicitly clearing ticketUrl to null on publish without falling back to upload ticketUrl and keep private notes out of public description', async () => {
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
        description: 'Free · All Ages',
        notes: 'Private admin note that must never leak',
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
    expect(job.concertUpload.reviewNotes).toBe(
      'Private admin note that must never leak',
    );
  });

  it('should never populate concert.description from private notes and should ignore invalid non-URL fallback upload ticketUrl', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-private-notes';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-private-notes';

    const job = new IngestionJob();
    job.id = 'job-private-notes';
    job.concertUpload = {
      ticketUrl: 'Free at the door - no link',
    } as any;

    manager.findOne.mockResolvedValueOnce(candidate).mockResolvedValueOnce(job);

    await service.publishCandidate(
      'cand-private-notes',
      {
        title: 'Free Courtyard Show',
        date: '2026-07-10',
        time: '20:00',
        bandIds: ['band-1'],
        genreIds: [],
        genre: 'Jazz',
        notes: 'Verified poster with venue manager privately',
        reviewDurationMs: 1500,
      },
      1,
    );

    expect(manager.getRepository(Concert).create).toHaveBeenCalledWith(
      expect.objectContaining({
        description: null,
        ticketUrl: null,
        startsAt: new Date('2026-07-11T00:00:00.000Z'), // 20:00 EDT = 00:00Z next day
      }),
    );
    expect(job.concertUpload.reviewNotes).toBe(
      'Verified poster with venue manager privately',
    );
  });

  it('should reject nonexistent DST spring-forward Eastern timestamps and invalid calendar dates', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-bad-dst';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-bad-dst';

    const job = new IngestionJob();
    job.id = 'job-bad-dst';
    job.concertUpload = {} as any;

    manager.findOne.mockResolvedValueOnce(candidate).mockResolvedValueOnce(job);

    await expect(
      service.publishCandidate(
        'cand-bad-dst',
        {
          title: 'Spring Forward Gap Show',
          date: '2026-03-08',
          time: '02:30',
          bandIds: ['band-1'],
          genreIds: [],
          genre: 'Rock',
          reviewDurationMs: 1000,
        },
        1,
      ),
    ).rejects.toThrow('Invalid or nonexistent Eastern concert date/time');

    manager.findOne.mockResolvedValueOnce(candidate).mockResolvedValueOnce(job);

    await expect(
      service.publishCandidate(
        'cand-bad-dst',
        {
          title: 'Invalid Calendar Date Show',
          date: '2027-02-30',
          time: '20:00',
          bandIds: ['band-1'],
          genreIds: [],
          genre: 'Rock',
          reviewDurationMs: 1000,
        },
        1,
      ),
    ).rejects.toThrow('Invalid or nonexistent Eastern concert date/time');
  });

  it('should reject publish when time is missing (even if doorsTime exists in provenance) instead of fabricating 19:00', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-missing-time';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-missing-time';
    candidate.provenance = {
      doorsTime: { rawValue: '19:00', confidence: 0.9 },
    };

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

  it('should atomically synchronize ConcertUpload status, concertId, reviewer metadata, and preserve existing reviewNotes when notes omitted on publishCandidate', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-sync-publish';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-sync-publish';

    const concertUpload = {
      id: 'upload-sync-1',
      reviewStatus: 'submitted',
      reviewNotes: 'Existing prior admin note',
      concertId: null,
    } as any;

    const job = new IngestionJob();
    job.id = 'job-sync-publish';
    job.concertUploadId = 'upload-sync-1';
    // Simulate relation not preloaded to verify fallback resolution via concertUploadId
    job.concertUpload = undefined as any;

    manager.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(concertUpload);

    const result = await service.publishCandidate(
      'cand-sync-publish',
      {
        title: 'Dr. Bacon Live',
        date: '2026-04-24',
        time: '23:00',
        bandIds: ['band-1'],
        genreIds: [],
        genre: 'Funk',
        description: 'Late night funk set at The Pour House',
        reviewDurationMs: 3200,
      },
      42,
    );

    expect(result.publishedConcertId).toBe('new-id');
    expect(concertUpload.reviewStatus).toBe('approved');
    expect(concertUpload.concertId).toBe('new-id');
    expect(concertUpload.reviewedByUserId).toBe(42);
    expect(concertUpload.reviewedAt).toBeInstanceOf(Date);
    expect(concertUpload.reviewNotes).toBe('Existing prior admin note');
    expect(manager.save).toHaveBeenCalledWith(concertUpload);
  });

  it('should atomically synchronize ConcertUpload status, concertId, and review metadata on handleDuplicateDecision merge', async () => {
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-sync-merge';
    candidate.status = 'pending';
    candidate.ingestionJobId = 'job-sync-merge';

    const concertUpload = {
      id: 'upload-sync-merge',
      reviewStatus: 'submitted',
      reviewNotes: 'Pre-existing note',
      concertId: null,
    } as any;

    const job = new IngestionJob();
    job.id = 'job-sync-merge';
    job.concertUpload = concertUpload;

    const existingConcert = new Concert();
    existingConcert.id = 'concert-target-1';
    existingConcert.title = 'Dr. Bacon';
    existingConcert.genre = 'Funk';

    manager.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(job)
      .mockResolvedValueOnce(existingConcert);

    const result = await service.handleDuplicateDecision(
      'cand-sync-merge',
      {
        decision: 'merge',
        targetConcertId: 'concert-target-1',
        publishData: {
          title: 'Dr. Bacon Late Show',
          date: '2026-04-24',
          time: '23:00',
          bandIds: ['band-1'],
          genreIds: [],
          genre: 'Funk',
          notes: 'Merged verified poster',
          reviewDurationMs: 2100,
        },
        reviewDurationMs: 2100,
      },
      99,
    );

    expect(result).toEqual({
      publishedConcertId: 'concert-target-1',
      status: 'published',
    });
    expect(concertUpload.reviewStatus).toBe('approved');
    expect(concertUpload.concertId).toBe('concert-target-1');
    expect(concertUpload.reviewedByUserId).toBe(99);
    expect(concertUpload.reviewedAt).toBeInstanceOf(Date);
    expect(concertUpload.reviewNotes).toBe('Merged verified poster');
    expect(manager.save).toHaveBeenCalledWith(concertUpload);
  });

  it('should return publishedConcert details and exclude publishedConcertId from probableDuplicates on getCandidate for published candidates', async () => {
    const publishedConcertId = 'f3974f5a-0069-46a4-81e1-fd90dd6e95f9';
    const candidate = new IngestionCandidate();
    candidate.id = 'cand-published-bacon';
    candidate.status = 'published';
    candidate.publishedConcertId = publishedConcertId;
    candidate.provenance = {
      title: { rawValue: 'Dr Bacon Raw OCR Title' },
      date: { rawValue: '2026-04-24' },
      time: { rawValue: '21:00' },
      venueExtracted: { rawValue: 'The Pour House Music Hall' },
      reviewAudit: {
        decision: 'publish',
        reviewNotes: 'Private canary audit note',
      },
    } as any;
    candidate.ingestionJob = {
      concertUpload: {
        id: 'upload-bacon-1',
        originalFilename: 'bacon1.jpg',
        reviewStatus: 'approved',
        concertId: publishedConcertId,
        createdAt: new Date('2026-04-20T12:00:00.000Z'),
      },
    } as any;

    const linkedConcert = {
      id: publishedConcertId,
      slug: 'dr-bacon-2026-04-24',
      title: 'Dr. Bacon',
      genre: 'Funk',
      startsAt: new Date('2026-04-25T03:00:00.000Z'), // 11:00 PM EDT on 2026-04-24
      venueId: 'venue-pour-house',
      venue: { id: 'venue-pour-house', name: 'The Pour House Music Hall' },
      ticketUrl: 'https://etix.com/dr-bacon',
      description: 'Late night funk celebration in Raleigh.',
      isAdminApproved: true,
      lineup: [
        {
          bandId: 'band-support',
          performanceOrder: 1,
          performanceRole: PerformanceRole.SUPPORT,
          band: { id: 'band-support', name: 'The Groove Collective' },
        },
        {
          bandId: 'band-headliner',
          performanceOrder: 0,
          performanceRole: PerformanceRole.HEADLINER,
          band: { id: 'band-headliner', name: 'Dr. Bacon' },
        },
      ],
    } as any;

    const repo = dataSource.getRepository(IngestionCandidate) as any;
    repo.findOne
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(linkedConcert);

    const result = await service.getCandidate('cand-published-bacon');

    expect(result.probableDuplicates).toEqual([]);
    expect(result.publishedConcert).toEqual({
      id: publishedConcertId,
      slug: 'dr-bacon-2026-04-24',
      title: 'Dr. Bacon',
      genre: 'Funk',
      startsAt: '2026-04-25T03:00:00.000Z',
      venueId: 'venue-pour-house',
      venueName: 'The Pour House Music Hall',
      ticketUrl: 'https://etix.com/dr-bacon',
      description: 'Late night funk celebration in Raleigh.',
      lineupNames: ['Dr. Bacon', 'The Groove Collective'],
      lineup: [
        {
          bandId: 'band-headliner',
          bandName: 'Dr. Bacon',
          performanceOrder: 0,
          performanceRole: PerformanceRole.HEADLINER,
        },
        {
          bandId: 'band-support',
          bandName: 'The Groove Collective',
          performanceOrder: 1,
          performanceRole: PerformanceRole.SUPPORT,
        },
      ],
      isAdminApproved: true,
    });
    // Raw OCR provenance must remain untouched
    expect(result.candidate.provenance?.title?.rawValue).toBe(
      'Dr Bacon Raw OCR Title',
    );
    expect(result.candidate.provenance?.time?.rawValue).toBe('21:00');
  });

  it('should throw 409 Conflict when an already-published candidate is submitted to handleDuplicateDecision and when a rejected candidate is submitted to publishCandidate', async () => {
    const publishedCandidate = new IngestionCandidate();
    publishedCandidate.id = 'cand-already-published';
    publishedCandidate.status = 'published';
    publishedCandidate.publishedConcertId = 'concert-existing-99';

    manager.findOne.mockResolvedValueOnce(publishedCandidate);

    await expect(
      service.handleDuplicateDecision(
        'cand-already-published',
        {
          decision: 'merge',
          targetConcertId: 'concert-existing-99',
          reviewDurationMs: 500,
        },
        1,
      ),
    ).rejects.toThrow(ConflictException);

    const rejectedCandidate = new IngestionCandidate();
    rejectedCandidate.id = 'cand-already-rejected';
    rejectedCandidate.status = 'rejected';

    manager.findOne.mockResolvedValueOnce(rejectedCandidate);

    await expect(
      service.publishCandidate(
        'cand-already-rejected',
        {
          title: 'Cannot Republish',
          date: '2026-11-07',
          time: '20:00',
          bandIds: [],
          genreIds: [],
          genre: 'Rock',
          reviewDurationMs: 500,
        },
        1,
      ),
    ).rejects.toThrow(ConflictException);
  });
});
