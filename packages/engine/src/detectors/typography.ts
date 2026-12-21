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

/** Shape of a number with digits normalised, so "32,000.00" and "82,000.00" compare as equals. */
function shape(s: string): string {
  return s.replace(/\d/g, 'd');
}

/** Groups numeric runs that share a left or right edge into columns. */
function columns(runs: TextRun[]): TextRun[][] {
  const numeric = runs.filter((r) => isNumericToken(r.str));
  const cluster = (key: (r: TextRun) => number) => {
    const groups: TextRun[][] = [];
    for (const r of [...numeric].sort((a, b) => key(a) - key(b))) {
      const g = groups.find((grp) => Math.abs(key(grp[0]!) - key(r)) < 2.5);
      if (g) g.push(r);
      else groups.push([r]);
    }
    return groups.filter((g) => g.length >= 4);
  };
  const right = cluster((r) => r.x + r.w);
  const left = cluster((r) => r.x);
  const covered = (gs: TextRun[][]) => gs.reduce((n, g) => n + g.length, 0);
  return covered(right) >= covered(left) ? right : left;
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
        for (const r of col) {
          const reasons: string[] = [];
          const rowMatesAll = runs.filter((o) => o !== r && Math.abs(o.baseline - r.baseline) < 0.4 * r.size);
          // A whole row set in another weight of the same family (a bold totals line) is styling.
          // A different family is still reported, even across a whole row.
          const rowStyled =
            !!font &&
            fontFamily(r.fontName) === fontFamily(font) &&
            rowMatesAll.length > 0 &&
            rowMatesAll.every((o) => o.fontName === r.fontName);
          if (font && r.fontName !== font && !rowStyled) reasons.push(`font ${r.fontName} where the column uses ${font}`);
          if (size !== undefined && Math.abs(r.size - size) > 0.3) reasons.push(`size ${r.size.toFixed(2)} vs ${size}`);
          const rowMates = runs.filter((o) => o !== r && Math.abs(o.baseline - r.baseline) < 0.4 * r.size);
          if (rowMates.length >= 2) {
            const offset = r.baseline - median(rowMates.map((o) => o.baseline));
            if (Math.abs(offset) > Math.max(0.8, 0.06 * r.size)) reasons.push(`baseline ${offset > 0 ? 'raised' : 'lowered'} ${Math.abs(offset).toFixed(2)} pt from its row`);
          }
          const peers = col.filter((o) => o !== r && shape(o.str) === shape(r.str) && o.fontName === r.fontName && Math.abs(o.size - r.size) < 0.05);
          if (peers.length >= 2) {
            const expected = median(peers.map((o) => o.w));
            const dev = Math.abs(r.w - expected) / expected;
            if (dev > 0.04) reasons.push(`width ${r.w.toFixed(2)} pt vs ${expected.toFixed(2)} pt for the same digit pattern`);
          }
          if (reasons.length === 0) continue;
          findings.push({
            title: `“${r.str}” does not match its column`,
            detail: `On page ${n}, “${r.str}” differs from the ${col.length} other figures in its column: ${reasons.join('; ')}.`,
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
