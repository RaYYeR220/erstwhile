---
license: apache-2.0
base_model: Qwen/Qwen3.5-2B
library_name: peft
pipeline_tag: text-generation
language:
  - en
tags:
  - document-forensics
  - table-extraction
  - structured-output
  - gguf
  - erstwhile
---

# erstwhile-ledger-2b

The ledger reader behind [Erstwhile](https://github.com/RaYYeR220/erstwhile)'s lab mode: a
2B model that transcribes the table of a questioned financial or academic document (a bank
statement, salary slip, marksheet, degree certificate or GST invoice) from its text layer, on
the examiner's own machine.

Erstwhile never asks a model whether a document is forged. It asks for a transcription: one row
per transaction or line item, the printed totals, the statement period, and for every figure the
index of the text-layer token that prints it. The engine keeps only figures it can find printed
in those tokens and does the arithmetic itself. This model does that one job, in Erstwhile's exact
prompt and JSON schema, small enough to run on a laptop so no document text leaves it.

## Files

- `erstwhile-ledger-2b-Q4_K_M.gguf` (1.3 GB): the adapter merged into Qwen3.5-2B and quantized; this is
  what lab mode serves.
- `adapter_model.safetensors`, `adapter_config.json`: the LoRA adapter, for `peft` on `Qwen/Qwen3.5-2B`.
- `Modelfile`, `chat-template.jinja`: Ollama and llama.cpp serving in the trained prompt shape.
- `eval-results.json`: the held-out comparison below.

## Use it

```bash
huggingface-cli download Rayyer220/erstwhile-ledger-2b erstwhile-ledger-2b-Q4_K_M.gguf Modelfile --local-dir .
ollama create erstwhile-lab -f Modelfile
ERSTWHILE_LAB_URL=http://localhost:11434/v1 erstwhile analyze statement.pdf --ai lab
```

or with llama.cpp:

```bash
llama-server -m erstwhile-ledger-2b-Q4_K_M.gguf --jinja --chat-template-file chat-template.jinja -c 20480 -ngl 99 --port 8080
ERSTWHILE_LAB_URL=http://localhost:8080/v1 erstwhile analyze statement.pdf --ai lab
```

The model was trained on a single user turn: the extraction instructions, a blank line, then
`Document text layer:` and the masked text. `Modelfile` and `chat-template.jinja` fold a system
message into that turn, so a standard chat request with the instructions as the system message
reaches the model in the shape it learned. Ask for JSON with the ledger schema
(`response_format: json_schema`); both servers then constrain decoding to it.

## Training

- **Base:** `Qwen/Qwen3.5-2B`, fine-tuned with [Adaption Labs AutoScientist](https://adaptionlabs.ai):
  supervised, LoRA r16 / alpha 32 on the attention and MLP projections, 2 epochs at lr 1e-4.
  Training took about 17 minutes.
- **Data:** 1,236 documents rendered by Erstwhile's corpus generator (`corpus/gold.py`):
  synthetic Indian bank statements, salary slips, marksheets, degree certificates and GST tax
  invoices from three issuer pipelines (ReportLab, headless Chromium, qpdf object streams), with
  invented issuers, people and figures. About 40% are genuine; the rest are altered in place,
  re-rendered with an altered figure, or rewritten without a content change. Most alterations
  leave the totals inconsistent, and the gold ledger then records the inconsistent figures: the
  model learns to report what is printed, never what should be.
- **Targets:** the generator knows every figure it draws and where, so each completion is exact,
  down to the token index of every number.
- **Prompt:** Erstwhile's production extraction prompt, with personal data masked before the text
  leaves the PDF parser (account numbers, names, UPI IDs become placeholders such as `[ACCT_1]`).

## Results

214 held-out documents rendered by the same generator but never trained on (104 altered, 79 with
inconsistent totals), each sent through Erstwhile's production extraction call with no fallback.

| Model | Runs | JSON valid | Exact row count | Field F1 | F1 after grounding | Arithmetic verdict = gold | Latency mean |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **erstwhile-ledger-2b** | local, Q4_K_M | 100% | **98.6%** | **0.990** | **0.998** | 97.7% | **3.9 s** |
| gemma-4-26b-a4b-it | hosted API | 100% | 72.9% | 0.975 | 0.978 | **98.1%** | 4.7 s |
| Qwen3.5-2B, untuned (44 of the documents) | local, Q4_K_M | 65.9% | 2.3% | 0.497 | 0.451 | 38.6% | 45.6 s |

Field F1 counts every printed debit, credit, balance and total, equal within ±0.01. "After
grounding" keeps only the figures printed in the tokens the model cites, which is all Erstwhile
ever uses. "Arithmetic verdict" asks whether the engine's own sums on that ledger reach the same
conclusion as on the gold ledger. Local latency: llama.cpp (Vulkan) on an RTX 4060, one request
at a time. The full results are in `eval-results.json`.

## Limitations

- Trained and tested on synthetic documents: held-out documents are new, but their issuers,
  layouts and fonts come from the same generator. Real documents from other issuers will read
  worse; Erstwhile's grounding still discards any figure that is not printed where the model says.
- Text layer only: a scanned or image-only PDF has nothing to transcribe.
- Percentages printed with a `%` sign carry no token index in Erstwhile's prompt, so the model
  leaves them out.
- Bound to Erstwhile's prompt format (numbers indexed as `1,28,600.00⟨91⟩`, masked personal data).
  Other prompts are untested.
- It transcribes; it does not judge. Whether a document was altered is decided by Erstwhile's
  detectors and calibrated likelihood ratios, never by this model.
