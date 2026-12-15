import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateCorsAllowResponse,
  validateCorsPreflightResponse,
  validateCorsRejectResponse,
} from '../../scripts/smoke-cors-validators.mjs';

test('validateCorsAllowResponse passes when exact origin is echoed', () => {
  const headers = new Headers({
    'access-control-allow-origin': 'https://nido.ezvibes.us',
  });
  assert.doesNotThrow(() =>
    validateCorsAllowResponse(headers, 'https://nido.ezvibes.us'),
  );
});

test('validateCorsAllowResponse fails when allow-origin header is missing', () => {
  const headers = new Headers({ vary: 'Origin' });
  assert.throws(
    () => validateCorsAllowResponse(headers, 'https://nido.ezvibes.us'),
    /Expected access-control-allow-origin/,
  );
});

test('validateCorsPreflightResponse passes on 204 with matching origin and Authorization header', () => {
  const headers = new Headers({
    'access-control-allow-origin': 'https://nido.ezvibes.us',
    'access-control-allow-headers': 'Content-Type, Authorization',
  });
  assert.doesNotThrow(() =>
    validateCorsPreflightResponse(204, headers, 'https://nido.ezvibes.us'),
  );
});

test('validateCorsPreflightResponse fails when Authorization is missing from allow-headers', () => {
  const headers = new Headers({
    'access-control-allow-origin': 'https://nido.ezvibes.us',
    'access-control-allow-headers': 'Content-Type',
  });
  assert.throws(
    () =>
      validateCorsPreflightResponse(204, headers, 'https://nido.ezvibes.us'),
    /include "Authorization"/,
  );
});

test('validateCorsRejectResponse passes when unapproved origin receives no allow-origin header', () => {
  const headers = new Headers({ vary: 'Origin' });
  assert.doesNotThrow(() =>
    validateCorsRejectResponse(headers, 'https://unapproved.example.com'),
  );
});

test('validateCorsRejectResponse fails when unapproved origin is granted allow-origin', () => {
  const headers = new Headers({
    'access-control-allow-origin': 'https://unapproved.example.com',
  });
  assert.throws(
    () => validateCorsRejectResponse(headers, 'https://unapproved.example.com'),
    /Expected no access-control-allow-origin/,
  );
});
