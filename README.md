# Erstwhile

**It said 32,000.00 before.** Erstwhile is a forensic workbench for questioned PDFs: bank statements, salary slips, marksheets, certificates and invoices. It recovers the earlier revisions hidden inside an edited file, runs twelve independent detectors, weighs what they find as a likelihood ratio on the ENFSI verbal scale, and exports a sealed report a court can use.

A loan desk in Jaipur receives a salary slip as a PDF. Somebody opened it in an editor, changed one figure and saved it. Most editors append their changes and leave the original bytes underneath, and the arithmetic of the page rarely survives an edit. The original is usually still in the file. Erstwhile shows it.

- **Workbench** (browser): drop a PDF and the analysis runs locally; the file never leaves the machine unless you ask for a sealed report.
- **Report**: every sentence cites a finding, the conclusion is computed (never generated), and the PDF carries a SHA-256 chain of custody and a draft certificate under section 63(4)(c) of the Bharatiya Sakshya Adhiniyam, 2023.
- **Verify**: anyone can check a report's seal, that it was not edited after issue, and that it describes a given file.
- **CLI, HTTP API and MCP server**: the same engine for case files, intake pipelines and agents.

## Results

<!-- results:start -->
Held-out half of a labelled corpus: 120 altered and 179 genuine documents (calibration on the other half). A document is flagged when the likelihood ratio favours alteration and exceeds 10.

| | Altered documents flagged | Genuine documents flagged | Original value recovered exactly |
|---|---|---|---|
| Erstwhile, fully offline | 105 / 120 (87.5%) | 0 / 179 (0.0%) | 103 / 120 (85.8%) |
| Erstwhile, model transcribes the ledger | 105 / 120 (87.5%) | 0 / 179 (0.0%) | 103 / 120 (85.8%) |
| "Modified date or producer differs" | 120 / 120 (100.0%) | 179 / 179 (100.0%) | – |

By technique (Erstwhile, offline / with model ledger):

| Technique | Flagged |
|---|---|
| Content edited and saved over the original | 19 / 19 (100.0%) / 19 / 19 (100.0%) |
| White box and retyped figure, saved over | 19 / 19 (100.0%) / 19 / 19 (100.0%) |
| White box and retype, re-saved by an online editor | 19 / 19 (100.0%) / 19 / 19 (100.0%) |
| Typewriter comment placed over a figure | 14 / 15 (93.3%) / 14 / 15 (93.3%) |
| Figure retyped in another font | 17 / 18 (94.4%) / 17 / 18 (94.4%) |
| Edited after a digital signature | 17 / 17 (100.0%) / 17 / 17 (100.0%) |
| Edited at the source and re-printed to a new PDF | 0 / 13 (0.0%) / 0 / 13 (0.0%) |

Benign updates that must not be called alterations (form fill, reviewer markup, countersignature, optimiser re-save, metadata edit, online re-save): 0 / 18, 0 / 18, 0 / 16, 0 / 19, 0 / 18, 0 / 15 flagged.
<!-- results:end -->

## How it works

| Stage | What happens |
|---|---|
| Recover | The file is cut at every `%%EOF`. Each revision is parsed (classic and stream cross-references, object streams, linearisation), rendered, and compared with the one before it. Superseded content left in the file is re-attached to a scratch page and read. |
| Examine | Twelve detectors in five groups: revision history (incremental updates, revision text diff, signature coverage), typography (font subsets, column outliers), concealment (text under boxes, overlay annotations measured at pixel level, orphaned content), provenance (metadata consistency, editor fingerprint) and semantics (ledger arithmetic, date sanity). |
| Weigh | Each group contributes one likelihood ratio, P(outcome \| altered) / P(outcome \| original), measured on the calibration half of a labelled corpus. Groups multiply; the result is capped at 10⁶ either way and stated on the ENFSI scale. If any detector fails on a file, the evaluation may still point to alteration but never to the original. |
| Report | A language model may transcribe the ledger and draft the narrative. Only masked text leaves the browser, every number it returns must be printed where it says, and a draft is kept only if every sentence cites a finding and every number appears in what it cites. |
| Seal | The server re-examines the file with the same engine and signs (Ed25519) only if it reproduces the findings. The signed report records which ledger transcription the arithmetic relied on and where the examiner's own custody log ends. |

## Run it

```bash
pnpm install
pnpm --filter @erstwhile/web dev            # workbench at http://localhost:3000/app
pnpm -r test                                # engine, AI, MCP test suites

# command line
pnpm --filter @erstwhile/cli exec erstwhile analyze statement.pdf --report report.pdf
pnpm --filter @erstwhile/cli exec erstwhile revisions statement.pdf --out revisions/
pnpm --filter @erstwhile/cli exec erstwhile verify report.pdf --evidence statement.pdf --key <public key>
```

| Variable | Used by | Purpose |
|---|---|---|
| `ADAPTION_API_KEY` | web, CLI, eval | Ledger transcription and narrative drafting on Adaption-hosted models (optional; without it everything runs offline) |
| `ERSTWHILE_SIGNING_KEY` | web, CLI | Ed25519 private key (hex) that seals reports |
| `ERSTWHILE_PUBLIC_ORIGIN` | web | Canonical URL printed into sealed reports |
| `ERSTWHILE_LAB_URL` | CLI | OpenAI-compatible endpoint of a locally served model (`--ai lab`) |

## Repository

| Path | Contents |
|---|---|
| `packages/engine` | Revision parser, pdf.js layer, detectors, scoring, custody chain, report model and PDF, verification |
| `packages/ai` | PII masking, ledger transcription, cited narrative, model providers |
| `packages/cli` | `erstwhile analyze · revisions · verify` |
| `packages/mcp` | MCP server: `analyze_pdf`, `recover_revisions`, `verify_report` |
| `apps/web` | Landing page, workbench, verification page, HTTP API, MCP over HTTP |
| `corpus` | Generator of the labelled corpus (genuine documents, seven alteration techniques, six benign controls) |
| `eval` | Engine runs over the corpus, calibration, baselines and the figures quoted here |
| `docs` | Notes on the Section 63 annex |

## Honest limits

- Born-digital PDFs only. A scan has no text layer to examine.
- An edit made in the source application before the PDF was produced leaves no trace in the file. A document edited at its source and printed again to a fresh PDF has no edit history; only arithmetic and date checks can still catch it.
- Signature checks establish which bytes a signature covers; they do not validate the certificate chain.
- Likelihood ratios come from a generated corpus. Real-world base rates of each trace will differ, and detector groups are treated as independent.
- The Section 63 annex is a draft for the examiner to complete and sign, not legal advice.

## Licence

MIT
