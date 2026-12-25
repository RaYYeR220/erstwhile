# Reviewing Erstwhile in five minutes

Everything below runs in a browser with no account, no key and no install. The live site is **https://erstwhile-pdf.vercel.app**; the 3:35 walkthrough video is at **https://youtu.be/3quy0ja5CP4**.

## 1. The idea, on the landing page (30 seconds)

Open the site. The hero is the workbench replaying one examination of a real sample statement: the file is cut at its `%%EOF` boundaries, the playhead slides back to revision 0 and the credit reads 32,000.00 again, the balance is re-added and no longer follows, and the findings pin to the page. Drag the revision rail on the left of the card to move between revisions yourself.

## 2. Examine a document (2 minutes)

Open **Workbench** (`/app`) and click a sample on the left:

| Sample | What to look for |
|---|---|
| Bank statement, salary credit | "Recovered from the file: 32,000.00 → 82,000.00". Switch the viewer to `rev 0` to see the page as it was produced; the changed pixels are outlined. Four findings, eight detectors silent. |
| Salary slip, one allowance | A figure covered by a white box and retyped. The covered text is still in the page and is read back. |
| Marksheet, one subject | A typewriter-style comment placed over a mark, detected by rendering the page with and without annotations. |
| Digitally signed invoice | Content changed after the signature: the signature covers revision 0 only. |
| Degree certificate, CGPA | Re-saved in full by an online editor, so there is no revision history; the original CGPA is still in the page, under the white box that hides it. |
| Re-printed bank statement | Edited at the source and printed again: there is no history at all, so every structural detector is silent. With model assistance on, the ledger check finds the running balance that no longer follows, and the conclusion moves to "the findings do not support one proposition over the other": the break is real, but a file with no history carries little else. Offline, the evaluation leans the other way. |
| Countersigned bank statement | Genuine. Two signatures and a later update, and the evaluation supports the original. |

The **Model assistance** switch controls whether the masked text layer is sent to a hosted model to read the ledger. Open the browser's network tab: the only outgoing request is `/api/v1/extract` with masked text, never the file.

## 3. The report and its seal (1.5 minutes)

On any case: **Download report** produces the examiner's report as a PDF: findings, the ENFSI conclusion, how each group of detectors weighed, the chain of custody and the Section 63 certificate annex. **Seal report** sends the file and the draft to the server, which re-examines the file with the same engine and signs only if it reproduces the findings.

Then open **Verify a report** (`/verify`), choose the sealed PDF (and optionally the examined document): every check is green. Open the report in any PDF editor, change a word, save, and verify again: it fails.

## 4. The numbers (1 minute)

**Benchmark** (`/benchmark`) and the README results table show detection, false alarms and exact recovery on the held-out half of a labelled corpus of 600 documents, against simpler alternatives. All figures are rendered from `eval/results/*.json`. To reproduce:

```bash
pnpm install
python -m corpus.build --n 40 --seed 7          # regenerates the corpus (Python 3.11, corpus/requirements.txt)
cd eval && npx tsx src/run.ts && npx tsx src/score.ts
```

## 5. For integrators

```bash
curl -F file=@statement.pdf https://erstwhile-pdf.vercel.app/api/v1/analyze
curl https://erstwhile-pdf.vercel.app/api/v1/keys          # public key that verifies seals
# MCP (Streamable HTTP): https://erstwhile-pdf.vercel.app/api/mcp  · tools: analyze_pdf, recover_revisions, verify_report
```

See `CLAIMS.md` for what each claim rests on, and `README.md` for the honest limits.
