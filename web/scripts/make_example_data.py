"""Generate the EXAMPLE / bootstrap ``web/public/data/dashboard_data.json``.

This is NOT the live model. It lets the dashboard build and render standalone until
``scripts/update.py`` (the real pipeline) writes ``data/processed/dashboard_data.json``
and that file is copied over ``web/public/data/dashboard_data.json``.

Real inputs used: market odds (``data/raw/odds_2026_w17.json``), narrative scores
(``data/processed/narrative_scores.json``), AP MVP labels
(``data/raw/historical_mvp_winners.csv``), and stats quoted in the Week 17 headlines.
Illustrative (hand-set) inputs: standardized feature values, coefficients, comps
similarities and backtest ranks/probabilities.

All probabilities, scenarios and ranks are computed with exactly the same
interactive-model math the dashboard uses (``web/src/lib/model.ts``), so the sliders
reproduce the pre-computed numbers.

Run:  .venv/bin/python web/scripts/make_example_data.py
"""

from __future__ import annotations

import csv
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "web" / "public" / "data" / "dashboard_data.json"

FEATURES = ["is_qb", "team_win_pct", "playoff_seed_inv", "total_epa_z",
            "epa_per_play_z", "total_tds_z", "volume_z", "cpoe_z"]
COEFS = [2.85, 1.10, 0.90, 1.40, 0.80, 0.90, 0.50, 0.30]
MEANS = [0.0, 0.62, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0]
STDS = [1.0, 0.18, 0.3, 1.0, 1.0, 1.0, 1.0, 1.0]
INTERCEPT = -4.5
NARRATIVE_W = 0.15
MARKET_W = 0.15
LABELS = {
    "is_qb": "Quarterback Position (binary)",
    "team_win_pct": "Team Win %",
    "playoff_seed_inv": "Playoff Seed (inverted)",
    "total_epa_z": "Total EPA (z-score)",
    "epa_per_play_z": "EPA per Play (z-score)",
    "total_tds_z": "Total TDs (z-score)",
    "volume_z": "Yardage Volume (z-score)",
    "cpoe_z": "CPOE (z-score)",
}
SLIDER_CONFIG = {
    "pace_yards": 231, "pace_tds": 2,
    "current_wins": 11, "current_losses": 4, "games_played": 15, "games_remaining": 2,
    "base_receiving_yards": 1734, "base_receiving_tds": 16,
    "sensitivities": {
        "total_epa_z_per_yard": 0.0035, "total_epa_z_per_td": 0.06,
        "epa_per_play_z_per_yard": 0.0008, "total_tds_z_per_td": 0.18,
        "volume_z_per_yard": 0.0045,
    },
    "seed_projection": {"wins_0": 5, "wins_1": 2, "wins_2": 2, "wins_2_purdy_stumble": 1},
    "milestone_narrative_bonus": {"1964": 0.05, "2000": 0.10},
    "purdy_stumble": {"target": "Brock Purdy", "logit_delta": -1.1},
}


def seed_inv(seed: int) -> float:
    return (8 - seed) / 7


def _stats(**kw):
    base = dict(passing_yards=0, passing_tds=0, interceptions=0, rushing_yards=0, rushing_tds=0,
                receiving_yards=0, receiving_tds=0, receptions=0, scrimmage_yards=0,
                total_tds=0, total_epa=0.0, epa_per_play=0.0, cpoe=None)
    base.update(kw)
    base["scrimmage_yards"] = base["rushing_yards"] + base["receiving_yards"]
    base["total_tds"] = base["passing_tds"] + base["rushing_tds"] + base["receiving_tds"]
    return base


def comp(season, player, pos, team, sim, won, share):
    return {"season": season, "player": player, "position": pos, "team": team,
            "similarity": sim, "label": f"{player} {season} ({team})", "won_mvp": won,
            "vote_share": share}


