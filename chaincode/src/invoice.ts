// # TypeScript interfaces (PublicHash & PrivateInvoice)

export type Invoicestatus = "SUBMITTED" | "FINANCED";

// Stored on public channel state (visible to Supplier, Bank A, and Bank B)

export interface PublicInvoiceRecord {
  docType: "publicInvoice";
  invoiceHash: string;
  status: Invoicestatus;
  submittedAt: string;
  financedAt?: string;
}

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
}
