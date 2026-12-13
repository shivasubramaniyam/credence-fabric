export type OrgMSP = 'Org1MSP' | 'Org2MSP' | 'Org3MSP';

export type BankMSP = 'Org2MSP' | 'Org3MSP';

export type CollectionName = 'collectionSupplierBankA' | 'collectionSupplierBankB';

export type InvoiceStatus = 'SUBMITTED' | 'FINANCED';

export type MonochromeTheme = 'light' | 'dark';

export interface PublicInvoiceRecord {
  docType: 'publicInvoice';
  invoiceHash: string;
  status: InvoiceStatus;
  submittedAt: string;
  financedAt?: string;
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
}

export interface SubmitInvoicePayload {
  invoiceNumber: string;
  supplierName: string;
  buyerName: string;
  amount: number;
  discountRate: number;
  targetBankMSP: BankMSP;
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
