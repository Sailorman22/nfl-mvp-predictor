import { useMemo, useState, type CSSProperties } from "react";
import { collapsePath, gamesFor, odds, onPace, pathToFirst, rankOf, standing, winnerOf, type Line, type Season } from "../lib/engine";
import { headshot, lastName, num, pct } from "../lib/format";
import { teamColors, teamInk } from "../lib/teams";
import type { Mode, Simulator as Sim } from "../types";

interface Props {
  sim: Sim;
  mode: Mode;
  season: Season;
  onChange: (season: Season) => void;
  onReset: () => void;
}

function Dial({ id, label, value, min, max, pace, onInput }: {
  id: string; label: string; value: number; min: number; max: number; pace?: number; onInput: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.round(Math.min(max, Math.max(min, n)));
  const commit = () => {
    if (draft !== null && draft.trim() !== "" && Number.isFinite(Number(draft))) onInput(clamp(Number(draft)));
    setDraft(null);
  };
  const at = (n: number) => `${((n - min) / Math.max(1, max - min)) * 100}%`;
  return (
    <div className="dial">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" inputMode="numeric" value={draft ?? value} onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && n >= min && n <= max) onInput(Math.round(n));
      }} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      <div className="track" style={{ "--fill": at(value), "--pace": pace === undefined ? "0%" : at(pace) } as CSSProperties}>
        <input type="range" aria-label={label} min={min} max={max} value={value} onChange={(e) => onInput(Number(e.target.value))} />
        {pace !== undefined && <span className="pace" aria-hidden />}
      </div>
    </div>
  );
}

const SEED_OUT = 8;
const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n] ?? "th"}`;

export function Simulator({ sim, mode, season, onChange, onReset }: Props) {
  const [selected, setSelected] = useState(() => Math.max(0, sim.players.findIndex((p) => p.name === "Jaxon Smith-Njigba")));
  const p = sim.players[selected];
  const all = useMemo(() => odds(sim, season, mode), [sim, season, mode]);
  const start = useMemo(() => odds(sim, { lines: {}, picks: {} }, mode), [sim, mode]);
  const path = useMemo(() => pathToFirst(sim, p.name, mode), [sim, p.name, mode]);
  const fall = useMemo(() => collapsePath(sim, p.name, mode), [sim, p.name, mode]);
  const line = season.lines[p.name] ?? onPace(p);
  const pace = onPace(p);
  const table = standing(sim, season, p.team);
  const games = gamesFor(sim, p.team);
  const rank = rankOf(all, p.name);
  const swing = all[p.name] - start[p.name];
  const set = (change: Partial<Line>) => onChange({ ...season, lines: { ...season.lines, [p.name]: { ...line, ...change } } });
  const touched = Object.keys(season.lines).length + Object.keys(season.picks).length > 0;

  return (
    <div className="sim">
      <div className="panel" style={{ "--ink": teamInk(p.team) } as CSSProperties}>
        <div className="picker" role="group" aria-label="Choose a player">
          {sim.players.map((q, i) => (
            <button key={q.name} aria-pressed={i === selected} aria-label={q.name} title={q.name}
              className={season.lines[q.name] ? "is-edited" : ""}
              style={{ "--c1": teamColors(q.team).primary, "--ink": teamInk(q.team) } as CSSProperties} onClick={() => setSelected(i)}>
              <img src={headshot(q.headshot_url, 160)} alt="" />
            </button>
          ))}
        </div>
        <div className="sim-head" aria-live="polite">
          <div>
            <h3>{p.name}</h3>
            <p>{rank === 1 ? "Leading the whole race" : `#${rank} in the race`}{Math.abs(swing) >= 0.001 && (
              <>, <span className={swing > 0 ? "up" : "down"}>{swing > 0 ? "up" : "down"} {(Math.abs(swing) * 100).toFixed(1)} points</span></>
            )}</p>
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
                <button key={team} aria-pressed={winner === team} style={{ "--ink": teamInk(team) } as CSSProperties}
                  onClick={() => onChange({ ...season, picks: { ...season.picks, [g.id]: team } })}>
                  {i === 1 && <i>at</i>}{team}{winner === team ? " wins" : ""}
                </button>
              ))}
            </div>
          );
        })}
        {games.length > 0 && (
          <p className="seed">{p.team} finishes {table.wins}-{table.losses}{table.ties ? `-${table.ties}` : ""}, {table.seed === SEED_OUT ? "outside the playoffs" : `${ordinal(table.seed)} seed`}.</p>
        )}
        <div className="sim-actions">
          {path.level !== "ahead" && path.level !== "none" && (
            <button className="btn" onClick={() => onChange(path.season)}>Show me how {lastName(p.name)} wins</button>
          )}
          {fall && <button className="btn ghost" onClick={() => onChange(fall.season)}>Show the collapse</button>}
          {touched && <button className="btn ghost" onClick={onReset}>Start over</button>}
        </div>
        {path.level === "none" && !fall && <p className="seed">We tried everything the rules allow. {lastName(p.name)} can't get to first.</p>}
      </div>
      <ol className="board" aria-label="Live standings">
        {[...sim.players].sort((a, b) => all[b.name] - all[a.name]).map((q) => (
          <li key={q.name} className={q === p ? "is-on" : ""} style={{ "--ink": teamInk(q.team), "--w": all[q.name] } as CSSProperties}>
            <button onClick={() => setSelected(sim.players.indexOf(q))}>
              <span>{rankOf(all, q.name)}</span>{lastName(q.name)}<b>{pct(all[q.name])}</b>
            </button>
          </li>
        ))}
      </ol>
      <p className="sim-note">{mode === "blind" && <b>Position bias is still off. </b>}Yellow ticks mark his current pace, and sliders stop at the NFL single-game record: {num(p.max_yards / Math.max(1, p.games_left))} yards a week.</p>
    </div>
  );
}
