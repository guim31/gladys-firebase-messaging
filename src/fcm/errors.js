// -----------------------------------------------------------------------------
// Error kinds of the integration, and the trigger reasons they fold into.
// Every failure the rest of the code reads carries one `kind`; the texts of
// each are in src/texts.js.
// -----------------------------------------------------------------------------

export const ERROR_KINDS = {
  // Configuration
  NOT_CONFIGURED: 'not_configured',
  INVALID_JSON: 'invalid_json',
  NOT_SERVICE_ACCOUNT: 'not_service_account',
  INVALID_PRIVATE_KEY: 'invalid_private_key',
  // Google refuses the service account
  KEY_REFUSED: 'key_refused',
  CLOCK_SKEW: 'clock_skew',
  API_DISABLED: 'api_disabled',
  PERMISSION_DENIED: 'permission_denied',
  // One recipient
  UNKNOWN_RECIPIENT: 'unknown_recipient',
  UNREGISTERED: 'unregistered',
  INVALID_RECIPIENT: 'invalid_recipient',
  WRONG_PROJECT: 'wrong_project',
  THIRD_PARTY_AUTH: 'third_party_auth',
  // The message
  EMPTY_MESSAGE: 'empty_message',
  INVALID_DATA: 'invalid_data',
  INVALID_IMAGE: 'invalid_image',
  TOO_LARGE: 'too_large',
  REFUSED: 'refused',
  // Limits and network
  DAILY_LIMIT: 'daily_limit',
  THROTTLED: 'throttled',
  UNAVAILABLE: 'unavailable',
  UNREACHABLE: 'unreachable',
  UNCERTAIN: 'uncertain',
};

// The service account itself is at fault: the connection status turns red.
export const ACCOUNT_KINDS = new Set([
  ERROR_KINDS.KEY_REFUSED,
  ERROR_KINDS.CLOCK_SKEW,
  ERROR_KINDS.API_DISABLED,
  ERROR_KINDS.PERMISSION_DENIED,
]);

// The reasons of the `delivery_failed` trigger: a few families a scene can
// tell apart, rather than every kind.
export const FAILURE_REASONS = [
  'configuration',
  'key',
  'unregistered',
  'recipient',
  'message',
  'daily_limit',
  'throttled',
  'unavailable',
  'uncertain',
];

const REASON_OF_KIND = {
  [ERROR_KINDS.NOT_CONFIGURED]: 'configuration',
  [ERROR_KINDS.INVALID_JSON]: 'configuration',
  [ERROR_KINDS.NOT_SERVICE_ACCOUNT]: 'configuration',
  [ERROR_KINDS.INVALID_PRIVATE_KEY]: 'configuration',
  [ERROR_KINDS.KEY_REFUSED]: 'key',
  [ERROR_KINDS.CLOCK_SKEW]: 'key',
  [ERROR_KINDS.API_DISABLED]: 'key',
  [ERROR_KINDS.PERMISSION_DENIED]: 'key',
  [ERROR_KINDS.UNREGISTERED]: 'unregistered',
  [ERROR_KINDS.UNKNOWN_RECIPIENT]: 'recipient',
  [ERROR_KINDS.INVALID_RECIPIENT]: 'recipient',
  [ERROR_KINDS.WRONG_PROJECT]: 'recipient',
  [ERROR_KINDS.THIRD_PARTY_AUTH]: 'recipient',
  [ERROR_KINDS.EMPTY_MESSAGE]: 'message',
  [ERROR_KINDS.INVALID_DATA]: 'message',
  [ERROR_KINDS.INVALID_IMAGE]: 'message',
  [ERROR_KINDS.TOO_LARGE]: 'message',
  [ERROR_KINDS.REFUSED]: 'message',
  [ERROR_KINDS.DAILY_LIMIT]: 'daily_limit',
  [ERROR_KINDS.THROTTLED]: 'throttled',
  [ERROR_KINDS.UNAVAILABLE]: 'unavailable',
  [ERROR_KINDS.UNREACHABLE]: 'unavailable',
  [ERROR_KINDS.UNCERTAIN]: 'uncertain',
};

/** The trigger reason of an error kind (`uncertain` for an unknown one). */
export const failureReason = (kind) => REASON_OF_KIND[kind] ?? 'uncertain';

export class FcmError extends Error {
  /**
   * @param {string} kind one of ERROR_KINDS
   * @param {string} message English, for the logs (never a key or a token)
   * @param {object} [extra]
   * @param {number} [extra.status] HTTP status, when Google answered
   * @param {string} [extra.detail] a short detail shown to the user (field, recipient name…)
   * @param {boolean} [extra.keyAccepted] Google authenticated the request before
   *   refusing it (a recipient or message error): the service account works
   */
  constructor(kind, message, { status, detail, keyAccepted = false } = {}) {
    super(message);
    this.name = 'FcmError';
    this.kind = kind;
    this.status = status;
    this.detail = detail;
    this.keyAccepted = keyAccepted;
    this.uncertain = kind === ERROR_KINDS.UNCERTAIN;
  }
}
