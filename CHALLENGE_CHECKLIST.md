# Judging criteria and where to find the evidence

Each line of the SLAY HACKS 2026 judging criteria, with the file, page or command that answers it.

## Innovation and creativity

| What is asked | Evidence |
|---|---|
| A new idea, not a wrapper | An edited PDF usually still contains its earlier version. Erstwhile reads it back and shows it: the hero sample recovers **32,000.00 → 82,000.00** from the file itself ([workbench](https://erstwhile-pdf.vercel.app/app), first sample). |
| Rigour borrowed from forensic science | Evidence is weighed as a likelihood ratio and reported on the ENFSI verbal scale, the way a forensic examiner states it ([Benchmark → How the evidence is weighed](https://erstwhile-pdf.vercel.app/benchmark), `packages/engine/src/score/evaluate.ts`). |
| Output a court can use | The report PDF carries a hash-chained chain of custody and a draft certificate under section 63(4)(c) of the Bharatiya Sakshya Adhiniyam, 2023, following the Schedule verbatim (`packages/engine/src/report/pdf.ts`, `docs/section-63.md`). |

## Technical execution and complexity

| What is asked | Evidence |
|---|---|
| Algorithms | PDF revision recovery from incremental updates: classic and stream cross-references, object streams, linearisation, superseded objects re-attached and read (`packages/engine/src/bytes/*`, `detectors/orphans.ts`). Twelve detectors in five groups (`packages/engine/src/detectors/*`). Pixel-level overlay test that renders each page with and without annotations (`detectors/concealment.ts`). |
| Frameworks and APIs | TypeScript engine that runs unchanged in the browser and in Node (pdf.js), Next.js 16 app, HTTP API v1, MCP server (stdio and Streamable HTTP), CLI, Adaption-hosted models over an OpenAI-compatible API, Ed25519 signatures, pdf-lib. |
| Data | A generated, labelled corpus of 600 documents across five document types, seven alteration techniques and six benign controls (`corpus/`), with a calibration/test split. |
| Tests | `pnpm -r test`: engine, AI and MCP suites (`packages/*/test`). Parser hardening against decompression bombs, runaway predictor parameters and forged cross-reference counts is covered in `packages/engine/test/hardening.test.ts`. |
| It works end to end, live | [erstwhile-pdf.vercel.app](https://erstwhile-pdf.vercel.app): examine a sample, seal its report, verify the seal. A draft whose findings were altered is refused by the seal service. |

## Design and user experience

| What is asked | Evidence |
|---|---|
| A first screen that explains itself | The landing hero replays one examination: the file is cut at its `%%EOF` boundaries, the playhead slides back to revision 0, the original figure returns and the balance stops adding up. |
| The workbench | Cases in the left rail, the page in the centre with a revision switch and changed pixels outlined, findings pinned to the page, the weighing per group, the conclusion, custody and the ledger ([/app](https://erstwhile-pdf.vercel.app/app)). |
| Zero setup | No account, no key and no install. Seven sample cases are preloaded; any PDF can be dropped in. |

## Presentation and real-world impact

| What is asked | Evidence |
|---|---|
| Who it is for | Loan, admissions, HR and visa desks that receive bank statements, salary slips, marksheets and certificates as PDFs; forensic examiners who must state findings in court. |
| Deployable and practical | Live site, HTTP API, CLI and MCP server from one engine; the evidence never leaves the examiner's browser unless a sealed report is requested. |
| Measured | Held-out results against the usual shortcut ([Benchmark](https://erstwhile-pdf.vercel.app/benchmark), README "Results", rendered from `eval/results/*.json` by `eval/src/render-readme.ts` and `eval/src/render-site.ts`). |
| Honest about limits | README "Honest limits"; the benchmark's re-printed documents row, which structure alone cannot catch, is shown rather than hidden. |

## AI integration and responsible use

| What is asked | Evidence |
|---|---|
| Models, APIs and frameworks used | Adaption Labs: hosted `gemma-4-26b-a4b-it` transcribes ledgers under a strict JSON schema, `gemma-4-31b-it` drafts the examiner's narrative and is the transcription fallback (`packages/ai/src/*`, `apps/web/src/app/api/v1/extract`, `narrate`). |
| Privacy | Account and ID numbers, contact details and labelled names are masked in the browser before any text is sent (an unlabelled name is not, as README "Honest limits" says); the file itself is never sent for analysis (`packages/ai/src/mask.ts`, tests in `packages/ai/test`). |
| The model cannot invent evidence | A figure counts only if it is printed in the tokens the model cites (`groundLedger`, `packages/engine/test/ledger.test.ts`). The arithmetic is deterministic. |
| The model cannot decide the outcome | The conclusion is computed from the likelihood ratio; the narrative is rejected if any sentence is uncited, uses categorical words or states a conclusion (`packages/engine/src/report/validate.ts`). |
| Failure is safe | A detector that fails can never make the evaluation favour the original; a model that is down leaves the offline examination intact. |

## Submission requirements

| Required | Where |
|---|---|
| Working demo link | https://erstwhile-pdf.vercel.app |
| Source with setup docs | This repository, README "Run it" |
| Limitations and external dependencies disclosed | README "Honest limits" and the environment table; `CLAIMS.md` "Not claimed" |
| Reviewer path | `JUDGES.md` |
