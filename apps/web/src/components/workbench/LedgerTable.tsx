import type { LedgerExtraction } from '@erstwhile/engine';

const fmt = (n: number | undefined) => (n === undefined ? '' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** The ledger as read, with the engine's own re-addition beside the printed balance. */
export function LedgerTable({ ledger }: { ledger: LedgerExtraction }) {
  let prev: number | undefined;
  return (
    <div className="ledger">
      <table>
        <thead>
          <tr><th>Date</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance (printed)</th><th className="num">Re-added</th></tr>
        </thead>
        <tbody>
          {ledger.rows.map((r, i) => {
            const expected = prev !== undefined && r.balance !== undefined && (r.credit !== undefined || r.debit !== undefined) ? prev + (r.credit ?? 0) - (r.debit ?? 0) : undefined;
            const breaks = expected !== undefined && Math.abs(expected - r.balance!) > 0.011;
            if (r.balance !== undefined) prev = r.balance;
            return (
              <tr key={i} className={breaks ? 'breaks' : ''}>
                <td>{r.date ?? ''}</td>
                <td>{r.description}</td>
                <td className="num">{fmt(r.debit)}</td>
                <td className="num">{fmt(r.credit)}</td>
                <td className="num">{fmt(r.balance)}</td>
                <td className="num">{expected !== undefined ? fmt(expected) : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
