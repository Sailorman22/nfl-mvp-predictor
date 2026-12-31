import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { pathToFirst, type Path } from "../lib/engine";
import { headshot, lastName, list, num, pct, plural } from "../lib/format";
import { teamColors, teamInk } from "../lib/teams";
import type { Dashboard, SimPlayer } from "../types";

/** The reveal: a quick shuffle through the field that stops on the model's pick. */
export function FinalCall({ data, motion, onReveal }: { data: Dashboard; motion: boolean; onReveal: (colors: string[]) => void }) {
  const call = data.final_call;
  const [stage, setStage] = useState<"idle" | "rolling" | "done">("idle");
  const [shown, setShown] = useState(0);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const people = data.simulator.players;
  const winner = data.candidates.find((c) => c.name === call.winner)!;
  const top = call.candidates[0];
  const second = call.candidates[1];
  const right = data.backtest;

  function finish() {
    setStage("done");
    const { primary, secondary } = teamColors(winner.team);
    onReveal([primary, secondary, "#ffd21f", "#ffffff"]);
  }
  function roll() {
    if (!motion) return finish();
    setStage("rolling");
    let turn = 0;
    const next = () => {
      setShown(turn % people.length);
      turn++;
      if (turn > 22) finish();
      else timer.current = window.setTimeout(next, 45 + turn * turn * 0.85);
    };
    next();
  }

  const face = stage === "done" ? winner : people[shown];
  return (
    <div className="call">
      <h2>OK, so who <span className="hot">actually</span> wins?</h2>
      {stage === "idle" && (
        <>
          <p className="sub">Enough hedging. The model played out the rest of the season {num(call.simulations)} times, and it's ready to name a name.</p>
          <button className="btn big" onClick={roll}>Make the call</button>
        </>
      )}
      {stage !== "idle" && (
        <div className={`reveal is-${stage}`} style={{ "--c1": teamColors(face.team).primary, "--ink": teamInk(face.team) } as CSSProperties} aria-live={stage === "done" ? "polite" : "off"}>
          <div className="reveal-face"><img src={headshot(face.headshot_url, 640)} alt="" /></div>
          <div>
            <strong>{stage === "done" ? winner.name : lastName(face.name)}</strong>
            {stage === "done" && (
              <>
                <p>He came out on top in <b>{Math.round(top.lead_share * 100)}%</b> of {num(call.simulations)} simulated finishes. {second.name} took {Math.round(second.lead_share * 100)}%.</p>
                <p className="fine">
                  {top.market_prob !== null && <>Betting markets give him {Math.round(top.market_prob * 100)}%, but the model never got to peek. </>}
                  Its top pick has been right in {right.top1_correct} of the last {right.seasons_tested} seasons, so no parade just yet.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function story(p: SimPlayer, path: Path) {
  const left = Math.max(1, p.games_left);
  const yards = Math.round((path.line.yards - p.yards) / left);
  const tds = path.line.tds - p.tds;
  const wins = `${p.team} winning out`;
  const does = yards >= p.best_yards * 0.99 && yards <= p.best_yards
    ? <>Match his best game of the year <b>every week</b> ({yards} yards), with <b>{plural(tds, "touchdown")}</b> and {wins}.</>
    : <><b>{yards} yards a game</b>, <b>{plural(tds, "touchdown")}</b> and {wins}.</>;
  const who = list(path.rivals.map(lastName));
  const help = path.rivals.length === 0 ? "No help needed from anyone."
    : `Then ${who} ${path.rivals.length > 1 ? "have" : "has"} to lose out${path.quiet ? " and go quiet" : ""}.`;
  return <>{does} {help}</>;
}

const VERDICT = { reach: "Could happen", long: "Long shot", miracle: "Needs a miracle", none: "Not this year", ahead: "" };
/** Needing rivals to collapse is a long shot, even when his own numbers are realistic. */
const verdict = (path: Path) => (path.level === "reach" && path.rivals.length > 0 ? "long" : path.level);

export function Paths({ data }: { data: Dashboard }) {
  const sim = data.simulator;
  const rows = useMemo(
    () => sim.players.map((p) => ({ p, path: pathToFirst(sim, p.name) })).filter((r) => r.path.level !== "ahead"),
    [sim],
  );
  const chance = new Map(data.candidates.map((c) => [c.name, c.mvp_prob]));
  return (
    <div className="wrap">
      <h2>So you're telling me there's a <span className="grass">chance</span></h2>
      <p className="sub">What everyone else needs to steal it, using only finishes that can still happen.</p>
      <ul className="paths">
        {rows.map(({ p, path }) => (
          <li key={p.name} className={`path is-${verdict(path)}`} style={{ "--ink": teamInk(p.team), "--c1": teamColors(p.team).primary } as CSSProperties}>
            <div className="path-face"><img src={headshot(p.headshot_url, 320)} alt="" loading="lazy" /></div>
            <div className="path-who"><strong>{p.name}</strong><span>{pct(chance.get(p.name)!)} today</span></div>
            <p>{path.level === "none" ? "We tried record-breaking games, wins and collapses by everyone above him. Still no." : story(p, path)}</p>
            <em>{VERDICT[verdict(path)]}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}
