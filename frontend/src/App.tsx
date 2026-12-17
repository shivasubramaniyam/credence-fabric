import { HeaderBar } from './components/HeaderBar';
import { PortfolioBar } from './components/PortfolioBar';
import { PrivateCollectionInspector } from './components/PrivateCollectionInspector';
import { PublicLedgerTable } from './components/PublicLedgerTable';
import { SubmitInvoicePanel } from './components/SubmitInvoicePanel';
import { TransactionAuditLog } from './components/TransactionAuditLog';
import { FactoringProvider } from './state/FactoringContext';
import { useFactoring } from './state/useFactoring';

function DashboardShell() {
  const { state, clearFeedback } = useFactoring();

  return (
    <div className="app-shell">
      <HeaderBar />
      <PortfolioBar />

      {state.feedback && (
        <div
          className={`feedback-banner ${
            state.feedback.kind === 'error' ? 'is-error' : 'is-success'
          }`}
          role="status"
        >
          <div>
            <strong>{state.feedback.title}:</strong> {state.feedback.detail}
            {(state.feedback.fabricTxId || state.feedback.requestId) && (
              <div className="meta-line">
                {state.feedback.fabricTxId ? `txId=${state.feedback.fabricTxId} ` : ''}
                {state.feedback.requestId ? `requestId=${state.feedback.requestId}` : ''}
              </div>
            )}
          </div>
          <button type="button" className="btn-xs" onClick={clearFeedback}>
            Dismiss
          </button>
        </div>
      )}

      <main className="main-grid">
        <div className="left-column">
          <SubmitInvoicePanel />
          <PrivateCollectionInspector />
        </div>
        <div className="right-column">
          <PublicLedgerTable />
          <TransactionAuditLog />
        </div>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <FactoringProvider>
      <DashboardShell />
    </FactoringProvider>
  );
}
