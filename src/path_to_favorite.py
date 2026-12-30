"""Project a candidate against the full, fixed field of regular-season rivals."""

from math import exp

import numpy as np
import pandas as pd
from scipy.special import expit, logit, softmax
from sklearn.pipeline import Pipeline

from .data_pipeline import RAW_DIR
from .model import BLIND_FEATURES, FEATURES

JSN = "Jaxon Smith-Njigba"
LABELS = {
    "is_qb": "Quarterback Position",
    "team_win_pct": "Team Win Percentage",
    "playoff_seed_inv": "Playoff Seed (inverted)",
    "total_epa_z": "Total EPA (z-score)",
    "epa_per_play_z": "EPA per Play (z-score)",
    "total_tds_z": "Total Touchdowns (z-score)",
    "volume_z": "Total Yards (z-score)",
    "cpoe_z": "Completion Percentage Over Expected (z-score)",
}
NARRATIVE_WEIGHT = 0.15
MARKET_WEIGHT = 0.15
STUMBLE = {"target": "Brock Purdy", "logit_delta": -1.1}


def _parameters(model: Pipeline) -> dict:
    scaler, classifier = model[0], model[1]
    return {
        "intercept": float(classifier.intercept_[0]),
        "feature_names": scaler.feature_names_in_.tolist(),
        "coefficients": classifier.coef_[0].tolist(),
        "feature_means": scaler.mean_.tolist(),
        "feature_stds": scaler.scale_.tolist(),
    }


def _position_bias(params: dict) -> dict:
    winners = pd.read_csv(RAW_DIR / "historical_mvp_winners.csv")
    counts = winners.position.value_counts()
    i = params["feature_names"].index("is_qb")
    coefficient = params["coefficients"][i]
    # The fitted coefficient is for one standard deviation, not a 0 -> 1 switch.
    ratio = exp(-coefficient / params["feature_stds"][i])
    return {
        "historical_wr_mvps": 0,
        "historical_total_mvps_since_1957": 69,
        "historical_qb_mvps_1999_2025": int(counts["QB"]),
        "historical_rb_mvps_1999_2025": int(counts["RB"]),
        "qb_coefficient": coefficient,
        "wr_penalty_odds_ratio": ratio,
        "explanation": (
            "No WR won AP NFL MVP in the 69 seasons from 1957 through 2025. "
            f"The training data includes {counts['QB']} QB and {counts['RB']} RB winners "
            "in 27 seasons, counting both 2003 co-winners. Holding other features fixed, "
            f"a WR has {ratio:.1%} of a QB's fitted odds. This comparison uses the full "
            "change in the standardized QB indicator and applies to all non-QBs. "
            "The blind model is refitted without that indicator."
        ),
    }


def _slider_config(player, peers, games_remaining):
    """Estimate deviations from pace with peers also projected at their pace.

    Hold usage at the player's current rate and estimate extra EPA from yards
    at the current EPA/yard. TDs enter separately to avoid counting them twice.
    """
    games = int(player.team_wins + player.team_losses + player.team_ties)
    growth = (games + games_remaining) / games
    receiving = player.position in ("WR", "TE")
    yards = int(player.receiving_yards if receiving else player.total_yards)
    tds = int(player.receiving_tds if receiving else player.total_tds)
    epa = player.receiving_epa if receiving else player.total_epa
    epa_per_yard = float(epa / max(1, yards))
    plays = player.attempts + player.sacks_suffered + player.carries + player.targets
    spread = peers[["total_epa", "epa_per_play", "total_tds", "total_yards"]].std(
        ddof=0
    ).replace(0, 1) * growth
    seed = int(player.playoff_seed)
    # Illustrative wild-card movement, not a simulation of every NFC result.
    seeds = {}
    for wins in range(games_remaining + 1):
        losses = games_remaining - wins
        movement = (losses > wins) - (wins > losses)
        seeds[f"wins_{wins}"] = min(8, max(1, seed + movement))
    return {
        "pace_yards": round(yards * games_remaining / games),
        "pace_tds": round(tds * games_remaining / games),
        "current_wins": int(player.team_wins),
        "current_losses": int(player.team_losses),
        "games_played": games,
        "games_remaining": games_remaining,
        "base_receiving_yards": yards,
        "base_receiving_tds": tds,
        "sensitivities": {
            "total_epa_z_per_yard": epa_per_yard / spread.total_epa,
            "total_epa_z_per_td": 0.0,
            "epa_per_play_z_per_yard": epa_per_yard / (max(1, plays) * spread.epa_per_play),
            "total_tds_z_per_td": 1 / spread.total_tds,
            "volume_z_per_yard": 1 / spread.total_yards,
        },
        "seed_projection": seeds,
        "milestone_narrative_bonus": {"1965": 0.05, "2000": 0.05} if receiving else {},
        "purdy_stumble": STUMBLE,
    }


