export function validateCorsAllowResponse(headers, expectedOrigin) {
  const actualOrigin = headers.get('access-control-allow-origin');
  if (actualOrigin !== expectedOrigin) {
    throw new Error(
      `Expected access-control-allow-origin to be "${expectedOrigin}", got "${actualOrigin ?? '<missing>'}"`,
    );
  }
}

export function validateCorsPreflightResponse(status, headers, expectedOrigin) {
  if (status !== 204 && status !== 200) {
    throw new Error(`Expected CORS preflight HTTP 204 or 200, got ${status}`);
  }
  validateCorsAllowResponse(headers, expectedOrigin);

  const allowHeaders = (headers.get('access-control-allow-headers') ?? '')
    .split(',')
    .map((header) => header.trim().toLowerCase())
    .filter(Boolean);

  if (!allowHeaders.includes('authorization')) {
    throw new Error(
      `Expected access-control-allow-headers to include "Authorization", got "${headers.get('access-control-allow-headers') ?? '<missing>'}"`,
    );
  }
}

export function validateCorsRejectResponse(headers, unapprovedOrigin) {
  const actualOrigin = headers.get('access-control-allow-origin');
  if (actualOrigin !== null && actualOrigin !== '') {
    throw new Error(
      `Expected no access-control-allow-origin for unapproved origin "${unapprovedOrigin}", got "${actualOrigin}"`,
    );
  }
}
