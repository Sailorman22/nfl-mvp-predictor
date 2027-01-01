import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Board, BoardOptions } from "../board/board";
import type { Runner } from "../board/formation";
import { animate, ease } from "../board/ink";
import { PlayBoard } from "../board/PlayBoard";
import { Disc } from "../components";
import { collapsePath, pathToFirst, type Collapse, type Path } from "../lib/engine";
import { lastName, list, num, pct, plural } from "../lib/format";
import { whenIdle } from "../lib/motion";
import type { Dashboard, SimPlayer } from "../types";

/** Every simulated finish is drawn along its winner's route, so the favorites' routes fill with ink. */
export const FinalCall = memo(function FinalCall({ data, runners, motion }: { data: Dashboard; runners: Runner[]; motion: boolean }) {
  const call = data.final_call;
  const [stage, setStage] = useState<"idle" | "rolling" | "done">("idle");
  const board = useRef<Board | null>(null);
  const ready = useCallback((b: Board | null) => void (board.current = b), []);
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);

  const shares = useMemo(() => {
    const leads = new Map(call.candidates.map((c) => [c.name, c.lead_share * 100]));
    return Object.fromEntries(runners.map((r) => [r.name, leads.get(r.name) ?? 0]));
  }, [call, runners]);
  const nothing = useMemo(() => Object.fromEntries(runners.map((r) => [r.name, 0])), [runners]);
  const options = useMemo<BoardOptions>(() => ({
    top: 0.2, foot: 0.12, strokes: 420, yards: Math.max(30, Math.max(...Object.values(shares)) * 1.05),
    label: (share) => num((share / 100) * call.simulations),
  }), [call, shares]);

  const [top, next] = call.candidates;
  const close = top.lead_share - next.lead_share < 0.05;
  const right = data.poll_test;
  const chance = new Map(data.candidates.map((c) => [c.name, c.mvp_prob_with_execs]));

  function finish() {
    setStage("done");
    board.current?.move(shares, 0);
    board.current?.circle(top.name, motion ? 700 : 0);
  }
  function play() {
    stop.current();
    board.current?.circle(null, 0);
    if (!motion) return finish();
    setStage("rolling");
    stop.current = animate(3400, (t) => {
      // A few finishes trickle in first, then they pour.
      const e = 0.5 * t * t + 0.5 * ease(t);
      board.current?.move(Object.fromEntries(Object.entries(shares).map(([name, s]) => [name, s * e])), 0);
    }, finish);
  }

  return (
    <section id="call">
      <div className="copy">
        <div aria-live="polite">
          <h2>{stage === "idle" ? "So who actually wins?" : stage === "rolling" ? "Playing it out" : close ? `${top.name}, by a nose` : `${top.name} wins it`}</h2>
          {stage === "done" ? (
            <p>He ends up the favorite in <b>{num(top.leads)}</b> of {num(call.simulations)} finishes. {next.name} does in {num(next.leads)}.</p>
          ) : <p>We played out the rest of the season {num(call.simulations)} times. Each finish mixes its stats with the league's consensus, and leaves a stroke along its winner's route.</p>}
          {stage === "done" && <p className="fine">That counts how often he ends up the favorite. It isn't his chance of winning MVP, which is {pct(chance.get(top.name)!)}.{top.market_prob !== null && ` Betting markets give him ${Math.round(top.market_prob * 100)}%, but we never let those in.`} This mix has been right in {right.mixed_correct} of the {right.seasons.length} past seasons we could check, so no parade just yet.</p>}
        </div>
        <button className="go" onClick={play} disabled={stage === "rolling"}>{stage === "done" ? "Play them again" : "Play the finishes"}</button>
      </div>
      <PlayBoard runners={runners} start={nothing} options={options} onReady={ready} />
    </section>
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

const VERDICT = { reach: "could happen", long: "long shot", miracle: "needs a miracle", none: "not this year", chaos: "total chaos only", ahead: "" };
/** Needing rivals to collapse is a long shot, even when his own numbers are realistic. */
const verdict = (path: Path, fall: Collapse | null) =>
  path.level === "reach" && path.loseOut.length + path.goQuiet.length > 0 ? "long"
    : path.level === "none" && fall ? "chaos" : path.level;

export const Paths = memo(function Paths({ data }: { data: Dashboard }) {
  const sim = data.simulator;
  const chance = new Map(data.candidates.map((c) => [c.name, c.mvp_prob_with_execs]));
  const order = [...sim.players].sort((a, b) => chance.get(b.name)! - chance.get(a.name)!);
  const rows = order.slice(1);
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
    <section id="paths" className="pane">
      <div className="wrap">
        <h2>What everyone else needs</h2>
        <p>Two ways to steal it: take it, or have the men ahead collapse. A collapse means losing out with less than half the usual yards, no touchdowns and a pile of turnovers.</p>
        <ul className="paths">
          {rows.map((p, i) => {
            const { path, fall } = found[p.name] ?? { path: null, fall: null };
            const level = path ? verdict(path, fall) : "ahead";
            return (
              <li key={p.name} className={open === p.name ? "is-open" : ""}>
                <button className="path-head" aria-expanded={open === p.name} onClick={() => setOpen(open === p.name ? "" : p.name)}>
                  <Disc player={p} />
                  <span><strong className="h3">{p.name}</strong><small>{pct(chance.get(p.name)!)} today</small></span>
                  <em className={level === "reach" || level === "long" ? "" : "no"}>{VERDICT[level]}</em>
                </button>
                {path && (
                  <div className="ways">
                    <p>{path.level === "none" ? "Not happening on his own. We tried record games and rivals losing out, and he still came up short." : story(p, path, teams)}</p>
                    {fall && <p>{disaster(p, fall, i + 1)}</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
});
