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

export type MonochromeTheme = 'light' | 'dark';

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

export interface SubmitInvoicePayload {
  invoiceNumber: string;
  supplierName: string;
  buyerName: string;
  amount: number;
  discountRate: number;
  mode: SubmissionMode;
  targetBankMSP?: BankMSP;
  requireBuyerConfirmation?: boolean;
}

export interface SubmitBankQuotePayload {
  discountRate: number;
  advanceRate: number;
  sharePercent: number;
  notes?: string;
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

export interface ChaincodeEventNotification {
  eventName: string;
  transactionId: string;
  blockNumber: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface TransactionLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  requestId: string;
  orgMSP?: OrgMSP;
  action?: string;
  fabricTxId?: string;
  durationMs?: number;
  statusCode?: number;
  message: string;
}

export interface ApiHealth {
  service: string;
  fabricMode: 'gateway' | 'mock';
  channel: string;
  chaincode: string;
}

export interface ApiResponseMeta {
  requestId: string;
  orgMSP?: OrgMSP;
  fabricTxId?: string;
}
