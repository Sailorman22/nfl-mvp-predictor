"""Regular-season NFL MVP candidates, standings and dashboard features."""

import warnings
from collections import defaultdict
from pathlib import Path

import pandas as pd

RAW_DIR = Path(__file__).resolve().parents[1] / "data" / "raw"
SEASONS = range(1999, 2027)
FRANCHISES = {"STL": "LA", "SD": "LAC", "OAK": "LV"}

# Use current franchise codes throughout, including before the 2002 realignment.
_DIVISIONS = {
    "AFC East": "BUF MIA NE NYJ",
    "AFC North": "BAL CIN CLE PIT",
    "AFC South": "HOU IND JAX TEN",
    "AFC West": "DEN KC LAC LV",
    "NFC East": "DAL NYG PHI WAS",
    "NFC North": "CHI DET GB MIN",
    "NFC South": "ATL CAR NO TB",
    "NFC West": "ARI LA SEA SF",
}
_OLD_DIVISIONS = {
    "AFC East": "BUF IND MIA NE NYJ",
    "AFC Central": "BAL CIN CLE JAX PIT TEN",
    "AFC West": "DEN KC LAC LV SEA",
    "NFC East": "ARI DAL NYG PHI WAS",
    "NFC Central": "CHI DET GB MIN TB",
    "NFC West": "ATL CAR LA NO SF",
}


def load_data(live: bool = False) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return season stats and schedules. Report the actual source in players.attrs."""
    if live:
        try:
            import nflreadpy as nfl

            seasons = list(SEASONS)
            players = nfl.load_player_stats(seasons, summary_level="reg").to_pandas()
            schedules = nfl.load_schedules(seasons).to_pandas()
            if any(set(seasons) - set(frame.season) for frame in (players, schedules)):
                raise ValueError("Incomplete season coverage from nflreadpy")
            players.attrs["source"] = "live"
            return players, schedules
        except Exception as exc:
            warnings.warn(f"Live NFL data unavailable, using both snapshots: {exc}", stacklevel=2)

    players = pd.read_parquet(RAW_DIR / "player_stats_1999_2026.parquet")
    players.attrs["source"] = "live_snapshot"
    return players, pd.read_parquet(RAW_DIR / "schedules_1999_2026.parquet")


def _win_pct(margins):
    return (sum(m > 0 for m in margins) + 0.5 * margins.count(0)) / len(margins)


def _break_tie(teams, games, divisions, season):
    """Resolve a tied record among division rivals or one team per division."""
    if len(teams) == 1:
        return teams[0]

    same_division = len({divisions[t] for t in teams}) == 1
    common = set.intersection(*[{opp for opp, _ in games[t]} for t in teams])

    def record_against(team, include, minimum=1):
        margins = [m for opp, m in games[team] if include(opp)]
        return _win_pct(margins) if len(margins) >= minimum else None

    def head_to_head(team):
        if same_division or len(teams) == 2:
            return record_against(team, lambda opp: opp in teams)
        # A multi-division sweep requires beating (or losing to) every rival.
        results = {opp: m for opp, m in games[team] if opp in teams}
        if len(results) == len(teams) - 1:
            if min(results.values()) > 0:
                return 1
            if max(results.values()) < 0:
                return -1
        return 0

    def conference(team):
        return record_against(team, lambda opp: divisions[opp][:3] == divisions[team][:3])

    def common_games(team):
        return record_against(team, common.__contains__, 1 if same_division else 4)

    def strength(team, wins_only):
        margins = [
            margin
            for opp, m in games[team] if not wins_only or m > 0
            for _, margin in games[opp]
        ]
        return _win_pct(margins) if margins else 0

    criteria = [head_to_head]
    if same_division:
        criteria.append(lambda t: record_against(t, lambda opp: divisions[opp] == divisions[t]))
    if same_division and season >= 2002:
        criteria.extend([common_games, conference])
    else:
        criteria.extend([conference, common_games])
    criteria.extend([
        lambda t: strength(t, wins_only=True),
        lambda t: strength(t, wins_only=False),
        lambda t: sum(m for _, m in games[t]),
    ])
    for criterion in criteria:
        scores = {t: criterion(t) for t in teams}
        if None in scores.values():
            continue
        best = max(scores.values())
        leaders = [t for t in teams if scores[t] == best]
        if len(leaders) < len(teams):
            return _break_tie(leaders, games, divisions, season)
    return min(teams)  # Stable fallback for unresolved ties.


def _conference_seeds(records, games, divisions, season):
    """Seed division champions first, then wild cards, from completed games only."""
    def best(teams):
        pct = max(records[t]["team_win_pct"] for t in teams)
        tied = [t for t in teams if records[t]["team_win_pct"] == pct]
        return _break_tie(tied, games, divisions, season)

    by_division = defaultdict(list)
    for team in records:
        by_division[divisions[team]].append(team)

    for conference in ("AFC", "NFC"):
        groups = [teams for div, teams in by_division.items() if div.startswith(conference)]
        champions = []
        for group in groups:
            champion = best(group)
            champions.append(champion)
            group.remove(champion)
        slots = 7 if season >= 2020 else 6
        for seed in range(1, slots + 1):
            if champions:
                team = best(champions)
                champions.remove(team)
            else:
                contenders = [best(group) for group in groups if group]
                if not contenders:
                    break
                team = best(contenders)
                by_division[divisions[team]].remove(team)
            records[team]["playoff_seed"] = seed


def season_records(results, season: int) -> dict[str, dict]:
    """Build one season's standings and seeds from (home, away, home margin) results."""
    alignment = _OLD_DIVISIONS if season < 2002 else _DIVISIONS
    divisions = {team: div for div, teams in alignment.items() for team in teams.split()}
    games = defaultdict(list)
    for home, away, margin in results:
        games[home].append((away, margin))
        games[away].append((home, -margin))

    records = {}
    for team, played in games.items():
        margins = [m for _, m in played]
        wins = sum(m > 0 for m in margins)
        ties = margins.count(0)
        losses = len(margins) - wins - ties
        records[team] = {
            "season": season, "team": team, "conference": divisions[team][:3],
            "team_wins": wins, "team_losses": losses, "team_ties": ties,
            "team_record": f"{wins}-{losses}" + (f"-{ties}" if ties else ""),
            "team_win_pct": _win_pct(margins), "point_diff": sum(margins),
            "playoff_seed": 8,
        }
    _conference_seeds(records, games, divisions, season)
    return records


