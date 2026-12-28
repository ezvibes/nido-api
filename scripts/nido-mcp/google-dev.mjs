import { execFile } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { readFile } from 'node:fs/promises';
import { createNidoClient } from './firenze.mjs';

const run = promisify(execFile);
const PROJECT = 'nido-api-9ed65';
const SIGN_IN = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp';
const REFRESH = 'https://securetoken.googleapis.com/v1/token';

export async function readDevConfig(env = process.env) {
  // The existing local Nido client .env identifies the Firebase web project.
  // Read no other env fields; the Firebase web API key is not an admin credential.
  let config;
  try { config = parseEnv(await readFile(env.NIDO_DEV_FIREBASE_CONFIG || new URL('../../client/.env', import.meta.url), 'utf8')); }
  catch { throw new Error('Cannot read Nido dev Firebase web config. Set NIDO_DEV_FIREBASE_CONFIG to the existing client/.env file.'); }
  const account = env.NIDO_GOOGLE_ACCOUNT?.trim().toLowerCase();
  const apiKey = config.VITE_FIREBASE_API_KEY?.trim();
  if (config.VITE_FIREBASE_PROJECT_ID !== PROJECT || !apiKey || !account || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account)) {
    throw new Error('Set NIDO_GOOGLE_ACCOUNT to your existing Nido Dev Google admin email and ensure client/.env targets the dev Firebase project.');
  }
  return { account, apiKey };
}

async function googleAccessToken(account) {
  try {
    const { stdout } = await run('gcloud', ['auth', 'print-access-token', '--account', account, '--quiet'], { timeout: 20000, maxBuffer: 64 * 1024 });
    const token = stdout.trim();
    if (!token || /\s/.test(token)) throw new Error();
    return token;
  } catch { throw new Error('Google CLI session unavailable. Sign in with gcloud using your existing Nido dev admin account; no token was printed.'); }
}

function validatedClaims(token, expectedAccount, now) {
  let p;
  try { p = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { throw new Error('Invalid Firebase token response.'); }
  if (p.aud !== PROJECT || p.iss !== 'https://securetoken.google.com/' + PROJECT || p.email?.toLowerCase() !== expectedAccount ||
      p.email_verified !== true || p.firebase?.sign_in_provider !== 'google.com' || !Number.isFinite(p.exp) || p.exp * 1000 <= now + 60000) {
    throw new Error('Firebase token identity, provider, project or expiry did not match the expected Google admin.');
  }
  // These are local consistency checks, not signature verification.
  // The actual Nido FirebaseAuthGuard verifies the credential remotely.
  return p.exp * 1000;
}

export function createGoogleDevClient({account, apiKey, fetchImpl = globalThis.fetch, getGoogleToken = googleAccessToken, now = Date.now}) {
  if (!account || !apiKey) throw new Error('Missing explicit Google account or Firebase web API key.');
  let session;
  let pending;
  async function post(url, body, type) {
    let res;
    try { res = await fetchImpl(new URL(url + '?key=' + encodeURIComponent(apiKey)), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: {'Content-Type':type, Accept:'application/json'}, body,
    }); } catch { throw new Error('Firebase identity service could not be reached.'); }
    if (!res.ok) throw new Error('Firebase rejected the Google or refresh credential (HTTP ' + res.status + '). No credentials were logged.');
    try { return await res.json(); } catch { throw new Error('Invalid Firebase response.'); }
  }
  async function authenticate() {
    const previous = session;
    session = undefined;
    let data;
    if (previous?.refreshToken) {
      data = await post(REFRESH, new URLSearchParams({grant_type:'refresh_token',refresh_token:previous.refreshToken}).toString(), 'application/x-www-form-urlencoded');
    } else {
      const access = await getGoogleToken(account);
      data = await post(SIGN_IN, JSON.stringify({requestUri:'http://localhost',
        postBody:new URLSearchParams({access_token:access,providerId:'google.com'}).toString(),
        autoCreate:false,returnSecureToken:true,returnIdpCredential:false}), 'application/json');
      if (data.isNewUser || data.needConfirmation) throw new Error('Only an existing linked Google Nido account may be used.');
    }
    const token = data.idToken ?? data.id_token;
    const refreshToken = data.refreshToken ?? data.refresh_token;
    const expiresAt = validatedClaims(token, account, now());
    const client = createNidoClient({token, fetchImpl});
    // Check real Nido Firebase + admin authorization before exposing any tool.
    const check = await client.listRuns({limit:1});
    if (!check || !Array.isArray(check.items)) throw new Error('Unexpected Nido run list contract.');
    session = {client, refreshToken, expiresAt};
    return client;
  }
  async function authorized() {
    if (session && session.expiresAt > now() + 60000) return session.client;
    pending ??= authenticate().finally(() => { pending = undefined; });
    return pending;
  }
  const wrap = (name) => async (input) => (await authorized())[name](input);
  return {
    check: async () => { await authorized(); return {authenticated:true, environment:'dev'}; },
    preview:wrap('preview'),generate:wrap('generate'),preferences:wrap('preferences'),
    priorWeek:wrap('priorWeek'),listRuns:wrap('listRuns'),getRun:wrap('getRun'),
  };
}
