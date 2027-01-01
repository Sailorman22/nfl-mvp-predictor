// Marker strokes. Every line wobbles a little, and always the same way, so nothing
// jitters between frames.

const SVG = "http://www.w3.org/2000/svg";

export const clamp = (n: number, low = 0, high = 1) => Math.min(high, Math.max(low, n));
export const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
export const wobble = (seed: number, at: number) => Math.sin(at * 7 + seed * 3.1) * 1.5 + Math.sin(at * 17 + seed * 5.7) * 0.7;

/** A hand-drawn X. */
export const cross = (x: number, y: number, r: number, seed: number) =>
  `M${x - r} ${y - r * 0.9}Q${x + wobble(seed, 1)} ${y + wobble(seed, 2)} ${x + r * 1.05} ${y + r}` +
  `M${x + r} ${y - r}Q${x + wobble(seed, 3)} ${y} ${x - r * 0.95} ${y + r * 0.9}`;

/** A hand-drawn check mark in a 46 by 42 box. */
export const check = (seed: number) =>
  `M6 ${23 + wobble(seed, 1)}Q12 ${30 + wobble(seed, 2)} 16 37Q24 ${18 + wobble(seed, 3)} ${41 + wobble(seed, 4)} 4`;

/** A loop that overshoots its start, the way people circle things. */
export function loop(x: number, y: number, r: number, turns = 6.6, from = -1.4, drift = 1.4): string {
  let d = "";
  for (let k = 0; k <= 40; k++) {
    const t = from + (turns * k) / 40;
    const grow = r + (drift * k) / 40;
    d += `${k ? "L" : "M"}${(x + Math.cos(t) * grow).toFixed(1)} ${(y + Math.sin(t) * (grow - (drift * k) / 30)).toFixed(1)}`;
  }
  return d;
}

export function draw<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  parent?.append(el);
  return el;
}

/** Run `step` from 0 to 1 over `ms`. Returns a way to stop early. */
export function animate(ms: number, step: (t: number) => void, done?: () => void): () => void {
  const start = performance.now();
  let id = 0;
  const frame = (now: number) => {
    const t = clamp((now - start) / ms);
    step(t);
    if (t < 1) id = requestAnimationFrame(frame);
    else done?.();
  };
  id = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(id);
}

/** Call `run` the first time an element is properly on screen. */
export function whenSeen(el: Element, run: () => void): () => void {
  const watch = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      watch.disconnect();
      run();
    }
  }, { threshold: 0.3 });
  watch.observe(el);
  return () => watch.disconnect();
}

export const PHONE = 760;
export const isPhone = () => innerWidth < PHONE;
