// A play drawn on the whiteboard. Each player is a magnet at the end of his route, and
// one yard is one percentage point. Losing ground turns a route into a curl.

import { headshot, lastName } from "../lib/format";
import { teamColors } from "../lib/teams";
import { across, curl, fakeAt, sluggoAcross, type Runner } from "./formation";
import { animate, clamp, cross, draw, ease, isPhone, loop, wobble } from "./ink";

const INK = "#15181b";
const BLUE = "#1d4ed0";
const RED = "#d3222c";
const ROUND = { fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };

export type Values = Record<string, number>;

export interface BoardOptions {
  /** Room above the top yard line and below the line of scrimmage, as shares of the height. */
  top: number;
  topPhone?: number;
  foot: number;
  /** Yards shown before the board has to zoom out. */
  yards: number;
  /** Share of the width, from the left, that deep yard lines leave free for text. */
  clear?: number;
  /** Put a defender on the player running the sluggo. */
  guard?: boolean;
  /** Draw this many strokes per 100 yards instead of one line per player. */
  strokes?: number;
  label?: (value: number, name: string) => string;
  /** A handwritten note: its text, yard, and column. */
  note?: { text: string; yard: number; phoneYard: number; column: number };
}

interface Piece {
  runner: Runner;
  seed: number;
  value: number;
  shown: number;
  x: number;
  /** Where he stood when the board was drawn. Dropping below it turns his route into a curl. */
  peak: number;
  back: boolean;
  /** For the sluggo: the yard where he stops slanting and goes straight. */
  turn: number;
  /** Where he is while he runs the play again. Null the rest of the time. */
  spot: number | null;
  line: SVGPathElement;
  grain: SVGPathElement;
  start: SVGPathElement;
  magnet: HTMLDivElement;
  tag: HTMLElement;
  number: HTMLElement;
}

export interface Board {
  /** Move everyone to new chances, in percent. */
  move(to: Values, ms: number): void;
  /** Draw every route from the line of scrimmage. */
  reveal(ms: number): void;
  /** Free the covered player with the sluggo, or cover him again. */
  release(free: boolean, to: Values, ms: number): void;
  /** Circle one player in red. Null wipes the circle off. */
  circle(name: string | null, ms: number): void;
  destroy(): void;
}

