"""Would mixing in the executives' survey have called past MVPs? Writes data/processed/poll_test.json.

Each season is frozen with two weeks left, when the survey comes out. The model plays
out the rest the same way the site does, and has only seen earlier seasons. The mix is
fixed at half and half. Run by hand: it downloads weekly stats for every season tested.
"""

import json
from math import exp
from pathlib import Path
import sys

import nflreadpy as nfl
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src import data_pipeline
from src.buzz import with_execs
from src.data_pipeline import FRANCHISES, RAW_DIR, build_candidates
from src.model import BLIND_FEATURES, FEATURES, _fit
from src.simulator import _game_lines, _simulate_batch, home_win_model

WEEKS_LEFT = 2
FINISHES = 10_000
MEANS = ["passing_cpoe"]
LABELS = ["position", "player_display_name", "team"]


def frozen_field(weeks, schedules, last_week):
    """Rebuild one season's candidates from the games played through `last_week`."""
    played = weeks.loc[weeks.week <= last_week].sort_values("week")
    numbers = played.select_dtypes("number").columns.difference(["season", "week", *MEANS])
    played = played.assign(passing_cpoe=played.passing_cpoe * played.attempts)
    groups = played.groupby("player_id")
    stats = groups[[*numbers, *MEANS]].sum().join(groups[LABELS].last())
    stats["passing_cpoe"] /= stats.attempts.clip(lower=1)
    stats["games"] = groups.size()
    stats = stats.reset_index().rename(columns={"team": "recent_team"})
    stats["season"], stats["season_type"] = int(weeks.season.iloc[0]), "REG"
    so_far = schedules.copy()
    so_far.loc[so_far.week > last_week, ["home_score", "away_score"]] = np.nan
    return build_candidates(stats, so_far), played


def unlabelled(candidates):
    """Skip the winner lookup, which expects every season at once."""
    return candidates.assign(won_mvp=0, vote_share=0.0, vote_points=0.0)


def main():
    polls = json.loads((RAW_DIR / "exec_polls.json").read_text(encoding="utf-8"))["polls"]
    players, schedules = data_pipeline.load_data(live=True)
    regular = schedules.loc[schedules.game_type.eq("REG")]
    history = build_candidates(players, schedules)
    edge, slope = home_win_model(schedules)
    weekly = nfl.load_player_stats([int(y) for y in polls], summary_level="week").to_pandas()
    weekly = weekly.loc[weekly.season_type.eq("REG")]
    data_pipeline._label_winners = unlabelled
    rows = []
    for year in map(int, polls):
        season = regular.loc[regular.season.eq(year)]
        last_week = int(season.week.max()) - WEEKS_LEFT
        field, played = frozen_field(weekly.loc[weekly.season.eq(year)], season, last_week)
        field = field.reset_index(drop=True)
        records = season_win_pct(season, last_week)
        games = [
            {"home": home, "away": away,
             "home_win_prob": 1 / (1 + exp(-(edge + slope * (records[home] - records[away]))))}
            for home, away in season.loc[season.week > last_week, ["home_team", "away_team"]].replace(FRANCHISES).to_numpy()
        ]
        past = history.loc[history.season < year]
        job = (field, _fit(past, FEATURES, year), _fit(past, BLIND_FEATURES, year), games,
               _game_lines(field, played), np.zeros(len(field)), FINISHES, np.random.SeedSequence(year))
        model = dict(zip(field.player_display_name, _simulate_batch(job)[0] / FINISHES))
        votes = polls[str(year)]["votes"]
        mixed = with_execs(model, votes)
        winner = history.loc[history.season.eq(year) & history.won_mvp.eq(1), "player_display_name"].iloc[0]
        row = {"season": year, "winner": winner}
        for name, chances in (("model", model), ("execs", votes), ("mixed", mixed)):
            row[name] = max(chances, key=chances.get)
        row |= {"winner_chance_model": round(model[winner], 4), "winner_chance_mixed": round(mixed[winner], 4)}
        rows.append(row)
        print(row)
    result = {"weeks_left": WEEKS_LEFT, "seasons": rows,
              **{f"{k}_correct": sum(r[k] == r["winner"] for r in rows) for k in ("model", "execs", "mixed")}}
    path = ROOT / "data" / "processed" / "poll_test.json"
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print({k: v for k, v in result.items() if k != "seasons"})


def season_win_pct(season: pd.DataFrame, last_week: int) -> dict[str, float]:
    """Each team's win rate through `last_week`. A tie counts as half a win."""
    games = season.loc[season.week <= last_week].dropna(subset=["home_score"])
    margin = np.sign(games.home_score - games.away_score)
    sides = pd.concat([
        pd.DataFrame({"team": games.home_team, "won": 0.5 + margin / 2}),
        pd.DataFrame({"team": games.away_team, "won": 0.5 - margin / 2}),
    ])
    return sides.assign(team=sides.team.replace(FRANCHISES)).groupby("team").won.mean().to_dict()


if __name__ == "__main__":
    main()
