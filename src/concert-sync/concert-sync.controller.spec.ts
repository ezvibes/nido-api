import { INestApplication, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { UserService } from '../apis/users/user.service';
import { AuthService } from '../auth/auth.service';
import { FirebaseAuthGuard } from '../auth/firebase-auth/firebase-auth.guard';
import { AdminEmailGuard } from '../auth/guards/admin-email.guard';
import { ConcertSyncController } from './concert-sync.controller';
import { ConcertSyncService } from './concert-sync.service';

describe('ConcertSyncController HTTP auth boundary', () => {
  let app: INestApplication;
  const concertSyncService = {
    createJobForOwner: jest.fn(),
    listJobsForOwner: jest.fn(),
    getJobForOwner: jest.fn(),
  };
  const userService = {
    syncFromToken: jest.fn(),
  };
  const authService = {
    verifyIdToken: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ConcertSyncController],
      providers: [
        { provide: ConcertSyncService, useValue: concertSyncService },
        { provide: UserService, useValue: userService },
        { provide: AuthService, useValue: authService },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'ADMIN_EMAILS' ? 'admin@example.com' : undefined,
            ),
          },
        },
        FirebaseAuthGuard,
        AdminEmailGuard,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authService.verifyIdToken.mockImplementation((token: string) => {
      if (token === 'admin-token') {
        return Promise.resolve({
          uid: 'admin-uid',
          email: 'admin@example.com',
          email_verified: true,
        });
      }
      if (token === 'unverified-admin-token') {
        return Promise.resolve({
          uid: 'admin-uid',
          email: 'admin@example.com',
          email_verified: false,
        });
      }
      return Promise.resolve({
        uid: 'member-uid',
        email: 'member@example.com',
        email_verified: true,
      });
    });
    userService.syncFromToken.mockResolvedValue({
      id: 1,
      email: 'admin@example.com',
    });
    concertSyncService.createJobForOwner.mockResolvedValue({
      id: 'job-1',
      status: 'queued',
    });
    concertSyncService.listJobsForOwner.mockResolvedValue({
      items: [],
      total: 0,
    });
    concertSyncService.getJobForOwner.mockResolvedValue({
      id: 'job-1',
      status: 'completed',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('decorates ConcertSyncController with FirebaseAuthGuard and AdminEmailGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      ConcertSyncController,
    ) as unknown[];
    expect(guards).toEqual([FirebaseAuthGuard, AdminEmailGuard]);
  });

  it('rejects unauthenticated requests with 401 across all /concert-sync endpoints', async () => {
    await request(app.getHttpServer())
      .post('/concert-sync/jobs')
      .send({ dryRun: true })
      .expect(401);
    await request(app.getHttpServer()).get('/concert-sync/jobs').expect(401);
    await request(app.getHttpServer())
      .get('/concert-sync/jobs/job-1')
      .expect(401);

    expect(concertSyncService.createJobForOwner).not.toHaveBeenCalled();
    expect(concertSyncService.listJobsForOwner).not.toHaveBeenCalled();
    expect(concertSyncService.getJobForOwner).not.toHaveBeenCalled();
  });

  it('rejects non-admin Firebase tokens with 403 Forbidden on POST /jobs, GET /jobs, and GET /jobs/:id', async () => {
    await request(app.getHttpServer())
      .post('/concert-sync/jobs')
      .set('Authorization', 'Bearer member-token')
      .send({ dryRun: true })
      .expect(403);

    await request(app.getHttpServer())
      .get('/concert-sync/jobs')
      .set('Authorization', 'Bearer member-token')
      .expect(403);

    await request(app.getHttpServer())
      .get('/concert-sync/jobs/job-1')
      .set('Authorization', 'Bearer member-token')
      .expect(403);

    expect(concertSyncService.createJobForOwner).not.toHaveBeenCalled();
    expect(concertSyncService.listJobsForOwner).not.toHaveBeenCalled();
    expect(concertSyncService.getJobForOwner).not.toHaveBeenCalled();
  });

  it('rejects admin email tokens with email_verified === false with 403 Forbidden', async () => {
    await request(app.getHttpServer())
      .post('/concert-sync/jobs')
      .set('Authorization', 'Bearer unverified-admin-token')
      .send({ dryRun: true })
      .expect(403);

    expect(concertSyncService.createJobForOwner).not.toHaveBeenCalled();
  });

  it('allows verified admin tokens on POST /jobs, GET /jobs, and GET /jobs/:id', async () => {
    await request(app.getHttpServer())
      .post('/concert-sync/jobs')
      .set('Authorization', 'Bearer admin-token')
      .send({ dryRun: true })
      .expect(201);

    await request(app.getHttpServer())
      .get('/concert-sync/jobs')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    await request(app.getHttpServer())
      .get('/concert-sync/jobs/job-1')
      .set('Authorization', 'Bearer admin-token')
      .expect(200);

    expect(concertSyncService.createJobForOwner).toHaveBeenCalledTimes(1);
    expect(concertSyncService.listJobsForOwner).toHaveBeenCalledTimes(1);
    expect(concertSyncService.getJobForOwner).toHaveBeenCalledTimes(1);
  });
});
