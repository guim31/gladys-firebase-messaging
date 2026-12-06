// -----------------------------------------------------------------------------
// Recipients, data and the FCM message built from a scene, a Gladys message
// or the check: pure functions.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RECIPIENTS,
  normalizeConfig,
  normalizeContact,
  parseRecipients,
  resolveRecipient,
} from '../src/config.js';
import { ERROR_KINDS } from '../src/fcm/errors.js';
import {
  MAX_PAYLOAD_BYTES,
  buildMessage,
  checkMessage,
  fromGladysMessage,
  fromSceneAction,
  parseData,
  payloadBytes,
  plainText,
} from '../src/message.js';
import { TOKENS } from './helpers/fakeGoogle.js';
import { BASE_CONFIG } from './helpers/world.js';

const config = normalizeConfig(BASE_CONFIG);

const kindOf = (fn) => {
  try {
    fn();
  } catch (err) {
    return err.kind;
  }
  return null;
};

test('the recipient list reads tokens and topics, and names its bad entries only', () => {
  const { recipients, errors } = parseRecipients(
    `Phone = ${TOKENS.phone}\nFamily=/topics/family; phone = ${TOKENS.tablet}; Bad = /topics/a b; = ${TOKENS.old}; ${TOKENS.old}`,
  );
  assert.deepEqual(recipients, [
    { name: 'Phone', kind: 'token', value: TOKENS.phone },
    { name: 'Family', kind: 'topic', value: 'family' },
  ]);
  assert.equal(errors.length, 4);
  // A token is never printed back in an error.
  assert.ok(errors.every((entry) => entry.length <= 40));
  const many = Array.from({ length: MAX_RECIPIENTS + 2 }, (_, i) => `R${i} = /topics/t${i}`);
  assert.equal(parseRecipients(many.join(';')).errors.length, 2);
});

test('a recipient is a name of the list (any case), or a token or a topic typed directly', () => {
  assert.equal(resolveRecipient('phone', config.recipients).name, 'Phone');
  assert.equal(resolveRecipient(TOKENS.tablet, config.recipients).name, 'Tablet');
  assert.deepEqual(resolveRecipient('/topics/alarm', config.recipients), {
    name: '/topics/alarm',
    kind: 'topic',
    value: 'alarm',
  });
  assert.equal(resolveRecipient(TOKENS.old, config.recipients).name, '…OLDTK3');
  assert.equal(resolveRecipient('Kitchen', config.recipients), null);
  assert.equal(resolveRecipient('', config.recipients), null);
});

test('the configuration falls back to the defaults', () => {
  assert.deepEqual(normalizeConfig({ daily_limit: '', priority: 'urgent', language: 'it' }), {
    service_account: '',
    recipients: [],
    recipient_errors: [],
    priority: 'normal',
    daily_limit: 100,
    language: 'fr',
  });
  assert.equal(normalizeConfig({ daily_limit: 99999 }).daily_limit, 10000);
  assert.deepEqual(normalizeContact({ recipient: ' Phone ', priority: 'HIGH' }), {
    recipient: 'Phone',
    priority: 'high',
  });
});

test('data reads key=value pairs or a JSON object, values as strings', () => {
  assert.deepEqual(parseData('door=garage; state = open\nurl=https://x/?a=b'), {
    door: 'garage',
    state: 'open',
    url: 'https://x/?a=b',
  });
  assert.deepEqual(parseData('{"n": 3, "on": true, "o": {"a": 1}, "s": "x"}'), {
    n: '3',
    on: 'true',
    o: '{"a":1}',
    s: 'x',
  });
  assert.equal(parseData('  '), undefined);
  for (const bad of ['door', 'from=x', 'google.x=1', 'gcm=1', 'a=1;a=2', '{"a"', '[1]', 'a b=1']) {
    assert.equal(
      kindOf(() => parseData(bad)),
      ERROR_KINDS.INVALID_DATA,
      bad,
    );
  }
});

test('priority: high wakes Android, Apple and browsers; Apple keeps 5 without an alert', () => {
  const recipient = { kind: 'token', value: TOKENS.phone };
  assert.deepEqual(buildMessage({ recipient, title: 'T', body: 'B', priority: 'high' }), {
    token: TOKENS.phone,
    notification: { title: 'T', body: 'B' },
    android: { priority: 'HIGH' },
    apns: { headers: { 'apns-priority': '10' } },
    webpush: { headers: { Urgency: 'high' } },
  });
  const silent = buildMessage({ recipient, data: { a: '1' }, priority: 'high' });
  assert.equal(silent.notification, undefined);
  // An iOS background push: content-available, push type background, priority 5.
  assert.deepEqual(silent.apns, {
    headers: { 'apns-priority': '5', 'apns-push-type': 'background' },
    payload: { aps: { 'content-available': 1 } },
  });
  // An image without a title or a text is dropped: the message stays a pure background push.
  const imageAndData = buildMessage({
    recipient,
    image: 'https://x/a.jpg',
    data: { a: '1' },
    priority: 'high',
  });
  assert.equal(imageAndData.notification, undefined);
  assert.deepEqual(imageAndData.apns, silent.apns);
  assert.deepEqual(buildMessage({ recipient, body: 'B', priority: 'normal' }).android, {
    priority: 'NORMAL',
  });
});

