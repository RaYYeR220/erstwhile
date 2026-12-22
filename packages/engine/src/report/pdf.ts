import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ReportDocument } from './model';

const A4: [number, number] = [595.28, 841.89];
const ATTACHMENT_FILE = 'erstwhile-report.json';
const MARGIN = 56;
const INK = rgb(0.09, 0.09, 0.1);
const MUTED = rgb(0.42, 0.42, 0.45);
const RULE = rgb(0.85, 0.85, 0.87);
const ACCENT = rgb(0.75, 0.22, 0.12);

const REPLACEMENTS: Record<string, string> = {
  '₹': 'Rs ',
  '−': '-',
  '→': '->',
  '≥': '>=',
  '≤': '<=',
  '×': 'x',
  '…': '...',
  '\u00a0': ' ',
};

class Typesetter {
  page!: PDFPage;
  y = 0;
  pageNo = 0;

  constructor(
    readonly doc: PDFDocument,
    readonly fonts: { regular: PDFFont; bold: PDFFont; mono: PDFFont },
    readonly footer: string,
  ) {
    this.newPage();
  }

  get width(): number {
    return A4[0] - 2 * MARGIN;
  }

  newPage(): void {
    this.page = this.doc.addPage(A4);
    this.pageNo++;
    this.y = A4[1] - MARGIN;
    this.page.drawText(this.clean(this.footer, this.fonts.regular), { x: MARGIN, y: 30, size: 7.5, font: this.fonts.regular, color: MUTED });
    this.page.drawText(`Page ${this.pageNo}`, { x: A4[0] - MARGIN - 30, y: 30, size: 7.5, font: this.fonts.regular, color: MUTED });
  }

  ensure(h: number): void {
    if (this.y - h < MARGIN + 10) this.newPage();
  }

  clean(text: string, font: PDFFont): string {
    const supported = new Set(font.getCharacterSet());
    let out = '';
    for (const ch of text) {
      const rep = REPLACEMENTS[ch];
      if (rep !== undefined) out += rep;
      else if (ch === '\n' || supported.has(ch.codePointAt(0)!)) out += ch;
      else out += '?';
    }
    return out;
  }

  wrap(text: string, font: PDFFont, size: number, width = this.width): string[] {
    const lines: string[] = [];
    for (const para of this.clean(text, font).split('\n')) {
      let line = '';
      const words = para.split(/\s+/).flatMap((w) => this.splitLong(w, font, size, width));
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > width && line) {
          lines.push(line);
          line = word;
        } else {
          line = next;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  /** Breaks a single unbroken token (a hash, a signature) so it fits the measure. */
  splitLong(word: string, font: PDFFont, size: number, width: number): string[] {
    if (font.widthOfTextAtSize(word, size) <= width) return [word];
    const parts: string[] = [];
    let cur = '';
    for (const ch of word) {
      if (font.widthOfTextAtSize(cur + ch, size) > width && cur) {
        parts.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) parts.push(cur);
    return parts;
  }

  text(text: string, opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; indent?: number; gap?: number } = {}): void {
    const size = opts.size ?? 9.5;
    const font = opts.font ?? this.fonts.regular;
    const indent = opts.indent ?? 0;
    const lh = size * 1.38;
    for (const line of this.wrap(text, font, size, this.width - indent)) {
      this.ensure(lh);
      this.page.drawText(line, { x: MARGIN + indent, y: this.y - size, size, font, color: opts.color ?? INK });
      this.y -= lh;
    }
    this.y -= opts.gap ?? 4;
  }

  heading(text: string): void {
    this.ensure(40);
    this.y -= 10;
    this.text(text, { size: 12.5, font: this.fonts.bold, gap: 2 });
    this.rule();
  }

  rule(): void {
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: A4[0] - MARGIN, y: this.y }, thickness: 0.5, color: RULE });
    this.y -= 8;
  }

  pair(label: string, value: string, mono = false): void {
    const size = 9;
    const labelW = 120;
    const lines = this.wrap(value, mono ? this.fonts.mono : this.fonts.regular, mono ? 8 : size, this.width - labelW);
    this.ensure(lines.length * size * 1.4);
    this.page.drawText(this.clean(label, this.fonts.regular), { x: MARGIN, y: this.y - size, size, font: this.fonts.regular, color: MUTED });
    for (const line of lines) {
      this.page.drawText(line, { x: MARGIN + labelW, y: this.y - size, size: mono ? 8 : size, font: mono ? this.fonts.mono : this.fonts.regular, color: INK });
      this.y -= size * 1.4;
    }
    this.y -= 2;
  }
}

/** The evaluation phrase as a full sentence. */
export function conclusionSentence(phrase: string, favours: 'altered' | 'original' | 'neither'): string {
  return favours === 'neither' ? `${phrase}.` : `The findings provide ${phrase}.`;
}

