import type { Candidate } from "../types";

export const pct = (p: number | null | undefined, digits = 1): string => {
  if (p === null || p === undefined || Number.isNaN(p)) return "—";
  const v = p * 100;
  if (v > 0 && v < 0.1) return "<0.1%";
  return `${v.toFixed(digits)}%`;
};

export const num = (n: number | null | undefined, digits = 0): string =>
  n === null || n === undefined || Number.isNaN(n)
    ? "—"
    : n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const signed = (n: number, digits = 2): string => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(digits)}`;

export const ordinal = (n: number): string => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

/** American odds string from an implied probability (used only when the feed lacks odds). */
export const americanFromProb = (p: number): string => {
  if (p <= 0 || p >= 1) return "—";
  return p >= 0.5 ? `${Math.round((-100 * p) / (1 - p))}` : `+${Math.round((100 * (1 - p)) / p)}`;
};

export interface StatLine {
  label: string;
  value: string;
}

/** Position-appropriate yardage + TD headline numbers. */
export function headlineStats(c: Candidate): { yards: number; yardsLabel: string; tds: number } {
  const s = c.stats;
  if (c.position === "QB") {
    return { yards: s.passing_yards + s.rushing_yards, yardsLabel: "Pass+Rush Yds", tds: s.total_tds };
  }
  if (c.position === "WR" || c.position === "TE") {
    return { yards: s.receiving_yards, yardsLabel: "Rec Yds", tds: s.total_tds };
  }
  return { yards: s.scrimmage_yards, yardsLabel: "Scrim Yds", tds: s.total_tds };
}

export function statLines(c: Candidate): StatLine[] {
  const s = c.stats;
  if (c.position === "QB") {
    return [
      { label: "Pass Yds", value: num(s.passing_yards) },
      { label: "Pass TD", value: num(s.passing_tds) },
      { label: "INT", value: num(s.interceptions) },
      { label: "Rush Yds", value: num(s.rushing_yards) },
      { label: "EPA/play", value: s.epa_per_play.toFixed(2) },
      { label: "CPOE", value: s.cpoe === null ? "—" : signed(s.cpoe, 1) },
    ];
  }
  if (c.position === "WR" || c.position === "TE") {
    return [
      { label: "Rec", value: num(s.receptions) },
      { label: "Rec Yds", value: num(s.receiving_yards) },
      { label: "Rec TD", value: num(s.receiving_tds) },
      { label: "Total EPA", value: s.total_epa.toFixed(1) },
      { label: "Yds/Game", value: (s.receiving_yards / Math.max(1, c.games)).toFixed(1) },
      { label: "EPA/play", value: s.epa_per_play.toFixed(2) },
    ];
  }
  return [
    { label: "Rush Yds", value: num(s.rushing_yards) },
    { label: "Rec Yds", value: num(s.receiving_yards) },
    { label: "Scrim Yds", value: num(s.scrimmage_yards) },
    { label: "Total TD", value: num(s.total_tds) },
    { label: "Total EPA", value: s.total_epa.toFixed(1) },
    { label: "EPA/play", value: s.epa_per_play.toFixed(2) },
  ];
}

export const formatDateTime = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC",
    timeZoneName: "short",
  });
};
