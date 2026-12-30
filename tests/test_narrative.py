"""Tests for src/narrative.py (heuristic rubric, X-post blending, LLM mode + fallback, CLI output)."""

from __future__ import annotations

import json
import subprocess
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from src import narrative as nar

RAW = Path(__file__).resolve().parent.parent / "data" / "raw"
REAL_INPUT = RAW / "headlines_2026_w17.json"
REAL_X_INPUT = RAW / "x_posts_2026_w17.json"


@pytest.fixture(scope="module")
def payload() -> dict:
    return nar.load_headlines(REAL_INPUT)


@pytest.fixture(scope="module")
def heuristic_scores(payload) -> dict:
    return nar.score_heuristic(payload)


@pytest.fixture(scope="module")
def x_payload() -> dict:
    return nar.load_x_posts(REAL_X_INPUT)


@pytest.fixture(scope="module")
def combined(payload, heuristic_scores, x_payload) -> dict:
    return nar.combine_scores(heuristic_scores, payload, x_payload)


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
# Combined headlines + X posts
# --------------------------------------------------------------------------- #
def _post(text: str, likes: int = 0, reposts: int = 0, created: str = "2026-12-30T08:00:00Z") -> dict:
    return {"text": text, "likes": likes, "reposts": reposts, "replies": 0, "quotes": 0, "created_at": created}


def _x_snapshot(posts_by_name: dict, pulled: str = "2026-12-30T09:00:00Z") -> dict:
    return {
        "season": 2026, "week": 17, "pulled_at_utc": pulled,
        "candidates": {
            n: {"query": n, "post_count": len(ps), "error": None, "posts": ps}
            for n, ps in posts_by_name.items()
        },
    }


def test_real_x_snapshot_loads(x_payload):
    assert x_payload["season"] == 2026 and x_payload["week"] == 17
    grouped = nar.group_x_posts(x_payload)
    assert len(grouped) == 10
    assert sum(len(p) for p in grouped.values()) == 249


def test_default_x_path_and_missing_file(tmp_path):
    assert nar.default_x_path(REAL_INPUT) == REAL_X_INPUT
    assert nar.load_x_posts(tmp_path / "nope.json") is None
    assert nar.load_x_posts(None) is None
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"posts": []}))
    with pytest.raises(ValueError):
        nar.load_x_posts(bad)


def test_combined_covers_union_of_candidates(payload, x_payload, combined):
    expected = {a["candidate"] for a in payload["articles"]} | set(x_payload["candidates"])
    assert set(combined) == expected
    # Caleb Williams and Bryce Young have X chatter but no headlines this week.
    for name in ("Caleb Williams", "Bryce Young"):
        assert combined[name]["news_count"] == 0
        assert combined[name]["x_post_count"] == 25
        assert combined[name]["sources"] == ["X (25 posts)"]
        assert "no national MVP headlines" in combined[name]["summary"]


def test_combined_entries_record_both_counts(payload, combined):
    news_counts = {n: len(a) for n, a in nar.group_articles(payload).items()}
    assert sum(e["news_count"] for e in combined.values()) == len(payload["articles"])
    assert sum(e["x_post_count"] for e in combined.values()) == 249
    for name, entry in combined.items():
        _assert_entry_shape(entry)
        assert entry["news_count"] == news_counts.get(name, 0)
        assert entry["sources"][-1] == f"X ({entry['x_post_count']} posts)"
        assert -1.0 <= entry["x_sentiment"] <= 1.0
        for key in ("x_mvp_chatter", "x_buzz", "x_score", "news_score"):
            assert 0.0 <= entry[key] <= 1.0
        assert isinstance(entry["x_engagement"], int) and entry["x_engagement"] >= 0
        assert "X chatter is" in entry["summary"]


def test_combined_score_is_the_documented_blend(heuristic_scores, combined):
    for name, news in heuristic_scores.items():
        entry = combined[name]
        assert entry["news_score"] == news["score"]
        expected = (1 - nar.X_WEIGHT) * news["score"] + nar.X_WEIGHT * entry["x_score"]
        assert entry["score"] == pytest.approx(expected, abs=1e-3)
        assert entry["signature_wins"] == news["signature_wins"]  # news-only dimension


def test_combined_keeps_news_led_week17_ordering(combined):
    s = {k: v["score"] for k, v in combined.items()}
    assert max(s, key=s.get) == "Jaxon Smith-Njigba"
    top3 = sorted(s, key=s.get, reverse=True)[:3]
    assert set(top3) == {"Jaxon Smith-Njigba", "Josh Allen", "Brock Purdy"}


