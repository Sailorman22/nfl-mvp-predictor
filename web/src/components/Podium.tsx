import type { CSSProperties } from "react";
import type { Candidate, ModelMode } from "../types";
import { ordinal, pct } from "../lib/format";
import { teamColors } from "../lib/teams";
import { NarrativePill, PosBadge } from "./ui";
import { PlayerAvatar } from "./PlayerAvatar";

const MEDALS = [
  { key: "gold", label: "1st", step: "1" },
  { key: "silver", label: "2nd", step: "2" },
  { key: "bronze", label: "3rd", step: "3" },
] as const;

/**
 * Top-3 podium: #1 tallest in the center, #2 left, #3 right. DOM order is rank
 * order (1, 2, 3) so screen readers and the stacked mobile layout read naturally;
 * CSS `order` arranges the classic 2-1-3 podium on wider screens.
 */
export function Podium({
  top, mode, jsnName, awareRanks,
}: {
  top: Candidate[];
  mode: ModelMode;
  jsnName: string;
  awareRanks: Map<string, number>;
}) {
  if (top.length === 0) return null;
  return (
    <ol className={`podium podium--${mode}`} aria-label={`Top ${top.length} MVP candidates`}>
      {top.slice(0, 3).map((c, i) => (
        <PodiumSpot
          key={c.player_id || c.name}
          c={c}
          place={i}
          mode={mode}
          isJsn={c.name === jsnName}
          rankDelta={mode === "blind" ? (awareRanks.get(c.name) ?? i + 1) - (i + 1) : 0}
        />
      ))}
    </ol>
  );
}

function PodiumSpot({
  c, place, mode, isJsn, rankDelta,
}: {
  c: Candidate;
  place: number;
  mode: ModelMode;
  isJsn: boolean;
  rankDelta: number;
}) {
  const medal = MEDALS[place];
  const p = mode === "aware" ? c.mvp_prob : c.mvp_prob_position_blind;
  const other = mode === "aware" ? c.mvp_prob_position_blind : c.mvp_prob;
  const comp = c.historical_comps[0];
  const { primary } = teamColors(c.team);
  const style = { "--spot-team": primary } as CSSProperties;

  return (
    <li className={`podium-spot podium-spot--${medal.key} ${isJsn ? "is-jsn" : ""}`} style={style}>
      <article className="podium-card" aria-label={`${ordinal(place + 1)}: ${c.name}, ${pct(p)} MVP probability`}>
        <div className="podium-card-glare" aria-hidden />
        {place === 0 && <Crown />}
        <div className="podium-medal">
          <span>{medal.label}</span>
          {rankDelta !== 0 && (
            <span className={`rank-delta ${rankDelta > 0 ? "up" : "down"}`} title="vs. position-aware rank">
              {rankDelta > 0 ? "▲" : "▼"}
              {Math.abs(rankDelta)}
            </span>
          )}
        </div>

        <div className="podium-portrait">
          <PlayerAvatar
            name={c.name}
            team={c.team}
            src={c.headshot_url}
            size={place === 0 ? 116 : 96}
            variant="portrait"
          />
        </div>

        <h3 className="podium-name">
          {c.name}
          {isJsn && <span className="tag-jsn">Focus</span>}
        </h3>
        <div className="podium-team">
          <PosBadge pos={c.position} />
          <span className="team-badge">{c.team}</span>
          <span>{c.team_record}{c.playoff_seed ? ` · ${ordinal(c.playoff_seed)} seed` : ""}</span>
        </div>

        <div className="podium-prob">
          <span className={`podium-prob-val prob-${mode}`}>{pct(p)}</span>
          <span className="podium-prob-lbl">
            {mode === "aware" ? "Position-aware" : "Position-blind"} MVP prob
          </span>
          <span className="podium-prob-alt">
            {mode === "aware" ? "Blind" : "Aware"} {pct(other)}
          </span>
        </div>

        <div className="podium-facts">
          <div className="podium-fact">
            <span className="podium-fact-k">Market</span>
            <span className="podium-fact-v">
              <b>{c.market_odds_american ?? "—"}</b> <span className="sub">{pct(c.market_implied_prob)}</span>
            </span>
          </div>
          <div className="podium-fact">
            <span className="podium-fact-k">Narrative</span>
            <NarrativePill score={c.narrative_score} />
          </div>
        </div>

        {comp && (
          <span className={`comp-badge podium-comp ${comp.won_mvp ? "won" : ""}`} title={`Similarity ${(comp.similarity * 100).toFixed(0)}%`}>
            Looks like {comp.player} {comp.season}
            {comp.won_mvp ? " ★" : ""}
          </span>
        )}
      </article>

      <div className="podium-step" aria-hidden>
        <span className="podium-step-num">{medal.step}</span>
      </div>
    </li>
  );
}

function Crown() {
  return (
    <svg className="podium-crown" viewBox="0 0 64 40" width="54" height="34" aria-hidden>
      <defs>
        <linearGradient id="crown-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe08a" />
          <stop offset="0.55" stopColor="#e8b53c" />
          <stop offset="1" stopColor="#b07d16" />
        </linearGradient>
      </defs>
      <path
        d="M6 34 L3 10 L18 21 L32 4 L46 21 L61 10 L58 34 Z"
        fill="url(#crown-gold)"
        stroke="#7a5408"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <rect x="6" y="31" width="52" height="6" rx="2" fill="#c8961f" stroke="#7a5408" strokeWidth="1.2" />
      <circle cx="32" cy="22" r="3.6" fill="#21b877" stroke="#0b5e3b" strokeWidth="1" />
      <circle cx="18" cy="26" r="2.4" fill="#21b877" stroke="#0b5e3b" strokeWidth="0.8" />
      <circle cx="46" cy="26" r="2.4" fill="#21b877" stroke="#0b5e3b" strokeWidth="0.8" />
    </svg>
  );
}
