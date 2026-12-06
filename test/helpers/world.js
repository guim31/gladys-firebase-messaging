// -----------------------------------------------------------------------------
// The integration wired to the fake Gladys of the SDK and to the fake Google
// (token + FCM endpoints), on a clock the test moves.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import { TOKENS, createFakeGoogle, createMemoryStore, serviceAccountJson } from './fakeGoogle.js';

export const BASE_CONFIG = {
  service_account: serviceAccountJson(),
  recipients: `Phone = ${TOKENS.phone}; Tablet = ${TOKENS.tablet}; Family = /topics/family`,
  language: 'en',
};

export async function createWorld({ config = BASE_CONFIG, stored = {}, connect = true } = {}) {
  const clock = { time: new Date('2026-12-06T10:00:00Z') };
  const google = createFakeGoogle({ now: () => clock.time.getTime() });
  const gladys = createFakeGladys({ config });
  const store = createMemoryStore(stored);
  const app = registerHandlers(gladys, {
    request: google.request,
    store,
    now: () => new Date(clock.time),
  });
  if (connect) {
    await gladys.connect();
  }
  const advance = (ms) => {
    clock.time = new Date(clock.time.getTime() + ms);
  };
  return { gladys, fake: gladys.fake, google, store, clock, advance, app };
}
