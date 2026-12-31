import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { headshot, num, pct } from "../lib/format";
import { teamColors, teamInk } from "../lib/teams";
import type { Candidate } from "../types";

const closeness = (similarity: number, best: number) => `${Math.round((similarity / best) * 100)}%`;

/** A trading card that leans toward the pointer. A sweep of foil wipes the front away to show similar seasons. */
export const Card = memo(function Card({ c, place, motion }: { c: Candidate; place: number; motion: boolean }) {
  const tilt = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const band = useRef<HTMLSpanElement>(null);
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
      // A finger on the card is usually just scrolling past it.
      if (e.pointerType === "touch") return;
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
    setFlipped(!flipped);
    if (!motion) return;
    // The band rides the edge of the wipe, so both share one duration and easing with the CSS.
    const path = [{ transform: "translateX(-60%) skewX(-12deg)", opacity: 1 }, { transform: "translateX(310%) skewX(-12deg)", opacity: 1 }];
    band.current!.animate(flipped ? path.reverse() : path, { duration: 520, easing: "cubic-bezier(.45,.05,.35,1)" });
    body.current!.animate(
      [{ transform: "scale(1)" }, { transform: "scale(.965)", offset: 0.3 }, { transform: "scale(1.012)", offset: 0.75 }, { transform: "scale(1)" }],
      { duration: 560, easing: "ease-out" },
    );
  }

  const { primary, secondary } = teamColors(c.team);
  const comps = c.historical_comps;
  const mvps = comps.filter((s) => s.awards.includes("MVP")).length;
  const yards = c.position === "WR" || c.position === "TE" ? c.stats.receiving_yards
    : c.stats.passing_yards + c.stats.rushing_yards + c.stats.receiving_yards;

  return (
    <div className={`card-slot ${near ? "is-near" : ""}`} style={{ "--c1": primary, "--c2": secondary, "--ink": teamInk(c.team) } as CSSProperties}>
      <div className="card-tilt" ref={tilt}>
        <div className={`card-body ${flipped ? "is-open" : ""}`} ref={body}>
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
          <span className="sweep" aria-hidden><i ref={band} /></span>
        </div>
      </div>
    </div>
  );
});
