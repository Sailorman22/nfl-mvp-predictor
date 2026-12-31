import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { pathToFirst, type Path } from "../lib/engine";
import { headshot, lastName, list, num, pct, plural } from "../lib/format";
import { teamColors, teamInk } from "../lib/teams";
import type { Dashboard, SimPlayer } from "../types";

/** The reveal: real simulated finishes play on the field while the full tally counts up, then the winner runs it in. */
export function FinalCall({ data, motion, onSample, onWinner }: {
  data: Dashboard;
  motion: boolean;
  onSample: (chances: Record<string, number> | null) => void;
  onWinner: (name: string | null, colors: string[]) => void;
}) {
  const call = data.final_call;
  const [stage, setStage] = useState<"idle" | "rolling" | "done">("idle");
  const [turn, setTurn] = useState(0);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const winner = data.candidates.find((c) => c.name === call.winner)!;
  const top = call.candidates[0];
  const right = data.backtest;
  const steps = call.samples.length;
  const sample = call.samples[Math.min(turn, steps - 1)];
  const people = new Map(data.simulator.players.map((p) => [p.name, p]));
  // Everybody who won at least one simulated finish, however rare.
  const tally = call.candidates.filter((c) => c.leads > 0 && people.has(c.name)).slice(0, 6);
  const progress = stage === "done" ? 1 : (turn + 1) / (steps + 1);

  function finish() {
    onSample(null);
    setStage("done");
    const { primary, secondary } = teamColors(winner.team);
    onWinner(winner.name, [primary, secondary, "#ffd21f", "#ffffff"]);
  }
  function roll() {
    onWinner(null, []);
    if (!motion) return finish();
    setStage("rolling");
    const step = (n: number) => {
      if (n >= steps) return finish();
      setTurn(n);
      onSample(call.samples[n].chances);
      // Linger when somebody other than the front-runners steals one.
      const rare = !call.candidates.slice(0, 2).some((c) => c.name === call.samples[n].winner);
      timer.current = window.setTimeout(() => step(n + 1), rare ? 620 : 170);
    };
    step(0);
  }

  return (
    <div className="call">
      <h2>OK, so who <span className="hot">actually</span> wins?</h2>
      {stage === "idle" && (
        <>
          <p className="sub">Enough hedging. The model played out the rest of the season {num(call.simulations)} times, and it's ready to name a name.</p>
          <button className="btn big" onClick={roll}>Make the call</button>
        </>
      )}
      {stage === "rolling" && (
        <div className="reveal is-rolling" style={{ "--ink": teamInk(people.get(sample.winner)!.team) } as CSSProperties}>
          <strong>{lastName(sample.winner)}</strong>
          <p>wins finish No. {num(sample.finish)}</p>
        </div>
      )}
      {stage === "done" && (
        <div className="reveal is-done" style={{ "--ink": teamInk(winner.team) } as CSSProperties} aria-live="polite">
          <strong>{winner.name}</strong>
          <p>On top in <b>{Math.round(top.lead_share * 100)}%</b> of {num(call.simulations)} finishes. That's your MVP.</p>
        </div>
      )}
      {stage !== "idle" && (
        <ol className="tally" aria-label="Simulated finishes won">
          {tally.map((c) => (
            <li key={c.name} className={stage === "rolling" && c.name === sample.winner ? "is-up" : ""}
              style={{ "--ink": teamInk(people.get(c.name)!.team), "--w": (c.leads * progress) / top.leads } as CSSProperties}>
              <span>{lastName(c.name)}</span><i /><b>{num(c.leads * progress)}</b>
            </li>
          ))}
        </ol>
      )}
      {stage === "done" && (
        <>
          <p className="fine">
            {top.market_prob !== null && <>Betting markets give him {Math.round(top.market_prob * 100)}%, but the model never got to peek. </>}
            Its top pick has been right in {right.top1_correct} of the last {right.seasons_tested} seasons, so no parade just yet.
          </p>
          <button className="btn ghost" onClick={roll}>Run it back</button>
        </>
      )}
    </div>
  );
}

function story(p: SimPlayer, path: Path, teams: Map<string, string>) {
  const left = Math.max(1, p.games_left);
  const yards = Math.round((path.line.yards - p.yards) / left);
  const tds = path.line.tds - p.tds;
  const wins = `${p.team} winning out`;
  const does = yards >= p.best_yards * 0.99 && yards <= p.best_yards
    ? <>Match his best game of the year <b>every week</b> ({yards} yards), with <b>{plural(tds, "touchdown")}</b>, no turnovers and {wins}.</>
    : <><b>{yards} yards a game</b>, <b>{plural(tds, "touchdown")}</b>, no turnovers and {wins}.</>;
  const mates = path.goQuiet.filter((n) => teams.get(n) === p.team);
  const both = path.goQuiet.filter((n) => path.loseOut.includes(n));
  const has = (names: string[]) => (names.length > 1 ? "have" : "has");
  const help = [
    path.loseOut.length > 0 && `${list(path.loseOut.map(lastName))} ${has(path.loseOut)} to lose out${both.length > 0 ? " and go quiet" : ""}.`,
    mates.length > 0 && `${list(mates.map(lastName))}, his own teammate, has to go quiet in those wins.`,
  ].filter(Boolean).join(" ") || "No help needed from anyone.";
  return <>{does} {help}</>;
}

const VERDICT = { reach: "Could happen", long: "Long shot", miracle: "Needs a miracle", none: "Not this year", ahead: "" };
/** Needing rivals to collapse is a long shot, even when his own numbers are realistic. */
const verdict = (path: Path) => (path.level === "reach" && path.loseOut.length + path.goQuiet.length > 0 ? "long" : path.level);

export function Paths({ data }: { data: Dashboard }) {
  const sim = data.simulator;
  const rows = useMemo(
    () => sim.players.map((p) => ({ p, path: pathToFirst(sim, p.name) })).filter((r) => r.path.level !== "ahead"),
    [sim],
  );
  const teams = new Map(sim.players.map((p) => [p.name, p.team]));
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
            <p>{path.level === "none" ? "We tried record-breaking games, wins and collapses by everyone above him. Still no." : story(p, path, teams)}</p>
            <em>{VERDICT[verdict(path)]}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}
