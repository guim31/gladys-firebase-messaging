// -----------------------------------------------------------------------------
// The integration end to end: the fake Gladys of the SDK, the fake Google,
// a clock the test moves.
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { ACTION_KEY, FAILURE_EVENT_INTERVAL_MS, SCENE_ACTION_KEY, TRIGGERS } from '../src/app.js';
import { CHECK_ACTION, WIDGET_KEY } from '../src/widgets.js';
import { ANSWERS, TOKENS, revokedServiceAccountJson } from './helpers/fakeGoogle.js';
import { BASE_CONFIG, createWorld } from './helpers/world.js';

async function world(t, options) {
  const w = await createWorld(options);
  t.after(() => w.app.stop());
  return w;
}

const send = (w, fields) => w.fake.sceneAction(SCENE_ACTION_KEY, fields);
const widget = async (w, settings = {}, language = 'en') => {
  const ack = await w.fake.widgetGet(WIDGET_KEY, { settings, language });
  assert.equal(ack.success, true);
  validateWidgetContent(ack.data.content);
  return ack.data.content;
};
const rows = (content) =>
  Object.fromEntries(content.components[0].items.map((item) => [item.label, item.value]));

test('a good service account: a token is asked at start, the status is green', async (t) => {
  const w = await world(t);
  assert.equal(w.google.tokenCalls, 1);
  assert.equal(w.fake.connectionStatus.connected, true);
  assert.equal(rows(await widget(w)).Firebase, 'Ready');
});

test('a key deleted in the console: red at start, in four languages, green again after a fix', async (t) => {
  const w = await world(t, {
    config: { ...BASE_CONFIG, service_account: revokedServiceAccountJson() },
  });
  const status = w.fake.connectionStatus;
  assert.equal(status.connected, false);
  assert.match(status.message.fr, /Google refuse le compte de service \(Invalid JWT Signature\.\)/);
  assert.equal(rows(await widget(w)).Firebase, 'Key refused');
  const ack = await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /^Non envoyé : Google refuse le compte de service/);
  await w.fake.configUpdated(BASE_CONFIG);
  assert.equal(w.fake.connectionStatus.connected, true);
});

test('no or bad configuration: said in the status, nothing sent', async (t) => {
  const w = await world(t, { config: {} });
  assert.equal(w.fake.connectionStatus.connected, false);
  assert.match(w.fake.connectionStatus.message.en, /no service account/);
  assert.equal(rows(await widget(w)).Firebase, 'Not configured');
  await w.fake.configUpdated({ ...BASE_CONFIG, service_account: '{"project_info": {}}' });
  assert.match(w.fake.connectionStatus.message.es, /no es una clave de cuenta de servicio/);
  const ack = await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(ack.success, false);
  assert.equal(w.google.sendCalls.length, 0);
});

test('the scene action sends, resolves no output, and the widget follows', async (t) => {
  const w = await world(t, { config: { ...BASE_CONFIG, daily_limit: 10 } });
  const ack = await send(w, {
    recipient: 'Phone',
    title: 'Garage',
    text: 'Open',
    priority: 'high',
  });
  assert.equal(ack.success, true);
  assert.equal(ack.data?.outputs, undefined);
  assert.equal(w.google.sent[0].token, TOKENS.phone);
  assert.equal(w.google.sent[0].android.priority, 'HIGH');
  const content = rows(await widget(w));
  assert.equal(content['Sent in 24 h'], '1 / 10');
  assert.notEqual(content['Last sent'], 'Never');
  assert.ok(w.fake.widgetRefreshes.length > 0);
});

test('a scene action failure is red, with the reason in every language', async (t) => {
  const w = await world(t);
  for (const [fields, fr] of [
    [{ recipient: 'Kitchen', text: 'x' }, /« Kitchen » n'est ni un destinataire/],
    [{ recipient: 'Phone' }, /le message est vide/],
    [{ recipient: 'Phone', text: 'x', data: 'gcm.x=1' }, /clé réservée : gcm\.x/],
  ]) {
    const ack = await send(w, fields);
    assert.equal(ack.success, false);
    assert.match(ack.error.fr, fr);
    assert.ok(ack.error.en && ack.error.de && ack.error.es);
  }
  assert.equal(w.google.sent.length, 0);
});

test('a token no longer registered: named in the report, the widget and the trigger', async (t) => {
  const w = await world(t);
  w.google.registered.delete(TOKENS.tablet);
  const ack = await send(w, { recipient: 'Tablet', text: 'x' });
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /the token of Tablet is no longer registered/);
  const [event] = w.fake.sceneEvents.filter((entry) => entry.key === TRIGGERS.FAILED);
  assert.deepEqual(event.data, {
    reason: 'unregistered',
    origin: 'scene_action',
    recipient: 'Tablet',
    error: 'the token of Tablet is no longer registered: copy the new one from the app',
  });
  assert.equal(rows(await widget(w))['Last failure'], 'Token no longer valid: Tablet');
  // A dead token does not count, and does not turn the status red.
  assert.equal(w.app.history.count(), 0);
  assert.equal(w.fake.connectionStatus.connected, true);
  // The next good message clears the failure row.
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(rows(await widget(w))['Last failure'], undefined);
});

