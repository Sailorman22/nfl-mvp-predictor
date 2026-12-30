import { Fragment, useMemo, useState } from "react";
import type { Candidate, DashboardData, ModelMode } from "../types";
import { headlineStats, num, ordinal, pct, statLines } from "../lib/format";
import { rankBy } from "../lib/model";
import { ModeToggle, NarrativePill, PosBadge, ProbBar, Section } from "./ui";
import { PlayerAvatar } from "./PlayerAvatar";
import { Podium } from "./Podium";

const PODIUM_SIZE = 3;

const TOP_N_OPTIONS = [5, 10] as const;

export function Rankings({ data }: { data: DashboardData }) {
  const [mode, setMode] = useState<ModelMode>("aware");
  const [topN, setTopN] = useState<number>(10);
  const [open, setOpen] = useState<string | null>(null);

  const ranked = useMemo(() => rankBy(data.candidates, mode).slice(0, topN), [data.candidates, mode, topN]);
  const rest = ranked.slice(PODIUM_SIZE);
  const key = mode === "aware" ? "mvp_prob" : "mvp_prob_position_blind";
  const max = Math.max(...ranked.map((c) => Math.max(c[key], c.market_implied_prob ?? 0)), 0.01);
  const awareRanks = useMemo(
    () => new Map(rankBy(data.candidates, "aware").map((c, i) => [c.name, i + 1])),
    [data.candidates],
  );

  return (
    <Section
      id="rankings"
      eyebrow={`Top ${topN} · ${data.meta.season} MVP race`}
      title="MVP Probability Rankings"
      lede={
        <>
          The top three take the podium; below, model probability (bar) vs. betting market
          (<span className="market-tick-inline" aria-hidden /> tick). Flip to <b>Position-Blind</b> to see the race
          if voters judged production alone.
        </>
      }
      actions={
        <div className="toolbar">
          <ModeToggle mode={mode} onChange={setMode} />
          <div className="segmented segmented--compact" role="radiogroup" aria-label="Number of candidates">
            {TOP_N_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={topN === n}
                className={`segmented-btn ${topN === n ? "is-active" : ""}`}
                onClick={() => setTopN(n)}
              >
                Top {n}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <Podium
        top={ranked.slice(0, PODIUM_SIZE)}
        mode={mode}
        jsnName={data.jsn_path.player_name}
        awareRanks={awareRanks}
      />

      {rest.length > 0 && (
        <p className="board-caption">
          The chase pack · #{PODIUM_SIZE + 1}–{ranked.length}
        </p>
      )}
      {rest.length > 0 && (
      <div className="board" aria-label={`MVP rankings ${PODIUM_SIZE + 1} through ${ranked.length}`}>
        <div className="board-row board-head" aria-hidden>
          <span>#</span>
          <span>Player</span>
          <span>MVP probability</span>
          <span className="num">Market</span>
          <span>Narrative</span>
          <span className="num">EPA</span>
          <span className="num">TD</span>
          <span className="num">Yds</span>
          <span>Wks 17–18</span>
        </div>
        {rest.map((c, j) => {
          const i = j + PODIUM_SIZE;
          const isJsn = c.name === data.jsn_path.player_name;
          const delta = (awareRanks.get(c.name) ?? i + 1) - (i + 1);
          return (
            <Fragment key={c.player_id || c.name}>
              <Row
                c={c}
                rank={i + 1}
                rankDelta={mode === "blind" ? delta : 0}
                mode={mode}
                max={max}
                isJsn={isJsn}
                expanded={open === c.name}
                onToggle={() => setOpen(open === c.name ? null : c.name)}
              />
            </Fragment>
          );
        })}
      </div>
      )}
      <p className="footnote">
        Probabilities blend a softmax over the regularized logistic model ({Math.round(
          (1 - data.jsn_path.interactive_model.narrative_weight - data.jsn_path.interactive_model.market_weight) * 100,
        )}%), narrative share ({Math.round(data.jsn_path.interactive_model.narrative_weight * 100)}%) and market
        ({Math.round(data.jsn_path.interactive_model.market_weight * 100)}%). Click a row for details.
      </p>
    </Section>
  );
}

function Row({
  c, rank, rankDelta, mode, max, isJsn, expanded, onToggle,
}: {
  c: Candidate;
  rank: number;
  rankDelta: number;
  mode: ModelMode;
  max: number;
  isJsn: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const p = mode === "aware" ? c.mvp_prob : c.mvp_prob_position_blind;
  const other = mode === "aware" ? c.mvp_prob_position_blind : c.mvp_prob;
  const hs = headlineStats(c);
  const comp = c.historical_comps[0];
  return (
    <div className={`board-item ${isJsn ? "is-jsn" : ""} ${expanded ? "is-open" : ""}`}>
      <button type="button" className="board-row" aria-expanded={expanded} onClick={onToggle}>
        <span className="cell-rank">
          <span className="rank-num">{rank}</span>
          {rankDelta !== 0 && (
            <span className={`rank-delta ${rankDelta > 0 ? "up" : "down"}`} title="vs. position-aware rank">
              {rankDelta > 0 ? "▲" : "▼"}
              {Math.abs(rankDelta)}
            </span>
          )}
        </span>
        <span className="cell-player">
          <PlayerAvatar name={c.name} team={c.team} src={c.headshot_url} size={44} className="player-avatar" />
          <span className="cell-player-text">
          <span className="player-name">
            {c.name} {isJsn && <span className="tag-jsn">Focus</span>}
          </span>
          <span className="player-meta">
            <PosBadge pos={c.position} /> {c.team} · {c.team_record}
            {c.playoff_seed ? ` · ${ordinal(c.playoff_seed)} seed` : ""}
          </span>
          {comp && (
            <span className="comp-badge" title={`Similarity ${(comp.similarity * 100).toFixed(0)}%`}>
              Looks like {comp.player} {comp.season}
              {comp.won_mvp ? " ★" : ""}
            </span>
          )}
          </span>
        </span>
        <span className="cell-prob">
          <span className="prob-val">{pct(p)}</span>
          <ProbBar
            value={p}
            max={max}
            mode={mode}
            ghost={c.market_implied_prob}
            label={`${c.name}: model ${pct(p)}, market ${pct(c.market_implied_prob)}`}
          />
          <span className="prob-alt">
            {mode === "aware" ? "Blind" : "Aware"} {pct(other)}
          </span>
        </span>
        <span className="cell-market num">
          <span className="odds">{c.market_odds_american ?? "—"}</span>
          <span className="sub">{pct(c.market_implied_prob)}</span>
        </span>
        <span className="cell-narr">
          <NarrativePill score={c.narrative_score} />
        </span>
        <span className="cell-stat num" data-label="EPA">{c.stats.total_epa.toFixed(1)}</span>
        <span className="cell-stat num" data-label="TD">{num(hs.tds)}</span>
        <span className="cell-stat num" data-label={hs.yardsLabel}>{num(hs.yards)}</span>
        <span className="cell-sched">
          {c.remaining_schedule.map((g) => (
            <span key={g} className="game">{g.replace(/^Week\s*/i, "W")}</span>
          ))}
        </span>
      </button>
      {expanded && (
        <div className="board-detail">
          <div className="detail-stats">
            {statLines(c).map((s) => (
              <div key={s.label} className="mini-stat">
                <span className="mini-val">{s.value}</span>
                <span className="mini-lbl">{s.label}</span>
              </div>
            ))}
            <div className="mini-stat">
              <span className="mini-val">{c.model_score.toFixed(2)}</span>
              <span className="mini-lbl">Model logit</span>
            </div>
          </div>
          {c.narrative_summary && (
            <p className="detail-narr">
              <span className="detail-k">Narrative</span> {c.narrative_summary}
            </p>
          )}
          {c.historical_comps.length > 0 && (
            <p className="detail-comps">
              <span className="detail-k">Comps</span>
              {c.historical_comps.map((h) => (
                <span key={h.label} className={`comp-badge ${h.won_mvp ? "won" : ""}`}>
                  {h.label} · {(h.similarity * 100).toFixed(0)}%{h.won_mvp ? " ★ MVP" : ""}
                </span>
              ))}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
