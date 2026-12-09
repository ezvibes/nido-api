import {
  BadRequestException,
  GatewayTimeoutException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import type { RequestOptions } from 'node:https';
import type { LookupAddress } from 'node:dns';
import { IcalCalendarClientService } from './ical-calendar-client.service';

interface SimulatedHttpStep {
  status: number;
  headers?: Record<string, string>;
  chunks?: Array<Buffer | string>;
  triggerTimeout?: boolean;
}

class TestableIcalCalendarClientService extends IcalCalendarClientService {
  readonly resolveMock = jest.fn<Promise<LookupAddress[]>, [string]>();
  readonly capturedRequests: Array<{
    url: URL;
    options: RequestOptions;
    pinnedAddress?: string;
    pinnedFamily?: number;
  }> = [];
  private readonly steps: SimulatedHttpStep[] = [];

  enqueueResponse(step: SimulatedHttpStep) {
    this.steps.push(step);
  }

  protected override resolveAddresses(
    hostname: string,
  ): Promise<LookupAddress[]> {
    return this.resolveMock(hostname);
  }

  protected override createHttpsRequest = ((
    url: URL | string,
    options: RequestOptions,
    callback?: (res: IncomingMessage) => void,
  ): ClientRequest => {
    const parsedUrl = typeof url === 'string' ? new URL(url) : url;
    let pinnedAddress: string | undefined;
    let pinnedFamily: number | undefined;

    if (typeof options.lookup === 'function') {
      options.lookup(
        parsedUrl.hostname,
        { all: false },
        (_err, address, family) => {
          pinnedAddress = typeof address === 'string' ? address : undefined;
          pinnedFamily = typeof family === 'number' ? family : undefined;
        },
      );
    }

    this.capturedRequests.push({
      url: parsedUrl,
      options,
      pinnedAddress,
      pinnedFamily,
    });

    const step = this.steps.shift() ?? {
      status: 200,
      chunks: ['BEGIN:VCALENDAR\nEND:VCALENDAR'],
    };

    const reqEmitter = new EventEmitter() as ClientRequest & {
      timeoutCallback?: () => void;
      destroyed?: boolean;
    };
    reqEmitter.destroyed = false;
    reqEmitter.setTimeout = jest.fn((_ms: number, cb?: () => void) => {
      reqEmitter.timeoutCallback = cb;
      return reqEmitter;
    });
    reqEmitter.destroy = jest.fn((err?: Error) => {
      reqEmitter.destroyed = true;
      if (err) {
        process.nextTick(() => reqEmitter.emit('error', err));
      }
      return reqEmitter;
    });
    reqEmitter.end = jest.fn(() => {
      process.nextTick(() => {
        if (step.triggerTimeout) {
          reqEmitter.timeoutCallback?.();
          return;
        }

        const resEmitter = new EventEmitter() as IncomingMessage & {
          destroyed?: boolean;
        };
        resEmitter.statusCode = step.status;
        resEmitter.headers = Object.fromEntries(
          Object.entries(step.headers ?? {}).map(([k, v]) => [
            k.toLowerCase(),
            v,
          ]),
        );
        resEmitter.destroyed = false;
        resEmitter.destroy = jest.fn(() => {
          resEmitter.destroyed = true;
          return resEmitter;
        });

        callback?.(resEmitter);

        if (resEmitter.destroyed || reqEmitter.destroyed) {
          return;
        }

        for (const chunk of step.chunks ?? []) {
          if (resEmitter.destroyed || reqEmitter.destroyed) {
            return;
          }
          resEmitter.emit('data', chunk);
        }

        if (!resEmitter.destroyed && !reqEmitter.destroyed) {
          resEmitter.emit('end');
        }
      });
      return reqEmitter;
    });

    return reqEmitter;
  }) as unknown as typeof import('node:https').request;
}

describe('IcalCalendarClientService', () => {
  let service: TestableIcalCalendarClientService;

  beforeEach(() => {
    service = new TestableIcalCalendarClientService();
    service.resolveMock.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
    ]);
  });

  it('parses public iCal events into calendar events with DNS-pinned HTTPS and TLS SNI', async () => {
    service.enqueueResponse({
      status: 200,
      chunks: [
        `BEGIN:VCALENDAR
X-WR-TIMEZONE:America/New_York
BEGIN:VEVENT
UID:jambase-1
SUMMARY:Mountain Walrus
LOCATION:Gregg Museum of Art & Design, 1903 Hillsborough St, Raleigh, NC 27607, USA
DTSTART:20260612T230000Z
DTEND:20260613T020000Z
DESCRIPTION:Live concert
END:VEVENT
END:VCALENDAR`,
      ],
    });

    const result = await service.fetchAllEvents({
      url: 'https://example.com/calendar.ics',
      timeMin: '2026-06-01T00:00:00.000Z',
      timeMax: '2026-07-01T00:00:00.000Z',
    });

    expect(service.resolveMock).toHaveBeenCalledWith('example.com');
    expect(service.capturedRequests).toHaveLength(1);
    const captured = service.capturedRequests[0];
    expect(captured.url.toString()).toBe('https://example.com/calendar.ics');
    expect(captured.pinnedAddress).toBe('93.184.216.34');
    expect(captured.pinnedFamily).toBe(4);
    expect(captured.options.servername).toBe('example.com');

    const headers = captured.options.headers as Record<string, string>;
    expect(headers['User-Agent']).toContain('Mozilla/5.0');
    expect(headers['Accept']).toContain('text/calendar');
    expect(headers['Accept-Language']).toBe('en-US,en;q=0.9');
    expect(headers['Host']).toBe('example.com');

    expect(result.timeZone).toBe('America/New_York');
    expect(result.items).toEqual([
      expect.objectContaining({
        id: 'jambase-1',
        summary: 'Mountain Walrus',
        location:
          'Gregg Museum of Art & Design, 1903 Hillsborough St, Raleigh, NC 27607, USA',
        start: { dateTime: '2026-06-12T23:00:00.000Z' },
        end: { dateTime: '2026-06-13T02:00:00.000Z' },
      }),
    ]);
  });

  it('automatically upgrades http:// URLs to https:// and supports ICAL_USER_AGENT env override', async () => {
    process.env.ICAL_USER_AGENT = 'CustomCalendarCrawler/2.0';
    try {
      service.enqueueResponse({
        status: 200,
        chunks: ['BEGIN:VCALENDAR\nEND:VCALENDAR'],
      });

      await service.fetchAllEvents({
        url: 'http://www.jambase.com/calendar/test/ical.ics',
      });

      expect(service.capturedRequests).toHaveLength(1);
      expect(service.capturedRequests[0].url.toString()).toBe(
        'https://www.jambase.com/calendar/test/ical.ics',
      );
      const callHeaders = service.capturedRequests[0].options.headers as Record<
        string,
        string
      >;
      expect(callHeaders['User-Agent']).toBe('CustomCalendarCrawler/2.0');
    } finally {
      delete process.env.ICAL_USER_AGENT;
    }
  });

  it('sanitizes HTML WAF error pages and extracts the title cleanly', async () => {
    const htmlChallenge = `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Safeguarding Your Website — BigScoots</title>
</head>
<body>
  <h1>BigScoots Web Application Firewall</h1>
  <p>Please wait while your request is validated.</p>
</body>
</html>`;

    service.enqueueResponse({
      status: 403,
      chunks: [htmlChallenge],
    });

    await expect(
      service.fetchAllEvents({
        url: 'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics',
      }),
    ).rejects.toThrow(
      'iCal calendar request failed (403): Remote host returned HTML error page: "Safeguarding Your Website — BigScoots" (WAF / Anti-Bot protection challenge)',
    );
  });

  it('sanitizes HTML responses without title by stripping HTML tags', async () => {
    service.enqueueResponse({
      status: 403,
      chunks: ['<html><body><div>Access Denied by WAF</div></body></html>'],
    });

    await expect(
      service.fetchAllEvents({
        url: 'https://example.com/calendar.ics',
      }),
    ).rejects.toThrow(
      'iCal calendar request failed (403): Remote host returned HTML block: Access Denied by WAF',
    );
  });

  describe('SSRF, redirect, timeout & response body hardening', () => {
    it.each([
      ['non-HTTP(S) scheme', 'file:///etc/passwd'],
      ['URL credentials', 'https://user:pass@example.com/cal.ics'],
      ['non-standard port', 'https://example.com:8443/cal.ics'],
      ['localhost', 'http://localhost/cal.ics'],
      ['.local domain', 'https://calendar.local/cal.ics'],
      ['.internal metadata domain', 'http://metadata.google.internal/cal.ics'],
      ['IPv4 loopback 127.0.0.1', 'http://127.0.0.1/cal.ics'],
      ['RFC1918 10.0.0.0/8', 'https://10.12.0.5/cal.ics'],
      ['RFC1918 172.16.0.0/12', 'https://172.20.10.2/cal.ics'],
      ['RFC1918 192.168.0.0/16', 'https://192.168.1.10/cal.ics'],
      [
        'cloud metadata IP 169.254.169.254',
        'http://169.254.169.254/computeMetadata/v1/',
      ],
      ['CGNAT 100.64.0.0/10', 'https://100.64.10.1/cal.ics'],
      ['0.0.0.0/8', 'https://0.0.0.0/cal.ics'],
      ['IPv6 loopback ::1', 'https://[::1]/cal.ics'],
      ['IPv6 unique-local fc00::/7', 'https://[fd00::1234]/cal.ics'],
      ['IPv6 link-local fe80::/10', 'https://[fe80::1]/cal.ics'],
      ['IPv6 unspecified ::', 'https://[::]/cal.ics'],
      [
        'IPv4-mapped private IPv6 ::ffff:127.0.0.1',
        'https://[::ffff:127.0.0.1]/cal.ics',
      ],
    ])(
      'blocks %s (%s) before issuing any network request',
      async (_label, url) => {
        await expect(service.fetchAllEvents({ url })).rejects.toThrow(
          BadRequestException,
        );
        expect(service.capturedRequests).toHaveLength(0);
      },
    );

    it('blocks hostnames whose DNS resolves to a private or metadata IP', async () => {
      service.resolveMock.mockResolvedValueOnce([
        { address: '169.254.169.254', family: 4 },
      ]);

      await expect(
        service.fetchAllEvents({
          url: 'https://evil-rebind.example.com/calendar.ics',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(service.capturedRequests).toHaveLength(0);
    });

    it('re-validates redirects and blocks a redirect pointing to a private or metadata IP', async () => {
      service.enqueueResponse({
        status: 302,
        headers: {
          Location: 'http://169.254.169.254/computeMetadata/v1/',
        },
      });

      await expect(
        service.fetchAllEvents({
          url: 'https://public-feed.example.com/calendar.ics',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(service.capturedRequests).toHaveLength(1);
    });

    it('follows up to 3 validated public redirects and rejects on a 4th redirect', async () => {
      service.resolveMock
        .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }])
        .mockResolvedValueOnce([{ address: '93.184.216.35', family: 4 }])
        .mockResolvedValueOnce([{ address: '93.184.216.36', family: 4 }])
        .mockResolvedValueOnce([{ address: '93.184.216.37', family: 4 }]);

      service.enqueueResponse({
        status: 301,
        headers: { Location: 'https://hop1.example.com/cal.ics' },
      });
      service.enqueueResponse({
        status: 302,
        headers: { Location: 'https://hop2.example.com/cal.ics' },
      });
      service.enqueueResponse({
        status: 307,
        headers: { Location: 'https://hop3.example.com/cal.ics' },
      });
      service.enqueueResponse({
        status: 200,
        chunks: ['BEGIN:VCALENDAR\nEND:VCALENDAR'],
      });

      const okResult = await service.fetchAllEvents({
        url: 'https://start.example.com/cal.ics',
      });
      expect(okResult.items).toEqual([]);
      expect(service.capturedRequests).toHaveLength(4);
      expect(service.capturedRequests[3].pinnedAddress).toBe('93.184.216.37');

      // Now test exceeding 3 redirects
      service.capturedRequests.length = 0;
      service.resolveMock.mockResolvedValue([
        { address: '93.184.216.34', family: 4 },
      ]);
      for (let i = 0; i < 4; i += 1) {
        service.enqueueResponse({
          status: 302,
          headers: { Location: `https://loop-${i}.example.com/cal.ics` },
        });
      }

      await expect(
        service.fetchAllEvents({
          url: 'https://loop-start.example.com/cal.ics',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('aborts and throws GatewayTimeoutException when request exceeds 10s timeout', async () => {
      service.enqueueResponse({
        status: 200,
        triggerTimeout: true,
      });

      await expect(
        service.fetchAllEvents({
          url: 'https://slow-feed.example.com/calendar.ics',
        }),
      ).rejects.toThrow(GatewayTimeoutException);
    });

    it('rejects responses declaring Content-Length > 5 MB immediately', async () => {
      service.enqueueResponse({
        status: 200,
        headers: {
          'Content-Length': String(5 * 1024 * 1024 + 1),
        },
        chunks: ['BEGIN:VCALENDAR'],
      });

      await expect(
        service.fetchAllEvents({
          url: 'https://huge-feed.example.com/calendar.ics',
        }),
      ).rejects.toThrow(PayloadTooLargeException);
    });

    it('aborts streaming responses whose cumulative chunks exceed 5 MB', async () => {
      const threeMbChunk = Buffer.alloc(3 * 1024 * 1024, 'A');
      service.enqueueResponse({
        status: 200,
        chunks: [threeMbChunk, threeMbChunk],
      });

      await expect(
        service.fetchAllEvents({
          url: 'https://chunked-bomb.example.com/calendar.ics',
        }),
      ).rejects.toThrow(PayloadTooLargeException);
    });
  });
});
