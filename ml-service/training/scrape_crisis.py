"""
scrape_crisis.py — Crisis-related Tamil misinformation corpus scraper.

Sources (per CLAUDE.md):
  - Vishvas News Tamil   https://tamil.vishvasnews.com
  - Factly Tamil         https://tamil.factly.in
  - India Today Tamil    https://tamil.indiatoday.in/fact-check
  - Vikatan              https://www.vikatan.com (fact-check section)

Search keywords (per CLAUDE.md):
  கலவரம் (riot), வெள்ளம் (flood), தீவிரவாதம் (terrorism), அவசரநிலை (emergency)

Output: JSONL — {id, source, url, text, label, scraped_at}
  label: "FAKE" | "REAL" | "UNKNOWN" inferred from fact-check verdict language

Usage (Colab / Kaggle):
    pip install requests beautifulsoup4 tqdm
    python scrape_crisis.py --output data/scraped_crisis.jsonl --limit 500

STUB: _fetch_page() can be monkey-patched in tests for offline operation.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import re
import time
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

logger = logging.getLogger(__name__)

CRISIS_KEYWORDS = [
    "கலவரம்",      # riot
    "வெள்ளம்",     # flood
    "தீவிரவாதம்",  # terrorism
    "அவசரநிலை",    # emergency
    "போராட்டம்",   # protest
    "நெருக்கடி",   # crisis
]

SOURCES: list[dict] = [
    {
        "name": "vishvas_tamil",
        "base_url": "https://tamil.vishvasnews.com",
        "search_path": "/search?q={keyword}",
        "article_selector": "article.post",
        "text_selector": ".post-content p",
        "fake_signals": ["தவறான", "பொய்யான", "வதந்தி"],
        "real_signals": ["உண்மை", "சரியான"],
    },
    {
        "name": "factly_tamil",
        "base_url": "https://tamil.factly.in",
        "search_path": "/?s={keyword}",
        "article_selector": "article",
        "text_selector": ".entry-content p",
        "fake_signals": ["தவறான", "False", "Misleading"],
        "real_signals": ["True", "உண்மை"],
    },
    {
        "name": "india_today_tamil",
        "base_url": "https://tamil.indiatoday.in",
        "search_path": "/search?query={keyword}&section=fact-check",
        "article_selector": ".story-list__item",
        "text_selector": ".body-content p",
        "fake_signals": ["Fake", "False", "தவறான"],
        "real_signals": ["True", "உண்மை"],
    },
    {
        "name": "vikatan",
        "base_url": "https://www.vikatan.com",
        "search_path": "/search?q={keyword}&category=fact-check",
        "article_selector": ".article-card",
        "text_selector": ".article-body p",
        "fake_signals": ["வதந்தி", "தவறான", "பொய்யான"],
        "real_signals": ["உண்மை", "சரியான"],
    },
]


@dataclass
class ScrapedItem:
    id: str
    source: str
    url: str
    text: str
    label: str          # "FAKE" | "REAL" | "UNKNOWN"
    scraped_at: str


def _fetch_page(url: str, timeout: int = 10) -> str:
    """HTTP GET with 3-attempt retry. Swap in tests for offline operation."""
    import requests
    headers = {"User-Agent": "VeerSuraksha-Researcher/1.0 (academic)"}
    for attempt in range(3):
        try:
            resp = requests.get(url, headers=headers, timeout=timeout)
            resp.raise_for_status()
            return resp.text
        except Exception as exc:   # noqa: BLE001
            logger.warning("fetch attempt %d failed for %s: %s", attempt + 1, url, exc)
            time.sleep(2 ** attempt)
    return ""


def _infer_label(text: str, fake_signals: list[str], real_signals: list[str]) -> str:
    lower = text.lower()
    fake_hits = sum(1 for s in fake_signals if s.lower() in lower)
    real_hits = sum(1 for s in real_signals if s.lower() in lower)
    if fake_hits > real_hits:
        return "FAKE"
    if real_hits > fake_hits:
        return "REAL"
    return "UNKNOWN"


def _make_id(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest()[:16]


def scrape_source(source: dict, limit: int = 500) -> Iterator[ScrapedItem]:
    """Yield ScrapedItems from one source, up to *limit* total."""
    from bs4 import BeautifulSoup  # noqa: PLC0415

    count = 0
    for keyword in CRISIS_KEYWORDS:
        if count >= limit:
            break
        search_url = source["base_url"] + source["search_path"].format(keyword=keyword)
        html = _fetch_page(search_url)
        if not html:
            continue

        soup = BeautifulSoup(html, "html.parser")
        for article in soup.select(source["article_selector"]):
            if count >= limit:
                break
            link = article.find("a", href=True)
            url = (link["href"] if link else "") or ""
            if not url.startswith("http"):
                url = source["base_url"] + url
            paragraphs = article.select(source["text_selector"])
            text = re.sub(r"\s+", " ",
                          " ".join(p.get_text(strip=True) for p in paragraphs)).strip()
            if len(text) < 50:
                continue
            label = _infer_label(text, source["fake_signals"], source["real_signals"])
            yield ScrapedItem(
                id=_make_id(url), source=source["name"], url=url,
                text=text, label=label,
                scraped_at=datetime.now(timezone.utc).isoformat(),
            )
            count += 1
        time.sleep(1.0)


def scrape_all(output_path: Path, limit_per_source: int = 500) -> int:
    seen: set[str] = set()
    total = 0
    with output_path.open("w", encoding="utf-8") as fout:
        for source in SOURCES:
            logger.info("Scraping %s", source["name"])
            for item in scrape_source(source, limit=limit_per_source):
                if item.id in seen:
                    continue
                seen.add(item.id)
                fout.write(json.dumps(asdict(item), ensure_ascii=False) + "\n")
                total += 1
    logger.info("%d unique items → %s", total, output_path)
    return total


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    ap = argparse.ArgumentParser()
    ap.add_argument("--output", default="data/scraped_crisis.jsonl")
    ap.add_argument("--limit", type=int, default=500)
    args = ap.parse_args()
    p = Path(args.output)
    p.parent.mkdir(parents=True, exist_ok=True)
    print(f"Done. {scrape_all(p, args.limit)} items → {p}")
