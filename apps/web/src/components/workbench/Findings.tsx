import { DETECTOR_GROUPS, type DetectorResult, type Finding } from '@erstwhile/engine';

const DETECTOR_NAMES: Record<string, string> = {
  D01_incremental_updates: 'Incremental updates',
  D02_revision_text_diff: 'Revision text diff',
  D03_font_subsets: 'Font subsets',
  D04_run_outliers: 'Column outliers',
  D05_concealed_text: 'Concealed text',
  D06_overlay_annotations: 'Overlay annotations',
  D07_metadata_consistency: 'Metadata consistency',
  D08_signature_coverage: 'Signature coverage',
  D09_orphan_content: 'Orphaned content',
  D10_ledger_arithmetic: 'Ledger arithmetic',
  D11_date_sanity: 'Date sanity',
  D12_editor_fingerprint: 'Editor fingerprint',
};

export const detectorName = (id: string) => DETECTOR_NAMES[id] ?? id;

export function Findings({ findings, detectors, active, onSelect }: { findings: Finding[]; detectors: DetectorResult[]; active: string | null; onSelect: (id: string) => void }) {
  return (
    <div className="findings">
      {DETECTOR_GROUPS.map((g) => {
        const rows = detectors.filter((d) => g.detectors.includes(d.detector));
        return (
          <section key={g.id} className="fgroup">
            <h4>{g.id.replace('-', ' ')}</h4>
            {rows.map((d) => {
              const fs = findings.filter((f) => f.detector === d.detector);
              return (
                <div key={d.detector} className={`det ${d.fired ? 'fired' : d.skipped ? 'skipped' : 'silent'}`}>
                  <div className="det-head">
                    <span className="det-dot" />
                    <span className="det-name">{detectorName(d.detector)}</span>
                    <span className="det-state">{d.fired ? `${fs.length} finding${fs.length === 1 ? '' : 's'}` : d.skipped ? (d.skipped.startsWith('error') ? 'could not run' : 'not applicable') : 'no finding'}</span>
                  </div>
                  {fs.map((f) => (
                    <button key={f.id} className={`finding ${active === f.id ? 'on' : ''}`} onClick={() => onSelect(f.id)}>
                      <span className="fid">{f.id}</span>
                      <span className="ftitle">{f.title}</span>
                      <span className="fdetail">{f.detail}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
