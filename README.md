# NFL MVP Predictor

Who's winning the 2026 NFL MVP? A machine learning model trained on every AP MVP vote since 1999, and a site that draws the race on a coach's whiteboard, where every 1% chance is one yard.

It started with one question: can Seahawks receiver Jaxon Smith-Njigba become the first wide receiver ever to win it?

**Live site: [nflmvppredictor.vercel.app](https://nflmvppredictor.vercel.app)**

## What it does
- **Ranks the race** from stats and team record. The stats half of each chance is an average over 1,000,000 simulated finishes, so games still to play count for everybody. Betting odds are never used in a prediction.
- **Adds the league's consensus.** Every chance on the site is half stats model and half a yearly survey of team executives. They don't vote for MVP (a panel of 50 media members does), but their picks show where opinion is heading.
- **Shows the position bias.** Both models grade players against their own position and count team wins. One also learns voters' habit of picking quarterbacks, and the other leaves it out.
- **Finds similar seasons** among 2,471 since 1999, matched by position, with MVP and OPOY winners labelled.
- **Lets you finish the season.** Change stats for several players and pick the remaining games. Playoff seeds follow the NFL's tie-break rules, so impossible finishes never appear.
- **Makes a final call** from 1,000,000 simulated finishes.
- **Checks itself.** Each past season is predicted by a model that never saw it. It picks the real MVP first in 21 of 27 seasons and has him in its top three in 25.

## Data Sources & Provenance
- **nflverse via `nflreadpy` (LIVE):** Regular-season player stats (1999–2026 through Week 16), schedules, EPA, CPOE, and team records.
- **Historical AP NFL MVP Labels (1999–2025):** Verified from Wikipedia's AP NFL Most Valuable Player table (`data/raw/historical_mvp_winners.csv`). *Note:* Direct automated requests to Pro-Football-Reference returned HTTP 403/Cloudflare timeouts from this environment, so verified Wikipedia AP MVP winner & vote-share records are used for 1999–2025.
- **MVP votes (1999-2025):** every player who received votes, in `data/raw/historical_mvp_votes.csv`. The numbers originate from Pro-Football-Reference and were collected by [jjrawci/NFL-mvp-model](https://github.com/jjrawci/NFL-mvp-model). They match the winners on Wikipedia and two other vote lists.
- **Media buzz (daily):** the share of the past week's MVP headlines that name each player. One Google News search for "NFL MVP" covers everybody, and wording makes no difference (`src/buzz.py`).
- **Prediction market (daily):** Polymarket prices, shown for comparison only.
- **Quotes and executive poll:** picked by hand in `data/raw/takes.json`, each linked to its source. Past executive polls are in `data/raw/exec_polls.json`.

## The model
`src/model.py` fits a multinomial choice model: each season, voters split their votes among that season's candidates. It learns from full vote counts instead of only the winners, so a close second teaches it more than last place.

It uses eight inputs: playing quarterback, playing receiver, team wins compared with other candidates, yards, touchdowns, turnovers, points added per play and accuracy above expected. Production is measured per team game against players at the same position that season, so a Thursday game gives nobody a head start. Good stats can only help and turnovers can only hurt. Voters change, so recent seasons count more: a season's weight halves every eight years.

| Held-out seasons, 1999-2025 | First version | Now |
|---|---|---|
| Real MVP picked first | 15 of 27 | 21 of 27 |
| Real MVP in the top three | 24 of 27 | 25 of 27 |

The harder test predicts each season from earlier seasons only, the way 2026 has to be predicted. Since 2007 it gets 14 of 19 right on the first pick.

The model was locked on December 30, 2026, before Week 17. A last idea, a penalty for teams winning under 70% of their games, was tested first and left out because it did not improve the forecast test. Learning from the Offensive Player of the Year race as well was tested afterward and also left out: the more it counted, the fewer MVPs the model got right.

Those tests use finished seasons. Replaying each season with two weeks to go is harder. Scoring the stats as they stood found the eventual MVP first in 16 of 27 seasons, and averaging over the games left found him in 20. Using only earlier seasons, both got 12 of 19. That is why the site publishes the average.

### Adding the executives
Stats can't show who voters have settled on. Tom Pelissero surveys NFL executives every December, so `scripts/test_exec_mix.py` froze eight past seasons with two weeks left and called each one from earlier seasons only. The mix was fixed at half and half before the test.

| Two weeks left, 2017-2022, 2024 and 2025 | First pick right |
|---|---|
| Model alone | 5 of 8 |
| Executives alone | 6 of 8 |
| Half and half | 7 of 8 |

The mix got 2024 (Josh Allen) and 2025 (Matthew Stafford). It missed 2020, when both sides liked Patrick Mahomes over Aaron Rodgers. Eight seasons is a small sample. No December 2023 survey was found. Sports Illustrated's midseason survey that year (23 of 39 votes for Lamar Jackson) would have put Jackson first, 32% to Christian McCaffrey's 30%, but it is a different survey from a different point in the season, so it isn't counted. Its postseason survey came out after the award, so it can't be used. The 2016 survey, whose vote counts were not found, was won by Ezekiel Elliott, and Matt Ryan won MVP.

### Where the model falls short
On finished seasons it has missed the last three MVPs. In 2025 it took Drake Maye over Matthew Stafford, who won by about half a point of the vote. In 2024 it took Jared Goff, whose team won 15 games, over Josh Allen. In 2023 it took Christian McCaffrey, though no running back has won since 2012.

Counting recent seasons even more (a half-life of four years) was tested in January 2027. It was slightly better on finished seasons but worse with two weeks to go, so it was left out.

Many setups were compared on the same 27 seasons, so expect new seasons to be a little harder than this table suggests.

## Daily updates
`.github/workflows/daily.yml` refreshes stats, headlines, prices and the forecast every day during the season, at about 9 a.m. Central, checks the result, and commits it. GitHub only runs it from the `main` branch.

## Quick Start
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/update.py
pytest
```

## Web Dashboard
```bash
cd web && npm install && npm run dev
```
