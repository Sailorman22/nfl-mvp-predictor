import { memo, useState } from "react";
import { headshot, lastName, pct } from "../lib/format";
import type { Dashboard } from "../types";

const day = (iso: string) => new Date(iso.length > 10 ? iso : `${iso}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric" });
const SHOWN = 4;

export const Buzz = memo(function Buzz({ data }: { data: Dashboard }) {
  const { items, poll, updated, headlines } = data.buzz;
  const kinds = ["Everyone", ...new Set(items.map((i) => i.kind))];
  const [kind, setKind] = useState("Everyone");
  const [all, setAll] = useState(false);
  const quotes = items.filter((i) => kind === "Everyone" || i.kind === kind);
  const player = new Map(data.candidates.map((c) => [c.name, c]));
  const ranked = (rows: [string, number][]) => rows.filter(([n, v]) => v > 0 && player.has(n)).sort((a, b) => b[1] - a[1]).slice(0, SHOWN);
  const lists = [
    { title: "Headlines", note: "Who MVP stories name", rows: ranked(data.candidates.map((c) => [c.name, c.buzz])), show: (v: number) => `${Math.round(v * 100)}%` },
    { title: "The model", note: "Who it gives the best shot", rows: ranked(data.candidates.map((c) => [c.name, c.mvp_prob])), show: pct },
    { title: "Team execs", note: "Who 25 of them would vote for", rows: ranked(Object.entries(poll.votes)), show: (v: number) => `${v} votes` },
  ];
  return (
    <div className="wrap">
      <h2>What everybody's <span className="hot">yelling</span> about</h2>
      <p className="sub">Same race, three crowds. Here's who each one has on top.</p>
      <div className="crowds">
        {lists.map((l) => (
          <section className="crowd" key={l.title} aria-label={l.title}>
            <h3>{l.title}</h3>
            <p>{l.note}</p>
            <ol>
              {l.rows.map(([name, value], i) => (
                <li key={name}>
                  <span>{i + 1}</span>
                  <img src={headshot(player.get(name)!.headshot_url, 160)} alt="" loading="lazy" />
                  <strong>{lastName(name)}</strong>
                  <b>{l.show(value)}</b>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      <h3 className="said">In their words</h3>
      <div className="filters" role="group" aria-label="Filter quotes">
        {kinds.map((k) => <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>{k}</button>)}
      </div>
      <div className={`quotes ${all ? "is-all" : ""}`}>
        {quotes.map((i) => (
          <a key={i.text} href={i.url} target="_blank" rel="noopener noreferrer">
            <p>{i.quote ? `“${i.text}”` : i.text}</p>
            <small>{i.by}, {day(i.date)}</small>
          </a>
        ))}
      </div>
      {!all && quotes.length > 4 && <button className="btn ghost more" onClick={() => setAll(true)}>Show all {quotes.length}</button>}
      <p className="fine">
        Headlines last checked {day(updated)}: {headlines} MVP stories from the past week, found with one search that names nobody. One story can name several players. Executive votes are from <a href={poll.url} target="_blank" rel="noopener noreferrer">{poll.title}</a>. None of this touches the rankings. Headlines count for 15% in the simulator.
      </p>
    </div>
  );
});
