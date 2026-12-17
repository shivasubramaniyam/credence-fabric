import { useFactoring } from '../state/useFactoring';

export function PortfolioBar() {
  const { state } = useFactoring();
  const p = state.portfolio;

  return (
    <section className="portfolio-grid" aria-label="Portfolio exposure summary">
      <div className="stat-card">
        <span className="stat-label">Active Exposure ({state.activeOrg})</span>
        <strong className="stat-value tabular">
          ${(p?.activeExposureAmount ?? 0).toLocaleString()}
        </strong>
      </div>
      <div className="stat-card">
        <span className="stat-label">Settled Volume</span>
        <strong className="stat-value tabular">
          ${(p?.settledVolumeAmount ?? 0).toLocaleString()}
        </strong>
      </div>
      <div className="stat-card">
        <span className="stat-label">Open RFQs</span>
        <strong className="stat-value tabular">{p?.openRfqCount ?? 0}</strong>
      </div>
      <div className="stat-card">
        <span className="stat-label">Syndicated Partial</span>
        <strong className="stat-value tabular">{p?.partialCount ?? 0}</strong>
      </div>
      <div className="stat-card">
        <span className="stat-label">Financed / Settled</span>
        <strong className="stat-value tabular">
          {(p?.financedCount ?? 0) + (p?.settledCount ?? 0)}
        </strong>
      </div>
    </section>
  );
}