class Counterfactual:
    """Use a full scored season, with optional narrative_score and market_implied_prob."""

    def __init__(self, field: pd.DataFrame, aware: Pipeline, blind: Pipeline,
                 player_name: str, games_remaining: int = 2):
        target = field.player_display_name.eq(player_name)
        if target.sum() != 1 or field.season.nunique() != 1:
            raise ValueError("Expected one season and one matching candidate")
        self.player = field.loc[target].iloc[0]
        self.field = pd.concat([field.loc[target], field.loc[~target]], ignore_index=True)
        self.models = {
            "aware": (aware, FEATURES, "model_score", "mvp_prob"),
            "blind": (blind, BLIND_FEATURES, "model_score_position_blind", "mvp_prob_position_blind"),
        }
        peers = field.loc[field.peer_group == self.player.peer_group]
        self.config = _slider_config(self.player, peers, games_remaining)
        self.base = {f: float(self.player[f]) for f in FEATURES}
        self.narrative = self._values("narrative_score", 0.5)
        self.market = self._values("market_implied_prob", 0.0)

    def _values(self, column, default):
        if column not in self.field:
            return np.full(len(self.field), default)
        return self.field[column].fillna(default).to_numpy(dtype=float)

    def interactive_model(self) -> dict:
        params = _parameters(self.models["aware"][0])
        params.update({
            # Dropping the QB term alone cannot reproduce the independently fitted model.
            "position_blind": _parameters(self.models["blind"][0]),
            "jsn_base_features": self.base,
            "jsn_narrative_score": float(self.narrative[0]),
            "jsn_market_prob": float(self.market[0]),
            "narrative_weight": NARRATIVE_WEIGHT,
            "market_weight": MARKET_WEIGHT,
            "slider_config": self.config,
        })
        for mode, (_, _, score, prob) in self.models.items():
            params[f"other_candidates_logits_{mode}"] = [
                {"name": row.player_display_name, "logit": float(row[score]),
                 "mvp_prob": float(row[prob]), "narrative_score": float(self.narrative[i]),
                 "market_prob": float(self.market[i])}
                for i, row in self.field.iloc[1:].iterrows()
            ]
        return params

    def _blend(self, logits, narrative):
        """Dashboard sensitivity overlay. Market quotes stay fixed between scenarios."""
        return (
            (1 - NARRATIVE_WEIGHT - MARKET_WEIGHT) * softmax(logits)
            + NARRATIVE_WEIGHT * narrative / (narrative.sum() or 1)
            + MARKET_WEIGHT * self.market
        )

    def project(self, added_yards: int, added_tds: int, added_wins: int,
                projected_seed: int | None = None, narrative_bump: float = 0.0,
                purdy_stumble: bool = False) -> dict:
        cfg = self.config
        if not 0 <= added_wins <= cfg["games_remaining"]:
            raise ValueError("Added wins must fit the remaining schedule")
        if projected_seed is None:
            projected_seed = cfg["seed_projection"][f"wins_{added_wins}"]
        if not 1 <= projected_seed <= 8:
            raise ValueError("Seed must be between 1 and 8")
        projected_yards = cfg["base_receiving_yards"] + added_yards
        result = {
            "added_yards": added_yards, "added_tds": added_tds, "added_wins": added_wins,
            "projected_seed": projected_seed, "narrative_bump": narrative_bump,
            "purdy_stumble": purdy_stumble, "projected_yards": projected_yards,
            "projected_tds": cfg["base_receiving_tds"] + added_tds,
        }
        dy, dt = added_yards - cfg["pace_yards"], added_tds - cfg["pace_tds"]
        s = cfg["sensitivities"]
        features = self.base.copy()
        features["total_epa_z"] += dy * s["total_epa_z_per_yard"] + dt * s["total_epa_z_per_td"]
        features["epa_per_play_z"] += dy * s["epa_per_play_z_per_yard"]
        features["total_tds_z"] += dt * s["total_tds_z_per_td"]
        features["volume_z"] += dy * s["volume_z_per_yard"]
        features["team_win_pct"] = (
            cfg["current_wins"] + added_wins + 0.5 * self.player.team_ties
        ) / (cfg["games_played"] + cfg["games_remaining"])
        features["playoff_seed_inv"] = (8 - projected_seed) / 7
        bonus = sum(value for threshold, value in cfg["milestone_narrative_bonus"].items()
                    if projected_yards >= int(threshold))
        narrative = self.narrative.copy()
        narrative[0] = np.clip(narrative[0] + narrative_bump + bonus, 0, 1)

        for mode, (model, names, score, prob) in self.models.items():
            logits = self.field[score].to_numpy(copy=True)
            current = self._blend(logits, self.narrative)
            logits[0] = model.decision_function(pd.DataFrame([features], columns=names))[0]
            if purdy_stumble:
                rivals = self.field.player_display_name.eq(STUMBLE["target"]).to_numpy(copy=True)
                rivals[0] = False
                logits[rivals] += STUMBLE["logit_delta"]
            scenario = self._blend(logits, narrative)
            # Apply the change in blended log odds to the unblended current forecast,
            # matching the dashboard's anchor. These are individual sensitivity estimates.
            delta = logit(scenario.clip(1e-6, 1 - 1e-6)) - logit(current.clip(1e-6, 1 - 1e-6))
            live = expit(logit(self.field[prob].to_numpy()) + delta)
            result[f"prob_position_{mode}"] = float(live[0])
            result[f"projected_rank_{mode}"] = 1 + int((live > live[0]).sum())
        return result


