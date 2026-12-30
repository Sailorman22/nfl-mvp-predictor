"""Media narrative scoring for NFL MVP candidates.

Reads weekly per-candidate headlines/excerpts (``data/raw/headlines_<season>_w<week>.json``)
and writes ``data/processed/narrative_scores.json`` (see ``docs/SCHEMA.md``).

Two modes:

* ``heuristic`` (default) - a fast, deterministic rubric. Weighted keyword/phrase
  lexicons are matched against each article (once per article per cue, recency
  weighted) along three dimensions: ``momentum`` (-1..1), ``signature_wins`` (0..1)
  and ``mvp_chatter`` (0..1). Those plus a coverage-volume term are blended and
  passed through a logistic calibration to give the final 0..1 ``score``.
* ``llm`` - asks ``claude -p`` for structured JSON scores. Any failure (CLI missing,
  timeout, non-zero exit, unparseable/invalid JSON, missing candidates) falls back to
  the heuristic rubric automatically, per candidate where possible.

Usage::

    python -m src.narrative                      # heuristic, real Week 17 file
    python -m src.narrative --mode llm           # Claude scoring w/ fallback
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
) -> dict[str, Any]:
    if mode == "llm":
        scores, method, reason = score_llm(payload, model, claude_bin, timeout)
    elif mode == "heuristic":
        scores, method, reason = score_heuristic(payload), HEURISTIC_METHOD, None
    else:
        raise ValueError(f"unknown mode: {mode!r}")

    ts = (generated_at or datetime.now(timezone.utc)).astimezone(timezone.utc)
    out: dict[str, Any] = {
        "season": payload.get("season"),
        "week": payload.get("week"),
        "generated_at_utc": ts.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "scoring_method": method,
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
    parser.add_argument("--model", default=DEFAULT_MODEL, help="model for --mode llm")
    parser.add_argument("--claude-bin", default=None, help="path to the claude CLI")
    parser.add_argument("--timeout", type=float, default=180.0)
    args = parser.parse_args(argv)

    payload = load_headlines(args.input)
    data = build_output(payload, args.mode, args.model, args.claude_bin, args.timeout)
    write_output(data, args.output)

    print(f"[narrative] {data['scoring_method']} -> {args.output}")
    if data.get("fallback_reason"):
        print(f"[narrative] fallback: {data['fallback_reason']}", file=sys.stderr)
    for name, s in data["scores"].items():
        print(
            f"  {name:<22} score={s['score']:.3f} mom={s['momentum']:+.3f} "
            f"sig={s['signature_wins']:.3f} chat={s['mvp_chatter']:.3f}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
