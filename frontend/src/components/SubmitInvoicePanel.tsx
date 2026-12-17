import { useState, type FormEvent } from 'react';
import { useFactoring } from '../state/useFactoring';
import type { BankMSP, SubmissionMode } from '../types/factoring';

export function SubmitInvoicePanel() {
  const { state, submitInvoice } = useFactoring();
  const isSupplier = state.activeOrg === 'Org1MSP';

  const [mode, setMode] = useState<SubmissionMode>('DIRECT');
  const [invoiceNumber, setInvoiceNumber] = useState('INV-2026-001');
  const [supplierName, setSupplierName] = useState('Acme Industrial Ltd');
  const [buyerName, setBuyerName] = useState('Globex Logistics');
  const [amount, setAmount] = useState('50000');
  const [discountRate, setDiscountRate] = useState('2.5');
  const [targetBankMSP, setTargetBankMSP] = useState<BankMSP>('Org2MSP');
  const [requireBuyerConfirmation, setRequireBuyerConfirmation] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await submitInvoice({
      invoiceNumber,
      supplierName,
      buyerName,
      amount: Number(amount),
      discountRate: Number(discountRate),
      mode,
      ...(mode === 'DIRECT' ? { targetBankMSP } : {}),
      requireBuyerConfirmation,
    });
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Submit Invoice (Transient PDC)</h2>
          <p className="panel-note">
            Direct bank routing with SBE or blind multi-bank RFQ bidding.
          </p>
        </div>
        <span className="badge">{isSupplier ? 'ORG1 AUTHORIZED' : 'ORG1 ONLY'}</span>
      </div>

      {!isSupplier && (
        <div className="notice-box">
          Active identity is <strong>{state.activeOrg}</strong>. Switch to{' '}
          <strong>Org1MSP (Supplier)</strong> to submit invoices.
        </div>
      )}

      <div className="mode-toggle" role="group" aria-label="Submission mode">
        <button
          type="button"
          className={`mode-btn ${mode === 'DIRECT' ? 'is-active' : ''}`}
          onClick={() => setMode('DIRECT')}
        >
          Direct to Bank
        </button>
        <button
          type="button"
          className={`mode-btn ${mode === 'RFQ' ? 'is-active' : ''}`}
          onClick={() => setMode('RFQ')}
        >
          Blind RFQ / Syndicated
        </button>
      </div>

      <form className="invoice-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="form-grid">
          <label className="field">
            <span>Invoice Number</span>
            <input
              type="text"
              required
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
            />
          </label>

          {mode === 'DIRECT' ? (
            <label className="field">
              <span>Target Bank</span>
              <select
                value={targetBankMSP}
                onChange={(e) => setTargetBankMSP(e.target.value as BankMSP)}
              >
                <option value="Org2MSP">Bank A (Org2MSP)</option>
                <option value="Org3MSP">Bank B (Org3MSP)</option>
              </select>
            </label>
          ) : (
            <div className="field">
              <span>Distribution</span>
              <input type="text" readOnly value="Both Bank A & Bank B PDCs" />
            </div>
          )}

          <label className="field">
            <span>Supplier Name</span>
            <input
              type="text"
              required
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Buyer Name</span>
            <input
              type="text"
              required
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Amount (USD)</span>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>

          <label className="field">
            <span>{mode === 'RFQ' ? 'Target Discount (%)' : 'Discount Rate (%)'}</span>
            <input
              type="number"
              min="0"
              max="100"
              step="0.1"
              required
              value={discountRate}
              onChange={(e) => setDiscountRate(e.target.value)}
            />
          </label>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={requireBuyerConfirmation}
            onChange={(e) => setRequireBuyerConfirmation(e.target.checked)}
          />
          <span>Require buyer attestation confirmation before financing</span>
        </label>

        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={state.loading.submit}>
            {state.loading.submit
              ? 'Committing to Ledger…'
              : mode === 'RFQ'
                ? 'Open Blind RFQ'
                : 'Submit Private Invoice'}
          </button>
        </div>
      </form>
    </section>
  );
}
