import type { TextRun } from '../types';
import { isNumericToken, result, type Detector, type DraftFinding } from './context';
import { runBox, visibleRuns } from './visibility';

/** The 14 standard fonts every viewer has; documents legitimately use them unembedded. */
const STANDARD_14 = /^(Helvetica|Times|Courier|Symbol|ZapfDingbats)/i;

export const fontSubsets: Detector = {
  id: 'D03_font_subsets',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    for (const n of ctx.pages) {
      const runs = visibleRuns(await ctx.page(n));
      if (runs.length === 0) continue;
      const tagsByFont = new Map<string, Set<string>>();
      for (const r of runs) {
        if (!r.subsetTag) continue;
        const set = tagsByFont.get(r.fontName) ?? new Set<string>();
        set.add(r.subsetTag);
        tagsByFont.set(r.fontName, set);
      }
      for (const [font, tags] of tagsByFont) {
        if (tags.size < 2) continue;
        const sample = runs.filter((r) => r.fontName === font);
        const minority = minorityTag(sample);
        findings.push({
          title: `Two separate embeddings of ${font} on page ${n}`,
          detail: `${font} is embedded as ${tags.size} independent subsets (${[...tags].join(', ')}). A producer writes one subset per font; a second subset usually means text was added by another program.`,
          page: n,
          ...(minority ? { bbox: runBox(minority) } : {}),
          evidence: { font, subsets: [...tags].join(','), minorityText: minority?.str ?? null },
        });
      }
      const embeddedShare = runs.filter((r) => r.embedded).length / runs.length;
      if (embeddedShare >= 0.8) {
        const outliers = runs.filter((r) => !r.embedded && isNumericToken(r.str));
        for (const o of outliers) {
          findings.push({
            title: `“${o.str}” uses a font the rest of the page does not embed`,
            detail: `On page ${n}, ${Math.round(embeddedShare * 100)}% of the text uses embedded fonts, but “${o.str}” is drawn with ${o.fontName}, which is not embedded.`,
            page: n,
            bbox: runBox(o),
            evidence: { text: o.str, font: o.fontName, embeddedShare: Number(embeddedShare.toFixed(3)) },
          });
        }
      }
    }
    return result('D03_font_subsets', findings);
  },
};

function minorityTag(runs: TextRun[]): TextRun | undefined {
  const counts = new Map<string, number>();
  for (const r of runs) if (r.subsetTag) counts.set(r.subsetTag, (counts.get(r.subsetTag) ?? 0) + 1);
  const [rare] = [...counts.entries()].sort((a, b) => a[1] - b[1])[0] ?? [];
  return rare ? runs.find((r) => r.subsetTag === rare) : undefined;
}

const WEIGHT_STYLE = new Set([
  'bold', 'semibold', 'demibold', 'extrabold', 'ultrabold', 'medium', 'black', 'heavy', 'light', 'thin', 'book',
  'italic', 'oblique', 'regular', 'roman', 'mt', 'ps', 'boldmt', 'boldit', 'bolditalic', 'italicmt', 'bolditalicmt',
]);

/** Font family without subset tag, weight or style suffix: "NotoSans-Bold" → "notosans". */
export function fontFamily(name: string): string {
  const base = name.slice(0, 128).replace(/^[A-Z]{6}\+/, '');
  const parts = base.split(/[-_,\s]+/).filter(Boolean);
  while (parts.length > 1 && WEIGHT_STYLE.has(parts[parts.length - 1]!.toLowerCase())) parts.pop();
  // Suffixes glued without a separator ("ArialMT", "Arial-BoldMT") are trimmed once, from a fixed list.
  let last = parts.pop() ?? '';
  for (const suffix of ['BoldItalicMT', 'BoldMT', 'ItalicMT', 'MT', 'PS']) {
    if (last.length > suffix.length && last.endsWith(suffix)) {
      last = last.slice(0, -suffix.length);
      break;
    }
  }
  parts.push(last);
  return parts.join('').toLowerCase();
}

function mode<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Long digit strings without separators are references and account numbers, not amounts. */
function isIdentifier(s: string): boolean {
  return /\d{6,}/.test(s.replace(/[,.]/g, '')) && !/[,.]/.test(s);
}

const TOTAL_ROW = /total|net|grand|closing|opening|balance|payable|due|subtotal|percent|result|cgpa|sgpa|aggregate/i;

/** "Page 1 of 2": a page number is not a figure, whichever column it happens to sit under. */
function isPageNumber(r: TextRun, runs: TextRun[]): boolean {
  const line = runs.filter((o) => o !== r && Math.abs(o.baseline - r.baseline) < 0.4 * r.size);
  const before = line.filter((o) => o.x < r.x).sort((a, b) => b.x - a.x)[0];
  const after = line.filter((o) => o.x > r.x).sort((a, b) => a.x - b.x)[0];
  return (!!before && /^(page|pg\.?|p\.)$/i.test(before.str.trim())) || (!!after && /^of$/i.test(after.str.trim()));
}

