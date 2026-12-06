// -----------------------------------------------------------------------------
// Client of the FCM HTTP v1 API:
//
//   POST https://fcm.googleapis.com/v1/projects/{projectId}/messages:send
//   Authorization: Bearer <OAuth 2 token of the service account>
//   { validate_only?: boolean, message: { token | topic, notification?, data?,
//                                         android?, apns?, webpush? } }
//   → 200 { name: "projects/{projectId}/messages/{id}" }
//
// Errors follow the Google API format,
//   { error: { code, message, status, details: [{ "@type":
//     "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }] } }
// with the FCM error codes of
// https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode:
//   UNREGISTERED (404)          the app instance is gone: the token is dead
//   INVALID_ARGUMENT (400)      a malformed message or token
//   SENDER_ID_MISMATCH (403)    the token belongs to another Firebase project
//   QUOTA_EXCEEDED (429)        too many messages (project, device or topic)
//   THIRD_PARTY_AUTH_ERROR (401) APNs certificate or web push key refused
//   UNAVAILABLE (503), INTERNAL (500)
// and the generic ones: 401 UNAUTHENTICATED (access token not valid, observed
// on 06/12/2026, test/fixtures/fcm/), 403 PERMISSION_DENIED (role missing, or
// the API disabled: reason SERVICE_DISABLED).
//
// `validate_only: true` runs every check (token registered included) without
// delivering anything: the "Check" action uses it.
// -----------------------------------------------------------------------------

import { ERROR_KINDS, FcmError } from './errors.js';
import { httpPost } from './http.js';

// Below this, a retry after a 401 would not have the time for a token and a send.
export const RETRY_MIN_MS = 1500;

export const API_ROOT = 'https://fcm.googleapis.com/v1/projects';
const FCM_ERROR_TYPE = 'type.googleapis.com/google.firebase.fcm.v1.FcmError';
const ERROR_INFO_TYPE = 'type.googleapis.com/google.rpc.ErrorInfo';

export const sendUrl = (projectId) => `${API_ROOT}/${encodeURIComponent(projectId)}/messages:send`;

const parseJson = (body) => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

/**
 * The error of a send answer that is not a success.
 * @param {{ status: number, body: string }} response
 * @param {{ topic?: string }} message what was sent (a topic has no registration)
 */
export function sendError({ status, body }, message = {}) {
  const error = parseJson(body)?.error ?? {};
  const details = Array.isArray(error.details) ? error.details : [];
  const fcmCode = details.find((entry) => entry?.['@type'] === FCM_ERROR_TYPE)?.errorCode ?? '';
  const reason = details.find((entry) => entry?.['@type'] === ERROR_INFO_TYPE)?.reason ?? '';
  const text = typeof error.message === 'string' ? error.message : '';
  const label = `HTTP ${status} ${fcmCode || error.status || ''}`.trim();
  const make = (kind, extra = {}) =>
    new FcmError(kind, `FCM refused the message (${label}): ${text}`.slice(0, 300), {
      status,
      ...extra,
    });

  // These refusals come after FCM accepted the access token: they prove the
  // service account works (a 429 or a 5xx proves nothing).
  const accepted = { keyAccepted: true };
  if (fcmCode === 'UNREGISTERED' || (status === 404 && !message.topic)) {
    return make(ERROR_KINDS.UNREGISTERED, accepted);
  }
  if (fcmCode === 'SENDER_ID_MISMATCH') {
    return make(ERROR_KINDS.WRONG_PROJECT, accepted);
  }
  if (fcmCode === 'THIRD_PARTY_AUTH_ERROR') {
    return make(ERROR_KINDS.THIRD_PARTY_AUTH, accepted);
  }
  if (fcmCode === 'QUOTA_EXCEEDED' || status === 429) {
    return make(ERROR_KINDS.THROTTLED);
  }
  if (status === 401) {
    return make(ERROR_KINDS.KEY_REFUSED, { detail: 'UNAUTHENTICATED' });
  }
  if (status === 403) {
    const disabled = reason === 'SERVICE_DISABLED' || /has not been used|is disabled/i.test(text);
    return make(disabled ? ERROR_KINDS.API_DISABLED : ERROR_KINDS.PERMISSION_DENIED);
  }
  if (status === 400 && /registration token/i.test(text)) {
    return make(ERROR_KINDS.INVALID_RECIPIENT, accepted);
  }
  if (status >= 400 && status < 500) {
    return make(ERROR_KINDS.REFUSED, { ...accepted, detail: text.slice(0, 80) || label });
  }
  // 5xx: FCM says to retry later; the message was not taken.
  return make(ERROR_KINDS.UNAVAILABLE);
}

export class FcmClient {
  /**
   * @param {object} options
   * @param {string} options.projectId
   * @param {import('./auth.js').TokenSource} options.tokens
   * @param {typeof httpPost} [options.request]
   */
  constructor({ projectId, tokens, request = httpPost, clock = () => performance.now() }) {
    this.projectId = projectId;
    this.tokens = tokens;
    this.request = request;
    // Monotonic milliseconds: the deadline of one send, token included.
    this.clock = clock;
  }

  /**
   * Sends one message. Resolves with the message name FCM gives it.
   * @param {object} message the `message` object of the API
   * @param {{ timeoutMs?: number, validateOnly?: boolean }} [options] `timeoutMs`
   *   bounds the whole send: the token, the request and the retry on a 401
   * @returns {Promise<string>}
   */
  async send(message, { timeoutMs = 10_000, validateOnly = false } = {}) {
    const body = JSON.stringify({ ...(validateOnly ? { validate_only: true } : {}), message });
    const deadline = this.clock() + timeoutMs;
    const left = () => Math.floor(deadline - this.clock());
    for (let attempt = 0; ; attempt += 1) {
      if (left() <= 0) {
        throw new FcmError(ERROR_KINDS.UNREACHABLE, 'No time left before the deadline');
      }
      const token = await this.tokens.get({ timeoutMs: left() });
      if (left() <= 0) {
        throw new FcmError(ERROR_KINDS.UNREACHABLE, 'The token came too late to send');
      }
      let response;
      try {
        response = await this.request(sendUrl(this.projectId), {
          body,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            authorization: `Bearer ${token}`,
          },
          timeoutMs: left(),
        });
      } catch (err) {
        // Before the body left, the message surely did not go; after, maybe.
        throw err?.sent === false
          ? new FcmError(ERROR_KINDS.UNREACHABLE, `FCM unreachable: ${err.message}`)
          : new FcmError(ERROR_KINDS.UNCERTAIN, `No answer from FCM: ${err?.message}`);
      }
      if (response.status === 200) {
        const name = parseJson(response.body)?.name;
        return typeof name === 'string' ? name : '';
      }
      // A cached token revoked or expired early: one new token, one more try,
      // if the deadline leaves room for both.
      if (
        response.status === 401 &&
        attempt === 0 &&
        left() >= RETRY_MIN_MS &&
        !/THIRD_PARTY/.test(response.body)
      ) {
        this.tokens.invalidate(token);
        continue;
      }
      throw sendError(response, message);
    }
  }
}
