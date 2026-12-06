// -----------------------------------------------------------------------------
// The integration: wires the Gladys SDK to Firebase Cloud Messaging.
//
// - Scene action `send_notification`: title, text, image, data and priority
//   to one recipient (a registration token or a topic of the list).
// - onSendMessage: Gladys sends a message to ONE user (a scene "Send a
//   message", the replies of the brain, the system messages). Users who chose
//   a recipient in "My account" receive it as a notification.
// - Action `test_connection` and the widget button: the key is exchanged for
//   a token, then every recipient of the list is checked with a dry run
//   (`validate_only`): a dead token shows, nobody is notified.
// - The key is checked when the configuration is applied (an OAuth token is
//   asked for): the status turns red when Google refuses it, green again on
//   the next accepted token or message.
// - Daily cap: every message that may have reached FCM counts over a sliding
//   24 h window (src/history.js); beyond the cap nothing is sent and the
//   `daily_limit_reached` trigger fires once.
// - No message is sent twice when its fate is unknown (timeout after the body
//   left). Only a request that surely never left (DNS, refused connection) is
//   tried a second time, and never for a Gladys message (ack within 5 s).
// - Trigger `delivery_failed`: at most once per reason per 15 minutes, so a
//   scene answering it with another notification cannot loop.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig, normalizeContact } from './config.js';
import { TokenSource, parseServiceAccount } from './fcm/auth.js';
import { FcmClient } from './fcm/client.js';
import { ACCOUNT_KINDS, ERROR_KINDS, FcmError, failureReason } from './fcm/errors.js';
import { httpPost } from './fcm/http.js';
import { History } from './history.js';
import { createFailureLog } from './log.js';
import { checkMessage, fromGladysMessage, fromSceneAction } from './message.js';
import { Store } from './store.js';
import { ActionFailure, REPORT_TEXT, each, errorText, errorTexts } from './texts.js';
import { CHECK_ACTION, WIDGET_KEY, buildWidgetContent, reasonLine } from './widgets.js';

export { ActionFailure };

const logger = createLogger({ name: 'fcm' });

export const ACTION_KEY = 'test_connection';
export const SCENE_ACTION_KEY = 'send_notification';
export const TRIGGERS = {
  FAILED: 'delivery_failed',
  DAILY_LIMIT: 'daily_limit_reached',
};

export const FAILURE_EVENT_INTERVAL_MS = 15 * 60 * 1000;
// Gladys waits 5 s for the ack of a message: answer before, even if Google is slow.
export const MESSAGE_TIMEOUT_MS = 4000;
// Two tries of 10 s at most: under the 30 s of the scene action and of the check.
export const ACTION_TIMEOUT_MS = 10_000;

// Errors about one recipient: their text names it.
const RECIPIENT_KINDS = new Set([
  ERROR_KINDS.UNREGISTERED,
  ERROR_KINDS.INVALID_RECIPIENT,
  ERROR_KINDS.WRONG_PROJECT,
]);

/**
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} [options] replaced by the tests
 * @param {typeof httpPost} [options.request]
 * @param {{ load(): Promise<object>, save(data: object): Promise<void>, flush(): Promise<void> }} [options.store]
 * @param {() => Date} [options.now]
 */
