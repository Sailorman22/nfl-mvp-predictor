"""End-to-end checks against the Week 16 snapshot and the dashboard contract."""

from datetime import datetime
import json
from pathlib import Path
import sys
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest
from scipy.special import softmax

from src.data_pipeline import (
    _DIVISIONS, build_candidates, compute_team_records, load_data, load_weeks,
)
from src.model import (
    _fit, FEATURES, historical_comps, loso_backtest, score_candidates, train_models,
)
from src import simulator
from src.simulator import (
    GAME_LIMITS, remaining_games, simulate_finish,
)

ROOT = Path(__file__).resolve().parents[1]
PROCESSED = ROOT / "data" / "processed"
JSN = "Jaxon Smith-Njigba"
RAW = ROOT / "data" / "raw"


@pytest.fixture(scope="module")
def candidates():
    return build_candidates(*load_data())


@pytest.fixture(scope="module")
def models(candidates):
    return train_models(candidates)


@pytest.fixture(scope="module")
def field(candidates, models):
    return score_candidates(candidates.loc[candidates.season == 2026], *models)


@pytest.fixture(scope="module")
def dashboard():
    return json.loads((PROCESSED / "dashboard_data.json").read_text(encoding="utf-8"))


def test_positional_production(candidates):
    columns = ["total_epa_z", "epa_per_play_z", "total_tds_z", "volume_z", "turnovers_z"]
    groups = candidates.groupby([candidates.season, candidates.position.replace({"TE": "WR"})])
    np.testing.assert_allclose(groups[columns].mean(), 0, atol=1e-12)
    np.testing.assert_allclose(groups[columns].std(ddof=0), 1, atol=1e-12)
    assert candidates.loc[candidates.position != "QB", "cpoe_z"].eq(0).all()


def test_extra_game_at_the_same_pace_changes_nothing():
    """A Thursday game must not move a player who only kept up his usual pace."""
    players, schedules = load_data()
    before = build_candidates(players, schedules)
    burrow = before.loc[(before.season == 2026) & (before.player_display_name == "Joe Burrow")].iloc[0]
    games = burrow.team_wins + burrow.team_losses + burrow.team_ties
    totals = ["passing_yards", "rushing_yards", "receiving_yards", "passing_tds", "rushing_tds",
              "receiving_tds", "passing_interceptions", "fumbles_lost_total"]
    todo = (schedules.season == 2026) & schedules.home_score.isna() & (
        (schedules.home_team == "CIN") | (schedules.away_team == "CIN"))
    game = schedules.loc[schedules.index[todo][0]]
    schedules.loc[game.name, ["home_score", "away_score"]] = (20, 20)
    players[totals] = players[totals].astype(float)
    now = before.loc[before.season == 2026].drop_duplicates("team").set_index("team")
    for team in (game.home_team, game.away_team):
        # A team with no candidates can't affect the comparison.
        if team in now.index:
            played = now.loc[team, ["team_wins", "team_losses", "team_ties"]].sum()
            mine = (players.season == 2026) & (players.recent_team == team)
            players.loc[mine, totals] *= (played + 1) / played
    after = build_candidates(players, schedules)
    row = after.loc[(after.season == 2026) & (after.player_display_name == "Joe Burrow")].iloc[0]
    assert row.team_wins + row.team_losses + row.team_ties == games + 1
    for name in ("total_tds_z", "volume_z", "turnovers_z"):
        assert row[name] == pytest.approx(burrow[name])


def test_full_field_probabilities(field):
    for column in ("mvp_prob", "mvp_prob_position_blind"):
        assert field[column].between(0, 1).all()
        assert field[column].sum() == pytest.approx(1)
    jsn = field.loc[field.player_display_name == JSN].iloc[0]
    assert jsn.mvp_prob_position_blind > 1.5 * jsn.mvp_prob


