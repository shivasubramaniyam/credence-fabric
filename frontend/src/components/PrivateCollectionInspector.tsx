import { useState } from 'react';
import { useFactoring } from '../state/useFactoring';
import type { BankMSP, CollectionName } from '../types/factoring';

export function PrivateCollectionInspector() {
  const {
    state,
    inspectPrivateInvoice,
    confirmBuyerAttestation,
    submitBankQuote,
    acceptBankQuote,
    financeInvoice,
    rejectInvoice,
    settleInvoice,
  } = useFactoring();

  const [rejectReason, setRejectReason] = useState('Discount rate outside policy');
  const [attestationHash, setAttestationHash] = useState('sha256:buyer-po-verified-2026');
  const [sharePercent, setSharePercent] = useState('100');
  const [quoteDiscount, setQuoteDiscount] = useState('1.9');
  const [quoteAdvance, setQuoteAdvance] = useState('90');
  const [quoteShare, setQuoteShare] = useState('100');
  const [quoteNotes, setQuoteNotes] = useState('Same-day disbursement');

  const selectedHash = state.selectedHash;
  const details = state.privateInvoice;
  const err = state.privateAccessError;
  const publicMatch = state.publicInvoices.find((p) => p.invoiceHash === selectedHash);

  const isSupplier = state.activeOrg === 'Org1MSP';
  const isBank = state.activeOrg === 'Org2MSP' || state.activeOrg === 'Org3MSP';
  const isTargetBank =
    Boolean(details) &&
    (details?.targetBankMSP === state.activeOrg || details?.targetBankMSP === 'OPEN');

  const remainingShare = Math.max(0, 100 - (publicMatch?.fundedPercent ?? details?.fundedPercent ?? 0));
  const canFinance =
    isBank &&
    isTargetBank &&
    (details?.status === 'SUBMITTED' ||
      details?.status === 'OPEN' ||
      details?.status === 'PARTIAL');
  const canQuote = isBank && (publicMatch?.status === 'OPEN' || publicMatch?.status === 'PARTIAL');
  const canSettle = isBank && isTargetBank && publicMatch?.status === 'FINANCED';

  const switchCollection = (collection: CollectionName) => {
    if (selectedHash) {
      void inspectPrivateInvoice(selectedHash, collection);
    }
  };

  const quoteA = state.quotes.collectionSupplierBankA;
  const quoteB = state.quotes.collectionSupplierBankB;

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Private Data Collection & Deal Room</h2>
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
              Bank A PDC
            </button>
            <button
              type="button"
              className={`btn-xs ${
                state.selectedCollection === 'collectionSupplierBankB' ? 'is-active' : ''
              }`}
              onClick={() => switchCollection('collectionSupplierBankB')}
            >
              Bank B PDC
            </button>
          </div>
        )}
      </div>

      {!selectedHash ? (
        <div className="empty-state">
          Select an invoice from the Public Channel State table to inspect private terms, blind
          RFQ quotes, or syndicated allocations.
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
              <dt>Status / Funded</dt>
              <dd className="mono">
                {publicMatch?.status ?? details.status} ({publicMatch?.fundedPercent ?? details.fundedPercent}%)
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
              <dt>Mode / Routing</dt>
              <dd className="mono">
                {details.mode} → {publicMatch?.winningBankMSP ?? details.targetBankMSP}
              </dd>
            </div>
            <div>
              <dt>Collection</dt>
              <dd className="mono">{state.selectedCollection}</dd>
            </div>
          </dl>

          {publicMatch && Array.isArray(publicMatch.allocations) && publicMatch.allocations.length > 0 && (
            <div className="subpanel">
              <div className="subpanel-title">Syndicated Bank Allocations</div>
              <div className="allocation-list">
                {publicMatch.allocations.map((a, idx) => (
                  <span key={`${a.bankMSP}-${idx}`} className="badge">
                    {a.bankMSP}: {a.sharePercent}%
                  </span>
                ))}
              </div>
            </div>
          )}

          {publicMatch && !publicMatch.buyerConfirmed && (
            <div className="subpanel">
              <div className="subpanel-title">
                Buyer Attestation ({publicMatch.requireBuyerConfirmation ? 'Required' : 'Optional'})
              </div>
              <div className="inline-row">
                <input
                  type="text"
                  value={attestationHash}
                  onChange={(e) => setAttestationHash(e.target.value)}
                  aria-label="Buyer attestation hash"
                />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={state.loading.finance || !attestationHash.trim()}
                  onClick={() =>
                    void confirmBuyerAttestation(details.invoiceHash, attestationHash)
                  }
                >
                  Confirm Buyer Attestation
                </button>
              </div>
            </div>
          )}

          {canQuote && (
            <div className="subpanel">
              <div className="subpanel-title">Submit Blind RFQ Quote ({state.activeOrg})</div>
              <div className="quote-grid">
                <label className="field">
                  <span>Discount %</span>
                  <input
                    type="number"
                    step="0.1"
                    value={quoteDiscount}
                    onChange={(e) => setQuoteDiscount(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Advance %</span>
                  <input
                    type="number"
                    step="1"
                    value={quoteAdvance}
                    onChange={(e) => setQuoteAdvance(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Share %</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={quoteShare}
                    onChange={(e) => setQuoteShare(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Notes</span>
                  <input
                    type="text"
                    value={quoteNotes}
                    onChange={(e) => setQuoteNotes(e.target.value)}
                  />
                </label>
              </div>
              <button
                type="button"
                className="btn-secondary"
                disabled={state.loading.finance}
                onClick={() =>
                  void submitBankQuote(details.invoiceHash, {
                    discountRate: Number(quoteDiscount),
                    advanceRate: Number(quoteAdvance),
                    sharePercent: Number(quoteShare),
                    notes: quoteNotes,
                  })
                }
              >
                Submit Private Quote
              </button>
            </div>
          )}

          {(quoteA || quoteB) && (
            <div className="subpanel">
              <div className="subpanel-title">Private Quotes Visible to {state.activeOrg}</div>
              <div className="quotes-compare">
                {(['collectionSupplierBankA', 'collectionSupplierBankB'] as const).map((col) => {
                  const q = state.quotes[col];
                  if (!q) return null;
                  return (
                    <div key={col} className="quote-card">
                      <div className="quote-card-head">
                        <strong>{q.bankMSP}</strong>
                        <span className="badge">{q.status}</span>
                      </div>
                      <div className="mono">
                        Rate: {q.discountRate}% · Advance: {q.advanceRate}% · Share:{' '}
                        {q.offeredSharePercent}%
                      </div>
                      {q.notes && <div className="muted-note">{q.notes}</div>}
                      {isSupplier && publicMatch?.status === 'OPEN' && (
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={state.loading.finance}
                          onClick={() =>
                            void acceptBankQuote(details.invoiceHash, q.bankMSP as BankMSP)
                          }
                        >
                          Accept {q.bankMSP} Quote
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="private-actions">
            {publicMatch?.status === 'SETTLED' ? (
              <span className="muted-note">Invoice settled and closed.</span>
            ) : publicMatch?.status === 'REJECTED' ? (
              <span className="muted-note">
                Rejected ({publicMatch.rejectionReason ?? 'No reason'}). Supplier (Org1MSP) can
                resubmit.
              </span>
            ) : canFinance ? (
              <div className="action-stack">
                <div className="inline-row">
                  <label className="share-input">
                    <span>Share % (max {remainingShare}%)</span>
                    <input
                      type="number"
                      min="1"
                      max={remainingShare || 100}
                      value={sharePercent}
                      onChange={(e) => setSharePercent(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={state.loading.finance}
                    onClick={() =>
                      void financeInvoice(details.invoiceHash, Number(sharePercent))
                    }
                  >
                    {state.loading.finance
                      ? 'Processing…'
                      : `Finance ${sharePercent}% (${state.activeOrg})`}
                  </button>
                </div>

                {publicMatch?.status !== 'PARTIAL' && (
                  <div className="inline-row">
                    <input
                      type="text"
                      aria-label="Rejection reason"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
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
                )}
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
                Switch identity to an authorized bank to finance or settle this invoice.
              </span>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