export function createBoard(el: HTMLElement, runners: Runner[], start: Values, options: BoardOptions): Board {
  const canvas = options.strokes ? document.createElement("canvas") : null;
  if (canvas) el.append(canvas);
  const art = draw("svg", { "aria-hidden": "true" }, el);
  const ground = draw("g", {}, art);
  const ink = draw("g", {}, art);
  const label = options.label ?? ((v: number) => `${v.toFixed(1)}%`);
  let width = 0, height = 0, step = 0, size = 0, phone = false;
  let yards = Math.max(options.yards, ...runners.map((r) => start[r.name] * 1.05));
  let stop = () => {};

  const pieces: Piece[] = runners.map((runner, seed) => {
    const magnet = document.createElement("div");
    magnet.className = "mag";
    const disc = document.createElement("i");
    disc.className = "disc";
    disc.style.setProperty("--c", teamColors(runner.team).primary);
    const face = new Image();
    face.src = headshot(runner.headshot_url, 240);
    face.alt = "";
    disc.append(face);
    const words = document.createElement("span");
    const tag = document.createElement("em");
    const number = document.createElement("b");
    words.append(tag, number);
    magnet.append(disc, words);
    el.append(magnet);
    return {
      runner, seed, value: start[runner.name], peak: start[runner.name], back: false, turn: runner.sluggo ?? 0, spot: null, shown: 1, x: 0, magnet, tag, number,
      line: draw("path", ROUND, ink), grain: draw("path", { ...ROUND, opacity: 0.45 }, ink),
      start: draw("path", { ...ROUND, stroke: INK }, ink),
    };
  });
  let cast = pieces;
  const star = pieces.find((p) => p.runner.sluggo !== undefined);

  const y = (yard: number) => {
    const top = phone ? options.topPhone ?? options.top : options.top;
    return height * (1 - options.foot) - (yard / yards) * height * (1 - options.foot - top);
  };

  /** Points from his start to `tip` yards upfield. */
  function path(p: Piece, tip: number): [number, number][] {
    const { from, route, sluggo } = p.runner;
    const end = tip;
    const back = p.back && p.peak > end;
    if (back) tip = p.peak;
    const x0 = Math.max(size / 2 + 2, p.x + from * step);
    const points: [number, number][] = [];
    // With almost no yards gained, he's still standing where he started.
    const off = clamp(tip / 2.5);
    const n = Math.max(2, Math.round(60 * p.shown));
    for (let k = 0; k <= n; k++) {
      const u = (k / n) * p.shown;
      const yard = tip * u;
      const side = sluggo === undefined ? across(route, u) : sluggoAcross(yard, p.turn);
      points.push([x0 + (p.x - x0) * side * off + wobble(p.seed, u * 1.4), y(yard)]);
    }
    if (back) {
      const [x, top] = points[points.length - 1];
      // Come back on the side he didn't start from, so the lines never cross.
      for (const [over, yard] of curl(p.peak, end, from < 0 ? 1 : -1, phone ? 0.22 : 0.17, 0.9)) {
        points.push([x + over * step, top + y(yard) - y(p.peak)]);
      }
    }
    return points;
  }

  // The defender. 0 is tight coverage, 1 is beaten.
  const defender = options.guard && star ? draw("path", { ...ROUND, stroke: RED }, ink) : null;
  const call = defender ? document.createElement("div") : null;
  if (call) {
    call.className = "note";
    el.append(call);
  }
  let beaten = 0;
  /** The yard where the defender bites on the fake. */
  let bite = 0;
  function cover() {
    if (!defender || !call || !star) return;
    const r = phone ? 13 : 24;
    const inside = Math.max(step * 0.5, size / 2 + r + 5);
    // He jumps the slant and stays there, while the receiver goes over the top.
    const x = star.x + inside + (step * (phone ? 0.35 : 0.44) - inside) * ease(beaten);
    const from = y(star.runner.sluggo!) - size * 0.3;
    const at = from + (y(bite) - from) * ease(beaten);
    defender.setAttribute("d", cross(x, at, r, 4));
    defender.setAttribute("stroke-width", String(phone ? 5.5 : 8));
    defender.setAttribute("opacity", String(1 - beaten * 0.6));
    const burned = beaten > 0.6;
    call.textContent = burned ? "burned" : "covered";
    call.style.color = burned ? "#8b959a" : RED;
    // Clear of the next man's route and starting spot.
    call.style.left = `${burned ? star.x + step * 0.2 - (phone ? 22 : 28) : x - (phone ? 30 : 44)}px`;
    call.style.top = `${burned ? y(0) + (phone ? 24 : 12) : at + r + 8}px`;
  }

  const ring = draw("path", { ...ROUND, stroke: RED, "stroke-width": 6, pathLength: 1, "stroke-dasharray": 1, "stroke-dashoffset": 1 }, art);
  let circled: string | null = null;

  let note: HTMLDivElement | null = null;
  if (options.note) {
    note = document.createElement("div");
    note.className = "note";
    note.textContent = options.note.text;
    el.append(note);
  }

  function lines() {
    ground.replaceChildren();
    const jump = yards > 60 ? 20 : 10;
    for (let yard = 0; yard <= yards; yard += jump) {
      const at = y(yard);
      const first = !phone && yard >= 10 ? Math.round(24 * (options.clear ?? 0)) : 0;
      let d = `M${(width * first) / 24} ${at}`;
      for (let k = first + 1; k <= 24; k++) d += `L${(width * k) / 24} ${at + wobble(yard + 1, k / 3) * 0.8}`;
      draw("path", { d, fill: "none", stroke: yard ? "#dbe0e2" : INK, "stroke-width": yard ? 2 : 3.5 }, ground);
      if (yard) draw("text", { x: width - (phone ? 25 : 42), y: at - 8, class: "yard" }, ground).textContent = String(yard);
    }
    // The rest of the defense, kept faint and out of the covered player's way.
    cast.slice(0, -1).forEach((p, i) => {
      if (options.guard && star && (p === star || cast[i + 1] === star)) return;
      draw("path", { d: cross(p.x + step * 0.5, y((i % 3 === 1 ? 7.4 : 4) * (yards / 34)), phone ? 6 : 10, i), ...ROUND, stroke: "#aab3b7", "stroke-width": phone ? 2.5 : 3.5 }, ground);
    });
  }

  function render() {
    const lead = cast.reduce((a, b) => (b.value > a.value ? b : a));
    const pen = canvas?.getContext("2d");
    pen?.clearRect(0, 0, width, height);
    for (const p of cast) {
      const points = path(p, p.spot ?? p.value);
      const first = p === lead && p.value > 0;
      const color = first ? BLUE : INK;
      if (pen && options.strokes) {
        bundle(pen, points, p, color);
      } else {
        const d = `M${points.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join("L")}`;
        const thick = phone ? 4 : first ? 7.5 : 5.5;
        for (const [stroke, share] of [[p.line, 1], [p.grain, 0.5]] as const) {
          stroke.setAttribute("d", d);
          stroke.setAttribute("stroke-width", String(thick * share));
          stroke.setAttribute("stroke", color);
        }
        p.grain.setAttribute("transform", `translate(${thick * 0.34} ${thick * 0.2})`);
      }
      const r = phone ? 8 : 13;
      p.start.setAttribute("d", loop(points[0][0], y(0) + r + 6, r));
      p.start.setAttribute("stroke-width", String(phone ? 3 : 4));
      const [mx, my] = points[points.length - 1];
      p.magnet.style.transform = `translate(${mx}px,${my}px)`;
      p.magnet.classList.toggle("lead", first);
      // The line comes in from above on a curl, so his name goes underneath if there's room.
      p.magnet.classList.toggle("label-below", p.back && p.peak - p.value > 2 && p.value > yards * 0.26);
      p.number.textContent = label(p.value * p.shown, p.runner.name);
      if (p.runner.name === circled) ring.setAttribute("d", loop(mx, my, size * 0.69, 7, -2, 7));
    }
    cover();
  }

  /** Many faint passes over the same route, thicker where more finishes landed. */
  function bundle(pen: CanvasRenderingContext2D, points: [number, number][], p: Piece, color: string) {
    const count = p.value > 0 ? Math.max(1, Math.round((p.value / 100) * options.strokes!)) : 0;
    pen.strokeStyle = color;
    pen.lineWidth = phone ? 1 : 1.3;
    pen.globalAlpha = 0.24;
    for (let k = 0; k < count; k++) {
      const spread = Math.sin(k * 12.9898 + p.seed * 78.2) * (phone ? 9 : 20) * Math.min(1, count / 40 + 0.2) * Math.min(1, (points[0][1] - points[points.length - 1][1]) / 180);
      const late = Math.cos(k * 4.17 + p.seed) * 0.3;
      pen.beginPath();
      points.forEach(([a, b], i) => {
        const u = i / (points.length - 1);
        const off = spread * Math.sin(Math.PI * Math.min(1, u * (1 + late))) ** 0.8;
        if (i) pen.lineTo(a + (off || 0), b);
        else pen.moveTo(a, b);
      });
      pen.stroke();
    }
    pen.globalAlpha = 1;
  }

  function resize() {
    width = el.clientWidth;
    height = el.clientHeight;
    if (!width || !height) return;
    phone = isPhone();
    // Phones have room for six. The last man sits out, unless he's the one we follow.
    const extra = phone && pieces.length > 6 ? pieces.find((p) => p !== star) : undefined;
    cast = pieces.filter((p) => p !== extra);
    const edge = phone ? 32 : Math.max(64, width * 0.07);
    step = (width - 2 * edge - (phone ? 18 : 40)) / Math.max(1, cast.length - 1);
    size = phone ? 46 : Math.min(78, step * 0.62);
    el.style.setProperty("--s", `${size}px`);
    for (const p of pieces) {
      const out = p === extra;
      p.magnet.hidden = out;
      for (const part of [p.line, p.grain, p.start]) part.style.display = out ? "none" : "";
      const name = lastName(p.runner.name);
      p.tag.textContent = name.length > 10 && step < 112 ? initials(p.runner.name) : name;
    }
    cast.forEach((p, i) => (p.x = edge + i * step));
    if (canvas) {
      const ratio = Math.min(2, devicePixelRatio || 1);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.getContext("2d")!.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    if (note && options.note) {
      const column = Math.min(options.note.column, cast.length - 1);
      note.style.left = `${phone ? 18 : cast[0].x + column * step}px`;
      note.style.top = `${y(phone ? options.note.phoneYard : options.note.yard)}px`;
    }
    lines();
    render();
  }

  const reach = (to: Values) => Math.max(options.yards, ...cast.map((p) => Math.max(to[p.runner.name], options.strokes ? 0 : p.peak) * 1.05));

  function move(to: Values, ms: number, timing: (t: number) => number = (t) => 1 - (1 - t) ** 3, each?: (t: number) => void, free?: boolean) {
    stop();
    // Interrupted in the middle of a play, he carries on from where he is.
    if (star && star.spot !== null) [star.value, star.spot] = [star.spot, null];
    const before = pieces.map((p) => p.value);
    // Any real gain on his covered chance means he shook the coverage.
    const turns = star && [star.turn, free ?? to[star.runner.name] - star.runner.sluggo! > 3 ? fakeAt(to[star.runner.name]) : star.runner.sluggo!];
    const zoom = [yards, reach(to)];
    // A yard or two is just a shorter route. More than that, he ran it and came back.
    const comingBack = pieces.map((p) => !options.strokes && p.peak - to[p.runner.name] > 3);
    pieces.forEach((p, i) => (p.back ||= comingBack[i]));
    const at = (t: number) => {
      const e = timing(t);
      pieces.forEach((p, i) => {
        p.value = before[i] + (to[p.runner.name] - before[i]) * e;
        p.shown = 1;
      });
      if (star && turns) star.turn = turns[0] + (turns[1] - turns[0]) * e;
      each?.(t);
      if (t === 1) pieces.forEach((p, i) => (p.back = comingBack[i]));
      if (zoom[0] !== zoom[1]) {
        yards = zoom[0] + (zoom[1] - zoom[0]) * e;
        lines();
      }
      render();
    };
    if (ms > 0) stop = animate(ms, at);
    else at(1);
  }

  const watch = new ResizeObserver(resize);
  watch.observe(el);
  resize();

  return {
    move: (to, ms) => move(to, ms),
    reveal(ms) {
      stop();
      if (ms <= 0) return;
      stop = animate(ms, (t) => {
        cast.forEach((p, i) => (p.shown = ease(clamp((t * ms - (cast.length - 1 - i) * 130) / (ms - 950)))));
        render();
      });
    },
    release(free, to, ms) {
      if (!star) return move(to, ms);
      const was = beaten;
      if (!free) {
        return move(to, ms * 0.45, ease, (t) => (beaten = was * (1 - ease(t))), false);
      }
      const begin = star.spot ?? star.value;
      const slant = star.turn;
      const end = to[star.runner.name];
      bite = fakeAt(end);
      // Run it again from the line: slant until the defender bites, plant, then straight upfield.
      move(to, ms, (t) => ease(clamp((t - 0.5) / 0.5)), (t) => {
        beaten = Math.max(was, ease(clamp((t - 0.2) / 0.24)));
        star.turn = t < 0.2 ? slant : bite;
        star.spot = t === 1 ? null
          : t < 0.2 ? begin * (1 - ease(t / 0.2))
          : t < 0.42 ? bite * ease((t - 0.2) / 0.22)
          : t < 0.5 ? bite : bite + (end - bite) * ease((t - 0.5) / 0.5);
      }, true);
    },
    circle(name, ms) {
      circled = name;
      ring.setAttribute("stroke-dashoffset", "1");
      if (!name) return;
      render();
      if (ms > 0) animate(ms, (t) => ring.setAttribute("stroke-dashoffset", String(1 - ease(t))));
      else ring.setAttribute("stroke-dashoffset", "0");
    },
    destroy() {
      stop();
      watch.disconnect();
      el.replaceChildren();
    },
  };
}

/** "Jaxon Smith-Njigba" -> "JSN" */
const initials = (name: string) => name.split(/[\s-]/).map((part) => part[0]).join("");
