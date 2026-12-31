// Re-scores the MVP race in the browser when someone changes the season.
//
// Every scenario is a finish that can still happen: people choose winners of real
// remaining games, and playoff seeds come from a table of final standings that the
// pipeline built with the NFL's tie-break rules. No betting odds are involved.

import type { Mode, ModelParams, SimPlayer, Simulator } from "../types";

export interface Line {
  yards: number;
  tds: number;
  turnovers: number;
  buzz: number;
}

export interface Season {
  /** Final stat lines, only for players someone has changed. */
  lines: Record<string, Line>;
  /** Game id to winning team, only for games someone has picked. */
  picks: Record<string, string>;
}

export type Odds = Record<string, number>;

export const UNTOUCHED: Season = { lines: {}, picks: {} };

const EPS = 1e-6;
const logit = (p: number) => {
  const q = Math.min(1 - EPS, Math.max(EPS, p));
  return Math.log(q / (1 - q));
};
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Where a player finishes if he keeps doing what he has done all year. */
export function onPace(p: SimPlayer): Line {
  return {
    yards: p.yards + p.pace_yards, tds: p.tds + p.pace_tds, turnovers: p.turnovers + p.pace_turnovers, buzz: p.buzz,
  };
}

export function winnerOf(sim: Simulator, season: Season, id: string): string {
  const game = sim.games.find((g) => g.id === id)!;
  return season.picks[id] ?? (game.home_win_prob >= 0.5 ? game.home : game.away);
}

export function gamesFor(sim: Simulator, team: string) {
  return sim.games.filter((g) => g.home === team || g.away === team);
}

/** Final record and playoff seed (8 means out) for a team in this season. */
export function standing(sim: Simulator, season: Season, team: string) {
  const index = sim.teams.findIndex((t) => t.team === team);
  const now = sim.teams[index];
  const row = sim.games.reduce(
    (bits, g, i) => (winnerOf(sim, season, g.id) === g.home ? bits | (1 << i) : bits), 0,
  );
  const games = gamesFor(sim, team);
  const won = games.filter((g) => winnerOf(sim, season, g.id) === team).length;
  return {
    wins: now.wins + won,
    losses: now.losses + games.length - won,
    ties: now.ties,
    seed: Number(sim.seeds[row][index]),
  };
}

function score(params: ModelParams, features: Record<string, number>): number {
  return params.feature_names.reduce(
    (total, name, i) =>
      total + (params.coefficients[i] * (features[name] - params.feature_means[i])) / params.feature_stds[i],
    0,
  );
}

function playerScore(sim: Simulator, season: Season, p: SimPlayer, mode: Mode): number {
  const line = season.lines[p.name] ?? onPace(p);
  const pace = onPace(p);
  const f = { ...p.base };
  for (const [name, slope] of Object.entries(p.per_yard)) f[name] += slope * (line.yards - pace.yards);
  for (const [name, slope] of Object.entries(p.per_td)) f[name] += slope * (line.tds - pace.tds);
  for (const [name, slope] of Object.entries(p.per_turnover)) f[name] += slope * (line.turnovers - pace.turnovers);
  const s = standing(sim, season, p.team);
  const record = (s.wins + s.ties / 2) / (s.wins + s.losses + s.ties);
  f.wins_z = (record - sim.win_pct.mean) / sim.win_pct.std;
  return score(sim[mode], f);
}

/** Model share plus a smaller buzz share for every candidate in the field. */
function shares(sim: Simulator, season: Season, mode: Mode): number[] {
  const players = new Map(sim.players.map((p) => [p.name, p]));
  const scores = sim.field.map((c) => {
    const p = players.get(c.name);
    return p ? playerScore(sim, season, p, mode) : c[mode];
  });
  const top = Math.max(...scores);
  const weights = scores.map((s) => Math.exp(s - top));
  const total = sum(weights);
  const buzz = sim.field.map((c) => season.lines[c.name]?.buzz ?? c.buzz);
  const allBuzz = sum(buzz) || 1;
  return weights.map((w, i) => ((1 - sim.buzz_weight) * w) / total + (sim.buzz_weight * buzz[i]) / allBuzz);
}

/**
 * Everyone's MVP chance in this season. An untouched season returns the model's
 * published numbers, and each change moves them by the model's own reaction.
 */
