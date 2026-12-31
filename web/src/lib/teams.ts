// NFL team colors, plus a version of each that stays readable on a dark page.

export interface TeamColors {
  primary: string;
  secondary: string;
}

const TEAM_COLORS: Record<string, TeamColors> = {
  ARI: { primary: "#97233F", secondary: "#FFB612" },
  ATL: { primary: "#A71930", secondary: "#000000" },
  BAL: { primary: "#241773", secondary: "#9E7C0C" },
  BUF: { primary: "#00338D", secondary: "#C60C30" },
  CAR: { primary: "#0085CA", secondary: "#101820" },
  CHI: { primary: "#0B162A", secondary: "#C83803" },
  CIN: { primary: "#FB4F14", secondary: "#000000" },
  CLE: { primary: "#311D00", secondary: "#FF3C00" },
  DAL: { primary: "#003594", secondary: "#869397" },
  DEN: { primary: "#FB4F14", secondary: "#002244" },
  DET: { primary: "#0076B6", secondary: "#B0B7BC" },
  GB: { primary: "#203731", secondary: "#FFB612" },
  HOU: { primary: "#03202F", secondary: "#A71930" },
  IND: { primary: "#002C5F", secondary: "#A2AAAD" },
  JAX: { primary: "#006778", secondary: "#D7A22A" },
  KC: { primary: "#E31837", secondary: "#FFB81C" },
  LV: { primary: "#000000", secondary: "#A5ACAF" },
  LAC: { primary: "#0080C6", secondary: "#FFC20E" },
  LAR: { primary: "#003594", secondary: "#FFA300" },
  MIA: { primary: "#008E97", secondary: "#FC4C02" },
  MIN: { primary: "#4F2683", secondary: "#FFC62F" },
  NE: { primary: "#002244", secondary: "#C60C30" },
  NO: { primary: "#D3BC8D", secondary: "#101820" },
  NYG: { primary: "#0B2265", secondary: "#A71930" },
  NYJ: { primary: "#125740", secondary: "#FFFFFF" },
  PHI: { primary: "#004C54", secondary: "#A5ACAF" },
  PIT: { primary: "#FFB612", secondary: "#101820" },
  SF: { primary: "#AA0000", secondary: "#B3995D" },
  SEA: { primary: "#002244", secondary: "#69BE28" },
  TB: { primary: "#D50A0A", secondary: "#34302B" },
  TEN: { primary: "#0C2340", secondary: "#4B92DB" },
  WAS: { primary: "#5A1414", secondary: "#FFB612" },
};

// Historical / alternate abbreviations seen in nflverse data.
const ALIASES: Record<string, string> = { LA: "LAR", OAK: "LV", SD: "LAC", STL: "LAR", WSH: "WAS", JAC: "JAX" };

const FALLBACK: TeamColors = { primary: "#27405f", secondary: "#a3b3c8" };

export function teamColors(team: string | null | undefined): TeamColors {
  const key = (team ?? "").toUpperCase();
  return TEAM_COLORS[ALIASES[key] ?? key] ?? FALLBACK;
}

/** Relative luminance (WCAG) of a #rrggbb color. */
function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** A bright version of the team's main color that reads clearly on near-black. */
export function teamInk(team: string): string {
  const { primary, secondary } = teamColors(team);
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const chroma = (hex: string) => Math.max(...rgb(hex)) - Math.min(...rgb(hex));
  // Navy and black sides disappear at night, so those teams use their other color.
  const c = rgb(chroma(primary) >= 100 || chroma(primary) > chroma(secondary) ? primary : secondary);
  const peak = Math.max(...c);
  if (chroma(primary) < 30 && chroma(secondary) < 30) return "#d5dbe0";
  // Stretch to full brightness first to keep the hue, then mix in white as needed.
  let vivid = c.map((v) => (v * 255) / peak);
  const hex = () => `#${vivid.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
  while (luminance(hex()) < 0.3) vivid = vivid.map((v) => v + (255 - v) * 0.06);
  return hex();
}
