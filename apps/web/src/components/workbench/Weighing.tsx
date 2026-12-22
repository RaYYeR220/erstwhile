import type { Evaluation } from '@erstwhile/engine';

const fmt = (lr: number) => {
  const e = Math.log10(lr);
  return Math.abs(e) < 3 ? lr.toPrecision(3) : `10^${e.toFixed(1)}`;
};

/** Each group's contribution to the likelihood ratio, on a log scale centred at 1. */
export function Weighing({ evaluation }: { evaluation: Evaluation }) {
  return (
    <div className="weigh">
      {[...evaluation.groups.map((g) => ({ key: g.id, name: g.id.replace('-', ' '), lr: g.lr, note: g.pooled ? 'silent · weighed together' : `${g.fired ? 'fired' : 'silent'} · LR ${fmt(g.lr)}`, joint: false })),
        ...(evaluation.joint ? [{ key: 'joint', name: 'all structural groups silent', lr: evaluation.joint.lr, note: `measured together · LR ${fmt(evaluation.joint.lr)}`, joint: true }] : [])].map((g) => {
        const e = Math.max(-3, Math.min(3, Math.log10(g.lr)));
        return (
          <div key={g.key} className={`weigh-row${g.joint ? ' joint' : ''}`}>
            <span className="weigh-name">{g.name}</span>
            <span className="weigh-bar">
              <span className="weigh-axis" />
              <span className={`weigh-fill ${e >= 0 ? 'alt' : 'orig'}`} style={e >= 0 ? { left: '50%', width: `${(e / 3) * 50}%` } : { right: '50%', width: `${(-e / 3) * 50}%` }} />
            </span>
            <span className="weigh-lr">{g.note}</span>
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