def test_missing_x_file_falls_back_to_news_only(payload, heuristic_scores):
    news_only = nar.combine_scores(heuristic_scores, payload, None)
    assert set(news_only) == set(heuristic_scores)
    for name, entry in news_only.items():
        assert entry["x_post_count"] == 0
        assert entry["news_count"] >= 1
        for key in ("score", "momentum", "signature_wins", "mvp_chatter", "summary", "sources"):
            assert entry[key] == heuristic_scores[name][key]
        assert "x_score" not in entry


def test_x_positive_vs_negative_posts():
    names = ("Joe Burrow",)
    hot = nar.score_candidate_x("Joe Burrow", [
        _post("Joe Burrow is the MVP, MVP MVP chants all night", likes=200, reposts=20),
        _post("#JoeBurrow4MVP historic season, elite play", likes=50),
    ], names)
    cold = nar.score_candidate_x("Joe Burrow", [
        _post("Joe Burrow shouldn't be MVP, total fraud", likes=200, reposts=20),
        _post("Burrow is overrated and can't win MVP", likes=50),
    ], names)
    assert hot["x_sentiment"] > 0.3 > -0.3 > cold["x_sentiment"]
    assert hot["x_mvp_chatter"] > cold["x_mvp_chatter"]
    assert hot["x_score"] > cold["x_score"]
    assert hot["x_post_count"] == cold["x_post_count"] == 2
    assert nar.x_clause(hot).startswith("X chatter is bullish across 2 posts")
    assert nar.x_clause(cold).startswith("X chatter is skeptical")


def test_x_cues_are_scoped_to_the_candidates_mention():
    names = ("Brock Purdy", "Jaxon Smith-Njigba")
    post = _post(
        "Brock Purdy shouldn't be MVP after that bad game. " + "x" * 120 + " JSN is the MVP, no doubt."
    )
    purdy = nar.score_candidate_x("Brock Purdy", [post], names)
    jsn = nar.score_candidate_x("Jaxon Smith-Njigba", [post], names)
    assert purdy["x_sentiment"] < 0 < jsn["x_sentiment"]


def test_x_engagement_split_across_named_candidates():
    names = ("Brock Purdy", "Joe Burrow", "Josh Allen", "Jared Goff")
    solo = nar.score_candidate_x("Brock Purdy", [_post("Brock Purdy MVP talk", likes=1000)], names)
    shared = nar.score_candidate_x(
        "Brock Purdy", [_post("Brock Purdy, Joe Burrow, Josh Allen, Jared Goff MVP talk", likes=1000)], names
    )
    assert solo["x_engagement"] == shared["x_engagement"] == 1000  # raw total is reported unsplit
    assert solo["x_buzz"] > shared["x_buzz"]


def test_x_unnamed_and_off_topic_posts_earn_less_buzz():
    names = ("Dak Prescott", "Jaxon Smith-Njigba")
    viral_other = _post("Recap of the night: #JSN4MVP and a broken rib on MNF", likes=2500)
    named = _post("Dak Prescott deserves MVP votes", likes=2500)
    assert nar.mention_window(viral_other["text"], "Dak Prescott", names)[1] == pytest.approx(
        nar.X_UNNAMED_FOCUS / 2
    )
    assert (nar.score_candidate_x("Dak Prescott", [viral_other], names)["x_buzz"]
            < nar.score_candidate_x("Dak Prescott", [named], names)["x_buzz"])
    # The #JSN4MVP tag is JSN's endorsement, not Dak's.
    assert nar._own_hashtag(viral_other["text"], "Jaxon Smith-Njigba")
    assert not nar._own_hashtag(viral_other["text"], "Dak Prescott")


def test_x_recency_and_engagement_helpers():
    ref = datetime(2026, 12, 30, 12, tzinfo=timezone.utc)
    assert nar._x_recency_weight(ref, ref) == 1.0
    assert nar._x_recency_weight(datetime(2026, 12, 27, 0, tzinfo=timezone.utc), ref) == pytest.approx(0.5)
    assert nar._x_recency_weight(None, ref) == 1.0
    assert nar.post_engagement({"likes": 10, "reposts": 2, "replies": 3, "quotes": 2}) == 20.0
    assert nar.post_engagement({"likes": "bad", "reposts": None}) == 0.0


