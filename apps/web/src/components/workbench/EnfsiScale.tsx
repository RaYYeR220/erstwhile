import type { Evaluation } from '@erstwhile/engine';

const STEPS = ['extremely-strong', 'very-strong', 'strong', 'moderately-strong', 'moderate', 'weak', 'none', 'weak', 'moderate', 'moderately-strong', 'strong', 'very-strong', 'extremely-strong'] as const;
const LABEL: Record<string, string> = { none: 'no support', weak: 'weak', moderate: 'moderate', 'moderately-strong': 'mod. strong', strong: 'strong', 'very-strong': 'very strong', 'extremely-strong': 'extremely strong' };

/** The ENFSI verbal scale, from support for the original (left) to support for alteration (right). */
export function EnfsiScale({ evaluation }: { evaluation: Evaluation }) {
  const centre = 6;
  const pos = evaluation.favours === 'neither' ? centre : evaluation.favours === 'altered' ? centre + STEPS.slice(centre).indexOf(evaluation.band) : centre - STEPS.slice(0, centre + 1).reverse().indexOf(evaluation.band);
  return (
    <div className="enfsi" aria-label={`ENFSI scale: ${evaluation.band}`}>
      <div className="enfsi-track">
        {STEPS.map((s, i) => (
          <span key={i} className={`enfsi-step ${i === pos ? 'on' : ''} ${i < centre ? 'orig' : i > centre ? 'alt' : 'mid'}`} title={LABEL[s]} />
        ))}
      </div>
      <div className="enfsi-ends">
        <span>supports the original</span>
        <span>no support</span>
        <span>supports alteration</span>
      </div>
    </div>
  );
}
