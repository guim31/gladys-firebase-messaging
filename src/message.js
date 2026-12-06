// -----------------------------------------------------------------------------
// Scene action / Gladys message / check → the `message` object of the FCM
// HTTP v1 API. Pure functions, no I/O.
//
// - `notification` (title, body, image) is shown by the system when the app
//   is in the background; `data` (string → string) reaches the app code. A
//   message with neither is refused here.
// - Priority: `high` wakes the phone (android.priority HIGH, apns-priority
//   10, Urgency high). Apple refuses apns-priority 10 for a message without
//   an alert: a data-only message is an iOS background push (priority 5,
//   content-available).
// - FCM takes 4096 bytes of notification + data at most. A scene message over
//   it is refused (cut, a data value would be wrong); a Gladys message is cut
//   with an ellipsis, so the user still gets it.
// - A Gladys message is Markdown: it is turned into plain text. Its camera
//   image cannot follow (FCM only takes the address of an image): a line says
//   so instead.
// -----------------------------------------------------------------------------

import { maskEntry, parsePriority, resolveRecipient } from './config.js';
import { ERROR_KINDS, FcmError } from './fcm/errors.js';
import { CHECK_BODY, GLADYS_TITLE, IMAGE_DROPPED, pick } from './texts.js';

export const MAX_PAYLOAD_BYTES = 4096;
export const MAX_TITLE_LENGTH = 200;
// Keys FCM reserves in `data` (its documentation of the data payload).
const RESERVED_KEY = /^(from|notification|message_type|google.*|gcm.*)$/i;
const DATA_KEY = /^[A-Za-z0-9_.-]{1,100}$/;
// Android 9+ refuses images over plain http.
const IMAGE_URL = /^https:\/\/\S+$/i;

const asText = (value) =>
  typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';

/** Size FCM counts: UTF-8 bytes of the notification and the data. */
export const payloadBytes = ({ notification, data }) =>
  Buffer.byteLength(JSON.stringify({ ...(notification ?? {}), ...(data ?? {}) }), 'utf8');

/** Markdown of the Gladys brain → plain text a notification shows. */
export function plainText(markdown) {
  return asText(markdown)
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^(\s*)[*+-]\s+/gm, '$1• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The data of a scene action: `key=value` pairs separated by semicolons or new
 * lines, or a JSON object (its values turned into strings, as FCM wants).
 * @param {unknown} value
 * @returns {Record<string, string>|undefined}
 */
export function parseData(value) {
  const text = asText(value);
  if (text === '') {
    return undefined;
  }
  let entries;
  if (text.startsWith('{')) {
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new FcmError(ERROR_KINDS.INVALID_DATA, 'Data is not valid JSON', { detail: 'JSON' });
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new FcmError(ERROR_KINDS.INVALID_DATA, 'Data is not a JSON object', { detail: 'JSON' });
    }
    entries = Object.entries(json).map(([key, item]) => [
      key,
      typeof item === 'string' ? item : JSON.stringify(item),
    ]);
  } else {
    entries = text
      .split(/[\n;]+/)
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const index = pair.indexOf('=');
        if (index === -1) {
          throw new FcmError(ERROR_KINDS.INVALID_DATA, 'Data pair without "="', {
            detail: pair.slice(0, 30),
          });
        }
        return [pair.slice(0, index).trim(), pair.slice(index + 1).trim()];
      });
  }
  const data = {};
  for (const [key, item] of entries) {
    if (!DATA_KEY.test(key) || RESERVED_KEY.test(key) || key in data) {
      throw new FcmError(ERROR_KINDS.INVALID_DATA, 'Data key refused', {
        detail: key.slice(0, 30) || '=',
      });
    }
    data[key] = item ?? 'null';
  }
  return Object.keys(data).length > 0 ? data : undefined;
}

/**
 * The FCM `message` object.
 * @param {object} parts
 * @param {{ kind: string, value: string }} parts.recipient
 * @param {string} [parts.title]
 * @param {string} [parts.body]
 * @param {string} [parts.image]
 * @param {Record<string, string>} [parts.data]
 * @param {'normal'|'high'} parts.priority
 */
