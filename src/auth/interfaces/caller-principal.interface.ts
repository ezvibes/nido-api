import type { Request } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';

export type CallerPrincipalType = 'oidc_sa' | 'admin_user' | 'scheduler_secret';

export interface CallerPrincipal {
  type: CallerPrincipalType;
  identifier: string;
}

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
  isSchedulerRun?: boolean;
  callerPrincipal?: CallerPrincipal;
}

export function parseCommaSeparatedEmails(
  ...rawValues: Array<string | undefined | null>
): Set<string> {
  const emails = new Set<string>();
  for (const raw of rawValues) {
    if (!raw) continue;
    for (const entry of raw.split(',')) {
      const normalized = entry.trim().toLowerCase();
      if (normalized.length > 0) {
        emails.add(normalized);
      }
    }
  }
  return emails;
}
