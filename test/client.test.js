// -----------------------------------------------------------------------------
// The FCM HTTP v1 client against the fake Google: the request of the
// documentation, every documented error code mapped to its kind, the real
// 401 of an invalid access token (test/fixtures/fcm/), the dry run.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { TokenSource, parseServiceAccount } from '../src/fcm/auth.js';
import { FcmClient, sendError, sendUrl } from '../src/fcm/client.js';
import { ERROR_KINDS } from '../src/fcm/errors.js';
import {
  ANSWERS,
  OBSERVED,
  PROJECT_ID,
  TOKENS,
  createFakeGoogle,
  googleError,
  serviceAccountJson,
} from './helpers/fakeGoogle.js';

const NOW = Date.parse('2026-12-06T10:00:00Z');

function setup({ clock = () => 0 } = {}) {
  const google = createFakeGoogle({ now: () => NOW });
  const tokens = new TokenSource({
    account: parseServiceAccount(serviceAccountJson()),
    request: google.request,
    now: () => NOW,
  });
  const client = new FcmClient({
    projectId: PROJECT_ID,
    tokens,
    request: google.request,
    clock,
  });
  return { google, tokens, client };
}

const message = (extra = {}) => ({ token: TOKENS.phone, notification: { title: 'Hi' }, ...extra });

test('a message is posted to the project with the bearer token, and its name returned', async () => {
  const { google, client } = setup();
  const name = await client.send(message(), { timeoutMs: 1234 });
  assert.equal(name, `projects/${PROJECT_ID}/messages/0:1%test`);
  const [call] = google.sendCalls;
  assert.equal(call.url, `https://fcm.googleapis.com/v1/projects/${PROJECT_ID}/messages:send`);
  assert.equal(call.url, sendUrl(PROJECT_ID));
  assert.match(call.headers.authorization, /^Bearer ya29\./);
  assert.equal(call.timeoutMs, 1234);
  assert.deepEqual(JSON.parse(call.body), { message: message() });
});

test('a dry run says validate_only and delivers nothing', async () => {
  const { google, client } = setup();
  assert.equal(
    await client.send(message(), { validateOnly: true }),
    `projects/${PROJECT_ID}/messages/fake_message_id`,
  );
  assert.equal(JSON.parse(google.sendCalls[0].body).validate_only, true);
  assert.equal(google.sent.length, 0);
});

test('a token no longer registered: unregistered, even on a dry run', async () => {
  const { client } = setup();
  await assert.rejects(client.send(message({ token: TOKENS.old })), {
    kind: ERROR_KINDS.UNREGISTERED,
  });
  await assert.rejects(client.send(message({ token: TOKENS.old }), { validateOnly: true }), {
    kind: ERROR_KINDS.UNREGISTERED,
  });
});

test('an access token revoked early: one new token, one more try', async () => {
  const { google, client } = setup();
  await client.send(message());
  google.issued.clear(); // Google forgets the token it gave
  await client.send(message());
  assert.equal(google.tokenCalls, 2);
  assert.equal(google.sent.length, 2);
});

test('the real 401 twice in a row: the key is refused', async () => {
  const { google, client } = setup();
  const observed = { status: 401, headers: {}, body: OBSERVED.unauthenticated.body };
  google.queue.push(observed, observed);
  await assert.rejects(client.send(message()), { kind: ERROR_KINDS.KEY_REFUSED });
  assert.equal(google.sendCalls.length, 2);
});

