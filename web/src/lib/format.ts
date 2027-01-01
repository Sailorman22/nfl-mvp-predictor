export const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
export const num = (n: number) => Math.round(n).toLocaleString("en-US");

/** "Jaxon Smith-Njigba" -> "Smith-Njigba", "Deebo Samuel Sr." -> "Samuel Sr." */
export const lastName = (name: string) => name.split(" ").slice(1).join(" ");

export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

export const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Ask the NFL's image host for a display-size copy. The originals are about 3,400 pixels wide. */
export const headshot = (url: string, width: number) =>
  url.replace(/\/image\/upload\/[^/]*\//, `/image/upload/f_auto,q_auto,w_${width}/`);

export const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n] ?? "th"}`;
