// Client-side replica of the JSN "path to favorite" interactive model.
//
// logit  = intercept + Σ coef_i · (x_i − mean_i) / std_i      (is_qb term dropped when position-blind)
// p_i    = (1 − w_n − w_m) · softmax(logit)_i + w_n · narrative_i / Σ narrative + w_m · market_i
//
// The scenario probability is then *anchored* to the pipeline's reported current probability:
//   p_live = σ( logit(p_reported) + logit(p_model_scenario) − logit(p_model_current) )
// so every slider at its "current" position reproduces exactly what the pipeline reports, and the
// sliders only contribute the model's *delta*. web/scripts/make_example_data.py mirrors this math.

import type { Candidate, DashboardData, InteractiveModel, ModelMode, SliderConfig } from "../types";

export interface SliderInputs {
  addedYards: number; // Weeks 17-18 receiving yards, 0-450
  addedTds: number; // 0-6
  addedWins: number; // Seahawks wins, 0-2
  narrativeSurge: number; // 0-0.30
  purdyStumble: boolean;
  positionAware: boolean;
}

export interface LiveResult {
  prob: number;
  rank: number;
  fieldSize: number;
  projectedYards: number;
  projectedTds: number;
  projectedSeed: number;
  projectedRecord: string;
  narrative: number;
  milestoneBonus: number;
  modelAvailable: boolean;
}

export const DEFAULT_SLIDER_CONFIG: SliderConfig = {
  pace_yards: 231,
  pace_tds: 2,
  current_wins: 11,
  current_losses: 4,
  games_played: 15,
  games_remaining: 2,
  base_receiving_yards: 1734,
  base_receiving_tds: 16,
  sensitivities: {
    total_epa_z_per_yard: 0.0035,
    total_epa_z_per_td: 0.06,
    epa_per_play_z_per_yard: 0.0008,
    total_tds_z_per_td: 0.18,
    volume_z_per_yard: 0.0045,
  },
  seed_projection: { wins_0: 5, wins_1: 2, wins_2: 2, wins_2_purdy_stumble: 1 },
  milestone_narrative_bonus: { "1964": 0.05, "2000": 0.1 },
  purdy_stumble: { target: "Brock Purdy", logit_delta: -1.1 },
};

const JSN_NAME = "Jaxon Smith-Njigba";
const EPS = 1e-6;

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const logit = (p: number) => {
  const q = Math.min(1 - EPS, Math.max(EPS, p));
  return Math.log(q / (1 - q));
};
const anchor = (reported: number, modelCurrent: number, modelScenario: number) =>
  sigmoid(logit(reported) + logit(modelScenario) - logit(modelCurrent));

export function resolveConfig(data: DashboardData): SliderConfig {
  const raw = data.jsn_path.interactive_model.slider_config ?? {};
  const cs = data.jsn_path.current_stats;
  return {
    ...DEFAULT_SLIDER_CONFIG,
    current_wins: cs?.team_wins ?? DEFAULT_SLIDER_CONFIG.current_wins,
    current_losses: cs?.team_losses ?? DEFAULT_SLIDER_CONFIG.current_losses,
    base_receiving_yards: cs?.receiving_yards ?? DEFAULT_SLIDER_CONFIG.base_receiving_yards,
    base_receiving_tds: cs?.receiving_tds ?? DEFAULT_SLIDER_CONFIG.base_receiving_tds,
    ...raw,
    sensitivities: { ...DEFAULT_SLIDER_CONFIG.sensitivities, ...(raw.sensitivities ?? {}) },
    seed_projection: { ...DEFAULT_SLIDER_CONFIG.seed_projection, ...(raw.seed_projection ?? {}) },
    milestone_narrative_bonus: raw.milestone_narrative_bonus ?? DEFAULT_SLIDER_CONFIG.milestone_narrative_bonus,
    purdy_stumble: { ...DEFAULT_SLIDER_CONFIG.purdy_stumble, ...(raw.purdy_stumble ?? {}) },
  };
}

