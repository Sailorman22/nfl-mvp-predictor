"""Play out the rest of the regular season: who finishes on top, and what could change it."""

from concurrent.futures import ProcessPoolExecutor
from math import exp
import os

import numpy as np
import pandas as pd
from scipy.special import softmax
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline

from .data_pipeline import FRANCHISES, RAW_DIR, season_records, season_results
from .model import BLIND_FEATURES, FEATURES

SEASON = 2026
SIMULATIONS = 50_000
BATCH = 5000
MAX_PLAYERS = 8
MAX_GAMES = 12  # Keeps the seed table at or below 4,096 possible finishes.
BUZZ_WEIGHT = 0.15
LABELS = {
    "is_qb": "Playing quarterback",
    "team_win_pct": "Team win rate",
    "playoff_seed_inv": "Playoff seed",
    "total_epa_z": "Points added (EPA)",
    "epa_per_play_z": "Points added per play",
    "total_tds_z": "Touchdowns",
    "volume_z": "Yards",
    "cpoe_z": "Accuracy above expected",
}
# NFL single-game records: 554 passing yards (Van Brocklin, 1951), 336 yards from
# scrimmage (Anderson, 1989), seven passing touchdowns and six by any other player.
GAME_LIMITS = {"QB": (554, 7), "RB": (336, 6), "WR": (336, 6), "TE": (336, 6)}


def _parameters(model: Pipeline) -> dict:
    scaler, classifier = model[0], model[1]
    return {
        "intercept": float(classifier.intercept_[0]),
        "feature_names": scaler.feature_names_in_.tolist(),
        "coefficients": classifier.coef_[0].tolist(),
        "feature_means": scaler.mean_.tolist(),
        "feature_stds": scaler.scale_.tolist(),
    }


def position_bias(params: dict) -> dict:
    winners = pd.read_csv(RAW_DIR / "historical_mvp_winners.csv")
    counts = winners.position.value_counts()
    i = params["feature_names"].index("is_qb")
    # The fitted coefficient is for one standard deviation, not a 0 -> 1 switch.
    ratio = exp(-params["coefficients"][i] / params["feature_stds"][i])
    return {
        "wr_mvps_since_1957": 0,
        "qb_mvps_since_1999": int(counts["QB"]),
        "rb_mvps_since_1999": int(counts["RB"]),
        "non_qb_odds_ratio": ratio,
    }


def feature_weights(params: dict) -> list[dict]:
    return [
        {"feature": name, "label": LABELS[name], "coefficient": weight}
        for name, weight in zip(params["feature_names"], params["coefficients"])
    ]


def _regular_season(schedules: pd.DataFrame, season: int = SEASON) -> pd.DataFrame:
    return schedules.loc[schedules.season.eq(season) & schedules.game_type.eq("REG")]


def home_win_model(schedules: pd.DataFrame) -> tuple[float, float]:
    """Fit home win odds from the gap in records entering late-season games."""
    rows = []
    regular = schedules.loc[schedules.game_type.eq("REG") & schedules.season.lt(SEASON)]
    for _, season in regular.groupby("season"):
        tally = {}
        for game in season.sort_values("week", kind="stable").itertuples(index=False):
            margin = game.home_score - game.away_score
            if np.isnan(margin):
                continue
            sides = [tally.setdefault(team, [0.0, 0]) for team in (game.home_team, game.away_team)]
            if game.week >= 10 and margin:
                gap = sides[0][0] / sides[0][1] - sides[1][0] / sides[1][1]
                rows.append((gap, margin > 0))
            for side, sign in zip(sides, (1, -1)):
                side[0] += 0.5 + 0.5 * np.sign(margin * sign)
                side[1] += 1
    gaps, wins = map(np.array, zip(*rows))
    fit = LogisticRegression().fit(gaps[:, None], wins)
    return float(fit.intercept_[0]), float(fit.coef_[0, 0])


def remaining_games(schedules: pd.DataFrame) -> list[dict]:
    """List unplayed games with the home team's chance to win."""
    schedule = _regular_season(schedules)
    records = season_records(season_results(schedule), SEASON)
    edge, slope = home_win_model(schedules)
    todo = schedule.loc[schedule.home_score.isna() | schedule.away_score.isna()]
    games = []
    for game in todo.sort_values(["week", "gameday", "game_id"]).itertuples(index=False):
        home, away = (FRANCHISES.get(t, t) for t in (game.home_team, game.away_team))
        gap = records[home]["team_win_pct"] - records[away]["team_win_pct"]
        games.append({
            "id": game.game_id, "week": int(game.week), "home": home, "away": away,
            "home_win_prob": float(1 / (1 + exp(-(edge + slope * gap)))),
        })
    return games


def _finish(played: list, games: list[dict], home_wins) -> dict[str, dict]:
    """Return final standings if each remaining game goes as listed."""
    # The nominal margin only matters in the last tie-break, net points.
    extra = [(g["home"], g["away"], 7 if won else -7) for g, won in zip(games, home_wins)]
    return season_records(played + extra, SEASON)


