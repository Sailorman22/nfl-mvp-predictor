"""Play out the rest of the regular season: who finishes on top, and what could change it."""

from concurrent.futures import ProcessPoolExecutor
from math import exp
import os

import numpy as np
import pandas as pd
from scipy.special import softmax
from sklearn.linear_model import LogisticRegression

from .data_pipeline import FRANCHISES, RAW_DIR, season_records, season_results
from .model import FEATURES, VoteModel

SEASON = 2026
SIMULATIONS = 1_000_000
BATCH = 10_000
PLAYBACK = 18
MAX_PLAYERS = 8
MAX_GAMES = 12  # Keeps the seed table at or below 4,096 possible finishes.
BUZZ_WEIGHT = 0.15
LABELS = {
    "is_qb": "Playing quarterback",
    "is_receiver": "Playing receiver",
    "wins_z": "Winning more than other candidates",
    "epa_per_play_z": "Points added per play",
    "total_tds_z": "Touchdowns",
    "volume_z": "Yards",
    "turnovers_z": "Turnovers",
    "cpoe_z": "Accuracy above expected",
}
# NFL single-game records: 554 passing yards (Van Brocklin, 1951), 336 yards from
# scrimmage (Anderson, 1989), seven passing touchdowns and six by any other player.
TURNOVER_LIMIT = 5  # Per game, for the site's slider.
GAME_LIMITS = {"QB": (554, 7), "RB": (336, 6), "WR": (336, 6), "TE": (336, 6)}


def _parameters(model: VoteModel) -> dict:
    return {
        "feature_names": model.features,
        "coefficients": model.coefficients.tolist(),
        "feature_means": model.means.tolist(),
        "feature_stds": model.stds.tolist(),
    }


def position_bias(model: VoteModel) -> dict:
    winners = pd.read_csv(RAW_DIR / "historical_mvp_winners.csv")
    counts = winners.position.value_counts()
    # Coefficients are per standard deviation, so divide to get the full 0 -> 1 switch.
    switch = dict(zip(model.features, model.coefficients / model.stds))
    return {
        "wr_mvps_since_1957": 0,
        "qb_mvps_since_1999": int(counts["QB"]),
        "rb_mvps_since_1999": int(counts["RB"]),
        "receiver_vs_qb_odds": exp(switch["is_receiver"] - switch["is_qb"]),
        "rb_vs_qb_odds": exp(-switch["is_qb"]),
    }