export function odds(sim: Simulator, season: Season, mode: Mode): Odds {
  const before = shares(sim, UNTOUCHED, mode);
  const after = shares(sim, season, mode);
  const published = sim.field.map((c) => (mode === "aware" ? c.prob_aware : c.prob_blind));
  const moved = published.map((p, i) => sigmoid(logit(p) + logit(after[i]) - logit(before[i])));
  const scale = sum(moved);
  return Object.fromEntries(sim.field.map((c, i) => [c.name, moved[i] / scale]));
}

export function rankOf(all: Odds, name: string): number {
  return 1 + Object.values(all).filter((p) => p > all[name]).length;
}

export interface Path {
  /** "ahead": already first. "reach": no week beats his best. "miracle": it needs one that does. */
  level: "ahead" | "reach" | "miracle" | "none";
  season: Season;
  line: Line;
  chance: number;
  /** Rivals whose teams have to lose every remaining game. Never a teammate. */
  loseOut: string[];
  /** Rivals who also have to put up about half their usual numbers. */
  goQuiet: string[];
}

/** The smallest mistake-free finish that puts a player first, asking for help only if he needs it. */
export function pathToFirst(sim: Simulator, name: string, mode: Mode = "aware"): Path {
  const player = sim.players.find((p) => p.name === name)!;
  const start = odds(sim, UNTOUCHED, mode);
  const stay = { season: UNTOUCHED, line: onPace(player), chance: start[name], loseOut: [], goQuiet: [] };
  if (rankOf(start, name) === 1) return { level: "ahead", ...stay };

  const leaders = sim.players
    .filter((p) => p.name !== name && start[p.name] > start[name])
    .sort((a, b) => start[b.name] - start[a.name])
    .slice(0, 2);
  const ownGames = gamesFor(sim, player.team);
  // His team wins out, so a teammate wins out too. All a teammate can do is go quiet.
  const canLoseOut = (r: SimPlayer) =>
    r.team !== player.team && gamesFor(sim, r.team).length > 0;
  const mates = leaders.filter((r) => r.team === player.team);
  const others = leaders.filter(canLoseOut);
  const help: { lose: SimPlayer[]; quiet: SimPlayer[] }[] = [
    { lose: [], quiet: [] },
    { lose: [], quiet: mates },
    ...others.map((_, i) => ({ lose: others.slice(0, i + 1), quiet: mates })),
    { lose: others, quiet: leaders },
  ].filter((h, i, all) => i === 0 || JSON.stringify(h) !== JSON.stringify(all[i - 1]));

  const attempt = (lose: SimPlayer[], quiet: SimPlayer[], yardCap: number, tdCap: number) => {
    const picks: Record<string, string> = {};
    for (const rival of lose) {
      for (const g of gamesFor(sim, rival.team)) picks[g.id] = g.home === rival.team ? g.away : g.home;
    }
    for (const g of ownGames) picks[g.id] = player.team;
    // Two rivals can meet each other, and somebody has to win that one.
    const plan: Season = { picks, lines: {} };
    if (lose.some((r) => gamesFor(sim, r.team).some((g) => winnerOf(sim, plan, g.id) === r.team))) return null;
    for (const r of quiet) {
      plan.lines[r.name] = {
        ...onPace(r), yards: r.yards + Math.round(r.pace_yards / 2), tds: r.tds + Math.floor(r.pace_tds / 2),
      };
    }
    for (let effort = 1; ; effort += 0.05) {
      const yards = Math.round(player.pace_yards * effort);
      const tds = Math.round(player.pace_tds * effort);
      if (yards > yardCap && tds > tdCap) return null;
      const line = {
        yards: player.yards + Math.min(yards, yardCap), tds: player.tds + Math.min(tds, tdCap),
        turnovers: player.turnovers, buzz: player.buzz,
      };
      const season = { picks, lines: { ...plan.lines, [name]: line } };
      const result = odds(sim, season, mode);
      if (rankOf(result, name) === 1) return { season, line, chance: result[name] };
      if (player.pace_yards === 0 && player.pace_tds === 0) return null;
    }
  };

  const left = player.games_left;
  const caps = [
    { level: "reach" as const, yards: player.best_yards * left, tds: player.best_tds * left },
    { level: "miracle" as const, yards: player.max_yards, tds: player.max_tds },
  ];
  for (const cap of caps) {
    for (const { lose, quiet } of help) {
      const found = attempt(lose, quiet, cap.yards, cap.tds);
      if (found) {
        return { level: cap.level, ...found, loseOut: lose.map((r) => r.name), goQuiet: quiet.map((r) => r.name) };
      }
    }
  }
  return { level: "none", ...stay };
}
