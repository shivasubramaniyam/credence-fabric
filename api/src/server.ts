import { createApp } from './app';
import { env } from './config/env';
import { getFabricClient } from './fabric/fabricProvider';
import { logger } from './utils/logger';

const fabricClient = getFabricClient();
const app = createApp(fabricClient);

const server = app.listen(env.port, () => {
  logger.info('Credence Fabric API server started', {
    port: env.port,
    fabricMode: fabricClient.mode,
    channel: env.channelName,
    chaincode: env.chaincodeName,
  });
});

async function shutdown(signal: string): Promise<void> {
  logger.info('Shutting down API server', { signal });
  server.close(async () => {
    try {
      await fabricClient.close();
      logger.info('Shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error('Error during shutdown', {
        error: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    }
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
