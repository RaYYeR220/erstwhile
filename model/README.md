# Lab model: a ledger reader that runs on the examiner's machine

Erstwhile asks a language model for exactly one thing: transcribe the table of a document (its
rows, totals and period) from the masked, indexed text layer. The engine then keeps only the
figures it can find printed in the tokens the model cites, and does the arithmetic itself.

In lab mode that transcription runs locally. `erstwhile-ledger-2b` is Qwen3.5-2B fine-tuned with
Adaption AutoScientist on documents whose every printed figure is known, so it reads ledgers in
the exact prompt and schema Erstwhile uses, and no document text leaves the machine.

Weights: https://huggingface.co/Rayyer220/erstwhile-ledger-2b (GGUF Q4_K_M with the adapter merged,
1.3 GB; the LoRA adapter; Ollama `Modelfile`; held-out results).

## Run lab mode

With Ollama:

```bash
huggingface-cli download Rayyer220/erstwhile-ledger-2b erstwhile-ledger-2b-Q4_K_M.gguf --local-dir model
ollama create erstwhile-lab -f model/Modelfile
ERSTWHILE_LAB_URL=http://localhost:11434/v1 erstwhile analyze file.pdf --ai lab
```

With llama.cpp:

```bash
llama-server -m model/erstwhile-ledger-2b-Q4_K_M.gguf --jinja --chat-template-file model/chat-template.jinja \
  -c 20480 -ngl 99 --port 8080
ERSTWHILE_LAB_URL=http://localhost:8080/v1 erstwhile analyze file.pdf --ai lab
```

The CLI asks for the model `erstwhile-lab`, which is why the Ollama model carries that name.
The model was trained on one user turn holding the extraction instructions, a blank line and the
text layer; `Modelfile` and `chat-template.jinja` fold the system message into that turn so a
standard chat request reaches it in the same shape.

## Results

214 held-out documents (33 bank statements, 44 salary slips, 48 marksheets, 45 certificates,
44 invoices; 104 altered, 79 with inconsistent totals), none of them seen in training. Every model
gets the production prompt and schema through `extractFromText`, with no fallback.
Full numbers: [`eval/results/lab-model.json`](../eval/results/lab-model.json).

