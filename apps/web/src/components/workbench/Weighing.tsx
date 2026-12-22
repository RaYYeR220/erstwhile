import type { Evaluation } from '@erstwhile/engine';

const fmt = (lr: number) => {
  const e = Math.log10(lr);
  return Math.abs(e) < 3 ? lr.toPrecision(3) : `10^${e.toFixed(1)}`;
};

/** Each group's contribution to the likelihood ratio, on a log scale centred at 1. */
export function Weighing({ evaluation }: { evaluation: Evaluation }) {
  return (
    <div className="weigh">
      {evaluation.groups.map((g) => {
        const e = Math.max(-3, Math.min(3, Math.log10(g.lr)));
        return (
          <div key={g.id} className="weigh-row">
            <span className="weigh-name">{g.id.replace('-', ' ')}</span>
            <span className="weigh-bar">
              <span className="weigh-axis" />
              <span className={`weigh-fill ${e >= 0 ? 'alt' : 'orig'}`} style={e >= 0 ? { left: '50%', width: `${(e / 3) * 50}%` } : { right: '50%', width: `${(-e / 3) * 50}%` }} />
            </span>
            <span className="weigh-lr">{g.fired ? 'fired' : 'silent'} · LR {fmt(g.lr)}</span>
          </div>
        );
      })}
      <div className="weigh-total">
        <span>Combined likelihood ratio</span>
        <strong>{fmt(evaluation.lr)}</strong>
      </div>
    </div>
  );
}
