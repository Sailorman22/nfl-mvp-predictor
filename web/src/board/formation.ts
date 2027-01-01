// Who lines up where, and what route he runs. One formation is made for the whole page,
// so a player runs the same route in every section.

import { clamp } from "./ink.ts";

export interface Runner {
  name: string;
  team: string;
  headshot_url: string;
  /** Sideways start, in columns from where he finishes. */
  from: number;
  /** Share of the way upfield, then sideways progress from his start (0) to his finish (1). */
  route: [number, number][];
  /** Set for the one player on a sluggo: the yard where his slant ends and he turns upfield. */
  sluggo?: number;
}

const POST: Runner["route"] = [[0, 0], [0.58, 0], [1, 1]];
const WHEEL: Runner["route"] = [[0, 0], [0.1, 0.75], [0.35, 1], [1, 1]];
const SLANT: Runner["route"] = [[0, 0], [0.25, 0], [0.8, 1], [1, 1]];
/** Column by column from the left. Starts are spread out so the circles never touch. */
const PLAYBOOK: [Runner["route"], number][] = [
  [WHEEL, 0.35], [SLANT, -0.25], [POST, -0.22], [SLANT, -0.3], [POST, -0.24], [SLANT, -0.28], [WHEEL, -0.25],
];
const SPREAD = 7;

type Player = { name: string; team: string; headshot_url: string };

/** Line up the leaders on the right. `chances` are percentages. `breakAt` is the yard where the focus player turns upfield. */
export function lineUp(players: Player[], chances: Record<string, number>, focus: string, breakAt = chances[focus]): Runner[] {
  const ranked = [...players].sort((a, b) => chances[b.name] - chances[a.name]);
  const picked = ranked.slice(0, SPREAD);
  const star = ranked.find((p) => p.name === focus);
  if (star && !picked.includes(star)) picked[picked.length - 1] = star;
  return picked.reverse().map((p, i) => {
    const [route, from] = PLAYBOOK[i + SPREAD - picked.length];
    const runner = { name: p.name, team: p.team, headshot_url: p.headshot_url, route, from };
    // He lines up outside and slants in toward the middle.
    return p.name === focus ? { ...runner, from: -0.38, sluggo: breakAt } : runner;
  });
}

/** Sideways progress along an ordinary route, with the corners rounded off. */
export function across(route: Runner["route"], at: number): number {
  let total = 0;
  for (let k = -2; k <= 2; k++) {
    const u = clamp(at + k * 0.022);
    let i = 1;
    while (i < route.length - 1 && route[i][0] < u) i++;
    const [a, x] = route[i - 1];
    const [b, y] = route[i];
    total += x + ((y - x) * (u - a)) / (b - a);
  }
  return total / 5;
}

/**
 * A comeback: he ran to `peak` and gave some back, so the route hooks at the top and
 * returns to `yard`. `side` is 1 to come back on his right. Points are [columns, yards].
 * `width` is how far over he lands, and `lift` is how far the hook rises above the peak.
 */
export function comeback(peak: number, yard: number, side: 1 | -1, width: number, lift: number): [number, number][] {
  const hook = clamp((peak - yard) / 4);
  const out = side * width * hook;
  return Array.from({ length: 20 }, (_, i) => {
    const t = (i + 1) / 20;
    const s = 1 - t;
    const over = (3 * s * t * t + t ** 3) * out;
    const up = s ** 3 * peak + 3 * s * t * (peak + lift * hook) + t ** 3 * yard;
    return [over, up];
  });
}

/** How far past the break he sells the slant before turning upfield, in yards. */
export const SELL = 0.9;

/** The same, for a sluggo: a short stem, a slant inside, then straight up the field. */
export function sluggoAcross(yard: number, breakAt: number): number {
  const points: [number, number][] = [[0, 0], [breakAt * 0.26, 0], [breakAt, 1], [breakAt + SELL, 1.2], [breakAt + SELL + 1.6, 1.17], [200, 1.17]];
  let total = 0;
  for (let k = -2; k <= 2; k++) {
    const y = clamp(yard + k * 0.14, 0, 199);
    let i = 1;
    while (points[i][0] < y) i++;
    const [a, x] = points[i - 1];
    const [b, z] = points[i];
    total += x + ((z - x) * (y - a)) / Math.max(1e-6, b - a);
  }
  return total / 5;
}