def test_historical_comps(field, candidates):
    leaders = field.head(15)
    matches = historical_comps(leaders, candidates)
    history = candidates.loc[candidates.season < 2026]
    peer_group = dict(zip(zip(history.season, history.player_display_name), history.peer_group))
    awards = set()
    for player, comps in zip(leaders.itertuples(), matches):
        assert len(comps) == 10
        assert all(peer_group[c["season"], c["player"]] == player.peer_group for c in comps)
        scores = [c["similarity"] for c in comps]
        assert scores == sorted(scores, reverse=True) and 0 < scores[-1] <= scores[0] <= 1
        awards.update(tuple(c["awards"]) for c in comps)
    # The pool now holds ordinary seasons, OPOY seasons and MVP seasons.
    assert {(), ("OPOY",), ("MVP", "OPOY")} <= awards
    jsn = matches[list(leaders.player_display_name).index(JSN)]
    assert (jsn[0]["player"], jsn[0]["season"], jsn[0]["awards"]) == ("Cooper Kupp", 2021, ["OPOY"])


def test_votes_match_the_winners(candidates):
    votes = pd.read_csv(RAW / "historical_mvp_votes.csv")
    winners = pd.read_csv(RAW / "historical_mvp_winners.csv")
    assert set(votes.season) == set(range(1999, 2026))
    for winner in winners.itertuples():
        season = votes.loc[votes.season == winner.season]
        row = season.loc[season.player_name == winner.player_name].iloc[0]
        assert row.points == season.points.max()
        assert row.first_place_votes == winner.votes_won
    # Most vote-getters are candidates here. The rest are mainly defenders.
    assert (candidates.vote_points > 0).sum() >= 114


def test_loso(candidates, dashboard):
    result = loso_backtest(candidates)
    assert result["seasons_tested"] == len(result["seasons"]) == 27
    assert {s["season"] for s in result["seasons"]} == set(range(1999, 2026))
    assert result["top1_correct"] >= 21
    assert result["top3_correct"] >= 24
    forecast = result["forecast"]
    assert (forecast["seasons_tested"], forecast["top1_correct"]) == (19, 14)
    saved = json.loads((PROCESSED / "backtest.json").read_text(encoding="utf-8"))
    assert saved == dashboard["backtest"]
    for k in ("top1_correct", "top3_correct", "mean_winner_rank", "mean_winner_prob"):
        assert saved[k] == pytest.approx(result[k])


def test_stats_point_the_right_way(models):
    for model in models:
        weights = dict(zip(model.features, model.coefficients))
        assert weights["turnovers_z"] < 0
        assert all(v >= 0 for k, v in weights.items() if k not in ("turnovers_z", "is_receiver"))


def test_no_position_is_overrated(candidates):
    """Held-out chances should add up to roughly the votes each position really got."""
    past = candidates.loc[candidates.season < 2026]
    expected = dict.fromkeys(("QB", "RB", "WR/TE"), 0.0)
    for year in range(1999, 2026):
        test = past.loc[past.season == year]
        chances = softmax(_fit(past.loc[past.season != year], FEATURES, year).score(test))
        for group, chance in zip(test.peer_group, chances):
            expected[group] += chance
    share = past.vote_points / past.groupby("season").vote_points.transform("sum")
    for group, total in share.groupby(past.peer_group).sum().items():
        assert expected[group] == pytest.approx(total, abs=0.75), group


def test_position_bias(field, models, dashboard):
    aware, _ = models
    cases = pd.concat([field.head(1)] * 3, ignore_index=True)
    cases["is_qb"], cases["is_receiver"] = [1, 0, 0], [0, 0, 1]
    qb, back, receiver = aware.score(cases)
    bias = dashboard["position_bias"]
    assert bias["rb_vs_qb_odds"] == pytest.approx(np.exp(back - qb))
    assert bias["receiver_vs_qb_odds"] == pytest.approx(np.exp(receiver - qb))
    assert (bias["qb_mvps_since_1999"], bias["rb_mvps_since_1999"]) == (24, 4)
    assert [w["feature"] for w in dashboard["feature_weights"]] == FEATURES


