"""Tests for src/narrative.py (heuristic rubric, LLM mode + fallback, CLI output)."""

from __future__ import annotations

import json
import subprocess
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from src import narrative as nar

REAL_INPUT = Path(__file__).resolve().parent.parent / "data" / "raw" / "headlines_2026_w17.json"


@pytest.fixture(scope="module")
def payload() -> dict:
    return nar.load_headlines(REAL_INPUT)


@pytest.fixture(scope="module")
def heuristic_scores(payload) -> dict:
    return nar.score_heuristic(payload)


def _assert_entry_shape(entry: dict) -> None:
    assert set(entry) >= {"score", "momentum", "signature_wins", "mvp_chatter", "summary", "sources"}
    assert 0.0 <= entry["score"] <= 1.0
    assert -1.0 <= entry["momentum"] <= 1.0
    assert 0.0 <= entry["signature_wins"] <= 1.0
    assert 0.0 <= entry["mvp_chatter"] <= 1.0
    assert isinstance(entry["summary"], str) and entry["summary"].endswith(".")
    assert entry["summary"].count(". ") == 0, "summary should be a single sentence"
    assert isinstance(entry["sources"], list) and entry["sources"]


# --------------------------------------------------------------------------- #
# Heuristic rubric on the real Week 17 headlines
# --------------------------------------------------------------------------- #
def test_every_candidate_with_articles_is_scored(payload, heuristic_scores):
    expected = {a["candidate"] for a in payload["articles"]}
    assert set(heuristic_scores) == expected


def test_entries_match_schema_ranges(heuristic_scores):
    for entry in heuristic_scores.values():
        _assert_entry_shape(entry)


def test_heuristic_is_deterministic(payload, heuristic_scores):
    assert nar.score_heuristic(payload) == heuristic_scores


def test_sources_are_unique_and_ordered(heuristic_scores):
    jsn = heuristic_scores["Jaxon Smith-Njigba"]["sources"]
    assert jsn == ["Seahawks Wire (USA Today)", "Fox News / OutKick", "NFL.com Week 17 MVP Tracker"]
    assert len(set(jsn)) == len(jsn)


def test_narrative_ordering_reflects_week17_coverage(heuristic_scores):
    s = {k: v["score"] for k, v in heuristic_scores.items()}
    # JSN's 2,000-yard chase + national endorsements is the loudest story of the week.
    assert s["Jaxon Smith-Njigba"] > s["Brock Purdy"]
    # The top three in the MVP tracker outrank the periphery.
    fringe = max(s["Jared Goff"], s["Dak Prescott"], s["Jordan Love"])
    for name in ("Jaxon Smith-Njigba", "Josh Allen", "Brock Purdy"):
        assert s[name] > fringe
    assert s["Jordan Love"] < 0.3


def test_momentum_direction(heuristic_scores):
    assert heuristic_scores["Josh Allen"]["momentum"] > 0.2  # three straight comeback wins
    assert heuristic_scores["Jaxon Smith-Njigba"]["momentum"] > 0.2
    assert heuristic_scores["Brock Purdy"]["momentum"] < -0.2  # Week 16 stinker
    assert heuristic_scores["Jahmyr Gibbs"]["momentum"] < 0  # injury, capped surge


def test_signature_wins_dimension(heuristic_scores):
    allen = heuristic_scores["Josh Allen"]["signature_wins"]
    assert allen == max(e["signature_wins"] for e in heuristic_scores.values())
    assert heuristic_scores["Dak Prescott"]["signature_wins"] < 0.3  # "lack of signature"


def test_summary_mentions_key_cues(heuristic_scores):
    assert "Surging" in heuristic_scores["Josh Allen"]["summary"]
    assert "stinker" in heuristic_scores["Brock Purdy"]["summary"]
    assert "climb" not in heuristic_scores["Jahmyr Gibbs"]["summary"]  # negated "limit his surge"


# --------------------------------------------------------------------------- #
# Rubric unit behaviour
# --------------------------------------------------------------------------- #
def _article(headline: str, excerpt: str = "", source: str = "Test", d: str = "2026-12-29") -> dict:
    return {"candidate": "X", "source": source, "date": d, "headline": headline, "excerpt": excerpt}


def test_positive_vs_negative_text():
    hot = nar.score_candidate_heuristic(
        [_article("Game-winning TD and three straight comeback wins put him right back in the MVP race",
                  "Pundit believes he is the NFL MVP; now the betting favorite.")]
    )
    cold = nar.score_candidate_heuristic(
        [_article("Injury and a stinker in a 30-10 loss cooled MVP chatter",
                  "Now a longshot on the periphery, overshadowed by teammates.")]
    )
    assert hot["score"] > 0.6 > cold["score"]
    assert hot["momentum"] > 0 > cold["momentum"]
    assert hot["signature_wins"] > cold["signature_wins"]
    assert hot["mvp_chatter"] > cold["mvp_chatter"]


