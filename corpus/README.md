# Erstwhile evaluation corpus

A labelled set of born-digital Indian financial and academic documents, some genuine and some
altered after they were produced. It is the ground truth Erstwhile's detection engine is
calibrated and scored on.

```bash
pip install -r corpus/requirements.txt
python -m playwright install chromium
python -m corpus.build --n 40 --seed 7        # ~600 PDFs in corpus/out, verified
python -m corpus.build --n 40 --seed 7 --sample   # also refresh the pinned corpus/sample
python -m corpus.verify corpus/out            # re-run the structural checks
python -m corpus.fixtures                     # engine fixtures in packages/engine/test/fixtures
```

The build is deterministic: the same `--n` and `--seed` give byte-identical files (dates, `/ID`s,
signing times and font subsets are all derived from the seed). `--n` is the number of base
documents per document-type x producer cell, so the default produces 5 x 3 x 40 = 600 files.
Generated output lives in `corpus/out/` and is not versioned; `corpus/sample/` holds a small
pinned subset (two files per technique and control) that is.

## Documents

Every issuer, person and number is invented. Formats follow Indian conventions: rupee amounts
with lakh grouping (`1,23,400.00`) for some issuers and international grouping (`123,400.00`)
for others, `DD-MM-YYYY` dates, IFSC/MICR/PAN/UAN/GSTIN shaped identifiers (GSTINs carry a valid
check character), amounts in words in the Indian numbering system.

| Type | What is on it | Arithmetic that must hold |
| --- | --- | --- |
| `bank-statement` | header, account block, 15-40 transactions, opening/closing balance, period | running balance after every row, totals, closing balance |
| `salary-slip` | employee block, earnings, deductions | gross, total deductions, net pay, net pay in words |
| `marksheet` | subjects with max/min/obtained marks, optional grades | total, percentage, grade per subject, result/division |
| `certificate` | degree, discipline, CGPA, class, optional percentage equivalent | class band and percentage implied by the CGPA |
| `invoice` | GST tax invoice with line items | qty x rate, taxable value, CGST+SGST or IGST, round-off, total in words |

Each document type goes through three issuer pipelines, and layouts vary per document
(font families, sizes, table styles, column sets, header arrangement, date formats):

| Producer | Pipeline it stands for |
| --- | --- |
| `reportlab` | a server-side report generator writing PDFs directly, with embedded TrueType subsets |
| `chromium` | an HTML template printed to PDF by headless Chromium (Skia/PDF) |
| `pikepdf` | the ReportLab output passed through an optimisation step (qpdf) that packs objects into object streams |

## Labels

`corpus/out/labels.jsonl`, one object per file:

```json
{"id":"bs-0007-T1","file":"bs-0007-T1.pdf","split":"calib","label":"altered","technique":"T1","control":null,"docType":"bank-statement","producer":"reportlab","changes":[{"page":1,"field":"credit:row 4","original":"32,000.00","forged":"82,000.00"}],"totalsConsistent":false}
```

* `label` is `altered` when content changed after production and `original` otherwise,
  including every benign control.
* `changes[0]` is the one figure the forger targeted. When `totalsConsistent` is `true` the
  forger also recomputed the dependent figures (running balances, totals, words); those follow
  as further entries with the exact strings before and after.
* `split` is a deterministic 50/50 `calib`/`test` split stratified by technique-or-control and
  document type.

`provenance.jsonl` records how each file was made (save mode, editor string, orphan stream,
substitute font, signing times, hashes) and `manifest.json` holds the counts plus the SHA-256 of
`labels.jsonl`.

## Altered techniques

Each changes exactly one money or marks figure. For T1-T6 half the documents keep the totals
inconsistent and half recompute them; T7 is always inconsistent.

| Code | What happened | Real-world counterpart |
| --- | --- | --- |
| T1 | The figure is rewritten inside the page's content stream using the glyphs already embedded, then saved as an incremental update with an Acrobat producer. Half the edits swap glyph codes in place, half re-set the run and keep the column alignment. | Acrobat "Edit PDF" on a downloaded statement, then Save |
| T2 | A box filled with the sampled background colour is painted over the figure and the new value is drawn on top in the same font; appended as new content streams in an incremental update. The original text is still underneath. | white-out and retype in a desktop editor |
| T3 | The same visual edit, but the whole file is rewritten with an online-editor producer. In half the files the superseded content stream survives as an unreferenced object; in the other half it is garbage-collected. | iLovePDF / Smallpdf / Sejda "edit" tools |
| T4 | A typewriter FreeText annotation (sometimes over a filled Square annotation) covers the figure and shows the new value; incremental update. | "Add text" comment tools in free readers |
| T5 | The figure is retyped in a different font from the rest of its column: non-embedded Helvetica or a different embedded family, either edited into the stream or overlaid, saved incrementally or rewritten. | an editor that lacks the subset's glyphs substitutes a system font |
| T6 | The genuine document is signed with a TEST certificate, then a T1-style edit is appended as a later incremental update. The signature still verifies for its own revision. | editing a digitally signed e-statement |
| T7 | The value is changed in the HTML source and printed again: a fresh single-revision file with no editing history. Only the arithmetic gives it away. | regenerating a document from its template |

## Benign controls

These are labelled `original` and the engine must not flag them.

| Code | What happened | Real-world counterpart |
| --- | --- | --- |
| B1 | A "Verified by" form field present in the genuine document is filled and saved incrementally. | a verifier filling a form field in a reader |
| B2 | A highlight and a sticky-note comment are added incrementally. | reviewer markup |
| B3 | An issuer signature followed by a countersignature, each its own incremental update, with no content change. | multi-party digital signing |
| B4 | The file is linearized by qpdf (two cross-reference sections, still one revision). | "fast web view" optimisation |
| B5 | Only `/Info` Title and Keywords change, incrementally. | a document-management system tagging files |
| B6 | The file is fully rewritten by an online tool (recompressed, sometimes with object streams) with an online-editor `/Producer`, but the content is untouched. | compressing or merging a genuine file online |

## Notes on fidelity

* Chromium (Skia/PDF m151) writes a classic cross-reference table and no object streams; object
  streams come from the `pikepdf` producer. Skia positions most glyphs individually, so a field is
  one text object made of several show operators.
* Incremental updates are written by pypdf, which appends a cross-reference stream even when the
  original used a table, and escapes punctuation in `/Info` strings. Benign controls B1, B2 and B5
  go through the same writer, so that writer signature does not separate altered from genuine.
  Signatures (B3, T6) are written by pyHanko, which matches the original cross-reference style.
* For B1 on Chromium documents the empty "Verified by" field is added by a qpdf rewrite of the
  printed file, standing in for an issuer's post-processing step.
* Edits are limited to glyphs present in the embedded subset, as a real editor is; forged values
  are chosen among plausible inflations that the subset can render.

Fonts are bundled under `corpus/fonts` with their licences; the signing keys under `corpus/keys`
are self-signed test material and must never be trusted for anything else.
