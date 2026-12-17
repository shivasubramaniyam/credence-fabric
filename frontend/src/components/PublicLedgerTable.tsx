import { useFactoring } from '../state/useFactoring';
import type { CollectionName } from '../types/factoring';

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleTimeString();
}

export function PublicLedgerTable() {
  const { state, inspectPrivateInvoice } = useFactoring();

  const handleInspect = (hash: string, collection: CollectionName) => {
    void inspectPrivateInvoice(hash, collection);
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Public Channel State (Double-Financing & Syndication Guard)</h2>
          <p className="panel-note">
            Visible to Org1MSP, Org2MSP, and Org3MSP. Commercial invoice terms remain private in PDCs.
          </p>
        </div>
        <span className="badge">{state.publicInvoices.length} RECORDS</span>
      </div>

      {state.publicInvoices.length === 0 ? (
        <div className="empty-state">
          No public invoice hashes recorded yet. Submit an invoice as Org1MSP to populate the
          channel ledger.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Invoice Hash</th>
                <th>Mode</th>
                <th>Status</th>
                <th>Funded</th>
                <th>Buyer Attest</th>
                <th>Submitted</th>
                <th>Inspect PDC</th>
              </tr>
            </thead>
            <tbody>
              {state.publicInvoices.map((item) => {
                const isSelected = state.selectedHash === item.invoiceHash;
                const isSolid =
                  item.status === 'FINANCED' || item.status === 'SETTLED';
                return (
                  <tr key={item.invoiceHash} className={isSelected ? 'is-selected' : ''}>
                    <td className="mono" title={item.invoiceHash}>
                      {item.invoiceHash.slice(0, 12)}…{item.invoiceHash.slice(-6)}
                    </td>
                    <td className="mono">{item.mode ?? 'DIRECT'}</td>
                    <td>
                      <span className={`status-pill ${isSolid ? 'is-solid' : 'is-outline'}`}>
                        {item.status}
                      </span>
                    </td>
                    <td className="mono tabular">{item.fundedPercent ?? 0}%</td>
                    <td className="mono">
                      {item.buyerConfirmed
                        ? 'VERIFIED'
                        : item.requireBuyerConfirmation
                          ? 'REQUIRED'
                          : 'OPTIONAL'}
                    </td>
                    <td className="tabular">{formatTimestamp(item.submittedAt)}</td>
                    <td>
                      <div className="btn-group">
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() =>
                            handleInspect(item.invoiceHash, 'collectionSupplierBankA')
                          }
                        >
                          Bank A
                        </button>
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() =>
                            handleInspect(item.invoiceHash, 'collectionSupplierBankB')
                          }
                        >
                          Bank B
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