| Model | Where it runs | JSON valid | Exact row count | Field F1 | Field F1 after grounding | Arithmetic verdict = gold | Latency mean / median |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **erstwhile-ledger-2b** (run 2) | local, Q4_K_M | 100% | **98.6%** | **0.990** | **0.998** | 97.7% | **3.9 s** / 2.2 s |
| fine-tune run 1 (recommended recipe) | local, Q4_K_M | 100% | 64.9% | 0.935 | 0.870 | 79.4% | 4.5 s / 2.4 s |
| gemma-4-26b-a4b-it (today's default) | Adaption API | 100% | 72.9% | 0.975 | 0.978 | **98.1%** | 4.7 s / 3.3 s |
| Qwen3.5-2B, no fine-tuning (44 of the documents) | local, Q4_K_M | 65.9% | 2.3% | 0.497 | 0.451 | 38.6% | 45.6 s / 27.5 s |

* **Field F1**: every printed debit, credit, balance and total, equal within ±0.01 (a `0.00` debit or
  credit cell counts as empty). **After grounding**: only the figures `groundLedger` keeps because
  they are printed in the tokens the model cites, which is what the engine actually uses.
* **Arithmetic verdict**: whether the engine's arithmetic check on the grounded ledger reaches the
  same verdict (consistent or not) as on the gold ledger. The fine-tuned model disagrees on 5 of
  214 documents (4 false alarms, 1 missed inconsistency); the hosted model on 4 (all false alarms).
* Local latency is llama.cpp (Vulkan) on an RTX 4060 (8 GB), one request at a time; hosted
  latency includes the network. Every answer from both fine-tuned models came back within the CLI's
  60 s lab timeout.
* The base model ran on 44 of the held-out documents only (the first 8 to 10 of each type): without
  fine-tuning it often fills the 12,000-token budget and stops mid-JSON (about 100 s a document).
  On those same 44 documents erstwhile-ledger-2b scores field F1 0.993 (0.999 after grounding) and
  the hosted model 0.985 (0.988).

The recommended recipe (LoRA r16, 1 epoch, lr 5e-5) learned the format but often dropped the
opening-balance row and invented rows on certificates. The second run kept the recipe and trained
two epochs at lr 1e-4; it is the one published.

## How it is built

```bash
python -m corpus.gold --n 1450 --seed 11                  # PDFs + gold ledgers in model/data/gold
npx tsx model/build-dataset.ts                             # model/data/{train,heldout}.jsonl
python model/train.py upload && python model/train.py start --max-iterations 1 --epochs 2 --learning-rate 1e-4
python model/train.py status                               # until it succeeds
python model/train.py download                             # model/checkpoints/<run>/
python model/export.py merge                               # LoRA + base -> model/.cache/merged
python model/export.py gguf                                # GGUF Q4_K_M via llama.cpp
npx tsx model/eval-lab.ts run hosted                       # `run tuned2`, `run base --per-type 8` against llama-server
npx tsx model/eval-lab.ts report                           # eval/results/lab-model.json
python model/export.py publish                             # GGUF + LoRA adapter + card to Hugging Face
```

1. **Gold ledgers.** `corpus/gold.py` renders all five document types through the same three
   issuer pipelines as the evaluation corpus, from its own seed stream (IDs carry a `g` prefix,
   so nothing overlaps `corpus/out`). About 40% stay genuine; the rest are altered in place
   (T1-T3), re-rendered with an altered figure, or rewritten without a content change (B4, B6).
   A quarter of the alterations recompute the dependent figures; the rest leave the totals
   inconsistent, and the gold ledger then records the inconsistent figures, because the model
   must report what is printed, not what should be.
2. **Dataset.** `build-dataset.ts` runs each PDF through `layoutOf` and the production
   `formatLines`, so the prompt is byte-for-byte what Erstwhile sends. The completion is the gold
   ledger in `LEDGER_SCHEMA`; `sourceRunIdx` comes from matching each figure's drawn position to
   the text-layer token that prints it, and a document is kept only if `groundLedger` keeps every
   gold figure. Percentages printed with a `%` sign are not indexed by the prompt and cannot be
   cited, so they are left out of the completions. The split is by document (about 15% held out).
   `data/sample.jsonl` holds 20 training rows; the full data is rebuilt by the commands above.
3. **Training.** `train.py` uploads the 1,236 training pairs as a raw dataset and starts an
   AutoScientist SFT run on `Qwen/Qwen3.5-2B` (the smallest model AutoScientist offers). Run 1 used
   the recommended recipe; run 2 overrode epochs and learning rate. Each run took about 17 minutes.
   Dataset and run IDs are kept in `runs.json`.
4. **Evaluation.** `eval-lab.ts` sends every held-out document through `extractFromText` (no
   fallback model) and scores JSON validity, exact row count, field F1 over every debit, credit,
   balance and total (±0.01), the same F1 after grounding, whether the arithmetic check reaches
   the gold verdict, and latency.

## Limitations

* Trained and tested on synthetic documents from Erstwhile's own generator: held-out documents are
  new, but their issuers, layouts and fonts are the generator's. Statements from other banks will
  read worse; grounding still discards any figure that is not printed where the model says.
* Text layer only. A scanned or image-only PDF has nothing to transcribe.
* Percentages printed with a `%` sign carry no index in the prompt, so the model leaves them out
  (certificate field F1 0.83 for that reason). The engine could not ground them anyway.
* Trained on the prompt as of commit `e87b653` (`EXTRACT_SYSTEM` sha256 `a26519dc07413cd7…`, numbers
  indexed as `1,28,600.00⟨91⟩`). If the prompt, masking or layout changes, rebuild the dataset and
  retrain.
* Indian financial formats and English labels only.
