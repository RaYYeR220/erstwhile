import { describe, expect, it } from 'vitest';
import { checkArithmetic, groundLedger } from '../src/detectors/semantic';
import type { Layout } from '../src/detectors/layout';
import type { LedgerExtraction, TextRun } from '../src/types';

const run = (str: string): TextRun => ({ page: 1, str, x: 0, y: 0, w: 10, h: 10, baseline: 0, size: 10, fontKey: 'f', fontName: 'F', subsetTag: null, embedded: true, renderMode: 0, fill: [0, 0, 0], paintIndex: 0, spacing: 1 });
const layout: Layout = { runs: ['12,400.00', '82,000.00', '44,400.00'].map(run), lines: [] };

describe('ledger arithmetic', () => {
  it('flags a running balance that does not follow', () => {
    const ledger: LedgerExtraction = { docType: 'bank-statement', totals: [], rows: [
      { page: 1, description: 'Opening balance', balance: 12400, sourceRunIdx: [0] },
      { page: 1, description: 'Salary credit ACME', credit: 82000, balance: 44400, sourceRunIdx: [1, 2] },
    ] };
    const [m] = checkArithmetic(ledger);
    expect(m).toMatchObject({ expected: 94400, stated: 44400 });
  });

  it('accepts a consistent salary slip', () => {
    const slip: LedgerExtraction = { docType: 'salary-slip', rows: [{ page: 1, description: 'Basic', credit: 30000, sourceRunIdx: [] }, { page: 1, description: 'PF', debit: 1800, sourceRunIdx: [] }],
      totals: [{ label: 'Gross earnings', value: 30000, sourceRunIdx: [] }, { label: 'Total deductions', value: 1800, sourceRunIdx: [] }, { label: 'Net pay', value: 28200, sourceRunIdx: [] }] };
    expect(checkArithmetic(slip)).toEqual([]);
  });

  it('drops model numbers that are not printed where the model says', () => {
    // A document can carry text aimed at the model; a value it invents must not survive grounding.
    const injected: LedgerExtraction = { docType: 'bank-statement', totals: [{ label: 'Closing balance', value: 94400, sourceRunIdx: [2] }], rows: [
      { page: 1, description: 'Opening balance', balance: 12400, sourceRunIdx: [0] },
      { page: 1, description: 'Salary credit ACME', credit: 82000, balance: 94400, sourceRunIdx: [1, 2] },
    ] };
    const g = groundLedger(injected, layout);
    expect(g.ungrounded).toBe(2);
    expect(g.ledger.rows[1]!.balance).toBeUndefined();
    expect(g.ledger.totals).toHaveLength(0);
  });
});
