import { env } from '../config/env';
import type {
  CollectionName,
  FabricTransactionResult,
  OrgMSP,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitInvoiceInput,
} from '../types/invoice';
import { GatewayFabricClient } from './gatewayClient';
import { MockLedgerClient } from './mockLedgerClient';

export interface IFabricClient {
  readonly mode: 'gateway' | 'mock';
  submitInvoice(
    orgMSP: OrgMSP,
    input: SubmitInvoiceInput,
  ): Promise<FabricTransactionResult<{ invoiceHash: string }>>;
  financeInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; financedBy: OrgMSP }>>;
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