def _jsn_scenarios(engine):
    remaining = engine.config["games_remaining"]
    if not remaining:
        return []
    presets = [
        ("baseline_pace", "Current Pace", 231, 2, 1, None, 0.05, False),
        ("two_thousand", "Historic 2,000-Yard Club", 275, 3, 2, None, 0.0, False),
        ("nuclear_finish", "Nuclear Finish + SEA #1 Seed", 350, 4, 2, 1, 0.15, False),
        ("nuclear_purdy_stumble", "Nuclear + Purdy Stumbles", 350, 4, 2, 1, 0.15, True),
        ("quiet_finish", "Quiet Finish", 140, 1, 1, None, 0.0, False),
        ("two_thousand_surge", "2,000 Yards + Purdy Stumbles + Narrative Surge",
         275, 3, 2, None, 0.20, True),
    ]
    scenarios = []
    for key, name, yards, tds, wins, seed, bump, stumble in presets:
        if remaining == 1:
            # Once Week 17 is final, project just one game of the two-game pace.
            yards, tds, wins = round(yards / 2), round(tds / 2), wins - 1
        row = engine.project(yards, tds, wins, seed, bump, stumble)
        description = f"JSN adds {yards} yards and {tds} TDs. SEA goes {wins}-{remaining - wins}."
        if seed == 1:
            description += " The No. 1 seed is a hypothetical override. SEA cannot catch SF."
        if stumble:
            description += " Purdy's model score drops by 1.1."
        scenarios.append({"id": key, "name": name, "description": description, **row})
    return scenarios


def build_jsn_path(field: pd.DataFrame, aware: Pipeline, blind: Pipeline,
                   games_remaining: int = 2) -> dict:
    engine = Counterfactual(field, aware, blind, JSN, games_remaining)
    player = engine.player
    params = engine.interactive_model()
    stats = {k: int(player[k]) for k in (
        "receptions", "receiving_yards", "receiving_tds", "team_wins", "team_losses", "playoff_seed"
    )}
    stats["receiving_epa"] = round(float(player.receiving_epa), 2)
    return {
        "player_name": JSN, "team": player.team, "position": player.position,
        "current_rank": int(player["rank"]),
        "current_prob": float(player.mvp_prob),
        "current_prob_position_blind": float(player.mvp_prob_position_blind),
        "current_stats": stats,
        "milestones": {
            "yards_to_megatron_1964": max(0, 1965 - stats["receiving_yards"]),
            "yards_to_2000": max(0, 2000 - stats["receiving_yards"]),
        },
        "position_bias": _position_bias(params),
        "feature_weights": [
            {"feature": name, "label": LABELS[name], "coefficient": weight}
            for name, weight in zip(params["feature_names"], params["coefficients"])
        ],
        "scenarios": _jsn_scenarios(engine),
        "interactive_model": params,
    }
