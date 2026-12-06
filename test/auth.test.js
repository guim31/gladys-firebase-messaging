// -----------------------------------------------------------------------------
// The service account and the OAuth 2 token: what the JSON must hold, the JWT
// Google checks, the cache, and the answers of the token endpoint (the real
// one for an unknown account, test/fixtures/fcm/).
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  ASSERTION_LIFETIME_S,
  SCOPE,
  TOKEN_URL,
  TokenSource,
  parseServiceAccount,
  signAssertion,
  tokenError,
} from '../src/fcm/auth.js';
import { ERROR_KINDS } from '../src/fcm/errors.js';
import {
  CLIENT_EMAIL,
  OBSERVED,
  PROJECT_ID,
  createFakeGoogle,
  revokedServiceAccountJson,
  serviceAccountJson,
} from './helpers/fakeGoogle.js';

const NOW = Date.parse('2026-12-06T10:00:00Z');

const kindOf = (fn) => {
  try {
    fn();
  } catch (err) {
    return err.kind;
  }
  return null;
};

test('a service account JSON from the console is read', () => {
  const account = parseServiceAccount(serviceAccountJson());
  assert.equal(account.projectId, PROJECT_ID);
  assert.equal(account.clientEmail, CLIENT_EMAIL);
  assert.equal(account.keyId, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(account.privateKey.asymmetricKeyType, 'rsa');
});

test('a JSON pasted on one line (the form drops the line breaks) still reads', () => {
  const oneLine = serviceAccountJson().replace(/\n\s*/g, ' ');
  assert.equal(parseServiceAccount(oneLine).projectId, PROJECT_ID);
  // Copied through another JSON layer: "\n" left as two characters.
  const json = JSON.parse(serviceAccountJson());
  json.private_key = json.private_key.replace(/\n/g, '\\n');
  assert.equal(parseServiceAccount(JSON.stringify(json)).projectId, PROJECT_ID);
});

test('what is not a service account says why', () => {
  const json = JSON.parse(serviceAccountJson());
  assert.equal(
    kindOf(() => parseServiceAccount('')),
    ERROR_KINDS.NOT_CONFIGURED,
  );
  assert.equal(
    kindOf(() => parseServiceAccount('{"type": "service_account",')),
    ERROR_KINDS.INVALID_JSON,
  );
  assert.equal(
    kindOf(() => parseServiceAccount('[1]')),
    ERROR_KINDS.INVALID_JSON,
  );
  // google-services.json of an app: no private key.
  assert.equal(
    kindOf(() => parseServiceAccount('{"project_info": {"project_id": "x"}}')),
    ERROR_KINDS.NOT_SERVICE_ACCOUNT,
  );
  assert.equal(
    kindOf(() => parseServiceAccount(JSON.stringify({ ...json, client_email: undefined }))),
    ERROR_KINDS.NOT_SERVICE_ACCOUNT,
  );
  assert.equal(
    kindOf(() => parseServiceAccount(JSON.stringify({ ...json, project_id: 'Not A Project' }))),
    ERROR_KINDS.NOT_SERVICE_ACCOUNT,
  );
  assert.equal(
    kindOf(() => parseServiceAccount(JSON.stringify({ ...json, private_key: 'not a key' }))),
    ERROR_KINDS.INVALID_PRIVATE_KEY,
  );
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  assert.equal(
    kindOf(() =>
      parseServiceAccount(
        JSON.stringify({ ...json, private_key: ec.export({ type: 'pkcs8', format: 'pem' }) }),
      ),
    ),
    ERROR_KINDS.INVALID_PRIVATE_KEY,
  );
});

test('the assertion is the JWT of the documentation, signed RS256', () => {
  const account = parseServiceAccount(serviceAccountJson());
  const jwt = signAssertion(account, NOW);
  const [header, claims, signature] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), {
    alg: 'RS256',
    typ: 'JWT',
    kid: account.keyId,
  });
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), {
    iss: CLIENT_EMAIL,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: NOW / 1000,
    exp: NOW / 1000 + ASSERTION_LIFETIME_S,
  });
  const publicKey = crypto.createPublicKey(account.privateKey);
  assert.ok(
    crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${header}.${claims}`),
      publicKey,
      Buffer.from(signature, 'base64url'),
    ),
  );
});

test('the token address of the JSON is never used: only Google gets the assertion', async () => {
  const json = JSON.parse(serviceAccountJson());
  json.token_uri = 'https://attacker.example/token';
  const google = createFakeGoogle({ now: () => NOW });
  const tokens = new TokenSource({
    account: parseServiceAccount(JSON.stringify(json)),
    request: google.request,
    now: () => NOW,
  });
  await tokens.get();
  assert.deepEqual(
    google.calls.map((call) => call.url),
    [TOKEN_URL],
  );
  assert.equal(google.calls[0].headers['content-type'], 'application/x-www-form-urlencoded');
});

test('the token is cached until 5 minutes before it expires, one request at a time', async () => {
  let now = NOW;
  const google = createFakeGoogle({ now: () => now });
  const tokens = new TokenSource({
    account: parseServiceAccount(serviceAccountJson()),
    request: google.request,
    now: () => now,
  });
  const [a, b] = await Promise.all([tokens.get(), tokens.get()]);
  assert.equal(a, b);
  assert.equal(google.tokenCalls, 1);
  now += 54 * 60 * 1000;
  assert.equal(await tokens.get(), a);
  now += 2 * 60 * 1000; // 56 min: inside the 5 min margin of the 3599 s token
  // Still valid: handed out at once, renewed in the background.
  assert.equal(await tokens.get(), a);
  await tokens.pending;
  assert.equal(google.tokenCalls, 2);
  const renewed = await tokens.get();
  assert.notEqual(renewed, a);
  // Within a minute of its expiry, a token is not handed out: the call waits.
  google.issued.clear();
  now += 59 * 60 * 1000;
  google.tokenQueue.push({ status: 503, headers: {}, body: '' });
  await assert.rejects(tokens.get(), { kind: ERROR_KINDS.UNAVAILABLE });
  assert.equal(google.tokenCalls, 2);
  assert.notEqual(await tokens.get(), renewed);
  assert.equal(google.tokenCalls, 3);
  tokens.invalidate('another token');
  await tokens.get();
  assert.equal(google.tokenCalls, 3);
  tokens.invalidate();
  await tokens.get();
  assert.equal(google.tokenCalls, 4);
});

test('a key deleted in the console is refused by Google: key_refused', async () => {
  const google = createFakeGoogle({ now: () => NOW });
  const tokens = new TokenSource({
    account: parseServiceAccount(revokedServiceAccountJson()),
    request: google.request,
    now: () => NOW,
  });
  await assert.rejects(tokens.get(), { kind: ERROR_KINDS.KEY_REFUSED });
});

test('the real answer for an unknown service account is key_refused, with its words', () => {
  const error = tokenError(OBSERVED.accountNotFound);
  assert.equal(error.kind, ERROR_KINDS.KEY_REFUSED);
  assert.equal(error.detail, 'Invalid grant: account not found');
});

test('a clock off by hours is told apart, 429 and 5xx are not the key', async () => {
  const google = createFakeGoogle({ now: () => NOW });
  const tokens = new TokenSource({
    account: parseServiceAccount(serviceAccountJson()),
    request: google.request,
    now: () => NOW - 3 * 3600 * 1000,
  });
  await assert.rejects(tokens.get(), { kind: ERROR_KINDS.CLOCK_SKEW });
  assert.equal(tokenError({ status: 429, body: '' }).kind, ERROR_KINDS.THROTTLED);
  assert.equal(tokenError({ status: 503, body: '<html>' }).kind, ERROR_KINDS.UNAVAILABLE);
  assert.equal(
    tokenError({ status: 401, body: '{"error":"invalid_client"}' }).kind,
    ERROR_KINDS.KEY_REFUSED,
  );
});

test('Google out of reach while asking a token: unreachable', async () => {
  const google = createFakeGoogle({ now: () => NOW });
  google.tokenQueue.push({ error: 'getaddrinfo EAI_AGAIN', code: 'EAI_AGAIN', sent: false });
  const tokens = new TokenSource({
    account: parseServiceAccount(serviceAccountJson()),
    request: google.request,
    now: () => NOW,
  });
  await assert.rejects(tokens.get(), { kind: ERROR_KINDS.UNREACHABLE });
  // The failure is not cached: the next call asks again.
  assert.match(await tokens.get(), /^ya29\./);
});
