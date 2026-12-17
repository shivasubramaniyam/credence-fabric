import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import {
  connect,
  hash,
  signers,
  type Contract,
  type Gateway,
  type Identity,
  type Network,
  type Signer,
} from '@hyperledger/fabric-gateway';
import { env, type OrgConnectionConfig } from '../config/env';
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
import { FabricNetworkError, mapFabricError } from '../utils/errors';
import { logger } from '../utils/logger';
import type { ChaincodeEventListener, IFabricClient } from './fabricProvider';

interface OrgGatewayHandle {
  grpcClient: grpc.Client;
  gateway: Gateway;
  network: Network;
  contract: Contract;
}

const utf8Decoder = new TextDecoder();

export class GatewayFabricClient implements IFabricClient {
  public readonly mode = 'gateway' as const;
  private readonly handles = new Map<OrgMSP, OrgGatewayHandle>();
  private readonly pending = new Map<OrgMSP, Promise<OrgGatewayHandle>>();
  private readonly listeners = new Set<ChaincodeEventListener>();
  private eventStreamActive = false;
  private eventStreamClose: (() => void) | null = null;

  public async submitInvoice(
    orgMSP: OrgMSP,
    input: SubmitInvoiceInput,
  ): Promise<FabricTransactionResult<{ invoiceHash: string }>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const endorsingOrganizations =
        input.mode === 'RFQ'
          ? ['Org1MSP', 'Org2MSP', 'Org3MSP']
          : [orgMSP, input.targetBankMSP ?? 'Org2MSP'];

      const committed = await contract.submitAsync('SubmitInvoice', {
        transientData: {
          invoice_data: Buffer.from(JSON.stringify(input), 'utf8'),
        },
        endorsingOrganizations,
      });

      const status = await committed.getStatus();
      if (!status.successful) {
        throw new FabricNetworkError(
          `Transaction ${status.transactionId} failed to commit with status code ${status.code}`,
          'FABRIC_COMMIT_FAILED',
        );
      }

