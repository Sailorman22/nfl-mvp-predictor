"""Refresh the 2026 dashboard after games. Use --offline for the cached NFL snapshot."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import warnings

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.data_pipeline import (
    RAW_DIR, build_candidates, get_remaining_schedule_2026, load_data, load_weeks,
)
from src.model import historical_comps, loso_backtest, score_candidates, train_models
from src.simulator import (
    SIMULATIONS, build_simulator, feature_weights, position_bias, simulate_finish,
)

PROCESSED = ROOT / "data" / "processed"
SITE_DATA = ROOT / "web" / "public" / "data" / "dashboard_data.json"
JSN = "Jaxon Smith-Njigba"
STATS = [
    "passing_yards", "passing_tds", "interceptions", "rushing_yards", "rushing_tds",
    "receiving_yards", "receiving_tds", "receptions", "scrimmage_yards", "total_tds",
    "total_epa", "epa_per_play", "cpoe",
]
CANDIDATE_FIELDS = [
    "rank", "player_id", "position", "team", "headshot_url", "games", "team_record",
    "team_win_pct", "playoff_seed", "mvp_prob", "mvp_prob_position_blind", "model_score",
    "market_implied_prob", "market_odds_american", "narrative_score", "narrative_summary",
]


def _utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _write_json(path, payload):
    content = json.dumps(payload, indent=2, ensure_ascii=False, allow_nan=False)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(content + "\n", encoding="utf-8")
    temp.replace(path)


def _narratives(headlines, posts=None):
    path = PROCESSED / "narrative_scores.json"
    try:
        from src.narrative import build_output
    except ImportError:
        build_output = None
    if build_output is not None:
        try:
            output = build_output(headlines, mode="heuristic", x_payload=posts)
            _write_json(path, output)
            return output["scores"], output["scoring_method"]
        except Exception as exc:
            warnings.warn(f"Narrative scoring unavailable, checking saved scores: {exc}")
    if path.exists():
        saved = json.loads(path.read_text(encoding="utf-8"))
        return saved["scores"], f"saved scores ({saved.get('scoring_method', 'unknown method')})"
    return {}, "neutral 0.5 (no scorer or saved scores)"


def _load_field(offline):
    players, schedules = load_data(live=not offline)
    source = players.attrs["source"]
    try:
        candidates = build_candidates(players, schedules)
        if not (candidates.season.eq(2026) & candidates.player_display_name.eq(JSN)).any():
            raise ValueError("Missing 2026 JSN stats")
    except (KeyError, ValueError, AttributeError) as exc:
        if source != "live":
            raise
        warnings.warn(f"Invalid live NFL data, using both snapshots: {exc}")
        return _load_field(offline=True)
    return candidates, schedules, source


def _metadata(schedules, source, odds, headlines, posts, method):
    games = schedules.loc[schedules.season.eq(2026) & schedules.game_type.eq("REG")]
    played = games.home_score.notna() & games.away_score.notna()
    complete = played.groupby(games.week).all()
    week = int(complete[complete].index.max())
    remaining = sorted(int(w) for w in complete[~complete].index)
    generated = _utc_now()
    live = source == "live"
    post_count = sum(len(c["posts"]) for c in posts["candidates"].values())
    return {
        "season": 2026,
        "completed_week": week,
        "remaining_weeks": remaining,
        "generated_at_utc": generated,
        "model_name": "Regularized Logistic Regression (L2)",
        "training_seasons": "1999-2025 (27 seasons)",
        "data_sources": [
            {
                "name": "nflverse (nflreadpy)", "status": source,
                "pulled_at": generated if live else "2026-12-30",
                "note": f"1999-2026 regular season stats and schedules through Week {week} "
                        + ("(live pull)." if live else "(cached parquet snapshot of live data)."),
            },
            {
                "name": "Historical AP MVP Labels", "status": "live_fallback",
                "pulled_at": "2026-12-30",
                "note": "Wikipedia AP MVP table (1999-2025). Pro-Football-Reference (PFR) "
                        "returned HTTP 403.",
            },
            {
                "name": "Offensive Player of the Year winners", "status": "live_snapshot",
                "pulled_at": "2026-12-30",
                "note": "Wikipedia AP OPOY table (1999-2025). Used to label similar seasons.",
            },
            {
                "name": "Sportsbook & Market Odds", "status": "live_snapshot",
                "pulled_at": odds["pulled_at_utc"],
                "note": "Shown for comparison only, never used in a prediction. From " + " and ".join(s["name"] for s in odds["sources"]),
            },
            {
                "name": "Week 17 News Headlines", "status": "live_snapshot",
                "pulled_at": headlines["pulled_at_utc"],
                "note": f"{len(headlines['articles'])} MVP articles. Narrative scoring uses {method}.",
            },
            {
                "name": "Week 17 X Posts", "status": "live_snapshot",
                "pulled_at": posts["pulled_at_utc"],
                "note": f"{post_count} posts from {posts['source']}.",
            },
        ],
    }


def _candidate_rows(field, history, schedule):
    top = field.head(15)
    comps = historical_comps(top, history)
    rows = []
    for player, matches in zip(top.to_dict("records"), comps):
        row = {key: player[key] for key in CANDIDATE_FIELDS}
        row.update({
            "name": player["player_display_name"],
            "stats": {key: player[key] for key in STATS},
            "historical_comps": matches,
            "remaining_schedule": schedule.get(player["team"], []),
        })
        rows.append(row)
    return rows


def _final_call(field, finish, simulations):
    """Name the model's winner from its own simulated finishes, with no betting odds."""
    odds = dict(zip(field.player_display_name, field.market_implied_prob))
    rows = finish.head(10).to_dict("records")
    for row in rows:
        row["market_prob"] = odds[row["name"]]
    return {"winner": rows[0]["name"], "simulations": simulations, "candidates": rows}


