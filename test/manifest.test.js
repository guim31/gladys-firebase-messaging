// -----------------------------------------------------------------------------
// Consistency checks between `gladys-assistant-integration.json` and the code.
// The manifest is validated by the store indexer, but nothing there can know
// which handlers the code actually registers — these tests keep both in sync.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DEFAULT_CONFIG, LANGUAGES, PRIORITIES } from '../src/config.js';
import { ACTION_KEY, SCENE_ACTION_KEY, TRIGGERS } from '../src/app.js';
import { FAILURE_REASONS } from '../src/fcm/errors.js';
import { WIDGET_KEY } from '../src/widgets.js';
import { BASE_CONFIG, createWorld } from './helpers/world.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

// Every list of form fields the manifest can declare (same field grammar).
const allFields = [
  ...(manifest.config_schema ?? []),
  ...(manifest.contact_schema ?? []),
  ...[
    ...(manifest.actions ?? []),
    ...(manifest.scene_triggers ?? []),
    ...(manifest.scene_actions ?? []),
  ].flatMap((item) => item.fields ?? []),
  ...(manifest.widgets ?? []).flatMap((widget) => widget.settings ?? []),
];

// Manifest fields older Gladys releases reject as unknown, with the first
// release accepting them. The store validator refuses a manifest whose
// `gladys_version` minimum is lower: these tests catch it before a release.
const CAPABILITY_FIELDS = ['scene_triggers', 'scene_actions', 'widgets'];
const CAPABILITY_MIN_GLADYS_VERSION = [5, 1, 0];
const CATEGORIES_MIN_GLADYS_VERSION = [4, 86, 0];

const keysOf = (list) => (list ?? []).map((entry) => entry.key);

// Minimum version of the manifest `gladys_version` range, e.g. [5, 1, 0].
function minGladysVersion() {
  const match = manifest.gladys_version.match(/>=\s*(\d+)\.(\d+)\.(\d+)/);
  assert.ok(match, 'gladys_version must declare a minimum version');
  return match.slice(1).map(Number);
}

function isAtLeast(version, required) {
  for (let i = 0; i < required.length; i += 1) {
    if (version[i] !== required[i]) {
      return version[i] > required[i];
    }
  }
  return true;
}

test('identity: a send-only channel, cloud, notifications and services', () => {
  assert.equal(manifest.name, 'Firebase Cloud Messaging');
  assert.equal(manifest.type, 'communication');
  assert.deepEqual(manifest.messaging, { receive: false });
  assert.match(manifest.docker_image, /^ghcr\.io\/guim31\/gladys-firebase-messaging:/);
  assert.equal(
    manifest.cover_image,
    'https://raw.githubusercontent.com/guim31/gladys-firebase-messaging/main/cover.png',
  );
  // Every message goes through Google's servers.
  assert.deepEqual(manifest.transports, ['cloud']);
  assert.deepEqual(manifest.categories, ['notifications', 'services']);
  // Communication integrations with a "My account" block: Gladys 5.2.
  assert.equal(manifest.gladys_version, '>=5.2.0');
});

test('the "My account" block: an optional recipient and priority', () => {
  const fields = manifest.contact_schema.filter((field) => field.type !== 'section');
  assert.deepEqual(
    fields.map((field) => [field.key, field.type, field.required]),
    [
      ['recipient', 'string', false],
      ['priority', 'select', false],
    ],
  );
  // The core applies no default to this form: a default would mislead.
  assert.ok(fields.every((field) => field.default === undefined));
});

test('every priority select offers the values of the code', () => {
  const selects = allFields.filter((field) => field.key === 'priority');
  assert.equal(selects.length, 3);
  for (const field of selects) {
    assert.deepEqual(
      field.options.map((option) => option.value),
      PRIORITIES,
    );
  }
});

test('the daily cap is an integer field, as the form needs', () => {
  const field = manifest.config_schema.find((entry) => entry.key === 'daily_limit');
  assert.equal(field.type, 'number');
  assert.ok([field.min, field.max, field.default].every(Number.isInteger));
});

test('the language select offers the four languages of the code', () => {
  const field = manifest.config_schema.find((entry) => entry.key === 'language');
  assert.deepEqual(
    field.options.map((option) => option.value),
    LANGUAGES,
  );
});

test('every manifest action, scene action and widget has a handler', async (t) => {
  assert.deepEqual(keysOf(manifest.actions), [ACTION_KEY]);
  assert.deepEqual(keysOf(manifest.scene_actions), [SCENE_ACTION_KEY]);
  assert.deepEqual(keysOf(manifest.widgets), [WIDGET_KEY]);
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.equal((await world.fake.action(ACTION_KEY, {})).success, true);
  assert.equal(
    (await world.fake.sceneAction(SCENE_ACTION_KEY, { recipient: 'Phone', text: 'x' })).success,
    true,
  );
  const widget = await world.fake.widgetGet(WIDGET_KEY, { settings: {}, language: 'en' });
  assert.equal(widget.success, true);
});

test('an action applies no default: only the recipient is required, no field has a default', () => {
  // The core applies no `default` to action fields and requires the required
  // ones (GladysAssistant/Gladys#3155).
  const [action] = manifest.scene_actions;
  const required = action.fields.filter((field) => field.required).map((field) => field.key);
  assert.deepEqual(required, ['recipient']);
  assert.ok(action.fields.every((field) => field.default === undefined));
  assert.ok(action.fields.every((field) => field.type !== 'secret'));
});

