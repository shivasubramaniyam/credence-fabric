export type OrgMSP = 'Org1MSP' | 'Org2MSP' | 'Org3MSP';

export type BankMSP = 'Org2MSP' | 'Org3MSP';

export type CollectionName = 'collectionSupplierBankA' | 'collectionSupplierBankB';

export type SubmissionMode = 'DIRECT' | 'RFQ';

export type InvoiceStatus =
  | 'OPEN'
  | 'SUBMITTED'
  | 'PARTIAL'
  | 'FINANCED'
  | 'REJECTED'
  | 'SETTLED';

export interface BankAllocation {
  bankMSP: BankMSP;
  sharePercent: number;
  financedAt: string;
}

export interface PublicInvoiceRecord {
  docType: 'publicInvoice';
  invoiceHash: string;
  mode: SubmissionMode;
  status: InvoiceStatus;
  submittedAt: string;
  fundedPercent: number;
  allocations: BankAllocation[];
  requireBuyerConfirmation: boolean;
  buyerConfirmed: boolean;
  buyerAttestationHash?: string;
  buyerConfirmedAt?: string;
  winningBankMSP?: BankMSP;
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
  targetBankMSP: BankMSP | 'OPEN';
  mode: SubmissionMode;
  status: InvoiceStatus;
  fundedPercent: number;
  rejectionReason?: string;
  settledAt?: string;
}

export interface PrivateBankQuote {
  docType: 'bankQuote';
  invoiceHash: string;
  bankMSP: BankMSP;
  discountRate: number;
  advanceRate: number;
  offeredSharePercent: number;
  notes?: string;
  quotedAt: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED';
}

export interface SubmitInvoiceInput {
  invoiceNumber: string;
  supplierName: string;
  buyerName: string;
  amount: number;
  discountRate: number;
  mode: SubmissionMode;
  targetBankMSP?: BankMSP | undefined;
  requireBuyerConfirmation?: boolean | undefined;
  buyerAttestationHash?: string | undefined;
}

export interface SubmitBankQuoteInput {
  discountRate: number;
  advanceRate: number;
  sharePercent: number;
  notes?: string | undefined;
}

export interface FabricTransactionResult<T> {
  data: T;
  fabricTxId: string;
  orgMSP: OrgMSP;
}

export interface ChaincodeEventNotification {
  eventName: string;
  transactionId: string;
  blockNumber: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface PortfolioSummary {
  orgMSP: OrgMSP;
  totalInvoices: number;
  openRfqCount: number;
  pendingDirectCount: number;
  partialCount: number;
  financedCount: number;
  settledCount: number;
  rejectedCount: number;
  activeExposureAmount: number;
  settledVolumeAmount: number;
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
