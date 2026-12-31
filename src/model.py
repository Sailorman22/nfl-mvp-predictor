"""Learn how MVP voters choose, from every player who received votes since 1999."""

from dataclasses import dataclass

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.special import softmax
from scipy.spatial.distance import cdist
from sklearn.preprocessing import StandardScaler

if __package__:
    from .data_pipeline import RAW_DIR
else:
    from data_pipeline import RAW_DIR

TRAINING_SEASONS = range(1999, 2026)
BLIND_FEATURES = ["wins_z", "epa_per_play_z", "total_tds_z", "volume_z", "turnovers_z", "cpoe_z"]
FEATURES = ["is_qb", "is_receiver", *BLIND_FEATURES]
# Good numbers may only help and turnovers may only hurt. Overlapping stats could
# otherwise be played against each other, which fits the past but makes no sense.
HARMFUL = {"is_receiver", "turnovers_z"}
PENALTY = 0.01
# Voters change. No running back has won since 2012, so a season counts half as much
# for every eight years between it and the season being predicted.
HALF_LIFE = 8
FIRST_FORECAST = 2007
COMP_FEATURES = [
    "team_win_pct", "playoff_seed_inv", "total_epa_z", "epa_per_play_z",
    "total_tds_z", "volume_z", "cpoe_z",
]


@dataclass(frozen=True)
class VoteModel:
    """Scores that turn into shares of the vote when compared within a season."""

    features: list[str]
    means: np.ndarray
    stds: np.ndarray
    coefficients: np.ndarray

    def score(self, frame: pd.DataFrame) -> np.ndarray:
        values = frame[self.features].to_numpy(dtype=float)
        return (values - self.means) / self.stds @ self.coefficients


def _history(candidates: pd.DataFrame) -> pd.DataFrame:
    history = candidates.loc[candidates.season.isin(TRAINING_SEASONS)]
    missing = set(TRAINING_SEASONS) - set(history.loc[history.won_mvp == 1, "season"])
    if missing:
        raise ValueError(f"Missing MVP labels for seasons {sorted(missing)}")
    return history


def _fit(training: pd.DataFrame, features: list[str], target: int = 2026) -> VoteModel:
    """Fit a multinomial choice model: each season, voters split one vote among the field.

    Seasons close to `target` count more.
    """
    training = training.sort_values("season", kind="stable")
    values = training[features].to_numpy(dtype=float)
    means, stds = values.mean(axis=0), values.std(axis=0)
    x = (values - means) / stds
    years, starts, season = np.unique(training.season, return_index=True, return_inverse=True)
    weight = 0.5 ** (np.abs(years - target) / HALF_LIFE)
    weight = (weight / weight.sum())[season]
    votes = training.vote_points.to_numpy(dtype=float)
    votes = votes / np.add.reduceat(votes, starts)[season]

    def loss(weights):
        scores = x @ weights
        top = np.maximum.reduceat(scores, starts)[season]
        odds = np.exp(scores - top)
        totals = np.add.reduceat(odds, starts)[season]
        error = -(weight * votes * (scores - top - np.log(totals))).sum()
        slope = x.T @ (weight * (odds / totals - votes))
        return error + PENALTY * weights @ weights / 2, slope + PENALTY * weights

    bounds = [(None, 0) if name in HARMFUL else (0, None) for name in features]
    fit = minimize(loss, np.zeros(len(features)), jac=True, method="L-BFGS-B", bounds=bounds)
    if not fit.success:
        raise RuntimeError(f"The vote model did not converge: {fit.message}")
    return VoteModel(features, means, stds, fit.x)


def train_models(candidates: pd.DataFrame) -> tuple[VoteModel, VoteModel]:
    """Return the models with and without position, fitted through 2025."""
    history = _history(candidates)
    return _fit(history, FEATURES), _fit(history, BLIND_FEATURES)


def _score(frame: pd.DataFrame, model: VoteModel) -> tuple[pd.Series, pd.Series]:
    scores = pd.Series(model.score(frame), index=frame.index)
    probabilities = scores.groupby(frame.season).transform(lambda s: softmax(s.to_numpy()))
    return scores, probabilities


def score_candidates(
    candidates: pd.DataFrame, aware: VoteModel, blind: VoteModel
) -> pd.DataFrame:
    """Rank complete season fields by position-aware score, normalizing each model separately."""
    scored = candidates.copy()
    scored["model_score"], scored["mvp_prob"] = _score(scored, aware)
    scored["model_score_position_blind"], scored["mvp_prob_position_blind"] = _score(
        scored, blind
    )
    scored = scored.sort_values(["season", "model_score"], ascending=[False, False])
    scored["rank"] = scored.groupby("season").cumcount() + 1
    return scored


def _award_winners(filename: str) -> set[tuple[int, str]]:
    winners = pd.read_csv(RAW_DIR / filename)
    names = winners.player_name.str.casefold().str.replace(r"[^a-z0-9]", "", regex=True)
    return set(zip(winners.season, names))


