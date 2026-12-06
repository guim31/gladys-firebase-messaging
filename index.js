// -----------------------------------------------------------------------------
// Entry point: wires the Gladys SDK to the Firebase Cloud Messaging integration (src/app.js).
// Handlers are registered before connect().
//
// Environment provided by the Gladys supervisor: GLADYS_HOST_API_URL,
// GLADYS_INTEGRATION_TOKEN, GLADYS_INTEGRATION_SELECTOR (read by the SDK).
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { registerHandlers } from './src/app.js';

const gladys = new GladysIntegration();
const app = registerHandlers(gladys);

gladys.handleShutdown(async (signal) => {
  logger.info(`Received ${signal}, stopping`);
  await app.stop();
});

logger.info('Starting the Firebase Cloud Messaging integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
