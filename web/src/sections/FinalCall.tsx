import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { collapsePath, pathToFirst, type Collapse, type Path } from "../lib/engine";
import { headshot, lastName, list, num, pct, plural } from "../lib/format";
import { whenIdle } from "../lib/motion";
import { teamColors, teamInk } from "../lib/teams";
import type { Dashboard, SimPlayer } from "../types";

/** The reveal: real simulated finishes play on the field while the full tally counts up, then the winner runs it in. */
export const FinalCall = memo(function FinalCall({ data, motion, onSample, onWinner }: {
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
  // Everybody who ended up as the favorite at least once, however rarely.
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
          <p>is the favorite in finish No. {num(sample.finish)}</p>
        </div>
      )}
      {stage === "done" && (
        <div className="reveal is-done" style={{ "--ink": teamInk(winner.team) } as CSSProperties} aria-live="polite">
          <strong>{winner.name}</strong>
          <p>The favorite in <b>{Math.round(top.lead_share * 100)}%</b> of {num(call.simulations)} finishes. That's our pick.</p>
        </div>
      )}
      {stage !== "idle" && (
        <ol className="tally" aria-label="How often each player ends up as the favorite">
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
            This counts how often each player ends up as the favorite. It isn't his chance of winning MVP.
          </p>
          <p className="fine">
            {top.market_prob !== null && <>Betting markets give him {Math.round(top.market_prob * 100)}%, but the model never got to peek. </>}
            Its top pick has been right in {right.top1_correct} of the last {right.seasons_tested} seasons, so no parade just yet.
          </p>
          <button className="btn ghost" onClick={roll}>Run it back</button>
        </>
      )}
    </div>
  );
});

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
  ].filter(Boolean).join(" ");
  return <>{does} {help}</>;
}

/** The other way in: everybody ahead of him has a disaster. */
function disaster(p: SimPlayer, fall: Collapse, above: number) {
  const left = Math.max(1, p.games_left);
  const yards = Math.round((fall.line.yards - p.yards) / left);
  const tds = plural(fall.line.tds - p.tds, "touchdown");
  const names = fall.loseOut;
  const everyone = names.length + fall.teammates.length > 3 && names.length + fall.teammates.length === above;
  const who = everyone ? "Everyone above him falls apart." : names.length > 0 && `${list(names.map(lastName))} ${names.length > 1 ? "fall" : "falls"} apart.`;
  // A teammate can play terribly, but his team can't lose games this player has to win.
  const mate = fall.teammates.length > 0 && ` Teammate ${list(fall.teammates.map(lastName))} is just as bad, but ${p.team} keeps winning.`;
  const usual = fall.line.yards - p.yards <= p.pace_yards;
  return usual
    ? <>{who}{mate} Then <b>his usual {yards} yards a game</b>, {tds}, no turnovers and {p.team} winning out is enough.</>
    : <>{who}{mate} He'd still need <b>{yards} yards a game</b>, {tds}, no turnovers and {p.team} winning out.</>;
}

const VERDICT = { reach: "Could happen", long: "Long shot", miracle: "Needs a miracle", none: "Not this year", chaos: "Total chaos only", ahead: "" };
/** Needing rivals to collapse is a long shot, even when his own numbers are realistic. */
const verdict = (path: Path, fall: Collapse | null) =>
  path.level === "reach" && path.loseOut.length + path.goQuiet.length > 0 ? "long"
    : path.level === "none" && fall ? "chaos" : path.level;

export const Paths = memo(function Paths({ data }: { data: Dashboard }) {
  const sim = data.simulator;
  const chance = new Map(data.candidates.map((c) => [c.name, c.mvp_prob]));
  const rows = sim.players.filter((p) => p.name !== data.candidates[0].name);
  // Each player takes some working out, so do them one at a time in spare moments.
  const [found, setFound] = useState<Record<string, { path: Path; fall: Collapse | null }>>({});
  useEffect(() => {
    const next = rows.find((p) => !found[p.name]);
    if (!next) return;
    return whenIdle(() => setFound((f) => ({ ...f, [next.name]: { path: pathToFirst(sim, next.name), fall: collapsePath(sim, next.name) } })));
  });
  // Phones show one player's paths at a time. Wider screens always show them all.
  const [open, setOpen] = useState(rows[0]?.name ?? "");
  const teams = new Map(sim.players.map((p) => [p.name, p.team]));
  return (
    <div className="wrap">
      <h2>So you're telling me there's a <span className="grass">chance</span></h2>
      <p className="sub">Two ways everyone else can still steal it: take it, or have the guys above them collapse. A collapse means losing out with less than half the usual yards, no touchdowns and a pile of turnovers.</p>
      <ul className="paths">
        {rows.map((p, i) => {
          const { path, fall } = found[p.name] ?? { path: null, fall: null };
          return (
          <li key={p.name} className={`path is-${path ? verdict(path, fall) : "none"} ${open === p.name ? "is-open" : ""}`} style={{ "--ink": teamInk(p.team), "--c1": teamColors(p.team).primary } as CSSProperties}>
            <button className="path-head" aria-expanded={open === p.name} onClick={() => setOpen(open === p.name ? "" : p.name)}>
            <span className="path-face"><img src={headshot(p.headshot_url, 320)} alt="" loading="lazy" /></span>
            <span className="path-who"><strong>{p.name}</strong><span>{pct(chance.get(p.name)!)} today</span></span>
            </button>
            {path && <div className="ways">
              <p><strong>{path.loseOut.length + path.goQuiet.length > 0 ? "Best shot" : "Take it"}</strong><span>{path.level === "none" ? "Not happening. We tried record games and rivals losing out, and he still came up short." : story(p, path, teams)}</span></p>
              {fall && <p><strong>Collapse</strong><span>{disaster(p, fall, i + 1)}</span></p>}
            </div>}
            {path && <em>{VERDICT[verdict(path, fall)]}</em>}
          </li>
          );
        })}
      </ul>
    </div>
  );
});