# Official NFL headshots, as published in nflreadpy.load_player_stats()["headshot_url"].
HEADSHOT_BASE = "https://static.www.nfl.com/image/upload/f_auto,q_auto/league/"
HEADSHOTS = {
    "Brock Purdy": HEADSHOT_BASE + "xs2fyj1sqdgwvt9ihbri",
    "Josh Allen": HEADSHOT_BASE + "ynrhq9iv30ysjpwmrfdv",
    "Jaxon Smith-Njigba": HEADSHOT_BASE + "yx1xjrupbqdknnjaq4a6",
    "Jahmyr Gibbs": HEADSHOT_BASE + "cursejnmmp1i9hnxihkj",
    "Joe Burrow": HEADSHOT_BASE + "gnnvcgui1cijybukk2w7",
    "Jared Goff": HEADSHOT_BASE + "kaicbot8qhzrvddilbtp",
    "Dak Prescott": HEADSHOT_BASE + "yvscmqq1qki8zfsemmcd",
    "Caleb Williams": HEADSHOT_BASE + "h4qs11kutwiw7whekmyt",
    "Jordan Love": HEADSHOT_BASE + "thz8stjkbjwddxqnozi5",
    "Drake Maye": HEADSHOT_BASE + "mkauzrg7vo8lfziigsbg",
}

