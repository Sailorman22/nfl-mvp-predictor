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

const untouchedShares = new WeakMap<Simulator, Partial<Record<Mode, number[]>>>();

/** The starting point never changes, so work it out once. */
function startingShares(sim: Simulator, mode: Mode): number[] {
  const known = untouchedShares.get(sim) ?? {};
  untouchedShares.set(sim, known);
  return (known[mode] ??= shares(sim, UNTOUCHED, mode));
}

/**
 * The first step from `low` to `high` that works, or null. More effort never hurts a
 * player, so halving the range each time finds it in a handful of tries.
 */
function firstStep<T>(low: number, high: number, attempt: (step: number) => T | null): T | null {
  let best = attempt(high);
  if (!best) return null;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const found = attempt(middle);
    if (found) {
      best = found;
      high = middle;
    } else low = middle + 1;
  }
  return best;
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
 * published numbers, and each change moves the stats half by the model's own reaction.
 */
export function odds(sim: Simulator, season: Season, mode: Mode): Odds {
  const before = startingShares(sim, mode);
  const after = shares(sim, season, mode);
  const published = sim.field.map((c) => (mode === "aware" ? c.prob_aware : c.prob_blind));
  const moved = published.map((p, i) => sigmoid(logit(p) + logit(after[i]) - logit(before[i])));
  const scale = sum(moved);
  // Half of every chance is the executives' survey, which nobody's stats can change.
  const polled = sim.field.some((c) => c.execs > 0);
  return Object.fromEntries(sim.field.map((c, i) => [c.name, polled ? (moved[i] / scale + c.execs) / 2 : moved[i] / scale]));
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
    // Effort 1 is his usual pace. Stop once both yards and touchdowns hit their limits.
    const limit = (cap: number, usual: number) => (usual > 0 ? cap / usual : 1);
    const most = Math.max(1, limit(yardCap, player.pace_yards), limit(tdCap, player.pace_tds));
    return firstStep(0, Math.ceil((most - 1) / 0.05), (step) => {
      const effort = 1 + step * 0.05;
      const line = {
        yards: player.yards + Math.min(Math.round(player.pace_yards * effort), yardCap),
        tds: player.tds + Math.min(Math.round(player.pace_tds * effort), tdCap),
        turnovers: player.turnovers, buzz: player.buzz,
      };
      const season = { picks, lines: { ...plan.lines, [name]: line } };
      const result = odds(sim, season, mode);
      return rankOf(result, name) === 1 ? { season, line, chance: result[name] } : null;
    });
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

export interface Collapse {
  season: Season;
  line: Line;
  chance: number;
  /** Rivals who lose every remaining game and play terribly. */
  loseOut: string[];
  /** Teammates who play just as badly while the team still wins. */
  teammates: string[];
}

/** A nightmare finish: well under half the usual yards, no touchdowns and a pile of turnovers. */
function nightmare(p: SimPlayer): Line {
  return {
    yards: p.yards + Math.round(p.pace_yards * 0.4),
    tds: p.tds,
    turnovers: p.turnovers + Math.min(p.max_turnovers, p.games_left * (p.position === "QB" ? 2 : 1)),
    buzz: p.buzz,
  };
}

/**
 * What a player needs if the men ahead of him fall apart. It ruins as few rivals as
 * possible, from the top down, until his usual numbers are enough. If they never are,
 * everyone ahead collapses and he makes up the rest himself.
 */
export function collapsePath(sim: Simulator, name: string, mode: Mode = "aware"): Collapse | null {
  const player = sim.players.find((p) => p.name === name)!;
  const start = odds(sim, UNTOUCHED, mode);
  const ahead = sim.players
    .filter((p) => start[p.name] > start[name] && p.games_left > 0)
    .sort((a, b) => start[b.name] - start[a.name]);
  if (ahead.length === 0 || player.games_left === 0) return null;

  const attempt = (rivals: SimPlayer[], effort: number): Collapse | null => {
    const picks: Record<string, string> = {};
    for (const r of rivals.filter((x) => x.team !== player.team)) {
      for (const g of gamesFor(sim, r.team)) picks[g.id] = g.home === r.team ? g.away : g.home;
    }
    for (const g of gamesFor(sim, player.team)) picks[g.id] = player.team;
    const cap = (n: number, best: number) => Math.min(Math.round(n * effort), best * player.games_left);
    const line = {
      yards: player.yards + cap(player.pace_yards, player.best_yards),
      tds: player.tds + cap(player.pace_tds, player.best_tds),
      turnovers: player.turnovers, buzz: player.buzz,
    };
    const season: Season = {
      picks, lines: { ...Object.fromEntries(rivals.map((r) => [r.name, nightmare(r)])), [name]: line },
    };
    const result = odds(sim, season, mode);
    if (rankOf(result, name) !== 1) return null;
    // When two of them meet, one has to win, so only call it losing out if it is.
    const lost = (r: SimPlayer) => gamesFor(sim, r.team).every((g) => winnerOf(sim, season, g.id) !== r.team);
    return {
      season, line, chance: result[name],
      loseOut: rivals.filter((r) => r.team !== player.team && lost(r)).map((r) => r.name),
      teammates: rivals.filter((r) => r.team === player.team).map((r) => r.name),
    };
  };

  for (let count = 1; count <= ahead.length; count++) {
    const found = attempt(ahead.slice(0, count), 1);
    if (found) return found;
  }
  return firstStep(1, 59, (step) => attempt(ahead, 1 + step * 0.05));
}
