import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const DEFAULT_EXPECTED_PROD_ORIGIN = 'https://nido.ezvibes.us';

const DISALLOWED_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\.0\.0\.1$/,
  /^\[?::1\]?$/,
  /^0\.0\.0\.0$/,
  /\.local$/i,
  /^nido-api-9ed65\.web\.app$/i,
  /^nido-api-9ed65\.firebaseapp\.com$/i,
];

export function parseCorsOrigins(raw) {
  if (typeof raw !== 'string') {
    return [];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function validateProdCorsOrigins(rawCorsOrigins, options = {}) {
  const expectedOrigin = (
    options.expectedOrigin ??
    process.env.EXPECTED_PROD_ORIGIN ??
    DEFAULT_EXPECTED_PROD_ORIGIN
  )
    .trim()
    .replace(/\/+$/, '');

  const origins = parseCorsOrigins(rawCorsOrigins);
  assert(origins.length > 0, 'Production CORS_ORIGINS must not be empty.');

  for (const origin of origins) {
    assert(
      origin !== '*',
      'Production CORS_ORIGINS must not contain wildcard "*".',
    );

    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      assert.fail(
        `Production CORS_ORIGINS contains an invalid URL: "${origin}"`,
      );
    }

    assert.equal(
      parsed.protocol,
      'https:',
      `Production CORS_ORIGINS must use https:// (found "${origin}").`,
    );
    assert(
      !parsed.username && !parsed.password,
      `Production CORS_ORIGINS must not contain credentials (found "${origin}").`,
    );
    assert(
      parsed.pathname === '/' && !parsed.search && !parsed.hash,
      `Production CORS_ORIGINS entries must be bare origins without path/query/hash (found "${origin}").`,
    );

    for (const pattern of DISALLOWED_HOST_PATTERNS) {
      assert(
        !pattern.test(parsed.hostname),
        `Production CORS_ORIGINS must not include dev or localhost origin "${origin}".`,
      );
    }
  }

  const normalized = origins.map((origin) => origin.replace(/\/+$/, ''));
  assert(
    normalized.includes(expectedOrigin),
    `Production CORS_ORIGINS must include "${expectedOrigin}" (found: "${normalized.join(', ')}").`,
  );

  return normalized;
}

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const raw = process.argv[2] ?? process.env.CORS_ORIGINS ?? '';
  const origins = validateProdCorsOrigins(raw);
  console.log(`Production CORS_ORIGINS validated: ${origins.join(', ')}`);
}