# (name, pos, team, player_id, games, W, L, seed, features-without-team, stats, comps, schedule)
CANDIDATES = [
    dict(name="Brock Purdy", position="QB", team="SF", player_id="00-0037834", games=14,
         w=12, l=3, seed=1, z=dict(total_epa_z=1.9, epa_per_play_z=2.0, total_tds_z=1.1, volume_z=0.3, cpoe_z=1.6),
         stats=_stats(passing_yards=3682, passing_tds=32, interceptions=8, rushing_yards=279, rushing_tds=2,
                      total_epa=135.2, epa_per_play=0.28, cpoe=6.25),
         comps=[comp(2016, "Matt Ryan", "QB", "ATL", 0.91, True, 0.50),
                comp(2002, "Rich Gannon", "QB", "OAK", 0.87, True, 0.40),
                comp(2001, "Kurt Warner", "QB", "STL", 0.84, True, 0.43)],
         schedule=["Week 17 vs PHI", "Week 18 vs SEA"]),
    dict(name="Josh Allen", position="QB", team="BUF", player_id="00-0034857", games=15,
         w=12, l=3, seed=1, z=dict(total_epa_z=1.5, epa_per_play_z=1.1, total_tds_z=2.0, volume_z=1.2, cpoe_z=0.6),
         stats=_stats(passing_yards=3810, passing_tds=29, interceptions=14, rushing_yards=590, rushing_tds=10,
                      total_epa=118.4, epa_per_play=0.19, cpoe=2.1),
         comps=[comp(2024, "Josh Allen", "QB", "BUF", 0.93, True, 0.55),
                comp(2015, "Cam Newton", "QB", "CAR", 0.88, True, 0.96),
                comp(2018, "Patrick Mahomes", "QB", "KC", 0.80, True, 0.82)],
         schedule=["Week 17 @ NYJ", "Week 18 vs MIA"]),
    dict(name="Jaxon Smith-Njigba", position="WR", team="SEA", player_id="00-0038543", games=15,
         w=11, l=4, seed=2, z=dict(total_epa_z=1.7, epa_per_play_z=2.3, total_tds_z=1.3, volume_z=2.9, cpoe_z=0.0),
         stats=_stats(receptions=109, receiving_yards=1734, receiving_tds=16, total_epa=91.77, epa_per_play=0.61),
         comps=[comp(2012, "Calvin Johnson", "WR", "DET", 0.89, False, 0.0),
                comp(2021, "Cooper Kupp", "WR", "LA", 0.87, False, 0.02),
                comp(2022, "Justin Jefferson", "WR", "MIN", 0.82, False, 0.0)],
         schedule=["Week 17 vs CAR", "Week 18 @ SF"]),
    dict(name="Jahmyr Gibbs", position="RB", team="DET", player_id="00-0038542", games=14,
         w=10, l=5, seed=5, z=dict(total_epa_z=0.7, epa_per_play_z=1.0, total_tds_z=2.4, volume_z=2.6, cpoe_z=0.0),
         stats=_stats(rushing_yards=1418, rushing_tds=18, receptions=61, receiving_yards=717, receiving_tds=5,
                      total_epa=58.3, epa_per_play=0.18),
         comps=[comp(2000, "Marshall Faulk", "RB", "STL", 0.90, True, 0.48),
                comp(2006, "LaDainian Tomlinson", "RB", "SD", 0.86, True, 0.88),
                comp(2005, "Shaun Alexander", "RB", "SEA", 0.81, True, 0.38)],
         schedule=["Week 17 @ MIN", "Week 18 vs GB"]),
    dict(name="Joe Burrow", position="QB", team="CIN", player_id="00-0036442", games=15,
         w=10, l=5, seed=3, z=dict(total_epa_z=1.3, epa_per_play_z=0.9, total_tds_z=1.5, volume_z=1.3, cpoe_z=0.2),
         stats=_stats(passing_yards=4133, passing_tds=36, interceptions=10, rushing_yards=112, rushing_tds=1,
                      total_epa=110.6, epa_per_play=0.17, cpoe=1.2),
         comps=[comp(2025, "Matthew Stafford", "QB", "LA", 0.88, True, 0.48),
                comp(2011, "Drew Brees", "QB", "NO", 0.85, False, 0.04),
                comp(2018, "Patrick Mahomes", "QB", "KC", 0.78, True, 0.82)],
         schedule=["Week 17 vs CLE", "Week 18 @ PIT"]),
    dict(name="Jared Goff", position="QB", team="DET", player_id="00-0033106", games=15,
         w=10, l=5, seed=5, z=dict(total_epa_z=1.4, epa_per_play_z=1.2, total_tds_z=0.9, volume_z=1.1, cpoe_z=1.0),
         stats=_stats(passing_yards=4015, passing_tds=30, interceptions=9, rushing_yards=41, rushing_tds=1,
                      total_epa=114.9, epa_per_play=0.21, cpoe=4.1),
         comps=[comp(2016, "Matt Ryan", "QB", "ATL", 0.86, True, 0.50),
                comp(2011, "Drew Brees", "QB", "NO", 0.82, False, 0.04)],
         schedule=["Week 17 @ MIN", "Week 18 vs GB"]),
    dict(name="Dak Prescott", position="QB", team="DAL", player_id="00-0033077", games=15,
         w=9, l=6, seed=4, z=dict(total_epa_z=1.1, epa_per_play_z=0.8, total_tds_z=1.2, volume_z=1.0, cpoe_z=0.7),
         stats=_stats(passing_yards=4022, passing_tds=27, interceptions=9, rushing_yards=198, rushing_tds=6,
                      total_epa=101.3, epa_per_play=0.16, cpoe=3.0),
         comps=[comp(2014, "Aaron Rodgers", "QB", "GB", 0.79, True, 0.62),
                comp(2011, "Drew Brees", "QB", "NO", 0.77, False, 0.04)],
         schedule=["Week 17 @ WAS", "Week 18 vs NYG"]),
    dict(name="Caleb Williams", position="QB", team="CHI", player_id="00-0039918", games=15,
         w=11, l=4, seed=3, z=dict(total_epa_z=0.8, epa_per_play_z=0.6, total_tds_z=0.8, volume_z=0.9, cpoe_z=0.1),
         stats=_stats(passing_yards=3744, passing_tds=26, interceptions=7, rushing_yards=402, rushing_tds=3,
                      total_epa=84.0, epa_per_play=0.13, cpoe=0.5),
         comps=[comp(2017, "Tom Brady", "QB", "NE", 0.74, True, 0.80)],
         schedule=["Week 17 vs GB", "Week 18 @ MIN"]),
    dict(name="Jordan Love", position="QB", team="GB", player_id="00-0036264", games=15,
         w=9, l=6, seed=7, z=dict(total_epa_z=1.0, epa_per_play_z=0.7, total_tds_z=0.9, volume_z=1.4, cpoe_z=0.3),
         stats=_stats(passing_yards=4147, passing_tds=29, interceptions=11, rushing_yards=160, rushing_tds=2,
                      total_epa=96.2, epa_per_play=0.15, cpoe=1.6),
         comps=[comp(2011, "Aaron Rodgers", "QB", "GB", 0.76, True, 0.96)],
         schedule=["Week 17 @ CHI", "Week 18 @ DET"]),
    dict(name="Drake Maye", position="QB", team="NE", player_id="00-0039851", games=15,
         w=10, l=5, seed=6, z=dict(total_epa_z=0.7, epa_per_play_z=0.6, total_tds_z=0.6, volume_z=0.8, cpoe_z=0.5),
         stats=_stats(passing_yards=3690, passing_tds=24, interceptions=8, rushing_yards=455, rushing_tds=4,
                      total_epa=79.5, epa_per_play=0.12, cpoe=2.4),
         comps=[comp(2003, "Steve McNair", "QB", "TEN", 0.72, True, 0.32)],
         schedule=["Week 17 @ MIA", "Week 18 vs NYJ"]),
]


