import { memo, useEffect, useMemo, useRef, useState } from "react";
import { animate, clamp, draw, ease, isPhone, whenSeen, wobble } from "../board/ink";
import { Disc } from "../components";
import { lastName, pct } from "../lib/format";
import { teamColors } from "../lib/teams";
import type { Candidate, Dashboard } from "../types";

const day = (iso: string) => new Date(iso.length > 10 ? iso : `${iso}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" });
const LINES = 5;
const SHOWN = 4;

/** One marker line per player, running through each crowd's ranking. */
function Bump({ players, crowds, motion }: {
  players: Candidate[];
  crowds: { title: string; score: (c: Candidate) => number; show: (v: number) => string }[];
  motion: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const columns = useMemo(() => crowds.map((c) => ({ ...c, order: [...players].sort((a, b) => c.score(b) - c.score(a)) })), [crowds, players]);
  useEffect(() => {
    const el = box.current!;
    const art = el.querySelector("svg")!;
    const lines = players.map((p) => draw("path", {
      fill: "none", stroke: teamColors(p.team).primary, "stroke-linecap": "round", pathLength: 1, "stroke-dasharray": 1, "stroke-dashoffset": motion ? 1 : 0,
    }, art));
    const place = () => {
      const phone = isPhone();
      const [w, h] = [el.clientWidth, el.clientHeight];
      const edge = phone ? 46 : 70;
      const x = (i: number) => edge + (i * (w - 2 * edge)) / (columns.length - 1);
      const y = (row: number) => (phone ? 112 : 124) + (row * (h - (phone ? 140 : 160))) / (LINES - 1);
      el.querySelectorAll<HTMLElement>("h3").forEach((t, i) => (t.style.left = `${x(i)}px`));
      players.forEach((p, k) => {
        let d = "";
        columns.forEach((c, i) => {
          const [a, b] = [x(i), y(c.order.indexOf(p))];
          el.querySelector<HTMLElement>(`[data-spot="${i}-${k}"]`)!.style.transform = `translate(${a}px,${b}px)`;
          if (!i) return void (d = `M${a} ${b}`);
          const [from, was] = [x(i - 1), y(columns[i - 1].order.indexOf(p))];
          const half = (a - from) / 2;
          d += `C${from + half} ${was + wobble(k, i) * 2} ${a - half} ${b + wobble(k, i + 2) * 2} ${a} ${b}`;
        });
        lines[k].setAttribute("d", d);
        lines[k].setAttribute("stroke-width", phone ? "4" : "6");
      });
    };
    const watch = new ResizeObserver(place);
    watch.observe(el);
    place();
    let stop = () => {};
    const unsee = motion ? whenSeen(el, () => {
      stop = animate(1700, (t) => lines.forEach((l, i) => l.setAttribute("stroke-dashoffset", String(1 - ease(clamp(t * 1.35 - i * 0.08))))));
    }) : () => {};
    return () => {
      watch.disconnect();
      unsee();
      stop();
      lines.forEach((l) => l.remove());
    };
  }, [players, columns, motion]);
  return (
    <div className="bump" ref={box}>
      <svg aria-hidden />
      {columns.map((c, i) => (
        <div key={c.title}>
          <h3>{c.title}</h3>
          <ol>
            {c.order.map((p) => (
              <li className="mag" key={p.name} data-spot={`${i}-${players.indexOf(p)}`}><Disc player={p} /><span><em>{lastName(p.name)}</em><b>{c.show(c.score(p))}</b></span></li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

export const Buzz = memo(function Buzz({ data, motion }: { data: Dashboard; motion: boolean }) {
  const { items, poll, updated, headlines } = data.buzz;
  const [all, setAll] = useState(false);
  // The five players with the most support across all three crowds.
  const talk = (c: Candidate) => c.mvp_prob_with_execs + c.buzz / 2;
  const players = useMemo(() => [...data.candidates].sort((a, b) => talk(b) - talk(a)).slice(0, LINES), [data]);
  const crowds = useMemo(() => [
    { title: "Headlines", score: (c: Candidate) => c.buzz, show: (v: number) => `${Math.round(v * 100)}%` },
    { title: "The model", score: (c: Candidate) => c.mvp_prob, show: pct },
    { title: "Team execs", score: (c: Candidate) => poll.votes[c.name] ?? 0, show: (v: number) => (v ? `${v} votes` : "no votes") },
  ], [poll]);
  const tops = crowds.map((c) => players.reduce((a, b) => (c.score(b) > c.score(a) ? b : a)));
  const different = new Set(tops).size;
  const [press, model, execs] = tops.map((c) => lastName(c.name));
  return (
    <section id="buzz" className="pane">
      <div className="wrap">
        <header>
          <h2>Three crowds, {different === 1 ? "one favorite" : different === 2 ? "two favorites" : "three favorites"}</h2>
          <p>
            Headlines lean to {press}, the model to {model} and team executives to {execs}.
            {!poll.votes[tops[1].name] && ` Not one executive polled voted for ${model}.`}
          </p>
        </header>
        <Bump players={players} crowds={crowds} motion={motion} />
        <div>
          <ul className="quotes">
            {items.slice(0, all ? undefined : SHOWN).map((i) => (
              <li key={i.text}><a href={i.url} target="_blank" rel="noopener noreferrer"><p>{i.quote ? `“${i.text}”` : i.text}</p><small>{i.by}, {day(i.date)}</small></a></li>
            ))}
          </ul>
          {!all && items.length > SHOWN && <button className="go quiet" onClick={() => setAll(true)}>Show all {items.length}</button>}
        </div>
        <p className="fine">
          Headlines refresh every day: {headlines} MVP stories from the week before {day(updated)}, found with one search that names nobody. One story can name several players. Quotes and <a href={poll.url} target="_blank" rel="noopener noreferrer">{poll.title}</a> are picked by hand. None of this touches the model. The survey makes up half of "Stats + execs" at the top of the page, and headlines count for 15% in the simulator.
        </p>
      </div>
    </section>
  );
});
