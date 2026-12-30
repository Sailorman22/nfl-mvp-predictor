import { useMemo, useState } from "react";
import type { DashboardData, Scenario } from "../types";
import { num, ordinal, pct } from "../lib/format";
import { evaluate, resolveConfig, type SliderInputs } from "../lib/model";
import { FeatureWeights } from "./FeatureWeights";
import { MilestoneTrack } from "./MilestoneTrack";
import { Section } from "./ui";
import { YardsCurve } from "./YardsCurve";

const fromScenario = (s: Scenario, positionAware: boolean): SliderInputs => ({
  addedYards: s.added_yards,
  addedTds: s.added_tds,
  addedWins: s.added_wins,
  narrativeSurge: s.narrative_bump,
  purdyStumble: s.purdy_stumble,
  positionAware,
});

export function PathLab({ data }: { data: DashboardData }) {
  const jp = data.jsn_path;
  const cfg = useMemo(() => resolveConfig(data), [data]);
  const initial = jp.scenarios.find((s) => s.id === "baseline_pace") ?? jp.scenarios[0];
  const [inp, setInp] = useState<SliderInputs>(() =>
    initial
      ? fromScenario(initial, true)
      : { addedYards: cfg.pace_yards, addedTds: cfg.pace_tds, addedWins: 1, narrativeSurge: 0, purdyStumble: false, positionAware: true },
  );
  const [activeScenario, setActiveScenario] = useState<string | null>(initial?.id ?? null);

  const live = useMemo(() => evaluate(data, inp), [data, inp]);
  const other = useMemo(() => evaluate(data, { ...inp, positionAware: !inp.positionAware }), [data, inp]);

  const update = (patch: Partial<SliderInputs>) => {
    setInp((prev) => ({ ...prev, ...patch }));
    if (!("positionAware" in patch && Object.keys(patch).length === 1)) setActiveScenario(null);
  };

  const mode = inp.positionAware ? "aware" : "blind";
  const delta = live.prob - (inp.positionAware ? jp.current_prob : jp.current_prob_position_blind);

  return (
    <Section
      id="path"
      eyebrow="JSN · Path to Favorite"
      title="The Weeks 17–18 Lab"
      lede="Pick a pre-computed scenario or drive the sliders. Every number is recalculated live through the trained logistic model, re-anchored to the pipeline's current probability."
    >
      <div className="scenario-grid">
        {jp.scenarios.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`scenario ${activeScenario === s.id ? "is-active" : ""}`}
            onClick={() => {
              setInp(fromScenario(s, inp.positionAware));
              setActiveScenario(s.id);
            }}
            aria-pressed={activeScenario === s.id}
          >
            <span className="scenario-name">{s.name}</span>
            <span className="scenario-desc">{s.description}</span>
            <span className="scenario-probs">
              <span className="sp sp-aware">
                <span className="sp-lbl"><span className="swatch swatch-aware" aria-hidden />Aware</span>
                <span className="sp-val">{pct(s.prob_position_aware)}</span>
                <span className="sp-rank">#{s.projected_rank_aware}</span>
              </span>
              <span className="sp sp-blind">
                <span className="sp-lbl"><span className="swatch swatch-blind" aria-hidden />Blind</span>
                <span className="sp-val">{pct(s.prob_position_blind)}</span>
                <span className="sp-rank">#{s.projected_rank_blind}</span>
              </span>
            </span>
            <span className="scenario-foot">
              {num(s.projected_yards)} yds · {s.projected_tds} TD · {ordinal(s.projected_seed)} seed
              {s.projected_yards >= 2000 ? <span className="flag flag-2k">2K</span> : s.projected_yards > 1964 ? <span className="flag flag-rec">REC</span> : null}
            </span>
          </button>
        ))}
      </div>

      <div className="lab">
        <div className="lab-controls panel">
          <h3 className="panel-title">Scenario inputs</h3>
          <Slider
            label="Added receiving yards (Wks 17–18)"
            value={inp.addedYards}
            min={0}
            max={450}
            step={5}
            onChange={(v) => update({ addedYards: v })}
            display={`+${num(inp.addedYards)} yds`}
            marks={[
              { at: 1964 - cfg.base_receiving_yards + 1, label: "Record", align: "end" },
              { at: 2000 - cfg.base_receiving_yards, label: "2K", align: "start" },
            ]}
            hint={`Season pace ≈ +${cfg.pace_yards}`}
          />
          <Slider
            label="Added receiving TDs"
            value={inp.addedTds}
            min={0}
            max={6}
            step={1}
            onChange={(v) => update({ addedTds: v })}
            display={`+${inp.addedTds} TD`}
          />
          <Slider
            label="Seahawks wins (of 2)"
            value={inp.addedWins}
            min={0}
            max={cfg.games_remaining}
            step={1}
            onChange={(v) => update({ addedWins: v })}
            display={`${inp.addedWins}-${cfg.games_remaining - inp.addedWins} → ${live.projectedRecord}`}
          />
          <Slider
            label="Narrative surge"
            value={inp.narrativeSurge}
            min={0}
            max={0.3}
            step={0.01}
            onChange={(v) => update({ narrativeSurge: v })}
            display={`+${inp.narrativeSurge.toFixed(2)}`}
            hint={live.milestoneBonus > 0 ? `+${live.milestoneBonus.toFixed(2)} automatic milestone buzz` : undefined}
          />
          <div className="toggles">
            <Toggle
              label="Purdy stumbles"
              sub="SF loses Week 17 and Week 18 vs SEA"
              checked={inp.purdyStumble}
              onChange={(v) => update({ purdyStumble: v })}
            />
            <Toggle
              label="Position bias"
              sub={inp.positionAware ? "ON · QB indicator in model" : "OFF · production only"}
              checked={inp.positionAware}
              onChange={(v) => update({ positionAware: v })}
              tone={inp.positionAware ? "aware" : "blind"}
            />
          </div>
          <div className="lab-notes">
            <p>
              <b>How it works.</b> Yards and TDs move JSN's EPA, TD and volume z-scores relative to his season pace
              (+{cfg.pace_yards} yds, +{cfg.pace_tds} TD), so a pace finish roughly holds today's odds. Wins update
              SEA's win % and projected seed; crossing 1,964 or 2,000 adds automatic narrative buzz.
            </p>
            <p>
              The result is anchored to the pipeline's current probability and re-ranked against the field, which
              holds still except Purdy when he stumbles.
            </p>
          </div>
        </div>

        <div className="lab-readout panel" aria-live="polite">
          <div className="readout-top">
            <div>
              <div className="readout-label">
                <span className={`swatch swatch-${mode}`} aria-hidden />
                Live MVP probability · {inp.positionAware ? "Position-Aware" : "Position-Blind"}
              </div>
              <div className={`readout-prob text-${mode}`}>{pct(live.prob)}</div>
              <div className="readout-delta">
                {Math.abs(delta) < 0.0005 ? (
                  <span className="flat">± 0.0 pts</span>
                ) : (
                  <span className={delta > 0 ? "up" : "down"}>
                    {delta > 0 ? "▲" : "▼"} {Math.abs(delta * 100).toFixed(1)} pts
                  </span>
                )}{" "}
                vs. today · {inp.positionAware ? "Blind" : "Aware"} would be <b>{pct(other.prob)}</b>
              </div>
            </div>
            <div className={`readout-rank ${live.rank === 1 ? "is-first" : ""}`}>
              <span className="rr-lbl">Projected rank</span>
              <span className="rr-val">#{live.rank}</span>
              <span className="rr-sub">of {live.fieldSize}{live.rank === 1 ? " · Favorite" : ""}</span>
            </div>
          </div>

          <div className="readout-track">
            <div className="readout-row">
              <span>Projected season receiving yards</span>
              <b className="num">{num(live.projectedYards)}</b>
            </div>
            <MilestoneTrack yards={live.projectedYards} base={cfg.base_receiving_yards} showValue={false} />
            <div className="milestone-status">
              <span className={live.projectedYards > 1964 ? "ms ms-hit" : "ms"}>
                {live.projectedYards > 1964 ? "✓ Breaks Megatron's 1,964 record" : `${num(1965 - live.projectedYards)} yds short of the record`}
              </span>
              <span className={live.projectedYards >= 2000 ? "ms ms-hit ms-2k" : "ms"}>
                {live.projectedYards >= 2000 ? "✓ First 2,000-yard receiver" : `${num(2000 - live.projectedYards)} yds short of 2,000`}
              </span>
            </div>
          </div>

          <div className="readout-grid">
            <div><span className="rg-val">{live.projectedTds}</span><span className="rg-lbl">Rec TDs</span></div>
            <div><span className="rg-val">{live.projectedRecord}</span><span className="rg-lbl">SEA record</span></div>
            <div><span className="rg-val">{ordinal(live.projectedSeed)}</span><span className="rg-lbl">Proj. seed</span></div>
            <div><span className="rg-val">{live.narrative.toFixed(2)}</span><span className="rg-lbl">Narrative</span></div>
          </div>

          <YardsCurve data={data} inputs={inp} />
          {!live.modelAvailable && (
            <p className="footnote warn">Interactive coefficients unavailable in this data file — showing reported probability only.</p>
          )}
        </div>
      </div>

      <FeatureWeights data={data} />
    </Section>
  );
}

function Slider({
  label, value, min, max, step, onChange, display, hint, marks = [],
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  display: string;
  hint?: string;
  marks?: { at: number; label: string; align?: "start" | "end" }[];
}) {
  const id = `sl-${label.replace(/\W+/g, "-").toLowerCase()}`;
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <div className="slider-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="slider-val">{display}</output>
      </div>
      <div className="slider-wrap">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ ["--fill" as string]: `${fill}%` }}
        />
        {marks.map((m) => (
          <span key={m.label} className={`slider-mark ${m.align ? `align-${m.align}` : ""}`} style={{ left: `${((m.at - min) / (max - min)) * 100}%` }}>
            <span>{m.label}</span>
          </span>
        ))}
      </div>
      {hint && <div className="slider-hint">{hint}</div>}
    </div>
  );
}

function Toggle({
  label, sub, checked, onChange, tone,
}: {
  label: string;
  sub: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  tone?: "aware" | "blind";
}) {
  return (
    <label className={`toggle ${checked ? "is-on" : ""} ${tone ? `toggle-${tone}` : ""}`}>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden><span className="toggle-knob" /></span>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        <span className="toggle-sub">{sub}</span>
      </span>
    </label>
  );
}
