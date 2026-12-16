import * as crypto from 'node:crypto';
import type {
  BankMSP,
  CollectionName,
  FabricTransactionResult,
  OrgMSP,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitInvoiceInput,
} from '../types/invoice';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors';
import type { IFabricClient } from './fabricProvider';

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

/**
 * In-memory simulation mirroring FactoringContract + PDC memberOnlyRead rules
 * when FABRIC_MODE=mock is selected for local development without a Fabric network.
 */
export class MockLedgerClient implements IFabricClient {
  public readonly mode = 'mock' as const;
  private readonly publicState = new Map<string, PublicInvoiceRecord>();
  private readonly privateCollections: Record<CollectionName, Map<string, PrivateInvoiceDetails>> = {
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

    const collection = getCollectionForBank(input.targetBankMSP);
    const now = new Date().toISOString();

    this.publicState.set(invoiceHash, {
      docType: 'publicInvoice',
      invoiceHash,
      status: 'SUBMITTED',
      submittedAt: now,
    });

    this.privateCollections[collection].set(invoiceHash, {
      docType: 'privateInvoice',
      invoiceHash,
      invoiceNumber: input.invoiceNumber,
      supplierName: input.supplierName,
      buyerName: input.buyerName,
      amount: input.amount,
      discountRate: input.discountRate,
      targetBankMSP: input.targetBankMSP,
      status: 'SUBMITTED',
    });

    return {
      data: { invoiceHash },
      fabricTxId: `mock-tx-${crypto.randomUUID().slice(0, 12)}`,
      orgMSP,
    };
  }

  public async financeInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; financedBy: OrgMSP }>> {
    if (orgMSP !== 'Org2MSP' && orgMSP !== 'Org3MSP') {
      throw new ForbiddenError(`Unsupported bank MSP: ${orgMSP}`);
    }

    const collection = getCollectionForBank(orgMSP);
    const privateRecord = this.privateCollections[collection].get(invoiceHash);
    if (!privateRecord) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found in ${collection}`);
    }
    if (privateRecord.status !== 'SUBMITTED') {
      throw new ConflictError(
        `Invoice ${invoiceHash} cannot be financed from status ${privateRecord.status}`,
        'INVALID_INVOICE_STATE',
      );
    }

    const publicRecord = this.publicState.get(invoiceHash);
    if (!publicRecord) {
      throw new NotFoundError(`Public record for invoice ${invoiceHash} not found`);
    }

    const now = new Date().toISOString();
    this.privateCollections[collection].set(invoiceHash, {
      ...privateRecord,
      status: 'FINANCED',
    });
    this.publicState.set(invoiceHash, {
      ...publicRecord,
      status: 'FINANCED',
      financedAt: now,
    });

    return {
      data: { invoiceHash, financedBy: orgMSP },
      fabricTxId: `mock-tx-${crypto.randomUUID().slice(0, 12)}`,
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
    const privateRecord = this.privateCollections[collection].get(invoiceHash);
    if (!privateRecord) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found in ${collection}`);
    }
    if (privateRecord.status !== 'SUBMITTED') {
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
    this.privateCollections[collection].set(invoiceHash, {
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

    return {
      data: { invoiceHash, rejectedBy: orgMSP, reason },
      fabricTxId: `mock-tx-${crypto.randomUUID().slice(0, 12)}`,
      orgMSP,
    };
  }

  public async settleInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; settledBy: OrgMSP }>> {
    if (orgMSP !== 'Org2MSP' && orgMSP !== 'Org3MSP') {
      throw new ForbiddenError(`Unsupported bank MSP: ${orgMSP}`);
    }

    const collection = getCollectionForBank(orgMSP);
    const privateRecord = this.privateCollections[collection].get(invoiceHash);
    if (!privateRecord) {
      throw new NotFoundError(`Invoice ${invoiceHash} not found in ${collection}`);
    }
    if (privateRecord.status !== 'FINANCED') {
      throw new ConflictError(
        `Invoice ${invoiceHash} must be FINANCED before settlement (current: ${privateRecord.status})`,
        'INVALID_INVOICE_STATE',
      );
    }

    const publicRecord = this.publicState.get(invoiceHash);
    if (!publicRecord) {
      throw new NotFoundError(`Public record for invoice ${invoiceHash} not found`);
    }

    const now = new Date().toISOString();
    this.privateCollections[collection].set(invoiceHash, {
      ...privateRecord,
      status: 'SETTLED',
      settledAt: now,
    });
    this.publicState.set(invoiceHash, {
      ...publicRecord,
      status: 'SETTLED',
      settledAt: now,
    });

    return {
      data: { invoiceHash, settledBy: orgMSP },
      fabricTxId: `mock-tx-${crypto.randomUUID().slice(0, 12)}`,
      orgMSP,
    };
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

    const record = this.privateCollections[collection].get(invoiceHash);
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

  public async close(): Promise<void> {
    // Nothing to close for in-memory mock ledger
  }
}
