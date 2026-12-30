"""Media narrative scoring for NFL MVP candidates.

Reads weekly per-candidate headlines/excerpts (``data/raw/headlines_<season>_w<week>.json``)
plus, when present, live X posts (``data/raw/x_posts_<season>_w<week>.json``) and writes
one cached score per candidate to ``data/processed/narrative_scores.json`` (see
``docs/SCHEMA.md``).

Two modes:

* ``heuristic`` (default) - a fast, deterministic rubric. Weighted keyword/phrase
  lexicons are matched against each article (once per article per cue, recency
  weighted) along three dimensions: ``momentum`` (-1..1), ``signature_wins`` (0..1)
  and ``mvp_chatter`` (0..1). Those plus a coverage-volume term are blended and
  passed through a logistic calibration to give the final 0..1 ``score``.
* ``llm`` - asks ``claude -p`` for structured JSON scores. Any failure (CLI missing,
  timeout, non-zero exit, unparseable/invalid JSON, missing candidates) falls back to
  the heuristic rubric automatically, per candidate where possible.

Either way the news score is then blended with a candidate-specific X signal
(engagement-weighted sentiment, explicit MVP endorsements and engagement buzz; see
``score_candidate_x``). The X file is optional: if it is missing the output is the
news-only score. Each entry records ``news_count`` and ``x_post_count``.

Usage::

    python -m src.narrative                      # heuristic, real Week 17 file
    python -m src.narrative --mode llm           # Claude scoring w/ fallback
    python -m src.narrative --no-x               # headlines only
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = REPO_ROOT / "data" / "raw" / "headlines_2026_w17.json"
DEFAULT_OUTPUT = REPO_ROOT / "data" / "processed" / "narrative_scores.json"
DEFAULT_MODEL = "claude-opus-5-5"
HEURISTIC_METHOD = "heuristic"
FALLBACK_METHOD = "heuristic_fallback"

SCORE_FIELDS = ("score", "momentum", "signature_wins", "mvp_chatter")


# --------------------------------------------------------------------------- #
# Rubric lexicons
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class Cue:
    """A weighted phrase pattern. ``label`` is a noun phrase used in summaries."""

    pattern: str
    weight: float
    label: str
    exclude: str | None = None  # skip the cue when this also matches (e.g. negation)

    @property
    def regex(self) -> re.Pattern[str]:
        return _compile(self.pattern)

    def matches(self, text: str) -> bool:
        if not self.regex.search(text):
            return False
        return not (self.exclude and _compile(self.exclude).search(text))


_REGEX_CACHE: dict[str, re.Pattern[str]] = {}


def _compile(pattern: str) -> re.Pattern[str]:
    if pattern not in _REGEX_CACHE:
        _REGEX_CACHE[pattern] = re.compile(pattern, re.IGNORECASE)
    return _REGEX_CACHE[pattern]


MOMENTUM_CUES: tuple[Cue, ...] = (
    # positive
    Cue(r"\bcomeback wins?\b", 0.35, "a run of comeback wins"),
    Cue(r"\b(?:three|four|five) straight\b", 0.25, "a winning streak"),
    Cue(r"\bright back in\b|\bback in the (?:mvp )?race\b", 0.30, "a return to the MVP race"),
    Cue(
        r"\bclimbs?\b|\bclimbing\b|\bsurg(?:e|es|ing)\b|\brising\b",
        0.25,
        "a late climb",
        exclude=r"\blimits? (?:his |the )?(?:mvp )?surge\b",
    ),
    Cue(r"\bgame-winning\b", 0.25, "a game-winning TD"),
    Cue(r"\bclutch\b|\bheroics\b", 0.20, "clutch fourth-quarter play"),
    Cue(r"\bvocal (?:national )?case\b|\bbelieves\b.{0,60}\bmvp\b", 0.20, "national pundit endorsements"),
    Cue(r"\bqb-only\b", 0.20, "growing voter fatigue with QB-only MVPs"),
    Cue(r"\bdominan(?:ce|t)\b", 0.15, "week-to-week dominance"),
    Cue(r"\bnot evaporated\b|\bstill holding\b|\bremains? the (?:overwhelming )?favorite\b", 0.25, "a lead that has held"),
    # negative
    Cue(r"\bstinker\b", -0.35, "a Week 16 stinker"),
    Cue(r"\bloosens\b|\bdwindling\b|\btrimmed\b|\bdropped\b|\bslipping\b|\bfalls\b", -0.20, "a shrinking lead"),
    Cue(r"\bloss(?:es)? to\b|\bin a \d+-\d+ loss\b", -0.20, "a recent loss"),
    Cue(r"\bdip\b|\bslump\b|\bcooled\b", -0.20, "a late-season dip"),
    Cue(r"\binjur(?:y|ies|ed)\b|\bankle\b|\bmissed game\b", -0.25, "injury concerns"),
    Cue(r"\brest\b", -0.10, "possible rest days"),
    Cue(r"\blimits? (?:his |the )?(?:mvp )?surge\b", -0.45, "a capped late surge"),
    Cue(r"\bovershadowed\b", -0.20, "being overshadowed"),
    Cue(r"\bcaps? (?:his )?ceiling\b|\bknocks?\b", -0.10, "lingering knocks"),
    Cue(r"\b(?:two|three|\d+) ints?\b", -0.10, "turnover concerns"),
    Cue(r"\bfalling short\b", -0.10, "an OPOY-consolation risk"),
)

SIGNATURE_CUES: tuple[Cue, ...] = (
    Cue(r"\bsignature wins?\b", 0.35, "signature wins"),
    Cue(r"\bgame-winning\b", 0.30, "a game-winning TD"),
    Cue(r"\bcomeback wins?\b", 0.30, "a run of comeback wins"),
    Cue(r"\bwins? (?:at|vs\.?|over)\b|\bwin over\b", 0.20, "marquee wins"),
    Cue(r"\b\d+-win\b", 0.15, "wins over playoff teams"),
    Cue(r"\bchristmas day\b|\bprimetime\b|\b(?:sunday|monday|thursday) night\b", 0.15, "a primetime showcase"),
    Cue(r"\bfourth-quarter\b|\bclutch\b", 0.15, "clutch fourth-quarter play"),
    Cue(r"\bno\. 1 seed\b|\btop seed\b", 0.20, "a No. 1 seed chase"),
    Cue(r"\bcontender\b", 0.10, "a contender's record"),
    Cue(r"\bloss(?:es)? to\b|\bin a \d+-\d+ loss\b", -0.20, "a recent loss"),
    Cue(r"\bstinker\b", -0.10, "a Week 16 stinker"),
    Cue(r"\black of signature\b", -0.30, "no signature late-season win"),
    Cue(r"\bteam record\b", -0.10, "a middling team record"),
)

CHATTER_CUES: tuple[Cue, ...] = (
    Cue(r"\bis the (?:nfl )?mvp\b|\bbelieves\b.{0,60}\bmvp\b", 0.25, "national pundit endorsements"),
    Cue(r"\bfavorite\b|\bholding off\b", 0.20, "front-runner status"),
    Cue(r"\bodds-on\b|\boverwhelming favorite\b|\bremains no\. 1\b", 0.25, "front-runner status"),
    Cue(r"\bno\. 1 in\b|\btop-3\b|\bepa\b", 0.10, "elite efficiency metrics"),
    Cue(r"\bpath to mvp\b|\bfirst wr mvp\b|\bmaking him the first\b", 0.20, "a first-WR MVP case"),
    Cue(r"\btop 5\b|\btop-five\b|\bmvp race\b|\bmvp tracker\b", 0.12, "top-five tracker placement"),
    Cue(r"\bodds\b|(?<![\w,])[-+]\d{3,4}\b", 0.10, "betting-market attention"),
    Cue(r"\b2,000\b|\brecord\b|\bfirst player since\b|\bleads (?:the )?nfl\b", 0.12, "historic statistical production"),
    Cue(r"\bperiphery\b|\blongshot\b|\boutside top-tier\b|\bcooled mvp chatter\b", -0.30, "fringe-candidate status"),
    Cue(r"\bovershadowed\b|\bvote-splitting\b", -0.20, "vote-splitting and being overshadowed"),
    Cue(r"\bopoy\b", -0.05, "an OPOY-consolation risk"),
)

MVP_MENTION = Cue(r"\bmvp\b", 0.06, "MVP mentions")
MVP_MENTION_CAP = 0.30

# Blend weights for the pre-calibration composite and the logistic calibration.
BLEND = {"mvp_chatter": 0.40, "signature_wins": 0.25, "momentum": 0.20, "coverage": 0.15}
CALIBRATION_SLOPE = 7.0
CALIBRATION_MIDPOINT = 0.48
RECENCY_HALF_LIFE_DAYS = 7.0


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def _parse_date(value: Any) -> date | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()
    except ValueError:
        return None


def _recency_weight(article_date: date | None, reference: date | None) -> float:
    if article_date is None or reference is None:
        return 1.0
    age = max(0, (reference - article_date).days)
    return 0.5 ** (age / RECENCY_HALF_LIFE_DAYS)


def _article_text(article: dict[str, Any]) -> str:
    return f"{article.get('headline', '')} {article.get('excerpt', '')}".strip()


def group_articles(payload: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Group articles by candidate, preserving first-seen candidate order."""
    grouped: dict[str, list[dict[str, Any]]] = {}
    for article in payload.get("articles", []):
        name = (article.get("candidate") or "").strip()
        if not name:
            continue
        grouped.setdefault(name, []).append(article)
    return grouped


