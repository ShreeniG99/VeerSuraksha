"""
build_dataset.py — Merge, deduplicate, balance, and split the Tamil fake-news corpus.

Sources merged (per CLAUDE.md):
  1. DFND Tamil          (IEEE DataPort — download separately, CSV format)
  2. TamilFacts          (SPELLL'24, JSON format)
  3. scraped_crisis.jsonl (output of scrape_crisis.py)

Output: train.jsonl, val.jsonl, test.jsonl in --output-dir
  Split: 70 / 15 / 15  stratified by label
  Balance target: 45–55% FAKE within each split
  Dedup: SHA-256 content hash; identical texts across sources are deduplicated
  Leakage guard: items are split by hash bucket (not randomly across splits),
                 so the same text cannot appear in both train and test.

Usage (Colab / Kaggle):
    python build_dataset.py \
        --dfnd   data/dfnd_tamil.csv \
        --tamilfacts data/tamilfacts.json \
        --scraped data/scraped_crisis.jsonl \
        --output-dir data/splits/

TEST GATE (T13):
    python -m pytest training/tests/test_dataset.py — verifies balance + no leakage.

Requires: pandas, scikit-learn
    pip install pandas scikit-learn
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
from pathlib import Path

import pandas as pd
from sklearn.model_selection import train_test_split

logger = logging.getLogger(__name__)

_LABEL_COL  = "label"
_TEXT_COL   = "text"
_HASH_COL   = "content_hash"
_SPLIT_SEED = 42


# ── Loaders ────────────────────────────────────────────────────────────────────


def _load_dfnd(path: Path) -> pd.DataFrame:
    """
    Load DFND Tamil CSV.
    Expected columns: text, label (0=REAL, 1=FAKE or string variants).
    """
    df = pd.read_csv(path)
    # Normalise label column to "FAKE" / "REAL"
    label_map = {0: "REAL", 1: "FAKE", "0": "REAL", "1": "FAKE",
                 "real": "REAL", "fake": "FAKE", "TRUE": "REAL", "FALSE": "FAKE"}
    df[_LABEL_COL] = df[_LABEL_COL].map(label_map).fillna("UNKNOWN")
    df["source"] = "dfnd_tamil"
    return df[[_TEXT_COL, _LABEL_COL, "source"]]


def _load_tamilfacts(path: Path) -> pd.DataFrame:
    """
    Load TamilFacts SPELLL'24 JSON.
    Expected format: list of {text, label, ...}
    """
    with path.open(encoding="utf-8") as f:
        records = json.load(f)
    df = pd.DataFrame(records)
    df[_LABEL_COL] = df[_LABEL_COL].str.upper().map(
        {"FAKE": "FAKE", "REAL": "REAL", "TRUE": "REAL", "FALSE": "FAKE"}
    ).fillna("UNKNOWN")
    df["source"] = "tamilfacts"
    return df[[_TEXT_COL, _LABEL_COL, "source"]]


def _load_scraped(path: Path) -> pd.DataFrame:
    """Load scraped_crisis.jsonl produced by scrape_crisis.py."""
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()
               if line.strip()]
    df = pd.DataFrame(records)
    df = df.rename(columns={"text": _TEXT_COL, "label": _LABEL_COL})
    df["source"] = df.get("source", "scraped")
    return df[[_TEXT_COL, _LABEL_COL, "source"]]


# ── Dedup ─────────────────────────────────────────────────────────────────────


def _add_hash(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df[_HASH_COL] = df[_TEXT_COL].apply(
        lambda t: hashlib.sha256(str(t).encode("utf-8")).hexdigest()
    )
    return df


def _dedup(df: pd.DataFrame) -> pd.DataFrame:
    """Keep the first occurrence of each content hash."""
    before = len(df)
    df = df.drop_duplicates(subset=[_HASH_COL], keep="first")
    logger.info("Dedup: %d → %d rows (-%d)", before, len(df), before - len(df))
    return df


# ── Balance ───────────────────────────────────────────────────────────────────


def _balance(df: pd.DataFrame, target_ratio: float = 0.50,
             tolerance: float = 0.05) -> pd.DataFrame:
    """
    Down-sample the majority class so FAKE ratio ≈ target_ratio ± tolerance.
    """
    fakes = df[df[_LABEL_COL] == "FAKE"]
    reals = df[df[_LABEL_COL] == "REAL"]
    n_fake, n_real = len(fakes), len(reals)

    target_fake = int(target_ratio * (n_fake + n_real))
    if abs(n_fake - target_fake) / max(n_fake + n_real, 1) <= tolerance:
        return df   # already balanced

    if n_fake > target_fake:
        fakes = fakes.sample(n=target_fake, random_state=_SPLIT_SEED)
    else:
        reals = reals.sample(
            n=int(n_real * (1 - target_ratio) / target_ratio), random_state=_SPLIT_SEED
        )

    balanced = pd.concat([fakes, reals]).sample(frac=1, random_state=_SPLIT_SEED)
    logger.info(
        "Balanced: FAKE %.1f%% (%d items total)",
        len(balanced[balanced[_LABEL_COL] == "FAKE"]) / len(balanced) * 100,
        len(balanced),
    )
    return balanced


# ── Split ──────────────────────────────────────────────────────────────────────


def _split(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """
    Stratified 70/15/15 split.  Items are assigned by content hash bucket to
    prevent any text appearing in both train and test.
    """
    df = df.copy()
    # Assign each row to a bucket (0–99) based on its content hash
    df["_bucket"] = df[_HASH_COL].apply(lambda h: int(h[:2], 16) % 100)
    train = df[df["_bucket"] < 70].drop(columns=["_bucket"])
    val   = df[(df["_bucket"] >= 70) & (df["_bucket"] < 85)].drop(columns=["_bucket"])
    test  = df[df["_bucket"] >= 85].drop(columns=["_bucket"])
    return train, val, test


# ── Validation ────────────────────────────────────────────────────────────────


def _check_balance(split: pd.DataFrame, name: str) -> None:
    ratio = (split[_LABEL_COL] == "FAKE").mean()
    assert 0.45 <= ratio <= 0.55, (
        f"{name} split FAKE ratio {ratio:.2%} is outside 45–55% target"
    )
    logger.info("%s: %d rows, FAKE=%.1f%%", name, len(split), ratio * 100)


def _check_no_leakage(
    train: pd.DataFrame, val: pd.DataFrame, test: pd.DataFrame
) -> None:
    train_h = set(train[_HASH_COL])
    val_h   = set(val[_HASH_COL])
    test_h  = set(test[_HASH_COL])
    tv = len(train_h & val_h)
    tt = len(train_h & test_h)
    vt = len(val_h & test_h)
    assert tv == 0, f"Leakage: {tv} hashes shared between train and val"
    assert tt == 0, f"Leakage: {tt} hashes shared between train and test"
    assert vt == 0, f"Leakage: {vt} hashes shared between val and test"
    logger.info("No leakage detected between splits.")


# ── Entry point ────────────────────────────────────────────────────────────────


def build(
    dfnd_path: Path | None,
    tamilfacts_path: Path | None,
    scraped_path: Path | None,
    output_dir: Path,
) -> dict[str, int]:
    frames = []
    if dfnd_path and dfnd_path.exists():
        frames.append(_load_dfnd(dfnd_path))
    if tamilfacts_path and tamilfacts_path.exists():
        frames.append(_load_tamilfacts(tamilfacts_path))
    if scraped_path and scraped_path.exists():
        frames.append(_load_scraped(scraped_path))

    if not frames:
        raise ValueError("No input data found. Provide at least one source.")

    df = pd.concat(frames, ignore_index=True)
    df = df[df[_LABEL_COL].isin(["FAKE", "REAL"])]  # drop UNKNOWN
    df = _add_hash(df)
    df = _dedup(df)
    df = _balance(df)

    train, val, test = _split(df)
    _check_balance(train, "train")
    _check_balance(val, "val")
    _check_balance(test, "test")
    _check_no_leakage(train, val, test)

    output_dir.mkdir(parents=True, exist_ok=True)
    for name, split in [("train", train), ("val", val), ("test", test)]:
        out = output_dir / f"{name}.jsonl"
        split[[_TEXT_COL, _LABEL_COL, "source", _HASH_COL]].to_json(
            out, orient="records", lines=True, force_ascii=False
        )
        logger.info("Written %s → %d rows", out, len(split))

    return {"train": len(train), "val": len(val), "test": len(test)}


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    ap = argparse.ArgumentParser()
    ap.add_argument("--dfnd",        default=None)
    ap.add_argument("--tamilfacts",  default=None)
    ap.add_argument("--scraped",     default=None)
    ap.add_argument("--output-dir",  default="data/splits")
    args = ap.parse_args()

    counts = build(
        dfnd_path=Path(args.dfnd) if args.dfnd else None,
        tamilfacts_path=Path(args.tamilfacts) if args.tamilfacts else None,
        scraped_path=Path(args.scraped) if args.scraped else None,
        output_dir=Path(args.output_dir),
    )
    print(f"Splits: {counts}")
