import type { ChaincodeEventListener, IFabricClient } from '../fabric/fabricProvider';
import type {
  BankMSP,
  CollectionName,
  FabricTransactionResult,
  OrgMSP,
  PortfolioSummary,
  PrivateBankQuote,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitBankQuoteInput,
  SubmitInvoiceInput,
  SubmissionMode,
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

  public subscribeToEvents(listener: ChaincodeEventListener): () => void {
    return this.fabric.subscribeToEvents(listener);
  }

  public async submitInvoice(
    orgMSP: OrgMSP,
    rawBody: unknown,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string }>> {
    const input = this.validateSubmitInput(rawBody);
    const scoped = txLogger.child({
      action: input.mode === 'RFQ' ? 'SubmitRFQ' : 'SubmitInvoice',
      targetBankMSP: input.targetBankMSP ?? 'OPEN',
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

  public async confirmBuyerAttestation(
    orgMSP: OrgMSP,
    invoiceHash: string,
    rawBody: unknown,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; buyerAttestationHash: string }>> {
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const attestationHash =
      typeof body.attestationHash === 'string' ? body.attestationHash.trim() : '';
    if (!attestationHash) {
      throw new ValidationError('attestationHash is required.');
    }

    const scoped = txLogger.child({ action: 'ConfirmBuyerAttestation', invoiceHash: cleanHash });
    const startedAt = Date.now();
    const result = await this.fabric.confirmBuyerAttestation(orgMSP, cleanHash, attestationHash);
    scoped.info('Buyer attestation committed', {
      fabricTxId: result.fabricTxId,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async submitBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    rawBody: unknown,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; bankMSP: OrgMSP }>> {
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const quote = this.validateQuoteInput(rawBody);
    const scoped = txLogger.child({ action: 'SubmitBankQuote', invoiceHash: cleanHash });
    const startedAt = Date.now();
    const result = await this.fabric.submitBankQuote(orgMSP, cleanHash, quote);
    scoped.info('Bank quote committed', {
      fabricTxId: result.fabricTxId,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async getBankQuote(
    orgMSP: OrgMSP,
    collection: string,
    invoiceHash: string,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<PrivateBankQuote>> {
    if (!VALID_COLLECTIONS.has(collection as CollectionName)) {
      throw new ValidationError(
        `Invalid collection "${collection}". Expected collectionSupplierBankA or collectionSupplierBankB.`,
      );
    }
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const scoped = txLogger.child({ action: 'GetBankQuote', collection, invoiceHash: cleanHash });
    const result = await this.fabric.getBankQuote(
      orgMSP,
      collection as CollectionName,
      cleanHash,
    );
    scoped.info('GetBankQuote evaluated');
    return result;
  }

  public async acceptBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    rawBody: unknown,
    txLogger: Logger,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; winningBankMSP: BankMSP }>> {
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const bankMSP = body.bankMSP as BankMSP;
    if (!VALID_BANKS.has(bankMSP)) {
      throw new ValidationError('bankMSP must be Org2MSP or Org3MSP.');
    }

    const scoped = txLogger.child({ action: 'AcceptBankQuote', invoiceHash: cleanHash, bankMSP });
    const startedAt = Date.now();
    const result = await this.fabric.acceptBankQuote(orgMSP, cleanHash, bankMSP);
    scoped.info('AcceptBankQuote committed', {
      fabricTxId: result.fabricTxId,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  public async financeInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    rawBody: unknown,
    txLogger: Logger,
  ): Promise<
    FabricTransactionResult<{ invoiceHash: string; financedBy: OrgMSP; sharePercent: number }>
  > {
    const cleanHash = this.validateInvoiceHash(invoiceHash);
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const sharePercent =
      body.sharePercent === undefined ? 100 : Number(body.sharePercent);
    if (!Number.isFinite(sharePercent) || sharePercent <= 0 || sharePercent > 100) {
      throw new ValidationError('sharePercent must be between 1 and 100.');
    }

    const scoped = txLogger.child({
      action: 'FinanceInvoice',
      invoiceHash: cleanHash,
      sharePercent,
    });

    scoped.info('Submitting FinanceInvoice transaction to Fabric');
    const startedAt = Date.now();
    const result = await this.fabric.financeInvoice(orgMSP, cleanHash, sharePercent);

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

    const scoped = txLogger.child({ action: 'RejectInvoice', invoiceHash: cleanHash });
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
    const scoped = txLogger.child({ action: 'SettleInvoice', invoiceHash: cleanHash });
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

  public async getPortfolioSummary(
    orgMSP: OrgMSP,
    txLogger: Logger,
  ): Promise<PortfolioSummary> {
    const pub = await this.getAllPublicHashes(orgMSP, txLogger);
    const records = pub.data;

    let activeExposureAmount = 0;
    let settledVolumeAmount = 0;

    const collectionsToCheck: CollectionName[] =
      orgMSP === 'Org2MSP'
        ? ['collectionSupplierBankA']
        : orgMSP === 'Org3MSP'
          ? ['collectionSupplierBankB']
          : ['collectionSupplierBankA', 'collectionSupplierBankB'];

    for (const rec of records) {
      if (
        rec.status !== 'PARTIAL' &&
        rec.status !== 'FINANCED' &&
        rec.status !== 'SETTLED'
      ) {
        continue;
      }

      const allocations = Array.isArray(rec.allocations) ? rec.allocations : [];
      const fundedPercent =
        rec.fundedPercent ?? (rec.status === 'FINANCED' || rec.status === 'SETTLED' ? 100 : 0);

      const relevantShare =
        orgMSP === 'Org1MSP'
          ? fundedPercent
          : allocations
              .filter((a) => a.bankMSP === orgMSP)
              .reduce((sum, a) => sum + a.sharePercent, 0);

      if (relevantShare <= 0) continue;

      for (const col of collectionsToCheck) {
        try {
          const priv = await this.fabric.getPrivateInvoice(orgMSP, col, rec.invoiceHash);
          const dollarShare = (priv.data.amount * relevantShare) / 100;
          if (rec.status === 'SETTLED') {
            settledVolumeAmount += dollarShare;
          } else {
            activeExposureAmount += dollarShare;
          }
          break;
        } catch {
          // Not present in this collection
        }
      }
    }

    return {
      orgMSP,
      totalInvoices: records.length,
      openRfqCount: records.filter((r) => r.status === 'OPEN').length,
      pendingDirectCount: records.filter((r) => r.status === 'SUBMITTED').length,
      partialCount: records.filter((r) => r.status === 'PARTIAL').length,
      financedCount: records.filter((r) => r.status === 'FINANCED').length,
      settledCount: records.filter((r) => r.status === 'SETTLED').length,
      rejectedCount: records.filter((r) => r.status === 'REJECTED').length,
      activeExposureAmount: Math.round(activeExposureAmount * 100) / 100,
      settledVolumeAmount: Math.round(settledVolumeAmount * 100) / 100,
    };
  }

  private validateInvoiceHash(invoiceHash: string): string {
    const clean = invoiceHash.trim();
    if (!/^[a-fA-F0-9]{64}$/.test(clean)) {
      throw new ValidationError('invoiceHash must be a 64-character SHA-256 hex string.');
    }
    return clean.toLowerCase();
  }

  private validateQuoteInput(rawBody: unknown): SubmitBankQuoteInput {
    if (!rawBody || typeof rawBody !== 'object') {
      throw new ValidationError('Request body must be a JSON object.');
    }
    const body = rawBody as Record<string, unknown>;
    const discountRate = Number(body.discountRate);
    const advanceRate = Number(body.advanceRate ?? 85);
    const sharePercent = Number(body.sharePercent ?? 100);
    const notes = typeof body.notes === 'string' ? body.notes.trim() : undefined;

    if (
      !Number.isFinite(discountRate) ||
      discountRate < 0 ||
      discountRate > 100 ||
      !Number.isFinite(advanceRate) ||
      advanceRate <= 0 ||
      advanceRate > 100 ||
      !Number.isFinite(sharePercent) ||
      sharePercent <= 0 ||
      sharePercent > 100
    ) {
      throw new ValidationError(
        'Invalid quote terms: discountRate (0-100), advanceRate (1-100), sharePercent (1-100).',
      );
    }

    return { discountRate, advanceRate, sharePercent, notes };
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
    const discountRate = Number(body.discountRate ?? 0);
    const mode: SubmissionMode = body.mode === 'RFQ' ? 'RFQ' : 'DIRECT';
    const targetBankMSP = body.targetBankMSP as BankMSP | undefined;
    const requireBuyerConfirmation = Boolean(body.requireBuyerConfirmation);
    const buyerAttestationHash =
      typeof body.buyerAttestationHash === 'string' && body.buyerAttestationHash.trim()
        ? body.buyerAttestationHash.trim()
        : undefined;

    const fieldErrors: string[] = [];
    if (!invoiceNumber) fieldErrors.push('invoiceNumber is required');
    if (!supplierName) fieldErrors.push('supplierName is required');
    if (!buyerName) fieldErrors.push('buyerName is required');
    if (!Number.isFinite(amount) || amount <= 0) fieldErrors.push('amount must be > 0');
    if (!Number.isFinite(discountRate) || discountRate < 0 || discountRate > 100) {
      fieldErrors.push('discountRate must be between 0 and 100');
    }
    if (mode === 'DIRECT' && (!targetBankMSP || !VALID_BANKS.has(targetBankMSP))) {
      fieldErrors.push('targetBankMSP must be Org2MSP or Org3MSP for DIRECT mode');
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
      mode,
      targetBankMSP,
      requireBuyerConfirmation,
      buyerAttestationHash,
    };
  }
}
