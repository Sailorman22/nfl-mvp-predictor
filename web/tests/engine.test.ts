import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { collapsePath, gamesFor, odds, onPace, pathToFirst, rankOf, standing, UNTOUCHED, winnerOf } from "../src/lib/engine.ts";
import type { Dashboard } from "../src/types.ts";

const data: Dashboard = JSON.parse(readFileSync(new URL("../public/data/dashboard_data.json", import.meta.url), "utf8"));
const sim = data.simulator;
const leader = data.candidates.reduce((a, b) => (b.mvp_prob_with_execs > a.mvp_prob_with_execs ? b : a)).name;
const total = (all: Record<string, number>) => Object.values(all).reduce((a, b) => a + b, 0);

test("an untouched season shows the published chances", () => {
  for (const mode of ["aware", "blind"] as const) {
    const all = odds(sim, UNTOUCHED, mode);
    for (const c of data.candidates) {
      const published = mode === "aware" ? c.mvp_prob_with_execs : c.mvp_prob_position_blind_with_execs;
      assert.ok(Math.abs(all[c.name] - published) < 1e-5);
    }
  }
});

test("setting a player to his pace changes nothing", () => {
  const p = sim.players[0];
  const all = odds(sim, { lines: { [p.name]: onPace(p) }, picks: {} }, "aware");
  assert.ok(Math.abs(all[p.name] - data.candidates.find((c) => c.name === p.name)!.mvp_prob_with_execs) < 1e-5);
});

test("better numbers help, and chances always add to 100%", () => {
  for (const p of sim.players) {
    const pace = onPace(p);
    const base = odds(sim, UNTOUCHED, "aware");
    for (const better of [{ yards: pace.yards + 100 }, { tds: pace.tds + 2 }, { buzz: pace.buzz + 0.2 }, ...(pace.turnovers > p.turnovers ? [{ turnovers: p.turnovers }] : [])]) {
      const all = odds(sim, { lines: { [p.name]: { ...pace, ...better } }, picks: {} }, "aware");
      assert.ok(all[p.name] > base[p.name], `${p.name} ${JSON.stringify(better)}`);
      assert.ok(Math.abs(total(all) - 1) < 1e-9);
    }
  }
});

test("no two teams in a conference ever share a playoff seed", () => {
  // A repeated digit can only be one team from each conference, so three alike is impossible.
  for (const row of sim.seeds) {
    for (const seed of "1234567") assert.ok(row.split(seed).length - 1 <= 2, row);
  }
});

test("one pick settles the game for both teams", () => {
  const shared = sim.games.find((g) => sim.teams.some((t) => t.team === g.home) && sim.teams.some((t) => t.team === g.away))!;
  const season = { lines: {}, picks: { [shared.id]: shared.home } };
  const other = { lines: {}, picks: { [shared.id]: shared.away } };
  assert.equal(winnerOf(sim, season, shared.id), shared.home);
  assert.equal(standing(sim, season, shared.home).wins, standing(sim, other, shared.home).wins + 1);
  assert.equal(standing(sim, season, shared.away).losses, standing(sim, other, shared.away).losses + 1);
});

test("every path really does put the player first, within the rules", () => {
  for (const p of sim.players) {
    const path = pathToFirst(sim, p.name);
    if (path.level === "none") continue;
    assert.equal(rankOf(odds(sim, path.season, "aware"), p.name), 1, p.name);
    assert.ok(path.line.yards - p.yards <= p.max_yards && path.line.tds - p.tds <= p.max_tds);
    if (path.level === "reach") {
      assert.ok(path.line.yards - p.yards <= p.best_yards * p.games_left);
      assert.ok(gamesFor(sim, p.team).every((g) => winnerOf(sim, path.season, g.id) === p.team));
    }
  }
  assert.equal(pathToFirst(sim, leader).level, "ahead");
});

test("a teammate is never asked to lose games the player has to win", () => {
  const team = new Map(sim.players.map((p) => [p.name, p.team]));
  for (const p of sim.players) {
    const path = pathToFirst(sim, p.name);
    for (const rival of path.loseOut) {
      assert.notEqual(team.get(rival), p.team, `${p.name} and ${rival} are teammates`);
      const games = gamesFor(sim, team.get(rival)!);
      assert.ok(games.every((g) => winnerOf(sim, path.season, g.id) !== team.get(rival)), rival);
    }
  }
});

test("the simulator still works once every game has been played", () => {
  const over = {
    ...sim, games: [], seeds: [sim.seeds[0]],
    players: sim.players.map((p) => ({ ...p, games_left: 0, pace_yards: 0, pace_tds: 0, max_yards: 0, max_tds: 0, pace_turnovers: 0, max_turnovers: 0 })),
  };
  const all = odds(over, UNTOUCHED, "aware");
  assert.ok(Math.abs(total(all) - 1) < 1e-9);
  for (const p of over.players) assert.ok(["ahead", "none"].includes(pathToFirst(over, p.name).level));
});

test("a collapse puts the player first without breaking any rules", () => {
  const team = new Map(sim.players.map((p) => [p.name, p.team]));
  for (const p of sim.players) {
    const fall = collapsePath(sim, p.name);
    if (!fall) continue;
    assert.equal(rankOf(odds(sim, fall.season, "aware"), p.name), 1, p.name);
    assert.ok(gamesFor(sim, p.team).every((g) => winnerOf(sim, fall.season, g.id) === p.team));
    assert.ok(fall.loseOut.every((r) => team.get(r) !== p.team));
    assert.ok(fall.teammates.every((r) => team.get(r) === p.team));
    // It should never ask more of him than doing it without help.
    const alone = pathToFirst(sim, p.name);
    if (alone.level === "reach" && alone.loseOut.length === 0) assert.ok(fall.line.yards <= alone.line.yards, p.name);
  }
  assert.equal(collapsePath(sim, leader), null);
});