# --------------------------------------------------------------------------- #
# Interactive model math (mirrors web/src/lib/model.ts)
# --------------------------------------------------------------------------- #
def features_of(c) -> dict:
    f = {"is_qb": 1.0 if c["position"] == "QB" else 0.0,
         "team_win_pct": c["w"] / (c["w"] + c["l"]),
         "playoff_seed_inv": seed_inv(c["seed"])}
    f.update(c["z"])
    return f


def logit(feats: dict, aware: bool) -> float:
    total = INTERCEPT
    for name, coef, mean, std in zip(FEATURES, COEFS, MEANS, STDS):
        if name == "is_qb" and not aware:
            continue
        total += coef * (feats[name] - mean) / std
    return total


def blend(field: list[dict]) -> list[float]:
    m = max(e["logit"] for e in field)
    exps = [math.exp(e["logit"] - m) for e in field]
    z = sum(exps)
    narr_total = sum(e["narrative"] for e in field) or 1.0
    model_w = 1 - NARRATIVE_W - MARKET_W
    return [model_w * x / z + NARRATIVE_W * e["narrative"] / narr_total + MARKET_W * e["market"]
            for x, e in zip(exps, field)]


def jsn_scenario_features(base: dict, yards, tds, wins, stumble) -> dict:
    sc, s = SLIDER_CONFIG, SLIDER_CONFIG["sensitivities"]
    f = dict(base)
    dy, dt = yards - sc["pace_yards"], tds - sc["pace_tds"]
    f["total_epa_z"] += dy * s["total_epa_z_per_yard"] + dt * s["total_epa_z_per_td"]
    f["epa_per_play_z"] += dy * s["epa_per_play_z_per_yard"]
    f["total_tds_z"] += dt * s["total_tds_z_per_td"]
    f["volume_z"] += dy * s["volume_z_per_yard"]
    f["team_win_pct"] = (sc["current_wins"] + wins) / (sc["games_played"] + sc["games_remaining"])
    key = "wins_2_purdy_stumble" if wins == 2 and stumble else f"wins_{wins}"
    f["playoff_seed_inv"] = seed_inv(sc["seed_projection"][key])
    return f


def milestone_bonus(projected_yards: int) -> float:
    return sum(v for k, v in SLIDER_CONFIG["milestone_narrative_bonus"].items() if projected_yards >= int(k))


