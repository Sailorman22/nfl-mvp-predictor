// The data published by scripts/update.py. See docs/SCHEMA.md.

export type Mode = "aware" | "blind";
/** Which number the top of the page shows. */
export type Basis = "mvp_prob_with_execs" | "mvp_prob";

export interface Comp {
  season: number;
  player: string;
  team: string;
  team_record: string;
  yards: number;
  tds: number;
  awards: string[];
  similarity: number;
}

export interface Candidate {
  rank: number;
  name: string;
  position: string;
  team: string;
  headshot_url: string;
  team_record: string;
  mvp_prob: number;
  mvp_prob_position_blind: number;
  /** If the season ended today, and mixed half and half with the executives' survey. */
  mvp_prob_today: number;
  mvp_prob_with_execs: number;
  market_implied_prob: number | null;
  buzz: number;
  headlines: number;
  stats: { total_tds: number; passing_yards: number; rushing_yards: number; receiving_yards: number };
  historical_comps: Comp[];
}

export interface ModelParams {
  feature_names: string[];
  coefficients: number[];
  feature_means: number[];
  feature_stds: number[];
}

export interface Game {
  id: string;
  week: number;
  home: string;
  away: string;
  home_win_prob: number;
}

export interface SimPlayer {
  name: string;
  position: string;
  team: string;
  headshot_url: string;
  yards_label: string;
  yards: number;
  tds: number;
  games_left: number;
  pace_yards: number;
  pace_tds: number;
  max_yards: number;
  max_tds: number;
  turnovers: number;
  pace_turnovers: number;
  max_turnovers: number;
  best_yards: number;
  best_tds: number;
  buzz: number;
  base: Record<string, number>;
  per_yard: Record<string, number>;
  per_td: Record<string, number>;
  per_turnover: Record<string, number>;
}

export interface Simulator {
  games: Game[];
  teams: { team: string; wins: number; losses: number; ties: number }[];
  seeds: string[];
  win_pct: { mean: number; std: number };
  buzz_weight: number;
  aware: ModelParams;
  blind: ModelParams;
  players: SimPlayer[];
  field: { name: string; aware: number; blind: number; prob_aware: number; prob_blind: number; buzz: number }[];
}

export interface BuzzItem {
  kind: string;
  player: string;
  quote: boolean;
  text: string;
  by: string;
  date: string;
  url: string;
}

export interface SeasonResult {
  season: number;
  actual_mvp: string;
  predicted_mvp: string;
  actual_predicted_rank: number;
  hit_top1: boolean;
  hit_top3: boolean;
}

export interface Dashboard {
  meta: {
    season: number;
    completed_week: number;
    remaining_weeks: number[];
    generated_at_utc: string;
    data_sources: { name: string; pulled_at: string; note: string }[];
  };
  candidates: Candidate[];
  position_bias: { qb_mvps_since_1999: number; rb_mvps_since_1999: number; receiver_vs_qb_odds: number; rb_vs_qb_odds: number };
  feature_weights: { feature: string; label: string; coefficient: number }[];
  simulator: Simulator;
  final_call: {
    winner: string;
    simulations: number;
    candidates: { name: string; leads: number; lead_share: number; avg_prob: number; market_prob: number | null }[];
    /** Real finishes to play back. `finish` is the simulation's own number. */
    samples: { finish: number; winner: string; chances: Record<string, number> }[];
  };
  buzz: {
    updated: string;
    headlines: number;
    poll: { title: string; url: string; votes: Record<string, number> };
    items: BuzzItem[];
  };
  /** The executive mix on past seasons, each frozen with two weeks left. */
  poll_test: {
    weeks_left: number; model_correct: number; execs_correct: number; mixed_correct: number;
    seasons: { season: number; winner: string; model: string; execs: string; mixed: string }[];
  };
  backtest: { seasons_tested: number; top1_correct: number; top3_correct: number; seasons: SeasonResult[];
    forecast: { first_season: number; seasons_tested: number; top1_correct: number; top3_correct: number };
  };
}