def update(offline=False):
    candidates, schedules, source = _load_field(offline)
    weeks = load_weeks(live=not offline)
    odds, headlines, posts, buzz = [
        json.loads((RAW_DIR / f"{name}_2026_w17.json").read_text(encoding="utf-8"))
        for name in ("odds", "headlines", "x_posts", "buzz")
    ]
    scores, method = _narratives(headlines, posts)
    meta = _metadata(schedules, source, odds, headlines, posts, method)
    remaining = get_remaining_schedule_2026(schedules)
    models = train_models(candidates)
    field = score_candidates(candidates.loc[candidates.season == 2026], *models)
    names = field.player_display_name
    # Keep unavailable prices as JSON null rather than inventing a quote.
    for key, column in [("implied_prob", "market_implied_prob"), ("american_odds", "market_odds_american")]:
        values = names.map(lambda name: odds["candidates"].get(name, {}).get(key))
        field[column] = values.astype(object).where(values.notna(), None)
    # Leave the score empty for players nobody collected coverage on.
    buzz_scores = names.map(lambda name: scores.get(name, {}).get("score"))
    field["narrative_score"] = buzz_scores.astype(object).where(buzz_scores.notna(), None)
    field["narrative_summary"] = names.map(lambda name: scores.get(name, {}).get("summary", ""))
    simulator = build_simulator(field, *models, schedules, weeks)
    finish = simulate_finish(field, models[0], schedules, weeks)
    dashboard = {
        "meta": meta,
        "candidates": _candidate_rows(field, candidates, remaining),
        "position_bias": position_bias(simulator["aware"]),
        "feature_weights": feature_weights(simulator["aware"]),
        "simulator": simulator,
        "final_call": _final_call(field, finish, SIMULATIONS),
        "buzz": buzz,
        "backtest": loso_backtest(candidates),
    }
    _write_json(PROCESSED / "backtest.json", dashboard["backtest"])
    _write_json(PROCESSED / "dashboard_data.json", dashboard)
    _write_json(SITE_DATA, dashboard)
    print(f"Updated {len(dashboard['candidates'])} candidates through Week {meta['completed_week']} "
          f"({source}), picked {dashboard['final_call']['winner']} and tested {dashboard['backtest']['seasons_tested']} past seasons.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use the local NFL parquet files only")
    update(offline=parser.parse_args().offline)
