# Erstwhile

**[Open the workbench](https://erstwhile-pdf.vercel.app/app)** · [Demo video (3:35)](https://youtu.be/3quy0ja5CP4) · [Verify a report](https://erstwhile-pdf.vercel.app/verify) · [Benchmark](https://erstwhile-pdf.vercel.app/benchmark) · [Review in five minutes](JUDGES.md) · [What each claim rests on](CLAIMS.md)

<!-- headline:start -->
> **105 of 120 edited documents caught, 0 false alarms on 179 genuine ones, and the original figure read back out of the file in 103 cases**, offline, on the held-out half of a labelled corpus. The usual shortcut, "the modified date or producer changed", flags 179 of the same 179 genuine documents, and a frontier vision model shown the page catches 11 of 120 edits while accusing 36 genuine ones.
<!-- headline:end -->

**It said 32,000.00 before.** Erstwhile is a forensic workbench for questioned PDFs: bank statements, salary slips, marksheets, certificates and invoices. It recovers the earlier revisions hidden inside an edited file, runs twelve independent detectors, weighs what they find as a likelihood ratio on the ENFSI verbal scale, and exports a sealed report a court can use.

On 16 December 2026, Bhopal's Economic Offences Wing [booked 41 people](https://www.freepressjournal.in/bhopal/450-crore-bank-loan-fraud-unearthed-in-bhopal-eow-books-41-for-allegedly-using-fake-payslips) over ₹4.5 crore in personal loans obtained with payslips that inflated their salaries; the bank found out at its annual audit. A loan desk in Jaipur receives a salary slip as a PDF. Somebody opened it in an editor, changed one figure and saved it. Most editors append their changes and leave the original bytes underneath, and the arithmetic of the page rarely survives an edit. The original is usually still in the file. Erstwhile shows it.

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
| Erstwhile, model transcribes the ledger | 97 / 120 (80.8%) | 0 / 179 (0.0%) | 103 / 120 (85.8%) |
| Frontier vision model shown the page (gemma-4-31b-it) | 11 / 120 (9.2%) | 36 / 177 (20.3%) | – |
| "Modified date or producer differs" | 120 / 120 (100.0%) | 179 / 179 (100.0%) | – |

What model assistance adds, and what it costs:

| | Offline | Model reads the ledger |
|---|---|---|
| Arithmetic break found in a re-printed document (no edit history) | 2 / 13 | 7 / 13 |
| Arithmetic finding raised on a genuine document | 0 / 179 | 0 / 179 |
| Comment laid over a figure, flagged | 14 / 15 | 6 / 15 |

The model finds the broken sum in more re-printed documents without a single false one, and each break is shown to the examiner as a finding. Weighed with everything else it is not enough to flag a re-print, because every structural group is silent on such a file; and the text under a comment overlay still adds up, which counts as evidence for the original. Both effects are reported rather than tuned away.

By technique:

| Technique | n | Flagged, offline | Flagged, with model ledger | Original recovered |
|---|---|---|---|---|
| Content edited and saved over the original | 19 | 19 / 19 | 19 / 19 | 19 / 19 |
| White box and retyped figure, saved over | 19 | 19 / 19 | 19 / 19 | 19 / 19 |
| White box and retype, re-saved by an online editor | 19 | 19 / 19 | 19 / 19 | 19 / 19 |
| Typewriter comment placed over a figure | 15 | 14 / 15 | 6 / 15 | 14 / 15 |
| Figure retyped in another font | 18 | 17 / 18 | 17 / 18 | 15 / 18 |
| Edited after a digital signature | 17 | 17 / 17 | 17 / 17 | 17 / 17 |
| Edited at the source and re-printed to a new PDF | 13 | 0 / 13 | 0 / 13 | 0 / 13 |

Benign updates that must not be called alterations (form fill, reviewer markup, countersignature, optimiser re-save, metadata edit, online re-save): 0 / 18, 0 / 18, 0 / 16, 0 / 19, 0 / 18, 0 / 15 flagged.

Lab mode: ledger transcription on the examiner's own machine, held-out 214 documents generated separately from the benchmark corpus (`eval/results/lab-model.json`, `model/`).

| Model | Documents | Valid JSON | Exact row count | Field F1 | F1 after grounding | Arithmetic verdict as gold | Mean time |
|---|---|---|---|---|---|---|---|
| Qwen3.5-2B, base | 44 | 65.9% | 2.3% | 0.497 | 0.451 | 38.6% | 45.6 s |
| [erstwhile-ledger-2b](https://huggingface.co/Rayyer220/erstwhile-ledger-2b): Qwen3.5-2B fine-tuned with Adaption AutoScientist, 1.3 GB, local | 214 | 100.0% | 98.6% | 0.990 | 0.998 | 97.7% | 3.9 s |
| gemma-4-26b-a4b-it, hosted (Adaption API) | 214 | 100.0% | 72.9% | 0.975 | 0.978 | 98.1% | 4.7 s |

The base model was run on 44 of the held-out documents only: untuned, it often writes until the token limit.
<!-- results:end -->

## How it works

```mermaid
flowchart LR
  F[Questioned PDF] --> R[Recover<br/>cut at every %%EOF,<br/>render each revision]
  R --> D[Examine<br/>12 detectors, 5 groups]
  T[Masked text layer] -. optional .-> M[Hosted model<br/>transcribes the ledger]
  M -. grounded figures .-> D
  D --> W[Weigh<br/>likelihood ratio per group,<br/>ENFSI verbal scale]
  W --> P[Report<br/>cited narrative, custody chain,<br/>Section 63 annex]
  P --> S[Seal<br/>server re-examines,<br/>Ed25519 signs]
  S --> V[Verify<br/>seal, byte-identical render,<br/>evidence hash]
```

Solid arrows run on every examination, in the browser. Dotted arrows run only when the examiner switches model assistance on.

| Stage | What happens |
|---|---|
| Recover | The file is cut at every `%%EOF`. Each revision is parsed (classic and stream cross-references, object streams, linearisation), rendered, and compared with the one before it. Superseded content left in the file is re-attached to a scratch page and read. |
| Examine | Twelve detectors in five groups: revision history (incremental updates, revision text diff, signature coverage), typography (font subsets, column outliers), concealment (text under boxes, overlay annotations measured at pixel level, orphaned content), provenance (metadata consistency, editor fingerprint) and semantics (ledger arithmetic, date sanity). |
| Weigh | Each group contributes one likelihood ratio, P(outcome \| altered) / P(outcome \| original), measured on the calibration half of a labelled corpus. Groups multiply, except that the silence of all four structural groups is weighed once, as measured together, because a document produced afresh silences them all at once. The result is capped at 10⁶ either way and stated on the ENFSI scale (weak support from 2; between ½ and 2, neither proposition). If any detector fails on a file, the evaluation may still point to alteration but never to the original. |
| Report | A language model may transcribe the ledger and draft the narrative. Only masked text leaves the browser, every number it returns must be printed where it says, and a draft is kept only if every sentence cites a finding and every number appears in what it cites. |
| Seal | The server re-examines the file with the same engine and signs (Ed25519) only if it reproduces the findings. The signed report records which ledger transcription the arithmetic relied on and where the examiner's own custody log ends. |

## AI, and where it is not allowed to decide

| Step | Model | Guard |
|---|---|---|
| Ledger transcription | Adaption-hosted `gemma-4-26b-a4b-it` (strict JSON schema), `gemma-4-31b-it` as fallback | Account and customer numbers, IFSC, PAN, Aadhaar-like and phone numbers, emails, UPI IDs and names that follow a name label are replaced with placeholders in the browser first; only numbers carry an index. A figure the model returns is used only if it is printed in the tokens it cites (`groundLedger`). The heuristic ledger runs alongside; the arithmetic itself is deterministic. |
| Examiner's narrative | Adaption-hosted `gemma-4-31b-it` | A draft is kept only if every sentence cites a finding and every number appears in what it cites; categorical words ("forged", "proves") and any conclusion wording are rejected. |
| Conclusion | none | Computed from the likelihood ratio and fixed to the ENFSI band. |
| Seal | none | The server re-runs the engine on the evidence and signs only if the findings reproduce. |
| Lab mode | [`erstwhile-ledger-2b`](https://huggingface.co/Rayyer220/erstwhile-ledger-2b), Qwen3.5-2B fine-tuned for this transcription with Adaption AutoScientist, served on the examiner's machine (`--ai lab`) | Same prompt, schema and grounding; nothing leaves the machine. Training data, recipe and held-out evaluation in `model/`. |

Everything except the two model calls runs without a network connection, and the benchmark's offline row is the figure to hold Erstwhile to.

## Use it from code

```bash
# examine a file (nothing is stored; the response is the full examination)
curl -F file=@statement.pdf https://erstwhile-pdf.vercel.app/api/v1/analyze

# the public key that verifies sealed reports
curl https://erstwhile-pdf.vercel.app/api/v1/keys

# check a sealed report, optionally against the evidence it describes
curl -F report=@report.pdf -F evidence=@statement.pdf https://erstwhile-pdf.vercel.app/api/v1/verify
```

MCP (Streamable HTTP) at `https://erstwhile-pdf.vercel.app/api/mcp`, or locally over stdio:

```json
{ "mcpServers": { "erstwhile": { "command": "pnpm", "args": ["--filter", "@erstwhile/mcp", "exec", "erstwhile-mcp"] } } }
```

Tools: `analyze_pdf` (examination and evaluation), `recover_revisions` (every earlier revision as its own PDF), `verify_report` (seal, render and evidence checks).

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
| `model` | Lab-mode model: training set built from a separate generated corpus (`corpus/gold.py`), AutoScientist runs, GGUF export, held-out evaluation against the base and the hosted model |
| `docs` | Notes on the Section 63 annex |

## Honest limits

- Born-digital PDFs only. A scan has no text layer to examine.
- An edit made in the source application before the PDF was produced leaves no trace in the file. A document edited at its source and printed again to a fresh PDF has no edit history; only arithmetic and date checks can still catch it.
- Masking is pattern-based: a name printed without a label (for example, at the top of a statement) reaches the model as it appears when model assistance is on. Turn it off and nothing leaves the browser.
- Signature checks establish which bytes a signature covers; they do not validate the certificate chain.
- Likelihood ratios come from a generated corpus. Real-world base rates of each trace will differ, and apart from the structural groups' joint silence, detector groups are treated as independent.
- The Section 63 annex is a draft for the examiner to complete and sign, not legal advice.

## Licence

MIT