test('the failure trigger fires once per reason per 15 minutes', async (t) => {
  const w = await world(t);
  const failures = () => w.fake.sceneEvents.filter((entry) => entry.key === TRIGGERS.FAILED);
  w.google.queue.push(ANSWERS.quota(), ANSWERS.quota());
  await send(w, { recipient: 'Phone', text: 'x' });
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(failures().length, 1);
  assert.equal(failures()[0].data.reason, 'throttled');
  w.advance(FAILURE_EVENT_INTERVAL_MS);
  w.google.queue.push(ANSWERS.quota());
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(failures().length, 2);
});

test('429 from FCM: red action, not counted, the status stays green', async (t) => {
  const w = await world(t);
  w.google.queue.push(ANSWERS.quota());
  const ack = await send(w, { recipient: 'Family', text: 'x' });
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /FCM refuses more messages for now/);
  assert.equal(w.app.history.count(), 0);
  assert.equal(w.fake.connectionStatus.connected, true);
  assert.equal(rows(await widget(w))['Last failure'], 'Too many messages');
});

test('the API disabled in the project turns the status red until a message goes', async (t) => {
  const w = await world(t);
  w.google.queue.push(ANSWERS.disabled());
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(w.fake.connectionStatus.connected, false);
  assert.match(w.fake.connectionStatus.message.en, /Firebase Cloud Messaging API is disabled/);
  // A 429 or a 5xx proves nothing about the key: the status stays red.
  w.google.queue.push(ANSWERS.quota());
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(w.fake.connectionStatus.connected, false);
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(w.fake.connectionStatus.connected, true);
});

test('an uncertain message is counted and never sent twice; a refused connection is retried', async (t) => {
  const w = await world(t);
  w.google.queue.push({ error: 'socket hang up', sent: true });
  const ack = await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(ack.success, false);
  assert.equal(w.google.sendCalls.length, 1);
  assert.equal(w.app.history.count(), 1);
  w.google.queue.push({ error: 'connect ECONNREFUSED', code: 'ECONNREFUSED', sent: false });
  assert.equal((await send(w, { recipient: 'Phone', text: 'x' })).success, true);
  assert.equal(w.google.sendCalls.length, 3);
  assert.equal(w.app.history.count(), 2);
});

test('the daily cap: the trigger fires once, nothing more is sent, the window slides', async (t) => {
  const w = await world(t, { config: { ...BASE_CONFIG, daily_limit: 2 } });
  await send(w, { recipient: 'Phone', text: '1' });
  w.advance(60 * 60 * 1000);
  await send(w, { recipient: 'Phone', text: '2' });
  const capped = await send(w, { recipient: 'Phone', text: '3' });
  assert.equal(capped.success, false);
  assert.match(capped.error.fr, /plafond quotidien/);
  assert.equal(w.google.sent.length, 2);
  const caps = w.fake.sceneEvents.filter((entry) => entry.key === TRIGGERS.DAILY_LIMIT);
  assert.deepEqual(
    caps.map((entry) => entry.data),
    [{ limit: 2 }],
  );
  assert.equal(rows(await widget(w))['Sent in 24 h'], '2 / 2');
  w.advance(23 * 60 * 60 * 1000 + 1); // the first one leaves the window
  assert.equal((await send(w, { recipient: 'Phone', text: '4' })).success, true);
});

test('the count survives a restart (stored under /data)', async (t) => {
  const first = await world(t);
  await send(first, { recipient: 'Phone', text: 'x' });
  const second = await world(t, { stored: first.store.data });
  assert.equal(second.app.history.count(), 1);
});

test('Gladys messages go to the recipient of "My account", acked within 5 s', async (t) => {
  const w = await world(t);
  const ack = await w.fake.sendMessage({ recipient: 'tablet' }, { text: 'Hello **you**' });
  assert.equal(ack.success, true);
  assert.equal(w.google.sent[0].token, TOKENS.tablet);
  assert.deepEqual(w.google.sent[0].notification, { title: 'Gladys', body: 'Hello you' });
  assert.ok(w.google.sendCalls.every((call) => call.timeoutMs <= 4000));
  // A raw token in "My account" works too.
  await w.fake.sendMessage({ recipient: TOKENS.phone }, { text: 'x' });
  assert.equal(w.google.sent[1].token, TOKENS.phone);
  // No recipient: the user receives nothing, without error.
  assert.equal((await w.fake.sendMessage({}, { text: 'x' })).success, true);
  assert.equal(w.google.sent.length, 2);
});