test('the scene action: a topic, an image, data, the default priority', () => {
  const { recipient, message } = fromSceneAction(
    {
      recipient: 'family',
      title: ' Garage ',
      text: 'Open for 10 min',
      image: 'https://example.com/garage.jpg',
      data: 'door=garage',
    },
    { ...config, priority: 'high' },
  );
  assert.equal(recipient.name, 'Family');
  assert.deepEqual(message, {
    topic: 'family',
    notification: {
      title: 'Garage',
      body: 'Open for 10 min',
      image: 'https://example.com/garage.jpg',
    },
    data: { door: 'garage' },
    android: { priority: 'HIGH' },
    apns: { headers: { 'apns-priority': '10' } },
    webpush: { headers: { Urgency: 'high' } },
  });
});

test('the scene action refuses what FCM would refuse, before sending', () => {
  const cases = [
    [{ recipient: 'Kitchen', text: 'x' }, ERROR_KINDS.UNKNOWN_RECIPIENT],
    [{ recipient: 'Phone' }, ERROR_KINDS.EMPTY_MESSAGE],
    [{ recipient: 'Phone', text: 'x', image: 'garage.jpg' }, ERROR_KINDS.INVALID_IMAGE],
    [{ recipient: 'Phone', text: 'x', image: 'http://x/a.jpg' }, ERROR_KINDS.INVALID_IMAGE],
    [{ recipient: 'Phone', text: 'x', data: 'from=me' }, ERROR_KINDS.INVALID_DATA],
    [{ recipient: 'Phone', text: 'é'.repeat(2100) }, ERROR_KINDS.TOO_LARGE],
  ];
  for (const [fields, kind] of cases) {
    assert.equal(
      kindOf(() => fromSceneAction(fields, config)),
      kind,
      JSON.stringify(fields).slice(0, 60),
    );
  }
  // Data only: a silent message for the app.
  assert.deepEqual(fromSceneAction({ recipient: 'Phone', data: 'a=1' }, config).message.data, {
    a: '1',
  });
});

test('a Gladys message: Markdown to plain text, titled Gladys, data source=gladys', () => {
  const { message } = fromGladysMessage(
    { text: '**Alarm** in the [garage](https://x.example)\n- `door` open' },
    normalizeContact({ recipient: 'Phone' }),
    config,
  );
  assert.deepEqual(message.notification, {
    title: 'Gladys',
    body: 'Alarm in the garage (https://x.example)\n• door open',
  });
  assert.deepEqual(message.data, { source: 'gladys' });
  assert.equal(message.android.priority, 'NORMAL');
});

test('a long Gladys message is cut to fit 4 KB; its image becomes a line', () => {
  const contact = normalizeContact({ recipient: 'Phone', priority: 'high' });
  const { message } = fromGladysMessage(
    { text: 'ü'.repeat(5000), file: 'data:image/jpeg;base64,AAAA' },
    contact,
    config,
  );
  assert.ok(payloadBytes(message) <= MAX_PAYLOAD_BYTES);
  assert.ok(payloadBytes(message) > MAX_PAYLOAD_BYTES - 10);
  assert.match(message.notification.body, /…\n\nImage not sent: FCM only takes the address/);
  assert.equal(message.android.priority, 'HIGH');
  const only = fromGladysMessage({ text: '', file: 'x' }, contact, config).message;
  assert.equal(only.notification.body, 'Image not sent: FCM only takes the address of an image.');
  assert.equal(
    kindOf(() => fromGladysMessage({ text: ' ' }, contact, config)),
    ERROR_KINDS.EMPTY_MESSAGE,
  );
});

test('plain text keeps what Markdown does not mark', () => {
  assert.equal(
    plainText('# Title\n> quote\nsnake_case_name 2*3'),
    'Title\nquote\nsnake_case_name 2*3',
  );
  assert.equal(plainText('_it_ and *it*'), 'it and it');
});

test('the check message is a normal notification in the language of the configuration', () => {
  const message = checkMessage(config.recipients[2], { ...config, language: 'fr' });
  assert.equal(message.topic, 'family');
  assert.deepEqual(message.notification, { title: 'Gladys', body: 'Vérification depuis Gladys' });
});
