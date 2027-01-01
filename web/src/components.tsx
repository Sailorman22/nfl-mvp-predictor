import type { CSSProperties } from "react";
import { headshot } from "./lib/format";
import { teamColors } from "./lib/teams";

/** A player as a round photo magnet. */
export const Disc = ({ player }: { player: { team: string; headshot_url: string } }) => (
  <i className="disc" style={{ "--c": teamColors(player.team).primary } as CSSProperties}>
    <img src={headshot(player.headshot_url, 240)} alt="" loading="lazy" />
  </i>
);
