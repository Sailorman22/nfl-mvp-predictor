// Types for /data/dashboard_data.json — see docs/SCHEMA.md.
// Optional fields are extensions the dashboard uses when present and falls back on otherwise.

export type SourceStatus = "live" | "live_fallback" | "live_snapshot" | string;

export interface DataSource {
  name: string;
  status: SourceStatus;
  pulled_at: string;
  note: string;
}

export interface Meta {
  season: number;
  completed_week: number;
  remaining_weeks: number[];
  generated_at_utc: string;
  model_name: string;
  training_seasons: string;
  data_sources: DataSource[];
  is_example_data?: boolean;
  example_data_note?: string;
}

export interface Stats {
  passing_yards: number;
  passing_tds: number;
  interceptions: number;
  rushing_yards: number;
  rushing_tds: number;
  receiving_yards: number;
  receiving_tds: number;
  receptions: number;
  scrimmage_yards: number;
  total_tds: number;
  total_epa: number;
  epa_per_play: number;
  cpoe: number | null;
}

export interface HistoricalComp {
  season: number;
  player: string;
  position: string;
  team: string;
  similarity: number;
  label: string;
  won_mvp: boolean;
  vote_share: number | null;
}

export interface Candidate {
  rank: number;
  player_id: string;
  name: string;
  position: string;
  team: string;
  headshot_url?: string;
  games: number;
  team_record: string;
  team_win_pct: number;
  playoff_seed: number | null;
  mvp_prob: number;
  mvp_prob_position_blind: number;
  model_score: number;
  market_implied_prob: number | null;
  market_odds_american: string | null;
  narrative_score: number | null;
  narrative_summary?: string;
  stats: Stats;
  historical_comps: HistoricalComp[];
  remaining_schedule: string[];
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  added_yards: number;
  added_tds: number;
  added_wins: number;
  projected_seed: number;
  narrative_bump: number;
  purdy_stumble: boolean;
  projected_yards: number;
  projected_tds: number;
  prob_position_aware: number;
  prob_position_blind: number;
  projected_rank_aware: number;
  projected_rank_blind: number;
}

export interface FeatureWeight {
  feature: string;
  label: string;
  coefficient: number;
}

export interface OtherCandidateLogit {
  name?: string;
  logit: number;
  narrative_score?: number;
  market_prob?: number;
  mvp_prob?: number;
}

export interface SliderConfig {
  pace_yards: number;
  pace_tds: number;
  current_wins: number;
  current_losses: number;
  games_played: number;
  games_remaining: number;
  base_receiving_yards: number;
  base_receiving_tds: number;
  sensitivities: {
    total_epa_z_per_yard: number;
    total_epa_z_per_td: number;
    epa_per_play_z_per_yard: number;
    total_tds_z_per_td: number;
    volume_z_per_yard: number;
  };
  seed_projection: Record<string, number>;
  milestone_narrative_bonus: Record<string, number>;
  purdy_stumble: { target: string; logit_delta: number };
}

export interface InteractiveModel {
  intercept: number;
  feature_names: string[];
  coefficients: number[];
  feature_means: number[];
  feature_stds: number[];
  jsn_base_features: Record<string, number>;
  other_candidates_logits_aware: Array<number | OtherCandidateLogit>;
  other_candidates_logits_blind: Array<number | OtherCandidateLogit>;
  narrative_weight: number;
  market_weight: number;
  jsn_narrative_score?: number;
  jsn_market_prob?: number;
  slider_config?: Partial<SliderConfig>;
}

export interface PositionBias {
  historical_wr_mvps: number;
  historical_total_mvps_since_1957: number;
  historical_qb_mvps_1999_2025: number;
  historical_rb_mvps_1999_2025: number;
  qb_coefficient: number;
  wr_penalty_odds_ratio: number;
  explanation: string;
}

export interface JsnPath {
  player_name: string;
  team: string;
  position: string;
  current_rank: number;
  current_prob: number;
  current_prob_position_blind: number;
  current_stats: {
    receptions: number;
    receiving_yards: number;
    receiving_tds: number;
    receiving_epa: number;
    team_wins: number;
    team_losses: number;
    playoff_seed: number;
  };
  milestones: { yards_to_megatron_1964: number; yards_to_2000: number };
  position_bias: PositionBias;
  feature_weights: FeatureWeight[];
  scenarios: Scenario[];
  interactive_model: InteractiveModel;
}

export interface BacktestSeason {
  season: number;
  actual_mvp: string;
  actual_pos: string;
  predicted_mvp: string;
  actual_predicted_rank: number;
  actual_predicted_prob: number;
  hit_top1: boolean;
  hit_top3: boolean;
}

export interface Backtest {
  method: string;
  seasons_tested: number;
  season_range: string;
  top1_correct: number;
  top1_accuracy: number;
  top3_correct: number;
  top3_accuracy: number;
  mean_winner_rank: number;
  mean_winner_prob: number;
  seasons: BacktestSeason[];
}

export interface DashboardData {
  meta: Meta;
  candidates: Candidate[];
  jsn_path: JsnPath;
  backtest: Backtest;
}

export type ModelMode = "aware" | "blind";
