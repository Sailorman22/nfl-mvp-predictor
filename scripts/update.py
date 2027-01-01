"""Refresh the 2026 dashboard. Runs every day. Use --offline to rebuild from stored data only."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import warnings

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.buzz import exec_shares, pick_headlines, recent_takes, refresh_headlines, refresh_market, score, with_execs
from src.data_pipeline import (
    RAW_DIR, build_candidates, get_remaining_schedule_2026, load_data, load_weeks,
)
from src.model import historical_comps, loso_backtest, score_candidates, train_models
from src.simulator import (
    SIMULATIONS, build_simulator, feature_weights, play_out, position_bias, simulate_finish,
)

PROCESSED = ROOT / "data" / "processed"
SITE_DATA = ROOT / "web" / "public" / "data" / "dashboard_data.json"
JSN = "Jaxon Smith-Njigba"
COVERED = 15
STATS = [
    "passing_yards", "passing_tds", "interceptions", "rushing_yards", "rushing_tds",
    "receiving_yards", "receiving_tds", "receptions", "scrimmage_yards", "total_tds",
    "total_epa", "epa_per_play", "cpoe",
]
CANDIDATE_FIELDS = [
    "rank", "player_id", "position", "team", "headshot_url", "games", "team_record",
    "team_win_pct", "playoff_seed", "mvp_prob", "mvp_prob_position_blind", "mvp_prob_today",
    "mvp_prob_with_execs", "mvp_prob_position_blind_with_execs", "exec_share", "model_score",
    "market_implied_prob", "buzz", "headlines",
]


def _utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _write_json(path, payload):
    content = json.dumps(payload, indent=2, ensure_ascii=False, allow_nan=False)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(content + "\n", encoding="utf-8")
    temp.replace(path)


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


def _metadata(schedules, source, market, news):
    games = schedules.loc[schedules.season.eq(2026) & schedules.game_type.eq("REG")]
    played = games.home_score.notna() & games.away_score.notna()
    complete = played.groupby(games.week).all()
    week = int(complete[complete].index.max())
    remaining = sorted(int(w) for w in complete[~complete].index)
    generated = _utc_now()
    live = source == "live"
    return {
        "season": 2026,
        "completed_week": week,
        "remaining_weeks": remaining,
        "generated_at_utc": generated,
        "model_name": "Vote-share choice model (multinomial logit)",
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
                "name": "Historical MVP votes", "status": "live_snapshot", "pulled_at": "2026-12-30",
                "note": "Every player who received AP votes, 1999-2025. From the Pro-Football-Reference "
                        "tables collected at github.com/jjrawci/NFL-mvp-model, checked against two other sources.",
            },
            {
                "name": "Offensive Player of the Year winners", "status": "live_snapshot",
                "pulled_at": "2026-12-30",
                "note": "Wikipedia AP OPOY table (1999-2025). Used to label similar seasons.",
            },
            {
                "name": "Media buzz", "status": "live" if live else "live_snapshot",
                "pulled_at": news["pulled_at_utc"],
                "note": f"{len(news['headlines'])} headlines from one Google News search for "
                        "\"NFL MVP\" over seven days. Buzz is the share that name a player.",
            },
            {
                "name": "Prediction market", "status": "live" if live else "live_snapshot",
                "pulled_at": market["pulled_at_utc"],
                "note": "Polymarket prices, shown for comparison only and never used in a prediction.",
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


def _final_call(field, finish, playback, simulations, players):
    """Name the model's winner from its own simulated finishes, with no betting odds."""
    odds = dict(zip(field.player_display_name, field.market_implied_prob))
    rows = finish.head(10).to_dict("records")
    for row in rows:
        row["market_prob"] = odds[row["name"]]
    # The field on the site only holds the listed players.
    samples = [
        {**row, "chances": {name: row["chances"][name] for name in players}}
        for row in playback if row["winner"] in players
    ]
    return {"winner": rows[0]["name"], "simulations": simulations, "candidates": rows, "samples": samples}


def update(offline=False):
    candidates, schedules, source = _load_field(offline)
    weeks = load_weeks(live=not offline)
    news, market = refresh_headlines(live=not offline), refresh_market(live=not offline)
    takes = json.loads((RAW_DIR / "takes.json").read_text(encoding="utf-8"))
    meta = _metadata(schedules, source, market, news)
    remaining = get_remaining_schedule_2026(schedules)
    models = train_models(candidates)
    field = score_candidates(candidates.loc[candidates.season == 2026], *models)
    votes = takes["poll"]["votes"]
    execs = exec_shares(field.player_display_name.tolist(), votes)
    finish, playback = simulate_finish(field, *models, schedules, weeks, execs)
    field = play_out(field, finish)
    names = field.player_display_name
    # Keep unavailable prices as JSON null rather than inventing a quote.
    prices = names.map(market["prices"])
    field["market_implied_prob"] = prices.astype(object).where(prices.notna(), None)
    covered = names.head(COVERED).tolist()
    talk = score(news, covered)
    field["buzz"] = names.map(lambda name: talk.get(name, {}).get("share", 0.0))
    field["headlines"] = names.map(lambda name: talk.get(name, {}).get("headlines", 0))
    today = meta["generated_at_utc"][:10]
    field["exec_share"] = names.map(execs)
    for column in ("mvp_prob", "mvp_prob_position_blind"):
        field[f"{column}_with_execs"] = names.map(with_execs(dict(zip(names, field[column])), votes))
    simulator = build_simulator(field, *models, schedules, weeks)
    listed = [player["name"] for player in simulator["players"]]
    items = [*recent_takes(takes["takes"], today), *pick_headlines(news, listed)]
    dashboard = {
        "meta": meta,
        "candidates": _candidate_rows(field, candidates, remaining),
        "position_bias": position_bias(models[0]),
        "feature_weights": feature_weights(models[0]),
        "simulator": simulator,
        "final_call": _final_call(field, finish, playback, SIMULATIONS, listed),
        "buzz": {
            "updated": news["pulled_at_utc"], "headlines": len(news["headlines"]),
            "poll": takes["poll"], "items": sorted(items, key=lambda i: i["date"], reverse=True),
        },
        "backtest": loso_backtest(candidates),
        "poll_test": json.loads((PROCESSED / "poll_test.json").read_text(encoding="utf-8")),
    }
    _write_json(PROCESSED / "backtest.json", dashboard["backtest"])
    _write_json(PROCESSED / "dashboard_data.json", dashboard)
    _write_json(SITE_DATA, dashboard)
    print(f"Updated {len(dashboard['candidates'])} candidates through Week {meta['completed_week']} "
          f"({source}), picked {dashboard['final_call']['winner']} and tested {dashboard['backtest']['seasons_tested']} past seasons.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Use stored files only, without any downloads")
    update(offline=parser.parse_args().offline)
