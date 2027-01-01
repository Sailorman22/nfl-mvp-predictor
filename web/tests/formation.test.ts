import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { across, lineUp, SELL, sluggoAcross } from "../src/board/formation.ts";
import type { Dashboard } from "../src/types.ts";

const data: Dashboard = JSON.parse(readFileSync(new URL("../public/data/dashboard_data.json", import.meta.url), "utf8"));
const chances = Object.fromEntries(data.candidates.map((c) => [c.name, c.mvp_prob * 100]));
const players = data.simulator.players.filter((p) => p.name in chances);
const focus = players.find((p) => p.position !== "QB")!.name;

test("the leader lines up on the right and nobody appears twice", () => {
  const line = lineUp(players, chances, focus);
  assert.equal(line.at(-1)!.name, data.candidates[0].name);
  assert.equal(new Set(line.map((r) => r.name)).size, line.length);
  // Starting circles are at least a quarter of a column apart.
  const starts = line.map((r, i) => i + r.from).sort((a, b) => a - b);
  starts.slice(1).forEach((s, i) => assert.ok(s - starts[i] > 0.25, `${s} is too close to ${starts[i]}`));
});

test("the player we follow is always in the formation", () => {
  const last = [...players].sort((a, b) => chances[a.name] - chances[b.name])[0].name;
  const line = lineUp(players, chances, last);
  assert.ok(line.some((r) => r.name === last && r.sluggo !== undefined));
});

test("every route ends where the player finishes", () => {
  for (const r of lineUp(players, chances, focus)) {
    assert.ok(Math.abs(across(r.route, 1) - 1) < 0.05);
    assert.ok(Math.abs(across(r.route, 0)) < 0.25);
  }
});

test("a sluggo goes straight, slants in, then turns upfield", () => {
  const at = (yard: number) => sluggoAcross(yard, 7);
  assert.ok(at(1) < 0.05);
  assert.ok(at(4) > 0.3 && at(4) < 0.7);
  assert.ok(at(7 + SELL) > at(7));
  assert.ok(Math.abs(at(20) - at(30)) < 1e-9);
});
