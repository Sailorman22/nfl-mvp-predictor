"""End-to-end checks against the Week 16 snapshot and the dashboard contract."""

from datetime import datetime
import json
from pathlib import Path
import sys
from unittest.mock import Mock

import numpy as np
import pytest
from scipy.special import softmax

from scripts import update
from src.data_pipeline import build_candidates, load_data
from src.model import (
    FEATURES, historical_comps, loso_backtest, score_candidates, train_models,
)
from src.path_to_favorite import Counterfactual, JSN, build_jsn_path

ROOT = Path(__file__).resolve().parents[1]
PROCESSED = ROOT / "data" / "processed"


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
    columns = ["total_epa_z", "epa_per_play_z", "total_tds_z", "volume_z"]
    groups = candidates.groupby([candidates.season, candidates.position.replace({"TE": "WR"})])
    np.testing.assert_allclose(groups[columns].mean(), 0, atol=1e-12)
    np.testing.assert_allclose(groups[columns].std(ddof=0), 1, atol=1e-12)
    assert candidates.loc[candidates.position != "QB", "cpoe_z"].eq(0).all()


def test_full_field_probabilities(field):
    for column in ("mvp_prob", "mvp_prob_position_blind"):
        assert field[column].between(0, 1).all()
        assert field[column].sum() == pytest.approx(1)
    jsn = field.loc[field.player_display_name == JSN].iloc[0]
    assert jsn.mvp_prob_position_blind > 1.5 * jsn.mvp_prob


def test_historical_comps(field, candidates):
    matches = historical_comps(field, candidates)
    assert len(matches) == len(field)
    for comps in matches:
        assert len(comps) == 3
        assert all(c["won_mvp"] and c["season"] < 2026 for c in comps)
        scores = [c["similarity"] for c in comps]
        assert 1 >= scores[0] >= scores[1] >= scores[2] > 0


def test_loso(candidates, dashboard):
    result = loso_backtest(candidates)
    assert result["seasons_tested"] == len(result["seasons"]) == 27
    assert {s["season"] for s in result["seasons"]} == set(range(1999, 2026))
    assert result["top1_accuracy"] >= 0.55
    assert result["top3_accuracy"] >= 0.80
    saved = json.loads((PROCESSED / "backtest.json").read_text(encoding="utf-8"))
    assert saved == dashboard["backtest"]
    for k in ("top1_correct", "top3_correct", "mean_winner_rank", "mean_winner_prob"):
        assert saved[k] == pytest.approx(result[k])


def test_jsn_stats_and_bias(field, models):
    path = build_jsn_path(field, *models)
    assert path["current_stats"] == {
        "receptions": 109, "receiving_yards": 1734, "receiving_tds": 16, "receiving_epa": 91.77,
        "team_wins": 10, "team_losses": 5, "playoff_seed": 7,
    }
    assert path["milestones"] == {"yards_to_megatron_1964": 231, "yards_to_2000": 266}
    bias = path["position_bias"]
    assert bias["historical_wr_mvps"] == 0
    assert bias["historical_total_mvps_since_1957"] == 69
    assert bias["historical_qb_mvps_1999_2025"] == 24
    assert bias["historical_rb_mvps_1999_2025"] == 4
    aware, _ = models
    weights = path["feature_weights"]
    assert [w["feature"] for w in weights] == FEATURES
    np.testing.assert_allclose([w["coefficient"] for w in weights], aware[1].coef_[0])
    assert bias["qb_coefficient"] == aware[1].coef_[0, FEATURES.index("is_qb")]
    cases = field.head(2)[FEATURES].copy()
    cases.iloc[1] = cases.iloc[0]
    cases["is_qb"] = [0, 1]
    wr, qb = aware.decision_function(cases)
    assert bias["wr_penalty_odds_ratio"] == pytest.approx(np.exp(wr - qb))


@pytest.mark.parametrize("mode", ["aware", "blind"])
def test_interactive_probabilities(dashboard, field, mode):
    path = dashboard["jsn_path"]
    im = path["interactive_model"]
    params = im if mode == "aware" else im["position_blind"]
    base = np.array([im["jsn_base_features"][name] for name in params["feature_names"]])
    z = (base - params["feature_means"]) / params["feature_stds"]
    score = params["intercept"] + np.dot(params["coefficients"], z)
    others = im[f"other_candidates_logits_{mode}"]
    assert len(others) == len(field) - 1
    assert JSN not in [other["name"] for other in others]
    prob = softmax([score, *(other["logit"] for other in others)])[0]
    key = "current_prob" if mode == "aware" else "current_prob_position_blind"
    assert prob == pytest.approx(path[key])


