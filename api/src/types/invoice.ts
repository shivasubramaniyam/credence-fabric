export type OrgMSP = 'Org1MSP' | 'Org2MSP' | 'Org3MSP';

export type BankMSP = 'Org2MSP' | 'Org3MSP';

export type CollectionName = 'collectionSupplierBankA' | 'collectionSupplierBankB';

export type InvoiceStatus = 'SUBMITTED' | 'FINANCED' | 'REJECTED' | 'SETTLED';

export interface PublicInvoiceRecord {
  docType: 'publicInvoice';
  invoiceHash: string;
  status: InvoiceStatus;
  submittedAt: string;
  financedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  settledAt?: string;
}

export interface PrivateInvoiceDetails {
  docType: 'privateInvoice';
  invoiceHash: string;
  invoiceNumber: string;
  supplierName: string;
  buyerName: string;
  amount: number;
  discountRate: number;
  targetBankMSP: BankMSP;
  status: InvoiceStatus;
  rejectionReason?: string;
  settledAt?: string;
}

export interface SubmitInvoiceInput {
  invoiceNumber: string;
  supplierName: string;
  buyerName: string;
  amount: number;
  discountRate: number;
  targetBankMSP: BankMSP;
}

export interface FabricTransactionResult<T> {
  data: T;
  fabricTxId: string;
  orgMSP: OrgMSP;
}

export interface TransactionLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  requestId: string;
  orgMSP?: OrgMSP | undefined;
  action?: string | undefined;
  fabricTxId?: string | undefined;
  durationMs?: number | undefined;
  statusCode?: number | undefined;
  message: string;
  meta?: Record<string, unknown> | undefined;
}
