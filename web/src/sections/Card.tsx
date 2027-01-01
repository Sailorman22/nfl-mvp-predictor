import { memo, useState, type CSSProperties } from "react";
import { cross, wobble } from "../board/ink";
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

/** A card held up by a magnet. Pick it and it flips around the magnet to show similar seasons. */
export const Card = memo(function Card({ c, place }: { c: Candidate; place: number }) {
  const [open, setOpen] = useState(false);
  const comps = c.historical_comps;
  const mvps = comps.filter((s) => s.awards.includes("MVP")).length;
  const yards = c.position === "WR" || c.position === "TE" ? c.stats.receiving_yards
    : c.stats.passing_yards + c.stats.rushing_yards + c.stats.receiving_yards;
  const defense = DEFENSE.map(([x, y], k) => cross(x + place * 9, y - place * 14, 11, k + place)).join("");
  return (
    <button className={`card ${open ? "is-open" : ""}`} aria-pressed={open} onClick={() => setOpen(!open)} style={{ "--c": teamColors(c.team).primary } as CSSProperties}
      aria-label={open ? `Seasons like ${c.name}'s: ${comps.slice(0, 5).map((s) => `${s.player} ${s.season}`).join(", ")}. Show his card again.`
        : `${c.name}, ${pct(c.mvp_prob_with_execs)} chance. Show similar seasons.`}>
      <span className="leaf">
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
      <span className="face front">
        <svg viewBox="0 0 400 540" preserveAspectRatio="xMidYMid slice" aria-hidden><path d={PLAYS[place % PLAYS.length]} /><path d={defense} /></svg>
        <img src={headshot(c.headshot_url, 640)} alt="" loading="lazy" decoding="async" />
        <span className="plate">
          <span>
            <strong>{c.name}</strong>
            <small>{c.position}, {c.team} ({c.team_record})</small>
            <small>{num(yards)} yards, {c.stats.total_tds} TDs</small>
          </span>
          <b>{pct(c.mvp_prob_with_execs)}</b>
        </span>
      </span>
      </span>
    </button>
  );
});