@pytest.mark.parametrize("mode", ["aware", "blind"])
def test_simulator_reproduces_the_model(dashboard, mode):
    sim = dashboard["simulator"]
    params = sim[mode]
    listed = {row["name"]: row for row in sim["field"]}
    if mode == "aware":
        today = dict(zip(listed, softmax([row[mode] for row in sim["field"]])))
        for row in dashboard["candidates"]:
            assert today[row["name"]] == pytest.approx(row["mvp_prob_today"])
    assert sum(r[f"prob_{mode}"] for r in sim["field"]) == pytest.approx(1)
    records = {t["team"]: t["wins"] / (t["wins"] + t["losses"] + t["ties"]) for t in sim["teams"]}
    for player in sim["players"]:
        base = np.array([player["base"][name] for name in params["feature_names"]])
        z = (base - params["feature_means"]) / params["feature_stds"]
        assert np.dot(params["coefficients"], z) == pytest.approx(listed[player["name"]][mode])
        wins = (records[player["team"]] - sim["win_pct"]["mean"]) / sim["win_pct"]["std"]
        assert wins == pytest.approx(player["base"]["wins_z"])


def test_only_reachable_seeds(dashboard):
    sim = dashboard["simulator"]
    assert len(sim["seeds"]) == 2 ** len(sim["games"])
    teams = [t["team"] for t in sim["teams"]]
    reachable = {team: {row[i] for row in sim["seeds"]} for i, team in enumerate(teams)}
    assert reachable["SEA"] == set("5678")  # Three games behind the 49ers with two left.
    assert reachable["SF"] == set("12")
    nfc = {t for division, names in _DIVISIONS.items() if division.startswith("NFC") for t in names.split()}
    for row in sim["seeds"]:
        for conference in (nfc, set(teams) - nfc):
            made_it = [row[i] for i, t in enumerate(teams) if t in conference and row[i] != "8"]
            assert len(made_it) == len(set(made_it))


def test_seed_table_matches_the_standings(field, models, dashboard):
    schedules, weeks = load_data()[1], load_weeks()
    games = remaining_games(schedules)
    sim = dashboard["simulator"]
    ids = [g["id"] for g in sim["games"]]
    row = 2 ** len(ids) - 1  # Every listed home team wins.
    final = schedules.copy()
    for g in games:
        won = g["id"] in ids or g["home_win_prob"] >= 0.5
        final.loc[final.game_id == g["id"], ["home_score", "away_score"]] = (27, 20) if won else (20, 27)
    records = compute_team_records(final)
    seeds = records.loc[records.season == 2026].set_index("team").playoff_seed
    assert sim["seeds"][row] == "".join(str(seeds[t["team"]]) for t in sim["teams"])


def test_player_limits(dashboard):
    for player in dashboard["simulator"]["players"]:
        yards, tds = GAME_LIMITS[player["position"]]
        assert player["max_yards"] == yards * player["games_left"]
        assert player["pace_yards"] <= player["max_yards"] and player["pace_tds"] <= player["max_tds"]
        assert player["best_yards"] <= yards and player["best_tds"] <= tds


def test_final_call(field, models, dashboard):
    schedules, weeks = load_data()[1], load_weeks()
    votes = {row["name"]: row["execs"] for row in dashboard["simulator"]["field"]}
    finish, _ = simulate_finish(field, *models, schedules, weeks, votes, simulations=3000, seed=3)
    assert finish.leads.sum() == 3000
    assert finish.lead_share.sum() == pytest.approx(1)
    assert finish.avg_prob.sum() == pytest.approx(1)
    call = dashboard["final_call"]
    assert call["winner"] == call["candidates"][0]["name"] == finish.name[0]
    assert call["candidates"][0]["lead_share"] == pytest.approx(finish.lead_share[0], abs=0.1)


def test_published_chances_play_out_the_season(field, models, dashboard):
    """The headline number averages every finish, and the ranking follows it."""
    rows = dashboard["candidates"]
    averages = {row["name"]: row["avg_prob"] for row in dashboard["final_call"]["candidates"]}
    for row in rows:
        if row["name"] in averages:
            assert row["mvp_prob"] == pytest.approx(averages[row["name"]])
    chances = [row["mvp_prob"] for row in rows]
    assert chances == sorted(chances, reverse=True)
    for row in rows:
        for column in ("mvp_prob", "mvp_prob_position_blind"):
            assert row[f"{column}_with_execs"] == pytest.approx((row[column] + row["exec_share"]) / 2)
    assert [r["rank"] for r in rows] == list(range(1, len(rows) + 1))
    # With no games left, playing out the season changes nothing.
    schedules, weeks = load_data()[1], load_weeks()
    schedules = schedules.assign(home_score=schedules.home_score.fillna(20), away_score=schedules.away_score.fillna(17))
    done, _ = simulate_finish(field, *models, schedules, weeks, simulations=10)
    after = simulator.play_out(field, done)
    np.testing.assert_allclose(after.mvp_prob, after.mvp_prob_today, rtol=1e-6)


