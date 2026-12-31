import { memo, useState } from "react";
import type { Dashboard } from "../types";

export const Receipts = memo(function Receipts({ data }: { data: Dashboard }) {
  const { seasons, seasons_tested, top1_correct, top3_correct, forecast } = data.backtest;
  const ordered = [...seasons].sort((a, b) => a.season - b.season);
  const [open, setOpen] = useState(ordered[ordered.length - 1]);
  // Every bar is on one scale: how far it moves a player's odds. Coefficients are per
  // standard deviation of the training data, so divide to get the effect of a full step.
  const model = data.simulator.aware;
  const step = Object.fromEntries(model.feature_names.map((n, i) => [n, model.coefficients[i] / model.feature_stds[i]]));
  const weights = [
    ...data.feature_weights
      .filter((w) => w.feature !== "is_qb" && w.feature !== "is_receiver")
      .map((w) => ({ label: w.label, effect: step[w.feature] })),
    { label: "Playing running back", effect: -step.is_qb },
    { label: "Playing receiver", effect: step.is_receiver - step.is_qb },
  ].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
  const heaviest = Math.abs(weights[0].effect);
  const share = (odds: number) => `${Math.max(1, Math.round(odds * 100))}%`;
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
              <li key={w.label}><span>{w.label}</span><i className={w.effect < 0 ? "hurts" : ""} style={{ width: `${Math.max(1, (Math.abs(w.effect) / heaviest) * 100)}%` }} /></li>
            ))}
          </ul>
          <p>Longer bars matter more. Blue helps, orange hurts. The two positions are compared with playing quarterback: with matching numbers, a running back gets about {share(data.position_bias.rb_vs_qb_odds)} of a quarterback's odds and a receiver about {share(data.position_bias.receiver_vs_qb_odds)}. The rest show what it's worth to be clearly above average. It learned all of this from who voters picked, and it never sees betting odds.</p>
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
});