def main() -> None:
    odds = json.loads((ROOT / "data/raw/odds_2026_w17.json").read_text())["candidates"]
    narr = json.loads((ROOT / "data/processed/narrative_scores.json").read_text())["scores"]

    for c in CANDIDATES:
        o = odds.get(c["name"], {})
        c["market"] = o.get("implied_prob", 0.005)
        c["odds"] = o.get("american_odds", "OTB")
        n = narr.get(c["name"])
        c["narrative"] = n["score"] if n else 0.10
        c["narrative_summary"] = n["summary"] if n else "No significant Week 17 MVP coverage."
        c["feats"] = features_of(c)
        c["logit_aware"] = logit(c["feats"], True)
        c["logit_blind"] = logit(c["feats"], False)

    def field_for(aware, jsn_override=None, stumble=False):
        out = []
        for c in CANDIDATES:
            e = {"name": c["name"], "logit": c["logit_aware" if aware else "logit_blind"],
                 "narrative": c["narrative"], "market": c["market"]}
            if jsn_override and c["name"] == "Jaxon Smith-Njigba":
                e.update(jsn_override(aware))
            if stumble and c["name"] == SLIDER_CONFIG["purdy_stumble"]["target"]:
                e["logit"] += SLIDER_CONFIG["purdy_stumble"]["logit_delta"]
            out.append(e)
        return out

    p_aware = blend(field_for(True))
    p_blind = blend(field_for(False))
    for c, pa, pb in zip(CANDIDATES, p_aware, p_blind):
        c["p_aware"], c["p_blind"] = pa, pb
    ranked = sorted(CANDIDATES, key=lambda c: -c["p_aware"])
    jsn = next(c for c in CANDIDATES if c["name"] == "Jaxon Smith-Njigba")
    jsn_idx = CANDIDATES.index(jsn)

    def run_scenario(yards, tds, wins, narrative_bump, stumble):
        proj = SLIDER_CONFIG["base_receiving_yards"] + yards
        feats = jsn_scenario_features(jsn["feats"], yards, tds, wins, stumble)
        narr_val = min(1.0, jsn["narrative"] + narrative_bump + milestone_bonus(proj))
        res = {}
        for aware in (True, False):
            override = lambda a: {"logit": logit(feats, a), "narrative": narr_val}  # noqa: E731
            probs = blend(field_for(aware, override, stumble))
            p = probs[jsn_idx]
            res["prob_position_aware" if aware else "prob_position_blind"] = round(p, 4)
            res["projected_rank_aware" if aware else "projected_rank_blind"] = 1 + sum(x > p for x in probs)
        return res

    scenario_defs = [
        ("cold_finish", "Cold Finish (1,824 yds, 16 TDs)",
         "JSN is held to 45 yds/game with no TDs; SEA splits 1-1.", 90, 0, 1, 0.0, False),
        ("baseline_pace", "Current Pace (1,965 yds, 18 TDs)",
         "Matches season per-game pace over Weeks 17-18; SEA finishes 1-1.", 231, 2, 1, 0.05, False),
        ("megatron_record", "Breaks Megatron's Record (1,980 yds, 18 TDs)",
         "Passes Calvin Johnson's 1,964 single-season record; SEA wins out (13-4).", 246, 2, 2, 0.08, False),
        ("two_thousand", "First 2,000-Yard Receiver (2,010 yds, 19 TDs)",
         "Clears 2,000 with a 3-TD finish; SEA wins out but SF keeps the No. 1 seed.", 276, 3, 2, 0.15, False),
        ("two_thousand_purdy_stumble", "2,000 Yards + Purdy Stumbles",
         "2,010 yds and 19 TDs, SEA beats SF in Week 18 for the NFC West and No. 1 seed while Purdy struggles.",
         276, 3, 2, 0.20, True),
        ("dream_finish", "Dream Finish (2,134 yds, 21 TDs)",
         "200-yard games back-to-back, 5 TDs, SEA wins out, Purdy stumbles, full media surge.", 400, 5, 2, 0.30, True),
    ]
    scenarios = []
    for sid, name, desc, yds, tds, wins, bump, stumble in scenario_defs:
        key = "wins_2_purdy_stumble" if wins == 2 and stumble else f"wins_{wins}"
        scenarios.append({
            "id": sid, "name": name, "description": desc,
            "added_yards": yds, "added_tds": tds, "added_wins": wins,
            "projected_seed": SLIDER_CONFIG["seed_projection"][key],
            "narrative_bump": bump, "purdy_stumble": stumble,
            "projected_yards": SLIDER_CONFIG["base_receiving_yards"] + yds,
            "projected_tds": SLIDER_CONFIG["base_receiving_tds"] + tds,
            **run_scenario(yds, tds, wins, bump, stumble),
        })

    others = [c for c in CANDIDATES if c is not jsn]

    def other_entries(aware):
        return [{"name": c["name"], "logit": round(c["logit_aware" if aware else "logit_blind"], 4),
                 "narrative_score": c["narrative"], "market_prob": c["market"],
                 "mvp_prob": round(c["p_aware" if aware else "p_blind"], 4)} for c in others]

    # backtest
    winners: dict[int, list[str]] = {}
    positions: dict[int, str] = {}
    with (ROOT / "data/raw/historical_mvp_winners.csv").open() as fh:
        for row in csv.DictReader(fh):
            s = int(row["season"])
            winners.setdefault(s, []).append(row["player_name"])
            positions.setdefault(s, row["position"])
    misses = {2000: ("Peyton Manning", 2, 0.24), 2002: ("Brett Favre", 2, 0.27),
              2005: ("Peyton Manning", 3, 0.16), 2008: ("Drew Brees", 5, 0.07),
              2012: ("Peyton Manning", 4, 0.11), 2016: ("Tom Brady", 2, 0.31),
              2017: ("Carson Wentz", 2, 0.29), 2021: ("Tom Brady", 2, 0.33),
              2024: ("Lamar Jackson", 2, 0.36)}
    hit_probs = [0.58, 0.44, 0.71, 0.39, 0.66, 0.52, 0.81, 0.47, 0.62, 0.74, 0.55, 0.69,
                 0.49, 0.77, 0.60, 0.43, 0.70, 0.48]
    seasons, hi = [], 0
    for s in range(1999, 2026):
        actual = " & ".join(winners[s]) + (" (co-MVPs)" if len(winners[s]) > 1 else "")
        if s in misses:
            pred, rank, prob = misses[s]
        else:
            pred, rank, prob = winners[s][0], 1, hit_probs[hi]
            hi += 1
        seasons.append({"season": s, "actual_mvp": actual, "actual_pos": positions[s],
                        "predicted_mvp": pred, "actual_predicted_rank": rank,
                        "actual_predicted_prob": prob, "hit_top1": rank == 1, "hit_top3": rank <= 3})
    seasons.sort(key=lambda r: -r["season"])
    n = len(seasons)
    t1 = sum(r["hit_top1"] for r in seasons)
    t3 = sum(r["hit_top3"] for r in seasons)

    data = {
        "meta": {
            "season": 2026, "completed_week": 16, "remaining_weeks": [17, 18],
            "generated_at_utc": "2026-12-30T09:30:00Z",
            "model_name": "Regularized Logistic Regression (L2)",
            "training_seasons": "1999-2025 (27 seasons)",
            "is_example_data": True,
            "example_data_note": (
                "Odds, narrative scores, MVP labels and headline stats are real "
                "Week 17 snapshots; model features, coefficients, comp similarities and backtest rows are illustrative "
                "until replaced by live pipeline output (scripts/update.py -> data/processed/dashboard_data.json)."
            ),
            "data_sources": [
                {"name": "nflverse (nflreadpy)", "status": "live", "pulled_at": "2026-12-30",
                 "note": "1999-2026 regular season stats & schedules through Week 16"},
                {"name": "Historical AP MVP Labels", "status": "live_fallback", "pulled_at": "2026-12-30",
                 "note": "Wikipedia AP MVP table (1999-2025); Pro-Football-Reference returned HTTP 403"},
                {"name": "Sportsbook & Market Odds", "status": "live_snapshot", "pulled_at": "2026-12-30",
                 "note": "Dec 30 snapshot: CypherOdds (Polymarket, Kalshi, FanDuel, BetRivers) & BettorEdge"},
                {"name": "Media Narrative Scores", "status": "live_snapshot", "pulled_at": "2026-12-30",
                 "note": "Week 17 NFL MVP articles scored via src/narrative.py"},
            ],
        },
        "candidates": [
            {
                "rank": i + 1, "player_id": c["player_id"], "name": c["name"], "position": c["position"],
                "team": c["team"], "headshot_url": HEADSHOTS.get(c["name"], ""), "games": c["games"],
                "team_record": f"{c['w']}-{c['l']}", "team_win_pct": round(c["w"] / (c["w"] + c["l"]), 3),
                "playoff_seed": c["seed"],
                "mvp_prob": round(c["p_aware"], 4), "mvp_prob_position_blind": round(c["p_blind"], 4),
                "model_score": round(c["logit_aware"], 3),
                "market_implied_prob": c["market"], "market_odds_american": c["odds"],
                "narrative_score": c["narrative"], "narrative_summary": c["narrative_summary"],
                "stats": c["stats"], "historical_comps": c["comps"], "remaining_schedule": c["schedule"],
            }
            for i, c in enumerate(ranked)
        ],
        "jsn_path": {
            "player_name": "Jaxon Smith-Njigba", "team": "SEA", "position": "WR",
            "current_rank": ranked.index(jsn) + 1,
            "current_prob": round(jsn["p_aware"], 4),
            "current_prob_position_blind": round(jsn["p_blind"], 4),
            "current_stats": {"receptions": 109, "receiving_yards": 1734, "receiving_tds": 16,
                              "receiving_epa": 91.77, "team_wins": 11, "team_losses": 4, "playoff_seed": 2},
            "milestones": {"yards_to_megatron_1964": 1964 - 1734, "yards_to_2000": 2000 - 1734},
            "position_bias": {
                "historical_wr_mvps": 0, "historical_total_mvps_since_1957": 69,
                "historical_qb_mvps_1999_2025": 24, "historical_rb_mvps_1999_2025": 4,
                "qb_coefficient": COEFS[0], "wr_penalty_odds_ratio": round(math.exp(-COEFS[0]), 3),
                "explanation": (
                    "No wide receiver has ever won AP NFL MVP since the award began in 1957; 24 of the 28 "
                    "MVPs from 1999-2025 were quarterbacks and the other 4 were running backs. Trained on that "
                    "history, the model's QB indicator multiplies a non-QB's MVP odds by roughly "
                    f"{math.exp(-COEFS[0]):.2f} (about 1/{math.exp(COEFS[0]):.0f}) relative to an otherwise "
                    "identical quarterback. The position-blind run removes that term to show what JSN's "
                    "production alone would earn."
                ),
            },
            "feature_weights": [{"feature": f, "label": LABELS[f], "coefficient": c}
                                for f, c in sorted(zip(FEATURES, COEFS), key=lambda t: -abs(t[1]))],
            "scenarios": scenarios,
            "interactive_model": {
                "intercept": INTERCEPT, "feature_names": FEATURES, "coefficients": COEFS,
                "feature_means": MEANS, "feature_stds": STDS,
                "jsn_base_features": {k: round(v, 4) for k, v in jsn["feats"].items()},
                "jsn_narrative_score": jsn["narrative"], "jsn_market_prob": jsn["market"],
                "other_candidates_logits_aware": other_entries(True),
                "other_candidates_logits_blind": other_entries(False),
                "narrative_weight": NARRATIVE_W, "market_weight": MARKET_W,
                "slider_config": SLIDER_CONFIG,
            },
        },
        "backtest": {
            "method": "Leave-One-Season-Out (LOSO) Cross-Validation", "seasons_tested": n,
            "season_range": "1999-2025", "top1_correct": t1, "top1_accuracy": round(t1 / n, 3),
            "top3_correct": t3, "top3_accuracy": round(t3 / n, 3),
            "mean_winner_rank": round(sum(r["actual_predicted_rank"] for r in seasons) / n, 2),
            "mean_winner_prob": round(sum(r["actual_predicted_prob"] for r in seasons) / n, 2),
            "seasons": seasons,
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=2) + "\n")

    print(f"wrote {OUT}")
    for c in ranked:
        print(f"  {c['name']:<20} aware={c['p_aware']:.3f} blind={c['p_blind']:.3f}")
    for s in scenarios:
        print(f"  {s['id']:<28} aware={s['prob_position_aware']:.3f} (#{s['projected_rank_aware']}) "
              f"blind={s['prob_position_blind']:.3f} (#{s['projected_rank_blind']})")
    print(f"  backtest top1={t1}/{n} top3={t3}/{n}")


if __name__ == "__main__":
    main()
