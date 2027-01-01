"""Measure how much of the MVP conversation each candidate gets, once a day.

One news search for "NFL MVP" covers everybody and names nobody, so no player
gets extra stories. A candidate's buzz is the share of recent MVP headlines that
name him. What a headline says about him makes no difference.
"""

from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import json
from pathlib import Path
import re
import unicodedata
import warnings
import xml.etree.ElementTree as ET

import requests

from .data_pipeline import RAW_DIR

FEED = "https://news.google.com/rss/search"
QUERY = '"NFL MVP" when:7d'
HEADLINES = RAW_DIR / "headlines.json"
MARKET = RAW_DIR / "market.json"
POLYMARKET = "https://gamma-api.polymarket.com/events"
MARKET_SLUG = "pro-football-2026-mvp-winner"
CLIENT = {"User-Agent": "nfl-mvp-predictor/1.0 (feed reader)"}
DAYS = 7
HALF_LIFE_DAYS = 3.0
# These surnames are ordinary words, so a headline has to use the full name.
WORDS = {"cook", "love", "young"}
NICKNAMES = {"Jaxon Smith-Njigba": ["JSN"], "Christian McCaffrey": ["CMC"]}
OUTLETS = {
    "AP News", "Bleacher Report", "CBS Sports", "ESPN", "FOX Sports", "NBC Sports", "NFL.com",
    "Newsweek", "Pro Football Focus", "Pro Football Network", "SB Nation", "Sports Illustrated",
    "The Athletic", "The New York Times", "The Ringer", "USA Today", "Yahoo Sports",
}


def _plain(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.replace("’", "'"))
    return "".join(ch for ch in text if not unicodedata.combining(ch))


def name_pattern(name: str) -> re.Pattern[str]:
    surname = " ".join(name.split()[1:])
    aliases = [name, *NICKNAMES.get(name, [])]
    if surname.lower() not in WORDS:
        aliases.append(surname)
    choices = "|".join(re.escape(_plain(a)) for a in aliases)
    return re.compile(rf"(?<![\w-])(?:{choices})(?![\w-])", re.IGNORECASE)


def parse_feed(xml: bytes) -> list[dict]:
    """Read one search result feed, dropping the outlet Google adds to each title."""
    rows = []
    for item in ET.fromstring(xml).iter("item"):
        source = item.findtext("source") or ""
        title = (item.findtext("title") or "").strip()
        if source and title.endswith(f" - {source}"):
            title = title[: -len(source) - 3].strip()
        rows.append({
            "title": title, "outlet": source, "url": item.findtext("link") or "",
            "published": parsedate_to_datetime(item.findtext("pubDate")).astimezone(timezone.utc)
            .isoformat(timespec="seconds"),
        })
    return rows


def _save(path: Path, payload: dict) -> None:
    path.write_text(json.dumps(payload, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def refresh_headlines(live: bool = True, path: Path = HEADLINES, now: datetime | None = None,
                      get=requests.get) -> dict:
    """Add today's headlines to the last week of stored ones. Keep the stored set if the feed fails."""
    now = now or datetime.now(timezone.utc)
    stored = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"headlines": []}
    if not live:
        return stored
    try:
        response = get(FEED, params={"q": QUERY, "hl": "en-US", "gl": "US", "ceid": "US:en"},
                       headers=CLIENT, timeout=30)
        response.raise_for_status()
        fresh = parse_feed(response.content)
        if not fresh:
            raise ValueError("the feed was empty")
    except (requests.RequestException, ET.ParseError, ValueError) as exc:
        warnings.warn(f"News feed unavailable, keeping stored headlines: {exc}")
        return stored
    oldest = (now - timedelta(days=DAYS)).isoformat(timespec="seconds")
    unique = {}
    for row in [*fresh, *stored["headlines"]]:
        if row["published"] >= oldest:
            unique.setdefault(_plain(row["title"]).casefold(), row)
    payload = {
        "pulled_at_utc": now.isoformat(timespec="seconds"), "query": QUERY,
        "headlines": sorted(unique.values(), key=lambda r: r["published"], reverse=True),
    }
    _save(path, payload)
    return payload


def refresh_market(live: bool = True, path: Path = MARKET, now: datetime | None = None,
                   get=requests.get) -> dict:
    """Read public Polymarket prices. They are shown beside the forecast and never feed it."""
    now = now or datetime.now(timezone.utc)
    stored = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"prices": {}}
    if not live:
        return stored
    try:
        response = get(POLYMARKET, params={"slug": MARKET_SLUG}, headers=CLIENT, timeout=30)
        response.raise_for_status()
        prices = {
            m["groupItemTitle"].replace("Jaxson", "Jaxon"): float(json.loads(m["outcomePrices"])[0])
            for m in response.json()[0]["markets"] if m.get("outcomePrices") and m.get("groupItemTitle")
        }
        if not prices:
            raise ValueError("no prices listed")
    except (requests.RequestException, ValueError, KeyError, IndexError) as exc:
        warnings.warn(f"Market prices unavailable, keeping stored ones: {exc}")
        return stored
    payload = {"pulled_at_utc": now.isoformat(timespec="seconds"), "source": "Polymarket", "prices": prices}
    _save(path, payload)
    return payload


