import { useCallback, useEffect, useReducer, useRef, type ReactNode } from 'react';
import { API_BASE_URL, ApiClientError, factoringApi } from '../api/factoringApi';
import type {
  ApiHealth,
  BankMSP,
  ChaincodeEventNotification,
  CollectionName,
  OrgMSP,
  PortfolioSummary,
  PrivateBankQuote,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitBankQuotePayload,
  SubmitInvoicePayload,
  TransactionLogEntry,
} from '../types/factoring';
import {
  FactoringContext,
  type FactoringState,
  type FeedbackBanner,
} from './useFactoring';

type FactoringAction =
  | { type: 'SET_ORG'; org: OrgMSP }
  | { type: 'TOGGLE_THEME' }
  | { type: 'SET_HEALTH'; health: ApiHealth | null; reachable: boolean }
  | { type: 'SET_SSE'; connected: boolean; eventLabel?: string }
  | { type: 'SET_LOADING'; key: keyof FactoringState['loading']; value: boolean }
  | {
      type: 'SET_PUBLIC_DATA';
      invoices: PublicInvoiceRecord[];
      logs: TransactionLogEntry[];
      portfolio: PortfolioSummary | null;
    }
  | { type: 'SELECT_INVOICE'; hash: string | null; collection: CollectionName }
  | {
      type: 'SET_PRIVATE_SUCCESS';
      details: PrivateInvoiceDetails;
      quotes: Partial<Record<CollectionName, PrivateBankQuote | null>>;
    }
  | {
      type: 'SET_PRIVATE_ERROR';
      error: { code: string; message: string; requestId?: string };
    }
  | { type: 'SET_FEEDBACK'; feedback: FeedbackBanner | null };

const initialState: FactoringState = {
  activeOrg: 'Org1MSP',
  theme: 'light',
  health: null,
  apiReachable: true,
  sseConnected: false,
  lastChaincodeEvent: null,
  portfolio: null,
  publicInvoices: [],
  selectedHash: null,
  selectedCollection: 'collectionSupplierBankA',
  privateInvoice: null,
  privateAccessError: null,
  quotes: {},
  txLogs: [],
  loading: {
    ledger: false,
    submit: false,
    finance: false,
    private: false,
  },
  feedback: null,
};

function factoringReducer(state: FactoringState, action: FactoringAction): FactoringState {
  switch (action.type) {
    case 'SET_ORG':
      return {
        ...state,
        activeOrg: action.org,
        privateInvoice: null,
        privateAccessError: null,
        quotes: {},
      };
    case 'TOGGLE_THEME':
      return {
        ...state,
        theme: state.theme === 'light' ? 'dark' : 'light',
      };
    case 'SET_HEALTH':
      return {
        ...state,
        health: action.health,
        apiReachable: action.reachable,
      };
    case 'SET_SSE':
      return {
        ...state,
        sseConnected: action.connected,
        lastChaincodeEvent: action.eventLabel ?? state.lastChaincodeEvent,
      };
    case 'SET_LOADING':
      return {
        ...state,
        loading: { ...state.loading, [action.key]: action.value },
      };
    case 'SET_PUBLIC_DATA':
      return {
        ...state,
        publicInvoices: action.invoices,
        txLogs: action.logs,
        portfolio: action.portfolio ?? state.portfolio,
      };
    case 'SELECT_INVOICE':
      return {
        ...state,
        selectedHash: action.hash,
        selectedCollection: action.collection,
        privateInvoice: null,
        privateAccessError: null,
        quotes: {},
      };
    case 'SET_PRIVATE_SUCCESS':
      return {
        ...state,
        privateInvoice: action.details,
        privateAccessError: null,
        quotes: action.quotes,
      };
    case 'SET_PRIVATE_ERROR':
      return {
        ...state,
        privateInvoice: null,
        privateAccessError: action.error,
        quotes: {},
      };
    case 'SET_FEEDBACK':
      return {
        ...state,
        feedback: action.feedback,
      };
    default:
      return state;
  }
}

function extractErrorInfo(err: unknown): {
  code: string;
  message: string;
  requestId?: string;
} {
  if (err instanceof ApiClientError) {
    return { code: err.code, message: err.message, requestId: err.requestId };
  }
  return {
    code: 'NETWORK_ERROR',
    message: err instanceof Error ? err.message : 'Unable to reach API server',
  };
}

