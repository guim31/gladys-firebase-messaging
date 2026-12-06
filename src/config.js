// -----------------------------------------------------------------------------
// Integration configuration (the `config_schema` of the manifest) and the
// per-user "My account" values (`contact_schema`), normalized so the rest of
// the code never deals with `undefined`, stray spaces or a priority FCM does
// not know.
//
// A recipient is a registration token (one app on one phone) or a topic
// (every app instance subscribed to it), written `/topics/<name>` as in the
// legacy API. Registration tokens use base64url characters and ":" only,
// never "=" nor "/", so "Name = token" reads without ambiguity.
// -----------------------------------------------------------------------------

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

export const PRIORITIES = ['normal', 'high'];

// Bounds of the daily cap (number field of the manifest).
export const DAILY_LIMIT_MIN = 1;
export const DAILY_LIMIT_MAX = 10000;

// More recipients in one configuration is a typing mistake, not a household.
export const MAX_RECIPIENTS = 20;
export const MAX_NAME_LENGTH = 40;

// Registration tokens are about 150 to 200 characters today; the bounds are wide.
const TOKEN_PATTERN = /^[A-Za-z0-9_:-]{32,4096}$/;
// The topic name grammar of FCM: [a-zA-Z0-9-_.~%]+.
const TOPIC_PATTERN = /^\/topics\/([A-Za-z0-9\-_.~%]{1,900})$/;

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest (test/manifest.test.js).
export const DEFAULT_CONFIG = {
  service_account: '',
  recipients: '',
  priority: 'normal',
  daily_limit: 100,
  language: 'fr',
};

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * A priority as the integration takes it, or null when empty or unknown.
 * @param {unknown} value
 * @returns {'normal'|'high'|null}
 */
export function parsePriority(value) {
  const text = trimmed(value).toLowerCase();
  return PRIORITIES.includes(text) ? text : null;
}

/**
 * A raw target: a registration token or `/topics/<name>`, or null.
 * @param {string} text
 * @returns {{ kind: 'token'|'topic', value: string }|null}
 */
export function parseTarget(text) {
  const topic = TOPIC_PATTERN.exec(text);
  if (topic) {
    return { kind: 'topic', value: topic[1] };
  }
  return TOKEN_PATTERN.test(text) ? { kind: 'token', value: text } : null;
}

/**
 * An entry as shown back to the user (statuses, triggers): a text that looks
 * like a token is cut to its last 6 characters, never printed whole.
 */
export function maskEntry(text) {
  const value = trimmed(text);
  if (value.length > 30 && !/\s/.test(value)) {
    return `…${value.slice(-6)}`;
  }
  return value.slice(0, MAX_NAME_LENGTH);
}

/** How a target is named where no name was given: never the whole token. */
export const targetLabel = ({ kind, value }) =>
  kind === 'topic' ? `/topics/${value}`.slice(0, MAX_NAME_LENGTH) : `…${value.slice(-6)}`;

/**
 * The recipient list typed by the user: entries separated by semicolons or
 * new lines, each `Name = token` or `Name = /topics/name`. Names are matched
 * without case.
 * @param {unknown} value
 * @returns {{ recipients: Array<{ name: string, kind: string, value: string }>, errors: string[] }}
 */
export function parseRecipients(value) {
  const recipients = [];
  const errors = [];
  const entries = trimmed(value)
    .split(/[\n;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries) {
    const index = entry.indexOf('=');
    const name = index === -1 ? '' : entry.slice(0, index).trim();
    const target = index === -1 ? null : parseTarget(entry.slice(index + 1).trim());
    // The error shows the name only: a token is not printed back.
    const shown = maskEntry(name || entry);
    if (!name || name.length > MAX_NAME_LENGTH || !target) {
      errors.push(shown);
    } else if (recipients.some((known) => known.name.toLowerCase() === name.toLowerCase())) {
      errors.push(shown);
    } else {
      recipients.push({ name, ...target });
    }
  }
  if (recipients.length > MAX_RECIPIENTS) {
    errors.push(...recipients.splice(MAX_RECIPIENTS).map(({ name }) => name));
  }
  return { recipients, errors };
}

/**
 * The recipient a scene or a user asks for: a name of the list (any case), or
 * a token or `/topics/<name>` typed directly.
 * @param {unknown} value
 * @param {Array<{ name: string, kind: string, value: string }>} recipients
 * @returns {{ name: string, kind: string, value: string }|null}
 */
export function resolveRecipient(value, recipients) {
  const text = trimmed(value);
  if (text === '') {
    return null;
  }
  const byName = recipients.find((entry) => entry.name.toLowerCase() === text.toLowerCase());
  if (byName) {
    return byName;
  }
  const target = parseTarget(text);
  if (!target) {
    return null;
  }
  const known = recipients.find(
    (entry) => entry.kind === target.kind && entry.value === target.value,
  );
  return known ?? { name: targetLabel(target), ...target };
}

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} [raw] config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const config = raw ?? {};
  const { recipients, errors } = parseRecipients(config.recipients);
  const limit = Number(config.daily_limit);
  return {
    service_account: trimmed(config.service_account),
    recipients,
    recipient_errors: errors,
    priority: parsePriority(config.priority) ?? DEFAULT_CONFIG.priority,
    daily_limit:
      Number.isFinite(limit) && limit >= DAILY_LIMIT_MIN && config.daily_limit !== ''
        ? Math.min(Math.floor(limit), DAILY_LIMIT_MAX)
        : DEFAULT_CONFIG.daily_limit,
    language: LANGUAGES.includes(config.language) ? config.language : DEFAULT_CONFIG.language,
  };
}

/**
 * The "My account" values of one user, as Gladys hands them to onSendMessage.
 * @param {Record<string, unknown>} [contact]
 * @returns {{ recipient: string, priority: string|null }}
 */
export function normalizeContact(contact = {}) {
  const values = contact ?? {};
  return {
    recipient: trimmed(values.recipient),
    priority: parsePriority(values.priority),
  };
}
