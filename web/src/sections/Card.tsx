import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { animate, cross, wobble } from "../board/ink";
import { headshot, num, pct } from "../lib/format";
import { teamColors } from "../lib/teams";
import type { Candidate } from "../types";

// A different play is sketched behind each player.
const PLAYS = [
  "M40 430C40 330 60 300 120 260L230 120M330 440L330 330L180 240M200 450L200 300",
  "M60 440L60 250L210 110M190 450C190 350 300 330 330 200M340 440L300 360",
  "M50 440L50 330L200 300M200 450L200 230L330 90M350 440C350 330 290 300 250 300",
];
const DEFENSE = [[90, 190], [200, 150], [300, 250], [150, 330], [350, 130]];

/** A card pinned to the board. An eraser wipes the front away to show similar seasons. */
export const Card = memo(function Card({ c, place, motion }: { c: Candidate; place: number; motion: boolean }) {
  const [open, setOpen] = useState(false);
  const front = useRef<HTMLSpanElement>(null);
  const eraser = useRef<HTMLSpanElement>(null);
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);

  function wipe() {
    const next = !open;
    setOpen(next);
    stop.current();
    const face = front.current!;
    const rub = eraser.current!;
    const { clientWidth: w, clientHeight: h } = face;
    const at = (t: number) => {
      const q = next ? t : 1 - t;
      // A ragged edge follows the eraser as it scrubs across.
      const edge = Array.from({ length: 13 }, (_, j) => `${q * 118 - 9 + Math.sin(j * 2.1 + q * 9) * 4}% ${(j / 12) * 100}%`);
      face.style.clipPath = q <= 0 ? "none" : `polygon(${edge.join(",")},110% 100%,110% 0)`;
      face.style.visibility = q >= 1 ? "hidden" : "visible";
      rub.style.opacity = String(t > 0.9 ? (1 - t) * 10 : 1);
      rub.style.transform = `translate(${q * w * 1.1 - w * 0.05}px,${h * (0.5 + 0.4 * Math.sin(t * 21))}px)`;
    };
    if (motion) stop.current = animate(680, at);
    else at(1);
  }

  const comps = c.historical_comps;
  const mvps = comps.filter((s) => s.awards.includes("MVP")).length;
  const yards = c.position === "WR" || c.position === "TE" ? c.stats.receiving_yards
    : c.stats.passing_yards + c.stats.rushing_yards + c.stats.receiving_yards;
  const defense = DEFENSE.map(([x, y], k) => cross(x + place * 9, y - place * 14, 11, k + place)).join("");
  return (
    <button className="card" aria-pressed={open} onClick={wipe} style={{ "--c": teamColors(c.team).primary } as CSSProperties}
      aria-label={open ? `Seasons like ${c.name}'s: ${comps.slice(0, 5).map((s) => `${s.player} ${s.season}`).join(", ")}. Show his card again.`
        : `${c.name}, ${pct(c.mvp_prob)} chance. Show similar seasons.`}>
      <span className="face back">
        <strong className="h3">Seasons like his</strong>
        <span className="comps">
          {comps.slice(0, 5).map((s, k) => (
            <span className="comp" key={`${s.player}${s.season}`}>
              <b>{s.season}</b>
              <span>{s.player}<small>{num(s.yards)} yards, {s.tds} TDs</small></span>
              {s.awards.includes("MVP") && <em>MVP!</em>}
              <svg viewBox="0 0 300 7" preserveAspectRatio="none" aria-hidden>
                <path d={`M1 4Q${(s.similarity / comps[0].similarity) * 130} ${3 + wobble(k, 1)} ${(s.similarity / comps[0].similarity) * 298} 4`} />
              </svg>
            </span>
          ))}
        </span>
        <span className="foot"><b>{mvps}</b> of his 10 closest matches won MVP</span>
      </span>
      <span className="face front" ref={front}>
        <svg viewBox="0 0 400 540" preserveAspectRatio="xMidYMid slice" aria-hidden><path d={PLAYS[place % PLAYS.length]} /><path d={defense} /></svg>
        <img src={headshot(c.headshot_url, 640)} alt="" loading="lazy" decoding="async" />
        <span className="plate">
          <span>
            <strong>{c.name}</strong>
            <small>{c.position}, {c.team} ({c.team_record})</small>
            <small>{num(yards)} yards, {c.stats.total_tds} TDs</small>
          </span>
          <b>{pct(c.mvp_prob)}</b>
        </span>
      </span>
      <span className="eraser" ref={eraser} />
    </button>
  );
});