export function FactoringProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(factoringReducer, initialState);
  const stateRef = useRef(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  const refreshAll = useCallback(async (orgOverride?: OrgMSP) => {
    const org = orgOverride ?? stateRef.current.activeOrg;
    dispatch({ type: 'SET_LOADING', key: 'ledger', value: true });
    try {
      const [health, publicRes, logsRes, portfolioRes] = await Promise.all([
        factoringApi.getHealth(),
        factoringApi.getPublicInvoices(org),
        factoringApi.getTransactionLogs(org, 30),
        factoringApi.getPortfolio(org),
      ]);
      dispatch({ type: 'SET_HEALTH', health, reachable: true });
      dispatch({
        type: 'SET_PUBLIC_DATA',
        invoices: publicRes.data,
        logs: logsRes.data,
        portfolio: portfolioRes.data,
      });
    } catch (err) {
      const info = extractErrorInfo(err);
      dispatch({ type: 'SET_HEALTH', health: null, reachable: false });
      dispatch({
        type: 'SET_FEEDBACK',
        feedback: {
          kind: 'error',
          title: info.code,
          detail: info.message,
          requestId: info.requestId,
        },
      });
    } finally {
      dispatch({ type: 'SET_LOADING', key: 'ledger', value: false });
    }
  }, []);

  const fetchQuotesForInvoice = useCallback(
    async (org: OrgMSP, collection: CollectionName, invoiceHash: string) => {
      const quotes: Partial<Record<CollectionName, PrivateBankQuote | null>> = {};
      const collectionsToProbe: CollectionName[] =
        org === 'Org1MSP'
          ? ['collectionSupplierBankA', 'collectionSupplierBankB']
          : [collection];

      await Promise.all(
        collectionsToProbe.map(async (col) => {
          try {
            const res = await factoringApi.getBankQuote(org, col, invoiceHash);
            quotes[col] = res.data;
          } catch {
            quotes[col] = null;
          }
        }),
      );
      return quotes;
    },
    [],
  );

  const inspectPrivateInvoice = useCallback(
    async (invoiceHash: string, collection: CollectionName, orgOverride?: OrgMSP) => {
      const org = orgOverride ?? stateRef.current.activeOrg;
      dispatch({ type: 'SELECT_INVOICE', hash: invoiceHash, collection });
      dispatch({ type: 'SET_LOADING', key: 'private', value: true });
      try {
        const [res, quotes] = await Promise.all([
          factoringApi.getPrivateInvoice(org, collection, invoiceHash),
          fetchQuotesForInvoice(org, collection, invoiceHash),
        ]);
        dispatch({ type: 'SET_PRIVATE_SUCCESS', details: res.data, quotes });
      } catch (err) {
        dispatch({ type: 'SET_PRIVATE_ERROR', error: extractErrorInfo(err) });
      } finally {
        dispatch({ type: 'SET_LOADING', key: 'private', value: false });
        try {
          const logsRes = await factoringApi.getTransactionLogs(org, 30);
          dispatch({
            type: 'SET_PUBLIC_DATA',
            invoices: stateRef.current.publicInvoices,
            logs: logsRes.data,
            portfolio: stateRef.current.portfolio,
          });
        } catch {
          // Ignore secondary log fetch failure
        }
      }
    },
    [fetchQuotesForInvoice],
  );

  const switchOrg = useCallback(
    (org: OrgMSP) => {
      dispatch({ type: 'SET_ORG', org });
      void refreshAll(org);
      if (stateRef.current.selectedHash) {
        void inspectPrivateInvoice(
          stateRef.current.selectedHash,
          stateRef.current.selectedCollection,
          org,
        );
      }
    },
    [inspectPrivateInvoice, refreshAll],
  );

  const runMutation = useCallback(
    async (
      loadingKey: 'submit' | 'finance',
      fn: () => Promise<{ title: string; detail: string; requestId?: string; fabricTxId?: string }>,
      afterHash?: string,
      afterCollection?: CollectionName,
    ): Promise<boolean> => {
      dispatch({ type: 'SET_LOADING', key: loadingKey, value: true });
      dispatch({ type: 'SET_FEEDBACK', feedback: null });
      try {
        const res = await fn();
        dispatch({
          type: 'SET_FEEDBACK',
          feedback: { kind: 'success', ...res },
        });
        await refreshAll();
        const targetHash = afterHash ?? stateRef.current.selectedHash;
        const targetCol = afterCollection ?? stateRef.current.selectedCollection;
        if (targetHash) {
          await inspectPrivateInvoice(targetHash, targetCol);
        }
        return true;
      } catch (err) {
        const info = extractErrorInfo(err);
        dispatch({
          type: 'SET_FEEDBACK',
          feedback: {
            kind: 'error',
            title: info.code,
            detail: info.message,
            requestId: info.requestId,
          },
        });
        await refreshAll();
        return false;
      } finally {
        dispatch({ type: 'SET_LOADING', key: loadingKey, value: false });
      }
    },
    [inspectPrivateInvoice, refreshAll],
  );

  const submitInvoice = useCallback(
    (payload: SubmitInvoicePayload) =>
      runMutation('submit', async () => {
        const res = await factoringApi.submitInvoice(stateRef.current.activeOrg, payload);
        const col: CollectionName =
          payload.mode === 'RFQ' || payload.targetBankMSP !== 'Org3MSP'
            ? 'collectionSupplierBankA'
            : 'collectionSupplierBankB';
        void inspectPrivateInvoice(res.data.invoiceHash, col);
        return {
          title: payload.mode === 'RFQ' ? 'BLIND RFQ OPENED' : 'INVOICE COMMITTED',
          detail: `Hash ${res.data.invoiceHash.slice(0, 16)}… written to ledger.`,
          requestId: res.meta?.requestId,
          fabricTxId: res.meta?.fabricTxId,
        };
      }),
    [inspectPrivateInvoice, runMutation],
  );

  const confirmBuyerAttestation = useCallback(
    (invoiceHash: string, attestationHash: string) =>
      runMutation('finance', async () => {
        const res = await factoringApi.confirmBuyerAttestation(
          stateRef.current.activeOrg,
          invoiceHash,
          attestationHash,
        );
        return {
          title: 'BUYER ATTESTATION CONFIRMED',
          detail: `Attestation ${res.data.buyerAttestationHash} recorded on-chain.`,
          requestId: res.meta?.requestId,
          fabricTxId: res.meta?.fabricTxId,
        };
      }, invoiceHash),
    [runMutation],
  );

  const submitBankQuote = useCallback(
    (invoiceHash: string, payload: SubmitBankQuotePayload) =>
      runMutation('finance', async () => {
        const res = await factoringApi.submitBankQuote(
          stateRef.current.activeOrg,
          invoiceHash,
          payload,
        );
        return {
          title: 'PRIVATE QUOTE SUBMITTED',
          detail: `Quote from ${res.data.bankMSP} stored privately in PDC.`,
          requestId: res.meta?.requestId,
          fabricTxId: res.meta?.fabricTxId,
        };
      }, invoiceHash),
    [runMutation],
  );

  const acceptBankQuote = useCallback(
    (invoiceHash: string, bankMSP: BankMSP) =>
      runMutation(
        'finance',
        async () => {
          const res = await factoringApi.acceptBankQuote(
            stateRef.current.activeOrg,
            invoiceHash,
            bankMSP,
          );
          return {
            title: 'QUOTE ACCEPTED',
            detail: `Locked invoice to winning bank ${res.data.winningBankMSP}.`,
            requestId: res.meta?.requestId,
            fabricTxId: res.meta?.fabricTxId,
          };
        },
        invoiceHash,
        bankMSP === 'Org2MSP' ? 'collectionSupplierBankA' : 'collectionSupplierBankB',
      ),
    [runMutation],
  );

  const financeInvoice = useCallback(
    (invoiceHash: string, sharePercent = 100) =>
      runMutation('finance', async () => {
        const res = await factoringApi.financeInvoice(
          stateRef.current.activeOrg,
          invoiceHash,
          sharePercent,
        );
        return {
          title: sharePercent < 100 ? 'SYNDICATED SHARE FINANCED' : 'INVOICE FINANCED',
          detail: `${res.data.financedBy} funded ${res.data.sharePercent}% of invoice.`,
          requestId: res.meta?.requestId,
          fabricTxId: res.meta?.fabricTxId,
        };
      }, invoiceHash),
    [runMutation],
  );

  const rejectInvoice = useCallback(
    (invoiceHash: string, reason: string) =>
      runMutation('finance', async () => {
        const res = await factoringApi.rejectInvoice(
          stateRef.current.activeOrg,
          invoiceHash,
          reason,
        );
        return {
          title: 'INVOICE REJECTED',
          detail: `Rejected by ${res.data.rejectedBy} (${res.data.reason}).`,
          requestId: res.meta?.requestId,
          fabricTxId: res.meta?.fabricTxId,
        };
      }, invoiceHash),
    [runMutation],
  );

  const settleInvoice = useCallback(
    (invoiceHash: string) =>
      runMutation('finance', async () => {
        const res = await factoringApi.settleInvoice(stateRef.current.activeOrg, invoiceHash);
        return {
          title: 'INVOICE SETTLED',
          detail: `Marked SETTLED by ${res.data.settledBy}.`,
          requestId: res.meta?.requestId,
          fabricTxId: res.meta?.fabricTxId,
        };
      }, invoiceHash),
    [runMutation],
  );

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    const source = new EventSource(`${API_BASE_URL}/api/events`);
    source.addEventListener('connected', () => {
      dispatch({ type: 'SET_SSE', connected: true });
    });
    source.addEventListener('chaincode', (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent).data) as ChaincodeEventNotification;
        dispatch({
          type: 'SET_SSE',
          connected: true,
          eventLabel: `${parsed.eventName} · #${parsed.blockNumber}`,
        });
        void refreshAll();
      } catch {
        // Ignore malformed event
      }
    });
    source.onerror = () => {
      dispatch({ type: 'SET_SSE', connected: false });
    };

    return () => {
      source.close();
    };
  }, [refreshAll]);

  return (
    <FactoringContext.Provider
      value={{
        state,
        switchOrg,
        toggleTheme: () => dispatch({ type: 'TOGGLE_THEME' }),
        clearFeedback: () => dispatch({ type: 'SET_FEEDBACK', feedback: null }),
        refreshAll,
        submitInvoice,
        confirmBuyerAttestation,
        submitBankQuote,
        acceptBankQuote,
        inspectPrivateInvoice,
        financeInvoice,
        rejectInvoice,
        settleInvoice,
      }}
    >
      {children}
    </FactoringContext.Provider>
  );
}
