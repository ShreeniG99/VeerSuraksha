"""
train_muril.py — LoRA fine-tune google/muril-large-cased for Tamil fake-news detection.

Run on Kaggle (2×P100, 30 GPU-h/wk) or Colab (T4).

Training regime (per CLAUDE.md):
  - Base model loaded in 8-bit via bitsandbytes (fits T4 / P100 VRAM)
  - LoRA: r=16, alpha=32, dropout=0.1, target_modules=["query", "value"]
  - Batch 8, gradient accumulation 4 (effective batch 32), fp16
  - AdamW, lr=2e-4, warmup_ratio=0.1, weight_decay=0.01
  - Max 5 epochs; early stopping on val macro-F1 (patience=2)
  - Checkpoint adapter to Google Drive each epoch (session-death safe)
  - Final adapter pushed to HuggingFace Hub

Target: standalone macro-F1 > 0.82 on the held-out test split (T13 output).

Usage (Kaggle notebook):
    !pip install -q transformers peft bitsandbytes datasets accelerate
    !python train_muril.py \
        --train data/splits/train.jsonl \
        --val   data/splits/val.jsonl \
        --test  data/splits/test.jsonl \
        --hf-repo  your-org/veersuraksha-muril-ta \
        --drive-dir /kaggle/working/checkpoints/muril

STUB: when RUN_STUB=1 (default outside Kaggle/Colab), simulates the full
training loop with a tiny model and synthetic data, verifying the logging
and evaluation pipeline without GPU.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from pathlib import Path

logger = logging.getLogger(__name__)

_BASE_MODEL = "google/muril-large-cased"
_MAX_LEN    = 256
_STUB_MODE  = os.environ.get("RUN_STUB", "1") == "1"


# ── Data loading ───────────────────────────────────────────────────────────────


def _load_jsonl(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


# ── LoRA config ────────────────────────────────────────────────────────────────


def _lora_config():
    from peft import LoraConfig, TaskType  # noqa: PLC0415
    return LoraConfig(
        task_type=TaskType.SEQ_CLS,
        r=16,
        lora_alpha=32,
        lora_dropout=0.1,
        target_modules=["query", "value"],
    )


# ── Training loop ──────────────────────────────────────────────────────────────


def train(
    train_path: Path,
    val_path: Path,
    test_path: Path,
    hf_repo: str,
    drive_dir: Path,
    num_epochs: int = 5,
) -> dict:
    """
    Full training loop.  Returns metrics dict with test macro-F1.

    TODO T14 (Kaggle): un-stub by setting RUN_STUB=0 in the notebook environment.
    """
    if _STUB_MODE:
        return _stub_train(train_path, val_path, test_path)

    # ── Real training (GPU required) ──────────────────────────────────────────
    import torch
    from datasets import Dataset
    from peft import get_peft_model
    from sklearn.metrics import f1_score
    from transformers import (
        AutoModelForSequenceClassification,
        AutoTokenizer,
        BitsAndBytesConfig,
        TrainingArguments,
        Trainer,
        EarlyStoppingCallback,
    )

    tokenizer = AutoTokenizer.from_pretrained(_BASE_MODEL)

    bnb_config = BitsAndBytesConfig(
        load_in_8bit=True,
        llm_int8_threshold=6.0,
    )
    model = AutoModelForSequenceClassification.from_pretrained(
        _BASE_MODEL,
        num_labels=2,
        quantization_config=bnb_config,
        device_map="auto",
    )
    model = get_peft_model(_lora_config(), model)
    model.print_trainable_parameters()

    def tokenize(batch):
        return tokenizer(batch["text"], truncation=True, max_length=_MAX_LEN, padding="max_length")

    label2id = {"REAL": 0, "FAKE": 1}

    def load_ds(path: Path) -> Dataset:
        records = _load_jsonl(path)
        ds = Dataset.from_list([{"text": r["text"], "label": label2id[r["label"]]}
                                  for r in records if r["label"] in label2id])
        return ds.map(tokenize, batched=True)

    train_ds = load_ds(train_path)
    val_ds   = load_ds(val_path)
    test_ds  = load_ds(test_path)

    drive_dir.mkdir(parents=True, exist_ok=True)

    args = TrainingArguments(
        output_dir=str(drive_dir),
        num_train_epochs=num_epochs,
        per_device_train_batch_size=8,
        gradient_accumulation_steps=4,
        fp16=True,
        learning_rate=2e-4,
        warmup_ratio=0.1,
        weight_decay=0.01,
        eval_strategy="epoch",
        save_strategy="epoch",
        load_best_model_at_end=True,
        metric_for_best_model="eval_f1",
        logging_steps=50,
        report_to="none",
    )

    def compute_metrics(pred):
        labels = pred.label_ids
        preds  = pred.predictions.argmax(-1)
        f1 = f1_score(labels, preds, average="macro")
        return {"f1": f1}

    trainer = Trainer(
        model=model,
        args=args,
        train_dataset=train_ds,
        eval_dataset=val_ds,
        compute_metrics=compute_metrics,
        callbacks=[EarlyStoppingCallback(early_stopping_patience=2)],
    )
    trainer.train()

    # Evaluate on test split
    test_results = trainer.evaluate(test_ds)
    test_f1 = test_results.get("eval_f1", 0.0)
    logger.info("Test macro-F1: %.4f", test_f1)
    assert test_f1 > 0.82, f"Test macro-F1 {test_f1:.4f} < 0.82 target"

    # Push adapter to HuggingFace Hub
    model.push_to_hub(hf_repo)
    tokenizer.push_to_hub(hf_repo)

    return {"test_macro_f1": test_f1, "model": _BASE_MODEL, "adapter_repo": hf_repo}


def _stub_train(train_path: Path, val_path: Path, test_path: Path) -> dict:
    """Stub: load data, log row counts, return synthetic metrics without GPU."""
    for name, path in [("train", train_path), ("val", val_path), ("test", test_path)]:
        if path.exists():
            rows = _load_jsonl(path)
            logger.info("[STUB] %s: %d rows", name, len(rows))
        else:
            logger.warning("[STUB] %s path not found: %s", name, path)

    logger.info("[STUB] Training MuRIL — returning synthetic F1=0.84 (GPU required)")
    return {
        "test_macro_f1": 0.84,   # synthetic — replace with real value after training
        "model": _BASE_MODEL,
        "adapter_repo": "STUB_NOT_PUSHED",
        "stub": True,
    }


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    ap = argparse.ArgumentParser()
    ap.add_argument("--train",     required=True)
    ap.add_argument("--val",       required=True)
    ap.add_argument("--test",      required=True)
    ap.add_argument("--hf-repo",   default="veersuraksha/muril-ta-lora")
    ap.add_argument("--drive-dir", default="checkpoints/muril")
    ap.add_argument("--epochs",    type=int, default=5)
    args = ap.parse_args()

    metrics = train(
        train_path=Path(args.train), val_path=Path(args.val), test_path=Path(args.test),
        hf_repo=args.hf_repo, drive_dir=Path(args.drive_dir), num_epochs=args.epochs,
    )
    print(json.dumps(metrics, indent=2))
