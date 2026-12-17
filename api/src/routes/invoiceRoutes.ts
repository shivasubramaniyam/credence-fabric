import { Router, type Request, type Response } from 'express';
import { FactoringService } from '../services/factoringService';
import { logger } from '../utils/logger';

export function createInvoiceRouter(service: FactoringService): Router {
  const router = Router();

  router.get('/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ requestId: req.requestId })}\n\n`);

    const unsubscribe = service.subscribeToEvents((evt) => {
      res.write(`event: chaincode\ndata: ${JSON.stringify(evt)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 20_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  router.get('/portfolio', async (req: Request, res: Response) => {
    const summary = await service.getPortfolioSummary(req.orgMSP, req.txLogger);
    res.json({
      success: true,
      meta: { requestId: req.requestId, orgMSP: req.orgMSP },
      data: summary,
    });
  });

  router.get('/invoices/public', async (req: Request, res: Response) => {
    const result = await service.getAllPublicHashes(req.orgMSP, req.txLogger);
    res.json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.get(
    '/invoices/private/:collection/:invoiceHash',
    async (req: Request, res: Response) => {
      const collection = String(req.params.collection ?? '');
      const invoiceHash = String(req.params.invoiceHash ?? '');
      const result = await service.getPrivateInvoice(
        req.orgMSP,
        collection,
        invoiceHash,
        req.txLogger,
      );
      res.json({
        success: true,
        meta: {
          requestId: req.requestId,
          orgMSP: result.orgMSP,
          fabricTxId: result.fabricTxId,
        },
        data: result.data,
      });
    },
  );

  router.get(
    '/invoices/quotes/:collection/:invoiceHash',
    async (req: Request, res: Response) => {
      const collection = String(req.params.collection ?? '');
      const invoiceHash = String(req.params.invoiceHash ?? '');
      const result = await service.getBankQuote(
        req.orgMSP,
        collection,
        invoiceHash,
        req.txLogger,
      );
      res.json({
        success: true,
        meta: {
          requestId: req.requestId,
          orgMSP: result.orgMSP,
          fabricTxId: result.fabricTxId,
        },
        data: result.data,
      });
    },
  );

  router.post('/invoices', async (req: Request, res: Response) => {
    const result = await service.submitInvoice(req.orgMSP, req.body, req.txLogger);
    res.status(201).json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.post('/invoices/:invoiceHash/attest', async (req: Request, res: Response) => {
    const invoiceHash = String(req.params.invoiceHash ?? '');
    const result = await service.confirmBuyerAttestation(
      req.orgMSP,
      invoiceHash,
      req.body,
      req.txLogger,
    );
    res.json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.post('/invoices/:invoiceHash/quotes', async (req: Request, res: Response) => {
    const invoiceHash = String(req.params.invoiceHash ?? '');
    const result = await service.submitBankQuote(
      req.orgMSP,
      invoiceHash,
      req.body,
      req.txLogger,
    );
    res.status(201).json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.post('/invoices/:invoiceHash/quotes/accept', async (req: Request, res: Response) => {
    const invoiceHash = String(req.params.invoiceHash ?? '');
    const result = await service.acceptBankQuote(
      req.orgMSP,
      invoiceHash,
      req.body,
      req.txLogger,
    );
    res.json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.post('/invoices/:invoiceHash/finance', async (req: Request, res: Response) => {
    const invoiceHash = String(req.params.invoiceHash ?? '');
    const result = await service.financeInvoice(
      req.orgMSP,
      invoiceHash,
      req.body,
      req.txLogger,
    );
    res.json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.post('/invoices/:invoiceHash/reject', async (req: Request, res: Response) => {
    const invoiceHash = String(req.params.invoiceHash ?? '');
    const result = await service.rejectInvoice(req.orgMSP, invoiceHash, req.body, req.txLogger);
    res.json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.post('/invoices/:invoiceHash/settle', async (req: Request, res: Response) => {
    const invoiceHash = String(req.params.invoiceHash ?? '');
    const result = await service.settleInvoice(req.orgMSP, invoiceHash, req.txLogger);
    res.json({
      success: true,
      meta: {
        requestId: req.requestId,
        orgMSP: result.orgMSP,
        fabricTxId: result.fabricTxId,
      },
      data: result.data,
    });
  });

  router.get('/transactions', (req: Request, res: Response) => {
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 50;
    res.json({
      success: true,
      meta: { requestId: req.requestId },
      data: logger.getRecentTransactionLogs(limit),
    });
  });

  return router;
}