def feature_weights(model: VoteModel) -> list[dict]:
    return [
        {"feature": name, "label": LABELS[name], "coefficient": float(weight)}
        for name, weight in zip(model.features, model.coefficients)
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
    """Return each candidate's games as rows of yards, touchdowns, EPA, plays and turnovers."""
    regular = weeks.loc[weeks.season_type.eq("REG")]
    lines = pd.DataFrame({
        "player_id": regular.player_id,
        "yards": regular.passing_yards + regular.rushing_yards + regular.receiving_yards,
        "tds": regular.passing_tds + regular.rushing_tds + regular.receiving_tds,
        "epa": regular[["passing_epa", "rushing_epa", "receiving_epa"]].sum(axis=1),
        "plays": regular.attempts + regular.sacks_suffered + regular.carries + regular.targets,
        "turnovers": regular.passing_interceptions + regular.fumbles_lost_total,
    })
    lines = lines.fillna({"epa": 0.0, "yards": 0, "tds": 0, "plays": 0, "turnovers": 0})
    games = {key: rows.drop(columns="player_id").to_numpy(float)
             for key, rows in lines.loc[lines.plays > 0].groupby("player_id")}
    return [games[key] for key in field.player_id]


def _simulate_batch(job) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict[int, np.ndarray]]:
    """Play one batch of finishes.

    Return each candidate's total MVP chance with and without position counted, the
    winner of every finish, and the chances in a few finishes: some at random, plus
    the first each player won. Winners count the executives' survey as half.
    """
    field, aware, blind, games, lines, execs, finishes, seed = job
    rng = np.random.default_rng(seed)
    likely = np.array([g["home_win_prob"] for g in games])
    home_wins = rng.random((finishes, len(games))) < likely
    wins = np.empty((finishes, len(field)))
    totals = np.empty((finishes, len(field), 5))
    plays = field.attempts + field.sacks_suffered + field.carries + field.targets
    current = np.column_stack([
        field.total_yards, field.total_tds, field.total_epa, plays, field.turnovers,
    ])
    for j, (player, own) in enumerate(zip(field.itertuples(index=False), lines)):
        mine = [i for i, g in enumerate(games) if player.team in (g["home"], g["away"])]
        at_home = np.array([games[i]["home"] == player.team for i in mine], dtype=bool)
        won = (home_wins[:, mine] == at_home).sum(axis=1)
        season = player.team_wins + player.team_losses + player.team_ties + len(mine)
        wins[:, j] = (player.team_wins + 0.5 * player.team_ties + won) / season
        draws = rng.integers(len(own), size=(finishes, len(mine)))
        totals[:, j] = current[j] + own[draws].sum(axis=1)
        # Yards, touchdowns and turnovers count per team game, as they do in the model.
        totals[:, j, [0, 1, 4]] /= season

    raw = {
        "epa_per_play_z": totals[..., 2] / totals[..., 3], "total_tds_z": totals[..., 1],
        "volume_z": totals[..., 0], "turnovers_z": totals[..., 4],
    }
    features = {
        name: np.broadcast_to(field[name].to_numpy(dtype=float), wins.shape)
        for name in ("is_qb", "is_receiver", "cpoe_z")
    }
    features["wins_z"] = (wins - wins.mean(axis=1, keepdims=True)) / wins.std(axis=1, keepdims=True)
    for name, values in raw.items():
        z = np.empty_like(values)
        for group in field.peer_group.unique():
            peers = field.peer_group.eq(group).to_numpy()
            sample = values[:, peers]
            spread = sample.std(axis=1, keepdims=True)
            z[:, peers] = (sample - sample.mean(axis=1, keepdims=True)) / np.where(spread, spread, 1)
        features[name] = z
    def chance(model):
        return softmax(sum(
            (features[name] - mean) / std * weight
            for name, mean, std, weight in zip(model.features, model.means, model.stds, model.coefficients)
        ), axis=1)

    chances = chance(aware)
    mixed = (chances + execs) / 2 if execs.any() else chances
    winners = mixed.argmax(axis=1)
    keep = {*rng.integers(finishes, size=5).tolist(), *np.unique(winners, return_index=True)[1].tolist()}
    return chances.sum(axis=0), chance(blind).sum(axis=0), winners.astype(np.uint8), {row: mixed[row] for row in sorted(keep)}


def simulate_finish(
    field: pd.DataFrame, aware: VoteModel, blind: VoteModel, schedules: pd.DataFrame, weeks: pd.DataFrame,
    execs: dict[str, float] | None = None, simulations: int = SIMULATIONS, seed: int = 17,
) -> tuple[pd.DataFrame, list[dict]]:
    """Score a million possible finishes. `execs` holds shares of the executives' survey.

    Every remaining game is drawn from the teams' records, and every candidate
    replays his own 2026 games at random. Returns the summary, then a few real
    finishes for the site to play back.

    Batches run on separate cores. Results depend only on `seed`, not on how
    many cores there are.
    """
    games = remaining_games(schedules)
    lines = _game_lines(field, weeks)
    shares = field.player_display_name.map(execs or {}).fillna(0.0).to_numpy(dtype=float)
    sizes = [min(BATCH, simulations - start) for start in range(0, simulations, BATCH)]
    streams = np.random.SeedSequence(seed).spawn(len(sizes))
    jobs = [(field, aware, blind, games, lines, shares, size, stream) for size, stream in zip(sizes, streams)]
    if len(jobs) == 1:
        batches = [_simulate_batch(jobs[0])]
    else:
        with ProcessPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
            batches = list(pool.map(_simulate_batch, jobs))

    names = field.player_display_name.to_numpy()
    winners = np.concatenate([batch[2] for batch in batches])
    leads = np.bincount(winners, minlength=len(field))
    summary = pd.DataFrame({
        "name": names,
        "leads": leads,
        "lead_share": leads / simulations,
        "avg_prob": sum(batch[0] for batch in batches) / simulations,
        "avg_prob_blind": sum(batch[1] for batch in batches) / simulations,
    }).sort_values("leads", ascending=False, kind="stable", ignore_index=True)

    kept = {i * BATCH + row: chances for i, batch in enumerate(batches) for row, chances in batch[3].items()}
    return summary, _playback(kept, winners, names, seed)


