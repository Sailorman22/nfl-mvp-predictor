# Dashboard JSON contract

`scripts/update.py` writes this to `data/processed/dashboard_data.json` and to `web/public/data/dashboard_data.json`. Lists below are shortened to one entry.

- `mvp_prob` and `mvp_prob_position_blind` come only from the trained models. Betting odds never affect them.
- `historical_comps` are the 10 closest seasons since 1999 at the same position. `awards` lists `MVP` and `OPOY` wins.
- `buzz` is the share of the last week's MVP headlines that name a player, from one search that names nobody. It never affects `mvp_prob`.
- `simulator.seeds` has one row for every combination of the listed `games`. Bit *i* of the row number is set when the home team wins game *i*. Each digit is a team's playoff seed, in `teams` order, and 8 means it misses the playoffs. Unlisted games go to the likelier winner.
- `simulator.players[].per_yard` and `per_td` say how far each stat moves the model's inputs, relative to finishing on pace.
- `final_call.lead_share` is how often a player finishes with the model's highest score. `avg_prob` is his average MVP chance across the same finishes. `leads` is the count behind it. `samples` holds a few real finishes for the site to play back, including at least one for every listed player who ever won.

```json
{
  "meta": {
    "season": 2026,
    "completed_week": 16,
    "remaining_weeks": [
      17
    ],
    "generated_at_utc": "2026-12-31T01:31:39Z",
    "model_name": "Regularized Logistic Regression (L2)",
    "training_seasons": "1999-2025 (27 seasons)",
    "data_sources": [
      {
        "name": "nflverse (nflreadpy)",
        "status": "live_snapshot",
        "pulled_at": "2026-12-30",
        "note": "1999-2026 regular season stats and schedules through Week 16 (cached parquet snapshot of live data)."
      }
    ]
  },
  "candidates": [
    {
      "rank": 1,
      "player_id": "00-0037834",
      "position": "QB",
      "team": "SF",
      "headshot_url": "https://static.www.nfl.com/image/upload/f_auto,q_auto/league/xs2fyj1sqdgwvt9ihbri",
      "games": 14,
      "team_record": "13-2",
      "team_win_pct": 0.867,
      "playoff_seed": 1,
      "mvp_prob": 0.399,
      "mvp_prob_position_blind": 0.418,
      "model_score": -0.726,
      "market_implied_prob": 0.622,
      "buzz": 0.634,
      "headlines": 45,
      "name": "Brock Purdy",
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
        "total_epa": 133.754,
        "epa_per_play": 0.268,
        "cpoe": 6.245
      },
      "historical_comps": [
        {
          "season": 2015,
          "player": "Carson Palmer",
          "team": "ARI",
          "team_record": "13-3",
          "yards": 4695,
          "tds": 36,
          "awards": [],
          "similarity": 0.576
        }
      ],
      "remaining_schedule": [
        "Week 17 vs PHI"
      ]
    }
  ],
  "position_bias": {
    "wr_mvps_since_1957": 0,
    "qb_mvps_since_1999": 24,
    "rb_mvps_since_1999": 4,
    "non_qb_odds_ratio": 0.101
  },
  "feature_weights": [
    {
      "feature": "is_qb",
      "label": "Playing quarterback",
      "coefficient": 1.111
    }
  ],
  "simulator": {
    "games": [
      {
        "id": "2026_17_BAL_CIN",
        "week": 17,
        "home": "CIN",
        "away": "BAL",
        "home_win_prob": 0.734
      }
    ],
    "teams": [
      {
        "team": "SF",
        "wins": 13,
        "losses": 2,
        "ties": 0
      }
    ],
    "seeds": [
      "216741"
    ],
    "buzz_weight": 0.15,
    "aware": {
      "intercept": -9.051,
      "feature_names": [
        "is_qb"
      ],
      "coefficients": [
        1.111
      ],
      "feature_means": [
        0.38
      ],
      "feature_stds": [
        0.485
      ]
    },
    "blind": {
      "intercept": -8.497,
      "feature_names": [
        "team_win_pct"
      ],
      "coefficients": [
        0.551
      ],
      "feature_means": [
        0.515
      ],
      "feature_stds": [
        0.189
      ]
    },
    "players": [
      {
        "name": "Brock Purdy",
        "position": "QB",
        "team": "SF",
        "headshot_url": "https://static.www.nfl.com/image/upload/f_auto,q_auto/league/xs2fyj1sqdgwvt9ihbri",
        "yards_label": "Passing + rushing yards",
        "yards": 3961,
        "tds": 34,
        "games_left": 2,
        "pace_yards": 528,
        "pace_tds": 5,
        "max_yards": 1108,
        "max_tds": 14,
        "best_yards": 410,
        "best_tds": 4,
        "buzz": 0.634,
        "base": {
          "is_qb": 1.0,
          "team_win_pct": 0.867,
          "playoff_seed_inv": 1.0,
          "total_epa_z": 2.137,
          "epa_per_play_z": 2.297,
          "total_tds_z": 1.231,
          "volume_z": 0.919,
          "cpoe_z": 1.784
        },
        "per_yard": {
          "total_epa_z": 0.001,
          "epa_per_play_z": 0.001,
          "volume_z": 0.001
        },
        "per_td": {
          "total_tds_z": 0.096
        }
      }
    ],
    "field": [
      {
        "name": "Brock Purdy",
        "aware": -0.726,
        "blind": -0.553,
        "prob_aware": 0.399,
        "prob_blind": 0.418,
        "buzz": 0.634
      }
    ]
  },
  "final_call": {
    "winner": "Brock Purdy",
    "simulations": 50000,
    "candidates": [
      {
        "name": "Brock Purdy",
        "leads": 32037,
        "lead_share": 0.641,
        "avg_prob": 0.387,
        "market_prob": 0.622
      }
    ],
    "samples": [
      {
        "finish": 24278,
        "winner": "Brock Purdy",
        "chances": {
          "Brock Purdy": 0.376,
          "Josh Allen": 0.305,
          "Jaxon Smith-Njigba": 0.084,
          "Joe Burrow": 0.07,
          "Chuba Hubbard": 0.011,
          "Christian McCaffrey": 0.044,
          "Jahmyr Gibbs": 0.019,
          "Jared Goff": 0.025
        }
      }
    ]
  },
  "buzz": {
    "updated": "2026-12-31T01:05:31+00:00",
    "headlines": 93,
    "poll": {
      "title": "Tom Pelissero's survey of 25 team executives",
      "published": "2026-12-30",
      "url": "https://bleacherreport.com/articles/25550480-nfl-execs-award-mvp-new-poll-amid-brock-purdy-josh-allen-jsn-gibbs-heated-race",
      "votes": {
        "Josh Allen": 9.5,
        "Brock Purdy": 8.5,
        "Jaxon Smith-Njigba": 5,
        "Jahmyr Gibbs": 2
      }
    },
    "items": [
      {
        "kind": "On X",
        "player": "Jahmyr Gibbs",
        "quote": true,
        "text": "The word 'valuable' is too much of the focus and tilts the award to a QB every year.",
        "by": "Rob Staton",
        "date": "2026-12-30",
        "url": "https://x.com/robstaton/status/2138059502305816590"
      }
    ]
  },
  "backtest": {
    "method": "Leave-One-Season-Out (LOSO) Cross-Validation",
    "seasons_tested": 27,
    "season_range": "1999-2025",
    "top1_correct": 15,
    "top1_accuracy": 0.556,
    "top3_correct": 24,
    "top3_accuracy": 0.889,
    "mean_winner_rank": 2.259,
    "mean_winner_prob": 0.441,
    "seasons": [
      {
        "season": 2025,
        "actual_mvp": "Matthew Stafford",
        "actual_pos": "QB",
        "predicted_mvp": "Drake Maye",
        "actual_predicted_rank": 2,
        "actual_predicted_prob": 0.155,
        "hit_top1": false,
        "hit_top3": true
      }
    ]
  }
}
```