def _unique_sources(articles: Iterable[dict[str, Any]]) -> list[str]:
    seen: list[str] = []
    for a in articles:
        src = (a.get("source") or "").strip()
        if src and src not in seen:
            seen.append(src)
    return seen


# --------------------------------------------------------------------------- #
# Heuristic rubric
# --------------------------------------------------------------------------- #
def _score_dimension(
    texts: list[tuple[str, float]], cues: Iterable[Cue]
) -> tuple[float, dict[str, float]]:
    """Sum recency-weighted cue weights (each cue counted once per article).

    Returns the raw total and a ``label -> contribution`` map for summaries.
    """
    total = 0.0
    hits: dict[str, float] = {}
    for text, w in texts:
        for cue in cues:
            if cue.matches(text):
                contribution = cue.weight * w
                total += contribution
                hits[cue.label] = hits.get(cue.label, 0.0) + contribution
    return total, hits


def _trend_label(momentum: float) -> str:
    if momentum >= 0.35:
        return "Surging"
    if momentum >= 0.10:
        return "Rising"
    if momentum > -0.10:
        return "Steady"
    if momentum > -0.55:
        return "Slipping"
    return "Fading"


def _join(items: list[str]) -> str:
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def build_summary(momentum: float, cue_hits: dict[str, float]) -> str:
    """One concise sentence from the strongest positive and negative cues."""
    positives = sorted((v, k) for k, v in cue_hits.items() if v > 0)[::-1]
    negatives = sorted((v, k) for k, v in cue_hits.items() if v < 0)
    pos = [k for _, k in positives[:2]]
    neg = [k for _, k in negatives[:1]]
    trend = _trend_label(momentum)
    verb = "drive" if len(pos) > 1 else "drives"
    if pos and neg:
        body = f"{_join(pos)} {verb} the case, tempered by {neg[0]}"
    elif pos:
        body = f"{_join(pos)} {verb} the case"
    elif neg:
        body = f"coverage is dominated by {neg[0]}"
    else:
        body = "little distinguishing MVP coverage this week"
    return f"{trend} narrative: {body}."


