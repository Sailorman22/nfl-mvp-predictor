"""Fit and evaluate MVP models on the regular-season candidate snapshot."""

import warnings

import numpy as np
import pandas as pd
from scipy.special import softmax
from scipy.spatial.distance import cdist
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline, make_pipeline
from sklearn.preprocessing import StandardScaler

TRAINING_SEASONS = range(1999, 2026)
BLIND_FEATURES = [
    "team_win_pct", "playoff_seed_inv", "total_epa_z", "epa_per_play_z",
    "total_tds_z", "volume_z", "cpoe_z",
]
FEATURES = ["is_qb", *BLIND_FEATURES]


def _history(candidates: pd.DataFrame) -> pd.DataFrame:
    history = candidates.loc[candidates.season.isin(TRAINING_SEASONS)]
    missing = set(TRAINING_SEASONS) - set(history.loc[history.won_mvp == 1, "season"])
    if missing:
        raise ValueError(f"Missing MVP labels for seasons {sorted(missing)}")
    return history


def _fit(training: pd.DataFrame, features: list[str]) -> Pipeline:
    model = make_pipeline(StandardScaler(), LogisticRegression(C=0.5, max_iter=1000))
    # Keep C=0.5 for compatibility with scikit-learn 1.5–1.9, which lack alpha.
    with warnings.catch_warnings():
        warnings.filterwarnings(
            "ignore", message="'C' was deprecated in version 1.10 ", category=FutureWarning,
            module=r"sklearn\.linear_model\._logistic",
        )
        return model.fit(training[features], training.won_mvp)


def train_models(candidates: pd.DataFrame) -> tuple[Pipeline, Pipeline]:
    """Return the position-aware and position-blind models fitted through 2025."""
    history = _history(candidates)
    return _fit(history, FEATURES), _fit(history, BLIND_FEATURES)


def _score(
    frame: pd.DataFrame, model: Pipeline, features: list[str]
) -> tuple[pd.Series, pd.Series]:
    logits = model.decision_function(frame[features])
    scores = pd.Series(logits, index=frame.index)
    probabilities = scores.groupby(frame.season).transform(lambda s: softmax(s.to_numpy()))
    return scores, probabilities


def score_candidates(
    candidates: pd.DataFrame, aware: Pipeline, blind: Pipeline
) -> pd.DataFrame:
    """Rank complete season fields by aware logit, normalizing each model separately."""
    scored = candidates.copy()
    scored["model_score"], scored["mvp_prob"] = _score(scored, aware, FEATURES)
    scored["model_score_position_blind"], scored["mvp_prob_position_blind"] = _score(
        scored, blind, BLIND_FEATURES
    )
    scored = scored.sort_values(["season", "model_score"], ascending=[False, False])
    scored["rank"] = scored.groupby("season").cumcount() + 1
    return scored


def historical_comps(candidates: pd.DataFrame, history: pd.DataFrame) -> list[list[dict]]:
    """Find the three nearest MVP seasons per row, in input order.

    Scale using the entire historical candidate pool. Convert Euclidean distance
    d to similarity 1 / (1 + d), so an identical profile scores 1.
    """
    history = _history(history)
    winners = history.loc[history.won_mvp == 1]
    scaler = StandardScaler().fit(history[BLIND_FEATURES])
    distances = cdist(
        scaler.transform(candidates[BLIND_FEATURES]), scaler.transform(winners[BLIND_FEATURES])
    )
    profiles = [
        {
            "season": int(w.season),
            "player": w.player_display_name,
            "position": w.position,
            "team": w.team,
            "label": f"{w.player_display_name} {w.season} ({w.team})",
            "won_mvp": True,
            "vote_share": float(w.vote_share),
        }
        for w in winners.itertuples(index=False)
    ]
    return [
        [
            {**profiles[i], "similarity": float(1 / (1 + row[i]))}
            for i in np.argsort(row, kind="stable")[:3]
        ]
        for row in distances
    ]


def loso_backtest(candidates: pd.DataFrame) -> dict:
    """Refit both scaler and aware classifier without each held-out season.

    For a shared award, report the higher-ranked co-winner and count the
    season once. Either winner can earn a top-one or top-three hit.
    """
    history = _history(candidates)
    seasons = []
    for year in reversed(TRAINING_SEASONS):
        held_out = history.season == year
        model = _fit(history.loc[~held_out], FEATURES)
        test = history.loc[held_out]
        scores, probabilities = _score(test, model, FEATURES)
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
            f"{row['mvp_prob_position_blind']:8.2%}   {row['historical_comps'][0]['label']}"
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