test('a Gladys message that fails is an error for the core, in English, and fires the trigger', async (t) => {
  const w = await world(t);
  w.google.registered.delete(TOKENS.phone);
  const ack = await w.fake.sendMessage({ recipient: 'Phone' }, { text: 'x' });
  assert.equal(ack.success, false);
  assert.match(JSON.stringify(ack.error), /Firebase: the token of Phone is no longer registered/);
  await new Promise((resolve) => setImmediate(resolve));
  const [event] = w.fake.sceneEvents.filter((entry) => entry.key === TRIGGERS.FAILED);
  assert.equal(event.data.origin, 'gladys_message');
});

test('the check: every recipient tried as a dry run, nobody notified, nothing counted', async (t) => {
  const w = await world(t);
  const ack = await w.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.en, 'Key accepted by Google. Phone: OK; Tablet: OK; Family: OK.');
  assert.equal(w.google.sendCalls.length, 3);
  assert.ok(w.google.sendCalls.every((call) => JSON.parse(call.body).validate_only === true));
  assert.equal(w.google.sent.length, 0);
  assert.equal(w.app.history.count(), 0);
});

test('the check finds a dead token: red, named, and shown on the widget', async (t) => {
  const w = await world(t);
  w.google.registered.delete(TOKENS.phone);
  const ack = await w.fake.action(ACTION_KEY, {});
  assert.equal(ack.success, false);
  assert.equal(
    ack.error.fr,
    'Clé acceptée par Google. Phone: Jeton plus valide; Tablet: OK; Family: OK.',
  );
  assert.equal(rows(await widget(w))['Last failure'], 'Token no longer valid: Phone');
});

test('the check with a refused key, or without recipients', async (t) => {
  const w = await world(t, {
    config: { ...BASE_CONFIG, service_account: revokedServiceAccountJson() },
  });
  const refused = await w.fake.action(ACTION_KEY, {});
  assert.equal(refused.success, false);
  assert.match(refused.error.en, /^Check failed: Google refuses the service account/);
  await w.fake.configUpdated({ ...BASE_CONFIG, recipients: '' });
  const empty = await w.fake.action(ACTION_KEY, {});
  assert.equal(empty.success, true);
  assert.equal(
    empty.data.message.es,
    'Clave aceptada por Google. Todavía no hay ningún destinatario en la lista.',
  );
});

test('the widget button runs the check; its rows and button can be hidden', async (t) => {
  const w = await world(t);
  const ack = await w.fake.widgetAction(WIDGET_KEY, CHECK_ACTION, {}, { settings: {} });
  assert.equal(ack.success, true);
  assert.ok(ack.data.message.en.length <= 200);
  const unknown = await w.fake.widgetAction(WIDGET_KEY, 'other', {}, { settings: {} });
  assert.equal(unknown.success, false);
  const full = await widget(w, {}, 'fr');
  assert.equal(full.components.length, 2);
  assert.equal(full.components[1].label, 'Vérifier');
  w.google.queue.push(ANSWERS.quota());
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal((await widget(w)).components[0].items.length, 4);
  const bare = await widget(w, { show_last_failure: false, show_check_button: false });
  assert.equal(bare.components.length, 1);
  assert.equal(bare.components[0].items.length, 3);
});

test('an unreadable entry is ignored: the others keep working, the widget and the check say it', async (t) => {
  const w = await world(t, {
    config: { ...BASE_CONFIG, recipients: `${BASE_CONFIG.recipients}; Typo; ${TOKENS.old}` },
  });
  assert.equal(w.fake.connectionStatus.connected, true);
  assert.equal((await send(w, { recipient: 'Phone', text: 'x' })).success, true);
  assert.equal(rows(await widget(w)).Recipients, '2 ignored');
  const check = await w.fake.action(ACTION_KEY, {});
  assert.equal(check.success, false);
  // A token pasted without a name is shown by its last 6 characters only.
  assert.match(check.error.en, /Entries ignored \(unreadable or repeated\): Typo, …OLDTK3\.$/);
  assert.ok(!JSON.stringify(check).includes(TOKENS.old.slice(0, 20)));
});

test('a successful check does not erase the failure of a real send', async (t) => {
  const w = await world(t);
  w.google.queue.push(ANSWERS.quota());
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal((await w.fake.action(ACTION_KEY, {})).success, true);
  assert.equal(rows(await widget(w))['Last failure'], 'Too many messages');
});

test('any answer of FCM after "API disabled" proves the key works: green again', async (t) => {
  const w = await world(t);
  w.google.queue.push(ANSWERS.disabled());
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(w.fake.connectionStatus.connected, false);
  w.google.registered.delete(TOKENS.phone);
  await send(w, { recipient: 'Phone', text: 'x' });
  assert.equal(w.fake.connectionStatus.connected, true);
});

test('a refused key stays red across reconnections, without a green blink', async (t) => {
  const w = await world(t, {
    config: { ...BASE_CONFIG, service_account: revokedServiceAccountJson() },
  });
  await w.gladys.disconnect();
  await w.gladys.connect();
  assert.ok(w.fake.connectionStatuses.every((status) => status.connected === false));
});
