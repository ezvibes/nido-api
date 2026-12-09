import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { AuthenticatedRequest } from '../interfaces/caller-principal.interface';

const DEFAULT_ADMIN_EMAILS = ['ezvibesinc@gmail.com'];

@Injectable()
export class AdminEmailGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user: DecodedIdToken | undefined = request.user;
    const email = user?.email?.trim().toLowerCase();

    if (!email) {
      throw new ForbiddenException('Admin access requires an email.');
    }

    if (user?.email_verified === false) {
      throw new ForbiddenException('Admin access requires a verified email.');
    }

    const configured = this.configService.get<string>('ADMIN_EMAILS');
    const allowedEmails = new Set(
      (configured?.trim()
        ? configured.split(',').map((value) => value.trim().toLowerCase())
        : DEFAULT_ADMIN_EMAILS
      ).filter(Boolean),
    );

    if (!allowedEmails.has(email)) {
      throw new ForbiddenException('Admin access denied.');
    }

    return true;
  }
}
