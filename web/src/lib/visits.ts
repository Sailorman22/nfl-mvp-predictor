const KEY = "nocount";

/**
 * Should this visit be counted? Opening the site with `?nocount` leaves this browser out from then on,
 * and `?count` puts it back. `url` is the address without the switch, so a copied link stays clean.
 */
export function checkVisit(href: string, storage: Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const url = new URL(href);
  const off = url.searchParams.has("nocount");
  const on = url.searchParams.has("count");
  if (off || on) {
    url.searchParams.delete("nocount");
    url.searchParams.delete("count");
  }
  let skip = off;
  try {
    if (off) storage.setItem(KEY, "1");
    else if (on) storage.removeItem(KEY);
    else skip = storage.getItem(KEY) !== null;
  } catch {
    // Private windows can refuse storage. The address still decides this visit.
  }
  return { counted: !skip, url: off || on ? url.href : href };
}
