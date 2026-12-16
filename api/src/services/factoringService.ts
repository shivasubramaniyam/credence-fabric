import type { IFabricClient } from '../fabric/fabricProvider';
import type {
  BankMSP,
  CollectionName,
  FabricTransactionResult,
  OrgMSP,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitInvoiceInput,
} from '../types/invoice';
import { ValidationError } from '../utils/errors';
import type { Logger } from '../utils/logger';

const VALID_COLLECTIONS = new Set<CollectionName>([
  'collectionSupplierBankA',
  'collectionSupplierBankB',
]);

const VALID_BANKS = new Set<BankMSP>(['Org2MSP', 'Org3MSP']);

export class FactoringService {
  constructor(private readonly fabric: IFabricClient) {}

  public async submitInvoice(
    orgMSP: OrgMSP,
    rawBody: unknown,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string }>> {
    const input = this.validateSubmitInput(rawBody);
    const scoped = txLogger.child({
      action: 'SubmitInvoice',
      targetBankMSP: input.targetBankMSP,
      invoiceNumber: input.invoiceNumber,
    });

    scoped.info('Submitting private invoice transaction to Fabric');
    const startedAt = Date.now();
    const result = await this.fabric.submitInvoice(orgMSP, input);

    scoped.info('SubmitInvoice committed', {
      fabricTxId: result.fabricTxId,
      invoiceHash: result.data.invoiceHash,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async financeInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; financedBy: OrgMSP }>> {
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const scoped = txLogger.child({
      action: 'FinanceInvoice',
      invoiceHash: cleanHash,
    });

    scoped.info('Submitting FinanceInvoice transaction to Fabric');
    const startedAt = Date.now();
    const result = await this.fabric.financeInvoice(orgMSP, cleanHash);

    scoped.info('FinanceInvoice committed', {
      fabricTxId: result.fabricTxId,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async rejectInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    rawBody: unknown,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; rejectedBy: OrgMSP; reason: string }>> {
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason) {
      throw new ValidationError('Rejection reason is required.');
    }

    const scoped = txLogger.child({
      action: 'RejectInvoice',
      invoiceHash: cleanHash,
    });

    scoped.info('Submitting RejectInvoice transaction to Fabric');
    const startedAt = Date.now();
    const result = await this.fabric.rejectInvoice(orgMSP, cleanHash, reason);

    scoped.info('RejectInvoice committed', {
      fabricTxId: result.fabricTxId,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async settleInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; settledBy: OrgMSP }>> {
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const scoped = txLogger.child({
      action: 'SettleInvoice',
      invoiceHash: cleanHash,
    });

    scoped.info('Submitting SettleInvoice transaction to Fabric');
    const startedAt = Date.now();
    const result = await this.fabric.settleInvoice(orgMSP, cleanHash);

    scoped.info('SettleInvoice committed', {
      fabricTxId: result.fabricTxId,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async getPrivateInvoice(
    orgMSP: OrgMSP,
    collection: string,
    invoiceHash: string,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<PrivateInvoiceDetails>> {
    if (!VALID_COLLECTIONS.has(collection as CollectionName)) {
      throw new ValidationError(
        `Invalid collection "${collection}". Expected collectionSupplierBankA or collectionSupplierBankB.`,
      );
    }

    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const scoped = txLogger.child({
      action: 'GetPrivateInvoice',
      collection,
      invoiceHash: cleanHash,
    });

    const startedAt = Date.now();
    const result = await this.fabric.getPrivateInvoice(
      orgMSP,
      collection as CollectionName,
      cleanHash,
    );

    scoped.info('GetPrivateInvoice evaluated', {
      fabricTxId: result.fabricTxId,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async getAllPublicHashes(
    orgMSP: OrgMSP,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<PublicInvoiceRecord[]>> {
    const scoped = txLogger.child({ action: 'GetAllPublicHashes' });
    const startedAt = Date.now();
    const result = await this.fabric.getAllPublicHashes(orgMSP);

    scoped.info('GetAllPublicHashes evaluated', {
      fabricTxId: result.fabricTxId,
      count: result.data.length,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  private validateInvoiceHash(invoiceHash: string): string {
    const clean = invoiceHash.trim();
    if (!/^[a-fA-F0-9]{64}$/.test(clean)) {
      throw new ValidationError('invoiceHash must be a 64-character SHA-256 hex string.');
    }
    return clean.toLowerCase();
  }

  private validateSubmitInput(rawBody: unknown): SubmitInvoiceInput {
    if (!rawBody || typeof rawBody !== 'object') {
      throw new ValidationError('Request body must be a JSON object.');
    }

    const body = rawBody as Record<string, unknown>;
    const invoiceNumber = typeof body.invoiceNumber === 'string' ? body.invoiceNumber.trim() : '';
    const supplierName = typeof body.supplierName === 'string' ? body.supplierName.trim() : '';
    const buyerName = typeof body.buyerName === 'string' ? body.buyerName.trim() : '';
    const amount = Number(body.amount);
    const discountRate = Number(body.discountRate);
    const targetBankMSP = body.targetBankMSP as BankMSP;

    const fieldErrors: string[] = [];
    if (!invoiceNumber) fieldErrors.push('invoiceNumber is required');
    if (!supplierName) fieldErrors.push('supplierName is required');
    if (!buyerName) fieldErrors.push('buyerName is required');
    if (!Number.isFinite(amount) || amount <= 0) fieldErrors.push('amount must be > 0');
    if (!Number.isFinite(discountRate) || discountRate < 0 || discountRate > 100) {
      fieldErrors.push('discountRate must be between 0 and 100');
    }
    if (!VALID_BANKS.has(targetBankMSP)) {
      fieldErrors.push('targetBankMSP must be Org2MSP or Org3MSP');
    }

    if (fieldErrors.length > 0) {
      throw new ValidationError('Invalid invoice payload.', fieldErrors);
    }

    return {
      invoiceNumber,
      supplierName,
      buyerName,
      amount,
      discountRate,
      targetBankMSP,
    };
  }
}
