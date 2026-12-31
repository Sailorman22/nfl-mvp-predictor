import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Field, Shot } from "./field/scene";
import { odds, UNTOUCHED, type Season } from "./lib/engine";
import { headshot, lastName, num, pct, plural } from "./lib/format";
import { useMotion } from "./lib/motion";
import { teamInk } from "./lib/teams";
import { Buzz } from "./sections/Buzz";
import { Card } from "./sections/Card";
import { FinalCall, Paths } from "./sections/FinalCall";
import { Receipts } from "./sections/Receipts";
import { Simulator } from "./sections/Simulator";
import type { Dashboard, Mode } from "./types";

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
        <button className="btn" onClick={() => location.reload()}>Try again</button>
      </main>
    );
  }
  return data ? <Page data={data} /> : <main className="message" aria-busy="true"><h1>Warming up…</h1></main>;
}

/** Drive the camera from scroll position. Section edges are measured only when the layout changes. */
function useCamera(field: Field | null) {
  useEffect(() => {
    if (!field) return;
    let stops: { shot: Shot; top: number; bottom: number }[] = [];
    let queued = 0;
    const update = () => {
      queued = 0;
      const view = innerHeight;
      const top = scrollY;
      field.setVisible(stops.some((s) => s.bottom > top - 80 && s.top < top + view + 80));
      const next = stops.findIndex((s, i) => i > 0 && s.top > top + view * 0.225);
      const i = next === -1 ? stops.length - 1 : next;
      const a = stops[i - 1];
      const b = stops[i];
      if (!a || !b) return;
      if (b.top - a.bottom > 1) {
        // Solid sections sit between these two, so cut while the field is hidden.
        field.setShot(a.shot, b.shot, a.bottom > top ? 0 : 1);
        return;
      }
      const middle = top + view / 2;
      const span = view * 0.55;
      field.setShot(a.shot, b.shot, Math.min(1, Math.max(0, (middle - (b.top - span / 2)) / span)));
    };
    const queue = () => {
      if (!queued) queued = requestAnimationFrame(update);
    };
    const measure = () => {
      stops = [...document.querySelectorAll<HTMLElement>("[data-shot]")].map((el) => ({
        shot: el.dataset.shot as Shot, top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight,
      }));
      queue();
    };
    const watch = new ResizeObserver(measure);
    watch.observe(document.querySelector("main")!);
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", measure);
    measure();
    return () => {
      watch.disconnect();
      cancelAnimationFrame(queued);
      removeEventListener("scroll", queue);
      removeEventListener("resize", measure);
    };
  }, [field]);
}

