import { useState } from "react";
import type { DashboardData, FeatureWeight } from "../types";
import { signed } from "../lib/format";

/** Horizontal bar chart of logistic-regression coefficients, QB indicator highlighted. */
export function FeatureWeights({ data }: { data: DashboardData }) {
  const jp = data.jsn_path;
  const im = jp.interactive_model;
  const weights: FeatureWeight[] =
    jp.feature_weights?.length
      ? jp.feature_weights
      : im.feature_names.map((f, i) => ({ feature: f, label: f, coefficient: im.coefficients[i] }));
  const sorted = [...weights].sort((a, b) => Math.abs(b.coefficient) - Math.abs(a.coefficient));
  const maxAbs = Math.max(...sorted.map((w) => Math.abs(w.coefficient)), 0.01);
  const hasNeg = sorted.some((w) => w.coefficient < 0);
  const [hover, setHover] = useState<string | null>(null);
  const pb = jp.position_bias;
  const qb = sorted.find((w) => w.feature === "is_qb");
  const nextBiggest = sorted.find((w) => w.feature !== "is_qb");

  return (
    <div className="weights panel">
      <div className="weights-head">
        <div>
          <h3 className="panel-title">Feature weights · where the position bias lives</h3>
          <p className="panel-sub">
            Logistic regression coefficients (log-odds per 1 SD; QB indicator per yes/no). Hover a bar for the
            odds multiplier.
          </p>
        </div>
        {qb && nextBiggest && (
          <div className="weights-kpi">
            <span className="kpi-val">{(qb.coefficient / nextBiggest.coefficient).toFixed(1)}×</span>
            <span className="kpi-lbl">QB weight vs. {nextBiggest.label.replace(/\s*\(.*\)/, "")}</span>
          </div>
        )}
      </div>
      <div className="weights-body">
        <ul className="wbars" aria-label="Model coefficients">
          {sorted.map((w) => {
            const isQb = w.feature === "is_qb";
            const width = (Math.abs(w.coefficient) / maxAbs) * (hasNeg ? 50 : 100);
            const odds = Math.exp(w.coefficient);
            return (
              <li
                key={w.feature}
                className={`wbar ${isQb ? "is-qb" : ""} ${hover === w.feature ? "is-hover" : ""}`}
                onMouseEnter={() => setHover(w.feature)}
                onMouseLeave={() => setHover(null)}
                tabIndex={0}
                onFocus={() => setHover(w.feature)}
                onBlur={() => setHover(null)}
              >
                <span className="wbar-label">
                  {w.label}
                  {isQb && <span className="tag-bias">Position bias</span>}
                </span>
                <span className="wbar-track">
                  <span
                    className={`wbar-fill ${w.coefficient < 0 ? "neg" : ""}`}
                    style={
                      hasNeg
                        ? w.coefficient < 0
                          ? { right: "50%", width: `${width}%` }
                          : { left: "50%", width: `${width}%` }
                        : { left: 0, width: `${width}%` }
                    }
                  />
                </span>
                <span className="wbar-val num">
                  {signed(w.coefficient)}
                  <span className="wbar-odds">{hover === w.feature ? ` · ×${odds.toFixed(odds >= 10 ? 0 : 2)} odds` : ""}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="weights-explain">
          <div className="bias-stat">
            <span className="bias-big">×{pb.wr_penalty_odds_ratio.toFixed(2)}</span>
            <span>
              odds multiplier for any non-QB vs. an identical quarterback (≈ 1 in {Math.round(1 / pb.wr_penalty_odds_ratio)})
            </span>
          </div>
          <p>{pb.explanation}</p>
          <div className="history-bars" aria-label="AP MVP winners by position, 1999-2025">
            <HistBar label="QB" n={pb.historical_qb_mvps_1999_2025} total={pb.historical_qb_mvps_1999_2025 + pb.historical_rb_mvps_1999_2025} />
            <HistBar label="RB" n={pb.historical_rb_mvps_1999_2025} total={pb.historical_qb_mvps_1999_2025 + pb.historical_rb_mvps_1999_2025} />
            <HistBar label="WR" n={pb.historical_wr_mvps} total={pb.historical_qb_mvps_1999_2025 + pb.historical_rb_mvps_1999_2025} />
            <span className="hist-cap">AP MVPs by position, 1999–2025 (incl. 2003 co-MVPs)</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function HistBar({ label, n, total }: { label: string; n: number; total: number }) {
  return (
    <div className="hist-row">
      <span className="hist-lbl">{label}</span>
      <span className="hist-track">
        <span className={`hist-fill hist-${label.toLowerCase()}`} style={{ width: `${total ? (n / total) * 100 : 0}%` }} />
      </span>
      <span className="hist-n num">{n}</span>
    </div>
  );
}
