import { useFactoring } from '../state/useFactoring';

export function TransactionAuditLog() {
  const { state } = useFactoring();

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Transaction Logger Stream</h2>
          <p className="panel-note">
            Per-transaction structured audit events with request IDs, MSP identity, and latency.
          </p>
        </div>
        <span className="badge">{state.txLogs.length} EVENTS</span>
      </div>

      {state.txLogs.length === 0 ? (
        <div className="empty-state">No transaction logs recorded yet.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Org</th>
                <th>Action / Event</th>
                <th>Fabric Tx ID</th>
                <th>HTTP</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              {state.txLogs.map((log, idx) => (
                <tr key={`${log.requestId}-${idx}`}>
                  <td className="mono tabular">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </td>
                  <td className="mono">{log.orgMSP ?? '—'}</td>
                  <td>
                    <span className="log-level">[{log.level.toUpperCase()}]</span>{' '}
                    {log.action ? <strong>{log.action}: </strong> : null}
                    {log.message}
                  </td>
                  <td className="mono">{log.fabricTxId ?? '—'}</td>
                  <td className="mono tabular">{log.statusCode ?? '—'}</td>
                  <td className="mono tabular">
                    {log.durationMs !== undefined ? `${log.durationMs}ms` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
