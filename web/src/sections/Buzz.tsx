import { useState, type CSSProperties } from "react";
import { lastName, pct } from "../lib/format";
import { teamInk } from "../lib/teams";
import type { Dashboard } from "../types";

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" });

/** The same players ranked by coverage, by the model and by team executives. */
function ThreeOrders({ data }: { data: Dashboard }) {
  const votes = data.buzz.poll.votes;
  const people = data.candidates.filter((c) => c.name in votes);
  const columns = [
    { title: "Buzz", value: (n: string) => people.find((c) => c.name === n)!.narrative_score ?? 0, show: (v: number) => String(Math.round(v * 100)) },
    { title: "Model", value: (n: string) => people.find((c) => c.name === n)!.mvp_prob, show: pct },
    { title: "Team execs", value: (n: string) => votes[n], show: (v: number) => `${v} votes` },
  ];
  const orders = columns.map((col) => people.map((c) => c.name).sort((a, b) => col.value(b) - col.value(a)));
  const x = [0, 330, 660];
  const w = 210;
  const y = (i: number) => 66 + i * 88;
  return (
    <svg className="orders" viewBox={`0 0 870 ${y(people.length - 1) + 40}`} role="img"
      aria-label={columns.map((col, i) => `${col.title}: ${orders[i].map((n) => `${n} ${col.show(col.value(n))}`).join(", ")}`).join(". ")}>
      {columns.map((col, i) => <text key={col.title} x={x[i]} y={18} className="orders-title">{col.title}</text>)}
      {people.map((c) => {
        const spots = orders.map((o) => o.indexOf(c.name));
        return (
          <g key={c.name} style={{ "--ink": teamInk(c.team) } as CSSProperties}>
            {[0, 1].map((i) => {
              const [x1, x2] = [x[i] + w, x[i + 1] - 14];
              const [y1, y2] = [y(spots[i]), y(spots[i + 1])];
              return <path key={i} d={`M${x1} ${y1}C${x1 + 55} ${y1} ${x2 - 55} ${y2} ${x2} ${y2}`} />;
            })}
            {columns.map((col, i) => (
              <g key={col.title}>
                <text x={x[i]} y={y(spots[i]) - 2} className="orders-name">{lastName(c.name)}</text>
                <text x={x[i]} y={y(spots[i]) + 22} className="orders-value">{col.show(col.value(c.name))}</text>
              </g>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

export function Buzz({ data }: { data: Dashboard }) {
  const { items, poll, collected } = data.buzz;
  const kinds = ["Everyone", ...new Set(items.map((i) => i.kind))];
  const [kind, setKind] = useState("Everyone");
  const team = new Map(data.candidates.map((c) => [c.name, c.team]));
  const first = (value: (n: string) => number) => Object.keys(poll.votes).sort((a, b) => value(b) - value(a))[0];
  const buzzed = first((n) => data.candidates.find((c) => c.name === n)?.narrative_score ?? 0);
  const exec = first((n) => poll.votes[n]);
  const colored = (name: string) => <b style={{ color: teamInk(team.get(name)!) }}>{lastName(name)}</b>;
  return (
    <div className="wrap">
      <h2>What everybody's <span className="hot">yelling</span> about</h2>
      <p className="sub">The noise is all {colored(buzzed)}. Team executives lean {colored(exec)}. The model won't budge off {colored(data.candidates[0].name)}.</p>
      <ThreeOrders data={data} />
      <div className="filters" role="group" aria-label="Filter quotes">
        {kinds.map((k) => <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>{k}</button>)}
      </div>
      <div className="quotes">
        {items.filter((i) => kind === "Everyone" || i.kind === kind).map((i) => (
          <a key={i.text} href={i.url} target="_blank" rel="noopener noreferrer" style={{ "--ink": teamInk(team.get(i.player) ?? "") } as CSSProperties}>
            <span>{lastName(i.player)}</span>
            <p>{i.quote ? `“${i.text}”` : i.text}</p>
            <small>{i.by}, {day(i.date)}</small>
          </a>
        ))}
      </div>
      <p className="fine">
        Picked by hand on {day(collected)}. Executive votes come from <a href={poll.url} target="_blank" rel="noopener noreferrer">{poll.title}</a>. Buzz scores rate news and X posts from 0 to 100. They never touch the rankings, and count for 15% in the simulator.
      </p>
    </div>
  );
}
