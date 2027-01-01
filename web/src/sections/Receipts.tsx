import { memo, useEffect, useRef } from "react";
import { animate, check, clamp, cross, whenSeen } from "../board/ink";
import { lastName } from "../lib/format";
import type { Dashboard } from "../types";

const COUNT = ["", "", "two", "three", "four", "five", "six"];

export const Receipts = memo(function Receipts({ data, motion }: { data: Dashboard; motion: boolean }) {
  const { seasons, seasons_tested, top1_correct, top3_correct, forecast } = data.backtest;
  const ordered = [...seasons].sort((a, b) => a.season - b.season);
  const last = [...ordered].reverse().findIndex((s) => s.hit_top1);
  const years = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const marks = [...years.current!.querySelectorAll("path")];
    marks.forEach((m) => m.setAttribute("stroke-dashoffset", motion ? "1" : "0"));
    if (!motion) return;
    let stop = () => {};
    const unsee = whenSeen(years.current!, () => {
      stop = animate(1900, (t) => marks.forEach((m, i) => m.setAttribute("stroke-dashoffset", String(1 - clamp(t * (marks.length + 4) - i)))));
    });
    return () => {
      unsee();
      stop();
    };
  }, [motion]);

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
    <section id="receipts" className="pane">
      <div className="wrap">
        <h2>Does it actually work?</h2>
        <p>First the stats half. We made it call every season since 1999 without showing it the answer.</p>
        <div className="score">
          <p><b>{top1_correct}</b>of {seasons_tested} winners picked first</p>
          <p><b>{top3_correct}</b>of {seasons_tested} winners in its top three</p>
        </div>
        <ol className="years" ref={years}>
          {ordered.map((s) => (
            <li key={s.season}>
              <b>{s.season}</b>
              <svg viewBox="0 0 46 42" role="img" aria-label={s.hit_top1 ? "Right" : "Wrong"}>
                <path d={s.hit_top1 ? check(s.season) : cross(21, 21, 14, s.season)} className={s.hit_top1 ? "" : "no"} pathLength={1} strokeDasharray={1} />
              </svg>
              {lastName(s.actual_mvp)}
              {!s.hit_top1 && <span>picked {lastName(s.predicted_mvp)}</span>}
            </li>
          ))}
        </ol>
        <p className="fine">
          {last >= 2 && `It has missed the last ${COUNT[last] ?? last} in a row. `}
          Then we made it harder: call each season since {forecast.first_season} knowing only the years before it, the way it has to call this one. It got {forecast.top1_correct} of {forecast.seasons_tested} right.
        </p>
        <div className="proof">
          <h3>Then we added the league's consensus</h3>
          <p>Executives don't vote for MVP, but a survey of them comes out every year with two weeks left. We froze {data.poll_test.seasons.length} past seasons at that point and made the call both ways. We couldn't find a December survey for 2023.</p>
          <ol>
            <li className="head"><span>Season</span><span>Winner</span><span>Stats only</span><span>With consensus</span></li>
            {data.poll_test.seasons.map((s) => (
              <li key={s.season}><b>{s.season}</b><span>{lastName(s.winner)}</span>
                <i className={s.model === s.winner ? "" : "no"}>{s.model === s.winner ? "right" : lastName(s.model)}</i>
                <i className={s.mixed === s.winner ? "" : "no"}>{s.mixed === s.winner ? "right" : lastName(s.mixed)}</i></li>
            ))}
            <li className="sum"><b>Total</b><span /><i>{data.poll_test.model_correct} of {data.poll_test.seasons.length}</i><i>{data.poll_test.mixed_correct} of {data.poll_test.seasons.length}</i></li>
          </ol>
        </div>
        <div className="under">
          <details>
            <summary>What the model cares about</summary>
            <ul className="weights">
              {weights.map((w) => (
                <li key={w.label}><span>{w.label}</span><i className={w.effect < 0 ? "hurts" : ""} style={{ width: `${Math.max(1, (Math.abs(w.effect) / heaviest) * 100)}%` }} /></li>
              ))}
            </ul>
            <p>Longer bars matter more. Blue helps, red hurts. The two positions are compared with playing quarterback: with matching numbers, a running back gets about {share(data.position_bias.rb_vs_qb_odds)} of a quarterback's odds and a receiver about {share(data.position_bias.receiver_vs_qb_odds)}. The rest show what it's worth to be clearly above average. It learned all of this from who voters picked, and it never sees betting odds.</p>
          </details>
          <details>
            <summary>Where the numbers come from</summary>
            <ul className="sources">{data.meta.data_sources.map((s) => <li key={s.name}><b>{s.name}</b>{s.note}</li>)}</ul>
          </details>
        </div>
      </div>
    </section>
  );
});
