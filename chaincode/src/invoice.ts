// # TypeScript interfaces (PublicHash, PrivateInvoice & BankQuote)

export type Invoicestatus =
  | "OPEN"
  | "SUBMITTED"
  | "PARTIAL"
  | "FINANCED"
  | "REJECTED"
  | "SETTLED";

export type SubmissionMode = "DIRECT" | "RFQ";

export type BankMSP = "Org2MSP" | "Org3MSP";

export interface BankAllocation {
  bankMSP: BankMSP;
  sharePercent: number;
  financedAt: string;
}

// Stored on public channel state (visible to Supplier, Bank A, and Bank B)
export interface PublicInvoiceRecord {
  docType: "publicInvoice";
  invoiceHash: string;
  mode: SubmissionMode;
  status: Invoicestatus;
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

// Stored in bank-specific Private Data Collection (visible only to Supplier + target Bank)
export interface PrivateInvoiceDetails {
  docType: "privateInvoice";
  invoiceHash: string;
  invoiceNumber: string;
  supplierName: string;
  buyerName: string;
  amount: number;
  discountRate: number;
  targetBankMSP: BankMSP | "OPEN";
  mode: SubmissionMode;
  status: Invoicestatus;
  fundedPercent: number;
  rejectionReason?: string;
  settledAt?: string;
}

// Stored privately in each bank's PDC during blind RFQ bidding
export interface PrivateBankQuote {
  docType: "bankQuote";
  invoiceHash: string;
  bankMSP: BankMSP;
  discountRate: number;
  advanceRate: number;
  offeredSharePercent: number;
  notes?: string;
  quotedAt: string;
  status: "PENDING" | "ACCEPTED" | "DECLINED";
}