def _game_lines(field: pd.DataFrame, weeks: pd.DataFrame) -> list[np.ndarray]:
    """Return each candidate's games as rows of yards, touchdowns, EPA and plays."""
    regular = weeks.loc[weeks.season_type.eq("REG")]
    lines = pd.DataFrame({
        "player_id": regular.player_id,
        "yards": regular.passing_yards + regular.rushing_yards + regular.receiving_yards,
        "tds": regular.passing_tds + regular.rushing_tds + regular.receiving_tds,
        "epa": regular[["passing_epa", "rushing_epa", "receiving_epa"]].sum(axis=1),
        "plays": regular.attempts + regular.sacks_suffered + regular.carries + regular.targets,
    })
    lines = lines.fillna({"epa": 0.0, "yards": 0, "tds": 0, "plays": 0})
    games = {key: rows.drop(columns="player_id").to_numpy(float)
             for key, rows in lines.loc[lines.plays > 0].groupby("player_id")}
    return [games[key] for key in field.player_id]


def _simulate_batch(job) -> np.ndarray:
    """Play one batch of finishes and return each candidate's MVP chance in every one."""
    field, aware, games, played, lines, simulations, seed = job
    rng = np.random.default_rng(seed)
    chances = np.array([g["home_win_prob"] for g in games])
    outcomes = rng.random((simulations, len(games))) < chances
    wins = np.empty((simulations, len(field)))
    seeds = np.empty_like(wins)
    for i, outcome in enumerate(outcomes):
        records = _finish(played, games, outcome)
        wins[i] = [records[team]["team_win_pct"] for team in field.team]
        seeds[i] = [records[team]["playoff_seed"] for team in field.team]

    totals = np.empty((simulations, len(field), 4))
    plays = field.attempts + field.sacks_suffered + field.carries + field.targets
    current = np.column_stack([field.total_yards, field.total_tds, field.total_epa, plays])
    for j, (team, own) in enumerate(zip(field.team, lines)):
        left = sum(team in (g["home"], g["away"]) for g in games)
        draws = rng.integers(len(own), size=(simulations, left))
        totals[:, j] = current[j] + own[draws].sum(axis=1)

    raw = {
        "total_epa_z": totals[..., 2], "epa_per_play_z": totals[..., 2] / totals[..., 3],
        "total_tds_z": totals[..., 1], "volume_z": totals[..., 0],
    }
    features = {
        "is_qb": np.broadcast_to(field.is_qb, wins.shape),
        "cpoe_z": np.broadcast_to(field.cpoe_z, wins.shape),
        "team_win_pct": wins, "playoff_seed_inv": (8 - seeds) / 7,
    }
    for name, values in raw.items():
        z = np.empty_like(values)
        for group in field.peer_group.unique():
            peers = field.peer_group.eq(group).to_numpy()
            sample = values[:, peers]
            spread = sample.std(axis=1, keepdims=True)
            z[:, peers] = (sample - sample.mean(axis=1, keepdims=True)) / np.where(spread, spread, 1)
        features[name] = z
    table = pd.DataFrame({name: features[name].ravel() for name in FEATURES})
    return softmax(aware.decision_function(table).reshape(wins.shape), axis=1)