def season_results(schedule: pd.DataFrame) -> list[tuple[str, str, int]]:
    """List completed games as (home, away, home margin) with current franchise codes."""
    done = schedule.dropna(subset=["home_score", "away_score"])
    return [
        (FRANCHISES.get(g.home_team, g.home_team), FRANCHISES.get(g.away_team, g.away_team),
         int(g.home_score - g.away_score))
        for g in done.itertuples(index=False)
    ]


def compute_team_records(schedules_df: pd.DataFrame) -> pd.DataFrame:
    """Count ties as half a win. Seed 8 denotes any non-playoff team."""
    regular = schedules_df.loc[
        schedules_df.game_type.eq("REG") & schedules_df.season.isin(SEASONS)
    ]
    rows = []
    for season, schedule in regular.groupby("season"):
        rows.extend(season_records(season_results(schedule), season).values())
    return pd.DataFrame(rows)


def load_weeks(live: bool = False) -> pd.DataFrame:
    """Return each player's 2026 regular-season games, for simulating the finish."""
    path = RAW_DIR / "player_weeks_2026.parquet"
    if live:
        try:
            import nflreadpy as nfl

            return nfl.load_player_stats([2026], summary_level="week").to_pandas()
        except Exception as exc:
            warnings.warn(f"Live weekly data unavailable, using the snapshot: {exc}", stacklevel=2)
    return pd.read_parquet(path)


def _label_winners(candidates):
    winners = pd.read_csv(RAW_DIR / "historical_mvp_winners.csv")

    def normalize(names):
        return names.str.casefold().str.replace(r"[^a-z0-9]", "", regex=True)

    winners["_name"] = normalize(winners.player_name)
    candidates["_name"] = normalize(candidates.player_display_name)
    keys = ["season", "_name"]
    labeled = candidates.merge(
        winners[keys + ["vote_share"]], on=keys, how="left", validate="many_to_one"
    )
    matches = labeled.loc[labeled.vote_share.notna(), keys]
    if len(matches) != len(winners) or matches.duplicated().any():
        raise ValueError("Each historical MVP must match exactly one candidate")
    labeled["won_mvp"] = labeled.vote_share.notna().astype(int)
    labeled["vote_share"] = labeled.vote_share.fillna(0.0)
    # Everyone who received votes, so the model can learn from close seconds too.
    votes = pd.read_csv(RAW_DIR / "historical_mvp_votes.csv")
    votes["_name"] = normalize(votes.player_name)
    labeled = labeled.merge(votes[keys + ["points"]], on=keys, how="left", validate="many_to_one")
    labeled["vote_points"] = labeled.pop("points").fillna(0.0)
    return labeled.drop(columns="_name")


