import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { PassThrough } from 'stream';
import request = require('supertest');
import { DataSource } from 'typeorm';
import { BandService } from '../apis/bands/band.service';
import {
  Concert,
  ConcertCatalogStatus,
} from '../apis/concerts/entities/concert.entity';
import { UserService } from '../apis/users/user.service';
import { VenueService } from '../apis/venues/venue.service';
import { AuthService } from '../auth/auth.service';
import { FirebaseAuthGuard } from '../auth/firebase-auth/firebase-auth.guard';
import { OptionalFirebaseAuthGuard } from '../auth/firebase-auth/optional-firebase-auth.guard';
import { ConcertUpload } from './entities/concert-upload.entity';
import { IngestionJob } from './entities/ingestion-job.entity';
import { IngestionController } from './ingestion.controller';
import { IngestionService } from './ingestion.service';
import { GeminiExtractionAdapter } from './services/extraction/gemini-extraction.adapter';
import { IngestionStateMachineService } from './services/ingestion-state-machine.service';
import { IngestionTasksDispatcherService } from './services/ingestion-tasks-dispatcher.service';

describe('IngestionController HTTP media security contract', () => {
  let app: INestApplication;
  let ingestionService: IngestionService;

  const concertUploadRepository = {
    findOne: jest.fn(),
  };

  const authService = {
    verifyIdToken: jest.fn(),
  };

  const mockGcsStream = (payload = 'synthetic-poster-bytes') => {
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
    (ingestionService as any).storage = {
      bucket: jest.fn().mockReturnValue(bucketMock),
    };
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [IngestionController],
      providers: [
        IngestionService,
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
          useValue: {},
        },
        {
          provide: getRepositoryToken(Concert),
          useValue: {},
        },
        { provide: VenueService, useValue: {} },
        { provide: BandService, useValue: {} },
        { provide: IngestionStateMachineService, useValue: {} },
        { provide: IngestionTasksDispatcherService, useValue: {} },
        { provide: GeminiExtractionAdapter, useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: UserService, useValue: { syncFromToken: jest.fn() } },
        { provide: AuthService, useValue: authService },
        FirebaseAuthGuard,
        OptionalFirebaseAuthGuard,
      ],
    }).compile();

    app = module.createNestApplication();
    await app.init();
    ingestionService = module.get(IngestionService);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authService.verifyIdToken.mockImplementation(async (token: string) => {
      if (token === 'token-owner') {
        return {
          uid: 'owner-uid',
          email: 'owner@example.com',
          email_verified: true,
        };
      }
      if (token === 'token-other') {
        return {
          uid: 'other-uid',
          email: 'other@example.com',
          email_verified: true,
        };
      }
      if (token === 'token-admin') {
        return {
          uid: 'admin-uid',
          email: 'admin@example.com',
          email_verified: true,
        };
      }
      throw new Error('Invalid token');
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 for anonymous access to an upload linked to an active, admin-approved concert', async () => {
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
    mockGcsStream('approved-bytes');

    const res = await request(app.getHttpServer())
      .get('/ingestion/uploads/upload-approved/image')
      .expect(200);

    expect(res.headers['content-type']).toContain('image/jpeg');
    expect(res.headers['content-disposition']).toBe(
      'inline; filename="approved-poster.jpg"',
    );
    expect(res.headers['cache-control']).toBe('private, max-age=60');
    expect(res.body).toEqual(Buffer.from('approved-bytes'));
  });

  it.each([
    [
      'pending upload',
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
      'failed/unapproved linked concert',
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
      'unlinked upload with non-active concert',
      {
        reviewStatus: 'approved',
        concertId: 'concert-3',
        concert: {
          id: 'concert-3',
          catalogStatus: ConcertCatalogStatus.ARCHIVED,
          isAdminApproved: true,
        },
      },
    ],
  ])('returns 401 for anonymous access to %s', async (_label, overrides) => {
    concertUploadRepository.findOne.mockResolvedValue({
      id: 'upload-private',
      bucket: 'test-bucket',
      objectName: 'ingestion/uploads/private.jpg',
      mimeType: 'image/jpeg',
      originalFilename: 'private.jpg',
      uploadedByUid: 'owner-uid',
      ...overrides,
    });

    await request(app.getHttpServer())
      .get('/ingestion/uploads/upload-private/image')
      .expect(401);
  });

  it('returns 403 when a different non-admin user requests a pending/private upload', async () => {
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

    await request(app.getHttpServer())
      .get('/ingestion/uploads/upload-private/image')
      .set('Authorization', 'Bearer token-other')
      .expect(403);
  });

  it('returns 200 when the original submitter requests their own pending or rejected upload', async () => {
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
    mockGcsStream('owner-bytes');

    const res = await request(app.getHttpServer())
      .get('/ingestion/uploads/upload-owner/image')
      .set('Authorization', 'Bearer token-owner')
      .expect(200);

    expect(res.headers['content-type']).toContain('image/png');
    expect(res.body).toEqual(Buffer.from('owner-bytes'));
  });

  it('returns 200 when an admin requests a pending, rejected, or failed upload', async () => {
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
    mockGcsStream('admin-bytes');

    const res = await request(app.getHttpServer())
      .get('/ingestion/uploads/upload-admin/image')
      .set('Authorization', 'Bearer token-admin')
      .expect(200);

    expect(res.headers['content-type']).toContain('image/webp');
    expect(res.body).toEqual(Buffer.from('admin-bytes'));
  });

  it('returns 404 when the upload does not exist', async () => {
    concertUploadRepository.findOne.mockResolvedValue(null);

    await request(app.getHttpServer())
      .get('/ingestion/uploads/missing-id/image')
      .expect(404);
  });
});
