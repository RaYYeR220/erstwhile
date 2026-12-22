import { describe, expect, it } from 'vitest';
import { arithmetic, checkArithmetic, coverageOf, groundLedger } from '../src/detectors/semantic';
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

  it('does not treat a totals row as a transaction', () => {
    const ledger: LedgerExtraction = { docType: 'salary-slip', totals: [{ label: 'Gross Earnings', value: 31600, sourceRunIdx: [] }], rows: [
      { page: 1, description: 'Basic Salary', credit: 30000, sourceRunIdx: [] },
      { page: 1, description: 'Conveyance', credit: 1600, sourceRunIdx: [] },
      { page: 1, description: 'Totals', credit: 31600, sourceRunIdx: [] },
    ] };
    expect(checkArithmetic(ledger)).toEqual([]);
  });

  it('still checks a dated transaction that is given a summary-sounding name', () => {
    const ledger: LedgerExtraction = { docType: 'bank-statement', totals: [], rows: [
      { page: 1, description: 'Opening balance', balance: 12400, sourceRunIdx: [0] },
      { page: 1, description: 'Total refund ACME', date: '01-11-2026', credit: 82000, balance: 44400, sourceRunIdx: [1, 2] },
    ] };
    expect(checkArithmetic(ledger).map((m) => m.kind)).toEqual(['running-balance']);
  });

  it('reads the marks obtained, not the maximum marks or a CGPA, as the marksheet total', () => {
    const rows = [45, 57, 67].map((m, i) => ({ page: 1, description: `Subject ${i + 1}`, credit: m, sourceRunIdx: [] }));
    const sheet: LedgerExtraction = { docType: 'marksheet', rows: [...rows, { page: 1, description: 'GRAND TOTAL', credit: 169, sourceRunIdx: [] }],
      totals: [{ label: 'Total Marks', value: 300, sourceRunIdx: [] }, { label: 'Total CGPA', value: 5.63, sourceRunIdx: [] }] };
    expect(checkArithmetic(sheet)).toEqual([]);
    const altered: LedgerExtraction = { ...sheet, rows: [...rows, { page: 1, description: 'GRAND TOTAL', credit: 199, sourceRunIdx: [] }] };
    expect(checkArithmetic(altered).map((m) => m.kind)).toEqual(['marks-total']);
  });

  it('does not run sums over a transcription that skipped a line of figures', () => {
    // three item lines on the page; the reading cites the first and last and misses the middle one
    const runs = ['Item A', '1,000.00', 'Item B', '2,000.00', 'Item C', '3,000.00', 'Subtotal', '6,000.00'].map(run);
    const lines = [0, 2, 4, 6].map((i, li) => ({ page: 1, baseline: 700 - li * 20, tokens: [{ i, str: runs[i]!.str, x: 50 }, { i: i + 1, str: runs[i + 1]!.str, x: 400 }] }));
    const page: Layout = { runs, lines };
    const partial: LedgerExtraction = { docType: 'invoice', rows: [
      { page: 1, description: 'Item A', credit: 1000, sourceRunIdx: [1] },
      { page: 1, description: 'Item C', credit: 3000, sourceRunIdx: [5] },
    ], totals: [{ label: 'Subtotal', value: 6000, sourceRunIdx: [7] }] };
    const cov = coverageOf(partial, page);
    expect(cov.incomplete).toBe(true);
    expect(arithmetic(partial, cov).mismatches).toEqual([]);
    // without the coverage check the same reading reports a false break
    expect(arithmetic(partial).mismatches.map((m) => m.kind)).toEqual(['subtotal']);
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
