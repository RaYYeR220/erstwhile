# Claims and what they rest on

Every public statement about Erstwhile, tagged by how it can be checked.

- **REPRODUCIBLE**: a command in this repository regenerates it.
- **VERIFIED-LIVE**: it can be observed on the live site.
- **MODELED**: it depends on an assumption stated next to it.
- **NOT CLAIMED**: deliberately outside what Erstwhile says it does.

| Claim | Tier | Evidence |
|---|---|---|
| Detection rate, false-alarm rate and exact recovery on the held-out half of the corpus (README table, `/benchmark`) | REPRODUCIBLE | `eval/src/run.ts`, `eval/src/score.ts` → `eval/results/headline-*.json`; README block rendered by `eval/src/render-readme.ts` |
| The corpus has known labels: 7 alteration techniques, 6 benign controls, 5 document types | REPRODUCIBLE | `corpus/` (`python -m corpus.build --n 40 --seed 7`, `python -m corpus.verify`) |
| Earlier revisions are recovered from incremental updates, including xref streams, object streams and linearised files | REPRODUCIBLE | `packages/engine/src/bytes/*`, tests in `packages/engine/test/` |
| Superseded content left in a re-saved file is re-attached to a scratch page and read | REPRODUCIBLE | `packages/engine/src/detectors/orphans.ts` |
| Overlay annotations are judged by rendering the page with and without them | REPRODUCIBLE | `packages/engine/src/detectors/concealment.ts` |
| The engine runs in the browser; the evidence file is not uploaded for analysis | VERIFIED-LIVE | `/app`, browser network tab; `apps/web/src/lib/cases/pipeline.ts` |
| Only masked text reaches the model; identifiers and labelled names are replaced first (an unlabelled name is not) | VERIFIED-LIVE · REPRODUCIBLE | request body of `/api/v1/extract`; `packages/ai/src/mask.ts`, `packages/ai/test/ai.test.ts` |
| A number the model returns counts only if it is printed where the model says | REPRODUCIBLE | `groundLedger` in `packages/engine/src/detectors/semantic.ts`, `packages/engine/test/ledger.test.ts` |
| Model assistance finds the broken sum in more re-printed documents than the offline check, raises no arithmetic finding on any genuine test document, and costs some comment-overlay detections (benchmark "What model assistance adds") | REPRODUCIBLE | `eval/src/score.ts` (`arithmetic` in `headline-*.json`), `eval/src/run.ts --model` over cached transcriptions |
| A transcription that skipped a line of figures is not used for sums, and a model reading is overruled only where the layout reading checked the same printed figure and found it consistent | REPRODUCIBLE | `coverageOf`, `arithmetic` and `ledgerArithmetic` in `packages/engine/src/detectors/semantic.ts`; `packages/engine/test/ledger.test.ts` |
| The fine-tuned local model transcribes ledgers better than the hosted model on held-out generated documents (exact row count, field F1) and about as well on the arithmetic verdict | REPRODUCIBLE | `model/eval-lab.ts` → `eval/results/lab-model.json`; weights at huggingface.co/Rayyer220/erstwhile-ledger-2b |
| The narrative is kept only if every sentence cites a finding and every number appears in what it cites; categorical words and the conclusion are rejected | REPRODUCIBLE | `packages/engine/src/report/validate.ts`, `packages/engine/test/report.test.ts` |
| The conclusion sentence is computed from the likelihood ratio, never written by a model | REPRODUCIBLE | `enfsiPhrase` in `packages/engine/src/score/evaluate.ts` |
| A detector that fails on a file can never make the evaluation favour the original | REPRODUCIBLE | `evaluate` in `packages/engine/src/score/evaluate.ts`, `packages/engine/test/scoring.test.ts` |
| A sealed report is signed only after the server reproduces its findings; a draft with altered findings is refused | VERIFIED-LIVE · REPRODUCIBLE | `/api/v1/seal`; `apps/web/src/lib/server/seal.ts`; `eval/src/seal-check.ts` |
| A report PDF edited after issue fails verification | VERIFIED-LIVE · REPRODUCIBLE | `/verify`; `packages/engine/test/report-verify.test.ts` |
| The Section 63 annex follows the Schedule of the Bharatiya Sakshya Adhiniyam, 2023 | REPRODUCIBLE | `packages/engine/src/report/pdf.ts`; sources in `docs/section-63.md` |
| Likelihood ratios describe how strongly the traces support alteration | MODELED | Measured on generated documents; groups treated as independent except the joint silence of the structural groups; capped at 10⁶ |

## Not claimed

- Detection in scanned documents (no text layer).
- Detection of edits made in the source application before the PDF was produced, unless they break arithmetic or dates.
- Validation of a signer's certificate chain or identity.
- Real-world accuracy figures: the benchmark is a labelled, generated corpus.
- Legal advice. The Section 63 annex is a draft for the examiner to complete and sign.