def historical_comps(
    candidates: pd.DataFrame, history: pd.DataFrame, count: int = 10
) -> list[list[dict]]:
    """Find each row's closest past seasons at the same position, MVP or not.

    Scale using the entire historical candidate pool. Convert Euclidean distance
    d to similarity 1 / (1 + d), so an identical profile scores 1.
    """
    history = _history(history)
    opoy = _award_winners("historical_opoy_winners.csv")
    scaler = StandardScaler().fit(history[COMP_FEATURES])
    pools = {
        group: (pool, scaler.transform(pool[COMP_FEATURES]))
        for group, pool in history.groupby("peer_group")
    }
    rows = []
    for index, group in candidates.peer_group.items():
        pool, profiles = pools[group]
        distances = cdist(
            scaler.transform(candidates.loc[[index], COMP_FEATURES]), profiles
        )[0]
        order = np.argsort(distances, kind="stable")[:count]
        comps = []
        for i, past in zip(order, pool.iloc[order].itertuples(index=False)):
            key = "".join(ch for ch in past.player_display_name.casefold() if ch.isalnum())
            awards = ["MVP"] if past.won_mvp else []
            if (past.season, key) in opoy:
                awards.append("OPOY")
            receiving = past.peer_group == "WR/TE"
            comps.append({
                "season": int(past.season),
                "player": past.player_display_name,
                "team": past.team,
                "team_record": past.team_record,
                "yards": int(past.receiving_yards if receiving else past.total_yards),
                "tds": int(past.total_tds),
                "awards": awards,
                "similarity": float(1 / (1 + distances[i])),
            })
        rows.append(comps)
    return rows


def loso_backtest(candidates: pd.DataFrame) -> dict:
    """Refit both scaler and aware classifier without each held-out season.

    For a shared award, report the higher-ranked co-winner and count the
    season once. Either winner can earn a top-one or top-three hit.
    """
    history = _history(candidates)
    seasons = []
    for year in reversed(TRAINING_SEASONS):
        held_out = history.season == year
        model = _fit(history.loc[~held_out], FEATURES, year)
        test = history.loc[held_out]
        scores, probabilities = _score(test, model)
        ranked = test.assign(score=scores, prob=probabilities).sort_values(
            "score", ascending=False, kind="stable", ignore_index=True
        )
        winner = ranked.loc[ranked.won_mvp == 1].iloc[0]
        rank = int(winner.name) + 1
        seasons.append({
            "season": year,
            "actual_mvp": winner.player_display_name,
            "actual_pos": winner.position,
            "predicted_mvp": ranked.iloc[0].player_display_name,
            "actual_predicted_rank": rank,
            "actual_predicted_prob": float(winner.prob),
            "hit_top1": rank == 1,
            "hit_top3": rank <= 3,
        })

    count = len(seasons)
    top1 = sum(s["hit_top1"] for s in seasons)
    top3 = sum(s["hit_top3"] for s in seasons)
    return {
        "method": "Leave-One-Season-Out (LOSO) Cross-Validation",
        "seasons_tested": count,
        "season_range": f"{TRAINING_SEASONS[0]}-{TRAINING_SEASONS[-1]}",
        "top1_correct": top1,
        "top1_accuracy": top1 / count,
        "top3_correct": top3,
        "top3_accuracy": top3 / count,
        "mean_winner_rank": sum(s["actual_predicted_rank"] for s in seasons) / count,
        "mean_winner_prob": sum(s["actual_predicted_prob"] for s in seasons) / count,
        "seasons": seasons,
        "forecast": _forecast_backtest(history),
    }


def _forecast_backtest(history: pd.DataFrame) -> dict:
    """The hardest test: predict each season from earlier seasons only."""
    ranks = []
    for year in range(FIRST_FORECAST, TRAINING_SEASONS[-1] + 1):
        model = _fit(history.loc[history.season < year], FEATURES, year)
        test = history.loc[history.season == year]
        scores = pd.Series(model.score(test), index=test.index)
        ranks.append(int(scores.rank(ascending=False)[test.won_mvp == 1].min()))
    return {
        "first_season": FIRST_FORECAST, "seasons_tested": len(ranks),
        "top1_correct": sum(r == 1 for r in ranks), "top3_correct": sum(r <= 3 for r in ranks),
    }


def main() -> None:
    if __package__:
        from .data_pipeline import build_candidates, load_data
    else:
        from data_pipeline import build_candidates, load_data

    candidates = build_candidates(*load_data())
    current = candidates.loc[candidates.season == 2026]
    ranked = score_candidates(current, *train_models(candidates))
    ranked["historical_comps"] = historical_comps(ranked, candidates)
    print("2026 MVP candidates                   Aware    Blind   Closest MVP")
    for row in ranked.head(5).to_dict("records"):
        name = f"{row['player_display_name']} ({row['team']}, {row['position']})"
        print(
            f"{row['rank']}. {name:<31} {row['mvp_prob']:8.2%} "
            f"{row['mvp_prob_position_blind']:8.2%}   {row['historical_comps'][0]['player']} {row['historical_comps'][0]['season']}"
        )

    results = loso_backtest(candidates)
    print(f"LOSO {results['season_range']} (position-aware)")
    for k in (1, 3):
        correct = results[f"top{k}_correct"]
        accuracy = results[f"top{k}_accuracy"]
        print(f"Top {k}: {correct}/{results['seasons_tested']} ({accuracy:.2%})")
    print(f"Mean winner rank: {results['mean_winner_rank']:.2f}")
    print(f"Mean winner probability: {results['mean_winner_prob']:.2%}")


if __name__ == "__main__":
    main()