export function modelLogit(im: InteractiveModel, feats: Record<string, number>, aware: boolean): number {
  let total = im.intercept ?? 0;
  im.feature_names.forEach((name, i) => {
    if (name === "is_qb" && !aware) return;
    const x = feats[name];
    if (x === undefined || Number.isNaN(x)) return;
    const std = im.feature_stds?.[i] || 1;
    const mean = im.feature_means?.[i] ?? 0;
    total += (im.coefficients[i] ?? 0) * ((x - mean) / std);
  });
  return total;
}

export function projectedSeed(cfg: SliderConfig, wins: number, stumble: boolean): number {
  const key = wins === cfg.games_remaining && stumble ? `wins_${wins}_purdy_stumble` : `wins_${wins}`;
  return cfg.seed_projection[key] ?? cfg.seed_projection[`wins_${wins}`] ?? 2;
}

export function milestoneBonus(cfg: SliderConfig, projectedYards: number): number {
  return Object.entries(cfg.milestone_narrative_bonus).reduce(
    (acc, [threshold, bonus]) => (projectedYards >= Number(threshold) ? acc + bonus : acc),
    0,
  );
}

function scenarioFeatures(base: Record<string, number>, cfg: SliderConfig, inp: SliderInputs) {
  const s = cfg.sensitivities;
  const f = { ...base };
  const dy = inp.addedYards - cfg.pace_yards;
  const dt = inp.addedTds - cfg.pace_tds;
  if ("total_epa_z" in f) f.total_epa_z += dy * s.total_epa_z_per_yard + dt * s.total_epa_z_per_td;
  if ("epa_per_play_z" in f) f.epa_per_play_z += dy * s.epa_per_play_z_per_yard;
  if ("total_tds_z" in f) f.total_tds_z += dt * s.total_tds_z_per_td;
  if ("volume_z" in f) f.volume_z += dy * s.volume_z_per_yard;
  f.team_win_pct = (cfg.current_wins + inp.addedWins) / (cfg.games_played + cfg.games_remaining);
  f.playoff_seed_inv = (8 - projectedSeed(cfg, inp.addedWins, inp.purdyStumble)) / 7;
  return f;
}

interface FieldEntry {
  name: string;
  logit: number;
  narrative: number;
  market: number;
  reported?: number;
}

function blend(field: FieldEntry[], wN: number, wM: number): number[] {
  const max = Math.max(...field.map((e) => e.logit));
  const exps = field.map((e) => Math.exp(e.logit - max));
  const z = exps.reduce((a, b) => a + b, 0);
  const narrTotal = field.reduce((a, e) => a + e.narrative, 0) || 1;
  const wModel = 1 - wN - wM;
  return field.map((e, i) => wModel * (exps[i] / z) + wN * (e.narrative / narrTotal) + wM * e.market);
}

function otherField(data: DashboardData, mode: ModelMode): FieldEntry[] {
  const im = data.jsn_path.interactive_model;
  const raw = mode === "aware" ? im.other_candidates_logits_aware : im.other_candidates_logits_blind;
  const others = data.candidates.filter((c) => c.name !== JSN_NAME).sort((a, b) => a.rank - b.rank);
  const byName = new Map<string, Candidate>(data.candidates.map((c) => [c.name, c]));
  return (raw ?? []).map((entry, i) => {
    const obj = typeof entry === "number" ? { logit: entry } : entry;
    const name = obj.name ?? others[i]?.name ?? `Candidate ${i + 1}`;
    const cand = byName.get(name);
    const reported = cand ? (mode === "aware" ? cand.mvp_prob : cand.mvp_prob_position_blind) : obj.mvp_prob;
    return {
      name,
      logit: obj.logit,
      narrative: obj.narrative_score ?? cand?.narrative_score ?? 0.2,
      market: obj.market_prob ?? cand?.market_implied_prob ?? 0,
      reported,
    };
  });
}

