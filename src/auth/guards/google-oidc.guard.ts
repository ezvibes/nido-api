import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import {
  type AuthenticatedRequest,
  parseCommaSeparatedEmails,
} from '../interfaces/caller-principal.interface';

@Injectable()
export class GoogleOidcGuard implements CanActivate {
  private readonly logger = new Logger(GoogleOidcGuard.name);
  private readonly oauth2Client: OAuth2Client;

  constructor(private readonly configService: ConfigService) {
    this.oauth2Client = new OAuth2Client();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader =
      typeof request.headers.authorization === 'string'
        ? request.headers.authorization.trim()
        : undefined;
    const bearerMatch = authHeader?.match(/^Bearer\s+(\S+)$/i);

    if (!bearerMatch) {
      this.logger.warn('Missing or invalid Authorization header');
      throw new UnauthorizedException(
        'Missing or invalid Authorization header',
      );
    }

    const token = bearerMatch[1].trim();

    const expectedAudience =
      this.configService.get<string>('INGESTION_WORKER_AUDIENCE')?.trim() ||
      this.configService
        .get<string>('INGESTION_WORKER_URL')
        ?.trim()
        .replace(/\/internal\/.*$/, '');
    const allowedServiceAccounts = parseCommaSeparatedEmails(
      this.configService.get<string>('CLOUD_TASKS_INVOKER_SA'),
      this.configService.get<string>('SCHEDULER_INVOKER_SA'),
    );

    if (!expectedAudience || allowedServiceAccounts.size === 0) {
      this.logger.error(
        'OIDC Guard misconfigured: Missing INGESTION_WORKER_AUDIENCE/INGESTION_WORKER_URL or CLOUD_TASKS_INVOKER_SA',
      );
      throw new ForbiddenException('Guard misconfigured');
    }

    let payload: TokenPayload | undefined;
    try {
      const ticket = await this.oauth2Client.verifyIdToken({
        idToken: token,
        audience: expectedAudience,
      });

      payload = ticket.getPayload();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`OIDC Token verification failed: ${msg}`);
      throw new UnauthorizedException('Invalid or expired OIDC token');
    }

    if (!payload) {
      throw new UnauthorizedException('Invalid token payload');
    }

    const normalizedEmail = payload.email?.trim().toLowerCase();
    if (!normalizedEmail || !allowedServiceAccounts.has(normalizedEmail)) {
      this.logger.warn(
        `Unauthorized service account. Got: ${payload.email ?? 'missing'}`,
      );
      throw new ForbiddenException('Unauthorized service account');
    }

    if (payload.email_verified !== true) {
      this.logger.warn(
        `Email not verified for service account: ${payload.email}`,
      );
      throw new ForbiddenException('Email not verified');
    }

    request.callerPrincipal = {
      type: 'oidc_sa',
      identifier: normalizedEmail,
    };

    return true;
  }
}
