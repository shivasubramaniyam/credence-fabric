// # TypeScript interfaces (PublicHash & PrivateInvoice)

export type Invoicestatus = "SUBMITTED" | "FINANCED" | "REJECTED" | "SETTLED";

// Stored on public channel state (visible to Supplier, Bank A, and Bank B)
export interface PublicInvoiceRecord {
  docType: "publicInvoice";
  invoiceHash: string;
  status: Invoicestatus;
  submittedAt: string;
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
  targetBankMSP: "Org2MSP" | "Org3MSP";
  status: Invoicestatus;
  rejectionReason?: string;
  settledAt?: string;
}
