// -----------------------------------------------------------------------------
// An in-memory Google: the OAuth 2 token endpoint and the FCM HTTP v1 send
// endpoint, answering as their documentation says, with the answers observed
// on 06/12/2026 where a real request could be made without an account
// (test/fixtures/fcm/: an unknown service account, an invalid access token).
//
// Token endpoint (https://developers.google.com/identity/protocols/oauth2/service-account):
//   form grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=<JWT>
//   JWT RS256 { iss, scope, aud: token URL, iat, exp ≤ iat + 3600 }, checked
//   against the public key of the account → { access_token, expires_in: 3599 }
//   or 400 invalid_grant.
// Send endpoint (https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send):
//   Bearer token, exactly one of token/topic/condition, data values strings,
//   reserved data keys refused, 4096 bytes of payload → { name } or the
//   Google error format with an FcmError detail.
//
// The service account is generated at run time: no private key in the
// repository, even a test one.
// -----------------------------------------------------------------------------

import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/fcm/${name}.json`, import.meta.url), 'utf8'));

export const OBSERVED = {
  accountNotFound: fixture('token-400-account-not-found'),
  unauthenticated: fixture('send-401-unauthenticated'),
};

export const PROJECT_ID = 'gladys-home-test';
export const CLIENT_EMAIL = `firebase-adminsdk-test@${PROJECT_ID}.iam.gserviceaccount.com`;
// Invented tokens, shaped like real ones (base64url, a colon, ~160 characters).
export const TOKENS = {
  phone: `dPhOnE0123456789abcdef:APA91b${'x'.repeat(130)}PHONE1`,
  tablet: `eTaBlEt0123456789abcde:APA91b${'y'.repeat(130)}TABLE2`,
  old: `fOlDtOkEn0123456789abc:APA91b${'z'.repeat(130)}OLDTK3`,
};

let keys = null;
const keyPair = () => {
  keys ??= crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return keys;
};

/** A service account JSON, as the Firebase console downloads it. */
export function serviceAccountJson({ projectId = PROJECT_ID, privateKey } = {}) {
  const pem = (privateKey ?? keyPair().privateKey).export({ type: 'pkcs8', format: 'pem' });
  return JSON.stringify(
    {
      type: 'service_account',
      project_id: projectId,
      private_key_id: '0123456789abcdef0123456789abcdef01234567',
      private_key: pem,
      client_email: CLIENT_EMAIL,
      client_id: '100000000000000000000',
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      token_uri: 'https://oauth2.googleapis.com/token',
      auth_provider_x509_cert_url: 'https://www.googleapis.com/oauth2/v1/certs',
      client_x509_cert_url: `https://www.googleapis.com/robot/v1/metadata/x509/${encodeURIComponent(CLIENT_EMAIL)}`,
      universe_domain: 'googleapis.com',
    },
    null,
    2,
  );
}

/** A service account signed with another key (deleted in the console). */
export const revokedServiceAccountJson = () =>
  serviceAccountJson({
    privateKey: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey,
  });

const json = (status, body, headers = {}) => ({
  status,
  headers: { 'content-type': 'application/json; charset=UTF-8', ...headers },
  body: JSON.stringify(body),
});

/** The Google error format, with an FcmError detail when `fcmCode` is given. */
export function googleError(code, status, message, fcmCode) {
  return json(code, {
    error: {
      code,
      message,
      status,
      ...(fcmCode
        ? {
            details: [
              {
                '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
                errorCode: fcmCode,
              },
            ],
          }
        : {}),
    },
  });
}

