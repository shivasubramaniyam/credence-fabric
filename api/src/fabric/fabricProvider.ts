import { env } from '../config/env';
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
import { GatewayFabricClient } from './gatewayClient';
import { MockLedgerClient } from './mockLedgerClient';

export type ChaincodeEventListener = (event: ChaincodeEventNotification) => void;

export interface IFabricClient {
  readonly mode: 'gateway' | 'mock';
  submitInvoice(
    orgMSP: OrgMSP,
    input: SubmitInvoiceInput,
  ): Promise<FabricTransactionResult<{ invoiceHash: string }>>;
  confirmBuyerAttestation(
    orgMSP: OrgMSP,
    invoiceHash: string,
    attestationHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; buyerAttestationHash: string }>>;
  submitBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    quote: SubmitBankQuoteInput,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; bankMSP: OrgMSP }>>;
  getBankQuote(
    orgMSP: OrgMSP,
    collection: CollectionName,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<PrivateBankQuote>>;
  acceptBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    bankMSP: BankMSP,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; winningBankMSP: BankMSP }>>;
  financeInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    sharePercent?: number,
  ): Promise<
    FabricTransactionResult<{ invoiceHash: string; financedBy: OrgMSP; sharePercent: number }>
  >;
  rejectInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    reason: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; rejectedBy: OrgMSP; reason: string }>>;
  settleInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; settledBy: OrgMSP }>>;
  getPrivateInvoice(
    orgMSP: OrgMSP,
    collection: CollectionName,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<PrivateInvoiceDetails>>;
  getAllPublicHashes(
    orgMSP: OrgMSP,
  ): Promise<FabricTransactionResult<PublicInvoiceRecord[]>>;
  subscribeToEvents(listener: ChaincodeEventListener): () => void;
  close(): Promise<void>;
}

let sharedClient: IFabricClient | null = null;

export function getFabricClient(): IFabricClient {
  if (!sharedClient) {
    sharedClient =
      env.fabricMode === 'mock'
        ? new MockLedgerClient()
        : new GatewayFabricClient();
  }
  return sharedClient;
}
