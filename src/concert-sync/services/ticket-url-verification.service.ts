import { Injectable, Logger } from '@nestjs/common';
import {
  type AddressResolver,
  defaultResolveAddresses,
  validatePublicDestination,
} from '../../common/security/public-url-validator';

export interface TicketUrlVerificationResult {
  isValid: boolean;
  normalizedUrl?: string | null;
  failureReason?: string;
}

@Injectable()
export class TicketUrlVerificationService {
  private readonly logger = new Logger(TicketUrlVerificationService.name);

  /**
   * DNS-pinned verification of ticket URLs to prevent SSRF vulnerabilities.
   * Ensures URL is well-formed, uses http/https, and resolves strictly to public routable IP addresses.
   */
  async verifyTicketUrl(
    rawUrl?: string | null,
    resolveAddresses?: AddressResolver,
  ): Promise<TicketUrlVerificationResult> {
    if (!rawUrl || !rawUrl.trim()) {
      return { isValid: true, normalizedUrl: null };
    }

    const trimmed = rawUrl.trim();
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return {
        isValid: false,
        normalizedUrl: trimmed,
        failureReason: 'Invalid URL syntax',
      };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        isValid: false,
        normalizedUrl: trimmed,
        failureReason: `Disallowed protocol: ${parsed.protocol}`,
      };
    }

    try {
      const result = await validatePublicDestination(trimmed, {
        resolveAddresses: resolveAddresses ?? defaultResolveAddresses,
        upgradeHttpToHttps: false,
      });

      if ('blockReason' in result) {
        this.logger.warn(
          `SSRF check blocked ticket URL "${trimmed}": ${result.blockReason}`,
        );
        return {
          isValid: false,
          normalizedUrl: trimmed,
          failureReason: `SSRF blocked: ${result.blockReason}`,
        };
      }

      return {
        isValid: true,
        normalizedUrl: result.destination.url.toString(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to resolve ticket URL host "${parsed.hostname}": ${message}`,
      );
      return {
        isValid: false,
        normalizedUrl: trimmed,
        failureReason: `DNS resolution error: ${message}`,
      };
    }
  }
}