export function registerHandlers(gladys, options = {}) {
  const { request = httpPost, store = new Store(), now = () => new Date() } = options;

  const history = new History({ store, now });
  const loaded = history.load();

  let config = normalizeConfig({});
  let configError = new FcmError(ERROR_KINDS.NOT_CONFIGURED, 'Not configured yet');
  let client = null;
  let accountError = null; // Google refused the service account of this configuration
  let appliedKey = null; // the service account text applied last
  let generation = 0; // bumped at each configuration: stale answers are ignored
  let inFlight = 0; // messages being sent: they hold a place under the cap
  let lastStatus = null; // the last connection status published, to publish changes only
  const lastFailureEvent = new Map(); // reason → time of the last delivery_failed event
  const statusLog = createFailureLog(logger, { recovered: 'Connection status published again' });
  const deliveryLog = createFailureLog(logger, { recovered: 'FCM takes messages again' });
  const keyLog = createFailureLog(logger, { recovered: 'Google accepts the service account' });

  // --- Gladys side effects, never fatal --------------------------------------

  async function publishStatus() {
    const error = configError ?? accountError;
    const message = error ? errorTexts(error) : undefined;
    const key = JSON.stringify([error === null, message ?? null]);
    if (key === lastStatus || !gladys.connected) {
      return;
    }
    try {
      await (error ? gladys.setConnectionStatus(false, message) : gladys.setConnectionStatus(true));
      lastStatus = key;
      statusLog.ok();
    } catch (err) {
      statusLog.fail(`Cannot publish the connection status: ${err.message}`);
    }
  }

  async function fire(key, data) {
    try {
      await gladys.publishSceneEvent(key, data);
    } catch (err) {
      logger.warn(`Cannot fire the "${key}" trigger: ${err.message}`);
    }
  }

  function refreshWidget() {
    try {
      gladys.requestWidgetRefresh(WIDGET_KEY);
    } catch (err) {
      logger.debug(`Widget refresh not requested: ${err.message}`);
    }
  }

  /** What a call to Google says of the service account; publishes the changes. */
  async function noteAccount(current, err) {
    if (current !== generation) {
      return;
    }
    if (err && ACCOUNT_KINDS.has(err.kind)) {
      keyLog.fail(`Service account refused: ${err.message}`);
      if (accountError?.kind !== err.kind || accountError?.detail !== err.detail) {
        accountError = err;
        refreshWidget();
        await publishStatus();
      }
    } else if (!err || err.keyAccepted) {
      // A success, or a refusal FCM made after accepting the token: the key
      // and the API work. A 429 or a 5xx (token endpoint or FCM) proves
      // nothing and keeps a refusal.
      keyLog.ok();
      if (accountError) {
        accountError = null;
        refreshWidget();
        await publishStatus();
      }
    }
  }

  // --- Configuration -----------------------------------------------------------

  async function applyConfig(raw) {
    config = normalizeConfig(raw);
    generation += 1;
    const current = generation;
    if (config.service_account !== appliedKey) {
      // Another key may be good: nothing said until Google answers. The same
      // key (a reconnection) keeps its refusal, so the status does not blink.
      accountError = null;
    }
    appliedKey = config.service_account;
    let account = null;
    try {
      account = parseServiceAccount(config.service_account);
      configError = null;
    } catch (err) {
      configError = err;
    }
    if (config.recipient_errors.length > 0) {
      // The valid recipients keep working: the bad entries are said in the
      // logs, the widget and the check.
      logger.warn(`${config.recipient_errors.length} recipient entry(ies) ignored`);
    }
    client = account
      ? new FcmClient({
          projectId: account.projectId,
          tokens: new TokenSource({ account, request, now: () => now().getTime() }),
          request,
        })
      : null;
    if (configError) {
      logger.warn(`Configuration incomplete: ${configError.message}`);
    } else {
      logger.info(
        `Configured: project ${account.projectId}, ${config.recipients.length} recipient(s)`,
      );
    }
    refreshWidget();
    if (!client) {
      await publishStatus();
    } else {
      try {
        await client.tokens.get({ timeoutMs: ACTION_TIMEOUT_MS });
        await noteAccount(current, null);
      } catch (err) {
        if (ACCOUNT_KINDS.has(err.kind)) {
          await noteAccount(current, err);
        } else {
          // Google out of reach: the next message will tell.
          logger.warn(`Cannot check the service account now: ${err.message}`);
        }
      }
      await publishStatus();
    }
  }

  // --- Daily cap -----------------------------------------------------------------

  // Whether the trigger fired is stored (history.data.alerted): a restart at
  // the cap does not fire it again.
  function checkLimit(limit) {
    const count = history.count();
    if (count < limit) {
      history.setAlerted(false);
      return;
    }
    if (!history.data.alerted) {
      history.setAlerted(true);
      logger.warn(`Daily cap reached: ${count} message(s) in 24 h`);
      fire(TRIGGERS.DAILY_LIMIT, { limit });
    }
  }

  /** The error of a recipient names it in the texts. */
  function withRecipient(err, recipient) {
    if (recipient && RECIPIENT_KINDS.has(err?.kind) && !err.detail) {
      err.detail = recipient.name;
    }
    return err;
  }

  // --- Deliveries ----------------------------------------------------------------

  /**
   * Sends one message, built by `build` from the configuration of the moment.
   * Every failure (configuration, message, Google) ends here: counted when
   * the message may be out, said on the widget, the trigger fired.
   * @param {string} origin `scene_action` or `gladys_message`
   * @param {(settings: object) => { recipient: object, message: object }} build
   * @param {{ timeoutMs: number, retry: boolean }} options
   * @returns {Promise<void>}
   */
  async function deliver(origin, build, { timeoutMs, retry }) {
    await loaded;
    // Captured once: a configuration saved meanwhile must not mix settings.
    const settings = config;
    const current = generation;
    const sender = client;
    let recipient = null;
    try {
      if (configError) {
        throw configError;
      }
      const built = build(settings);
      recipient = built.recipient;
      checkLimit(settings.daily_limit);
      // Messages still on their way count: a burst cannot overshoot the cap.
      if (history.count() + inFlight >= settings.daily_limit) {
        throw new FcmError(ERROR_KINDS.DAILY_LIMIT, 'Daily cap reached');
      }
      inFlight += 1;
      try {
        await sender.send(built.message, { timeoutMs });
      } catch (err) {
        if (!retry || err?.kind !== ERROR_KINDS.UNREACHABLE) {
          throw err;
        }
        logger.debug(`Google not reached, second try: ${err.message}`);
        await sender.send(built.message, { timeoutMs });
      } finally {
        // Released just before the message is recorded (no await in between).
        inFlight -= 1;
      }
    } catch (err) {
      withRecipient(err, recipient);
      if (err?.uncertain) {
        history.recordSent({ uncertain: true });
      }
      history.recordFailure(err?.kind ?? 'unknown', recipient?.name ?? null);
      await noteAccount(current, err);
      deliveryLog.fail(`Message not sent (${origin}): ${err?.message}`);
      checkLimit(settings.daily_limit);
      refreshWidget();
      const event = failed(origin, err, recipient, settings);
      // A Gladys message is acked within 5 s: its trigger is not waited for.
      if (origin !== 'gladys_message') {
        await event;
      }
      throw err;
    }
    history.recordSent();
    history.clearFailure();
    deliveryLog.ok();
    logger.debug(`Message sent (${origin})`);
    await noteAccount(current, null);
    checkLimit(settings.daily_limit);
    refreshWidget();
  }

  function failed(origin, err, recipient, settings) {
    const reason = failureReason(err?.kind);
    const last = lastFailureEvent.get(reason);
    if (last !== undefined && now().getTime() - last < FAILURE_EVENT_INTERVAL_MS) {
      return Promise.resolve();
    }
    lastFailureEvent.set(reason, now().getTime());
    return fire(TRIGGERS.FAILED, {
      reason,
      origin,
      recipient: recipient?.name ?? '',
      error: errorText(err, settings.language),
    });
  }

  // --- Check (dry run) -------------------------------------------------------------

  /**
   * The key, then every recipient of the list with `validate_only`: nothing
   * is delivered nor counted. A dead token is remembered for the widget.
   */
  async function checkRecipients() {
    await loaded;
    const settings = config;
    const current = generation;
    const sender = client;
    const fail = (err) =>
      new ActionFailure(each(REPORT_TEXT, (t, lang) => t.checkFailed(errorText(err, lang))));
    if (configError) {
      throw fail(configError);
    }
    try {
      await sender.tokens.get({ timeoutMs: ACTION_TIMEOUT_MS });
      await noteAccount(current, null);
    } catch (err) {
      await noteAccount(current, err);
      throw fail(err);
    }
    const results = await Promise.all(
      settings.recipients.map(async (recipient) => {
        try {
          await sender.send(checkMessage(recipient, settings), {
            timeoutMs: ACTION_TIMEOUT_MS,
            validateOnly: true,
          });
          return { recipient, error: null };
        } catch (err) {
          return { recipient, error: withRecipient(err, recipient) };
        }
      }),
    );
    const accountFailure = results.find(({ error }) => error && ACCOUNT_KINDS.has(error.kind));
    if (accountFailure) {
      await noteAccount(current, accountFailure.error);
      throw fail(accountFailure.error);
    }
    const failures = results.filter(({ error }) => error);
    if (failures.length > 0) {
      const { recipient, error } =
        failures.find(({ error: e }) => e.kind === ERROR_KINDS.UNREGISTERED) ?? failures[0];
      history.recordFailure(error.kind, recipient.name);
      logger.info(`Check: ${failures.length} of ${results.length} recipient(s) refused`);
    } else {
      // Only a failure the check can disprove: a recipient's, or the key's.
      const last = history.data.lastError?.kind;
      if (RECIPIENT_KINDS.has(last) || ACCOUNT_KINDS.has(last)) {
        history.clearFailure();
      }
      logger.info(`Check: ${results.length} recipient(s) accepted`);
    }
    refreshWidget();
    const ignored = settings.recipient_errors;
    const report = each(REPORT_TEXT, (t, lang) =>
      t
        .checked(
          results.length === 0
            ? t.noRecipient
            : results
                .map(
                  ({ recipient, error }) =>
                    `${recipient.name}: ${error ? reasonLine(error.kind, null, lang) : t.ok}`,
                )
                .join('; ')
                .concat('.'),
        )
        .concat(ignored.length > 0 ? ` ${t.ignored(ignored.join(', '))}` : ''),
    );
    if (failures.length > 0 || ignored.length > 0) {
      throw new ActionFailure(report);
    }
    return report;
  }

  // --- Handlers ----------------------------------------------------------------

  gladys.onSendMessage(async (contact, message) => {
    const values = normalizeContact(contact);
    if (values.recipient === '') {
      return; // the user chose no recipient in "My account"
    }
    try {
      await deliver('gladys_message', (settings) => fromGladysMessage(message, values, settings), {
        timeoutMs: MESSAGE_TIMEOUT_MS,
        retry: false,
      });
    } catch (err) {
      // The core logs this text: the English explanation, never a key.
      throw new Error(`Firebase: ${errorText(err, 'en')}`, { cause: err });
    }
  });

  // A scene action resolves its declared outputs (none here): the report is
  // for the logs, a failure is red in the scene.
  gladys.onSceneAction(SCENE_ACTION_KEY, async (fields) => {
    try {
      await deliver('scene_action', (settings) => fromSceneAction(fields, settings), {
        timeoutMs: ACTION_TIMEOUT_MS,
        retry: true,
      });
    } catch (err) {
      throw new ActionFailure(each(REPORT_TEXT, (t, lang) => t.failed(errorText(err, lang))));
    }
  });

  gladys.onAction(ACTION_KEY, () => checkRecipients());

  gladys.onWidgetGet(WIDGET_KEY, async ({ language, settings }) => {
    await loaded;
    const { lastSent, lastError } = history.data;
    return buildWidgetContent(
      {
        configured: configError === null,
        ignored: config.recipient_errors.length,
        keyRefused: accountError !== null,
        count: history.count(),
        limit: config.daily_limit,
        lastSent,
        lastError,
        now: now(),
      },
      language,
      settings,
    );
  });

  gladys.onWidgetAction(WIDGET_KEY, async (actionKey) => {
    if (actionKey !== CHECK_ACTION) {
      throw new ActionFailure(each(REPORT_TEXT, (t) => t.checkFailed(`"${actionKey}"`)));
    }
    // A toast holds 200 characters.
    const fit = (report) =>
      each(report, (text) => (text.length > 200 ? `${text.slice(0, 199)}…` : text));
    try {
      return fit(await checkRecipients());
    } catch (err) {
      if (err instanceof ActionFailure) {
        throw new ActionFailure(fit(err.message));
      }
      throw err;
    }
  });

  gladys.onConfigUpdated((raw) => applyConfig(raw));

  gladys.on('connected', async () => {
    lastStatus = null; // a new connection: publish the status again
    try {
      await applyConfig(gladys.config);
    } catch (err) {
      logger.error('Cannot apply the configuration', err);
    }
  });

  return {
    history,
    get config() {
      return config;
    },
    async stop() {
      generation += 1;
      await history.flush();
    },
  };
}
