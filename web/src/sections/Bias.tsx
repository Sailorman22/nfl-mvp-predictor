import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Board, BoardOptions } from "../board/board";
import type { Runner } from "../board/formation";
import { percents, PlayBoard } from "../board/PlayBoard";
import { lastName, ordinal, pct } from "../lib/format";
import type { Candidate, Dashboard, Mode } from "../types";

const OPTIONS: BoardOptions = { top: 0.2, foot: 0.12, yards: 34, guard: true };

/** Position bias as a defender. Switch it off and the receiver beats him with a sluggo. */
export function Bias({ data, runners, focus, mode, motion, onMode }: {
  data: Dashboard; runners: Runner[]; focus: Candidate; mode: Mode; motion: boolean; onMode: (mode: Mode) => void;
}) {
  const key = mode === "aware" ? "mvp_prob_with_execs" : "mvp_prob_position_blind_with_execs";
  const values = useMemo(() => percents(Object.fromEntries(data.candidates.map((c) => [c.name, c[key]]))), [data, key]);
  const board = useRef<Board | null>(null);
  const ready = useCallback((b: Board | null) => void (board.current = b), []);
  const last = useRef(mode);
  useEffect(() => {
    if (last.current === mode) return;
    last.current = mode;
    board.current?.release(mode === "blind", values, motion ? 2400 : 0);
  }, [mode, values, motion]);

  const place = 1 + data.candidates.filter((c) => c[key] > focus[key]).length;
  const on = mode === "aware";
  const name = lastName(focus.name);
  return (
    <section id="bias">
      <div className="copy">
        <h2>{focus.position === "RB" ? "Running backs don't win anymore" : "No receiver has ever won MVP"}</h2>
        <p>The stats model learned that from the voters, so it keeps a defender on <b>{name}</b>. Turn the bias off and watch him shake it: he fakes the slant, then goes straight.</p>
        <button className="switch" role="switch" aria-checked={on} onClick={() => onMode(on ? "blind" : "aware")}><i />Position bias is {on ? "on" : "off"}</button>
        <p aria-live="polite">{on ? "Covered, he sits" : "Wide open, he's"} {ordinal(place)} at <b>{pct(focus[key])}</b>.</p>
        <p className="fine">Off leaves out the voters' habit of picking quarterbacks. It goes by how much a player dominates his own position and how much his team wins. The executives' half doesn't change, and it all adds up to 100%, so one player's jump costs somebody else.</p>
      </div>
      <PlayBoard runners={runners} start={values} options={OPTIONS} onReady={ready} />
    </section>
  );
}
