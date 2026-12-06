// -----------------------------------------------------------------------------
// OAuth 2 for a Google service account, the "JWT bearer" flow, with node:crypto
// only (no Google library: 256 MB sandbox, one runtime dependency):
//
//   1. a JWT signed RS256 with the private key of the JSON:
//      { iss: client_email, scope, aud: TOKEN_URL, iat, exp: iat + 3600 }
//   2. POST TOKEN_URL  grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer
//                      &assertion=<JWT>
//      → 200 { access_token, expires_in, token_type: "Bearer" }
//      → 400 { error: "invalid_grant", error_description } when Google does
//        not know the account or the key (observed on 06/12/2026:
//        "Invalid grant: account not found", test/fixtures/fcm/).
//
// The token is cached until 5 minutes before it expires, one request at a
// time. The token address of the JSON (`token_uri`) is NOT used: a pasted file
// must not send a signed assertion anywhere but Google.
// -----------------------------------------------------------------------------

import crypto from 'node:crypto';
import { ERROR_KINDS, FcmError } from './errors.js';
import { httpPost } from './http.js';

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
export const GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
export const ASSERTION_LIFETIME_S = 3600;
// A token is renewed this long before Google says it expires, in the
// background while it is still valid: a Gladys message (acked within 5 s)
// almost never waits for Google's token endpoint.
export const RENEW_MARGIN_MS = 5 * 60 * 1000;
// Within this of its expiry, a token is not handed out any more.
export const EXPIRY_GUARD_MS = 60 * 1000;

// Google project ids: 6 to 30 lowercase letters, digits and hyphens (old
// projects may carry a domain prefix, "example.com:project").
const PROJECT_ID = /^(?:[a-z0-9.-]+:)?[a-z][a-z0-9-]{4,61}[a-z0-9]$/;

/**
 * Reads the JSON of a service account, as downloaded from the Firebase
 * console (Project settings → Service accounts → Generate new private key).
 * @param {unknown} text
 * @returns {{ projectId: string, clientEmail: string, keyId: string, privateKey: crypto.KeyObject }}
 */
export function parseServiceAccount(text) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (raw === '') {
    throw new FcmError(ERROR_KINDS.NOT_CONFIGURED, 'No service account');
  }
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new FcmError(ERROR_KINDS.INVALID_JSON, 'The service account is not JSON');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new FcmError(ERROR_KINDS.INVALID_JSON, 'The service account is not a JSON object');
  }
  const field = (name) => (typeof json[name] === 'string' ? json[name].trim() : '');
  const missing = ['project_id', 'client_email', 'private_key'].find((name) => !field(name));
  if (json.type !== 'service_account' || missing) {
    throw new FcmError(ERROR_KINDS.NOT_SERVICE_ACCOUNT, 'Not a service account key', {
      detail: missing ?? 'type',
    });
  }
  const projectId = field('project_id');
  if (!PROJECT_ID.test(projectId)) {
    throw new FcmError(ERROR_KINDS.NOT_SERVICE_ACCOUNT, 'Project id unreadable', {
      detail: 'project_id',
    });
  }
  let privateKey;
  try {
    // A key copied through another JSON layer keeps "\n" as two characters.
    privateKey = crypto.createPrivateKey(field('private_key').replace(/\\n/g, '\n'));
  } catch {
    throw new FcmError(ERROR_KINDS.INVALID_PRIVATE_KEY, 'The private key cannot be read');
  }
  if (privateKey.asymmetricKeyType !== 'rsa') {
    throw new FcmError(ERROR_KINDS.INVALID_PRIVATE_KEY, 'The private key is not RSA');
  }
  return {
    projectId,
    clientEmail: field('client_email'),
    keyId: field('private_key_id'),
    privateKey,
  };
}

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * The signed assertion exchanged for an access token.
 * @param {ReturnType<typeof parseServiceAccount>} account
 * @param {number} nowMs
 */
