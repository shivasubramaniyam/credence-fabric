import { useFactoring } from '../state/useFactoring';
import type { OrgMSP } from '../types/factoring';

const ORG_OPTIONS: ReadonlyArray<{ msp: OrgMSP; role: string }> = [
  { msp: 'Org1MSP', role: 'Supplier' },
  { msp: 'Org2MSP', role: 'Bank A' },
  { msp: 'Org3MSP', role: 'Bank B' },
];

export function HeaderBar() {
  const { state, switchOrg, toggleTheme, refreshAll } = useFactoring();

  return (
    <header className="header-bar">
      <div className="header-brand">
        <div className="brand-mark" aria-hidden="true">
          CF
        </div>
        <div>
          <h1 className="brand-title">CREDENCE FABRIC</h1>
          <p className="brand-subtitle">
            Multi-Bank Invoice Factoring ·{' '}
            {state.health
              ? `${state.health.channel} / ${state.health.chaincode} (${state.health.fabricMode})`
              : state.apiReachable
                ? 'Connecting…'
                : 'API Offline'}
            {' · '}
            <span className="stream-pill">
              {state.sseConnected ? 'LIVE STREAM' : 'STREAM OFFLINE'}
            </span>
            {state.lastChaincodeEvent ? ` · ${state.lastChaincodeEvent}` : ''}
          </p>
        </div>
      </div>

      <div className="header-controls">
        <div className="org-switcher" role="group" aria-label="Active organization identity">
          {ORG_OPTIONS.map((opt) => {
            const active = state.activeOrg === opt.msp;
            return (
              <button
                key={opt.msp}
                type="button"
                className={`org-btn ${active ? 'is-active' : ''}`}
                onClick={() => switchOrg(opt.msp)}
              >
                <span className="org-msp">{opt.msp}</span>
                <span className="org-role">{opt.role}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="btn-secondary"
          onClick={() => void refreshAll()}
          disabled={state.loading.ledger}
        >
          {state.loading.ledger ? 'Syncing…' : 'Sync'}
        </button>

        <button
          type="button"
          className="btn-secondary"
          onClick={toggleTheme}
          aria-label="Toggle black and white polarity"
        >
          {state.theme === 'light' ? 'Black' : 'White'}
        </button>
      </div>
    </header>
  );
}
