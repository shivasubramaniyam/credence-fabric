import { useState, type FormEvent } from 'react';
import { useFactoring } from '../state/useFactoring';
import type { BankMSP } from '../types/factoring';

export function SubmitInvoicePanel() {
  const { state, submitInvoice } = useFactoring();
  const isSupplier = state.activeOrg === 'Org1MSP';

  const [invoiceNumber, setInvoiceNumber] = useState('INV-2026-001');
  const [supplierName, setSupplierName] = useState('Acme Industrial Ltd');
  const [buyerName, setBuyerName] = useState('Globex Logistics');
  const [amount, setAmount] = useState('50000');
  const [discountRate, setDiscountRate] = useState('2.5');
  const [targetBankMSP, setTargetBankMSP] = useState<BankMSP>('Org2MSP');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await submitInvoice({
      invoiceNumber,
      supplierName,
      buyerName,
      amount: Number(amount),
      discountRate: Number(discountRate),
      targetBankMSP,
    });
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Submit Invoice (Transient PDC)</h2>
          <p className="panel-note">
            Writes hash to public world state and commercial terms to bank-specific PDC.
          </p>
        </div>
        <span className="badge">{isSupplier ? 'ORG1 AUTHORIZED' : 'ORG1 ONLY'}</span>
      </div>

      {!isSupplier && (
        <div className="notice-box">
          Active identity is <strong>{state.activeOrg}</strong>. Switch to{' '}
          <strong>Org1MSP (Supplier)</strong> to submit invoices, or submit anyway to verify
          chaincode enforcement.
        </div>
      )}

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
            <span>Discount Rate (%)</span>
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

        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={state.loading.submit}>
            {state.loading.submit ? 'Committing to Ledger…' : 'Submit Private Invoice'}
          </button>
        </div>
      </form>
    </section>
  );
}
