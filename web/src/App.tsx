import { useEffect, useMemo, useState } from "react";
import { lineUp } from "./board/formation";
import { percents } from "./board/PlayBoard";
import { Disc } from "./components";
import { lastName, num, pct } from "./lib/format";
import { useMotion } from "./lib/motion";
import { Bias } from "./sections/Bias";
import { Buzz } from "./sections/Buzz";
import { Card } from "./sections/Card";
import { FinalCall, Paths } from "./sections/FinalCall";
import { Race } from "./sections/Race";
import { Receipts } from "./sections/Receipts";
import { Simulator } from "./sections/Simulator";
import type { Basis, Dashboard, Mode } from "./types";

const DATA_URL = `${import.meta.env.BASE_URL}data/dashboard_data.json`;
const FOCUS = "Jaxon Smith-Njigba";

export default function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    fetch(DATA_URL, { signal: stop.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((json: Dashboard) => setData(json))
      .catch(() => {
        if (!stop.signal.aborted) setFailed(true);
      });
    return () => stop.abort();
  }, []);

  if (failed) {
    return (
      <main className="message">
        <h1>Flag on the play</h1>
        <p>The numbers didn't load. Check your connection and try again.</p>
        <button className="go" onClick={() => location.reload()}>Try again</button>
      </main>
    );
  }
  return data ? <Page data={data} /> : <main className="message" aria-busy="true"><h1>Drawing it up</h1></main>;
}

function Page({ data }: { data: Dashboard }) {
  const motion = useMotion();
  const [mode, setMode] = useState<Mode>("aware");
  const [basis, setBasis] = useState<Basis>("mvp_prob_with_execs");
  const [replay, setReplay] = useState(0);
  const sim = data.simulator;
  const focus = data.candidates.find((c) => c.name === FOCUS) ?? data.candidates.find((c) => c.position !== "QB")!;
  const runners = useMemo(() => {
    const chances = percents(Object.fromEntries(data.candidates.map((c) => [c.name, c.mvp_prob_with_execs])));
    // The defender breaks up his route where the model alone leaves him.
    return lineUp(sim.players.filter((p) => p.name in chances), chances, focus.name, focus.mvp_prob * 100);
  }, [data, sim, focus]);
  const ranked = useMemo(() => [...data.candidates].sort((a, b) => b[basis] - a[basis]), [data, basis]);

  function draw() {
    motion.set(true);
    document.getElementById("race")!.scrollIntoView();
    setReplay((n) => n + 1);
  }

  return (
    <>
      <a className="skip" href="#cards">Skip to the rankings</a>
      <nav>
        <a className="logo" href="#race">MVP Predictor</a>
        <div className="links"><a href="#cards">Rankings</a><a href="#sim">Simulator</a><a href="#call">Final call</a><a href="#buzz">Buzz</a></div>
        <button role="switch" aria-checked={motion.on} onClick={() => (motion.on ? motion.set(false) : draw())}>Motion {motion.on ? "on" : "off"}</button>
      </nav>
      <main>
        <Race data={data} runners={runners} basis={basis} onBasis={setBasis} motion={motion.on} replay={replay} />
        <section id="cards" className="pane">
          <div className="wrap">
            <h2>The three to beat</h2>
            <p>Pick a card to flip it and see whose season he's replaying.</p>
            <div className="cards">{ranked.slice(0, 3).map((c, i) => <Card key={c.name} c={c} chance={c[basis]} place={i} />)}</div>
            <ol className="chase" start={4} aria-label="Still in the chase">
              {ranked.slice(3, 8).map((c) => (
                <li key={c.name}><Disc player={c} /><span><b>{pct(c[basis])}</b>{lastName(c.name)}<small>Playing like {c.historical_comps[0].player}, {c.historical_comps[0].season}</small></span></li>
              ))}
            </ol>
          </div>
        </section>
        <Bias data={data} runners={runners} focus={focus} mode={mode} motion={motion.on} onMode={setMode} />
        <Simulator sim={sim} runners={runners} mode={mode} focus={focus.name} motion={motion.on} />
        <FinalCall data={data} runners={runners} motion={motion.on} />
        <Paths data={data} />
        <Buzz data={data} motion={motion.on} />
        <Receipts data={data} motion={motion.on} />
      </main>
      <footer>Made for fun, not for betting. Not affiliated with the NFL, the AP or any sportsbook. Through Week {num(data.meta.completed_week)}{data.meta.remaining_weeks.length > 0 && ", plus any games already played this week"}.</footer>
      {motion.ask && (
        <aside className="ask" aria-label="Animation setting">
          <p>Your device has animations turned off. These plays are a lot more fun when they move.</p>
          <button className="go" onClick={draw}>Turn them on here</button>
          <button className="go quiet" onClick={() => motion.set(false)}>Keep it still</button>
        </aside>
      )}
    </>
  );
}
