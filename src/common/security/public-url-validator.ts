import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface PublicDestination {
  url: URL;
  hostname: string;
  address: string;
  family: 4 | 6;
}

export type PublicDestinationValidationResult =
  | { destination: PublicDestination }
  | { blockReason: string };

export type AddressResolver = (hostname: string) => Promise<LookupAddress[]>;

export interface ValidatePublicDestinationOptions {
  resolveAddresses?: AddressResolver;
  upgradeHttpToHttps?: boolean;
}

export function defaultResolveAddresses(
  hostname: string,
): Promise<LookupAddress[]> {
  return lookup(hostname, { all: true, verbatim: true });
}

export function isBlockedLocalHostname(rawHostname: string): boolean {
  const hostname = rawHostname
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[|\]$/g, '');

  if (!hostname) {
    return true;
  }

  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname === 'internal' ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata'
  );
}

export function isPublicIpv4Parts(a: number, b: number, c: number): boolean {
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function parseIpv6Hextets(rawAddress: string): number[] | null {
  const stripped = rawAddress.trim().replace(/^\[|\]$/g, '');
  if (!stripped || stripped.includes('%') || isIP(stripped) !== 6) {
    return null;
  }

  let normalized = stripped.toLowerCase();
  const lastColon = normalized.lastIndexOf(':');
  const trailingSegment =
    lastColon >= 0 ? normalized.slice(lastColon + 1) : normalized;

  if (trailingSegment.includes('.')) {
    if (isIP(trailingSegment) !== 4) {
      return null;
    }
    const [o1, o2, o3, o4] = trailingSegment.split('.').map(Number);
    const hi = ((o1 << 8) | o2).toString(16);
    const lo = ((o3 << 8) | o4).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  let parts: string[];
  if (normalized.includes('::')) {
    const doubleColonSplits = normalized.split('::');
    if (doubleColonSplits.length !== 2) {
      return null;
    }
    const left = doubleColonSplits[0] ? doubleColonSplits[0].split(':') : [];
    const right = doubleColonSplits[1] ? doubleColonSplits[1].split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) {
      return null;
    }
    parts = [...left, ...Array<string>(missing).fill('0'), ...right];
  } else {
    parts = normalized.split(':');
  }

  if (parts.length !== 8) {
    return null;
  }

  const hextets = parts.map((part) => Number.parseInt(part, 16));
  if (
    hextets.some(
      (value) => !Number.isInteger(value) || value < 0 || value > 0xffff,
    )
  ) {
    return null;
  }

  return hextets;
}

export function isPublicIpAddress(rawAddress: string): boolean {
  const address = rawAddress.trim().replace(/^\[|\]$/g, '');
  const version = isIP(address);

  if (version === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return isPublicIpv4Parts(a, b, c);
  }

  if (version === 6) {
    const h = parseIpv6Hextets(address);
    if (!h) {
      return false;
    }

    // Unspecified (::) and Loopback (::1)
    const firstSixZero =
      h[0] === 0 &&
      h[1] === 0 &&
      h[2] === 0 &&
      h[3] === 0 &&
      h[4] === 0 &&
      h[5] === 0;
    if (firstSixZero && h[6] === 0 && (h[7] === 0 || h[7] === 1)) {
      return false;
    }

    // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
    const isIpv4Mapped =
      h[0] === 0 &&
      h[1] === 0 &&
      h[2] === 0 &&
      h[3] === 0 &&
      h[4] === 0 &&
      h[5] === 0xffff;
    if (isIpv4Mapped || firstSixZero) {
      const a = (h[6] >> 8) & 0xff;
      const b = h[6] & 0xff;
      const c = (h[7] >> 8) & 0xff;
      return isPublicIpv4Parts(a, b, c);
    }

    // Unique-local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if (
      (h[0] & 0xfe00) === 0xfc00 ||
      (h[0] & 0xffc0) === 0xfe80 ||
      (h[0] & 0xff00) === 0xff00
    ) {
      return false;
    }

    // Documentation (2001:db8::/32) & Teredo (2001:0000::/32)
    if (h[0] === 0x2001 && (h[1] === 0x0db8 || h[1] === 0x0000)) {
      return false;
    }

    // 6to4 (2002::/16) embeds an IPv4 address in h[1..2]
    if (h[0] === 0x2002) {
      const a = (h[1] >> 8) & 0xff;
      const b = h[1] & 0xff;
      const c = (h[2] >> 8) & 0xff;
      return isPublicIpv4Parts(a, b, c);
    }

    // Require Global Unicast range 2000::/3
    return (h[0] & 0xe000) === 0x2000;
  }

  return false;
}

export async function validatePublicDestination(
  rawUrl: string,
  options: ValidatePublicDestinationOptions = {},
): Promise<PublicDestinationValidationResult> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { blockReason: 'URL is invalid.' };
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    return { blockReason: 'Only public HTTP(S) URLs are allowed.' };
  }

  if (url.username || url.password) {
    return { blockReason: 'URLs containing credentials are not allowed.' };
  }

  if (
    (url.protocol === 'http:' && url.port && url.port !== '80') ||
    (url.protocol === 'https:' && url.port && url.port !== '443')
  ) {
    return { blockReason: 'Only standard HTTP(S) ports are allowed.' };
  }

  if (options.upgradeHttpToHttps && url.protocol === 'http:') {
    url.protocol = 'https:';
    url.port = '';
  }

  const hostname = url.hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[|\]$/g, '');

  if (isBlockedLocalHostname(hostname)) {
    return {
      blockReason: 'Local and private network destinations are not allowed.',
    };
  }

  const literalFamily = isIP(hostname);
  if (literalFamily) {
    if (!isPublicIpAddress(hostname)) {
      return {
        blockReason: 'Local and private network destinations are not allowed.',
      };
    }
    return {
      destination: {
        url,
        hostname,
        address: hostname,
        family: literalFamily as 4 | 6,
      },
    };
  }

  const resolve = options.resolveAddresses ?? defaultResolveAddresses;
  try {
    const addresses = await resolve(hostname);
    if (
      !Array.isArray(addresses) ||
      addresses.length === 0 ||
      addresses.some(({ address }) => !isPublicIpAddress(address))
    ) {
      return {
        blockReason:
          'Host must resolve exclusively to public network addresses.',
      };
    }

    const selected = addresses[0];
    const resolvedFamily = (selected.family || isIP(selected.address)) as 4 | 6;
    return {
      destination: {
        url,
        hostname,
        address: selected.address,
        family: resolvedFamily === 6 ? 6 : 4,
      },
    };
  } catch {
    return { blockReason: 'Host could not be resolved.' };
  }
}