export function buildMessage({ recipient, title, body, image, data, priority }) {
  const notification = {};
  if (title) {
    notification.title = title;
  }
  if (body) {
    notification.body = body;
  }
  // What iOS shows as an alert: a title or a text (an image alone is not one).
  const hasAlert = Boolean(title || body);
  // Without an alert the message is a background push: an image would mix a
  // visible notification into it (and Apple refuses the pair), so it is dropped.
  if (image && hasAlert) {
    notification.image = image;
  }
  const hasNotification = Object.keys(notification).length > 0;
  const high = priority === 'high';
  return {
    [recipient.kind]: recipient.value,
    ...(hasNotification ? { notification } : {}),
    ...(data ? { data } : {}),
    android: { priority: high ? 'HIGH' : 'NORMAL' },
    apns: hasAlert
      ? { headers: { 'apns-priority': high ? '10' : '5' } }
      : {
          // A background push: iOS wakes the app only with content-available
          // and the background push type, at priority 5 (Apple's rules).
          headers: { 'apns-priority': '5', 'apns-push-type': 'background' },
          payload: { aps: { 'content-available': 1 } },
        },
    webpush: { headers: { Urgency: high ? 'high' : 'normal' } },
  };
}

function recipientOf(value, config) {
  const recipient = resolveRecipient(value, config.recipients);
  if (!recipient) {
    throw new FcmError(ERROR_KINDS.UNKNOWN_RECIPIENT, 'Recipient not in the list', {
      detail: maskEntry(asText(value)) || '?',
    });
  }
  return recipient;
}

/**
 * Cuts a body so the payload stays under the FCM limit, an ellipsis included;
 * `suffix` is kept whole after it.
 */
export function fitBody(body, { title, suffix = '', data }, maxBytes = MAX_PAYLOAD_BYTES) {
  const fits = (text) =>
    payloadBytes({ notification: { title, body: `${text}${suffix}` }, data }) <= maxBytes;
  if (fits(body)) {
    return body;
  }
  const characters = Array.from(body);
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(`${characters.slice(0, middle).join('')}…`)) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return `${characters.slice(0, low).join('')}…`;
}

/**
 * The message of the "Send a Firebase notification" scene action.
 * @param {Record<string, unknown>} fields the resolved scene action fields
 * @param {ReturnType<import('./config.js').normalizeConfig>} config
 * @returns {{ recipient: object, message: object }}
 */
export function fromSceneAction(fields, config) {
  const recipient = recipientOf(fields?.recipient, config);
  const title = asText(fields?.title).slice(0, MAX_TITLE_LENGTH);
  const body = asText(fields?.text);
  const image = asText(fields?.image);
  if (image && !IMAGE_URL.test(image)) {
    throw new FcmError(ERROR_KINDS.INVALID_IMAGE, 'Image is not an address');
  }
  const data = parseData(fields?.data);
  if (!title && !body && !data) {
    throw new FcmError(ERROR_KINDS.EMPTY_MESSAGE, 'Empty message');
  }
  const priority = parsePriority(fields?.priority) ?? config.priority;
  const message = buildMessage({ recipient, title, body, image, data, priority });
  if (payloadBytes(message) > MAX_PAYLOAD_BYTES) {
    throw new FcmError(ERROR_KINDS.TOO_LARGE, 'Payload over 4 KB');
  }
  return { recipient, message };
}

/**
 * The message for a Gladys message to one user (onSendMessage).
 * @param {{ text?: unknown, file?: unknown }} gladysMessage
 * @param {ReturnType<import('./config.js').normalizeContact>} contact
 * @param {ReturnType<import('./config.js').normalizeConfig>} config
 */
export function fromGladysMessage(gladysMessage, contact, config) {
  const recipient = recipientOf(contact.recipient, config);
  const { text, file } = gladysMessage ?? {};
  let body = plainText(text);
  const note = file ? pick(IMAGE_DROPPED, config.language) : '';
  if (body === '' && !note) {
    throw new FcmError(ERROR_KINDS.EMPTY_MESSAGE, 'Empty message');
  }
  const title = pick(GLADYS_TITLE, config.language);
  const data = { source: 'gladys' };
  const priority = contact.priority ?? config.priority;
  // The note is kept whole: the text is cut to leave room for it.
  const suffix = note ? `${body ? '\n\n' : ''}${note}` : '';
  body = fitBody(body, { title, suffix, data });
  const message = buildMessage({ recipient, title, body: `${body}${suffix}`, data, priority });
  return { recipient, message };
}

/** The message of the "Check" action: validated by FCM, never delivered. */
export function checkMessage(recipient, config) {
  return buildMessage({
    recipient,
    title: pick(GLADYS_TITLE, config.language),
    body: pick(CHECK_BODY, config.language),
    priority: 'normal',
  });
}
