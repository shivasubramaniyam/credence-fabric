import { createContext, useContext } from 'react';
import type {
  ApiHealth,
  BankMSP,
  CollectionName,
  MonochromeTheme,
  OrgMSP,
  PortfolioSummary,
  PrivateBankQuote,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitBankQuotePayload,
  SubmitInvoicePayload,
  TransactionLogEntry,
} from '../types/factoring';

export interface FeedbackBanner {
  kind: 'success' | 'error';
  title: string;
  detail: string;
  requestId?: string;
  fabricTxId?: string;
}

export interface FactoringState {
  activeOrg: OrgMSP;
  theme: MonochromeTheme;
  health: ApiHealth | null;
  apiReachable: boolean;
  sseConnected: boolean;
  lastChaincodeEvent: string | null;
  portfolio: PortfolioSummary | null;
  publicInvoices: PublicInvoiceRecord[];
  selectedHash: string | null;
  selectedCollection: CollectionName;
  privateInvoice: PrivateInvoiceDetails | null;
  privateAccessError: { code: string; message: string; requestId?: string } | null;
  quotes: Partial<Record<CollectionName, PrivateBankQuote | null>>;
  txLogs: TransactionLogEntry[];
  loading: {
    ledger: boolean;
    submit: boolean;
    finance: boolean;
    private: boolean;
  };
  feedback: FeedbackBanner | null;
}

export interface FactoringContextValue {
  state: FactoringState;
  switchOrg: (org: OrgMSP) => void;
  toggleTheme: () => void;
  clearFeedback: () => void;
  refreshAll: (orgOverride?: OrgMSP) => Promise<void>;
  submitInvoice: (payload: SubmitInvoicePayload) => Promise<boolean>;
  confirmBuyerAttestation: (invoiceHash: string, attestationHash: string) => Promise<boolean>;
  submitBankQuote: (invoiceHash: string, payload: SubmitBankQuotePayload) => Promise<boolean>;
  acceptBankQuote: (invoiceHash: string, bankMSP: BankMSP) => Promise<boolean>;
  inspectPrivateInvoice: (
    invoiceHash: string,
    collection: CollectionName,
    orgOverride?: OrgMSP,
  ) => Promise<void>;
  financeInvoice: (invoiceHash: string, sharePercent?: number) => Promise<boolean>;
  rejectInvoice: (invoiceHash: string, reason: string) => Promise<boolean>;
  settleInvoice: (invoiceHash: string) => Promise<boolean>;
}

export const FactoringContext = createContext<FactoringContextValue | null>(null);

export function useFactoring(): FactoringContextValue {
  const ctx = useContext(FactoringContext);
  if (!ctx) {
    throw new Error('useFactoring must be used within a FactoringProvider');
  }
  return ctx;
}
