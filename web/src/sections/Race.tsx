import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Board, BoardOptions } from "../board/board";
import type { Runner } from "../board/formation";
import { percents, PlayBoard, useMoves } from "../board/PlayBoard";
import { lastName, pct, plural } from "../lib/format";
import type { Basis, Dashboard } from "../types";

const OPTIONS: BoardOptions = {
  top: 0.21, topPhone: 0.57, foot: 0.13, yards: 32, clear: 0.36,
  note: { text: "1 yard = 1% chance", yard: 14, phoneYard: 26, column: 1.75 },
};

/** The opening play. Everyone runs upfield to his chance. */
export function Race({ data, runners, basis, onBasis, motion, replay }: {
  data: Dashboard; runners: Runner[]; basis: Basis; onBasis: (basis: Basis) => void; motion: boolean; replay: number;
}) {
  const board = useRef<Board | null>(null);
  const moving = useRef(motion);
  moving.current = motion;
  const ready = useCallback((b: Board | null) => {
    board.current = b;
    if (moving.current) b?.reveal(2300);
  }, []);
  useEffect(() => {
    if (replay) board.current?.reveal(2300);
  }, [replay]);

  const key = basis;
  const test = data.poll_test;
  const values = useMemo(() => percents(Object.fromEntries(data.candidates.map((c) => [c.name, c[key]]))), [data, key]);
  useMoves(board, values, motion ? 900 : 0);

  const ranked = [...data.candidates].sort((a, b) => b[key] - a[key]);
  const [first, second] = ranked;
  const gap = Math.round((first[key] - second[key]) * 100);
  const weeks = data.meta.remaining_weeks.length;
  return (
    <section id="race">
      <PlayBoard runners={runners} start={values} options={OPTIONS} onReady={ready} />
      <div className="copy">
        <h1>Who's winning MVP?</h1>
        <p>
          <b>{first.name}</b> has run the deepest route. <b>{second.name}</b> is {gap < 1 ? "right on his heels" : `${plural(gap, "yard")} back`}
          {weeks > 0 ? ` with ${plural(weeks, "week")} to play` : ""}.
        </p>
        <div className="pick" role="group" aria-label="What the chances are based on">
          <button aria-pressed={basis === "mvp_prob_with_execs"} onClick={() => onBasis("mvp_prob_with_execs")}>Stats + execs</button>
          <button aria-pressed={basis === "mvp_prob"} onClick={() => onBasis("mvp_prob")}>Just the stats</button>
        </div>
        <p className="fine">
          {basis === "mvp_prob_with_execs"
            ? `Half model, half a yearly survey of team executives. Right in ${test.mixed_correct} of the ${test.seasons.length} past seasons we could check.`
            : `The model alone. Right in ${test.model_correct} of the same ${test.seasons.length} seasons at this point in the year.`}
        </p>
      </div>
      <ol className="sr">{ranked.slice(0, runners.length).map((c) => <li key={c.name}>{lastName(c.name)}, {pct(c[key])}</li>)}</ol>
    </section>
  );
}
