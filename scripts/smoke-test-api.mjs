import {
  validateCorsAllowResponse,
  validateCorsPreflightResponse,
  validateCorsRejectResponse,
} from './smoke-cors-validators.mjs';

const DEFAULT_LOCAL_BASE_URL = 'http://127.0.0.1:3001';
const DEFAULT_DEV_BASE_URL = 'https://nido-api-81555493719.us-east1.run.app';
const DEFAULT_PROD_CORS_ORIGIN = 'https://nido.ezvibes.us';
const DEFAULT_UNAPPROVED_CORS_ORIGIN = 'https://unapproved.example.com';

const mode = process.env.SMOKE_MODE ?? 'local';
const baseUrl = normalizeBaseUrl(
  process.env.API_BASE_URL ??
    (mode === 'dev' ? DEFAULT_DEV_BASE_URL : DEFAULT_LOCAL_BASE_URL),
);
const deepEnabled = parseBoolean(process.env.SMOKE_DEEP, mode === 'dev');
const concertsEnabled = parseBoolean(process.env.SMOKE_CONCERTS, false);
const authenticatedConcertsEnabled = parseBoolean(
  process.env.SMOKE_AUTHENTICATED_CONCERTS,
  false,
);
const ingestionPipelineEnabled = parseBoolean(
  process.env.SMOKE_INGESTION_PIPELINE,
  false,
);
const skipPaidGeneration =
  parseBoolean(process.env.SMOKE_SKIP_PAID_GENERATION, false) ||
  process.argv.includes('--read-only');
const swaggerEnabled = parseBoolean(process.env.SWAGGER_ENABLED, true);
const corsOrigin = (
  process.env.SMOKE_CORS_ORIGIN ??
  (mode === 'prod' ? DEFAULT_PROD_CORS_ORIGIN : '')
).trim();
const unapprovedCorsOrigin = (
  process.env.SMOKE_UNAPPROVED_CORS_ORIGIN ?? DEFAULT_UNAPPROVED_CORS_ORIGIN
).trim();
const retries = Number(process.env.SMOKE_RETRIES ?? (mode === 'dev' ? 5 : 1));
const retryDelayMs = Number(process.env.SMOKE_RETRY_DELAY_MS ?? 3000);
const requestTimeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 10000);
const bearerToken = authenticatedConcertsEnabled
  ? await resolveBearerToken()
  : '';

const checks = [
  {
    name: 'basic health',
    path: '/health',
    validate: async (response) => {
      const body = await response.json();
      assertEqual(body.status, 'ok', 'health status');
    },
  },
  swaggerEnabled
    ? {
        name: 'OpenAPI document',
        path: '/api-docs-json',
        validate: async (response) => {
          const body = await response.json();
          assertEqual(body.openapi, '3.0.0', 'OpenAPI version');
          if (!body.paths || typeof body.paths !== 'object') {
            throw new Error('OpenAPI paths object is missing');
          }
        },
      }
    : {
        name: 'OpenAPI document disabled',
        path: '/api-docs-json',
        expectedStatus: 404,
        validate: async () => {},
      },
];

if (deepEnabled) {
  checks.push({
    name: 'deep health',
    path: '/health/deep',
    validate: async (response) => {
      const body = await response.json();
      assertEqual(body.status, 'ok', 'deep health status');
      assertEqual(body.checks?.database?.status, 'ok', 'database status');
    },
  });
}

if (concertsEnabled) {
  checks.push({
    name: 'public concerts feed',
    path: `/concerts?pageSize=20&startsAfter=${encodeURIComponent(new Date().toISOString())}`,
    anonymous: true,
    validate: validateConcertsResponse,
  });
  checks.push({
    name: 'public XML sitemap',
    path: '/sitemap.xml',
    anonymous: true,
    validate: async (response) => {
      const xml = await response.text();
      if (!xml.includes('<urlset') || !xml.includes('/concerts')) {
        throw new Error('sitemap.xml response does not contain valid urlset');
      }
    },
  });
}

if (corsOrigin) {
  checks.push({
    name: `CORS allow-origin GET (${corsOrigin})`,
    path: '/concerts?pageSize=1',
    anonymous: true,
    headers: {
      origin: corsOrigin,
    },
    validate: async (response) => {
      validateCorsAllowResponse(response.headers, corsOrigin);
    },
  });
  checks.push({
    name: `CORS Authorization preflight OPTIONS (${corsOrigin})`,
    path: '/concerts',
    method: 'OPTIONS',
    anonymous: true,
    expectedStatus: 204,
    headers: {
      origin: corsOrigin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'Authorization, Content-Type',
    },
    validate: async (response) => {
      validateCorsPreflightResponse(
        response.status,
        response.headers,
        corsOrigin,
      );
    },
  });
  checks.push({
    name: `CORS rejects unapproved origin (${unapprovedCorsOrigin})`,
    path: '/concerts',
    method: 'OPTIONS',
    anonymous: true,
    expectedStatus: 204,
    headers: {
      origin: unapprovedCorsOrigin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'Authorization, Content-Type',
    },
    validate: async (response) => {
      validateCorsRejectResponse(response.headers, unapprovedCorsOrigin);
    },
  });
}

