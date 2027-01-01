import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Board, BoardOptions } from "../board/board";
import type { Runner } from "../board/formation";
import { percents, PlayBoard, useMoves } from "../board/PlayBoard";
import { Disc } from "../components";
import { collapsePath, gamesFor, odds, onPace, pathToFirst, rankOf, standing, UNTOUCHED, winnerOf, type Line, type Season } from "../lib/engine";
import { lastName, num, ordinal, pct } from "../lib/format";
import type { Mode, Simulator as Sim } from "../types";

const OPTIONS: BoardOptions = { top: 0.18, foot: 0.12, yards: 34 };
const SEED_OUT = 8;

function Dial({ id, label, value, min, max, pace, onInput }: {
  id: string; label: string; value: number; min: number; max: number; pace: number; onInput: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== "" && Number.isFinite(Number(draft))) onInput(Math.round(Math.min(max, Math.max(min, Number(draft)))));
    setDraft(null);
  };
  const at = (n: number) => `${((n - min) / Math.max(1, max - min)) * 100}%`;
  return (
    <div className="dial" style={{ "--fill": at(value), "--pace": at(pace) } as CSSProperties}>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" inputMode="numeric" value={draft ?? value} onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && n >= min && n <= max) onInput(Math.round(n));
      }} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      <div className="track">
        <input type="range" aria-label={label} min={min} max={max} value={value} onChange={(e) => onInput(Number(e.target.value))} />
      </div>
    </div>
  );
}

export function Simulator({ sim, runners, mode, focus, motion }: { sim: Sim; runners: Runner[]; mode: Mode; focus: string; motion: boolean }) {
  const [season, setSeason] = useState<Season>(UNTOUCHED);
  const [selected, setSelected] = useState(() => Math.max(0, sim.players.findIndex((p) => p.name === focus)));
  const [slow, setSlow] = useState(false);
  const p = sim.players[selected];
  const all = useMemo(() => odds(sim, season, mode), [sim, season, mode]);
  const start = useMemo(() => odds(sim, UNTOUCHED, mode), [sim, mode]);
  const path = useMemo(() => pathToFirst(sim, p.name, mode), [sim, p.name, mode]);
  const fall = useMemo(() => collapsePath(sim, p.name, mode), [sim, p.name, mode]);
  const values = useMemo(() => percents(all), [all]);
  const board = useRef<Board | null>(null);
  const ready = useCallback((b: Board | null) => void (board.current = b), []);
  useMoves(board, values, !motion ? 0 : slow ? 1000 : 380);
  useEffect(() => setSlow(false), [season]);

  const line = season.lines[p.name] ?? onPace(p);
  const pace = onPace(p);
  const table = standing(sim, season, p.team);
  const games = gamesFor(sim, p.team);
  const rank = rankOf(all, p.name);
  const swing = (all[p.name] - start[p.name]) * 100;
  const set = (change: Partial<Line>) => setSeason({ ...season, lines: { ...season.lines, [p.name]: { ...line, ...change } } });
  const jump = (next: Season) => {
    setSlow(true);
    setSeason(next);
  };
  const touched = Object.keys(season.lines).length + Object.keys(season.picks).length > 0;

  return (
    <section id="sim">
      <div className="panel">
        <h2>Rewrite the season</h2>
        <div className="picker" role="group" aria-label="Choose a player">
          {sim.players.map((q, i) => (
            <button key={q.name} aria-pressed={i === selected} aria-label={q.name} title={q.name} className={season.lines[q.name] ? "is-edited" : ""} onClick={() => setSelected(i)}><Disc player={q} /></button>
          ))}
        </div>
        <div className="who" aria-live="polite">
          <div>
            <h3>{p.name}</h3>
            <p>{rank === 1 ? "Leading the race" : `${ordinal(rank)} in the race`}{Math.abs(swing) >= 0.1 && `, ${swing > 0 ? "up" : "down"} ${Math.abs(swing).toFixed(1)} points`}</p>
          </div>
          <b>{pct(all[p.name])}</b>
        </div>
        <Dial id="dial-yards" label={p.yards_label} value={line.yards} min={p.yards} max={p.yards + p.max_yards} pace={pace.yards} onInput={(yards) => set({ yards })} />
        <Dial id="dial-tds" label="Touchdowns" value={line.tds} min={p.tds} max={p.tds + p.max_tds} pace={pace.tds} onInput={(tds) => set({ tds })} />
        <Dial id="dial-turnovers" label="Turnovers" value={line.turnovers} min={p.turnovers} max={p.turnovers + p.max_turnovers} pace={pace.turnovers} onInput={(turnovers) => set({ turnovers })} />
        <Dial id="dial-buzz" label="In MVP headlines (%)" value={Math.round(line.buzz * 100)} min={0} max={100} pace={Math.round(pace.buzz * 100)} onInput={(n) => set({ buzz: n / 100 })} />
        {games.map((g) => {
          const winner = winnerOf(sim, season, g.id);
          return (
            <div className="game" key={g.id} role="group" aria-label={`Week ${g.week}, ${g.away} at ${g.home}`}>
              <span>Week {g.week}</span>
              {[g.away, g.home].map((team, i) => (
                <button key={team} aria-pressed={winner === team} onClick={() => setSeason({ ...season, picks: { ...season.picks, [g.id]: team } })}>{i === 1 && "at "}{team}{winner === team && " wins"}</button>
              ))}
            </div>
          );
        })}
        {games.length > 0 && <p className="seed">{p.team} finishes {table.wins}-{table.losses}{table.ties ? `-${table.ties}` : ""}, {table.seed === SEED_OUT ? "outside the playoffs" : `${ordinal(table.seed)} seed`}.</p>}
        <div className="acts">
          {path.level !== "ahead" && path.level !== "none" && <button className="go" onClick={() => jump(path.season)}>Show how {lastName(p.name)} wins</button>}
          {fall && <button className="go quiet" onClick={() => jump(fall.season)}>Show the collapse</button>}
          {touched && <button className="go quiet" onClick={() => jump(UNTOUCHED)}>Start over</button>}
        </div>
        {path.level === "none" && !fall && <p className="seed">We tried everything the rules allow. {lastName(p.name)} can't get to first.</p>}
        <p className="fine">{mode === "blind" && <b>Position bias is still off. </b>}Small marks on the sliders show his current pace. They stop at the NFL single-game record: {num(p.max_yards / Math.max(1, p.games_left))} yards a week. Your changes move the stats half of his chance. The executives' half stays put.</p>
      </div>
      <PlayBoard runners={runners} start={values} options={OPTIONS} onReady={ready} />
      <ol className="sr" aria-label="Live standings">{[...sim.players].sort((a, b) => all[b.name] - all[a.name]).map((q) => <li key={q.name}>{q.name}, {pct(all[q.name])}</li>)}</ol>
    </section>
  );
}
