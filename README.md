# 2026 NFL MVP Predictor — Can JSN Win MVP?

An open-source NFL MVP prediction model and interactive dashboard for the **2026 NFL regular season** (entering Week 17, with Weeks 17 and 18 remaining). Built around the central question: **can Seattle Seahawks WR Jaxon Smith-Njigba (JSN) realistically become the first wide receiver in NFL history to win AP MVP?**

## Features
- **Ranked Top-N 2026 MVP Candidates** with predicted MVP probability, model score, efficiency metrics (EPA/play, CPOE), team record/seed, market odds, and media narrative score.
- **Historical Comps** — nearest-neighbor past MVP seasons (1999–2025) on standardized production and team-success features (e.g., *"looks like Patrick Mahomes 2018"*).
- **JSN "Path to Favorite" Counterfactual Engine** — simulates Weeks 17–18 stat lines (yards, TDs, Seahawks wins/seed, 2,000-yard milestone, narrative surge) through the trained model, explicitly showing positional bias (**0 WRs have ever won AP MVP**) with both **position-aware** and **position-blind** model runs.
- **Leave-One-Season-Out (LOSO) Backtest** across 27 historical seasons (1999–2025), reporting Top-1 and Top-3 accuracy.
- **Post-Game Update Script** (`scripts/update.py`) to re-pull `nflreadpy` stats, odds, and narrative scores and regenerate dashboard JSON after each game day.

## Data Sources & Provenance
- **nflverse via `nflreadpy` (LIVE):** Regular-season player stats (1999–2026 through Week 16), schedules, EPA, CPOE, and team records.
- **Historical AP NFL MVP Labels (1999–2025):** Verified from Wikipedia's AP NFL Most Valuable Player table (`data/raw/historical_mvp_winners.csv`). *Note:* Direct automated requests to Pro-Football-Reference returned HTTP 403/Cloudflare timeouts from this environment, so verified Wikipedia AP MVP winner & vote-share records are used for 1999–2025.
- **Sportsbook & Prediction Market Odds (LIVE snapshot Dec 30, 2026):** Pulled from CypherOdds (Polymarket, Kalshi, FanDuel NJ, BetRivers NJ) and BettorEdge (`data/raw/odds_2026_w17.json`).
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
