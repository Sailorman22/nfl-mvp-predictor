import { useEffect, useRef, type RefObject } from "react";
import { createBoard, type Board, type BoardOptions, type Values } from "./board";
import type { Runner } from "./formation";

/** Mount a whiteboard play. Hand `onReady` a stable function; it gets null when the board goes away. */
export function PlayBoard({ runners, start, options, onReady }: {
  runners: Runner[];
  start: Values;
  options: BoardOptions;
  onReady: (board: Board | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Only the formation rebuilds a board. Chances move on the board that's already there.
  const first = useRef({ start, options });
  useEffect(() => {
    const board = createBoard(box.current!, runners, first.current.start, first.current.options);
    onReady(board);
    return () => {
      onReady(null);
      board.destroy();
    };
  }, [runners, onReady]);
  return <div className="play" ref={box} aria-hidden />;
}

export const percents = (chances: Record<string, number>): Values =>
  Object.fromEntries(Object.entries(chances).map(([name, p]) => [name, p * 100]));

/** Move a board whenever its chances change, but not on the first render. */
export function useMoves(board: RefObject<Board | null>, values: Values, ms: number) {
  const last = useRef(values);
  useEffect(() => {
    if (last.current === values) return;
    last.current = values;
    board.current?.move(values, ms);
  }, [board, values, ms]);
}
