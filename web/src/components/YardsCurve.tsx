import { useMemo, useState } from "react";
import type { DashboardData } from "../types";
import { num, pct } from "../lib/format";
import { resolveConfig, yardsCurve, type SliderInputs } from "../lib/model";

const W = 560;
const H = 200;
const PAD = { l: 40, r: 14, t: 14, b: 28 };
const MAX_YDS = 450;

/** JSN MVP probability vs. added Weeks 17-18 receiving yards, both model modes, other inputs held. */
export function YardsCurve({ data, inputs }: { data: DashboardData; inputs: SliderInputs }) {
  const cfg = resolveConfig(data);
  const pts = useMemo(() => yardsCurve(data, inputs, MAX_YDS, 10), [data, inputs]);
  const [hover, setHover] = useState<number | null>(null);

  const yMaxRaw = Math.max(...pts.map((p) => Math.max(p.aware, p.blind)));
  const tickStep = yMaxRaw > 0.6 ? 0.25 : yMaxRaw > 0.3 ? 0.2 : yMaxRaw > 0.15 ? 0.1 : 0.05;
  const yMax = Math.min(1, Math.ceil((yMaxRaw + 0.01) / tickStep) * tickStep);
  const x = (yds: number) => PAD.l + (yds / MAX_YDS) * (W - PAD.l - PAD.r);
  const y = (p: number) => PAD.t + (1 - p / yMax) * (H - PAD.t - PAD.b);
  const path = (k: "aware" | "blind") => pts.map((p, i) => `${i ? "L" : "M"}${x(p.yards).toFixed(1)},${y(p[k]).toFixed(1)}`).join("");
  const ticks = Array.from({ length: Math.round(yMax / tickStep) + 1 }, (_, i) => i * tickStep);
  const recAt = 1964 - cfg.base_receiving_yards + 1;
  const twoKAt = 2000 - cfg.base_receiving_yards;
  const hp = hover !== null ? pts[hover] : null;
  const last = pts[pts.length - 1];

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    const idx = Math.round(frac * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, idx)));
  };

  return (
    <figure className="curve">
      <figcaption className="curve-title">
        MVP probability by added receiving yards
        <span className="legend">
          <span><span className="swatch swatch-aware" aria-hidden /> Aware</span>
          <span><span className="swatch swatch-blind" aria-hidden /> Blind</span>
        </span>
      </figcaption>
      <div className="curve-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Line chart of JSN MVP probability versus added receiving yards for both model modes">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="grid" />
              <text x={PAD.l - 6} y={y(t) + 3.5} className="axis" textAnchor="end">{Math.round(t * 100)}%</text>
            </g>
          ))}
          {[0, 100, 200, 300, 400].map((t) => (
            <text key={t} x={x(t)} y={H - 8} className="axis" textAnchor="middle">+{t}</text>
          ))}
          {[
            { at: recAt, label: "1,965", anchor: "end" as const, dx: -4 },
            { at: twoKAt, label: "2,000", anchor: "start" as const, dx: 4 },
          ].map((m) => (
            <g key={m.label}>
              <line x1={x(m.at)} x2={x(m.at)} y1={PAD.t} y2={H - PAD.b} className="milestone-line" />
              <text x={x(m.at) + m.dx} y={PAD.t + 9} className="milestone-text" textAnchor={m.anchor}>{m.label}</text>
            </g>
          ))}
          <line x1={x(inputs.addedYards)} x2={x(inputs.addedYards)} y1={PAD.t} y2={H - PAD.b} className="current-line" />
          <path d={path("blind")} className="line line-blind" />
          <path d={path("aware")} className="line line-aware" />
          <text x={x(last.yards) - 2} y={y(last.blind) - 6} className="end-label" textAnchor="end">Blind {pct(last.blind, 0)}</text>
          <text x={x(last.yards) - 2} y={y(last.aware) - 6} className="end-label" textAnchor="end">Aware {pct(last.aware, 0)}</text>
          {hp && (
            <g className="hover">
              <line x1={x(hp.yards)} x2={x(hp.yards)} y1={PAD.t} y2={H - PAD.b} className="crosshair" />
              <circle cx={x(hp.yards)} cy={y(hp.blind)} r={4.5} className="dot dot-blind" />
              <circle cx={x(hp.yards)} cy={y(hp.aware)} r={4.5} className="dot dot-aware" />
            </g>
          )}
          <rect
            x={PAD.l}
            y={PAD.t}
            width={W - PAD.l - PAD.r}
            height={H - PAD.t - PAD.b}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
        {hp && (
          <div className="tooltip" style={{ left: `${(x(hp.yards) / W) * 100}%` }}>
            <div className="tt-head">+{hp.yards} yds · {num(cfg.base_receiving_yards + hp.yards)} season</div>
            <div className="tt-row"><span className="swatch swatch-aware" aria-hidden />Aware <b>{pct(hp.aware)}</b></div>
            <div className="tt-row"><span className="swatch swatch-blind" aria-hidden />Blind <b>{pct(hp.blind)}</b></div>
          </div>
        )}
      </div>
    </figure>
  );
}