test('the triggers fired by the code are the declared ones, with their variables', async (t) => {
  assert.deepEqual(keysOf(manifest.scene_triggers).sort(), Object.values(TRIGGERS).sort());
  const failed = manifest.scene_triggers.find((trigger) => trigger.key === TRIGGERS.FAILED);
  const reason = failed.fields.find((field) => field.key === 'reason');
  assert.deepEqual(
    reason.options.map((option) => option.value),
    FAILURE_REASONS,
  );
  const origin = failed.fields.find((field) => field.key === 'origin');
  assert.deepEqual(
    origin.options.map((option) => option.value),
    ['gladys_message', 'scene_action'],
  );
  assert.deepEqual(keysOf(failed.variables), ['reason', 'origin', 'recipient', 'error']);
  const cap = manifest.scene_triggers.find((trigger) => trigger.key === TRIGGERS.DAILY_LIMIT);
  const world = await createWorld({ config: { ...BASE_CONFIG, daily_limit: 1 } });
  t.after(() => world.app.stop());
  await world.fake.sceneAction(SCENE_ACTION_KEY, { recipient: 'Phone', text: 'x' });
  const [event] = world.fake.sceneEvents.filter((entry) => entry.key === TRIGGERS.DAILY_LIMIT);
  assert.deepEqual(Object.keys(event.data), keysOf(cap.variables));
  world.google.queue.push({ error: 'refused', code: 'ECONNREFUSED', sent: false });
  world.google.queue.push({ error: 'refused', code: 'ECONNREFUSED', sent: false });
  await world.fake.sceneAction(SCENE_ACTION_KEY, { recipient: 'Phone', text: 'x' });
  const [failure] = world.fake.sceneEvents.filter((entry) => entry.key === TRIGGERS.FAILED);
  assert.deepEqual(Object.keys(failure.data), keysOf(failed.variables));
});

test('declaring catalog categories requires Gladys >= 4.86.0', () => {
  // The store vocabulary itself is checked by the store validator (unknown
  // keys are dropped with a warning there) — what this test pins is the
  // coupling rule: older cores reject any unknown manifest field, so a
  // manifest declaring `categories` must not claim compatibility below the
  // first release that accepts it.
  assert.ok(manifest.categories.length >= 1 && manifest.categories.length <= 3);
  assert.ok(
    isAtLeast(minGladysVersion(), CATEGORIES_MIN_GLADYS_VERSION),
    `categories requires gladys_version >= 4.86.0, got "${manifest.gladys_version}"`,
  );
});

test('declaring scene triggers, scene actions or widgets requires Gladys >= 5.1.0', () => {
  const declared = CAPABILITY_FIELDS.filter((field) => manifest[field] !== undefined);
  assert.ok(declared.length > 0);
  assert.ok(
    isAtLeast(minGladysVersion(), CAPABILITY_MIN_GLADYS_VERSION),
    `${declared.join(', ')} requires gladys_version >= 5.1.0, got "${manifest.gladys_version}"`,
  );
});

test('config_schema defaults stay consistent with DEFAULT_CONFIG', () => {
  for (const field of manifest.config_schema) {
    if (field.type !== 'section') {
      assert.ok(field.key in DEFAULT_CONFIG, `DEFAULT_CONFIG.${field.key} is missing`);
    }
    if (field.default !== undefined) {
      assert.equal(
        DEFAULT_CONFIG[field.key],
        field.default,
        `DEFAULT_CONFIG.${field.key} must match the manifest default`,
      );
    }
  }
});

test('section fields are purely presentational', () => {
  const sections = manifest.config_schema.filter((f) => f.type === 'section');
  assert.ok(sections.length > 0);
  for (const section of sections) {
    // A section stores NO value: declaring `required`, `default` or
    // `placeholder` on it rejects the manifest, and its key must never leak
    // into the config the code manipulates.
    assert.equal(section.required, undefined, `section "${section.key}" must not be required`);
    assert.equal(section.default, undefined, `section "${section.key}" must not have a default`);
    assert.equal(
      section.placeholder,
      undefined,
      `section "${section.key}" must not have a placeholder`,
    );
    assert.ok(section.label?.en, `section "${section.key}" needs an English label`);
    assert.ok(
      !(section.key in DEFAULT_CONFIG),
      `section "${section.key}" stores no value and must not appear in DEFAULT_CONFIG`,
    );
    for (const link of section.links ?? []) {
      assert.match(link.url, /^https:\/\//, 'section links must be https');
    }
  }
});

test('the manifest version is the package version, and the image is tagged with it', () => {
  // The Release workflow writes all three: a mismatch means one was edited by
  // hand, and Gladys would offer a version whose image is another one.
  assert.equal(manifest.version, pkg.version, 'manifest version must match package.json');
  assert.ok(
    manifest.docker_image.endsWith(`:${manifest.version}`),
    `docker_image must be tagged :${manifest.version}, got "${manifest.docker_image}"`,
  );
});

test('the catalog description holds 10 to 100 characters per language', () => {
  // A store rule (the catalog card is short): a longer text rejects the
  // manifest.
  assert.ok(manifest.description.en, 'the description needs an English text');
  for (const [lang, text] of Object.entries(manifest.description)) {
    assert.ok(
      text.length >= 10 && text.length <= 100,
      `description.${lang} has ${text.length} characters (10 to 100 allowed)`,
    );
  }
});

test('field placeholders are multi-language objects', () => {
  // Like `label` and `description`: a plain string rejects the manifest.
  const withPlaceholder = allFields.filter((f) => f.placeholder !== undefined);
  assert.ok(withPlaceholder.length > 0);
  for (const field of withPlaceholder) {
    assert.equal(typeof field.placeholder, 'object', `field "${field.key}": placeholder`);
    assert.ok(field.placeholder.en, `field "${field.key}": placeholder needs an English text`);
  }
});
