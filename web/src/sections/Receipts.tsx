import { useState } from "react";
import type { Dashboard } from "../types";

export function Receipts({ data }: { data: Dashboard }) {
  const { seasons, seasons_tested, top1_correct, top3_correct, forecast } = data.backtest;
  const ordered = [...seasons].sort((a, b) => a.season - b.season);
  const [open, setOpen] = useState(ordered[ordered.length - 1]);
  const weights = [...data.feature_weights].sort((a, b) => Math.abs(b.coefficient) - Math.abs(a.coefficient));
  const heaviest = Math.abs(weights[0].coefficient);
  return (
    <div className="wrap">
      <h2>Does this thing <span className="sky">actually work?</span></h2>
      <p className="sub">We made it guess every season since 1999 without showing it the answer.</p>
      <div className="scores">
        <p><b className="grass">{top1_correct}<i>/{seasons_tested}</i></b>nailed it on the first guess</p>
        <p><b className="flag">{top3_correct}<i>/{seasons_tested}</i></b>had the winner in its top three</p>
      </div>
      <div className="years" role="group" aria-label="Past seasons">
        {ordered.map((s) => (
          <button key={s.season} className={s.hit_top1 ? "hit" : s.hit_top3 ? "close" : "miss"} aria-pressed={s === open}
            aria-label={`${s.season}: ${s.hit_top1 ? "right" : s.hit_top3 ? "in the top three" : "missed"}`}
            onClick={() => setOpen(s)} onPointerEnter={() => setOpen(s)}>’{String(s.season).slice(2)}</button>
        ))}
      </div>
      <p className="year-note" aria-live="polite">
        <b>{open.season}</b> {open.hit_top1 ? <>It picked {open.predicted_mvp}. So did the voters.</>
          : <>It picked {open.predicted_mvp}. Voters went with {open.actual_mvp}, its No. {open.actual_predicted_rank}.</>}
      </p>
      <p className="fine">Then we made it harder: call each season since {forecast.first_season} knowing only the years before it, the way it has to call this one. It got {forecast.top1_correct} of {forecast.seasons_tested} right.</p>
      <div className="under">
        <details>
          <summary>What the model cares about</summary>
          <ul className="weights">
            {weights.map((w) => (
              <li key={w.feature}><span>{w.label}</span><i className={w.coefficient < 0 ? "hurts" : ""} style={{ width: `${Math.max(1, (Math.abs(w.coefficient) / heaviest) * 100)}%` }} /></li>
            ))}
          </ul>
          <p>Longer bars matter more. Blue helps a player's chances and orange hurts them. It learned all of this from who voters picked, and betting odds aren't on the list because it never sees them.</p>
        </details>
        <details>
          <summary>Where the numbers come from</summary>
          <ul className="sources">
            {data.meta.data_sources.map((s) => <li key={s.name}><b>{s.name}</b>{s.note}</li>)}
          </ul>
        </details>
      </div>
    </div>
  );
}
