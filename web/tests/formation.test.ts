import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { across, curl, fakeAt, lineUp, sluggoAcross } from "../src/board/formation.ts";
import type { Dashboard } from "../src/types.ts";

const data: Dashboard = JSON.parse(readFileSync(new URL("../public/data/dashboard_data.json", import.meta.url), "utf8"));
const chances = Object.fromEntries(data.candidates.map((c) => [c.name, c.mvp_prob_with_execs * 100]));
const players = data.simulator.players.filter((p) => p.name in chances);
const focus = players.find((p) => p.position !== "QB")!.name;

test("the leader lines up on the right and nobody appears twice", () => {
  const line = lineUp(players, chances, focus);
  const best = data.candidates.reduce((a, b) => (b.mvp_prob_with_execs > a.mvp_prob_with_execs ? b : a));
  assert.equal(line.at(-1)!.name, best.name);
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
  const at = (yard: number) => sluggoAcross(yard, 6);
  assert.ok(at(2) < 0.05);
  assert.ok(at(4.5) > 0.3 && at(4.5) < 0.8);
  assert.ok(Math.abs(at(7) - 1) < 1e-9 && Math.abs(at(30) - 1) < 1e-9);
});

test("covered he runs a slant, and free he fakes it and goes straight, at any chance", () => {
  for (const chance of [4, 7, 12.6, 20, 45]) {
    const star = lineUp(players, { ...chances, [focus]: chance }, focus).find((r) => r.name === focus)!;
    // Covered, he is still moving sideways most of the way up.
    assert.ok(sluggoAcross(chance * 0.7, star.sluggo!) < 0.7);
    // Free, more than half the route is straight, however small the gain.
    assert.ok(Math.abs(sluggoAcross(chance * 0.45, fakeAt(chance)) - 1) < 1e-9);
  }
});

test("a curl turns at the top and ends where he landed", () => {
  const route = curl(30, 18, 1, 0.3, 1.2);
  const [over, yard] = route.at(-1)!;
  assert.ok(Math.abs(over - 0.3) < 1e-9 && Math.abs(yard - 18) < 1e-9);
  assert.ok(Math.max(...route.map((p) => p[1])) > 30);
  // Giving nothing back leaves the route alone.
  assert.ok(curl(30, 30, -1, 0.3, 1.2).every(([a, b]) => Math.abs(a) < 1e-9 && Math.abs(b - 30) < 1e-9));
});