def score_candidate_heuristic(
    articles: list[dict[str, Any]], reference_date: date | None = None
) -> dict[str, Any]:
    """Deterministic rubric score for one candidate's articles."""
    texts = [
        (_article_text(a), _recency_weight(_parse_date(a.get("date")), reference_date))
        for a in articles
    ]
    texts = [(t, w) for t, w in texts if t]

    mom_raw, mom_hits = _score_dimension(texts, MOMENTUM_CUES)
    sig_raw, sig_hits = _score_dimension(texts, SIGNATURE_CUES)
    chat_raw, chat_hits = _score_dimension(texts, CHATTER_CUES)
    mention_total = sum(
        len(MVP_MENTION.regex.findall(t)) * MVP_MENTION.weight * w for t, w in texts
    )
    chat_raw += min(MVP_MENTION_CAP, mention_total)

    momentum = math.tanh(mom_raw)
    signature_wins = _sigmoid(2.2 * sig_raw - 0.8)
    mvp_chatter = _sigmoid(2.0 * chat_raw - 1.2)
    coverage = 1.0 - math.exp(-len(texts) / 2.0)

    composite = (
        BLEND["mvp_chatter"] * mvp_chatter
        + BLEND["signature_wins"] * signature_wins
        + BLEND["momentum"] * (momentum + 1.0) / 2.0
        + BLEND["coverage"] * coverage
    )
    score = _sigmoid(CALIBRATION_SLOPE * (composite - CALIBRATION_MIDPOINT))

    cue_hits: dict[str, float] = {}
    for hits in (mom_hits, sig_hits, chat_hits):
        for label, v in hits.items():
            cue_hits[label] = cue_hits.get(label, 0.0) + v

    return {
        "score": round(_clamp(score, 0.0, 1.0), 3),
        "momentum": round(_clamp(momentum, -1.0, 1.0), 3),
        "signature_wins": round(_clamp(signature_wins, 0.0, 1.0), 3),
        "mvp_chatter": round(_clamp(mvp_chatter, 0.0, 1.0), 3),
        "summary": build_summary(momentum, cue_hits),
        "sources": _unique_sources(articles),
    }


def score_heuristic(payload: dict[str, Any]) -> dict[str, dict[str, Any]]:
    reference = _parse_date(payload.get("pulled_at_utc"))
    return {
        name: score_candidate_heuristic(arts, reference)
        for name, arts in group_articles(payload).items()
    }


# --------------------------------------------------------------------------- #
# X (Twitter) social signal
# --------------------------------------------------------------------------- #
# X posts are short, noisy and frequently name several candidates at once ("1.
# Purdy 2. Burrow 3. JSN"). To keep the signal candidate-specific:
#   * cues are matched only in a text window around each mention of *this*
#     candidate (``X_WINDOW_BEFORE``/``X_WINDOW_AFTER`` chars);
#   * a post's engagement is split evenly across every candidate it names
#     (``focus``), so one viral multi-player post doesn't inflate everyone, and
#     posts with no MVP angle near the candidate's name earn reduced buzz;
#   * ``#<alias>4MVP`` hashtags only count for the candidate they name.
# Each post's weight is ``recency * focus * (1 + log1p(engagement))``.

