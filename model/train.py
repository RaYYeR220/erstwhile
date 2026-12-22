"""Fine-tune the lab ledger reader with Adaption AutoScientist.

    python model/train.py upload                      # model/data/train.jsonl -> raw prompt/completion dataset
    python model/train.py plan                        # hyperparameters AutoScientist would use (launches nothing)
    python model/train.py start --max-iterations 1    # one AutoScientist run (paid)
    python model/train.py start --epochs 2 --learning-rate 1e-4   # the same, overriding the recipe
    python model/train.py status                      # poll the latest run
    python model/train.py download                    # best checkpoint -> model/checkpoints/<run>/

The key is read from ADAPTION_API_KEY. Dataset and run IDs, their
timings and outcomes are appended to model/runs.json so a run is never started twice by
accident: `start` refuses while the latest run is still pending or running.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tarfile
import time
from datetime import datetime, timezone
from pathlib import Path

from adaption import Adaption

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
RUNS = ROOT / "runs.json"
CHECKPOINTS = ROOT / "checkpoints"
BASE_MODEL = "Qwen/Qwen3.5-2B"
ACTIVE = {"pending", "running"}


def api_key() -> str:
    if os.environ.get("ADAPTION_API_KEY"):
        return os.environ["ADAPTION_API_KEY"]
    sys.exit("ADAPTION_API_KEY is not set")


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def load_state() -> dict:
    return json.loads(RUNS.read_text(encoding="utf-8")) if RUNS.exists() else {"datasets": [], "runs": []}


def save_state(state: dict) -> None:
    RUNS.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")


def dump(obj) -> dict:
    return obj.model_dump(mode="json", exclude_none=True) if hasattr(obj, "model_dump") else dict(obj)


def upload(client: Adaption, state: dict) -> None:
    slim = DATA / "upload.jsonl"
    rows = 0
    with (DATA / "train.jsonl").open(encoding="utf-8") as src, slim.open("w", encoding="utf-8") as out:
        for line in src:
            record = json.loads(line)
            out.write(json.dumps({"prompt": record["prompt"], "completion": record["completion"]}, ensure_ascii=False) + "\n")
            rows += 1
    started = time.time()
    dataset = client.datasets.upload_file(slim, name="erstwhile-ledger-train", processing_mode="raw",
                                          column_mapping={"prompt": "prompt", "completion": "completion"})
    status = client.datasets.wait_for_completion(dataset.dataset_id)
    entry = {"id": dataset.dataset_id, "rows": rows, "status": status.status, "rowCount": status.row_count,
             "uploadedAt": now(), "seconds": round(time.time() - started)}
    state["datasets"].append(entry)
    save_state(state)
    print(json.dumps(entry, indent=2))


def plan(client: Adaption, state: dict) -> None:
    dataset_id = state["datasets"][-1]["id"]
    print(json.dumps(dump(client.autoscientist.recommend_hyperparams(dataset_id=dataset_id, model=BASE_MODEL)), indent=2))


def start(client: Adaption, state: dict, max_iterations: int, limit: int, hyperparams: dict) -> None:
    if state["runs"] and state["runs"][-1].get("status") in ACTIVE:
        sys.exit(f"run {state['runs'][-1]['id']} is still {state['runs'][-1]['status']}; check it with `status`")
    if len(state["runs"]) >= limit:
        sys.exit(f"{len(state['runs'])} runs already started; the budget allows {limit}")
    dataset_id = state["datasets"][-1]["id"]
    run = client.autoscientist.create(
        dataset_id=dataset_id,
        model=BASE_MODEL,
        training_method="instruction",
        column_mapping={"prompt": "prompt", "completion": "completion"},
        max_iterations=max_iterations,
        **({"hyperparams": hyperparams} if hyperparams else {}),
        idempotency_key=f"erstwhile-ledger-{dataset_id}-{len(state['runs']) + 1}",
    )
    entry = {"id": run.id, "dataset": dataset_id, "model": BASE_MODEL, "maxIterations": max_iterations,
             "hyperparams": hyperparams or "recommended", "status": run.status, "startedAt": now()}
    state["runs"].append(entry)
    save_state(state)
    print(json.dumps(dump(run), indent=2))


def status(client: Adaption, state: dict) -> dict:
    entry = state["runs"][-1]
    run = client.autoscientist.get(entry["id"])
    data = dump(run)
    entry["status"] = run.status
    if run.status not in ACTIVE and "finishedAt" not in entry:
        entry["finishedAt"] = now()
    entry["last"] = {key: data[key] for key in data if key not in ("hyperparams",)}
    save_state(state)
    print(json.dumps(data, indent=2))
    return data


def _unpack(tar: tarfile.TarFile, target: Path) -> None:
    root = target.resolve()
    for member in tar:
        dest = (root / member.name).resolve()
        if root not in dest.parents and dest != root:
            raise ValueError(f"archive member escapes the checkpoint folder: {member.name}")
        if member.isdir():
            dest.mkdir(parents=True, exist_ok=True)
        elif member.isfile():
            dest.parent.mkdir(parents=True, exist_ok=True)
            source = tar.extractfile(member)
            if source is not None:
                dest.write_bytes(source.read())


def extract(archive: Path, target: Path) -> None:
    """Unpack the checkpoint archive (a tar, plain, gzip- or Zstandard-compressed); only files and folders."""
    with archive.open("rb") as raw:
        zstd = raw.read(4) == b"\x28\xb5\x2f\xfd"
    if zstd:
        import zstandard

        with archive.open("rb") as raw, zstandard.ZstdDecompressor().stream_reader(raw) as stream:
            with tarfile.open(fileobj=stream, mode="r|") as tar:
                _unpack(tar, target)
    else:
        with tarfile.open(archive) as tar:
            _unpack(tar, target)


def download(client: Adaption, state: dict) -> None:
    entry = state["runs"][-1]
    run = client.autoscientist.get(entry["id"])
    if not getattr(run, "download_available", False):
        sys.exit(f"run {run.id} is {run.status}; no checkpoint to download yet")
    target = CHECKPOINTS / run.id
    target.mkdir(parents=True, exist_ok=True)
    archive = target / "checkpoint.tar"
    with client.autoscientist.with_streaming_response.download(run.id) as response:
        response.stream_to_file(archive)
    extract(archive, target)
    entry["checkpoint"] = target.relative_to(ROOT).as_posix()
    save_state(state)
    print(f"checkpoint in {target}")
    for path in sorted(target.rglob("*")):
        if path.is_file():
            print(f"  {path.relative_to(target)}  {path.stat().st_size:,} bytes")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("upload", "plan", "start", "status", "download"))
    parser.add_argument("--max-iterations", type=int, default=1)
    parser.add_argument("--run-limit", type=int, default=3, help="refuse to start more runs than this")
    parser.add_argument("--epochs", type=float, help="override the recommended number of epochs")
    parser.add_argument("--learning-rate", type=float, help="override the recommended learning rate")
    args = parser.parse_args(argv)
    client = Adaption(api_key=api_key())
    state = load_state()
    if args.command == "upload":
        upload(client, state)
    elif args.command == "plan":
        plan(client, state)
    elif args.command == "start":
        overrides = {"n_epochs": args.epochs, "learning_rate": args.learning_rate}
        start(client, state, args.max_iterations, args.run_limit, {k: v for k, v in overrides.items() if v is not None})
    elif args.command == "status":
        status(client, state)
    else:
        download(client, state)
    return 0


if __name__ == "__main__":
    sys.exit(main())