def test_empty_articles_are_neutral_and_bounded():
    out = nar.score_candidate_heuristic([_article("", "")])
    assert out["momentum"] == 0.0
    assert out["sources"] == ["Test"]
    assert out["summary"] == "Steady narrative: little distinguishing MVP coverage this week."
    assert 0.0 <= out["score"] < 0.3


def test_cue_counted_once_per_article_and_mvp_mentions_capped():
    spammy = nar.score_candidate_heuristic([_article("MVP " * 50 + "comeback win " * 20)])
    single = nar.score_candidate_heuristic([_article("MVP comeback win")])
    assert spammy["momentum"] == single["momentum"]
    assert spammy["mvp_chatter"] <= nar._sigmoid(2.0 * nar.MVP_MENTION_CAP - 1.2) + 1e-9


def test_recency_weighting():
    ref = date(2026, 12, 30)
    assert nar._recency_weight(date(2026, 12, 30), ref) == 1.0
    assert nar._recency_weight(date(2026, 12, 23), ref) == pytest.approx(0.5)
    assert nar._recency_weight(None, ref) == 1.0
    fresh = nar.score_candidate_heuristic([_article("stinker", d="2026-12-30")], ref)
    stale = nar.score_candidate_heuristic([_article("stinker", d="2026-11-30")], ref)
    assert fresh["momentum"] < stale["momentum"] < 0


def test_cue_exclusion():
    cue = nar.Cue(r"\bsurge\b", 0.2, "surge", exclude=r"\blimit his surge\b")
    assert cue.matches("a late surge")
    assert not cue.matches("injuries limit his surge")


def test_trend_labels():
    assert nar._trend_label(0.5) == "Surging"
    assert nar._trend_label(0.2) == "Rising"
    assert nar._trend_label(0.0) == "Steady"
    assert nar._trend_label(-0.3) == "Slipping"
    assert nar._trend_label(-0.8) == "Fading"


# --------------------------------------------------------------------------- #
# LLM mode
# --------------------------------------------------------------------------- #
def _llm_scores_for(names, score=0.5):
    return {
        n: {"score": score, "momentum": 0.1, "signature_wins": 0.4, "mvp_chatter": 0.6,
            "summary": f"{n} is in the conversation."}
        for n in names
    }


def test_prompt_contains_all_candidates_and_contract(payload):
    prompt = nar.build_llm_prompt(payload)
    for name in nar.group_articles(payload):
        assert name in prompt
    assert '"scores"' in prompt and "ONLY a JSON object" in prompt


@pytest.mark.parametrize(
    "stdout_factory",
    [
        lambda s: json.dumps({"scores": s}),
        lambda s: "Sure! Here you go:\n```json\n" + json.dumps({"scores": s}) + "\n```",
        lambda s: json.dumps({"type": "result", "is_error": False,
                              "result": "```json\n" + json.dumps({"scores": s}) + "\n```"}),
        lambda s: "noise {not json} then " + json.dumps({"scores": s}) + " trailing",
    ],
    ids=["raw", "fenced", "cli-json-wrapper", "embedded"],
)
def test_parse_llm_output_variants(stdout_factory):
    scores = _llm_scores_for(["A", "B"])
    assert nar.parse_llm_output(stdout_factory(scores)) == scores


def test_parse_llm_output_errors():
    with pytest.raises(ValueError):
        nar.parse_llm_output("no json here")
    with pytest.raises(ValueError):
        nar.parse_llm_output(json.dumps({"type": "result", "is_error": True, "result": "boom"}))
    with pytest.raises(ValueError):
        nar.parse_llm_output(json.dumps({"foo": 1}))


def test_llm_success_clamps_and_uses_local_sources(payload, monkeypatch):
    names = list(nar.group_articles(payload))
    raw = _llm_scores_for(names)
    raw[names[0]]["score"] = 1.7  # out of range -> clamped
    raw[names[0]]["momentum"] = -3
    raw[names[0]]["sources"] = ["hallucinated.example"]
    monkeypatch.setattr(nar, "call_claude", lambda *a, **k: json.dumps({"scores": raw}))

    scores, method, reason = nar.score_llm(payload, model="claude-opus-5-5")
    assert method == "claude-opus-5-5" and reason is None
    first = scores[names[0]]
    assert first["score"] == 1.0 and first["momentum"] == -1.0
    assert "hallucinated.example" not in first["sources"]
    for entry in scores.values():
        _assert_entry_shape(entry)


def test_llm_partial_results_backfilled_with_heuristic(payload, heuristic_scores, monkeypatch):
    names = list(nar.group_articles(payload))
    raw = _llm_scores_for(names[:-1])
    raw[names[0]] = {"score": "n/a"}  # invalid entry -> heuristic too
    monkeypatch.setattr(nar, "call_claude", lambda *a, **k: json.dumps({"scores": raw}))

    scores, method, reason = nar.score_llm(payload)
    assert method == f"{nar.DEFAULT_MODEL} | {nar.FALLBACK_METHOD}"
    assert names[0] in reason and names[-1] in reason
    assert scores[names[-1]] == heuristic_scores[names[-1]]
    assert scores[names[0]] == heuristic_scores[names[0]]
    assert scores[names[1]]["score"] == 0.5