X_ALIASES: dict[str, tuple[str, ...]] = {
    "Jaxon Smith-Njigba": ("Jaxon Smith-Njigba", "Jaxson Smith-Njigba", "Smith-Njigba", "JSN", "Jaxon"),
    "Brock Purdy": ("Brock Purdy", "Purdy"),
    "Josh Allen": ("Josh Allen", "Allen"),
    "Jahmyr Gibbs": ("Jahmyr Gibbs", "Gibbs"),
    "Joe Burrow": ("Joe Burrow", "Burrow", "JB9"),
    "Jared Goff": ("Jared Goff", "Goff"),
    "Dak Prescott": ("Dak Prescott", "Prescott", "Dak"),
    "Jordan Love": ("Jordan Love",),  # bare "love" is far too common a word
    "Caleb Williams": ("Caleb Williams", "Caleb"),
    "Bryce Young": ("Bryce Young", "Bryce"),
}

_X_NEG_MVP = (
    r"\b(?:shouldn'?t|should not|can'?t|cannot|won'?t|isn'?t|not|never|no way|doesn'?t)\b"
    r"[^.!?\n]{0,30}\bmvp\b|\blost the mvp\b|\bain'?t mvp\b"
)

X_POSITIVE_CUES: tuple[Cue, ...] = (
    Cue(
        r"\b(?:is|=|for|4|be|deserves?|lock (?:to win|for)|win(?:s|ning)?)\W+(?:the\W+)?"
        r"(?:nfl'?s?\W+|league\W+)?mvp\b|\bmvp\W+(?:caliber|candidate)\b",
        0.45,
        "fans making his MVP case",
        exclude=_X_NEG_MVP,
    ),
    Cue(r"\bfront ?runner\b|\block\b|\btop (?:3|three|contender)\b|\bblatant top\b", 0.30, "front-runner talk"),
    Cue(r"\bhistoric\b|\brecord\b|\biconic\b|\bballing\b|\belite\b|\bbetter than\b|\bgoat\b|\bspectacular\b",
        0.20, "fans touting historic production"),
    Cue(r"\bmvp,? mvp\b|\bchant", 0.30, "MVP chants"),
    Cue(r"\bback in the race\b|\bgaining ground\b|\bred hot\b", 0.25, "a late surge on X"),
)

X_NEGATIVE_CUES: tuple[Cue, ...] = (
    Cue(_X_NEG_MVP, -0.45, "fan pushback on his MVP case"),
    Cue(r"\bmerchant\b|\bfraud\w*\b|\boverrat\w*\b|\bovervaluation\b|\bundeserving\b|\batrocious\b|\bfarce\b",
        -0.30, "skeptics calling him overrated"),
    Cue(r"\bplummet\w*\b|\bbad game\b|\bstinker\b", -0.25, "a slide in the betting market"),
    Cue(r"\bopoy\b", -0.10, "OPOY-consolation talk"),
)

X_WINDOW_BEFORE = 40
X_WINDOW_AFTER = 90
X_RECENCY_HALF_LIFE_DAYS = 3.5
X_ENGAGEMENT_REF = 2000.0  # attributed engagement that saturates the buzz term
X_VOLUME_SCALE = 10.0  # posts needed for ~63% of full volume credit
X_UNNAMED_FOCUS = 0.25  # focus multiplier when the post never names the candidate
X_OFF_TOPIC_RELEVANCE = 0.4  # engagement credit for posts with no MVP angle near the name
# Weight of the X composite in the final narrative score (news gets the rest).
X_WEIGHT = 0.25
X_MOMENTUM_WEIGHT = 0.25
X_CHATTER_WEIGHT = 0.30
X_COMPOSITE = {"mvp_chatter": 0.45, "sentiment": 0.30, "buzz": 0.25}


def default_x_path(headlines_path: Path) -> Path:
    """``.../headlines_2026_w17.json`` -> ``.../x_posts_2026_w17.json``."""
    p = Path(headlines_path)
    return p.with_name(p.name.replace("headlines_", "x_posts_", 1))


def load_x_posts(path: Path | None) -> dict[str, Any] | None:
    """Load an X posts snapshot; ``None`` when the path is unset or missing."""
    if path is None or not Path(path).is_file():
        return None
    with Path(path).open(encoding="utf-8") as fh:
        payload = json.load(fh)
    if not isinstance(payload, dict) or not isinstance(payload.get("candidates"), dict):
        raise ValueError(f"{path}: expected an object with a 'candidates' mapping")
    return payload


