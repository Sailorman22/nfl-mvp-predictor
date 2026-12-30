# Dashboard JSON Contract (`data/processed/dashboard_data.json`)

Both the Python pipeline (`scripts/update.py`) and the web dashboard (`web/`) adhere to this exact schema.

```json
{
  "meta": {
    "season": 2026,
    "completed_week": 16,
    "remaining_weeks": [17, 18],
    "generated_at_utc": "2026-12-30T09:30:00Z",
    "model_name": "Regularized Logistic Regression (L2)",
    "training_seasons": "1999-2025 (27 seasons)",
    "data_sources": [
      {"name": "nflverse (nflreadpy)", "status": "live", "pulled_at": "2026-12-30", "note": "1999-2026 regular season stats & schedules through Week 16"},
      {"name": "Historical AP MVP Labels", "status": "live_fallback", "pulled_at": "2026-12-30", "note": "Wikipedia AP MVP table (1999-2025); Pro-Football-Reference returned HTTP 403"},
      {"name": "Sportsbook & Market Odds", "status": "live_snapshot", "pulled_at": "2026-12-30", "note": "CypherOdds (Polymarket, Kalshi, FanDuel, BetRivers) & BettorEdge"},
      {"name": "Media Narrative Scores", "status": "live_snapshot", "pulled_at": "2026-12-30", "note": "Week 17 NFL MVP articles scored via src/narrative.py"}
    ]
  },
  "candidates": [
    {
      "rank": 1,
      "player_id": "00-0037834",
      "name": "Brock Purdy",
      "position": "QB",
      "team": "SF",
      "headshot_url": "https://...",
      "games": 14,
      "team_record": "12-3",
      "team_win_pct": 0.8,
      "playoff_seed": 1,
      "mvp_prob": 0.58,
      "mvp_prob_position_blind": 0.34,
      "model_score": 2.41,
      "market_implied_prob": 0.69,
      "market_odds_american": "-223",
      "narrative_score": 0.68,
      "narrative_summary": "...",
      "stats": {
        "passing_yards": 3682,
        "passing_tds": 32,
        "interceptions": 8,
        "rushing_yards": 279,
        "rushing_tds": 2,
        "receiving_yards": 0,
        "receiving_tds": 0,
        "receptions": 0,
        "scrimmage_yards": 279,
        "total_tds": 34,
        "total_epa": 135.2,
        "epa_per_play": 0.28,
        "cpoe": 6.25
      },
      "historical_comps": [
        {
          "season": 2016,
          "player": "Matt Ryan",
          "position": "QB",
          "team": "ATL",
          "similarity": 0.91,
          "label": "Matt Ryan 2016 (ATL)",
          "won_mvp": true,
          "vote_share": 0.50
        }
      ],
      "remaining_schedule": ["Week 17 vs PHI", "Week 18 @ ARI"]
    }
  ],
  "jsn_path": {
    "player_name": "Jaxon Smith-Njigba",
    "team": "SEA",
    "position": "WR",
    "current_rank": 3,
    "current_prob": 0.04,
    "current_prob_position_blind": 0.28,
    "current_stats": {
      "receptions": 109,
      "receiving_yards": 1734,
      "receiving_tds": 16,
      "receiving_epa": 91.77,
      "team_wins": 11,
      "team_losses": 4,
      "playoff_seed": 2
    },
    "milestones": {
      "yards_to_megatron_1964": 231,
      "yards_to_2000": 266
    },
    "position_bias": {
      "historical_wr_mvps": 0,
      "historical_total_mvps_since_1957": 69,
      "historical_qb_mvps_1999_2025": 24,
      "historical_rb_mvps_1999_2025": 4,
      "qb_coefficient": 2.85,
      "wr_penalty_odds_ratio": 0.06,
      "explanation": "No wide receiver has ever won AP NFL MVP..."
    },
    "feature_weights": [
      {"feature": "is_qb", "label": "Quarterback Position", "coefficient": 2.85},
      {"feature": "total_epa_z", "label": "Total EPA (z-score)", "coefficient": 1.42}
    ],
    "scenarios": [
      {
        "id": "baseline_pace",
        "name": "Current Pace (1,965 yds, 18 TDs)",
        "description": "Matches season per-game pace over Weeks 17-18; SEA finishes 1-1.",
        "added_yards": 231,
        "added_tds": 2,
        "added_wins": 1,
        "projected_seed": 2,
        "narrative_bump": 0.05,
        "purdy_stumble": false,
        "projected_yards": 1965,
        "projected_tds": 18,
        "prob_position_aware": 0.06,
        "prob_position_blind": 0.35,
        "projected_rank_aware": 3,
        "projected_rank_blind": 1
      }
    ],
    "interactive_model": {
      "intercept": -4.5,
      "feature_names": ["is_qb", "team_win_pct", "playoff_seed_inv", "total_epa_z", "epa_per_play_z", "total_tds_z", "volume_z", "cpoe_z"],
      "coefficients": [2.85, 1.1, 0.9, 1.4, 0.8, 0.9, 0.5, 0.3],
      "feature_means": [0.4, 0.62, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0],
      "feature_stds": [0.49, 0.18, 0.3, 1.0, 1.0, 1.0, 1.0, 1.0],
      "jsn_base_features": {},
      "other_candidates_logits_aware": [],
      "other_candidates_logits_blind": [],
      "narrative_weight": 0.15,
      "market_weight": 0.15
    }
  },
  "backtest": {
    "method": "Leave-One-Season-Out (LOSO) Cross-Validation",
    "seasons_tested": 27,
    "season_range": "1999-2025",
    "top1_correct": 18,
    "top1_accuracy": 0.667,
    "top3_correct": 25,
    "top3_accuracy": 0.926,
    "mean_winner_rank": 1.44,
    "mean_winner_prob": 0.42,
    "seasons": [
      {
        "season": 2025,
        "actual_mvp": "Matthew Stafford",
        "actual_pos": "QB",
        "predicted_mvp": "Matthew Stafford",
        "actual_predicted_rank": 1,
        "actual_predicted_prob": 0.48,
        "hit_top1": true,
        "hit_top3": true
      }
    ]
  }
}
```

## Narrative Scores JSON (`data/processed/narrative_scores.json`)
```json
{
  "season": 2026,
  "week": 17,
  "generated_at_utc": "2026-12-30T09:30:00Z",
  "scoring_method": "claude-opus-5-5 | heuristic_fallback",
  "scores": {
    "Brock Purdy": {
      "score": 0.68,
      "momentum": -0.15,
      "signature_wins": 0.75,
      "mvp_chatter": 0.85,
      "summary": "...",
      "sources": ["NFL.com Week 17 MVP Tracker", "FanDuel Research"]
    }
  }
}
```
