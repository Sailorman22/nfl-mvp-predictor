import { useEffect, useRef, useState, type CSSProperties } from "react";
import { headshot, num, pct } from "../lib/format";
import { teamColors, teamInk } from "../lib/teams";
import type { Candidate } from "../types";

const closeness = (similarity: number, best: number) => `${Math.round((similarity / best) * 100)}%`;

/** A trading card that leans toward the pointer and spins over to show similar seasons. */
export function Card({ c, place, motion }: { c: Candidate; place: number; motion: boolean }) {
  const tilt = useRef<HTMLDivElement>(null);
  const spin = useRef<HTMLDivElement>(null);
  const sparks = useRef<HTMLDivElement>(null);
  const [flipped, setFlipped] = useState(false);
  const [near, setNear] = useState(false);

  // A small spring keeps the lean smooth, and stops running once the card settles.
  useEffect(() => {
    const el = tilt.current!;
    let frame = 0;
    const now = { x: 0, y: 0, on: 0 };
    const goal = { x: 0, y: 0, on: 0 };
    const speed = { x: 0, y: 0 };
    const step = () => {
      for (const k of ["x", "y"] as const) {
        speed[k] = (speed[k] + (goal[k] - now[k]) * 0.14) * 0.74;
        now[k] += speed[k];
      }
      now.on += (goal.on - now.on) * 0.14;
      el.style.transform = `rotateX(${(-now.y * 17).toFixed(2)}deg) rotateY(${(now.x * 21).toFixed(2)}deg) scale(${(1 + now.on * 0.035).toFixed(4)})`;
      el.style.setProperty("--x", now.x.toFixed(3));
      el.style.setProperty("--y", now.y.toFixed(3));
      el.style.setProperty("--on", now.on.toFixed(3));
      const settled = Math.abs(goal.x - now.x) + Math.abs(goal.y - now.y) + Math.abs(speed.x) + Math.abs(speed.y) + Math.abs(goal.on - now.on) < 0.004;
      frame = settled ? 0 : requestAnimationFrame(step);
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(step);
    };
    const hit = el.parentElement!;
    const move = (e: PointerEvent) => {
      const box = hit.getBoundingClientRect();
      goal.x = Math.max(-1, Math.min(1, ((e.clientX - box.left) / box.width) * 2 - 1));
      goal.y = Math.max(-1, Math.min(1, ((e.clientY - box.top) / box.height) * 2 - 1));
      goal.on = 1;
      setNear(true);
      wake();
    };
    const leave = () => {
      goal.x = goal.y = goal.on = 0;
      setNear(false);
      wake();
    };
    hit.addEventListener("pointermove", move);
    hit.addEventListener("pointerleave", leave);
    hit.addEventListener("pointercancel", leave);
    return () => {
      cancelAnimationFrame(frame);
      hit.removeEventListener("pointermove", move);
      hit.removeEventListener("pointerleave", leave);
      hit.removeEventListener("pointercancel", leave);
    };
  }, []);

  function flip() {
    const start = flipped ? 180 : 0;
    const el = spin.current!;
    setFlipped(!flipped);
    el.getAnimations().forEach((a) => a.cancel());
    if (!motion) {
      el.animate([{ transform: `rotateY(${start}deg)` }, { transform: `rotateY(${start + 180}deg)` }], { duration: 380, easing: "ease-in-out" });
      return;
    }
    const pose = (turn: number, up: number, out: number, roll: number, size: number) =>
      `translate3d(0,${up}px,${out}px) rotateZ(${roll}deg) rotateY(${start + turn}deg) scale(${size})`;
    el.animate(
      [
        { transform: pose(0, 0, 0, 0, 1), easing: "cubic-bezier(.3,0,.7,.4)" },
        { transform: pose(-24, 10, 0, 2, 0.95), offset: 0.14, easing: "cubic-bezier(.2,.5,.4,1)" },
        { transform: pose(330, -46, 170, -7, 1.06), offset: 0.62, easing: "cubic-bezier(.3,0,.3,1)" },
        { transform: pose(562, 0, 24, 2, 1.02), offset: 0.84, easing: "ease-in-out" },
        { transform: pose(540, 0, 0, 0, 1) },
      ],
      { duration: 1150 },
    );
    [...sparks.current!.children].forEach((spark, i, all) => {
      const angle = (i / all.length) * Math.PI * 2 + 0.3;
      const reach = 210 + (i % 4) * 46;
      spark.animate(
        [
          { transform: "translate(0,0) scale(0)", opacity: 1 },
          { transform: `translate(${Math.cos(angle) * reach * 0.75}px,${Math.sin(angle) * reach}px) scale(1) rotate(${angle}rad)`, opacity: 1, offset: 0.5 },
          { transform: `translate(${Math.cos(angle) * reach * 0.95}px,${Math.sin(angle) * reach * 1.2 + 50}px) scale(0) rotate(${angle * 2}rad)`, opacity: 0 },
        ],
        { duration: 1050, delay: 330 + (i % 3) * 40, easing: "cubic-bezier(.1,.7,.3,1)" },
      );
    });
  }

  const { primary, secondary } = teamColors(c.team);
  const comps = c.historical_comps;
  const mvps = comps.filter((s) => s.awards.includes("MVP")).length;
  const yards = c.position === "WR" || c.position === "TE" ? c.stats.receiving_yards
    : c.stats.passing_yards + c.stats.rushing_yards + c.stats.receiving_yards;

  return (
    <div className={`card-slot ${near ? "is-near" : ""}`} style={{ "--c1": primary, "--c2": secondary, "--ink": teamInk(c.team) } as CSSProperties}>
      <div className="sparks" ref={sparks} aria-hidden>
        {Array.from({ length: 18 }, (_, i) => <i key={i} />)}
      </div>
      <div className="card-tilt" ref={tilt}>
        <div className="card-spin" ref={spin} style={{ transform: `rotateY(${flipped ? 180 : 0}deg)` }}>
          <button className="face front" onClick={flip} tabIndex={flipped ? -1 : 0} aria-hidden={flipped}
            aria-label={`${c.name}, ${pct(c.mvp_prob)} chance. Flip to see similar seasons.`}>
            <span className="card-art"><span className="foil" /><span className="grid-lines" /><span className="glare" /></span>
            <span className="card-place" aria-hidden>{place}</span>
            <img src={headshot(c.headshot_url, 640)} alt="" loading="lazy" decoding="async" />
            <span className="plate">
              <span>
                <strong>{c.name}</strong>
                <small>{c.position}, {c.team} ({c.team_record})</small>
                <small>{num(yards)} yards, {c.stats.total_tds} TDs</small>
              </span>
              <b>{pct(c.mvp_prob)}</b>
            </span>
          </button>
          <button className="face back" onClick={flip} tabIndex={flipped ? 0 : -1} aria-hidden={!flipped} aria-label={`Flip ${c.name} back over`}>
            <span className="card-art"><span className="foil" /></span>
            <span className="back-body">
              <strong className="back-title">He's playing like…</strong>
              {comps.slice(0, 5).map((s, i) => (
                <span className="comp" key={`${s.player}${s.season}`} style={{ "--w": closeness(s.similarity, comps[0].similarity), "--i": i } as CSSProperties}>
                  <span className="comp-year">’{String(s.season).slice(2)}</span>
                  <span className="comp-who">
                    <strong>{s.player}</strong>
                    <small>{num(s.yards)} yards, {s.tds} TDs</small>
                  </span>
                  {s.awards.length > 0 && <em className={s.awards.includes("MVP") ? "award mvp" : "award"}>{s.awards.join(" + ")}</em>}
                </span>
              ))}
              <span className="back-foot"><b>{mvps}</b> of his 10 closest matches won MVP</span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