def group_x_posts(x_payload: dict[str, Any] | None) -> dict[str, list[dict[str, Any]]]:
    """Candidate -> list of posts (candidates whose pull errored get ``[]``)."""
    if not x_payload:
        return {}
    grouped: dict[str, list[dict[str, Any]]] = {}
    for name, block in x_payload.get("candidates", {}).items():
        posts = block.get("posts") if isinstance(block, dict) else None
        grouped[name.strip()] = [p for p in (posts or []) if isinstance(p, dict)]
    return grouped


def candidate_aliases(name: str) -> tuple[str, ...]:
    if name in X_ALIASES:
        return X_ALIASES[name]
    parts = name.split()
    return (name, parts[-1]) if len(parts) > 1 else (name,)


def _alias_pattern(name: str) -> str:
    alts = sorted(candidate_aliases(name), key=len, reverse=True)
    return r"(?<![\w-])(?:" + "|".join(re.escape(a) for a in alts) + r")(?![\w-])"


def _hashtag_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _own_hashtag(text: str, name: str) -> bool:
    """True when the post carries a ``#<alias>4MVP`` tag naming this candidate."""
    keys = {_hashtag_key(a) for a in candidate_aliases(name)}
    return any(_hashtag_key(tag) in keys for tag in re.findall(r"#(\w+?)4mvp\b", text, re.IGNORECASE))