test('every documented error code has its kind', () => {
  const cases = [
    [ANSWERS.unregistered(), ERROR_KINDS.UNREGISTERED],
    [ANSWERS.quota(), ERROR_KINDS.THROTTLED],
    [ANSWERS.mismatch(), ERROR_KINDS.WRONG_PROJECT],
    [ANSWERS.disabled(), ERROR_KINDS.API_DISABLED],
    [ANSWERS.unavailable(), ERROR_KINDS.UNAVAILABLE],
    [googleError(500, 'INTERNAL', 'Internal error', 'INTERNAL'), ERROR_KINDS.UNAVAILABLE],
    [
      googleError(401, 'UNAUTHENTICATED', 'Auth error from APNS', 'THIRD_PARTY_AUTH_ERROR'),
      ERROR_KINDS.THIRD_PARTY_AUTH,
    ],
    [googleError(403, 'PERMISSION_DENIED', 'Permission denied'), ERROR_KINDS.PERMISSION_DENIED],
    [
      googleError(
        400,
        'INVALID_ARGUMENT',
        'The registration token is not a valid FCM registration token',
        'INVALID_ARGUMENT',
      ),
      ERROR_KINDS.INVALID_RECIPIENT,
    ],
    [
      googleError(400, 'INVALID_ARGUMENT', 'Invalid JSON payload', 'INVALID_ARGUMENT'),
      ERROR_KINDS.REFUSED,
    ],
    [{ status: 401, body: OBSERVED.unauthenticated.body }, ERROR_KINDS.KEY_REFUSED],
    [{ status: 502, body: '<html>Bad gateway</html>' }, ERROR_KINDS.UNAVAILABLE],
  ];
  for (const [response, kind] of cases) {
    assert.equal(sendError(response, {}).kind, kind, response.body);
  }
  // A topic has no registration: a 404 there is not a dead token.
  assert.equal(
    sendError({ status: 404, body: '{}' }, { topic: 'family' }).kind,
    ERROR_KINDS.REFUSED,
  );
  assert.equal(
    sendError(googleError(400, 'INVALID_ARGUMENT', 'Invalid JSON payload')).detail,
    'Invalid JSON payload',
  );
});

test('the fake checks what the documentation says: one target, string data, reserved keys', async () => {
  const { client } = setup();
  await assert.rejects(client.send({ token: TOKENS.phone, topic: 'x' }), {
    kind: ERROR_KINDS.REFUSED,
  });
  await assert.rejects(client.send(message({ data: { n: 1 } })), { kind: ERROR_KINDS.REFUSED });
  await assert.rejects(client.send(message({ data: { from: 'x' } })), {
    kind: ERROR_KINDS.REFUSED,
  });
  await assert.rejects(client.send(message({ token: 'short' })), {
    kind: ERROR_KINDS.INVALID_RECIPIENT,
  });
});

test('network: before the body left, unreachable; after, uncertain', async () => {
  const { google, client } = setup();
  await client.tokens.get();
  google.queue.push({ error: 'connect ECONNREFUSED', code: 'ECONNREFUSED', sent: false });
  await assert.rejects(client.send(message()), { kind: ERROR_KINDS.UNREACHABLE });
  google.queue.push({ error: 'Timed out', code: 'ETIMEDOUT', sent: true });
  await assert.rejects(client.send(message()), { kind: ERROR_KINDS.UNCERTAIN, uncertain: true });
});

test('one deadline for the whole send: token, request and retry share it', async () => {
  let elapsed = 0;
  const { google, client } = setup({ clock: () => elapsed });
  const slow = google.request;
  // Every exchange with Google takes 1.5 s of the test clock.
  const request = async (url, options) => {
    elapsed += 1500;
    return slow(url, options);
  };
  client.request = request;
  client.tokens.request = request;
  await client.send(message(), { timeoutMs: 4000 });
  // The token took 1.5 s: the send had what was left.
  assert.equal(google.calls[0].timeoutMs, 4000);
  assert.equal(google.sendCalls[0].timeoutMs, 2500);
  // A 401 with 1 s left: no new token, no second try.
  google.issued.clear();
  elapsed = 0;
  const started = google.calls.length;
  await assert.rejects(client.send(message(), { timeoutMs: 2500 }), {
    kind: ERROR_KINDS.KEY_REFUSED,
  });
  assert.equal(google.calls.length - started, 1);
  // The token alone ate the deadline: nothing is sent.
  client.tokens.invalidate();
  elapsed = 0;
  await assert.rejects(client.send(message(), { timeoutMs: 1000 }), {
    kind: ERROR_KINDS.UNREACHABLE,
  });
  assert.equal(google.sendCalls.length, 2);
});
