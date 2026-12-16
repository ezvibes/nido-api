import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProdCorsOrigins } from './validate-prod-cors.mjs';

test('accepts the canonical production origin', () => {
  const origins = validateProdCorsOrigins('https://nido.ezvibes.us');
  assert.deepEqual(origins, ['https://nido.ezvibes.us']);
});

test('accepts production origin alongside an additional https production origin', () => {
  const origins = validateProdCorsOrigins(
    'https://nido.ezvibes.us, https://www.ezvibes.us',
  );
  assert.deepEqual(origins, [
    'https://nido.ezvibes.us',
    'https://www.ezvibes.us',
  ]);
});

test('rejects dev Firebase Hosting and localhost origins leaked from repo variable', () => {
  assert.throws(
    () =>
      validateProdCorsOrigins(
        'https://nido-api-9ed65.web.app,https://nido-api-9ed65.firebaseapp.com,http://localhost:5173',
      ),
    /must not include dev or localhost origin|must use https:/i,
  );
});

test('rejects localhost even when paired with the production origin', () => {
  assert.throws(
    () =>
      validateProdCorsOrigins('https://nido.ezvibes.us,http://localhost:5173'),
    /must use https:|dev or localhost/i,
  );
});

test('rejects dev project web.app even over https when paired with production origin', () => {
  assert.throws(
    () =>
      validateProdCorsOrigins(
        'https://nido.ezvibes.us,https://nido-api-9ed65.web.app',
      ),
    /must not include dev or localhost origin/i,
  );
});

test('rejects wildcard and empty CORS_ORIGINS', () => {
  assert.throws(() => validateProdCorsOrigins(''), /must not be empty/i);
  assert.throws(() => validateProdCorsOrigins('*'), /wildcard/i);
});

test('rejects valid https origins when the required production origin is missing', () => {
  assert.throws(
    () => validateProdCorsOrigins('https://example.com'),
    /must include "https:\/\/nido\.ezvibes\.us"/i,
  );
});
