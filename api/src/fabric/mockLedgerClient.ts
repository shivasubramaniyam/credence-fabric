import * as crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  BankMSP,
  ChaincodeEventNotification,
  CollectionName,
  FabricTransactionResult,
  OrgMSP,
  PrivateBankQuote,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitBankQuoteInput,
  SubmitInvoiceInput,
} from '../types/invoice';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../utils/errors';
import type { ChaincodeEventListener, IFabricClient } from './fabricProvider';

const COLLECTION_MEMBERS: Record<CollectionName, ReadonlyArray<OrgMSP>> = {
  collectionSupplierBankA: ['Org1MSP', 'Org2MSP'],
  collectionSupplierBankB: ['Org1MSP', 'Org3MSP'],
};

function getCollectionForBank(bankMSP: BankMSP): CollectionName {
  return bankMSP === 'Org2MSP' ? 'collectionSupplierBankA' : 'collectionSupplierBankB';
}

function computeHash(
  invoiceNumber: string,
  supplierName: string,
  buyerName: string,
  amount: number,
): string {
  const normalized = `${invoiceNumber.trim().toUpperCase()}|${supplierName.trim().toUpperCase()}|${buyerName.trim().toUpperCase()}|${Number(amount).toFixed(2)}`;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

export class MockLedgerClient implements IFabricClient {
  public readonly mode = 'mock' as const;
  private readonly emitter = new EventEmitter();
  private blockHeight = 1;
  private readonly publicState = new Map<string, PublicInvoiceRecord>();
  private readonly privateInvoices: Record<CollectionName, Map<string, PrivateInvoiceDetails>> = {
    collectionSupplierBankA: new Map(),
    collectionSupplierBankB: new Map(),
  };
  private readonly privateQuotes: Record<CollectionName, Map<string, PrivateBankQuote>> = {
    collectionSupplierBankA: new Map(),
    collectionSupplierBankB: new Map(),
  };

  public async submitInvoice(
    orgMSP: OrgMSP,
    input: SubmitInvoiceInput,
  ): Promise<FabricTransactionResult<{ invoiceHash: string }>> {
    if (orgMSP !== 'Org1MSP') {
      throw new ForbiddenError('Only Supplier (Org1MSP) is authorized to submit invoices.');
    }

    const invoiceHash = computeHash(
      input.invoiceNumber,
      input.supplierName,
      input.buyerName,
      input.amount,
    );
    const existingPublic = this.publicState.get(invoiceHash);
    if (existingPublic && existingPublic.status !== 'REJECTED') {
      throw new ConflictError(
        'Double financing blocked: this invoice hash is already registered on the ledger.',
        'DOUBLE_FINANCING_BLOCKED',
      );
    }

    const now = new Date().toISOString();
    const initialStatus = input.mode === 'RFQ' ? 'OPEN' : 'SUBMITTED';
    const txId = `mock-tx-${crypto.randomUUID().slice(0, 12)}`;

    const publicRecord: PublicInvoiceRecord = {
      docType: 'publicInvoice',
      invoiceHash,
      mode: input.mode,
      status: initialStatus,
      submittedAt: now,
      fundedPercent: 0,
      allocations: [],
      requireBuyerConfirmation: Boolean(input.requireBuyerConfirmation),
      buyerConfirmed: Boolean(input.buyerAttestationHash),
      ...(input.buyerAttestationHash
        ? { buyerAttestationHash: input.buyerAttestationHash, buyerConfirmedAt: now }
        : {}),
    };

    const privateRecord: PrivateInvoiceDetails = {
      docType: 'privateInvoice',
      invoiceHash,
      invoiceNumber: input.invoiceNumber,
      supplierName: input.supplierName,
      buyerName: input.buyerName,
      amount: input.amount,
      discountRate: input.discountRate,
      targetBankMSP: input.mode === 'RFQ' ? 'OPEN' : (input.targetBankMSP ?? 'Org2MSP'),
      mode: input.mode,
      status: initialStatus,
      fundedPercent: 0,
    };

    this.publicState.set(invoiceHash, publicRecord);

    if (input.mode === 'RFQ') {
      this.privateInvoices.collectionSupplierBankA.set(invoiceHash, { ...privateRecord });
      this.privateInvoices.collectionSupplierBankB.set(invoiceHash, { ...privateRecord });
      this.emitChaincodeEvent('InvoiceRFQOpened', txId, { invoiceHash, mode: 'RFQ' });
    } else {
      const collection = getCollectionForBank(input.targetBankMSP ?? 'Org2MSP');
      this.privateInvoices[collection].set(invoiceHash, privateRecord);
      this.emitChaincodeEvent('InvoiceSubmitted', txId, {
        invoiceHash,
        targetBankMSP: input.targetBankMSP,
      });
    }

    return {
      data: { invoiceHash },
      fabricTxId: txId,
      orgMSP,
    };
  }

  public async confirmBuyerAttestation(
    orgMSP: OrgMSP,
    invoiceHash: string,
    attestationHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; buyerAttestationHash: string }>> {
    const cleanAttestation = attestationHash.trim();
    if (!cleanAttestation) {
      throw new ValidationError('Attestation hash is required.');
    }
    const publicRecord = this.publicState.get(invoiceHash);
    if (!publicRecord) {
      throw new NotFoundError(`Public record for invoice ${invoiceHash} not found`);
    }

    const txId = `mock-tx-${crypto.randomUUID().slice(0, 12)}`;
    this.publicState.set(invoiceHash, {
      ...publicRecord,
      buyerConfirmed: true,
      buyerAttestationHash: cleanAttestation,
      buyerConfirmedAt: new Date().toISOString(),
    });
    this.emitChaincodeEvent('BuyerConfirmed', txId, {
      invoiceHash,
      buyerAttestationHash: cleanAttestation,
    });

    return {
      data: { invoiceHash, buyerAttestationHash: cleanAttestation },
      fabricTxId: txId,
      orgMSP,
    };
  }

  public async submitBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    quote: SubmitBankQuoteInput,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; bankMSP: OrgMSP }>> {
    if (orgMSP !== 'Org2MSP' && orgMSP !== 'Org3MSP') {
      throw new ForbiddenError(`Unsupported bank MSP: ${orgMSP}`);
    }
    const collection = getCollectionForBank(orgMSP);
    const priv = this.privateInvoices[collection].get(invoiceHash);
    if (!priv) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found in ${collection}`);
    }
    const pub = this.publicState.get(invoiceHash);
    if (!pub || (pub.status !== 'OPEN' && pub.status !== 'PARTIAL')) {
      throw new ConflictError(
        `Quotes can only be submitted for OPEN or PARTIAL invoices (current: ${pub?.status ?? 'NONE'})`,
        'INVALID_INVOICE_STATE',
      );
    }

    const txId = `mock-tx-${crypto.randomUUID().slice(0, 12)}`;
    this.privateQuotes[collection].set(invoiceHash, {
      docType: 'bankQuote',
      invoiceHash,
      bankMSP: orgMSP,
      discountRate: quote.discountRate,
      advanceRate: quote.advanceRate,
      offeredSharePercent: quote.sharePercent,
      ...(quote.notes ? { notes: quote.notes } : {}),
      quotedAt: new Date().toISOString(),
      status: 'PENDING',
    });

    this.emitChaincodeEvent('BankQuoteSubmitted', txId, { invoiceHash, bankMSP: orgMSP });
    return { data: { invoiceHash, bankMSP: orgMSP }, fabricTxId: txId, orgMSP };
  }

  public async getBankQuote(
    orgMSP: OrgMSP,
    collection: CollectionName,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<PrivateBankQuote>> {
    if (!COLLECTION_MEMBERS[collection].includes(orgMSP)) {
      throw new ForbiddenError(
        `Access denied by Private Data Collection policy (memberOnlyRead). ${orgMSP} cannot read ${collection}.`,
      );
    }
    const quote = this.privateQuotes[collection].get(invoiceHash);
    if (!quote) {
      throw new NotFoundError(`No quote found for ${invoiceHash} in ${collection}`);
    }
    return { data: { ...quote }, fabricTxId: 'evaluate:readonly', orgMSP };
  }

  public async acceptBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    bankMSP: BankMSP,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; winningBankMSP: BankMSP }>> {
    if (orgMSP !== 'Org1MSP') {
      throw new ForbiddenError('Only Supplier (Org1MSP) can accept bank quotes.');
    }
    const collection = getCollectionForBank(bankMSP);
    const quote = this.privateQuotes[collection].get(invoiceHash);
    if (!quote) {
      throw new NotFoundError(`No quote found from ${bankMSP} for ${invoiceHash}`);
    }
    const priv = this.privateInvoices[collection].get(invoiceHash);
    const pub = this.publicState.get(invoiceHash);
    if (!priv || !pub) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found`);
    }
    if (pub.status !== 'OPEN') {
      throw new ConflictError(
        `Cannot accept quote when invoice status is ${pub.status}`,
        'INVALID_INVOICE_STATE',
      );
    }

    const txId = `mock-tx-${crypto.randomUUID().slice(0, 12)}`;
    this.privateQuotes[collection].set(invoiceHash, { ...quote, status: 'ACCEPTED' });
    this.privateInvoices[collection].set(invoiceHash, {
      ...priv,
      discountRate: quote.discountRate,
      targetBankMSP: bankMSP,
      status: 'SUBMITTED',
    });
    this.publicState.set(invoiceHash, {
      ...pub,
      status: 'SUBMITTED',
      winningBankMSP: bankMSP,
    });

    this.emitChaincodeEvent('BankQuoteAccepted', txId, { invoiceHash, winningBankMSP: bankMSP });
    return { data: { invoiceHash, winningBankMSP: bankMSP }, fabricTxId: txId, orgMSP };
  }

  public async financeInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    sharePercent = 100,
  ): Promise<
    FabricTransactionResult<{ invoiceHash: string; financedBy: OrgMSP; sharePercent: number }>
  > {
    if (orgMSP !== 'Org2MSP' && orgMSP !== 'Org3MSP') {
      throw new ForbiddenError(`Unsupported bank MSP: ${orgMSP}`);
    }

    const collection = getCollectionForBank(orgMSP);
    const privateRecord = this.privateInvoices[collection].get(invoiceHash);
    if (!privateRecord) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found in ${collection}`);
    }

    const publicRecord = this.publicState.get(invoiceHash);
    if (!publicRecord) {
      throw new NotFoundError(`Public record for invoice ${invoiceHash} not found`);
    }

    if (publicRecord.requireBuyerConfirmation && !publicRecord.buyerConfirmed) {
      throw new ConflictError(
        'Buyer attestation confirmation is required before financing this invoice.',
        'BUYER_CONFIRMATION_REQUIRED',
      );
    }

    if (
      publicRecord.status !== 'SUBMITTED' &&
      publicRecord.status !== 'OPEN' &&
      publicRecord.status !== 'PARTIAL'
    ) {
      throw new ConflictError(
        `Invoice ${invoiceHash} cannot be financed from status ${publicRecord.status}`,
        'INVALID_INVOICE_STATE',
      );
    }

    if (publicRecord.winningBankMSP && publicRecord.winningBankMSP !== orgMSP) {
      throw new ForbiddenError(`Invoice ${invoiceHash} is locked to winning bank ${publicRecord.winningBankMSP}`);
    }

    const nextFunded = publicRecord.fundedPercent + sharePercent;
    if (nextFunded > 100) {
      throw new ConflictError(
        `OVER_FINANCING_BLOCKED: Requested ${sharePercent}% exceeds remaining ${100 - publicRecord.fundedPercent}%`,
        'OVER_FINANCING_BLOCKED',
      );
    }

    const now = new Date().toISOString();
    const nextStatus = nextFunded === 100 ? 'FINANCED' : 'PARTIAL';
    const txId = `mock-tx-${crypto.randomUUID().slice(0, 12)}`;

    this.privateInvoices[collection].set(invoiceHash, {
      ...privateRecord,
      fundedPercent: nextFunded,
      status: nextStatus,
    });
    this.publicState.set(invoiceHash, {
      ...publicRecord,
      fundedPercent: nextFunded,
      allocations: [
        ...publicRecord.allocations,
        { bankMSP: orgMSP, sharePercent, financedAt: now },
      ],
      status: nextStatus,
      ...(nextStatus === 'FINANCED' ? { financedAt: now } : {}),
    });

    this.emitChaincodeEvent('InvoiceFinanced', txId, {
      invoiceHash,
      bank: orgMSP,
      sharePercent,
      fundedPercent: nextFunded,
      status: nextStatus,
    });

    return {
      data: { invoiceHash, financedBy: orgMSP, sharePercent },
      fabricTxId: txId,
      orgMSP,
    };
  }

  public async rejectInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    reason: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; rejectedBy: OrgMSP; reason: string }>> {
    if (orgMSP !== 'Org2MSP' && orgMSP !== 'Org3MSP') {
      throw new ForbiddenError(`Unsupported bank MSP: ${orgMSP}`);
    }

    const collection = getCollectionForBank(orgMSP);
    const privateRecord = this.privateInvoices[collection].get(invoiceHash);
    if (!privateRecord) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found in ${collection}`);
    }
    if (privateRecord.status !== 'SUBMITTED' && privateRecord.status !== 'OPEN') {
      throw new ConflictError(
        `Invoice ${invoiceHash} cannot be rejected from status ${privateRecord.status}`,
        'INVALID_INVOICE_STATE',
      );
    }

    const publicRecord = this.publicState.get(invoiceHash);
    if (!publicRecord) {
      throw new NotFoundError(`Public record for invoice ${invoiceHash} not found`);
    }

    const now = new Date().toISOString();
    const txId = `mock-tx-${crypto.randomUUID().slice(0, 12)}`;
    this.privateInvoices[collection].set(invoiceHash, {
      ...privateRecord,
      status: 'REJECTED',
      rejectionReason: reason,
    });
    this.publicState.set(invoiceHash, {
      ...publicRecord,
      status: 'REJECTED',
      rejectedAt: now,
      rejectionReason: reason,
    });

    this.emitChaincodeEvent('InvoiceRejected', txId, { invoiceHash, bank: orgMSP, reason });
    return { data: { invoiceHash, rejectedBy: orgMSP, reason }, fabricTxId: txId, orgMSP };
  }

  public async settleInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; settledBy: OrgMSP }>> {
    if (orgMSP !== 'Org2MSP' && orgMSP !== 'Org3MSP') {
      throw new ForbiddenError(`Unsupported bank MSP: ${orgMSP}`);
    }

    const collection = getCollectionForBank(orgMSP);
    const privateRecord = this.privateInvoices[collection].get(invoiceHash);
    if (!privateRecord) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found in ${collection}`);
    }
    const publicRecord = this.publicState.get(invoiceHash);
    if (!publicRecord) {
      throw new NotFoundError(`Public record for invoice ${invoiceHash} not found`);
    }
    if (publicRecord.status !== 'FINANCED') {
      throw new ConflictError(
        `Invoice ${invoiceHash} must be FINANCED before settlement (current: ${publicRecord.status})`,
        'INVALID_INVOICE_STATE',
      );
    }

    const now = new Date().toISOString();
    const txId = `mock-tx-${crypto.randomUUID().slice(0, 12)}`;
    this.privateInvoices[collection].set(invoiceHash, {
      ...privateRecord,
      status: 'SETTLED',
      settledAt: now,
    });
    this.publicState.set(invoiceHash, {
      ...publicRecord,
      status: 'SETTLED',
      settledAt: now,
    });

    this.emitChaincodeEvent('InvoiceSettled', txId, { invoiceHash, bank: orgMSP });
    return { data: { invoiceHash, settledBy: orgMSP }, fabricTxId: txId, orgMSP };
  }

  public async getPrivateInvoice(
    orgMSP: OrgMSP,
    collection: CollectionName,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<PrivateInvoiceDetails>> {
    if (!COLLECTION_MEMBERS[collection].includes(orgMSP)) {
      throw new ForbiddenError(
        `Access denied by Private Data Collection policy (memberOnlyRead). ${orgMSP} cannot read ${collection}.`,
      );
    }

    const record = this.privateInvoices[collection].get(invoiceHash);
    if (!record) {
      throw new NotFoundError(`No private data found for ${invoiceHash} in ${collection}`);
    }

    return {
      data: { ...record },
      fabricTxId: 'evaluate:readonly',
      orgMSP,
    };
  }

  public async getAllPublicHashes(
    orgMSP: OrgMSP,
  ): Promise<FabricTransactionResult<PublicInvoiceRecord[]>> {
    const records = Array.from(this.publicState.values()).sort((a, b) =>
      b.submittedAt.localeCompare(a.submittedAt),
    );
    return {
      data: records,
      fabricTxId: 'evaluate:readonly',
      orgMSP,
    };
  }

  public subscribeToEvents(listener: ChaincodeEventListener): () => void {
    this.emitter.on('chaincodeEvent', listener);
    return () => {
      this.emitter.off('chaincodeEvent', listener);
    };
  }

  public async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }

  private emitChaincodeEvent(
    eventName: string,
    transactionId: string,
    payload: Record<string, unknown>,
  ): void {
    this.blockHeight += 1;
    const evt: ChaincodeEventNotification = {
      eventName,
      transactionId,
      blockNumber: String(this.blockHeight),
      timestamp: new Date().toISOString(),
      payload,
    };
    this.emitter.emit('chaincodeEvent', evt);
  }
}
