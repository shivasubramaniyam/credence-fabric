import cors from 'cors';
import express, { type Express } from 'express';
import { env } from './config/env';
import { getFabricClient, type IFabricClient } from './fabric/fabricProvider';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requestContextMiddleware } from './middleware/requestContext';
import { createInvoiceRouter } from './routes/invoiceRoutes';
import { FactoringService } from './services/factoringService';

export function createApp(fabricClient: IFabricClient = getFabricClient()): Express {
  const app = express();

  app.use(
    cors({
      origin: env.corsOrigin,
      exposedHeaders: ['x-request-id'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({
      success: true,
      service: 'credence-fabric-api',
      fabricMode: fabricClient.mode,
      channel: env.channelName,
      chaincode: env.chaincodeName,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', requestContextMiddleware);

  const factoringService = new FactoringService(fabricClient);
  app.use('/api', createInvoiceRouter(factoringService));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
