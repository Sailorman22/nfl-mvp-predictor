# Dashboard JSON contract

`scripts/update.py` writes this to `data/processed/dashboard_data.json` and to `web/public/data/dashboard_data.json`. Lists below are shortened to one entry.

- `mvp_prob` and `mvp_prob_position_blind` come only from the trained models. Betting odds never affect them.
- `historical_comps` are the 10 closest seasons since 1999 at the same position. `awards` lists `MVP` and `OPOY` wins.
- `buzz` is the share of the last week's MVP headlines that name a player, from one search that names nobody. It never affects `mvp_prob`.
- `simulator.seeds` has one row for every combination of the listed `games`. Bit *i* of the row number is set when the home team wins game *i*. Each digit is a team's playoff seed, in `teams` order, and 8 means it misses the playoffs. Unlisted games go to the likelier winner.
- `simulator.win_pct` turns a final record into the model's `wins_z`.
- `simulator.players[].per_yard`, `per_td` and `per_turnover` say how far each stat moves the model's inputs, relative to finishing on pace.
- `final_call.lead_share` is how often a player finishes with the model's highest score. `avg_prob` is his average MVP chance across the same finishes. `leads` is the count behind it. `samples` holds a few real finishes for the site to play back, including at least one for every listed player who ever won.

```json
{
  "meta": {
    "season": 2026,
    "completed_week": 16,
    "remaining_weeks": [
      17
    ],
    "generated_at_utc": "2026-12-31T02:10:46Z",
    "model_name": "Vote-share choice model (multinomial logit)",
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
      "mvp_prob": 0.353,
      "mvp_prob_position_blind": 0.468,
      "model_score": 9.88,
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
    "receiver_vs_qb_odds": 0.008,
    "rb_vs_qb_odds": 0.139
  },
  "feature_weights": [
    {
      "feature": "is_qb",
      "label": "Playing quarterback",
      "coefficient": 0.96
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
      "217165"
    ],
    "win_pct": {
      "mean": 0.526,
      "std": 0.206
    },
    "buzz_weight": 0.15,
    "aware": {
      "feature_names": [
        "is_qb"
      ],
      "coefficients": [
        0.96
      ],
      "feature_means": [
        0.38
      ],
      "feature_stds": [
        0.485
      ]
    },
    "blind": {
      "feature_names": [
        "wins_z"
      ],
      "coefficients": [
        2.417
      ],
      "feature_means": [
        7.296649906884882e-17
      ],
      "feature_stds": [
        1.0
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
        "turnovers": 10,
        "pace_turnovers": 1,
        "max_turnovers": 10,
        "best_yards": 410,
        "best_tds": 4,
        "buzz": 0.634,
        "base": {
          "is_qb": 1.0,
          "is_receiver": 0.0,
          "wins_z": 1.652,
          "epa_per_play_z": 2.297,
          "total_tds_z": 1.231,
          "volume_z": 0.919,
          "turnovers_z": -0.415,
          "cpoe_z": 1.784
        },
        "per_yard": {
          "epa_per_play_z": 0.001,
          "volume_z": 0.001
        },
        "per_td": {
          "total_tds_z": 0.096
        },
        "per_turnover": {
          "turnovers_z": 0.272
        }
      }
    ],
    "field": [
      {
        "name": "Brock Purdy",
        "aware": 9.88,
        "blind": 9.492,
        "prob_aware": 0.353,
        "prob_blind": 0.468,
        "buzz": 0.634
      }
    ]
  },
  "final_call": {
    "winner": "Brock Purdy",
    "simulations": 1000000,
    "candidates": [
      {
        "name": "Brock Purdy",
        "leads": 702070,
        "lead_share": 0.702,
        "avg_prob": 0.37,
        "market_prob": 0.622
      }
    ],
    "samples": [
      {
        "finish": 550001,
        "winner": "Josh Allen",
        "chances": {
          "Brock Purdy": 0.214,
          "Josh Allen": 0.335,
          "Joe Burrow": 0.141,
          "Jahmyr Gibbs": 0.08,
          "Jared Goff": 0.022,
          "Jaxon Smith-Njigba": 0.12,
          "Christian McCaffrey": 0.016,
          "Caleb Williams": 0.03
        }
      }
    ]
  },
  "buzz": {
    "updated": "2026-12-31T01:40:48+00:00",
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
    "top1_correct": 21,
    "top1_accuracy": 0.778,
    "top3_correct": 25,
    "top3_accuracy": 0.926,
    "mean_winner_rank": 1.593,
    "mean_winner_prob": 0.509,
    "seasons": [
      {
        "season": 2025,
        "actual_mvp": "Matthew Stafford",
        "actual_pos": "QB",
        "predicted_mvp": "Drake Maye",
        "actual_predicted_rank": 2,
        "actual_predicted_prob": 0.091,
        "hit_top1": false,
        "hit_top3": true
      }
    ]
  }
}
```
