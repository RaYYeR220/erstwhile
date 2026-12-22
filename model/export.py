"""Turn an AutoScientist checkpoint into the files lab mode serves, and publish them.

    python model/export.py merge --checkpoint model/checkpoints/<run>     # LoRA + base -> model/.cache/merged
    python model/export.py gguf --src model/.cache/merged --name erstwhile-ledger-2b
    python model/export.py gguf --src model/.cache/Qwen3.5-2B --name qwen3.5-2b   # the untuned base, for comparison
    python model/export.py publish --checkpoint model/checkpoints/<run>   # GGUF + LoRA adapter + card

`gguf` needs a llama.cpp source tree (convert_hf_to_gguf.py) and its llama-quantize binary:
LLAMA_CPP_SRC and LLAMA_CPP_BIN, by default under model/.cache/llama.cpp. GGUF files land in
model/.cache/gguf/. `publish` reads HF_TOKEN from the environment.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache"
BASE = CACHE / "Qwen3.5-2B"
MERGED = CACHE / "merged"
GGUF = CACHE / "gguf"
LLAMA_SRC = Path(os.environ.get("LLAMA_CPP_SRC", CACHE / "llama.cpp" / "llama.cpp-b13604"))
LLAMA_BIN = Path(os.environ.get("LLAMA_CPP_BIN", CACHE / "llama.cpp" / "vulkan"))
QUANT = "Q4_K_M"


def secret(name: str) -> str:
    if os.environ.get(name):
        return os.environ[name]
    sys.exit(f"{name} is not set")


def adapter_dir(checkpoint: Path) -> Path:
    found = sorted(checkpoint.rglob("adapter_config.json"))
    if not found:
        sys.exit(f"no LoRA adapter under {checkpoint}")
    return found[0].parent


def merge(checkpoint: Path) -> None:
    import torch
    from peft import PeftModel
    from transformers import AutoModelForImageTextToText, AutoProcessor

    adapter = adapter_dir(checkpoint)
    print(f"adapter {adapter}")
    print(json.dumps(json.loads((adapter / "adapter_config.json").read_text(encoding="utf-8")), indent=1)[:1500])
    model = AutoModelForImageTextToText.from_pretrained(BASE, dtype=torch.bfloat16, low_cpu_mem_usage=True)
    model = PeftModel.from_pretrained(model, adapter).merge_and_unload()
    if MERGED.exists():
        shutil.rmtree(MERGED)
    model.save_pretrained(MERGED, safe_serialization=True)
    AutoProcessor.from_pretrained(BASE).save_pretrained(MERGED)
    for name in ("chat_template.jinja", "tokenizer.json", "tokenizer_config.json", "vocab.json", "merges.txt"):
        if (BASE / name).exists():
            shutil.copyfile(BASE / name, MERGED / name)
    print(f"merged model in {MERGED}")


def gguf(src: Path, name: str) -> Path:
    GGUF.mkdir(parents=True, exist_ok=True)
    full = GGUF / f"{name}-bf16.gguf"
    out = GGUF / f"{name}-{QUANT}.gguf"
    subprocess.run([sys.executable, str(LLAMA_SRC / "convert_hf_to_gguf.py"), str(src), "--outfile", str(full), "--outtype", "bf16"], check=True)
    subprocess.run([str(LLAMA_BIN / "llama-quantize"), str(full), str(out), QUANT], check=True)
    full.unlink()
    print(f"{out} ({out.stat().st_size / 1e9:.2f} GB)")
    return out


def publish(repo: str, checkpoint: Path) -> None:
    """The GGUF with the adapter merged (what lab mode serves) plus the LoRA adapter itself."""
    from huggingface_hub import HfApi

    api = HfApi(token=secret("HF_TOKEN"))
    repo_id = f"{api.whoami()['name']}/{repo}"
    api.create_repo(repo_id, repo_type="model", private=False, exist_ok=True)
    staging = CACHE / "publish"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    adapter = adapter_dir(checkpoint)
    config = json.loads((adapter / "adapter_config.json").read_text(encoding="utf-8"))
    config["base_model_name_or_path"] = "Qwen/Qwen3.5-2B"
    (staging / "adapter_config.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    shutil.copyfile(adapter / "adapter_model.safetensors", staging / "adapter_model.safetensors")
    shutil.copyfile(ROOT / "MODEL_CARD.md", staging / "README.md")
    for extra in (GGUF / f"erstwhile-ledger-2b-{QUANT}.gguf", ROOT / "Modelfile", ROOT / "chat-template.jinja"):
        shutil.copyfile(extra, staging / extra.name)
    results = ROOT.parent / "eval" / "results" / "lab-model.json"
    if results.exists():
        shutil.copyfile(results, staging / "eval-results.json")
    api.upload_folder(folder_path=str(staging), repo_id=repo_id, repo_type="model",
                      commit_message="Erstwhile ledger reader: GGUF Q4_K_M, LoRA adapter, Modelfile, held-out results")
    print(f"https://huggingface.co/{repo_id}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("merge", "gguf", "publish"))
    parser.add_argument("--checkpoint", type=Path)
    parser.add_argument("--src", type=Path, default=MERGED)
    parser.add_argument("--name", default="erstwhile-ledger-2b")
    parser.add_argument("--repo", default="erstwhile-ledger-2b")
    args = parser.parse_args(argv)
    if args.command == "merge":
        merge(args.checkpoint or sorted((ROOT / "checkpoints").iterdir())[-1])
    elif args.command == "gguf":
        gguf(args.src, args.name)
    else:
        publish(args.repo, args.checkpoint or sorted((ROOT / "checkpoints").iterdir())[-1])
    return 0


if __name__ == "__main__":
    sys.exit(main())