def play_out(field: pd.DataFrame, finish: pd.DataFrame) -> pd.DataFrame:
    """Publish each player's average chance over the simulated finishes, and rank by it.

    Players have different numbers of games left. Averaging over everyone's remaining
    games counts the big days still to come, which today's stats alone cannot.
    """
    averages = finish.set_index("name")
    played = field.rename(columns={"mvp_prob": "mvp_prob_today"}).drop(columns="mvp_prob_position_blind")
    played["mvp_prob"] = played.player_display_name.map(averages.avg_prob)
    played["mvp_prob_position_blind"] = played.player_display_name.map(averages.avg_prob_blind)
    played = played.sort_values("mvp_prob", ascending=False, kind="stable", ignore_index=True)
    played["rank"] = played.index + 1
    return played


def _playback(kept: dict[int, np.ndarray], winners, names, seed: int) -> list[dict]:
    """Pick real finishes to show, with at least one for everybody who ever won.

    `finish` is the simulation's own number. The site shows the full tally beside
    these, because rare winners are over-represented here on purpose.
    """
    rng = np.random.default_rng(seed)
    by_winner = {}
    for row in rng.permutation(sorted(kept)).tolist():
        by_winner.setdefault(int(winners[row]), []).append(row)
    chosen = [rows.pop() for rows in by_winner.values()]
    # Share out the other slots the way the wins themselves were shared out.
    share = np.bincount(winners, minlength=len(names)) / len(winners)
    slots = max(0, PLAYBACK - len(chosen))
    for player, rows in by_winner.items():
        chosen += rows[: round(share[player] * slots)]
    return [
        {"finish": row + 1, "winner": names[winners[row]], "chances": dict(zip(names, kept[row].round(4).tolist()))}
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

    The model reads yards, touchdowns and turnovers per team game. Peers are assumed
    to keep their pace. Extra yards add EPA at the player's current rate.
    Touchdowns and turnovers enter separately.
    """
    games = int(player.team_wins + player.team_losses + player.team_ties)
    final = games + left
    receiving = player.position in ("WR", "TE")
    yards = int(player.receiving_yards if receiving else player.total_yards)
    tds = int(player.total_tds)
    epa_per_yard = float((player.receiving_epa if receiving else player.total_epa) / max(1, yards))
    plays = player.attempts + player.sacks_suffered + player.carries + player.targets
    peer_games = peers.team_wins + peers.team_losses + peers.team_ties
    rates = peers[["total_tds", "total_yards", "turnovers"]].div(peer_games, axis=0)
    # How far apart season totals end up if everyone keeps his pace.
    spread = rates.std(ddof=0).replace(0, 1) * final
    epa_spread = (peers.epa_per_play.std(ddof=0) or 1) * final / games
    most_yards, most_tds = GAME_LIMITS[player.position]
    return {
        "name": player.player_display_name, "position": player.position, "team": player.team,
        "headshot_url": player.headshot_url,
        "yards_label": {"QB": "Passing + rushing yards", "RB": "Rushing + receiving yards"}.get(
            player.position, "Receiving yards"),
        "yards": yards, "tds": tds, "games_left": left,
        "pace_yards": round(yards * left / games), "pace_tds": round(tds * left / games),
        "max_yards": most_yards * left, "max_tds": most_tds * left,
        "turnovers": int(player.turnovers),
        "pace_turnovers": round(player.turnovers * left / games),
        "max_turnovers": TURNOVER_LIMIT * left,
        "best_yards": int(best[0]), "best_tds": int(best[1]),
        "buzz": float(player.buzz),
        "base": {name: float(player[name]) for name in FEATURES},
        "per_yard": {
            "epa_per_play_z": epa_per_yard / (max(1, plays) * epa_spread),
            "volume_z": 1 / spread.total_yards,
        },
        "per_td": {"total_tds_z": 1 / spread.total_tds},
        "per_turnover": {"turnovers_z": 1 / spread.turnovers},
    }


def build_simulator(
    field: pd.DataFrame, aware: VoteModel, blind: VoteModel,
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
        # Turns a final record into the model's comparison with this season's candidates.
        "win_pct": {"mean": float(field.team_win_pct.mean()), "std": float(field.team_win_pct.std(ddof=0))},
        "buzz_weight": BUZZ_WEIGHT,
        "aware": _parameters(aware), "blind": _parameters(blind),
        "players": players,
        "field": [
            {"name": p.player_display_name, "aware": float(p.model_score),
             "blind": float(p.model_score_position_blind), "prob_aware": float(p.mvp_prob),
             "prob_blind": float(p.mvp_prob_position_blind),
             "buzz": float(p.buzz), "execs": float(p.exec_share)}
            for p in field.itertuples(index=False)
        ],
    }