def _parse_datetime(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _x_recency_weight(created: datetime | None, reference: datetime | None) -> float:
    if created is None or reference is None:
        return 1.0
    age_days = max(0.0, (reference - created).total_seconds() / 86400.0)
    return 0.5 ** (age_days / X_RECENCY_HALF_LIFE_DAYS)


def post_engagement(post: dict[str, Any]) -> float:
    """Reposts/quotes spread a post further than likes/replies, so weight them up."""

    def n(key: str) -> float:
        try:
            return max(0.0, float(post.get(key) or 0))
        except (TypeError, ValueError):
            return 0.0

    return n("likes") + 2.0 * n("reposts") + n("replies") + 1.5 * n("quotes")


def mention_window(text: str, name: str, all_names: Iterable[str]) -> tuple[str, float]:
    """Text around this candidate's mentions, and the post's focus share.

    Focus is ``1/k`` where ``k`` counts distinct candidates named in the post
    (by alias or ``#<alias>4MVP`` tag, always including this one). If this
    candidate isn't named at all (name only in an image/quote, typo) the whole
    post is used but focus is scaled by ``X_UNNAMED_FOCUS``.
    """
    regex = _compile(_alias_pattern(name))
    spans = [m.span() for m in regex.finditer(text)]
    if spans:
        window = " … ".join(
            text[max(0, s - X_WINDOW_BEFORE) : e + X_WINDOW_AFTER] for s, e in spans
        )
    else:
        window = text
    others = sum(
        1 for other in all_names
        if other != name
        and (_compile(_alias_pattern(other)).search(text) or _own_hashtag(text, other))
    )
    focus = 1.0 / (1 + others)
    if not spans and not _own_hashtag(text, name):
        focus *= X_UNNAMED_FOCUS
    return window, focus


def score_candidate_x(
    name: str,
    posts: list[dict[str, Any]],
    all_names: Iterable[str] = (),
    reference: datetime | None = None,
) -> dict[str, Any]:
    """Candidate-specific X signal: sentiment, MVP chatter, engagement buzz."""
    all_names = tuple(all_names)
    weight_sum = sent_sum = chat_sum = attributed = raw_engagement = 0.0
    hits: dict[str, float] = {}
    for post in posts:
        text = str(post.get("text") or "")
        if not text.strip():
            continue
        window, focus = mention_window(text, name, all_names)
        eng = post_engagement(post)
        raw_engagement += eng
        w = _x_recency_weight(_parse_datetime(post.get("created_at")), reference) * focus * (1.0 + math.log1p(eng))

        stance = 0.0
        endorsed = False
        for cue in (*X_POSITIVE_CUES, *X_NEGATIVE_CUES):
            if cue.matches(window):
                stance += cue.weight
                hits[cue.label] = hits.get(cue.label, 0.0) + cue.weight * w
                endorsed = endorsed or cue is X_POSITIVE_CUES[0]
        if _own_hashtag(text, name):
            stance += 0.40
            endorsed = True
            hits["an organized #4MVP campaign"] = hits.get("an organized #4MVP campaign", 0.0) + 0.40 * w

        if endorsed:
            chatter = 1.0
        elif MVP_MENTION.regex.search(window):
            chatter = 0.35
        else:
            chatter = 0.0

        attributed += eng * focus * (1.0 if chatter or stance else X_OFF_TOPIC_RELEVANCE)
        weight_sum += w
        sent_sum += w * math.tanh(stance)
        chat_sum += w * chatter

    n_posts = sum(1 for p in posts if str(p.get("text") or "").strip())
    sentiment = sent_sum / weight_sum if weight_sum else 0.0
    mvp_chatter = chat_sum / weight_sum if weight_sum else 0.0
    volume = 1.0 - math.exp(-n_posts / X_VOLUME_SCALE)
    buzz = volume * _clamp(math.log1p(attributed) / math.log1p(X_ENGAGEMENT_REF), 0.0, 1.0)
    x_score = (
        X_COMPOSITE["mvp_chatter"] * mvp_chatter
        + X_COMPOSITE["sentiment"] * (sentiment + 1.0) / 2.0
        + X_COMPOSITE["buzz"] * buzz
    )
    return {
        "x_post_count": n_posts,
        "x_engagement": int(round(raw_engagement)),
        "x_sentiment": round(_clamp(sentiment, -1.0, 1.0), 3),
        "x_mvp_chatter": round(_clamp(mvp_chatter, 0.0, 1.0), 3),
        "x_buzz": round(buzz, 3),
        "x_score": round(_clamp(x_score, 0.0, 1.0), 3),
        "_hits": hits,
    }


def score_x(x_payload: dict[str, Any] | None) -> dict[str, dict[str, Any]]:
    grouped = group_x_posts(x_payload)
    reference = _parse_datetime((x_payload or {}).get("pulled_at_utc"))
    names = tuple(grouped)
    return {name: score_candidate_x(name, posts, names, reference) for name, posts in grouped.items()}


def _x_tone(sentiment: float) -> str:
    if sentiment >= 0.25:
        return "bullish"
    if sentiment >= 0.05:
        return "warm"
    if sentiment > -0.05:
        return "mixed"
    return "skeptical"


def _compact_count(n: int) -> str:
    return f"{n / 1000:.1f}K" if n >= 1000 else str(n)


def x_clause(signal: dict[str, Any]) -> str:
    """Short clause describing X chatter, e.g. 'X chatter is warm across 25 posts'."""
    n = signal["x_post_count"]
    clause = (
        f"X chatter is {_x_tone(signal['x_sentiment'])} across {n} post{'s' if n != 1 else ''} "
        f"({_compact_count(signal['x_engagement'])} engagements)"
    )
    hits = signal.get("_hits") or {}
    if hits:
        label, value = max(hits.items(), key=lambda kv: abs(kv[1]))
        if value:
            clause += f", led by {label}"
    return clause


def blend_with_x(
    news_entry: dict[str, Any], news_count: int, x_signal: dict[str, Any] | None
) -> dict[str, Any]:
    """Fold a candidate's X signal into their news-based narrative entry.

    With no X posts the news entry passes through unchanged (plus counts).
    """
    out = dict(news_entry)
    out["news_score"] = news_entry["score"]
    out["news_count"] = news_count
    if not x_signal or not x_signal["x_post_count"]:
        out["x_post_count"] = 0
        return out

    out["score"] = round(_clamp((1 - X_WEIGHT) * news_entry["score"] + X_WEIGHT * x_signal["x_score"], 0.0, 1.0), 3)
    out["momentum"] = round(_clamp(
        (1 - X_MOMENTUM_WEIGHT) * news_entry["momentum"] + X_MOMENTUM_WEIGHT * x_signal["x_sentiment"], -1.0, 1.0
    ), 3)
    out["mvp_chatter"] = round(_clamp(
        (1 - X_CHATTER_WEIGHT) * news_entry["mvp_chatter"] + X_CHATTER_WEIGHT * x_signal["x_mvp_chatter"], 0.0, 1.0
    ), 3)
    out.update({k: v for k, v in x_signal.items() if not k.startswith("_")})

    base = news_entry["summary"].rstrip().rstrip(".")
    if news_count == 0:
        base = f"{_trend_label(out['momentum'])} narrative: no national MVP headlines this week"
    out["summary"] = f"{base}; {x_clause(x_signal)}."
    n = x_signal["x_post_count"]
    out["sources"] = [*news_entry.get("sources", []), f"X ({n} post{'s' if n != 1 else ''})"]
    return out


def combine_scores(
    news_scores: dict[str, dict[str, Any]],
    payload: dict[str, Any],
    x_payload: dict[str, Any] | None,
) -> dict[str, dict[str, Any]]:
    """One entry per candidate seen in either the headlines or the X snapshot."""
    grouped = group_articles(payload)
    x_signals = score_x(x_payload)
    reference = _parse_date(payload.get("pulled_at_utc"))
    names = list(dict.fromkeys([*grouped, *x_signals]))
    combined: dict[str, dict[str, Any]] = {}
    for name in names:
        x_signal = x_signals.get(name)
        if name not in grouped and not (x_signal and x_signal["x_post_count"]):
            continue  # nothing to score (e.g. an X pull that errored)
        news_entry = news_scores.get(name) or score_candidate_heuristic(grouped.get(name, []), reference)
        combined[name] = blend_with_x(news_entry, len(grouped.get(name, [])), x_signals.get(name))
    return combined


# --------------------------------------------------------------------------- #
# LLM mode (claude -p) with graceful fallback
# --------------------------------------------------------------------------- #
class LLMUnavailable(RuntimeError):
    """Raised when the Claude CLI can't produce usable scores."""


def build_llm_prompt(payload: dict[str, Any]) -> str:
    grouped = group_articles(payload)
    compact = {
        name: [
            {"source": a.get("source"), "date": a.get("date"),
             "headline": a.get("headline"), "excerpt": a.get("excerpt")}
            for a in arts
        ]
        for name, arts in grouped.items()
    }
    return (
        "You are scoring the media narrative for NFL MVP candidates "
        f"(season {payload.get('season')}, entering week {payload.get('week')}).\n"
        "Use ONLY the articles below. For every candidate return:\n"
        '- "score": 0..1 overall MVP narrative strength (calibrated: 0.5 = credible '
        "contender, >0.7 = front-runner level buzz, <0.3 = fringe)\n"
        '- "momentum": -1..1 direction of the narrative over the last week\n'
        '- "signature_wins": 0..1 strength of marquee/clutch win storylines\n'
        '- "mvp_chatter": 0..1 how much explicit MVP-case discussion exists\n'
        '- "summary": ONE concise sentence (<= 30 words)\n'
        "Respond with ONLY a JSON object, no prose, no code fences, shaped as:\n"
        '{"scores": {"<candidate name>": {"score": 0.0, "momentum": 0.0, '
        '"signature_wins": 0.0, "mvp_chatter": 0.0, "summary": "..."}}}\n'
        f"Candidates: {json.dumps(list(grouped))}\n\n"
        f"ARTICLES:\n{json.dumps(compact, indent=1, ensure_ascii=False)}\n"
    )


def _extract_json_object(text: str) -> dict[str, Any]:
    """Pull the first balanced JSON object out of arbitrary model output."""
    text = text.strip()
    candidates = [text]
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.DOTALL)
    if fence:
        candidates.append(fence.group(1).strip())
    for candidate in candidates:
        try:
            obj = json.loads(candidate)
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            pass
    start = text.find("{")
    while start != -1:
        depth, in_str, esc = 0, False, False
        for i in range(start, len(text)):
            ch = text[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    try:
                        obj = json.loads(text[start : i + 1])
                        if isinstance(obj, dict):
                            return obj
                    except json.JSONDecodeError:
                        break
                    break
        start = text.find("{", start + 1)
    raise ValueError("no JSON object found in model output")


def parse_llm_output(stdout: str) -> dict[str, Any]:
    """Handle both ``--output-format json`` wrappers and raw text output."""
    obj = _extract_json_object(stdout)
    if "scores" not in obj and isinstance(obj.get("result"), str):
        if obj.get("is_error"):
            raise ValueError(f"claude reported an error: {obj.get('result')}")
        obj = _extract_json_object(obj["result"])
    scores = obj.get("scores")
    if not isinstance(scores, dict):
        raise ValueError("model output is missing a 'scores' object")
    return scores


def _validate_llm_entry(entry: Any) -> dict[str, Any] | None:
    if not isinstance(entry, dict):
        return None
    try:
        score = float(entry["score"])
        momentum = float(entry["momentum"])
        sig = float(entry["signature_wins"])
        chat = float(entry["mvp_chatter"])
    except (KeyError, TypeError, ValueError):
        return None
    if any(math.isnan(v) for v in (score, momentum, sig, chat)):
        return None
    summary = str(entry.get("summary") or "").strip()
    if not summary:
        return None
    return {
        "score": round(_clamp(score, 0.0, 1.0), 3),
        "momentum": round(_clamp(momentum, -1.0, 1.0), 3),
        "signature_wins": round(_clamp(sig, 0.0, 1.0), 3),
        "mvp_chatter": round(_clamp(chat, 0.0, 1.0), 3),
        "summary": summary,
    }


def call_claude(
    prompt: str,
    model: str = DEFAULT_MODEL,
    claude_bin: str | None = None,
    timeout: float = 180.0,
) -> str:
    """Invoke ``claude -p`` (prompt on stdin) and return stdout."""
    binary = claude_bin or os.environ.get("NARRATIVE_CLAUDE_BIN") or "claude"
    resolved = shutil.which(binary)
    if resolved is None:
        raise LLMUnavailable(f"'{binary}' CLI not found on PATH")
    cmd = [resolved, "-p", "--output-format", "json", "--model", model]
    try:
        proc = subprocess.run(
            cmd, input=prompt, capture_output=True, text=True, timeout=timeout, check=False
        )
    except subprocess.TimeoutExpired as exc:
        raise LLMUnavailable(f"claude timed out after {timeout:.0f}s") from exc
    except OSError as exc:
        raise LLMUnavailable(f"failed to launch claude: {exc}") from exc
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip().splitlines()[-1:] or [""]
        raise LLMUnavailable(f"claude exited {proc.returncode}: {detail[0][:200]}")
    return proc.stdout


def score_llm(
    payload: dict[str, Any],
    model: str = DEFAULT_MODEL,
    claude_bin: str | None = None,
    timeout: float = 180.0,
) -> tuple[dict[str, dict[str, Any]], str, str | None]:
    """Score with Claude, falling back to the heuristic rubric.

    Returns ``(scores, scoring_method, fallback_reason)``.
    """
    heuristic = score_heuristic(payload)
    grouped = group_articles(payload)
    try:
        stdout = call_claude(build_llm_prompt(payload), model, claude_bin, timeout)
        raw = parse_llm_output(stdout)
    except (LLMUnavailable, ValueError) as exc:
        return heuristic, FALLBACK_METHOD, str(exc)

    scores: dict[str, dict[str, Any]] = {}
    missing: list[str] = []
    for name, arts in grouped.items():
        entry = _validate_llm_entry(raw.get(name))
        if entry is None:
            missing.append(name)
            scores[name] = heuristic[name]
        else:
            entry["sources"] = _unique_sources(arts)
            scores[name] = entry

    if len(missing) == len(grouped):
        return heuristic, FALLBACK_METHOD, "model returned no valid candidate scores"
    if missing:
        return scores, f"{model} | {FALLBACK_METHOD}", f"heuristic used for: {', '.join(missing)}"
    return scores, model, None


# --------------------------------------------------------------------------- #
# I/O
# --------------------------------------------------------------------------- #
def load_headlines(path: Path) -> dict[str, Any]:
    with Path(path).open(encoding="utf-8") as fh:
        payload = json.load(fh)
    if not isinstance(payload, dict) or not isinstance(payload.get("articles"), list):
        raise ValueError(f"{path}: expected an object with an 'articles' list")
    return payload


def build_output(
    payload: dict[str, Any],
    mode: str = "heuristic",
    model: str = DEFAULT_MODEL,
    claude_bin: str | None = None,
    timeout: float = 180.0,
    generated_at: datetime | None = None,
    x_payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Score news (heuristic or LLM), then blend in the X signal if provided."""
    if mode == "llm":
        scores, method, reason = score_llm(payload, model, claude_bin, timeout)
    elif mode == "heuristic":
        scores, method, reason = score_heuristic(payload), HEURISTIC_METHOD, None
    else:
        raise ValueError(f"unknown mode: {mode!r}")

    scores = combine_scores(scores, payload, x_payload)
    has_x = any(s["x_post_count"] for s in scores.values())

    ts = (generated_at or datetime.now(timezone.utc)).astimezone(timezone.utc)
    out: dict[str, Any] = {
        "season": payload.get("season"),
        "week": payload.get("week"),
        "generated_at_utc": ts.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "scoring_method": method,
        "inputs": {
            "news_articles": sum(s["news_count"] for s in scores.values()),
            "x_posts": sum(s["x_post_count"] for s in scores.values()),
            "x_pulled_at_utc": (x_payload or {}).get("pulled_at_utc") if has_x else None,
            "blend": {"news": round(1 - X_WEIGHT, 2), "x": X_WEIGHT if has_x else 0.0},
        },
        "scores": dict(sorted(scores.items(), key=lambda kv: -kv[1]["score"])),
    }
    if reason:
        out["fallback_reason"] = reason
    return out


def write_output(data: dict[str, Any], path: Path) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)
        fh.write("\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Score MVP media narratives.")
    parser.add_argument("--mode", choices=("heuristic", "llm"), default="heuristic")
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--x-posts", type=Path, default=None,
        help="X posts snapshot (default: x_posts_<season>_w<week>.json next to --input; skipped if absent)",
    )
    parser.add_argument("--no-x", action="store_true", help="ignore X posts; score headlines only")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="model for --mode llm")
    parser.add_argument("--claude-bin", default=None, help="path to the claude CLI")
    parser.add_argument("--timeout", type=float, default=180.0)
    args = parser.parse_args(argv)

    payload = load_headlines(args.input)
    x_path = None if args.no_x else (args.x_posts or default_x_path(args.input))
    x_payload = load_x_posts(x_path)
    if x_path is not None and x_payload is None:
        print(f"[narrative] no X posts at {x_path}; scoring headlines only", file=sys.stderr)
    data = build_output(
        payload, args.mode, args.model, args.claude_bin, args.timeout, x_payload=x_payload
    )
    write_output(data, args.output)

    print(
        f"[narrative] {data['scoring_method']} -> {args.output} "
        f"({data['inputs']['news_articles']} articles + {data['inputs']['x_posts']} X posts)"
    )
    if data.get("fallback_reason"):
        print(f"[narrative] fallback: {data['fallback_reason']}", file=sys.stderr)
    for name, s in data["scores"].items():
        print(
            f"  {name:<22} score={s['score']:.3f} mom={s['momentum']:+.3f} "
            f"sig={s['signature_wins']:.3f} chat={s['mvp_chatter']:.3f} "
            f"news={s['news_count']} x={s['x_post_count']}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
