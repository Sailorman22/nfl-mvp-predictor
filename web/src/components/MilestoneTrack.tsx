import { num } from "../lib/format";

const MIN = 1600;
const MAX = 2200;
const MEGATRON = 1964;
const TWO_K = 2000;

const pos = (y: number) => `${((Math.min(MAX, Math.max(MIN, y)) - MIN) / (MAX - MIN)) * 100}%`;

/** Horizontal yardage track with the 1,964 record and 2,000-yard milestones. */
export function MilestoneTrack({ yards, base, showValue = true }: { yards: number; base?: number; showValue?: boolean }) {
  const hitRecord = yards >= MEGATRON + 1; // must pass 1,964 to own the record
  const hit2k = yards >= TWO_K;
  return (
    <div className="mtrack" role="img" aria-label={`${num(yards)} receiving yards; record 1,964; milestone 2,000`}>
      <div className="mtrack-bar">
        {base !== undefined && base < yards && (
          <div className="mtrack-base" style={{ width: pos(base) }} aria-hidden />
        )}
        <div className={`mtrack-fill ${hit2k ? "is-2k" : hitRecord ? "is-record" : ""}`} style={{ width: pos(yards) }} />
        <div className={`mtrack-mark ${hitRecord ? "is-hit" : ""}`} style={{ left: pos(MEGATRON) }}>
          <span className="mtrack-tick" />
          <span className="mtrack-label mtrack-label-up">1,964 · Megatron</span>
        </div>
        <div className={`mtrack-mark ${hit2k ? "is-hit" : ""}`} style={{ left: pos(TWO_K) }}>
          <span className="mtrack-tick" />
          <span className="mtrack-label">2,000</span>
        </div>
        <div className="mtrack-now" style={{ left: pos(yards) }}>
          {showValue && <span className="mtrack-now-val">{num(yards)}</span>}
        </div>
      </div>
      <div className="mtrack-scale" aria-hidden>
        <span>{num(MIN)}</span>
        <span>{num(MAX)}</span>
      </div>
    </div>
  );
}