@pytest.mark.parametrize("mode", ["aware", "blind"])
def test_scenarios(dashboard, mode):
    scenarios = dashboard["jsn_path"]["scenarios"]
    assert [s["projected_yards"] for s in scenarios] == [1965, 2009, 2084, 2084, 1874, 2009]
    assert [s["projected_tds"] for s in scenarios] == [18, 19, 20, 20, 17, 19]
    assert [s["added_wins"] for s in scenarios] == [1, 2, 2, 2, 1, 2]
    assert [s["purdy_stumble"] for s in scenarios] == [False, False, False, True, False, True]
    assert scenarios[2]["projected_seed"] == scenarios[3]["projected_seed"] == 1
    pace, historic, nuclear, stumble, quiet, surge = [
        s[f"prob_position_{mode}"] for s in scenarios
    ]
    assert 0 < quiet < pace < historic < nuclear < stumble < 1
    assert historic < surge < 1


@pytest.mark.parametrize("name", [JSN, "Josh Allen"])
def test_counterfactual_monotonicity(field, models, name):
    engine = Counterfactual(field, *models, name)
    base = engine.project(200, 2, 1, projected_seed=6)
    improvements = [
        engine.project(250, 2, 1, 6), engine.project(200, 3, 1, 6),
        engine.project(200, 2, 2, 6), engine.project(200, 2, 1, 5),
        engine.project(200, 2, 1, 6, narrative_bump=0.15),
        engine.project(200, 2, 1, 6, purdy_stumble=True),
    ]
    for mode in ("aware", "blind"):
        key = f"prob_position_{mode}"
        assert all(base[key] < better[key] < 1 for better in improvements)


def _check_example(actual, example, key=""):
    """Check all required keys and types recursively against the contract's JSON example."""
    if actual is None and key in ("market_implied_prob", "market_odds_american"):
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
    assert len(meta["data_sources"]) == 5
    for source in meta["data_sources"]:
        datetime.fromisoformat(source["pulled_at"])
    rows = dashboard["candidates"]
    assert len(rows) == 15
    for row, player in zip(rows, field.to_dict("records")):
        assert row["player_id"] == player["player_id"]
        assert row["headshot_url"] == player["headshot_url"]
        assert row["headshot_url"].startswith("https://")
        assert row["mvp_prob"] == pytest.approx(player["mvp_prob"])
        assert row["mvp_prob_position_blind"] == pytest.approx(player["mvp_prob_position_blind"])
        assert row["historical_comps"]


def test_failed_live_pull_uses_cache(monkeypatch):
    nfl = Mock()
    nfl.load_player_stats.side_effect = ConnectionError("network unavailable")
    monkeypatch.setitem(sys.modules, "nflreadpy", nfl)
    with pytest.warns(UserWarning, match="network unavailable"):
        players, schedules = load_data(live=True)
    assert players.attrs["source"] == "live_snapshot"
    assert players.season.max() == schedules.season.max() == 2026


def test_narrative_fallback(monkeypatch, tmp_path):
    monkeypatch.setitem(sys.modules, "src.narrative", None)
    monkeypatch.setattr(update, "PROCESSED", tmp_path)
    scores, method = update._narratives({})
    assert scores == {} and "neutral" in method
    saved = {JSN: {"score": 0.75, "summary": "Strong finish"}}
    (tmp_path / "narrative_scores.json").write_text(json.dumps({"scores": saved}))
    assert update._narratives({})[0] == saved


def test_update_narratives_include_x_posts(monkeypatch, tmp_path):
    monkeypatch.setattr(update, "PROCESSED", tmp_path)
    headlines = json.loads((update.RAW_DIR / "headlines_2026_w17.json").read_text(encoding="utf-8"))
    posts = json.loads((update.RAW_DIR / "x_posts_2026_w17.json").read_text(encoding="utf-8"))
    scores, _ = update._narratives(headlines, posts)
    saved = json.loads((tmp_path / "narrative_scores.json").read_text(encoding="utf-8"))
    assert saved["inputs"]["x_posts"] == sum(len(c["posts"]) for c in posts["candidates"].values())
    assert scores[JSN]["x_post_count"] > 0
