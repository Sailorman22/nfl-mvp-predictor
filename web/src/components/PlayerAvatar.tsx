import { useState, type CSSProperties } from "react";
import { headshotSrc } from "../lib/headshot";
import { initials, inkOn, teamColors } from "../lib/teams";

export interface PlayerAvatarProps {
  name: string;
  team: string;
  /** Official headshot (candidate.headshot_url from nflreadpy player_stats). */
  src?: string | null;
  /** Diameter in px. */
  size?: number;
  /** Visual treatment: circular chip or a taller rounded portrait (podium/hero). */
  variant?: "circle" | "portrait";
  className?: string;
}

/**
 * Player headshot with a crisp initials + team-color fallback.
 *
 * The initials layer always renders underneath; the photo fades in on top once it
 * loads, so there's no blank flash while loading and nothing broken if the URL is
 * missing or fails (onError hides the image for that URL).
 */
export function PlayerAvatar({ name, team, src, size = 44, variant = "circle", className = "" }: PlayerAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const height = variant === "portrait" ? Math.round(size * 1.2) : size;
  const url = headshotSrc(src, size, height, variant === "portrait" ? 0.6 : 0.7);
  const showImg = url !== null && failedSrc !== url;
  const { primary, secondary } = teamColors(team);

  const style = {
    "--avatar-size": `${size}px`,
    "--team-1": primary,
    "--team-2": secondary,
    "--team-ink": inkOn(primary),
  } as CSSProperties;

  return (
    <span
      className={`avatar avatar--${variant} ${showImg && loadedSrc === url ? "is-loaded" : ""} ${className}`}
      style={style}
      role="img"
      aria-label={`${name}, ${team}`}
    >
      <span className="avatar-initials" aria-hidden>
        {initials(name)}
      </span>
      {showImg && (
        <img
          key={url}
          className="avatar-img"
          src={url}
          alt=""
          width={size}
          height={height}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={() => setLoadedSrc(url)}
          onError={() => setFailedSrc(url)}
        />
      )}
    </span>
  );
}
