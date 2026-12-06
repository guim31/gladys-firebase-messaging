// -----------------------------------------------------------------------------
// What the integration remembers between two starts (src/store.js, /data):
// the times of the messages sent over the last 24 hours (the daily cap is a
// sliding window, not a calendar day), the last message sent and the last
// failure (the widget).
//
// A message counts once it may have reached FCM: accepted, or sent
// without an answer. A message refused or never sent does not count. A dry run (the
// "Check" action) never counts.
// -----------------------------------------------------------------------------

export const WINDOW_MS = 24 * 60 * 60 * 1000;

export class History {
  /**
   * @param {object} options
   * @param {{ load(): Promise<object>, save(data: object): Promise<void>, flush(): Promise<void> }} options.store
   * @param {() => Date} options.now
   */
  constructor({ store, now }) {
    this.store = store;
    this.now = now;
    this.data = { sent: [], lastSent: null, lastError: null, alerted: false };
  }

  async load() {
    const stored = await this.store.load();
    const sent = Array.isArray(stored?.sent)
      ? // A time ahead of now (a clock set back) would hold a place for too long.
        stored.sent.filter((time) => Number.isFinite(time) && time <= this.now().getTime())
      : [];
    this.data = {
      sent,
      lastSent: typeof stored?.lastSent === 'string' ? stored.lastSent : null,
      lastError:
        stored?.lastError && typeof stored.lastError.kind === 'string'
          ? {
              kind: stored.lastError.kind,
              at: String(stored.lastError.at),
              recipient:
                typeof stored.lastError.recipient === 'string' ? stored.lastError.recipient : null,
            }
          : null,
      alerted: stored?.alerted === true,
    };
    this.prune();
  }

  prune() {
    const since = this.now().getTime() - WINDOW_MS;
    this.data.sent = this.data.sent.filter((time) => time > since);
  }

  /** Messages counted over the last 24 hours. */
  count() {
    this.prune();
    return this.data.sent.length;
  }

  /** When the oldest message of the window leaves it (ISO), or null. */
  nextFreeAt() {
    this.prune();
    return this.data.sent.length === 0
      ? null
      : new Date(Math.min(...this.data.sent) + WINDOW_MS).toISOString();
  }

  /** A message that may have reached FCM: counted. */
  recordSent({ uncertain = false } = {}) {
    const now = this.now();
    this.prune();
    this.data.sent.push(now.getTime());
    if (!uncertain) {
      this.data.lastSent = now.toISOString();
    }
    this.save();
  }

  /** Whether daily_limit_reached fired for the current run over the cap. */
  setAlerted(alerted) {
    if (this.data.alerted !== alerted) {
      this.data.alerted = alerted;
      this.save();
    }
  }

  /** @param {string} kind @param {string|null} [recipient] the name of the recipient at fault */
  recordFailure(kind, recipient = null) {
    this.data.lastError = { kind, at: this.now().toISOString(), recipient };
    this.save();
  }

  clearFailure() {
    if (this.data.lastError) {
      this.data.lastError = null;
      this.save();
    }
  }

  save() {
    return this.store.save(this.data);
  }

  flush() {
    return this.store.flush();
  }
}