export function evaluate(data: DashboardData, inp: SliderInputs): LiveResult {
  const jp = data.jsn_path;
  const im = jp.interactive_model;
  const cfg = resolveConfig(data);
  const mode: ModelMode = inp.positionAware ? "aware" : "blind";
  const reportedJsn = inp.positionAware ? jp.current_prob : jp.current_prob_position_blind;

  const projectedYards = cfg.base_receiving_yards + inp.addedYards;
  const projectedTds = cfg.base_receiving_tds + inp.addedTds;
  const seed = projectedSeed(cfg, inp.addedWins, inp.purdyStumble);
  const losses = cfg.current_losses + (cfg.games_remaining - inp.addedWins);
  const projectedRecord = `${cfg.current_wins + inp.addedWins}-${losses}`;
  const jsnCand = data.candidates.find((c) => c.name === JSN_NAME);
  const baseNarr = im.jsn_narrative_score ?? jsnCand?.narrative_score ?? 0.5;
  const bonus = milestoneBonus(cfg, projectedYards);
  const narrative = Math.min(1, baseNarr + inp.narrativeSurge + bonus);

  const base = im.jsn_base_features ?? {};
  const modelAvailable = Object.keys(base).length > 0 && (im.coefficients?.length ?? 0) > 0;
  const others = otherField(data, mode);

  if (!modelAvailable) {
    const rank = 1 + others.filter((o) => (o.reported ?? 0) > reportedJsn).length;
    return {
      prob: reportedJsn, rank, fieldSize: others.length + 1, projectedYards, projectedTds,
      projectedSeed: seed, projectedRecord, narrative, milestoneBonus: bonus, modelAvailable,
    };
  }

  const market = im.jsn_market_prob ?? jsnCand?.market_implied_prob ?? 0;
  const aware = inp.positionAware;
  const current: FieldEntry[] = [
    { name: JSN_NAME, logit: modelLogit(im, base, aware), narrative: baseNarr, market },
    ...others,
  ];
  const stumbleTarget = cfg.purdy_stumble.target;
  const scenario: FieldEntry[] = [
    { name: JSN_NAME, logit: modelLogit(im, scenarioFeatures(base, cfg, inp), aware), narrative, market },
    ...others.map((o) =>
      inp.purdyStumble && o.name === stumbleTarget ? { ...o, logit: o.logit + cfg.purdy_stumble.logit_delta } : o,
    ),
  ];

  const pCur = blend(current, im.narrative_weight ?? 0, im.market_weight ?? 0);
  const pScn = blend(scenario, im.narrative_weight ?? 0, im.market_weight ?? 0);
  const prob = anchor(reportedJsn, pCur[0], pScn[0]);
  const otherLive = others.map((o, i) =>
    o.reported !== undefined ? anchor(o.reported, pCur[i + 1], pScn[i + 1]) : pScn[i + 1],
  );
  const rank = 1 + otherLive.filter((p) => p > prob).length;

  return {
    prob, rank, fieldSize: others.length + 1, projectedYards, projectedTds,
    projectedSeed: seed, projectedRecord, narrative, milestoneBonus: bonus, modelAvailable,
  };
}

/** JSN probability across a sweep of added yards (both modes) for the curve chart. */
export function yardsCurve(data: DashboardData, inp: SliderInputs, maxYards = 450, step = 10) {
  const pts: { yards: number; aware: number; blind: number }[] = [];
  for (let y = 0; y <= maxYards; y += step) {
    pts.push({
      yards: y,
      aware: evaluate(data, { ...inp, addedYards: y, positionAware: true }).prob,
      blind: evaluate(data, { ...inp, addedYards: y, positionAware: false }).prob,
    });
  }
  return pts;
}

/** Rank among candidates by mode, using the pipeline's reported probabilities. */
export function rankBy(candidates: Candidate[], mode: ModelMode): Candidate[] {
  const key = mode === "aware" ? "mvp_prob" : "mvp_prob_position_blind";
  return [...candidates].sort((a, b) => b[key] - a[key]);
}