if (authenticatedConcertsEnabled) {
  if (!bearerToken) {
    throw new Error(
      'SMOKE_AUTHENTICATED_CONCERTS requires API_BEARER_TOKEN or FIREBASE_REFRESH_TOKEN and FIREBASE_API_KEY',
    );
  }
  checks.push({
    name: 'authenticated concerts engagement',
    path: `/concerts?pageSize=20&startsAfter=${encodeURIComponent(new Date().toISOString())}`,
    validate: validateConcertsResponse,
  });
  if (!skipPaidGeneration) {
    checks.push({
      name: 'authenticated weekly newsletter generation',
      path: '/api/newsletter/generate-weekly',
      method: 'POST',
      body: JSON.stringify({
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        useDatabase: false,
      }),
      validate: async (response) => {
        const body = await response.json();
        if (!body.newsletterDraft || typeof body.newsletterDraft !== 'string') {
          throw new Error('Newsletter generation did not return a valid draft');
        }
      },
    });
  }
}

if (ingestionPipelineEnabled) {
  if (!bearerToken) {
    throw new Error(
      'SMOKE_INGESTION_PIPELINE requires API_BEARER_TOKEN or FIREBASE_REFRESH_TOKEN and FIREBASE_API_KEY',
    );
  }
  checks.push({
    name: 'authenticated ingestion submissions',
    path: '/ingestion/submissions',
    validate: async (response) => {
      const body = await response.json();
      if (!Array.isArray(body)) {
        throw new Error('Submissions response does not include an array');
      }
    },
  });
}

console.log(`Smoke testing ${baseUrl} (${mode})`);

let failures = 0;
for (const check of checks) {
  try {
    await runWithRetries(check);
    console.log(`ok - ${check.name}`);
  } catch (error) {
    failures += 1;
    console.error(`fail - ${check.name}: ${error.message}`);
  }
}

if (failures > 0) {
  console.error(`${failures} smoke check(s) failed`);
  process.exit(1);
}

console.log('Smoke checks passed');

async function runWithRetries(check) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
      const response = await fetch(`${baseUrl}${check.path}`, {
        method: check.method ?? 'GET',
        headers: requestHeaders(check),
        body: check.body,
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (check.expectedStatus !== undefined) {
        if (response.status !== check.expectedStatus) {
          const body = await response.text();
          throw new Error(
            `Expected HTTP ${check.expectedStatus}, got ${response.status} ${response.statusText}: ${body.slice(0, 200)}`,
          );
        }
      } else if (!response.ok) {
        const body = await response.text();
        throw new Error(
          `HTTP ${response.status} ${response.statusText}: ${body.slice(0, 200)}`,
        );
      }

      await check.validate(response);
      return;
    } catch (error) {
      lastError = normalizeError(error);
      if (attempt < retries) {
        await delay(retryDelayMs);
      }
    }
  }

  throw lastError;
}

function normalizeError(error) {
  if (error.name === 'AbortError') {
    return new Error(`request timed out after ${requestTimeoutMs}ms`);
  }

  if (error.cause?.message) {
    return new Error(`${error.message}: ${error.cause.message}`);
  }

  return error;
}

function requestHeaders(check) {
  const headers = { accept: 'application/json', ...(check.headers ?? {}) };
  if (bearerToken && !check.anonymous) {
    headers.authorization = `Bearer ${bearerToken}`;
  }
  if (check.body) {
    headers['content-type'] = 'application/json';
  }
  return headers;
}

async function resolveBearerToken() {
  if (process.env.API_BEARER_TOKEN) {
    return process.env.API_BEARER_TOKEN;
  }

  const refreshToken = process.env.FIREBASE_REFRESH_TOKEN;
  const apiKey = process.env.FIREBASE_API_KEY;
  if (!refreshToken || !apiKey) {
    if (mode === 'local') {
      return '';
    }
    return '';
  }

  const response = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    },
  );
  if (!response.ok) {
    throw new Error(
      `Unable to refresh Firebase smoke-test token: HTTP ${response.status}`,
    );
  }
  const body = await response.json();
  if (!body.id_token) {
    throw new Error('Firebase token refresh did not return an ID token');
  }
  return body.id_token;
}

async function validateConcertsResponse(response) {
  const body = await response.json();
  if (!Array.isArray(body.data)) {
    throw new Error('concerts response does not include a data array');
  }
  if (body.data.some((concert) => concert.isAdminApproved !== true)) {
    throw new Error('public concerts feed includes an unapproved concert');
  }
  const first = body.data[0];
  if (first && !Array.isArray(first.lineup)) {
    throw new Error('concert response does not include a lineup array');
  }
  if (first?.lineup?.some((entry) => !entry.band?.name)) {
    throw new Error('concert lineup entry does not include a band');
  }
}

function normalizeBaseUrl(value) {
  return value.replace(/\/+$/, '');
}

function parseBoolean(value, fallback) {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label} expected ${expected}, got ${actual}`);
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
