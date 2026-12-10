import {
  BadGatewayException,
  BadRequestException,
  GatewayTimeoutException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { LookupAddress } from 'node:dns';
import type { IncomingMessage } from 'node:http';
import { request as requestHttps } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import {
  defaultResolveAddresses,
  type PublicDestination,
  validatePublicDestination,
} from '../../common/security/public-url-validator';
import {
  CONCERT_TIME_ZONE,
  parseDateOnlyInTimeZone,
} from '../../common/concert-time';
import type {
  GoogleCalendarEvent,
  GoogleCalendarEventsPage,
} from '../interfaces/google-calendar-event.interface';

export interface IcalHttpResponse {
  status: number;
  location?: string;
  body: string;
}

@Injectable()
export class IcalCalendarClientService {
  static readonly MAX_REDIRECTS = 3;
  static readonly REQUEST_TIMEOUT_MS = 10_000;
  static readonly MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

  private static readonly DEFAULT_USER_AGENT =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 (compatible; NidoCalendarSync/1.0; +https://nido-api-9ed65.web.app)';

  async fetchAllEvents(params: {
    url: string;
    timeMin?: string;
    timeMax?: string;
  }): Promise<GoogleCalendarEventsPage> {
    const userAgent =
      process.env.ICAL_USER_AGENT?.trim() ||
      IcalCalendarClientService.DEFAULT_USER_AGENT;

    const headers: Record<string, string> = {
      'User-Agent': userAgent,
      Accept:
        'text/calendar, text/plain, application/xhtml+xml, application/xml;q=0.9, */*;q=0.8',
      'Accept-Encoding': 'identity',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'cross-site',
    };

    const text = await this.fetchCalendarTextWithRedirects(params.url, headers);
    const timeZone = this.extractCalendarTimezone(text);
    const items = this.parseEvents(text).filter((event) =>
      this.isWithinRange(event, params.timeMin, params.timeMax, timeZone),
    );

    return {
      items,
      timeZone,
    };
  }

  protected getRequestTimeoutMs(): number {
    return IcalCalendarClientService.REQUEST_TIMEOUT_MS;
  }

  private async fetchCalendarTextWithRedirects(
    initialUrl: string,
    headers: Record<string, string>,
  ): Promise<string> {
    const totalBudgetMs = this.getRequestTimeoutMs();
    const deadlineAt = Date.now() + totalBudgetMs;
    let currentUrl = initialUrl;

    for (
      let redirectCount = 0;
      redirectCount <= IcalCalendarClientService.MAX_REDIRECTS;
      redirectCount += 1
    ) {
      const remainingBeforeLookup = deadlineAt - Date.now();
      if (remainingBeforeLookup <= 0) {
        throw new GatewayTimeoutException(
          `iCal calendar request timed out after ${totalBudgetMs}ms.`,
        );
      }

      const validation = await this.withHardTimeout(
        validatePublicDestination(currentUrl, {
          resolveAddresses: (hostname) => this.resolveAddresses(hostname),
          upgradeHttpToHttps: true,
        }),
        remainingBeforeLookup,
        totalBudgetMs,
      );

      if ('blockReason' in validation) {
        throw new BadRequestException(
          `Blocked unsafe iCal URL: ${validation.blockReason}`,
        );
      }

      const remainingForRequest = deadlineAt - Date.now();
      if (remainingForRequest <= 0) {
        throw new GatewayTimeoutException(
          `iCal calendar request timed out after ${totalBudgetMs}ms.`,
        );
      }

      const response = await this.performPinnedHttpsRequest(
        validation.destination,
        headers,
        remainingForRequest,
      );

      if (response.status >= 300 && response.status < 400) {
        if (!response.location) {
          throw new BadRequestException(
            'iCal calendar redirect did not include a Location header.',
          );
        }
        if (redirectCount === IcalCalendarClientService.MAX_REDIRECTS) {
          throw new BadRequestException(
            `iCal calendar exceeded maximum redirect limit (${IcalCalendarClientService.MAX_REDIRECTS}).`,
          );
        }

        try {
          currentUrl = new URL(
            response.location,
            validation.destination.url,
          ).toString();
        } catch {
          throw new BadRequestException(
            'iCal calendar redirect target URL is invalid.',
          );
        }
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        throw new InternalServerErrorException(
          `iCal calendar request failed (${response.status}): ${this.sanitizeError(response.body)}`,
        );
      }

      return response.body;
    }

    throw new BadRequestException(
      `iCal calendar exceeded maximum redirect limit (${IcalCalendarClientService.MAX_REDIRECTS}).`,
    );
  }

  private async withHardTimeout<T>(
    operation: Promise<T>,
    remainingMs: number,
    totalBudgetMs: number,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => {
              reject(
                new GatewayTimeoutException(
                  `iCal calendar request timed out after ${totalBudgetMs}ms.`,
                ),
              );
            },
            Math.max(1, remainingMs),
          );
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  protected resolveAddresses(hostname: string): Promise<LookupAddress[]> {
    return defaultResolveAddresses(hostname);
  }

  protected createHttpsRequest: typeof requestHttps = requestHttps;

  protected performPinnedHttpsRequest(
    destination: PublicDestination,
    headers: Record<string, string>,
    timeoutMs = this.getRequestTimeoutMs(),
  ): Promise<IcalHttpResponse> {
    const totalBudgetMs = this.getRequestTimeoutMs();
    const effectiveTimeoutMs = Math.max(1, timeoutMs);
    const { address, family, hostname, url } = destination;
    const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
      if (options.all) {
        callback(null, [{ address, family }]);
        return;
      }
      callback(null, address, family);
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      let activeResponse: IncomingMessage | null = null;
      let hardDeadlineTimer: NodeJS.Timeout | undefined;

      const clearDeadlineTimer = () => {
        if (hardDeadlineTimer) {
          clearTimeout(hardDeadlineTimer);
          hardDeadlineTimer = undefined;
        }
      };

      const settleReject = (err: Error) => {
        if (settled) return;
        settled = true;
        clearDeadlineTimer();
        reject(err);
      };
      const settleResolve = (value: IcalHttpResponse) => {
        if (settled) return;
        settled = true;
        clearDeadlineTimer();
        resolve(value);
      };

      const request = this.createHttpsRequest(
        url,
        {
          method: 'GET',
          lookup: pinnedLookup,
          ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
          headers: {
            ...headers,
            Host: url.host,
          },
        },
        (response) => {
          activeResponse = response;
          const status = response.statusCode ?? 0;
          const location =
            typeof response.headers.location === 'string'
              ? response.headers.location
              : undefined;

          if (status >= 300 && status < 400) {
            response.destroy();
            settleResolve({ status, location, body: '' });
            return;
          }

          const contentEncoding =
            typeof response.headers['content-encoding'] === 'string'
              ? response.headers['content-encoding'].trim().toLowerCase()
              : undefined;

          if (contentEncoding && contentEncoding !== 'identity') {
            const encodingError = new BadGatewayException(
              `iCal calendar returned unexpected Content-Encoding "${contentEncoding}" despite Accept-Encoding: identity.`,
            );
            response.destroy();
            request.destroy();
            settleReject(encodingError);
            return;
          }

          const contentLengthHeader = response.headers['content-length'];
          const declaredLength = contentLengthHeader
            ? Number(
                Array.isArray(contentLengthHeader)
                  ? contentLengthHeader[0]
                  : contentLengthHeader,
              )
            : Number.NaN;

          if (
            Number.isFinite(declaredLength) &&
            declaredLength > IcalCalendarClientService.MAX_RESPONSE_BYTES
          ) {
            const tooLargeError = new PayloadTooLargeException(
              `iCal calendar response exceeds maximum size of ${IcalCalendarClientService.MAX_RESPONSE_BYTES} bytes.`,
            );
            response.destroy();
            request.destroy();
            settleReject(tooLargeError);
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;

          response.on('data', (chunk: Buffer | string) => {
            if (settled) return;
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buffer.byteLength;

            if (totalBytes > IcalCalendarClientService.MAX_RESPONSE_BYTES) {
              const tooLargeError = new PayloadTooLargeException(
                `iCal calendar response exceeds maximum size of ${IcalCalendarClientService.MAX_RESPONSE_BYTES} bytes.`,
              );
              response.destroy();
              request.destroy();
              settleReject(tooLargeError);
              return;
            }

            chunks.push(buffer);
          });

          response.on('end', () => {
            settleResolve({
              status,
              location,
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });

          response.on('error', (err) => {
            if (err instanceof HttpException) {
              settleReject(err);
              return;
            }
            settleReject(
              new InternalServerErrorException(
                `iCal calendar stream failed: ${err.message}`,
              ),
            );
          });
        },
      );

      hardDeadlineTimer = setTimeout(() => {
        const timeoutException = new GatewayTimeoutException(
          `iCal calendar request timed out after ${totalBudgetMs}ms.`,
        );
        activeResponse?.destroy();
        request.destroy(timeoutException);
        settleReject(timeoutException);
      }, effectiveTimeoutMs);

      request.setTimeout(effectiveTimeoutMs, () => {
        const timeoutException = new GatewayTimeoutException(
          `iCal calendar request timed out after ${totalBudgetMs}ms.`,
        );
        activeResponse?.destroy();
        request.destroy(timeoutException);
        settleReject(timeoutException);
      });

      request.on('error', (err) => {
        if (err instanceof HttpException) {
          settleReject(err);
          return;
        }
        settleReject(
          new InternalServerErrorException(
            `iCal calendar request failed: ${err.message}`,
          ),
        );
      });

      request.end();
    });
  }

  private parseEvents(text: string): GoogleCalendarEvent[] {
    const lines = this.unfoldLines(text);
    const events: GoogleCalendarEvent[] = [];
    let current: Record<string, string[]> | null = null;

    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') {
        current = {};
        continue;
      }

      if (line === 'END:VEVENT') {
        if (current) {
          events.push(this.mapEvent(current));
        }
        current = null;
        continue;
      }

      if (!current) continue;

      const separatorIndex = line.indexOf(':');
      if (separatorIndex === -1) continue;

      const rawKey = line.slice(0, separatorIndex);
      const value = this.unescapeValue(line.slice(separatorIndex + 1));
      const key = rawKey.split(';')[0].toUpperCase();
      current[key] = [...(current[key] ?? []), value];
    }

    return events.filter((event) => Boolean(event.id && event.start));
  }

  private mapEvent(record: Record<string, string[]>): GoogleCalendarEvent {
    const uid = this.first(record.UID);
    const start = this.parseDate(this.first(record.DTSTART));
    const end = this.parseDate(this.first(record.DTEND));

    return {
      id: uid || this.buildFallbackId(record),
      status: this.first(record.STATUS)?.toLowerCase() || 'confirmed',
      summary: this.first(record.SUMMARY),
      description: this.first(record.DESCRIPTION),
      location: this.first(record.LOCATION),
      start,
      end,
      updated: this.parseDate(this.first(record['LAST-MODIFIED']))?.dateTime,
      created: this.parseDate(this.first(record.CREATED))?.dateTime,
      htmlLink: this.first(record.URL),
    };
  }

  private parseDate(value?: string) {
    if (!value) return undefined;
    const trimmed = value.trim();

    if (/^\d{8}$/.test(trimmed)) {
      return {
        date: `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`,
      };
    }

    const match = trimmed.match(
      /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/,
    );
    if (!match) return undefined;

    const [, year, month, day, hour, minute, second, utc] = match;
    const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}${utc ? 'Z' : ''}`;

    return {
      dateTime: utc ? new Date(iso).toISOString() : iso,
    };
  }

  private isWithinRange(
    event: GoogleCalendarEvent,
    timeMin?: string,
    timeMax?: string,
    calendarTimeZone?: string,
  ) {
    const startDate = event.start?.dateTime
      ? new Date(event.start.dateTime)
      : event.start?.date
        ? parseDateOnlyInTimeZone(
            event.start.date,
            event.start.timeZone || calendarTimeZone || CONCERT_TIME_ZONE,
          )
        : null;
    if (!startDate) return false;

    const startTime = startDate.getTime();
    if (Number.isNaN(startTime)) return false;
    if (timeMin && startTime < new Date(timeMin).getTime()) return false;
    if (timeMax && startTime > new Date(timeMax).getTime()) return false;

    return true;
  }

  private unfoldLines(text: string) {
    return text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .reduce<string[]>((lines, line) => {
        if (/^[ \t]/.test(line) && lines.length) {
          lines[lines.length - 1] += line.slice(1);
        } else {
          lines.push(line.trimEnd());
        }
        return lines;
      }, []);
  }

  private extractCalendarTimezone(text: string) {
    return (
      text.match(/^X-WR-TIMEZONE:(.+)$/m)?.[1]?.trim() ||
      text.match(/^TZID:(.+)$/m)?.[1]?.trim()
    );
  }

  private first(values?: string[]) {
    return values?.find((value) => value.trim().length > 0)?.trim();
  }

  private buildFallbackId(record: Record<string, string[]>) {
    return [
      this.first(record.SUMMARY) ?? 'untitled',
      this.first(record.DTSTART) ?? 'unknown-start',
      this.first(record.LOCATION) ?? 'unknown-location',
    ].join('|');
  }

  private unescapeValue(value: string) {
    return value
      .replace(/\\n/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\');
  }

  private sanitizeError(raw: string): string {
    if (!raw) return 'Unknown error';

    if (/<html|<!DOCTYPE/i.test(raw)) {
      const titleMatch = raw.match(/<title[^>]*>([^<]+)<\/title>/i);
      const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
      if (title) {
        return `Remote host returned HTML error page: "${title}" (WAF / Anti-Bot protection challenge)`;
      }
      const stripped = raw
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return `Remote host returned HTML block: ${stripped.slice(0, 150)}`;
    }

    return raw.replace(/\s+/g, ' ').trim().slice(0, 500);
  }
}
