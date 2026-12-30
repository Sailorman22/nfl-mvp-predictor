"""Regression checks against the cached Week 16 snapshot."""

import numpy as np
import pandas as pd
import pytest

from src.data_pipeline import (
    RAW_DIR,
    build_candidates,
    compute_team_records,
    get_remaining_schedule_2026,
    load_data,
)


@pytest.fixture(scope="module")
def raw():
    return load_data()


@pytest.fixture(scope="module")
def candidates(raw):
    return build_candidates(*raw)


def test_season_coverage(candidates):
    assert set(candidates.season) == set(range(1999, 2027))
    assert not candidates.duplicated(["season", "player_id"]).any()
    assert not candidates.loc[candidates.season == 2026, "won_mvp"].any()


def test_historical_winners(candidates):
    labels = pd.read_csv(RAW_DIR / "historical_mvp_winners.csv")
    labels["team"] = labels.team.replace({"STL": "LA", "SD": "LAC", "OAK": "LV"})
    winners = candidates[candidates.won_mvp == 1]
    assert len(winners) == 28
    assert set(winners.season) == set(range(1999, 2026))
    assert set(winners.loc[winners.season == 2003, "player_display_name"]) == {
        "Peyton Manning", "Steve McNair",
    }
    expected = labels.set_index(["season", "player_name", "team"]).vote_share
    actual = winners.set_index(["season", "player_display_name", "team"]).vote_share
    assert actual.to_dict() == expected.to_dict()


def test_jsn_week_16(candidates):
    jsn = candidates.loc[
        (candidates.season == 2026) & (candidates.player_display_name == "Jaxon Smith-Njigba")
    ].squeeze()
    assert jsn.team == "SEA"
    assert jsn.games == 15
    assert (jsn.receptions, jsn.receiving_yards, jsn.receiving_tds) == (109, 1734, 16)
    assert jsn.receiving_epa == pytest.approx(91.77, abs=0.005)


def test_team_records(raw, candidates):
    _, schedules = raw
    teams = compute_team_records(schedules)
    assert teams.team_win_pct.between(0, 1).all()
    assert candidates.team_win_pct.between(0, 1).all()
    games = teams.team_wins + teams.team_losses + teams.team_ties
    np.testing.assert_allclose(teams.team_win_pct, (teams.team_wins + 0.5 * teams.team_ties) / games)
    assert games[teams.season == 2026].eq(15).all()
    assert teams.groupby("season").point_diff.sum().eq(0).all()
    for (year, _), group in teams.groupby(["season", "conference"]):
        seeds = group.loc[group.playoff_seed < 8, "playoff_seed"]
        assert sorted(seeds) == list(range(1, 7 if year < 2020 else 8))


def test_features(candidates):
    z_columns = ["total_epa_z", "epa_per_play_z", "total_tds_z", "volume_z", "cpoe_z"]
    assert np.isfinite(candidates[z_columns]).all().all()
    np.testing.assert_allclose(candidates.groupby("season")[z_columns].mean(), 0, atol=1e-12)
    assert candidates.loc[candidates.position != "QB", "cpoe"].eq(0).all()
    assert candidates.loc[candidates.season < 2006, "cpoe_z"].eq(0).all()
    assert candidates.loc[candidates.playoff_seed == 1, "playoff_seed_inv"].eq(1).all()
    assert candidates.loc[candidates.playoff_seed >= 8, "playoff_seed_inv"].eq(0).all()


@pytest.mark.parametrize(("team", "expected"), [
    ("SEA", ["Week 17 @ CAR", "Week 18 @ LA"]),
    ("SF", ["Week 17 vs PHI", "Week 18 @ ARI"]),
    ("BUF", ["Week 17 @ MIA", "Week 18 vs NYJ"]),
    ("DET", ["Week 17 @ CHI", "Week 18 @ GB"]),
    ("CIN", ["Week 17 vs BAL", "Week 18 vs CLE"]),
])
def test_remaining_schedule(raw, team, expected):
    _, schedules = raw
    assert get_remaining_schedule_2026(schedules)[team] == expected