/** A likelihood ratio as an examiner would write it: 4,502 or 1/4,502, three figures in between. */
export function formatLr(lr: number): string {
  if (lr >= 1000) return Math.round(lr).toLocaleString('en-US');
  if (lr <= 0.001) return `1/${Math.round(1 / lr).toLocaleString('en-US')}`;
  return Number(lr.toPrecision(3)).toString();
}
const sci = formatLr;

/** Renders the examiner's report, with the Section 63 certificate annex, as a PDF. */
export async function renderReportPdf(report: ReportDocument): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Examination report ${report.reportId}`);
  doc.setProducer('Erstwhile');
  doc.setCreator(`Erstwhile engine ${report.engineVersion}`);
  doc.setCreationDate(new Date(report.issuedAt));
  doc.setModificationDate(new Date(report.issuedAt));
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.Courier),
  };
  const t = new Typesetter(doc, fonts, `Erstwhile report ${report.reportId} · evidence SHA-256 ${report.evidence.sha256.slice(0, 16)}…`);

  t.text('Examination of a questioned document', { size: 18, font: fonts.bold, gap: 2 });
  t.text(report.question, { size: 10.5, color: MUTED, gap: 12 });

  const ev = report.evaluation;
  if (ev) {
    t.ensure(70);
    t.text('Evaluation', { size: 8, font: fonts.bold, color: ACCENT, gap: 1 });
    t.text(conclusionSentence(ev.phrase, ev.favours), { size: 12, font: fonts.bold, gap: 2 });
    t.text(
      `Likelihood ratio ${sci(ev.lr)} (ENFSI verbal scale: ${ev.band.replace('-', ' ')}).${
        ev.incomplete.length ? ` Not all detectors completed (${ev.incomplete.join(', ')}); the evaluation is therefore not allowed to favour the original state.` : ''
      }`,
      { size: 9, color: MUTED, gap: 12 },
    );
  } else {
    t.text('No evaluation: the file could not be examined in full.', { size: 11, font: fonts.bold, gap: 12 });
  }

  t.heading('Evidence');
  t.pair('File', report.evidence.fileName);
  t.pair('SHA-256', report.evidence.sha256, true);
  t.pair('Size', `${report.evidence.bytes.toLocaleString('en-US')} bytes, ${report.evidence.pages} page(s)${report.evidence.truncated ? ' (first pages examined)' : ''}`);
  t.pair('Revisions', report.evidence.revisions.map((r) => `${r.index}: ${r.updateKinds.join('/')} (ends at byte ${r.byteEnd})`).join('; '));
  t.pair('Report', `${report.reportId} · issued ${report.issuedAt} · engine ${report.engineVersion}`);
  if (report.calibration) t.pair('Calibration', `${report.calibration.version} · corpus ${report.calibration.corpusSha256.slice(0, 16)}…`);
  if (report.examiner.name || report.examiner.organisation) t.pair('Examiner', [report.examiner.name, report.examiner.organisation].filter(Boolean).join(', '));

  if (report.recovered.length) {
    t.heading('Values recovered from the file');
    for (const r of report.recovered) {
      t.text(`Page ${r.page}: “${r.before}” in revision ${r.fromRevision}, “${r.after}” from revision ${r.toRevision}`, { size: 10, font: fonts.bold, gap: 3 });
    }
  }

  t.heading(`Findings (${report.findings.length})`);
  if (report.findings.length === 0) t.text('No detector recorded a finding.', { color: MUTED });
  for (const f of report.findings) {
    t.text(`${f.id}  ${f.title}`, { size: 10, font: fonts.bold, gap: 1 });
    t.text(`${f.detector}${f.page ? ` · page ${f.page}` : ''}`, { size: 7.5, color: MUTED, gap: 1, indent: 22 });
    t.text(f.detail, { size: 9, indent: 22, gap: 6 });
  }

  if (ev) {
    t.heading('How the evidence was weighed');
    t.text('Each group of related detectors contributes one likelihood ratio, measured on a labelled corpus as P(outcome | altered) / P(outcome | original). Groups are multiplied together, except that when every structural group is silent their silence is weighed once, as measured together: a document produced afresh silences them all at once.', { size: 9, color: MUTED, gap: 6 });
    for (const g of ev.groups) t.pair(g.id, g.pooled ? 'silent · weighed together' : `${g.fired ? 'fired' : 'silent'} · LR ${sci(g.lr)}`);
    if (ev.joint) t.pair('all structural groups silent', `measured together · LR ${sci(ev.joint.lr)}`);
  }

  t.heading('Narrative');
  if (report.narrative.text && report.narrative.validated) {
    t.text(report.narrative.text, { size: 9.5, gap: 4 });
    t.text(`Drafted by ${report.narrative.model ?? 'a language model'} and accepted only because every sentence cites a finding and every number appears in the findings it cites.`, { size: 7.5, color: MUTED });
  } else {
    t.text(report.narrative.note ?? 'No narrative accompanies this report.', { size: 9, color: MUTED });
  }

  t.heading('Limitations');
  for (const l of report.limitations) t.text(`• ${l}`, { size: 8.5, gap: 2 });

  t.heading('Chain of custody');
  if (report.custody.length === 0) t.text('No custody entries were recorded.', { color: MUTED });
  for (const c of report.custody) {
    t.text(`#${c.seq} ${c.at} · ${c.actor} · ${c.action}${Object.keys(c.detail).length ? ` · ${Object.entries(c.detail).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}`, { size: 8, gap: 0 });
    t.text(`hash ${c.hash}`, { size: 7, font: fonts.mono, color: MUTED, indent: 12, gap: 3 });
  }

  t.newPage();
  t.text('Annex: Certificate under section 63(4)(c), Bharatiya Sakshya Adhiniyam, 2023', { size: 12, font: fonts.bold, gap: 2 });
  t.text('THE SCHEDULE [See section 63(4)(c)] · CERTIFICATE · PART B (To be filled by the Expert)', { size: 9, font: fonts.bold, gap: 4 });
  t.text('Draft prepared from this examination. The hash value is computed from the file examined; every other field is completed, verified and signed by the examiner.', { size: 8, color: ACCENT, gap: 10 });
  const blank = '____________________';
  t.text(`I, ${blank} (Name), Son/daughter/spouse of ${blank} residing/employed at ${blank} do hereby solemnly affirm and sincerely state and submit as follows:—`, { size: 9.5, gap: 6 });
  t.text('The produced electronic record/output of the digital record are obtained from the following device/digital record source (tick mark):—', { size: 9.5, gap: 4 });
  t.text('Computer / Storage Media [ ]   DVR [ ]   Mobile [ ]   Flash Drive [ ]   CD/DVD [ ]   Server [ ]   Cloud [ ]   Other [ ]', { size: 9, gap: 4 });
  t.text(`Other: ${blank}${blank}`, { size: 9, gap: 2 });
  t.text(`Make & Model: ${blank}   Color: ${blank}`, { size: 9, gap: 2 });
  t.text(`Serial Number: ${blank}`, { size: 9, gap: 2 });
  t.text(`IMEI/UIN/UID/MAC/Cloud ID ${blank} (as applicable)`, { size: 9, gap: 2 });
  t.text(`and any other relevant information, if any, about the device/digital record: electronic document “${report.evidence.fileName}”, ${report.evidence.bytes} bytes, examined with Erstwhile report ${report.reportId} (specify).`, { size: 9, gap: 6 });
  t.text('I state that the HASH value/s of the electronic/digital record/s is', { size: 9.5, gap: 1 });
  t.text(report.evidence.sha256, { size: 9, font: fonts.mono, gap: 1 });
  t.text('obtained through the following algorithm:—', { size: 9.5, gap: 3 });
  t.text('[ ] SHA1:', { size: 9, gap: 1 });
  t.text(`[x] SHA256: ${report.evidence.sha256}`, { size: 8, font: fonts.mono, gap: 1 });
  t.text('[ ] MD5:', { size: 9, gap: 1 });
  t.text(`[ ] Other ${blank} (Legally acceptable standard)`, { size: 9, gap: 1 });
  t.text('(Hash report to be enclosed with the certificate)', { size: 9, color: MUTED, gap: 16 });
  t.text('(Name, designation and signature)', { size: 9, gap: 10 });
  t.text('Date (DD/MM/YYYY): ______________     Time (IST): ________ hours (In 24 hours format)     Place: ______________', { size: 9, gap: 16 });
  t.text('Source: The Bharatiya Sakshya Adhiniyam, 2023 (No. 47 of 2023), The Schedule, Gazette of India Extraordinary, Part II, Section 1, 25 December 2023.', { size: 7.5, color: MUTED, gap: 20 });

  t.heading('Report seal');
  if (report.seal) {
    t.pair('Algorithm', report.seal.algorithm);
    t.pair('Key ID', report.seal.keyId, true);
    t.pair('Digest', report.seal.digest, true);
    t.pair('Signature', report.seal.signature, true);
    if (report.verifyUrl) t.pair('Verify at', report.verifyUrl);
  } else {
    t.text('This report is not sealed.', { color: MUTED });
  }

  doc.setSubject(JSON.stringify({ reportId: report.reportId, digest: report.seal?.digest ?? null }));
  doc.attach(new TextEncoder().encode(JSON.stringify(report)), ATTACHMENT_FILE, {
    mimeType: 'application/json',
    description: 'Machine-readable report (sealed JSON)',
    creationDate: new Date(report.issuedAt),
    modificationDate: new Date(report.issuedAt),
  });
  return doc.save({ useObjectStreams: false });
}
