import { useState } from 'react';
import { useFactoring } from '../state/useFactoring';
import type { CollectionName } from '../types/factoring';

export function PrivateCollectionInspector() {
  const { state, inspectPrivateInvoice, financeInvoice, rejectInvoice, settleInvoice } =
    useFactoring();
  const [rejectReason, setRejectReason] = useState('Discount rate outside policy');
  const selectedHash = state.selectedHash;
  const details = state.privateInvoice;
  const err = state.privateAccessError;

  const isTargetBank = Boolean(details) && state.activeOrg === details?.targetBankMSP;
  const canFinance = isTargetBank && details?.status === 'SUBMITTED';
  const canSettle = isTargetBank && details?.status === 'FINANCED';

  const switchCollection = (collection: CollectionName) => {
    if (selectedHash) {
      void inspectPrivateInvoice(selectedHash, collection);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Private Data Collection Inspector</h2>
          <p className="panel-note">
            Enforces Fabric <code>memberOnlyRead</code> policy for{' '}
            <strong>{state.activeOrg}</strong>.
          </p>
        </div>

        {selectedHash && (
          <div className="btn-group">
            <button
              type="button"
              className={`btn-xs ${
                state.selectedCollection === 'collectionSupplierBankA' ? 'is-active' : ''
              }`}
              onClick={() => switchCollection('collectionSupplierBankA')}
            >
              collectionSupplierBankA
            </button>
            <button
              type="button"
              className={`btn-xs ${
                state.selectedCollection === 'collectionSupplierBankB' ? 'is-active' : ''
              }`}
              onClick={() => switchCollection('collectionSupplierBankB')}
            >
              collectionSupplierBankB
            </button>
          </div>
        )}
      </div>

      {!selectedHash ? (
        <div className="empty-state">
          Select an invoice from the Public Channel State table to inspect its private terms.
        </div>
      ) : state.loading.private ? (
        <div className="empty-state">Querying private collection as {state.activeOrg}…</div>
      ) : err ? (
        <div className="error-box">
          <div className="error-code">
            {err.code} · {state.selectedCollection}
          </div>
          <p>{err.message}</p>
          {err.requestId && <div className="meta-line">requestId: {err.requestId}</div>}
        </div>
      ) : details ? (
        <div className="private-card">
          <dl className="kv-grid">
            <div>
              <dt>Invoice Number</dt>
              <dd className="mono">{details.invoiceNumber}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <span
                  className={`status-pill ${
                    details.status === 'FINANCED' ? 'is-solid' : 'is-outline'
                  }`}
                >
                  {details.status}
                </span>
              </dd>
            </div>
            <div>
              <dt>Supplier</dt>
              <dd>{details.supplierName}</dd>
            </div>
            <div>
              <dt>Buyer</dt>
              <dd>{details.buyerName}</dd>
            </div>
            <div>
              <dt>Face Amount</dt>
              <dd className="tabular">${details.amount.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Discount Rate</dt>
              <dd className="tabular">{details.discountRate}%</dd>
            </div>
            <div>
              <dt>Target Bank</dt>
              <dd className="mono">{details.targetBankMSP}</dd>
            </div>
            <div>
              <dt>Collection</dt>
              <dd className="mono">{state.selectedCollection}</dd>
            </div>
          </dl>

          <div className="private-actions">
            {details.status === 'SETTLED' ? (
              <span className="muted-note">Invoice settled and closed.</span>
            ) : details.status === 'REJECTED' ? (
              <span className="muted-note">
                Rejected ({details.rejectionReason ?? 'No reason'}). Supplier (Org1MSP) can
                resubmit to another bank.
              </span>
            ) : canFinance ? (
              <div className="btn-group">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={state.loading.finance}
                  onClick={() => void financeInvoice(details.invoiceHash)}
                >
                  {state.loading.finance
                    ? 'Processing…'
                    : `Approve & Finance (${state.activeOrg})`}
                </button>
                <input
                  type="text"
                  aria-label="Rejection reason"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  style={{ padding: '6px 8px', border: '1px solid var(--border-strong)' }}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={state.loading.finance || !rejectReason.trim()}
                  onClick={() => void rejectInvoice(details.invoiceHash, rejectReason)}
                >
                  Reject
                </button>
              </div>
            ) : canSettle ? (
              <button
                type="button"
                className="btn-primary"
                disabled={state.loading.finance}
                onClick={() => void settleInvoice(details.invoiceHash)}
              >
                {state.loading.finance ? 'Settling…' : `Mark Settled (${state.activeOrg})`}
              </button>
            ) : (
              <span className="muted-note">
                Switch identity to <strong>{details.targetBankMSP}</strong> to manage this
                invoice.
              </span>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