/** Groups numeric runs that share a left or right edge and sit in one vertical block of a table. */
function columns(runs: TextRun[]): TextRun[][] {
  const numeric = runs.filter((r) => isNumericToken(r.str) && !isIdentifier(r.str) && !isPageNumber(r, runs));
  const cluster = (key: (r: TextRun) => number) => {
    const groups: TextRun[][] = [];
    for (const r of [...numeric].sort((a, b) => key(a) - key(b))) {
      const g = groups.find((grp) => Math.abs(key(grp[0]!) - key(r)) < 2.5);
      if (g) g.push(r);
      else groups.push([r]);
    }
    return groups.flatMap(splitVertically).filter((g) => g.length >= 4);
  };
  const right = cluster((r) => r.x + r.w);
  const left = cluster((r) => r.x);
  const covered = (gs: TextRun[][]) => gs.reduce((n, g) => n + g.length, 0);
  return covered(right) >= covered(left) ? right : left;
}

/** Splits an x-aligned group where the vertical gap jumps, so a footer never joins a table column. */
function splitVertically(group: TextRun[]): TextRun[][] {
  const sorted = [...group].sort((a, b) => b.baseline - a.baseline);
  if (sorted.length < 3) return [sorted];
  const gaps = sorted.slice(1).map((r, i) => sorted[i]!.baseline - r.baseline);
  const typical = median(gaps);
  const out: TextRun[][] = [[sorted[0]!]];
  sorted.slice(1).forEach((r, i) => {
    if (gaps[i]! > Math.max(2.5 * typical, 3 * r.size)) out.push([r]);
    else out[out.length - 1]!.push(r);
  });
  return out;
}

/** Baseline shared by most of a run's row-mates, when they agree closely. */
function rowBaseline(mates: TextRun[]): number | null {
  const counts = new Map<number, number>();
  for (const m of mates) {
    const k = Math.round(m.baseline * 10) / 10;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!best) return null;
  const agreeing = mates.filter((m) => Math.abs(m.baseline - best[0]) <= 0.15).length;
  return agreeing >= 2 ? best[0] : null;
}

export const runOutliers: Detector = {
  id: 'D04_run_outliers',
  async run(ctx) {
    const findings: DraftFinding[] = [];
    for (const n of ctx.pages) {
      const runs = visibleRuns(await ctx.page(n));
      for (const col of columns(runs)) {
        const font = mode(col.map((r) => r.fontName));
        const size = mode(col.map((r) => Math.round(r.size * 10) / 10));
        const spacingMedian = median(col.map((r) => r.spacing));
        for (const r of col) {
          const reasons: string[] = [];
          const mates = runs.filter((o) => o !== r && Math.abs(o.baseline - r.baseline) < 0.4 * r.size);
          // Only a recognised totals row, labelled in its leading cell and with every figure in the
          // same style, may differ from the column's style.
          const rowLabel = [...mates].filter((o) => !isNumericToken(o.str)).sort((x, y) => x.x - y.x).slice(0, 2).map((o) => o.str).join(' ');
          const rowFigures = mates.filter((o) => isNumericToken(o.str));
          const styledRow =
            TOTAL_ROW.test(rowLabel) && rowFigures.every((o) => o.fontName === r.fontName && Math.abs(o.size - r.size) < 0.05);
          // A whole row set in another weight of the same family (a bold totals line) is styling.
          const sameFamilyRow = !!font && fontFamily(r.fontName) === fontFamily(font) && mates.length > 0 && mates.every((o) => o.fontName === r.fontName);
          if (font && r.fontName !== font && !(styledRow && fontFamily(r.fontName) === fontFamily(font)) && !sameFamilyRow) {
            reasons.push(`font ${r.fontName} where the column uses ${font}`);
          }
          if (size !== undefined && Math.abs(r.size - size) > 0.3 && !styledRow) reasons.push(`size ${r.size.toFixed(2)} vs ${size}`);
          const base = rowBaseline(mates);
          if (base !== null) {
            const offset = r.baseline - base;
            if (Math.abs(offset) > Math.max(0.5, 0.06 * r.size) && Math.abs(offset) < 0.35 * r.size) {
              reasons.push(`baseline ${offset > 0 ? 'raised' : 'lowered'} ${Math.abs(offset).toFixed(2)} pt from its row`);
            }
          }
          const peers = col.filter((o) => o !== r && o.fontName === r.fontName);
          if (peers.length >= 3 && Math.abs(r.spacing - spacingMedian) > 0.04 * spacingMedian) {
            reasons.push(`glyph spacing ${(r.spacing * 100).toFixed(1)}% of the font's metrics vs ${(spacingMedian * 100).toFixed(1)}% in the column`);
          }
          if (reasons.length === 0) continue;
          findings.push({
            title: `“${r.str}” does not match its column`,
            detail: `On page ${n}, “${r.str}” differs from the ${col.length - 1} other figures in its column: ${reasons.join('; ')}.`,
            page: n,
            bbox: runBox(r),
            evidence: {
              text: r.str,
              reasons: reasons.join('; '),
              font: r.fontName,
              columnFont: font ?? null,
              columnSize: col.length,
            },
          });
        }
      }
    }
    return result('D04_run_outliers', findings);
  },
};
