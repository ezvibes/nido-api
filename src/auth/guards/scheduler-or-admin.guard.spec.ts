import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth.service';
import type { AuthenticatedRequest } from '../interfaces/caller-principal.interface';
import { SchedulerOrAdminGuard } from './scheduler-or-admin.guard';

const mockOidcVerifyIdToken = jest.fn();

jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: mockOidcVerifyIdToken,
  })),
}));

describe('SchedulerOrAdminGuard', () => {
  let mockFirebaseVerifyIdToken: jest.Mock;
  let configValues: Record<string, string | undefined>;
  let guard: SchedulerOrAdminGuard;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFirebaseVerifyIdToken = jest.fn();
    configValues = {
      NODE_ENV: 'development',
      ADMIN_EMAILS: 'admin@example.com',
      SCHEDULER_OIDC_AUDIENCE: 'https://nido-api.us-east1.run.app',
      SCHEDULER_INVOKER_SA:
        'newsletter-cron-sa@nido-api-9ed65.iam.gserviceaccount.com, ops-cron-sa@nido-api-9ed65.iam.gserviceaccount.com',
      CLOUD_TASKS_INVOKER_SA:
        'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
      INTERNAL_SCHEDULER_SECRET: undefined,
    };

    const mockAuthService = {
      verifyIdToken: mockFirebaseVerifyIdToken,
    } as unknown as AuthService;

    const mockConfigService = {
      get: jest.fn((key: string) => configValues[key]),
    } as unknown as ConfigService;

    guard = new SchedulerOrAdminGuard(mockAuthService, mockConfigService);
  });

  const makeContext = (headers: Record<string, string | undefined> = {}) => {
    const request: Partial<AuthenticatedRequest> = {
      headers,
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { context, request };
  };

  it('authenticates a valid Google OIDC service account token (Path A) and attaches callerPrincipal + isSchedulerRun', async () => {
    mockOidcVerifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({
        email: 'Newsletter-Cron-SA@nido-api-9ed65.iam.gserviceaccount.com',
        email_verified: true,
      }),
    });

    const { context, request } = makeContext({
      authorization: 'Bearer valid-oidc-token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(mockOidcVerifyIdToken).toHaveBeenCalledWith({
      idToken: 'valid-oidc-token',
      audience: 'https://nido-api.us-east1.run.app',
    });
    expect(mockFirebaseVerifyIdToken).not.toHaveBeenCalled();
    expect(request.isSchedulerRun).toBe(true);
    expect(request.callerPrincipal).toEqual({
      type: 'oidc_sa',
      identifier: 'newsletter-cron-sa@nido-api-9ed65.iam.gserviceaccount.com',
    });
  });

  it('also accepts CLOUD_TASKS_INVOKER_SA in the OIDC allowlist', async () => {
    mockOidcVerifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({
        email: 'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
        email_verified: true,
      }),
    });

    const { context, request } = makeContext({
      authorization: 'Bearer worker-oidc-token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.isSchedulerRun).toBe(true);
    expect(request.callerPrincipal).toEqual({
      type: 'oidc_sa',
      identifier: 'cloud-tasks-invoker@nido-api-9ed65.iam.gserviceaccount.com',
    });
  });

  it('rejects a missing Authorization header or missing Bearer token with 401 Unauthorized', async () => {
    const missingHeader = makeContext({});
    await expect(guard.canActivate(missingHeader.context)).rejects.toThrow(
      new UnauthorizedException(
        'Authorization header or configured scheduler credentials are required.',
      ),
    );

    const malformedBearer = makeContext({
      authorization: 'Bearer   ',
    });
    await expect(guard.canActivate(malformedBearer.context)).rejects.toThrow(
      new UnauthorizedException('Bearer token is missing.'),
    );

    const nonBearerScheme = makeContext({
      authorization: 'Basic dXNlcjpwYXNz',
    });
    await expect(guard.canActivate(nonBearerScheme.context)).rejects.toThrow(
      new UnauthorizedException('Bearer token is missing.'),
    );
  });

  it('rejects an expired OIDC token with 401 Unauthorized without leaking internal error details', async () => {
    mockOidcVerifyIdToken.mockRejectedValueOnce(
      new Error('Token used too late, 1700000000 > 1699999000'),
    );
    mockFirebaseVerifyIdToken.mockRejectedValueOnce(
      new Error('Firebase ID token has expired'),
    );

    const { context } = makeContext({
      authorization: 'Bearer expired-oidc-token',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      new UnauthorizedException('Invalid or expired authentication token.'),
    );
  });

  it('rejects a wrong-audience OIDC token with 401 without leaking internal error details', async () => {
    mockOidcVerifyIdToken.mockRejectedValueOnce(
      new Error('Wrong recipient, payload audience != requiredAudience'),
    );
    mockFirebaseVerifyIdToken.mockRejectedValueOnce(
      new Error('Firebase ID token has incorrect "aud" claim'),
    );

    const { context } = makeContext({
      authorization: 'Bearer wrong-audience-oidc-token',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      new UnauthorizedException('Invalid or expired authentication token.'),
    );
  });

  it('rejects a valid Google OIDC token from an unauthorized service account with 403 Forbidden', async () => {
    mockOidcVerifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({
        email: 'attacker-sa@other-project.iam.gserviceaccount.com',
        email_verified: true,
      }),
    });
    mockFirebaseVerifyIdToken.mockRejectedValueOnce(
      new Error('Not a Firebase token'),
    );

    const { context } = makeContext({
      authorization: 'Bearer unauthorized-sa-oidc-token',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      new ForbiddenException('Unauthorized service account.'),
    );
  });

  it('rejects a Google OIDC token when email_verified is false with 403 Forbidden', async () => {
    mockOidcVerifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({
        email: 'newsletter-cron-sa@nido-api-9ed65.iam.gserviceaccount.com',
        email_verified: false,
      }),
    });
    mockFirebaseVerifyIdToken.mockRejectedValueOnce(
      new Error('Not a Firebase token'),
    );

    const { context } = makeContext({
      authorization: 'Bearer unverified-sa-oidc-token',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      new ForbiddenException('Service account email is not verified.'),
    );
  });

  it('falls back to Firebase Admin authentication (Path B) for human admin Bearer tokens', async () => {
    mockOidcVerifyIdToken.mockRejectedValueOnce(
      new Error('Not a Google OIDC SA token for Cloud Run audience'),
    );
    mockFirebaseVerifyIdToken.mockResolvedValueOnce({
      uid: 'firebase-admin-1',
      email: 'Admin@Example.com',
      email_verified: true,
    });

    const { context, request } = makeContext({
      authorization: 'Bearer firebase-admin-token',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.isSchedulerRun).toBeUndefined();
    expect(request.callerPrincipal).toEqual({
      type: 'admin_user',
      identifier: 'admin@example.com',
    });
  });

  it('rejects authenticated non-admin Firebase tokens with 403 Forbidden', async () => {
    mockOidcVerifyIdToken.mockRejectedValueOnce(new Error('Not OIDC'));
    mockFirebaseVerifyIdToken.mockResolvedValueOnce({
      uid: 'firebase-member-1',
      email: 'member@example.com',
      email_verified: true,
    });

    const { context } = makeContext({
      authorization: 'Bearer firebase-member-token',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      new ForbiddenException('Admin access denied.'),
    );
  });

  it('rejects Firebase admin tokens with email_verified === false with 403 Forbidden', async () => {
    mockOidcVerifyIdToken.mockRejectedValueOnce(new Error('Not OIDC'));
    mockFirebaseVerifyIdToken.mockResolvedValueOnce({
      uid: 'firebase-unverified-admin',
      email: 'admin@example.com',
      email_verified: false,
    });

    const { context } = makeContext({
      authorization: 'Bearer firebase-unverified-token',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      new ForbiddenException('Admin access requires a verified email.'),
    );
  });

  it('accepts a valid configured INTERNAL_SCHEDULER_SECRET via timingSafeEqual (Path C)', async () => {
    configValues.INTERNAL_SCHEDULER_SECRET = 'super-random-configured-secret';

    const { context, request } = makeContext({
      'x-scheduler-secret': 'super-random-configured-secret',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.isSchedulerRun).toBe(true);
    expect(request.callerPrincipal).toEqual({
      type: 'scheduler_secret',
      identifier: 'legacy-scheduler-secret',
    });
  });

  it('rejects wrong-length and invalid x-scheduler-secret headers safely with 401', async () => {
    configValues.INTERNAL_SCHEDULER_SECRET = 'super-random-configured-secret';

    const shortAttempt = makeContext({
      'x-scheduler-secret': 'short',
    });
    await expect(guard.canActivate(shortAttempt.context)).rejects.toThrow(
      UnauthorizedException,
    );

    const sameLengthWrongAttempt = makeContext({
      'x-scheduler-secret': 'super-random-configured-secreX',
    });
    await expect(
      guard.canActivate(sameLengthWrongAttempt.context),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('never falls back to hardcoded nido-agent-frankfurt-secret even when NODE_ENV=development', async () => {
    configValues.NODE_ENV = 'development';
    configValues.INTERNAL_SCHEDULER_SECRET = undefined;

    const { context } = makeContext({
      'x-scheduler-secret': 'nido-agent-frankfurt-secret',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );

    const internalHeaderAttempt = makeContext({
      'x-internal-secret': 'nido-agent-frankfurt-secret',
    });
    await expect(
      guard.canActivate(internalHeaderAttempt.context),
    ).rejects.toThrow(UnauthorizedException);
  });
});