@pytest.mark.parametrize(
    "failure",
    [
        nar.LLMUnavailable("'claude' CLI not found on PATH"),
        nar.LLMUnavailable("claude timed out after 1s"),
    ],
)
def test_llm_failure_falls_back_to_heuristic(payload, heuristic_scores, monkeypatch, failure):
    def boom(*a, **k):
        raise failure

    monkeypatch.setattr(nar, "call_claude", boom)
    scores, method, reason = nar.score_llm(payload)
    assert scores == heuristic_scores
    assert method == nar.FALLBACK_METHOD
    assert reason == str(failure)


def test_llm_garbage_output_falls_back(payload, heuristic_scores, monkeypatch):
    monkeypatch.setattr(nar, "call_claude", lambda *a, **k: "I cannot help with that.")
    scores, method, _ = nar.score_llm(payload)
    assert scores == heuristic_scores and method == nar.FALLBACK_METHOD


def test_llm_all_invalid_entries_falls_back(payload, heuristic_scores, monkeypatch):
    monkeypatch.setattr(nar, "call_claude", lambda *a, **k: json.dumps({"scores": {"Nobody": {}}}))
    scores, method, reason = nar.score_llm(payload)
    assert scores == heuristic_scores and method == nar.FALLBACK_METHOD
    assert "no valid" in reason


def test_call_claude_missing_binary_raises():
    with pytest.raises(nar.LLMUnavailable, match="not found"):
        nar.call_claude("hi", claude_bin="definitely-not-a-real-claude-binary-xyz")


def test_call_claude_nonzero_exit_and_timeout(monkeypatch):
    monkeypatch.setattr(nar.shutil, "which", lambda b: "/usr/bin/claude")

    def nonzero(cmd, **kw):
        assert cmd[:2] == ["/usr/bin/claude", "-p"] and "--model" in cmd
        return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="auth required")

    monkeypatch.setattr(nar.subprocess, "run", nonzero)
    with pytest.raises(nar.LLMUnavailable, match="exited 1: auth required"):
        nar.call_claude("hi")

    def slow(cmd, **kw):
        raise subprocess.TimeoutExpired(cmd, kw["timeout"])

    monkeypatch.setattr(nar.subprocess, "run", slow)
    with pytest.raises(nar.LLMUnavailable, match="timed out"):
        nar.call_claude("hi", timeout=1)


def test_call_claude_passes_prompt_on_stdin(monkeypatch):
    monkeypatch.setattr(nar.shutil, "which", lambda b: "/bin/claude")
    seen = {}

    def ok(cmd, **kw):
        seen.update(kw)
        return subprocess.CompletedProcess(cmd, 0, stdout='{"scores": {}}', stderr="")

    monkeypatch.setattr(nar.subprocess, "run", ok)
    assert nar.call_claude("PROMPT") == '{"scores": {}}'
    assert seen["input"] == "PROMPT" and seen["timeout"] == 180.0


# --------------------------------------------------------------------------- #
# Output document + CLI
# --------------------------------------------------------------------------- #
def test_build_output_matches_schema(payload):
    ts = datetime(2026, 12, 30, 9, 30, tzinfo=timezone.utc)
    out = nar.build_output(payload, mode="heuristic", generated_at=ts)
    assert out["season"] == 2026 and out["week"] == 17
    assert out["generated_at_utc"] == "2026-12-30T09:30:00Z"
    assert out["scoring_method"] == "heuristic"
    assert "fallback_reason" not in out
    scores = list(out["scores"].values())
    assert [s["score"] for s in scores] == sorted((s["score"] for s in scores), reverse=True)


def test_build_output_rejects_unknown_mode(payload):
    with pytest.raises(ValueError):
        nar.build_output(payload, mode="vibes")


def test_load_headlines_validates(tmp_path):
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"no_articles": True}))
    with pytest.raises(ValueError):
        nar.load_headlines(bad)


def test_cli_heuristic_writes_file(tmp_path, capsys):
    out = tmp_path / "nested" / "narrative_scores.json"
    assert nar.main(["--input", str(REAL_INPUT), "--output", str(out)]) == 0
    data = json.loads(out.read_text())
    assert data["scoring_method"] == "heuristic"
    assert "Jaxon Smith-Njigba" in data["scores"]
    for entry in data["scores"].values():
        _assert_entry_shape(entry)
    assert "Jaxon Smith-Njigba" in capsys.readouterr().out


def test_cli_llm_mode_falls_back_without_claude(tmp_path, capsys):
    out = tmp_path / "ns.json"
    rc = nar.main([
        "--mode", "llm", "--input", str(REAL_INPUT), "--output", str(out),
        "--claude-bin", "definitely-not-a-real-claude-binary-xyz",
    ])
    assert rc == 0
    data = json.loads(out.read_text())
    assert data["scoring_method"] == "heuristic_fallback"
    assert "not found" in data["fallback_reason"]
    assert "fallback" in capsys.readouterr().err
