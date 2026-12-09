import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { AuthService } from '../auth.service';
import { AdminEmailGuard } from './admin-email.guard';
import {
  type AuthenticatedRequest,
  parseCommaSeparatedEmails,
} from '../interfaces/caller-principal.interface';

@Injectable()
export class SchedulerOrAdminGuard implements CanActivate {
  private readonly logger = new Logger(SchedulerOrAdminGuard.name);
  private readonly adminEmailGuard: AdminEmailGuard;
  private readonly oauth2Client: OAuth2Client;

  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {
    this.adminEmailGuard = new AdminEmailGuard(configService);
    this.oauth2Client = new OAuth2Client();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization =
      typeof request.headers.authorization === 'string'
        ? request.headers.authorization.trim()
        : undefined;

    if (authorization) {
      return this.authenticateBearerToken(context, request, authorization);
    }

    return this.authenticateLegacySchedulerSecret(request);
  }

  private async authenticateBearerToken(
    context: ExecutionContext,
    request: AuthenticatedRequest,
    authorization: string,
  ): Promise<boolean> {
    const bearerMatch = authorization.match(/^Bearer\s+(\S+)$/i);
    if (!bearerMatch) {
      throw new UnauthorizedException('Bearer token is missing.');
    }
    const token = bearerMatch[1].trim();

    // Path A: Google OIDC Service Account Bearer Token (#105 primary path)
    let oidcForbiddenError: ForbiddenException | null = null;
    const oidcAudience = this.resolveOidcAudience();
    const allowedServiceAccounts = parseCommaSeparatedEmails(
      this.configService.get<string>('SCHEDULER_INVOKER_SA'),
      this.configService.get<string>('CLOUD_TASKS_INVOKER_SA'),
    );

    if (oidcAudience && allowedServiceAccounts.size > 0) {
      try {
        const ticket = await this.oauth2Client.verifyIdToken({
          idToken: token,
          audience: oidcAudience,
        });
        const payload = ticket.getPayload();
        if (payload) {
          const email = payload.email?.trim().toLowerCase();
          if (email && allowedServiceAccounts.has(email)) {
            if (payload.email_verified !== true) {
              oidcForbiddenError = new ForbiddenException(
                'Service account email is not verified.',
              );
            } else {
              request.isSchedulerRun = true;
              request.callerPrincipal = {
                type: 'oidc_sa',
                identifier: email,
              };
              return true;
            }
          } else {
            this.logger.warn(
              `Rejected unauthorized OIDC service account: ${payload.email ?? 'missing'}`,
            );
            oidcForbiddenError = new ForbiddenException(
              'Unauthorized service account.',
            );
          }
        }
      } catch {
        // Token may be a human Firebase ID token; fall through to Path B.
      }
    }

    // Path B: Human Firebase Admin Bearer Token Fallback
    try {
      const decodedToken = await this.authService.verifyIdToken(token);
      request.user = decodedToken;

      const isAdmin = this.adminEmailGuard.canActivate(context);
      if (!isAdmin) {
        throw new ForbiddenException(
          'User is authenticated but not authorized as an admin.',
        );
      }

      request.callerPrincipal = {
        type: 'admin_user',
        identifier: decodedToken.email!.trim().toLowerCase(),
      };
      return true;
    } catch (err) {
      if (err instanceof ForbiddenException) {
        throw err;
      }
      if (oidcForbiddenError) {
        throw oidcForbiddenError;
      }
      throw new UnauthorizedException(
        'Invalid or expired authentication token.',
      );
    }
  }

  private authenticateLegacySchedulerSecret(
    request: AuthenticatedRequest,
  ): boolean {
    // Path C: Transition INTERNAL_SCHEDULER_SECRET Header Fallback (until #245 cutover)
    const configuredSecret = this.configService
      .get<string>('INTERNAL_SCHEDULER_SECRET')
      ?.trim();
    const rawHeader =
      request.headers['x-scheduler-secret'] ??
      request.headers['X-Scheduler-Secret'] ??
      request.headers['x-internal-secret'] ??
      request.headers['X-Internal-Secret'];
    const schedulerSecretHeader = Array.isArray(rawHeader)
      ? rawHeader[0]?.trim()
      : typeof rawHeader === 'string'
        ? rawHeader.trim()
        : undefined;

    if (configuredSecret && schedulerSecretHeader) {
      const expectedBuffer = Buffer.from(configuredSecret, 'utf8');
      const providedBuffer = Buffer.from(schedulerSecretHeader, 'utf8');

      if (
        expectedBuffer.byteLength === providedBuffer.byteLength &&
        timingSafeEqual(expectedBuffer, providedBuffer)
      ) {
        request.isSchedulerRun = true;
        request.callerPrincipal = {
          type: 'scheduler_secret',
          identifier: 'legacy-scheduler-secret',
        };
        return true;
      }

      throw new UnauthorizedException('Invalid scheduler secret.');
    }

    throw new UnauthorizedException(
      'Authorization header or configured scheduler credentials are required.',
    );
  }

  private resolveOidcAudience(): string | undefined {
    return (
      this.configService.get<string>('SCHEDULER_OIDC_AUDIENCE')?.trim() ||
      this.configService.get<string>('CLOUD_RUN_SERVICE_URL')?.trim() ||
      undefined
    );
  }
}
