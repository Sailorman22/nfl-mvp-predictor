import { useEffect, useState } from "react";
import type { DashboardData } from "./types";
import { formatDateTime } from "./lib/format";
import { Hero } from "./components/Hero";
import { Rankings } from "./components/Rankings";
import { PathLab } from "./components/PathLab";
import { Comps } from "./components/Comps";
import { Backtest, DataSources } from "./components/Backtest";

const DATA_URL = `${import.meta.env.BASE_URL}data/dashboard_data.json`;

const NAV = [
  { href: "#verdict", label: "Verdict" },
  { href: "#rankings", label: "Rankings" },
  { href: "#path", label: "JSN Lab" },
  { href: "#comps", label: "Comps" },
  { href: "#backtest", label: "Backtest" },
  { href: "#sources", label: "Sources" },
];

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: DashboardData };

function isDashboardData(x: unknown): x is DashboardData {
  const d = x as DashboardData;
  return !!d && typeof d === "object" && !!d.meta && Array.isArray(d.candidates) && !!d.jsn_path && !!d.backtest;
}

export default function App() {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(DATA_URL, { cache: "no-cache", signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status} loading ${DATA_URL}`);
        return r.json();
      })
      .then((json: unknown) => {
        if (!isDashboardData(json)) throw new Error("dashboard_data.json does not match the expected schema");
        setState({ status: "ready", data: json });
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setState({ status: "error", message: e instanceof Error ? e.message : String(e) });
      });
    return () => ctrl.abort();
  }, []);

  // Sections mount only after data loads, so honor deep links (/#path) once ready.
  useEffect(() => {
    if (state.status !== "ready" || !window.location.hash) return;
    const el = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
  }, [state.status]);

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#verdict" aria-label="2026 NFL MVP Predictor home">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={28} height={28} />
          <span>
            <span className="brand-title">MVP Predictor</span>
            <span className="brand-sub">2026 NFL · Can JSN win?</span>
          </span>
        </a>
        <nav className="nav" aria-label="Sections">
          {NAV.map((n) => (
            <a key={n.href} href={n.href}>{n.label}</a>
          ))}
        </nav>
        {state.status === "ready" && (
          <div className="topbar-meta">
            {state.data.meta.is_example_data && <span className="badge-example" title={state.data.meta.example_data_note}>Example data</span>}
            <span className="updated">
              Thru Wk {state.data.meta.completed_week} · {formatDateTime(state.data.meta.generated_at_utc)}
            </span>
          </div>
        )}
      </header>

      <main>
        {state.status === "loading" && <Skeleton />}
        {state.status === "error" && (
          <div className="error-box" role="alert">
            <h2>Couldn't load the model output</h2>
            <p>{state.message}</p>
            <p className="muted">
              Expected <code>{DATA_URL}</code>. Run the pipeline and copy <code>data/processed/dashboard_data.json</code>{" "}
              to <code>web/public/data/</code>.
            </p>
          </div>
        )}
        {state.status === "ready" && (
          <>
            <Hero data={state.data} />
            <Rankings data={state.data} />
            <PathLab data={state.data} />
            <Comps data={state.data} />
            <Backtest data={state.data} />
            <DataSources data={state.data} />
          </>
        )}
      </main>

      <footer className="footer">
        <p>
          2026 NFL MVP Predictor · independent analytics project, not affiliated with the NFL, AP or any sportsbook.
          Probabilities are model estimates, not betting advice.
        </p>
      </footer>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading dashboard">
      <div className="sk sk-hero" />
      <div className="sk sk-row" />
      <div className="sk sk-row" />
      <div className="sk sk-row" />
    </div>
  );
}