export function signAssertion(account, nowMs) {
  const iat = Math.floor(nowMs / 1000);
  const header = { alg: 'RS256', typ: 'JWT', ...(account.keyId ? { kid: account.keyId } : {}) };
  const claims = {
    iss: account.clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + ASSERTION_LIFETIME_S,
  };
  const unsigned = `${base64url(header)}.${base64url(claims)}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), account.privateKey);
  return `${unsigned}.${signature.toString('base64url')}`;
}

const parseJson = (body) => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

/**
 * The error of a token answer that is not a success.
 * @param {{ status: number, body: string }} response
 */
export function tokenError({ status, body }) {
  const json = parseJson(body);
  const code = typeof json?.error === 'string' ? json.error : '';
  const description = typeof json?.error_description === 'string' ? json.error_description : '';
  if (status === 429) {
    return new FcmError(ERROR_KINDS.THROTTLED, 'Token endpoint throttled (HTTP 429)', { status });
  }
  if (status >= 500) {
    return new FcmError(ERROR_KINDS.UNAVAILABLE, `Token endpoint failed (HTTP ${status})`, {
      status,
    });
  }
  if (code === 'invalid_grant' && /short-lived|iat|exp|timeframe/i.test(description)) {
    return new FcmError(ERROR_KINDS.CLOCK_SKEW, `Token refused: ${description}`, { status });
  }
  if (status >= 400 && status < 500) {
    return new FcmError(ERROR_KINDS.KEY_REFUSED, `Token refused: ${code} ${description}`.trim(), {
      status,
      detail: description.slice(0, 60) || code || `HTTP ${status}`,
    });
  }
  return new FcmError(ERROR_KINDS.UNAVAILABLE, `Unexpected token answer (HTTP ${status})`, {
    status,
  });
}

export class TokenSource {
  /**
   * @param {object} options
   * @param {ReturnType<typeof parseServiceAccount>} options.account
   * @param {typeof httpPost} [options.request]
   * @param {() => number} [options.now] milliseconds
   */
  constructor({ account, request = httpPost, now = () => Date.now() }) {
    this.account = account;
    this.request = request;
    this.now = now;
    this.cached = null; // { token, renewAt, expiresAt }
    this.pending = null;
  }

  /** Forgets the cached token (FCM said it is not valid any more). */
  invalidate(token) {
    if (!token || this.cached?.token === token) {
      this.cached = null;
    }
  }

  /**
   * A valid access token, from the cache or from Google.
   * @param {{ timeoutMs?: number }} [options]
   * @returns {Promise<string>}
   */
  async get({ timeoutMs = 10_000 } = {}) {
    const now = this.now();
    if (this.cached && now < this.cached.renewAt) {
      return this.cached.token;
    }
    if (!this.pending) {
      this.pending = this.fetch(timeoutMs).finally(() => {
        this.pending = null;
      });
    }
    if (this.cached && now < this.cached.expiresAt - EXPIRY_GUARD_MS) {
      // Still valid: renewed in the background, a failure said by the next call.
      this.pending.catch(() => {});
      return this.cached.token;
    }
    return this.pending;
  }

  async fetch(timeoutMs) {
    const started = this.now();
    const body = new URLSearchParams({
      grant_type: GRANT_TYPE,
      assertion: signAssertion(this.account, started),
    }).toString();
    let response;
    try {
      response = await this.request(TOKEN_URL, {
        body,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        timeoutMs,
      });
    } catch (err) {
      throw new FcmError(ERROR_KINDS.UNREACHABLE, `Token endpoint unreachable: ${err?.message}`);
    }
    if (response.status !== 200) {
      throw tokenError(response);
    }
    const json = parseJson(response.body);
    const token = typeof json?.access_token === 'string' ? json.access_token : '';
    const expiresIn = Number(json?.expires_in);
    if (token === '') {
      throw new FcmError(ERROR_KINDS.UNAVAILABLE, 'Token answer without access_token');
    }
    const lifetimeMs = (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000;
    this.cached = {
      token,
      renewAt: started + Math.max(lifetimeMs - RENEW_MARGIN_MS, lifetimeMs / 2),
      expiresAt: started + lifetimeMs,
    };
    return token;
  }
}
