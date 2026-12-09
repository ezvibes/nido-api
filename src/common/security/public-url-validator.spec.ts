import {
  isBlockedLocalHostname,
  isPublicIpAddress,
  validatePublicDestination,
} from './public-url-validator';

describe('public-url-validator', () => {
  it('accepts public IPv4 and global unicast IPv6 addresses', () => {
    expect(isPublicIpAddress('93.184.216.34')).toBe(true);
    expect(isPublicIpAddress('8.8.8.8')).toBe(true);
    expect(isPublicIpAddress('2606:4700:4700::1111')).toBe(true);
    expect(isPublicIpAddress('::ffff:93.184.216.34')).toBe(true);
    expect(isPublicIpAddress('::ffff:5db8:d822')).toBe(true);
  });

  it.each([
    '0.0.0.0',
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.127.255.254',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '2001:db8::1',
    '2001:0db8:0:0::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '2002:7f00:1::',
  ])('rejects private, loopback, metadata, or reserved IP %s', (ip) => {
    expect(isPublicIpAddress(ip)).toBe(false);
  });

  it('blocks localhost, .local, .internal, and metadata hostnames', () => {
    expect(isBlockedLocalHostname('localhost')).toBe(true);
    expect(isBlockedLocalHostname('api.localhost')).toBe(true);
    expect(isBlockedLocalHostname('printer.local')).toBe(true);
    expect(isBlockedLocalHostname('metadata.google.internal')).toBe(true);
    expect(isBlockedLocalHostname('metadata')).toBe(true);
    expect(isBlockedLocalHostname('jambase.com')).toBe(false);
  });

  it('rejects DNS responses containing any private IP alongside a public IP', async () => {
    const result = await validatePublicDestination(
      'https://dual-homed.example.com/feed.ics',
      {
        resolveAddresses: () =>
          Promise.resolve([
            { address: '93.184.216.34', family: 4 },
            { address: '10.0.0.12', family: 4 },
          ]),
      },
    );

    expect(result).toEqual({
      blockReason: 'Host must resolve exclusively to public network addresses.',
    });
  });
});
