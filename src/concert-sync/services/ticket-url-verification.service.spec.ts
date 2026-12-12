import { TicketUrlVerificationService } from './ticket-url-verification.service';

describe('TicketUrlVerificationService', () => {
  let service: TicketUrlVerificationService;

  beforeEach(() => {
    service = new TicketUrlVerificationService();
  });

  it('returns valid for null or empty ticket URL', async () => {
    const resNull = await service.verifyTicketUrl(null);
    expect(resNull.isValid).toBe(true);
    expect(resNull.normalizedUrl).toBeNull();

    const resEmpty = await service.verifyTicketUrl('');
    expect(resEmpty.isValid).toBe(true);
    expect(resEmpty.normalizedUrl).toBeNull();
  });

  it('rejects invalid URL syntax', async () => {
    const res = await service.verifyTicketUrl('not-a-valid-url');
    expect(res.isValid).toBe(false);
    expect(res.failureReason).toContain('Invalid URL syntax');
  });

  it('rejects non-http/https protocol', async () => {
    const res = await service.verifyTicketUrl('ftp://example.com/tickets');
    expect(res.isValid).toBe(false);
    expect(res.failureReason).toContain('Disallowed protocol');
  });

  it('blocks SSRF attempts to localhost and private IPs via DNS resolver', async () => {
    const mockResolver = jest
      .fn()
      .mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);

    const res = await service.verifyTicketUrl(
      'http://localhost/ticket/123',
      mockResolver,
    );
    expect(res.isValid).toBe(false);
    expect(res.failureReason).toContain('SSRF blocked');
  });

  it('blocks cloud metadata endpoint 169.254.169.254', async () => {
    const mockResolver = jest
      .fn()
      .mockResolvedValue([{ address: '169.254.169.254', family: 4 }]);

    const res = await service.verifyTicketUrl(
      'http://169.254.169.254/latest/meta-data',
      mockResolver,
    );
    expect(res.isValid).toBe(false);
    expect(res.failureReason).toContain('SSRF blocked');
  });

  it('accepts valid public ticketing destinations', async () => {
    const mockResolver = jest.fn().mockResolvedValue([
      { address: '93.184.216.34', family: 4 }, // example.com public IP
    ]);

    const res = await service.verifyTicketUrl(
      'https://etix.com/ticket/p/12345',
      mockResolver,
    );
    expect(res.isValid).toBe(true);
    expect(res.normalizedUrl).toBe('https://etix.com/ticket/p/12345');
  });
});
