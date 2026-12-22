import type { CustodyEntry } from '@erstwhile/engine';

export function Custody({ entries }: { entries: CustodyEntry[] }) {
  return (
    <ol className="custody">
      {entries.map((c) => (
        <li key={c.hash}>
          <span className="c-seq">#{c.seq}</span>
          <span className="c-action">{c.action}</span>
          <span className="c-actor">{c.actor}</span>
          <time className="c-at">{c.at.replace('T', ' ').slice(0, 19)} UTC</time>
          <code className="c-hash" title={c.hash}>{c.hash.slice(0, 16)}…</code>
          {Object.keys(c.detail).length > 0 && <span className="c-detail">{Object.entries(c.detail).map(([k, v]) => `${k}: ${v}`).join(' · ')}</span>}
        </li>
      ))}
    </ol>
  );
}
