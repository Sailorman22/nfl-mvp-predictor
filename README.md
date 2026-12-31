# NFL MVP Predictor

Who's winning the 2026 NFL MVP? A model trained on 27 seasons of AP voting, and a site that puts the race on a football field where every 1% chance is one yard.

It started with one question: can Seahawks receiver Jaxon Smith-Njigba become the first wide receiver ever to win it?

## What it does
- **Ranks the race** from stats, team record and playoff seed. Betting odds are never used in a prediction.
- **Shows the position bias.** Two models, one that knows who plays quarterback and one that doesn't.
- **Finds similar seasons** among 2,471 since 1999, matched by position, with MVP and OPOY winners labelled.
- **Lets you finish the season.** Change stats for several players and pick the remaining games. Playoff seeds follow the NFL's tie-break rules, so impossible finishes never appear.
- **Makes a final call** from 5,000 simulated finishes.
- **Checks itself.** Each past season is predicted by a model that never saw it.

## Data Sources & Provenance
- **nflverse via `nflreadpy` (LIVE):** Regular-season player stats (1999–2026 through Week 16), schedules, EPA, CPOE, and team records.
- **Historical AP NFL MVP Labels (1999–2025):** Verified from Wikipedia's AP NFL Most Valuable Player table (`data/raw/historical_mvp_winners.csv`). *Note:* Direct automated requests to Pro-Football-Reference returned HTTP 403/Cloudflare timeouts from this environment, so verified Wikipedia AP MVP winner & vote-share records are used for 1999–2025.
- **Sportsbook & Prediction Market Odds (comparison only, Dec 30, 2026):** Pulled from CypherOdds (Polymarket, Kalshi, FanDuel NJ, BetRivers NJ) and BettorEdge (`data/raw/odds_2026_w17.json`).
- **Media Narrative Scores:** Scored per candidate per week from collected Week 17 NFL MVP articles and chatter (`data/raw/headlines_2026_w17.json`) via `src/narrative.py`.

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
