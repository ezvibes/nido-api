import { Injectable } from '@nestjs/common';
import { request as requestHttp } from 'node:http';
import { request as requestHttps } from 'node:https';
import { isIP, LookupFunction } from 'node:net';
import {
  defaultResolveAddresses,
  type PublicDestination,
  validatePublicDestination,
} from '../common/security/public-url-validator';
import { MAX_TICKET_URLS_PER_CHECK } from './newsletter.constants';

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 5_000;

export type TicketUrlVerificationStatus =
  | 'reachable'
  | 'unreachable'
  | 'blocked'
  | 'indeterminate';

export interface TicketUrlVerificationResult {
  url: string;
  finalUrl?: string;
  status: TicketUrlVerificationStatus;
  statusCode?: number;
  method?: 'HEAD' | 'GET';
  reason?: string;
}

interface TicketHttpResponse {
  status: number;
  location?: string;
}

@Injectable()
export class TicketUrlVerificationService {
  async verifyUrls(urls: string[]): Promise<TicketUrlVerificationResult[]> {
    if (urls.length === 0 || urls.length > MAX_TICKET_URLS_PER_CHECK) {
      throw new RangeError(
        `Ticket URL verification requires between 1 and ${MAX_TICKET_URLS_PER_CHECK} URLs.`,
      );
    }
    return Promise.all(urls.map((url) => this.verifyUrl(url)));
  }

  private async verifyUrl(url: string): Promise<TicketUrlVerificationResult> {
    try {
      return await this.requestWithRedirects(url, 'HEAD');
    } catch (error) {
      return {
        url,
        status: 'indeterminate',
        reason: this.describeRequestFailure(error),
      };
    }
  }

  private async requestWithRedirects(
    originalUrl: string,
    method: 'HEAD' | 'GET',
  ): Promise<TicketUrlVerificationResult> {
    let currentUrl = originalUrl;

    for (
      let redirectCount = 0;
      redirectCount <= MAX_REDIRECTS;
      redirectCount += 1
    ) {
      const validation = await validatePublicDestination(currentUrl, {
        resolveAddresses: (hostname) => this.resolveAddresses(hostname),
      });
      if ('blockReason' in validation) {
        return {
          url: originalUrl,
          finalUrl: currentUrl === originalUrl ? undefined : currentUrl,
          status: 'blocked',
          reason: validation.blockReason,
        };
      }

      const response = await this.performPinnedRequest(
        validation.destination,
        method,
      );

      if (response.status >= 300 && response.status < 400) {
        if (!response.location) {
          return {
            url: originalUrl,
            finalUrl: currentUrl === originalUrl ? undefined : currentUrl,
            status: 'indeterminate',
            statusCode: response.status,
            method,
            reason: 'Redirect response did not include a location.',
          };
        }
        if (redirectCount === MAX_REDIRECTS) {
          return {
            url: originalUrl,
            finalUrl: currentUrl,
            status: 'indeterminate',
            statusCode: response.status,
            method,
            reason: 'Redirect limit exceeded.',
          };
        }
        currentUrl = new URL(response.location, currentUrl).toString();
        continue;
      }

      if (method === 'HEAD' && [403, 405, 501].includes(response.status)) {
        return this.requestWithRedirects(originalUrl, 'GET');
      }

      return {
        url: originalUrl,
        finalUrl: currentUrl === originalUrl ? undefined : currentUrl,
        status:
          response.status >= 200 && response.status < 300
            ? 'reachable'
            : 'unreachable',
        statusCode: response.status,
        method,
      };
    }

    return {
      url: originalUrl,
      status: 'indeterminate',
      reason: 'Redirect limit exceeded.',
    };
  }

  protected resolveAddresses(hostname: string) {
    return defaultResolveAddresses(hostname);
  }

  protected performPinnedRequest(
    destination: PublicDestination,
    method: 'HEAD' | 'GET',
  ): Promise<TicketHttpResponse> {
    const { address, family, hostname, url } = destination;
    const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
      if (options.all) {
        callback(null, [{ address, family }]);
        return;
      }
      callback(null, address, family);
    };

    return new Promise((resolve, reject) => {
      const request = (url.protocol === 'https:' ? requestHttps : requestHttp)(
        url,
        {
          method,
          lookup: pinnedLookup,
          ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
          headers: {
            ...(method === 'GET' ? { Range: 'bytes=0-0' } : {}),
            'User-Agent': 'NidoTicketLinkVerifier/1.0',
          },
        },
        (response) => {
          const location =
            typeof response.headers.location === 'string'
              ? response.headers.location
              : undefined;
          response.destroy();
          resolve({
            status: response.statusCode ?? 0,
            location,
          });
        },
      );

      request.setTimeout(REQUEST_TIMEOUT_MS, () => {
        const timeoutError = new Error('Request timed out.');
        timeoutError.name = 'TimeoutError';
        request.destroy(timeoutError);
      });
      request.on('error', reject);
      request.end();
    });
  }

  private describeRequestFailure(error: unknown): string {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return 'Request timed out.';
    }
    return 'URL could not be verified.';
  }
}
