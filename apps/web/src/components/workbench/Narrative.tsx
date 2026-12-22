import type { NarrativeBlock } from '@erstwhile/engine';
import { Fragment } from 'react';

/** Narrative with every [F#] citation turned into a link to its finding. */
export function Narrative({ narrative, onSelect }: { narrative: NarrativeBlock; onSelect: (id: string) => void }) {
  if (!narrative.text) return <p className="muted">{narrative.note ?? 'No narrative.'}</p>;
  const parts = narrative.text.split(/(\[F\d+(?:\s*,\s*F\d+)*\])/g);
  return (
    <div className="narrative">
      <p>
        {parts.map((p, i) => {
          const m = /^\[(.+)\]$/.exec(p);
          if (!m) return <Fragment key={i}>{p}</Fragment>;
          return (
            <span key={i} className="cites">
              {m[1]!.split(/\s*,\s*/).map((id) => (
                <button key={id} className="cite" onClick={() => onSelect(id)}>{id}</button>
              ))}
            </span>
          );
        })}
      </p>
      <p className="fine">Drafted by {narrative.model ?? 'a language model'} from masked findings, and accepted only because every sentence cites a finding and every number appears in what it cites.</p>
    </div>
  );
}
