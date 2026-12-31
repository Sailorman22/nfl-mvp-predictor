import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gamesFor, odds, onPace, pathToFirst, rankOf, standing, UNTOUCHED, winnerOf } from "../src/lib/engine.ts";
import type { Dashboard } from "../src/types.ts";

const data: Dashboard = JSON.parse(readFileSync(new URL("../public/data/dashboard_data.json", import.meta.url), "utf8"));
const sim = data.simulator;
const JSN = "Jaxon Smith-Njigba";
const total = (all: Record<string, number>) => Object.values(all).reduce((a, b) => a + b, 0);

test("an untouched season shows the model's published chances", () => {
  for (const mode of ["aware", "blind"] as const) {
    const all = odds(sim, UNTOUCHED, mode);
    for (const c of data.candidates) {
      const published = mode === "aware" ? c.mvp_prob : c.mvp_prob_position_blind;
      assert.ok(Math.abs(all[c.name] - published) < 1e-5);
    }
  }
});

test("setting a player to his pace changes nothing", () => {
  const p = sim.players[0];
  const all = odds(sim, { lines: { [p.name]: onPace(p) }, picks: {} }, "aware");
  assert.ok(Math.abs(all[p.name] - data.candidates[0].mvp_prob) < 1e-5);
});

test("better numbers help, and chances always add to 100%", () => {
  for (const p of sim.players) {
    const pace = onPace(p);
    const base = odds(sim, UNTOUCHED, "aware");
    for (const better of [{ yards: pace.yards + 100 }, { tds: pace.tds + 2 }, { buzz: Math.min(1, pace.buzz + 0.2) }]) {
      const all = odds(sim, { lines: { [p.name]: { ...pace, ...better } }, picks: {} }, "aware");
      assert.ok(all[p.name] > base[p.name], `${p.name} ${JSON.stringify(better)}`);
      assert.ok(Math.abs(total(all) - 1) < 1e-9);
    }
  }
});

test("Seattle never gets the No. 1 seed, whatever anyone picks", () => {
  for (let row = 0; row < sim.seeds.length; row++) {
    const picks = Object.fromEntries(sim.games.map((g, i) => [g.id, (row >> i) & 1 ? g.home : g.away]));
    assert.notEqual(standing(sim, { lines: {}, picks }, "SEA").seed, 1);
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
  assert.equal(pathToFirst(sim, data.final_call.winner).level, "ahead");
  assert.notEqual(pathToFirst(sim, JSN).level, "none");
});