def build_candidates(players: pd.DataFrame, schedules: pd.DataFrame) -> pd.DataFrame:
    """Build one row per qualifying player-season from the full historical inputs."""
    qb = players.position.eq("QB") & (
        (players.attempts >= 200) | ((players.games >= 8) & (players.passing_yards >= 1500))
    )
    rb = players.position.eq("RB") & (players.rushing_yards + players.receiving_yards >= 900)
    receiver = players.position.isin(["WR", "TE"]) & (players.receiving_yards >= 900)
    regular = players.season_type.eq("REG") & players.season.isin(SEASONS)
    df = players.loc[regular & (qb | rb | receiver)].copy()
    df["team"] = df.recent_team.replace(FRANCHISES)
    df = _label_winners(df)
    df = df.merge(
        compute_team_records(schedules), how="left", on=["season", "team"], validate="many_to_one"
    )
    if df.team_win_pct.isna().any():
        raise ValueError("Missing regular-season team record for an MVP candidate")

    df["is_qb"] = df.position.eq("QB").astype(int)
    df["is_receiver"] = df.position.isin(["WR", "TE"]).astype(int)
    df["playoff_seed_inv"] = (8 - df.playoff_seed) / 7
    df["scrimmage_yards"] = df.rushing_yards + df.receiving_yards
    df["total_yards"] = df.passing_yards + df.scrimmage_yards
    df["total_tds"] = df.passing_tds + df.rushing_tds + df.receiving_tds
    df["interceptions"] = df.passing_interceptions
    df["turnovers"] = df.interceptions + df.fumbles_lost_total
    df["total_epa"] = df[["passing_epa", "rushing_epa", "receiving_epa"]].sum(axis=1)
    plays = df.attempts + df.sacks_suffered + df.carries + df.targets
    df["epa_per_play"] = df.total_epa / plays.clip(lower=1)
    # CPOE coverage begins in 2006. Earlier seasons have no CPOE signal.
    df["cpoe"] = df.passing_cpoe.where(df.position.eq("QB"), 0.0).fillna(0.0)

    # Compare production with positional peers. Non-QBs have no CPOE signal,
    # and only the aware model gets an explicit QB indicator.
    df["peer_group"] = df.position.replace({"WR": "WR/TE", "TE": "WR/TE"})
    features = ["total_epa", "epa_per_play", "total_tds", "total_yards", "cpoe", "turnovers"]
    # Teams play on different days, so midweek some have an extra game. Use totals per team
    # game, or whoever plays on Thursday gains on everybody until Sunday.
    rates = df[features].copy()
    team_games = df.team_wins + df.team_losses + df.team_ties
    totals = ["total_epa", "total_tds", "total_yards", "turnovers"]
    rates[totals] = rates[totals].div(team_games, axis=0)
    groups = rates.groupby([df.season, df.peer_group])
    z = (rates - groups.transform("mean")) / groups.transform("std", ddof=0).replace(0, 1)
    df[["total_epa_z", "epa_per_play_z", "total_tds_z", "volume_z", "cpoe_z", "turnovers_z"]] = z
    # Compare each team's record with the rest of that season's candidates.
    records = df.groupby("season").team_win_pct
    df["wins_z"] = (df.team_win_pct - records.transform("mean")) / records.transform("std", ddof=0)
    return df


def get_remaining_schedule_2026(schedules_df: pd.DataFrame) -> dict[str, list[str]]:
    """List unplayed Week 17 and 18 games in order, from each team's perspective."""
    remaining = schedules_df.loc[
        schedules_df.season.eq(2026) & schedules_df.game_type.eq("REG")
        & schedules_df.week.isin([17, 18])
        & (schedules_df.home_score.isna() | schedules_df.away_score.isna())
    ]
    matchups = defaultdict(list)
    for game in remaining.sort_values("week").itertuples(index=False):
        matchups[game.home_team].append(f"Week {game.week} vs {game.away_team}")
        matchups[game.away_team].append(f"Week {game.week} @ {game.home_team}")
    return dict(matchups)