export const ANSWERS = {
  unregistered: () =>
    googleError(404, 'NOT_FOUND', 'Requested entity was not found.', 'UNREGISTERED'),
  quota: () =>
    googleError(
      429,
      'RESOURCE_EXHAUSTED',
      'Quota exceeded for quota metric of service fcm.googleapis.com.',
      'QUOTA_EXCEEDED',
    ),
  mismatch: () => googleError(403, 'PERMISSION_DENIED', 'SenderId mismatch', 'SENDER_ID_MISMATCH'),
  disabled: () =>
    json(403, {
      error: {
        code: 403,
        message: `Firebase Cloud Messaging API has not been used in project 100000000000 before or it is disabled.`,
        status: 'PERMISSION_DENIED',
        details: [
          { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' },
        ],
      },
    }),
  unavailable: () => googleError(503, 'UNAVAILABLE', 'The service is currently unavailable.'),
};

const RESERVED = /^(from|notification|message_type|google.*|gcm.*)$/i;

/**
 * @param {object} [options]
 * @param {() => number} [options.now] milliseconds, the clock of the test
 */
export function createFakeGoogle({ now = () => Date.now() } = {}) {
  const fake = {
    calls: [],
    tokenCalls: 0,
    issued: new Set(),
    registered: new Set(Object.values(TOKENS).filter((token) => token !== TOKENS.old)),
    /** Next answers forced by a test: a response, or { error, sent } for a network failure. */
    queue: [],
    /** Forced answers of the token endpoint. */
    tokenQueue: [],
    sent: [],

    async request(url, { body, headers, timeoutMs }) {
      fake.calls.push({ url, body, headers, timeoutMs });
      const isToken = url === 'https://oauth2.googleapis.com/token';
      const forced = isToken ? fake.tokenQueue.shift() : fake.queue.shift();
      if (forced?.error) {
        const error = new Error(forced.error);
        error.code = forced.code ?? 'ECONNRESET';
        error.sent = forced.sent;
        throw error;
      }
      if (forced) {
        return forced;
      }
      return isToken ? fake.token(body) : fake.send(url, body, headers);
    },

    token(body) {
      fake.tokenCalls += 1;
      const form = new URLSearchParams(body);
      if (form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
        return json(400, {
          error: 'unsupported_grant_type',
          error_description: 'Invalid grant_type',
        });
      }
      const [header, claims, signature] = String(form.get('assertion')).split('.');
      const valid =
        signature &&
        crypto.verify(
          'RSA-SHA256',
          Buffer.from(`${header}.${claims}`),
          keyPair().publicKey,
          Buffer.from(signature, 'base64url'),
        );
      if (!valid) {
        return json(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
      }
      const payload = JSON.parse(Buffer.from(claims, 'base64url').toString());
      const nowS = Math.floor(now() / 1000);
      if (payload.iss !== CLIENT_EMAIL) {
        return {
          status: OBSERVED.accountNotFound.status,
          headers: {},
          body: OBSERVED.accountNotFound.body,
        };
      }
      if (
        payload.aud !== 'https://oauth2.googleapis.com/token' ||
        payload.scope !== 'https://www.googleapis.com/auth/firebase.messaging' ||
        payload.exp - payload.iat > 3600 ||
        Math.abs(payload.iat - nowS) > 300
      ) {
        return json(400, {
          error: 'invalid_grant',
          error_description:
            'Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values in the JWT claim.',
        });
      }
      const token = `ya29.test-${fake.tokenCalls}`;
      fake.issued.add(token);
      return json(200, { access_token: token, expires_in: 3599, token_type: 'Bearer' });
    },

    send(url, body, headers) {
      const match = /^https:\/\/fcm\.googleapis\.com\/v1\/projects\/([^/]+)\/messages:send$/.exec(
        url,
      );
      const bearer = /^Bearer (.+)$/.exec(headers?.authorization ?? '')?.[1];
      if (!bearer || !fake.issued.has(bearer)) {
        return {
          status: OBSERVED.unauthenticated.status,
          headers: {},
          body: OBSERVED.unauthenticated.body,
        };
      }
      if (!match || decodeURIComponent(match[1]) !== PROJECT_ID) {
        return googleError(403, 'PERMISSION_DENIED', 'Permission denied on resource project.');
      }
      const request = JSON.parse(body);
      const { message } = request;
      const targets = ['token', 'topic', 'condition'].filter((key) => message?.[key] !== undefined);
      if (targets.length !== 1) {
        return googleError(
          400,
          'INVALID_ARGUMENT',
          'Exactly one of token, topic or condition must be set.',
          'INVALID_ARGUMENT',
        );
      }
      const data = message.data ?? {};
      if (Object.values(data).some((value) => typeof value !== 'string')) {
        return googleError(
          400,
          'INVALID_ARGUMENT',
          "Invalid value at 'message.data'",
          'INVALID_ARGUMENT',
        );
      }
      if (Object.keys(data).some((key) => RESERVED.test(key))) {
        return googleError(400, 'INVALID_ARGUMENT', 'Invalid data payload key', 'INVALID_ARGUMENT');
      }
      const size = Buffer.byteLength(JSON.stringify({ ...(message.notification ?? {}), ...data }));
      if (size > 4096) {
        return googleError(400, 'INVALID_ARGUMENT', 'Message is too big', 'INVALID_ARGUMENT');
      }
      if (message.topic !== undefined && !/^[a-zA-Z0-9\-_.~%]+$/.test(message.topic)) {
        return googleError(400, 'INVALID_ARGUMENT', 'Invalid topic name', 'INVALID_ARGUMENT');
      }
      if (message.token !== undefined && !/^[A-Za-z0-9_:-]{32,}$/.test(message.token)) {
        return googleError(
          400,
          'INVALID_ARGUMENT',
          'The registration token is not a valid FCM registration token',
          'INVALID_ARGUMENT',
        );
      }
      if (message.token !== undefined && !fake.registered.has(message.token)) {
        return ANSWERS.unregistered();
      }
      if (request.validate_only) {
        return json(200, { name: `projects/${PROJECT_ID}/messages/fake_message_id` });
      }
      fake.sent.push(message);
      return json(200, { name: `projects/${PROJECT_ID}/messages/0:${fake.sent.length}%test` });
    },

    get sendCalls() {
      return fake.calls.filter((call) => call.url.startsWith('https://fcm.googleapis.com/'));
    },
  };
  fake.request = fake.request.bind(fake);
  return fake;
}

export function createMemoryStore(initial = {}) {
  const store = {
    data: structuredClone(initial),
    saves: 0,
    async load() {
      return structuredClone(store.data);
    },
    async save(data) {
      store.saves += 1;
      store.data = structuredClone(data);
    },
    async flush() {},
  };
  return store;
}