def test_x_empty_or_errored_pulls():
    empty = nar.score_candidate_x("Josh Allen", [])
    assert empty["x_post_count"] == 0 and empty["x_score"] == pytest.approx(0.15)  # neutral sentiment only
    snap = _x_snapshot({"Josh Allen": [], "Nobody Real": []})
    snap["candidates"]["Josh Allen"]["error"] = "rate limited"
    news = {"Josh Allen": nar.score_candidate_heuristic([_article("comeback win")])}
    out = nar.combine_scores(news, {"articles": [dict(_article("comeback win"), candidate="Josh Allen")]}, snap)
    assert set(out) == {"Josh Allen"}  # candidates with neither news nor posts are dropped
    assert out["Josh Allen"]["x_post_count"] == 0
    assert out["Josh Allen"]["score"] == news["Josh Allen"]["score"]


def test_x_signal_is_deterministic(payload, heuristic_scores, x_payload, combined):
    assert nar.combine_scores(heuristic_scores, payload, x_payload) == combined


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
def test_build_output_matches_schema(payload, x_payload):
    ts = datetime(2026, 12, 30, 9, 30, tzinfo=timezone.utc)
    out = nar.build_output(payload, mode="heuristic", generated_at=ts, x_payload=x_payload)
    assert out["season"] == 2026 and out["week"] == 17
    assert out["generated_at_utc"] == "2026-12-30T09:30:00Z"
    assert out["scoring_method"] == "heuristic"
    assert "fallback_reason" not in out
    assert out["inputs"] == {
        "news_articles": 11, "x_posts": 249, "x_pulled_at_utc": x_payload["pulled_at_utc"],
        "blend": {"news": 0.75, "x": 0.25},
    }
    scores = list(out["scores"].values())
    assert len(scores) == 10
    assert [s["score"] for s in scores] == sorted((s["score"] for s in scores), reverse=True)


def test_build_output_without_x_is_news_only(payload, heuristic_scores):
    out = nar.build_output(payload, mode="heuristic")
    assert out["inputs"]["x_posts"] == 0 and out["inputs"]["x_pulled_at_utc"] is None
    assert out["inputs"]["blend"]["x"] == 0.0
    assert {k: v["score"] for k, v in out["scores"].items()} == {
        k: v["score"] for k, v in heuristic_scores.items()
    }


def test_llm_mode_blends_x_and_scores_x_only_candidates(payload, x_payload, monkeypatch):
    names = list(nar.group_articles(payload))
    monkeypatch.setattr(nar, "call_claude", lambda *a, **k: json.dumps({"scores": _llm_scores_for(names)}))
    out = nar.build_output(payload, mode="llm", x_payload=x_payload)
    assert out["scoring_method"] == nar.DEFAULT_MODEL
    first = out["scores"][names[0]]
    assert first["news_score"] == 0.5 and first["x_post_count"] == 25
    assert first["summary"].startswith(f"{names[0]} is in the conversation; X chatter is")
    assert "Caleb Williams" in out["scores"]  # X-only candidate backfilled with the rubric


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
    assert data["inputs"]["x_posts"] == 249  # X file auto-discovered next to --input
    for entry in data["scores"].values():
        _assert_entry_shape(entry)
        assert entry["x_post_count"] > 0
    stdout = capsys.readouterr().out
    assert "Jaxon Smith-Njigba" in stdout and "11 articles + 249 X posts" in stdout


def test_cli_missing_x_file_is_graceful(tmp_path, capsys):
    headlines = tmp_path / "headlines_2026_w17.json"
    headlines.write_text(REAL_INPUT.read_text())
    out = tmp_path / "ns.json"
    assert nar.main(["--input", str(headlines), "--output", str(out)]) == 0
    data = json.loads(out.read_text())
    assert data["inputs"]["x_posts"] == 0
    assert all(e["x_post_count"] == 0 for e in data["scores"].values())
    assert "no X posts" in capsys.readouterr().err


def test_cli_no_x_and_explicit_x_path(tmp_path):
    out = tmp_path / "ns.json"
    nar.main(["--input", str(REAL_INPUT), "--output", str(out), "--no-x"])
    assert json.loads(out.read_text())["inputs"]["x_posts"] == 0
    snap = tmp_path / "custom_x.json"
    snap.write_text(json.dumps(_x_snapshot({"Josh Allen": [_post("Josh Allen is the MVP")]})))
    nar.main(["--input", str(REAL_INPUT), "--output", str(out), "--x-posts", str(snap)])
    data = json.loads(out.read_text())
    assert data["inputs"]["x_posts"] == 1
    assert data["scores"]["Josh Allen"]["x_post_count"] == 1
    assert data["scores"]["Josh Allen"]["sources"][-1] == "X (1 post)"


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