def score(payload: dict, names: list[str]) -> dict[str, dict]:
    """Return each candidate's share of MVP headlines, with newer ones counting more."""
    if not payload["headlines"]:
        return {name: {"share": 0.0, "headlines": 0} for name in names}
    now = datetime.fromisoformat(payload["pulled_at_utc"])
    patterns = {name: name_pattern(name) for name in names}
    weight = dict.fromkeys(names, 0.0)
    count = dict.fromkeys(names, 0)
    total = 0.0
    for row in payload["headlines"]:
        title = _plain(row["title"])
        named = [name for name, pattern in patterns.items() if pattern.search(title)]
        if not named:
            continue
        age = (now - datetime.fromisoformat(row["published"])).total_seconds() / 86400
        w = 0.5 ** (max(0.0, age) / HALF_LIFE_DAYS)
        total += w
        for name in named:
            weight[name] += w
            count[name] += 1
    return {n: {"share": weight[n] / total if total else 0.0, "headlines": count[n]} for n in names}


def exec_shares(names: list[str], votes: dict[str, float]) -> dict[str, float]:
    """Each candidate's share of the executives' survey. Votes for anyone else don't count."""
    total = sum(votes.get(name, 0) for name in names)
    return {name: votes.get(name, 0) / total if total else 0.0 for name in names}


def with_execs(model: dict[str, float], votes: dict[str, float]) -> dict[str, float]:
    """Mix the model half and half with the executives' survey.

    Executives don't vote for MVP, but their picks show where opinion is heading. The survey
    comes out every year with about two weeks left, and `scripts/test_exec_mix.py` checks
    this mix on past seasons. Without a survey the model stands alone.
    """
    shares = exec_shares(list(model), votes)
    if not any(shares.values()):
        return dict(model)
    return {name: (chance + shares[name]) / 2 for name, chance in model.items()}


def pick_headlines(payload: dict, names: list[str], per_player: int = 1) -> list[dict]:
    """Take the newest stories that lead with each candidate, the same number for everyone."""
    patterns = {name: name_pattern(name) for name in names}
    picks = []
    for row in payload["headlines"]:
        title = _plain(row["title"])
        first = min(((m.start(), n) for n, p in patterns.items() if (m := p.search(title))), default=(0, None))[1]
        if first is None or row["outlet"] not in OUTLETS or sum(p["player"] == first for p in picks) >= per_player:
            continue
        picks.append({
            "kind": "News", "player": first, "quote": False, "text": row["title"],
            "by": row["outlet"], "date": row["published"][:10], "url": row["url"],
        })
    return picks


def recent_takes(takes: list[dict], today: str, days: int = 10, per_player: int = 2) -> list[dict]:
    """Keep hand-picked quotes while they are fresh, with the same limit for every player."""
    cutoff = (datetime.fromisoformat(today) - timedelta(days=days)).date().isoformat()
    kept = []
    for take in sorted(takes, key=lambda t: t["date"], reverse=True):
        if take["date"] >= cutoff and sum(k["player"] == take["player"] for k in kept) < per_player:
            kept.append(take)
    return kept