def test_batches_do_not_depend_on_cores(field, models, monkeypatch):
    schedules, weeks = load_data()[1], load_weeks()
    monkeypatch.setattr(simulator, "BATCH", 40)
    split = simulate_finish(field, *models, schedules, weeks, simulations=100)
    monkeypatch.setattr(simulator.os, "cpu_count", lambda: 1)
    single = simulate_finish(field, *models, schedules, weeks, simulations=100)
    assert split[0].equals(single[0]) and split[1] == single[1]
    assert split[0].leads.sum() == 100


def test_playback_is_real_and_includes_rare_winners(dashboard):
    call = dashboard["final_call"]
    listed = {p["name"] for p in dashboard["simulator"]["players"]}
    assert sum(row["leads"] for row in call["candidates"]) <= call["simulations"] == 1_000_000
    winners = {row["name"] for row in call["candidates"] if row["leads"] and row["name"] in listed}
    assert {s["winner"] for s in call["samples"]} == winners
    for sample in call["samples"]:
        assert 1 <= sample["finish"] <= call["simulations"]
        assert max(sample["chances"], key=sample["chances"].get) == sample["winner"]


def test_buzz_is_sourced_and_balanced(dashboard):
    names = {row["name"] for row in dashboard["simulator"]["field"]}
    assert set(dashboard["buzz"]["poll"]["votes"]) <= names
    items = dashboard["buzz"]["items"]
    for item in items:
        assert item["player"] in names and item["url"].startswith("https://")
        # Two hand-picked quotes and one headline at most, whoever the player is.
        assert sum(other["player"] == item["player"] for other in items) <= 3
    assert all(0 <= row["buzz"] <= 1 for row in dashboard["candidates"])


def _check_example(actual, example, key=""):
    """Check all required keys and types recursively against the contract's JSON example."""
    if actual is None and key in ("market_implied_prob", "market_prob"):
        return  # Not all players have a quoted price.
    if isinstance(example, dict):
        assert isinstance(actual, dict)
        assert example.keys() <= actual.keys()
        for name, value in example.items():
            _check_example(actual[name], value, name)
    elif isinstance(example, list):
        assert isinstance(actual, list)
        if example:
            assert actual
            for item in actual:
                _check_example(item, example[0], key)
    elif type(example) is float:
        assert type(actual) in (int, float) and np.isfinite(actual)
    else:
        assert type(actual) is type(example)


def test_dashboard_schema_and_headshots(dashboard, field):
    contract = (ROOT / "docs" / "SCHEMA.md").read_text(encoding="utf-8").split("```json", 1)[1].split("```", 1)[0]
    _check_example(dashboard, json.loads(contract))
    meta = dashboard["meta"]
    assert (meta["season"], meta["completed_week"], meta["remaining_weeks"]) == (2026, 16, [17, 18])
    assert len(meta["data_sources"]) == 6
    for source in meta["data_sources"]:
        datetime.fromisoformat(source["pulled_at"])
    rows = dashboard["candidates"]
    assert len(rows) == 15
    players = {player["player_id"]: player for player in field.to_dict("records")}
    for row in rows:
        player = players[row["player_id"]]
        assert row["headshot_url"] == player["headshot_url"]
        assert row["headshot_url"].startswith("https://")
        assert row["mvp_prob_today"] == pytest.approx(player["mvp_prob"])
        assert row["historical_comps"]


def test_failed_live_pull_uses_cache(monkeypatch):
    nfl = Mock()
    nfl.load_player_stats.side_effect = ConnectionError("network unavailable")
    monkeypatch.setitem(sys.modules, "nflreadpy", nfl)
    with pytest.warns(UserWarning, match="network unavailable"):
        players, schedules = load_data(live=True)
    assert players.attrs["source"] == "live_snapshot"
    assert players.season.max() == schedules.season.max() == 2026
