import { Router, type Request, type Response } from 'express';
import { FactoringService } from '../services/factoringService';
import { logger } from '../utils/logger';

export function createInvoiceRouter(service: FactoringService): Router {
  const router = Router();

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

  router.post('/invoices/:invoiceHash/finance', async (req: Request, res: Response) => {
    const invoiceHash = String(req.params.invoiceHash ?? '');
    const result = await service.financeInvoice(req.orgMSP, invoiceHash, req.txLogger);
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
