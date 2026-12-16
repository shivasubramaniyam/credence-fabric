import { useCallback, useEffect, useReducer, type ReactNode } from 'react';
import { ApiClientError, factoringApi } from '../api/factoringApi';
import type {
  ApiHealth,
  CollectionName,
  OrgMSP,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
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
  | { type: 'SET_LOADING'; key: keyof FactoringState['loading']; value: boolean }
  | { type: 'SET_PUBLIC_DATA'; invoices: PublicInvoiceRecord[]; logs: TransactionLogEntry[] }
  | { type: 'SELECT_INVOICE'; hash: string | null; collection: CollectionName }
  | { type: 'SET_PRIVATE_SUCCESS'; details: PrivateInvoiceDetails }
  | {
      type: 'SET_PRIVATE_ERROR';
      error: { code: string; message: string; requestId?: string };
    }
  | { type: 'CLEAR_PRIVATE' }
  | { type: 'SET_FEEDBACK'; feedback: FeedbackBanner | null };

const initialState: FactoringState = {
  activeOrg: 'Org1MSP',
  theme: 'light',
  health: null,
  apiReachable: true,
  publicInvoices: [],
  selectedHash: null,
  selectedCollection: 'collectionSupplierBankA',
  privateInvoice: null,
  privateAccessError: null,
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
      };
    case 'SELECT_INVOICE':
      return {
        ...state,
        selectedHash: action.hash,
        selectedCollection: action.collection,
        privateInvoice: null,
        privateAccessError: null,
      };
    case 'SET_PRIVATE_SUCCESS':
      return {
        ...state,
        privateInvoice: action.details,
        privateAccessError: null,
      };
    case 'SET_PRIVATE_ERROR':
      return {
        ...state,
        privateInvoice: null,
        privateAccessError: action.error,
      };
    case 'CLEAR_PRIVATE':
      return {
        ...state,
        privateInvoice: null,
        privateAccessError: null,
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

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  const refreshAll = useCallback(
    async (orgOverride?: OrgMSP) => {
      const org = orgOverride ?? state.activeOrg;
      dispatch({ type: 'SET_LOADING', key: 'ledger', value: true });
      try {
        const [health, publicRes, logsRes] = await Promise.all([
          factoringApi.getHealth(),
          factoringApi.getPublicInvoices(org),
          factoringApi.getTransactionLogs(org, 30),
        ]);
        dispatch({ type: 'SET_HEALTH', health, reachable: true });
        dispatch({
          type: 'SET_PUBLIC_DATA',
          invoices: publicRes.data,
          logs: logsRes.data,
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
    },
    [state.activeOrg],
  );

  const inspectPrivateInvoice = useCallback(
    async (invoiceHash: string, collection: CollectionName, orgOverride?: OrgMSP) => {
      const org = orgOverride ?? state.activeOrg;
      dispatch({ type: 'SELECT_INVOICE', hash: invoiceHash, collection });
      dispatch({ type: 'SET_LOADING', key: 'private', value: true });
      try {
        const res = await factoringApi.getPrivateInvoice(org, collection, invoiceHash);
        dispatch({ type: 'SET_PRIVATE_SUCCESS', details: res.data });
      } catch (err) {
        dispatch({ type: 'SET_PRIVATE_ERROR', error: extractErrorInfo(err) });
      } finally {
        dispatch({ type: 'SET_LOADING', key: 'private', value: false });
        try {
          const logsRes = await factoringApi.getTransactionLogs(org, 30);
          dispatch({
            type: 'SET_PUBLIC_DATA',
            invoices: state.publicInvoices,
            logs: logsRes.data,
          });
        } catch {
          // Ignore secondary log fetch failure
        }
      }
    },
    [state.activeOrg, state.publicInvoices],
  );

  const switchOrg = useCallback(
    (org: OrgMSP) => {
      dispatch({ type: 'SET_ORG', org });
      void refreshAll(org);
      if (state.selectedHash) {
        void inspectPrivateInvoice(state.selectedHash, state.selectedCollection, org);
      }
    },
    [inspectPrivateInvoice, refreshAll, state.selectedCollection, state.selectedHash],
  );

  const submitInvoice = useCallback(
    async (payload: SubmitInvoicePayload): Promise<boolean> => {
      dispatch({ type: 'SET_LOADING', key: 'submit', value: true });
      dispatch({ type: 'SET_FEEDBACK', feedback: null });
      try {
        const res = await factoringApi.submitInvoice(state.activeOrg, payload);
        const collection: CollectionName =
          payload.targetBankMSP === 'Org2MSP'
            ? 'collectionSupplierBankA'
            : 'collectionSupplierBankB';

        dispatch({
          type: 'SET_FEEDBACK',
          feedback: {
            kind: 'success',
            title: 'INVOICE COMMITTED',
            detail: `Hash ${res.data.invoiceHash.slice(0, 16)}… stored on public ledger & ${collection}.`,
            requestId: res.meta?.requestId,
            fabricTxId: res.meta?.fabricTxId,
          },
        });
        await refreshAll();
        await inspectPrivateInvoice(res.data.invoiceHash, collection);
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
        dispatch({ type: 'SET_LOADING', key: 'submit', value: false });
      }
    },
    [inspectPrivateInvoice, refreshAll, state.activeOrg],
  );

  const financeInvoice = useCallback(
    async (invoiceHash: string): Promise<boolean> => {
      dispatch({ type: 'SET_LOADING', key: 'finance', value: true });
      dispatch({ type: 'SET_FEEDBACK', feedback: null });
      try {
        const res = await factoringApi.financeInvoice(state.activeOrg, invoiceHash);
        dispatch({
          type: 'SET_FEEDBACK',
          feedback: {
            kind: 'success',
            title: 'INVOICE FINANCED',
            detail: `Marked FINANCED by ${res.data.financedBy}.`,
            requestId: res.meta?.requestId,
            fabricTxId: res.meta?.fabricTxId,
          },
        });
        await refreshAll();
        await inspectPrivateInvoice(invoiceHash, state.selectedCollection);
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
        dispatch({ type: 'SET_LOADING', key: 'finance', value: false });
      }
    },
    [inspectPrivateInvoice, refreshAll, state.activeOrg, state.selectedCollection],
  );

  const settleInvoice = useCallback(
    async (invoiceHash: string): Promise<boolean> => {
      dispatch({ type: 'SET_LOADING', key: 'finance', value: true });
      dispatch({ type: 'SET_FEEDBACK', feedback: null });
      try {
        const res = await factoringApi.settleInvoice(state.activeOrg, invoiceHash);
        dispatch({
          type: 'SET_FEEDBACK',
          feedback: {
            kind: 'success',
            title: 'INVOICE SETTLED',
            detail: `Marked SETTLED by ${res.data.settledBy}.`,
            requestId: res.meta?.requestId,
            fabricTxId: res.meta?.fabricTxId,
          },
        });
        await refreshAll();
        await inspectPrivateInvoice(invoiceHash, state.selectedCollection);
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
        dispatch({ type: 'SET_LOADING', key: 'finance', value: false });
      }
    },
    [inspectPrivateInvoice, refreshAll, state.activeOrg, state.selectedCollection],
  );

  const rejectInvoice = useCallback(
    async (invoiceHash: string, reason: string): Promise<boolean> => {
      dispatch({ type: 'SET_LOADING', key: 'finance', value: true });
      dispatch({ type: 'SET_FEEDBACK', feedback: null });
      try {
        const res = await factoringApi.rejectInvoice(state.activeOrg, invoiceHash, reason);
        dispatch({
          type: 'SET_FEEDBACK',
          feedback: {
            kind: 'success',
            title: 'INVOICE REJECTED',
            detail: `Rejected by ${res.data.rejectedBy} (${res.data.reason}). Supplier may resubmit.`,
            requestId: res.meta?.requestId,
            fabricTxId: res.meta?.fabricTxId,
          },
        });
        await refreshAll();
        await inspectPrivateInvoice(invoiceHash, state.selectedCollection);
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
        dispatch({ type: 'SET_LOADING', key: 'finance', value: false });
      }
    },
    [inspectPrivateInvoice, refreshAll, state.activeOrg, state.selectedCollection],
  );

  useEffect(() => {
    void refreshAll();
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
