import { useState } from "react";
import type { DashboardData, DataSource } from "../types";
import { formatDateTime, pct } from "../lib/format";
import { Section, StatTile } from "./ui";

export function Backtest({ data }: { data: DashboardData }) {
  const bt = data.backtest;
  const [open, setOpen] = useState(false);
  const chrono = [...bt.seasons].sort((a, b) => a.season - b.season);
  const misses = chrono.filter((s) => !s.hit_top1);
  const nonQbMisses = misses.filter((s) => s.actual_pos !== "QB");

  return (
    <Section
      id="backtest"
      eyebrow={`${bt.method} · ${bt.season_range}`}
      title="Does the model actually work?"
      lede={`Each season is predicted by a model trained on the other ${bt.seasons_tested - 1}, so no season ever sees its own answer.`}
    >
      <div className="tiles">
        <StatTile
          label="Top-1 accuracy"
          value={pct(bt.top1_accuracy)}
          sub={`${bt.top1_correct} of ${bt.seasons_tested} seasons picked the winner`}
          accent="aware"
        />
        <StatTile
          label="Top-3 accuracy"
          value={pct(bt.top3_accuracy)}
          sub={`${bt.top3_correct} of ${bt.seasons_tested} winners in the model's top 3`}
          accent="aware"
        />
        <StatTile label="Mean winner rank" value={bt.mean_winner_rank.toFixed(2)} sub="Average model rank of the actual MVP" />
        <StatTile label="Mean winner probability" value={pct(bt.mean_winner_prob, 0)} sub="Probability assigned to the eventual MVP" />
      </div>

      <div className="season-strip" aria-label="Season-by-season backtest outcome">
        {chrono.map((s) => {
          const cls = s.hit_top1 ? "hit" : s.hit_top3 ? "near" : "miss";
          return (
            <div
              key={s.season}
              className={`season-cell ${cls}`}
              title={`${s.season}: ${s.actual_mvp} (${s.actual_pos}) — model rank ${s.actual_predicted_rank}, predicted ${s.predicted_mvp}`}
            >
              <span className="sc-icon" aria-hidden>{s.hit_top1 ? "✓" : s.hit_top3 ? "3" : "✕"}</span>
              <span className="sc-year">'{String(s.season).slice(2)}</span>
            </div>
          );
        })}
      </div>
      <div className="strip-legend">
        <span><span className="sc-key hit">✓</span> Picked winner</span>
        <span><span className="sc-key near">3</span> Winner in top 3</span>
        <span><span className="sc-key miss">✕</span> Missed top 3</span>
        {nonQbMisses.length > 0 && (
          <span className="muted">
            {nonQbMisses.length} of {misses.length} top-1 misses were non-QB winners (
            {nonQbMisses.map((s) => s.season).join(", ")}).
          </span>
        )}
      </div>

      <div className={`collapsible ${open ? "is-open" : ""}`}>
        <button type="button" className="collapsible-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="chev" aria-hidden>▸</span> Season-by-season table ({bt.seasons.length} seasons)
        </button>
        {open && (
          <div className="table-wrap">
            <table className="bt-table">
              <thead>
                <tr>
                  <th className="num">Season</th>
                  <th>Actual MVP</th>
                  <th>Pos</th>
                  <th>Model's #1</th>
                  <th className="num">Winner rank</th>
                  <th className="num">Winner prob</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {bt.seasons.map((s) => (
                  <tr key={s.season}>
                    <td className="num">{s.season}</td>
                    <td>{s.actual_mvp}</td>
                    <td>{s.actual_pos}</td>
                    <td className={s.hit_top1 ? "" : "muted"}>{s.predicted_mvp}</td>
                    <td className="num">{s.actual_predicted_rank}</td>
                    <td className="num">{pct(s.actual_predicted_prob, 0)}</td>
                    <td>
                      <span className={`result ${s.hit_top1 ? "hit" : s.hit_top3 ? "near" : "miss"}`}>
                        {s.hit_top1 ? "✓ Top-1" : s.hit_top3 ? "Top-3" : "✕ Miss"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Section>
  );
}

const STATUS_LABEL: Record<string, string> = {
  live: "Live",
  live_fallback: "Live · fallback",
  live_snapshot: "Snapshot",
};

export function DataSources({ data }: { data: DashboardData }) {
  const m = data.meta;
  return (
    <Section
      id="sources"
      eyebrow="Data provenance"
      title="Where every number comes from"
      lede={`${m.model_name} trained on ${m.training_seasons}. Generated ${formatDateTime(m.generated_at_utc)}.`}
    >
      {m.is_example_data && (
        <div className="example-banner" role="note">
          <b>Example data.</b> {m.example_data_note ?? "This file is bootstrap data until replaced by live pipeline output."}
        </div>
      )}
      <div className="sources">
        {m.data_sources.map((s: DataSource) => (
          <div key={s.name} className={`source source-${s.status}`}>
            <div className="source-head">
              <span className={`status status-${s.status}`}>
                <span className="status-dot" aria-hidden />
                {STATUS_LABEL[s.status] ?? s.status}
              </span>
              <span className="source-date">{s.pulled_at}</span>
            </div>
            <div className="source-name">{s.name}</div>
            <div className="source-note">{s.note}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}