      const invoiceHash = utf8Decoder.decode(committed.getResult());
      return {
        data: { invoiceHash },
        fabricTxId: committed.getTransactionId(),
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async confirmBuyerAttestation(
    orgMSP: OrgMSP,
    invoiceHash: string,
    attestationHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; buyerAttestationHash: string }>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const committed = await contract.submitAsync('ConfirmBuyerAttestation', {
        arguments: [invoiceHash, attestationHash],
        endorsingOrganizations: ['Org1MSP', 'Org2MSP', 'Org3MSP'],
      });

      const status = await committed.getStatus();
      if (!status.successful) {
        throw new FabricNetworkError(
          `Transaction ${status.transactionId} failed to commit with status code ${status.code}`,
          'FABRIC_COMMIT_FAILED',
        );
      }

      return {
        data: { invoiceHash, buyerAttestationHash: attestationHash },
        fabricTxId: committed.getTransactionId(),
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async submitBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    quote: SubmitBankQuoteInput,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; bankMSP: OrgMSP }>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const committed = await contract.submitAsync('SubmitBankQuote', {
        arguments: [
          invoiceHash,
          String(quote.discountRate),
          String(quote.advanceRate),
          String(quote.sharePercent),
          quote.notes ?? '',
        ],
        endorsingOrganizations: ['Org1MSP', orgMSP],
      });

      const status = await committed.getStatus();
      if (!status.successful) {
        throw new FabricNetworkError(
          `Transaction ${status.transactionId} failed to commit with status code ${status.code}`,
          'FABRIC_COMMIT_FAILED',
        );
      }

      return {
        data: { invoiceHash, bankMSP: orgMSP },
        fabricTxId: committed.getTransactionId(),
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async getBankQuote(
    orgMSP: OrgMSP,
    collection: CollectionName,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<PrivateBankQuote>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const resultBytes = await contract.evaluateTransaction(
        'GetBankQuote',
        collection,
        invoiceHash,
      );
      const parsed = JSON.parse(utf8Decoder.decode(resultBytes)) as PrivateBankQuote;
      return {
        data: parsed,
        fabricTxId: 'evaluate:readonly',
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async acceptBankQuote(
    orgMSP: OrgMSP,
    invoiceHash: string,
    bankMSP: BankMSP,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; winningBankMSP: BankMSP }>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const committed = await contract.submitAsync('AcceptBankQuote', {
        arguments: [invoiceHash, bankMSP],
        endorsingOrganizations: ['Org1MSP', bankMSP],
      });

      const status = await committed.getStatus();
      if (!status.successful) {
        throw new FabricNetworkError(
          `Transaction ${status.transactionId} failed to commit with status code ${status.code}`,
          'FABRIC_COMMIT_FAILED',
        );
      }

      return {
        data: { invoiceHash, winningBankMSP: bankMSP },
        fabricTxId: committed.getTransactionId(),
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async financeInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    sharePercent = 100,
  ): Promise<
    FabricTransactionResult<{ invoiceHash: string; financedBy: OrgMSP; sharePercent: number }>
  > {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const committed = await contract.submitAsync('FinanceInvoice', {
        arguments: [invoiceHash, String(sharePercent)],
        endorsingOrganizations: ['Org1MSP', orgMSP],
      });

      const status = await committed.getStatus();
      if (!status.successful) {
        throw new FabricNetworkError(
          `Transaction ${status.transactionId} failed to commit with status code ${status.code}`,
          'FABRIC_COMMIT_FAILED',
        );
      }

      return {
        data: { invoiceHash, financedBy: orgMSP, sharePercent },
        fabricTxId: committed.getTransactionId(),
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async rejectInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
    reason: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; rejectedBy: OrgMSP; reason: string }>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const committed = await contract.submitAsync('RejectInvoice', {
        arguments: [invoiceHash, reason],
        endorsingOrganizations: ['Org1MSP', orgMSP],
      });

      const status = await committed.getStatus();
      if (!status.successful) {
        throw new FabricNetworkError(
          `Transaction ${status.transactionId} failed to commit with status code ${status.code}`,
          'FABRIC_COMMIT_FAILED',
        );
      }

      return {
        data: { invoiceHash, rejectedBy: orgMSP, reason },
        fabricTxId: committed.getTransactionId(),
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async settleInvoice(
    orgMSP: OrgMSP,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<{ invoiceHash: string; settledBy: OrgMSP }>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const committed = await contract.submitAsync('SettleInvoice', {
        arguments: [invoiceHash],
        endorsingOrganizations: ['Org1MSP', orgMSP],
      });

      const status = await committed.getStatus();
      if (!status.successful) {
        throw new FabricNetworkError(
          `Transaction ${status.transactionId} failed to commit with status code ${status.code}`,
          'FABRIC_COMMIT_FAILED',
        );
      }

      return {
        data: { invoiceHash, settledBy: orgMSP },
        fabricTxId: committed.getTransactionId(),
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async getPrivateInvoice(
    orgMSP: OrgMSP,
    collection: CollectionName,
    invoiceHash: string,
  ): Promise<FabricTransactionResult<PrivateInvoiceDetails>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const resultBytes = await contract.evaluateTransaction(
        'GetPrivateInvoice',
        collection,
        invoiceHash,
      );
      const parsed = JSON.parse(utf8Decoder.decode(resultBytes)) as PrivateInvoiceDetails;
      return {
        data: parsed,
        fabricTxId: 'evaluate:readonly',
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public async getAllPublicHashes(
    orgMSP: OrgMSP,
  ): Promise<FabricTransactionResult<PublicInvoiceRecord[]>> {
    try {
      const { contract } = await this.getHandle(orgMSP);
      const resultBytes = await contract.evaluateTransaction('GetAllPublicHashes');
      const parsed = JSON.parse(utf8Decoder.decode(resultBytes)) as PublicInvoiceRecord[];
      return {
        data: parsed,
        fabricTxId: 'evaluate:readonly',
        orgMSP,
      };
    } catch (err) {
      throw mapFabricError(err);
    }
  }

  public subscribeToEvents(listener: ChaincodeEventListener): () => void {
    this.listeners.add(listener);
    if (!this.eventStreamActive) {
      this.eventStreamActive = true;
      void this.runEventLoop();
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async runEventLoop(): Promise<void> {
    while (this.eventStreamActive) {
      try {
        const { network } = await this.getHandle('Org1MSP');
        const events = await network.getChaincodeEvents(env.chaincodeName);
        this.eventStreamClose = () => events.close();

        for await (const evt of events) {
          if (!this.eventStreamActive) break;
          let payload: Record<string, unknown> = {};
          try {
            payload = JSON.parse(utf8Decoder.decode(evt.payload)) as Record<string, unknown>;
          } catch {
            payload = { raw: utf8Decoder.decode(evt.payload) };
          }
          const notification: ChaincodeEventNotification = {
            eventName: evt.eventName,
            transactionId: evt.transactionId,
            blockNumber: evt.blockNumber.toString(),
            timestamp: new Date().toISOString(),
            payload,
          };
          for (const listener of this.listeners) {
            listener(notification);
          }
        }
      } catch (err) {
        if (!this.eventStreamActive) break;
        logger.warn('Chaincode event stream disconnected, retrying in 3s', {
          error: err instanceof Error ? err.message : String(err),
        });
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  public async close(): Promise<void> {
    this.eventStreamActive = false;
    this.eventStreamClose?.();
    this.eventStreamClose = null;
    for (const [orgMSP, handle] of this.handles.entries()) {
      handle.gateway.close();
      handle.grpcClient.close();
      logger.info('Closed Fabric Gateway connection', { orgMSP });
    }
    this.handles.clear();
  }

  private async getHandle(orgMSP: OrgMSP): Promise<OrgGatewayHandle> {
    const existing = this.handles.get(orgMSP);
    if (existing) {
      return existing;
    }

    const inflight = this.pending.get(orgMSP);
    if (inflight) {
      return inflight;
    }

    const creationPromise = this.createHandle(env.orgs[orgMSP]).finally(() => {
      this.pending.delete(orgMSP);
    });
    this.pending.set(orgMSP, creationPromise);
    const created = await creationPromise;
    this.handles.set(orgMSP, created);
    return created;
  }

  private async createHandle(orgConfig: OrgConnectionConfig): Promise<OrgGatewayHandle> {
    const tlsRootCert = await fs.readFile(orgConfig.tlsCertPath);
    const tlsCredentials = grpc.credentials.createSsl(tlsRootCert);
    const grpcClient = new grpc.Client(orgConfig.peerEndpoint, tlsCredentials, {
      'grpc.ssl_target_name_override': orgConfig.peerHostAlias,
    });

    const identity = await this.loadIdentity(orgConfig);
    const signer = await this.loadSigner(orgConfig);

    const gateway = connect({
      client: grpcClient,
      identity,
      signer,
      hash: hash.sha256,
      evaluateOptions: () => ({ deadline: Date.now() + 5_000 }),
      endorseOptions: () => ({ deadline: Date.now() + 15_000 }),
      submitOptions: () => ({ deadline: Date.now() + 5_000 }),
      commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
    });

    const network = gateway.getNetwork(env.channelName);
    const contract = network.getContract(env.chaincodeName);
    logger.info('Initialized Fabric Gateway handle', {
      orgMSP: orgConfig.mspId,
      peerEndpoint: orgConfig.peerEndpoint,
      channel: env.channelName,
      chaincode: env.chaincodeName,
    });

    return { grpcClient, gateway, network, contract };
  }

  private async loadIdentity(orgConfig: OrgConnectionConfig): Promise<Identity> {
    const certPath = await this.firstFileInDir(orgConfig.certDirectoryPath);
    const credentials = await fs.readFile(certPath);
    return { mspId: orgConfig.mspId, credentials };
  }

  private async loadSigner(orgConfig: OrgConnectionConfig): Promise<Signer> {
    const keyPath = await this.firstFileInDir(orgConfig.keyDirectoryPath);
    const privateKeyPem = await fs.readFile(keyPath);
    const privateKey = crypto.createPrivateKey(privateKeyPem);
    return signers.newPrivateKeySigner(privateKey);
  }

  private async firstFileInDir(dirPath: string): Promise<string> {
    const files = await fs.readdir(dirPath);
    const first = files.find((f) => !f.startsWith('.'));
    if (!first) {
      throw new FabricNetworkError(
        `No credential file found in directory: ${dirPath}`,
        'MISSING_CREDENTIALS',
      );
    }
    return path.join(dirPath, first);
  }
}
