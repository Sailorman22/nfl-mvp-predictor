import type { ReactNode } from "react";
import type { ModelMode } from "../types";
import { pct } from "../lib/format";

export function Section({
  id, eyebrow, title, lede, children, actions,
}: {
  id: string;
  eyebrow: string;
  title: string;
  lede?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="section" aria-labelledby={`${id}-title`}>
      <header className="section-head">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={`${id}-title`}>{title}</h2>
          {lede && <p className="lede">{lede}</p>}
        </div>
        {actions && <div className="section-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function ModeToggle({
  mode, onChange, compact = false,
}: {
  mode: ModelMode;
  onChange: (m: ModelMode) => void;
  compact?: boolean;
}) {
  return (
    <div className={`segmented ${compact ? "segmented--compact" : ""}`} role="radiogroup" aria-label="Model mode">
      {(["aware", "blind"] as const).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          className={`segmented-btn ${mode === m ? "is-active" : ""} mode-${m}`}
          onClick={() => onChange(m)}
        >
          <span className={`swatch swatch-${m}`} aria-hidden />
          {m === "aware" ? "Position-Aware" : "Position-Blind"}
        </button>
      ))}
    </div>
  );
}

export function ProbBar({
  value, max, mode, ghost, label,
}: {
  value: number;
  max: number;
  mode: ModelMode;
  ghost?: number | null;
  label?: string;
}) {
  const w = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const g = ghost !== undefined && ghost !== null && max > 0 ? Math.min(100, (ghost / max) * 100) : null;
  return (
    <div className="probbar" role="img" aria-label={label ?? `MVP probability ${pct(value)}`}>
      <div className="probbar-track">
        <div className={`probbar-fill fill-${mode}`} style={{ width: `${w}%` }} />
        {g !== null && <div className="probbar-market" style={{ left: `${g}%` }} title={`Market ${pct(ghost)}`} />}
      </div>
    </div>
  );
}

export function NarrativePill({ score }: { score: number | null | undefined }) {
  if (score === null || score === undefined) return <span className="pill pill-muted">n/a</span>;
  const tier = score >= 0.65 ? "hot" : score >= 0.4 ? "warm" : "cool";
  const label = tier === "hot" ? "Hot" : tier === "warm" ? "Warm" : "Quiet";
  return (
    <span className={`pill pill-${tier}`} title={`Narrative score ${score.toFixed(2)} (0-1)`}>
      <span className="pill-dot" aria-hidden />
      {score.toFixed(2)} <span className="pill-label">{label}</span>
    </span>
  );
}

export function PosBadge({ pos }: { pos: string }) {
  return <span className={`pos pos-${pos.toLowerCase()}`}>{pos}</span>;
}

export function StatTile({
  label, value, sub, accent,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  accent?: "aware" | "blind" | "market" | "warn";
}) {
  return (
    <div className={`stat-tile ${accent ? `stat-${accent}` : ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