function Page({ data }: { data: Dashboard }) {
  const motion = useMotion();
  const [mode, setMode] = useState<Mode>("aware");
  const [season, setSeason] = useState<Season>(UNTOUCHED);
  const [field, setField] = useState<Field | null>(null);
  const [sample, setSample] = useState<Record<string, number> | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const sim = data.simulator;
  const firstMotion = useRef(motion.on);

  useEffect(() => {
    let made: Field | null = null;
    let gone = false;
    // The page is readable straight away. The 3D library arrives after it.
    import("./field/scene")
      .then((m) => (gone ? null : m.createField(canvas.current!, labels.current!, sim.players, firstMotion.current)))
      .then((f) => {
        if (gone) f?.dispose();
        else if (f) setField((made = f));
      })
      .catch(() => document.documentElement.classList.add("no-field"));
    return () => {
      gone = true;
      made?.dispose();
    };
  }, [sim.players]);

  useCamera(field);
  const chances = useMemo(() => odds(sim, season, mode), [sim, season, mode]);
  useEffect(() => field?.setChances(sample ?? chances), [field, sample, chances]);
  useEffect(() => field?.setMotion(motion.on), [field, motion.on]);
  const crown = useCallback((name: string | null, colors: string[]) => field?.score(name, colors), [field]);

  const leader = data.candidates[0];
  const focus = data.candidates.find((c) => c.name === FOCUS && c.position !== "QB")
    ?? data.candidates.find((c) => c.position !== "QB")!;
  const weeks = data.meta.remaining_weeks.length;
  const pack = data.candidates.slice(3, sim.players.length);
  const place = (key: "mvp_prob" | "mvp_prob_position_blind") => 1 + data.candidates.filter((c) => c[key] > focus[key]).length;
  const ordinal = (n: number) => ["", "1st", "2nd", "3rd"][n] ?? `${n}th`;
  const ink = (c: { team: string }) => ({ color: teamInk(c.team) });

  return (
    <>
      <a className="skip" href="#cards">Skip to the rankings</a>
      <canvas id="field" ref={canvas} aria-hidden />
      <div id="labels" ref={labels} aria-hidden />
      <nav>
        <a className="logo" href="#race">MVP Predictor</a>
        <div className="links">
          <a href="#cards">Rankings</a><a href="#sim">Simulator</a><a href="#call">Final call</a><a href="#buzz">Buzz</a>
        </div>
        <button className="motion" role="switch" aria-checked={motion.on} onClick={() => motion.set(!motion.on)}>Motion {motion.on ? "on" : "off"}</button>
      </nav>

      <main>
        <section id="race" data-shot="hero">
          <div className="hero">
            <h1>Who's winning <span className="flag">MVP?</span></h1>
            <p className="sub">Every 1% chance is one yard. <b style={ink(leader)}>{leader.name}</b> is parked at the {Math.round(leader.mvp_prob * 100)}{weeks > 0 ? `, with ${plural(weeks, "week")} left for someone to run him down` : ", and the season is over"}.</p>
            <a className="btn big" href="#sim">Mess with the season</a>
          </div>
        </section>

        <section id="how" data-shot="side">
          <div className="right">
            <h2>100 yards to <span className="flag">glory</span></h2>
            <p className="sub">We fed a model 27 seasons of MVP votes and asked it one thing: how far downfield is everybody?</p>
          </div>
        </section>

        <section id="cards" className="solid">
          <div className="wrap">
            <h2>Meet the <span className="hot">top dogs</span></h2>
            <p className="sub"><span className="for-mouse">Give a card a wiggle, then click it.</span><span className="for-touch">Swipe through, then tap a card.</span> The back shows whose season he's replaying.</p>
            <div className="cards">{data.candidates.slice(0, 3).map((c, i) => <Card key={c.name} c={c} place={i + 1} motion={motion.on} />)}</div>
            <h3 className="pack-title">Still in the chase</h3>
            <ol className="pack" start={4}>
              {pack.map((c, i) => (
                <li key={c.name} style={{ "--ink": teamInk(c.team) } as CSSProperties}>
                  <img src={headshot(c.headshot_url, 240)} alt="" loading="lazy" />
                  <b>{pct(c.mvp_prob)}</b>
                  <strong>{i + 4}. {c.name}</strong>
                  <span>Playing like {c.historical_comps[0].player}, {c.historical_comps[0].season}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="bias" data-shot="side">
          <div className="right">
            <h2>What if position <span className="sky">didn't matter?</span></h2>
            <p className="sub">No receiver has ever won MVP. Not one. The model learned that from the voters, so it marks receivers down hard. Flip that off and watch <b style={ink(focus)}>{lastName(focus.name)}</b> go.</p>
            <button className="switch" role="switch" aria-checked={mode === "aware"} onClick={() => setMode(mode === "aware" ? "blind" : "aware")}>
              <i />Position bias is {mode === "aware" ? "on" : "off"}
            </button>
            <p className="result" aria-live="polite">
              {mode === "aware" ? <>{lastName(focus.name)} is stuck in {ordinal(place("mvp_prob"))} at {pct(focus.mvp_prob)}.</>
                : <><b style={ink(focus)}>{pct(focus.mvp_prob_position_blind)}.</b> Up to {ordinal(place("mvp_prob_position_blind"))}, just like that.</>}
            </p>
            <p className="fine switch-note">Off is a second model that never learned positions. It all adds up to 100%, so one player's jump costs somebody else.</p>
          </div>
        </section>

        <section id="sim" data-shot="sim">
          <h2>Rewrite <span className="grass">the season</span></h2>
          <Simulator sim={sim} mode={mode} season={season} onChange={setSeason} onReset={() => setSeason(UNTOUCHED)} />
        </section>

        <section id="call" data-shot="call">
          <FinalCall data={data} motion={motion.on} onSample={setSample} onWinner={crown} />
        </section>

        <section id="paths" className="solid"><Paths data={data} /></section>
        <section id="buzz" className="solid alt"><Buzz data={data} /></section>
        <section id="receipts" className="solid"><Receipts data={data} /></section>
      </main>
      <footer>Made for fun, not for betting. Not affiliated with the NFL, the AP or any sportsbook. Through Week {num(data.meta.completed_week)}.</footer>

      {motion.ask && (
        <aside className="ask" aria-label="Animation setting">
          <p>Your device has animations turned off. This page is a lot more fun with them.</p>
          <button className="btn" onClick={() => motion.set(true)}>Turn them on here</button>
          <button className="btn ghost" onClick={() => motion.set(false)}>Keep it calm</button>
        </aside>
      )}
    </>
  );
}
