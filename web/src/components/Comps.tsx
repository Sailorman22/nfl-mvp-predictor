import { useState } from "react";
import type { DashboardData } from "../types";
import { num, pct, statLines } from "../lib/format";
import { rankBy } from "../lib/model";
import { PosBadge, Section } from "./ui";
import { PlayerAvatar } from "./PlayerAvatar";

export function Comps({ data }: { data: DashboardData }) {
  const [count, setCount] = useState(6);
  const top = rankBy(data.candidates, "aware").filter((c) => c.historical_comps.length > 0);
  const shown = top.slice(0, count);

  return (
    <Section
      id="comps"
      eyebrow="Historical comps · 1999–2025"
      title="Who does each season look like?"
      lede="Nearest-neighbor matches on standardized production, efficiency and team-success features. ★ marks seasons that won AP MVP."
    >
      <div className="comps-grid">
        {shown.map((c) => {
          const isJsn = c.name === data.jsn_path.player_name;
          const wins = c.historical_comps.filter((h) => h.won_mvp).length;
          return (
            <article key={c.name} className={`comp-card ${isJsn ? "is-jsn" : ""}`}>
              <header className="comp-card-head">
                <PlayerAvatar name={c.name} team={c.team} src={c.headshot_url} size={56} className="comp-avatar" />
                <div className="comp-card-id">
                  <h3>{c.name}</h3>
                  <div className="player-meta">
                    <PosBadge pos={c.position} /> {c.team} · {c.team_record} · {pct(c.mvp_prob)} MVP
                  </div>
                </div>
                <div className={`comp-verdict ${wins === 0 ? "none" : wins === c.historical_comps.length ? "all" : "some"}`}>
                  <b>{wins}/{c.historical_comps.length}</b>
                  <span>comps won MVP</span>
                </div>
              </header>
              <div className="comp-now">
                {statLines(c).slice(0, 4).map((s) => (
                  <div key={s.label} className="mini-stat">
                    <span className="mini-val">{s.value}</span>
                    <span className="mini-lbl">{s.label}</span>
                  </div>
                ))}
              </div>
              <ol className="comp-list">
                {c.historical_comps.map((h) => (
                  <li key={h.label} className={h.won_mvp ? "won" : ""}>
                    <div className="comp-line">
                      <span className="comp-name">
                        {h.player} <span className="comp-season">{h.season} {h.team}</span>
                      </span>
                      <span className={`comp-outcome ${h.won_mvp ? "won" : ""}`}>
                        {h.won_mvp ? "★ MVP" : "No MVP"}
                        {h.vote_share !== null && h.vote_share !== undefined && (
                          <span className="vs"> · {Math.round(h.vote_share * 100)}% votes</span>
                        )}
                      </span>
                    </div>
                    <div className="sim">
                      <span className="sim-track">
                        <span className="sim-fill" style={{ width: `${h.similarity * 100}%` }} />
                      </span>
                      <span className="sim-val num">{num(h.similarity * 100)}%</span>
                    </div>
                  </li>
                ))}
              </ol>
              {isJsn && (
                <p className="comp-note">
                  Every elite WR comp — including the record holder — finished without an MVP. JSN's closest
                  analogs are OPOY seasons, not MVP seasons.
                </p>
              )}
            </article>
          );
        })}
      </div>
      {top.length > count && (
        <button type="button" className="btn-ghost" onClick={() => setCount(top.length)}>
          Show all {top.length} candidates
        </button>
      )}
    </Section>
  );
}