def simulate_finish(
    field: pd.DataFrame, aware: Pipeline, schedules: pd.DataFrame, weeks: pd.DataFrame,
    simulations: int = SIMULATIONS, seed: int = 17,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Score thousands of possible finishes with the trained model alone.

    Every remaining game is drawn from the teams' records, and every candidate
    replays his own 2026 games at random. Standings use the real tie-breaks, so
    only finishes that can still happen are counted. Returns the summary, then
    every finish with one column of MVP chances per candidate.

    Batches run on separate cores. Results depend only on `seed`, not on how
    many cores there are.
    """
    games = remaining_games(schedules)
    played = season_results(_regular_season(schedules))
    lines = _game_lines(field, weeks)
    sizes = [BATCH] * (simulations // BATCH) + ([simulations % BATCH] if simulations % BATCH else [])
    streams = np.random.SeedSequence(seed).spawn(len(sizes))
    jobs = [(field, aware, games, played, lines, size, stream) for size, stream in zip(sizes, streams)]
    if len(jobs) == 1:
        batches = [_simulate_batch(jobs[0])]
    else:
        with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
            batches = list(pool.map(_simulate_batch, jobs))
    probabilities = np.concatenate(batches)

    names = field.player_display_name.to_numpy()
    leads = np.bincount(probabilities.argmax(axis=1), minlength=len(field))
    summary = pd.DataFrame({
        "name": names,
        "leads": leads,
        "lead_share": leads / simulations,
        "avg_prob": probabilities.mean(axis=0),
    }).sort_values("leads", ascending=False, kind="stable", ignore_index=True)
    return summary, pd.DataFrame(probabilities, columns=names)


def sample_finishes(chances: pd.DataFrame, players: list[str], count: int = 18, seed: int = 17) -> list[dict]:
    """Pick real finishes to play back, with at least one for every listed player who ever won.

    `finish` is the simulation's own number. The site shows the full tally beside
    these, because rare winners are over-represented here on purpose.
    """
    leaders = chances.columns.to_numpy()[chances.to_numpy().argmax(axis=1)]
    rng = np.random.default_rng(seed)
    chosen = [int(rng.choice(np.flatnonzero(leaders == name))) for name in players if (leaders == name).any()]
    listed = np.flatnonzero(np.isin(leaders, players))
    for row in rng.permutation(listed):
        if len(chosen) >= min(count, len(listed)):
            break
        if row not in chosen:
            chosen.append(int(row))
    return [
        {"finish": row + 1, "winner": leaders[row], "chances": chances.iloc[row][players].round(4).to_dict()}
        for row in rng.permutation(chosen).tolist()
    ]


def _select_players(field: pd.DataFrame, games: list[dict]) -> pd.DataFrame:
    """Take leading candidates while their teams' remaining games fit in the seed table."""
    teams, chosen = set(), []
    for index, team in field.head(MAX_PLAYERS).team.items():
        wanted = teams | {team}
        if sum(bool({g["home"], g["away"]} & wanted) for g in games) > MAX_GAMES:
            continue
        teams = wanted
        chosen.append(index)
    return field.loc[chosen]


def _player(player, peers: pd.DataFrame, left: int, best) -> dict:
    """Describe one player's pace, limits and the model's response to his stats.

    Peers are assumed to keep their pace. Extra yards add EPA at the player's
    current rate, and touchdowns enter separately so they are not counted twice.
    """
    games = int(player.team_wins + player.team_losses + player.team_ties)
    growth = (games + left) / games
    receiving = player.position in ("WR", "TE")
    yards = int(player.receiving_yards if receiving else player.total_yards)
    tds = int(player.total_tds)
    epa_per_yard = float((player.receiving_epa if receiving else player.total_epa) / max(1, yards))
    plays = player.attempts + player.sacks_suffered + player.carries + player.targets
    spread = peers[["total_epa", "epa_per_play", "total_tds", "total_yards"]].std(ddof=0)
    spread = spread.replace(0, 1) * growth
    most_yards, most_tds = GAME_LIMITS[player.position]
    return {
        "name": player.player_display_name, "position": player.position, "team": player.team,
        "headshot_url": player.headshot_url,
        "yards_label": {"QB": "Passing + rushing yards", "RB": "Rushing + receiving yards"}.get(
            player.position, "Receiving yards"),
        "yards": yards, "tds": tds, "games_left": left,
        "pace_yards": round(yards * left / games), "pace_tds": round(tds * left / games),
        "max_yards": most_yards * left, "max_tds": most_tds * left,
        "best_yards": int(best[0]), "best_tds": int(best[1]),
        "buzz": float(player.buzz),
        "base": {name: float(player[name]) for name in FEATURES},
        "per_yard": {
            "total_epa_z": epa_per_yard / spread.total_epa,
            "epa_per_play_z": epa_per_yard / (max(1, plays) * spread.epa_per_play),
            "volume_z": 1 / spread.total_yards,
        },
        "per_td": {"total_tds_z": 1 / spread.total_tds},
    }


def build_simulator(
    field: pd.DataFrame, aware: Pipeline, blind: Pipeline,
    schedules: pd.DataFrame, weeks: pd.DataFrame,
) -> dict:
    """Export the model plus every reachable finish for the leading candidates' teams.

    `seeds` holds one row per combination of remaining games. Bit i of the row
    number is set when the home team wins game i, and each digit is a team's
    playoff seed (8 means it misses out). Other games go to the likelier winner.
    """
    games = remaining_games(schedules)
    played = season_results(_regular_season(schedules))
    chosen = _select_players(field, games)
    teams = list(dict.fromkeys(chosen.team))
    key = [i for i, g in enumerate(games) if {g["home"], g["away"]} & set(teams)]
    likely = [g["home_win_prob"] >= 0.5 for g in games]
    seeds = []
    for row in range(2 ** len(key)):
        outcome = list(likely)
        for bit, i in enumerate(key):
            outcome[i] = bool(row >> bit & 1)
        records = _finish(played, games, outcome)
        seeds.append("".join(str(records[team]["playoff_seed"]) for team in teams))

    now = season_records(played, SEASON)
    lines = dict(zip(field.index, _game_lines(field, weeks)))
    players = []
    for index, player in chosen.iterrows():
        left = sum(player.team in (g["home"], g["away"]) for g in games)
        peers = field.loc[field.peer_group == player.peer_group]
        players.append(_player(player, peers, left, lines[index].max(axis=0)))
    return {
        "games": [games[i] for i in key],
        "teams": [
            {"team": t, **{k: now[t][f"team_{k}"] for k in ("wins", "losses", "ties")}}
            for t in teams
        ],
        "seeds": seeds,
        "buzz_weight": BUZZ_WEIGHT,
        "aware": _parameters(aware), "blind": _parameters(blind),
        "players": players,
        "field": [
            {"name": p.player_display_name, "aware": float(p.model_score),
             "blind": float(p.model_score_position_blind), "prob_aware": float(p.mvp_prob),
             "prob_blind": float(p.mvp_prob_position_blind),
             "buzz": float(p.buzz)}
            for p in field.itertuples(index=False)
        ],
    }
