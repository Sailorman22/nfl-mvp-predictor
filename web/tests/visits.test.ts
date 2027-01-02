import assert from "node:assert/strict";
import { test } from "node:test";
import { checkVisit } from "../src/lib/visits.ts";

const SITE = "https://nflmvppredictor.vercel.app/";

function storage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

test("an ordinary visit counts, whatever else is in the address", () => {
  assert.deepEqual(checkVisit(SITE, storage()), { counted: true, url: SITE });
  const shared = `${SITE}?utm_source=x&q=a%20b#buzz`;
  assert.deepEqual(checkVisit(shared, storage()), { counted: true, url: shared });
});

test("?nocount leaves this visit and later ones out", () => {
  const store = storage();
  assert.equal(checkVisit(`${SITE}?nocount`, store).counted, false);
  assert.equal(checkVisit(SITE, store).counted, false);
});

test("?count undoes it", () => {
  const store = storage();
  checkVisit(`${SITE}?nocount`, store);
  assert.equal(checkVisit(`${SITE}?count`, store).counted, true);
  assert.equal(checkVisit(SITE, store).counted, true);
});

test("the switch leaves the address so a copied link never opts someone else out", () => {
  assert.equal(checkVisit(`${SITE}?nocount`, storage()).url, SITE);
  assert.equal(checkVisit(`${SITE}?utm_source=x&nocount=1#buzz`, storage()).url, `${SITE}?utm_source=x#buzz`);
});

test("blocked storage still honors the address and never breaks the page", () => {
  const refuse = () => {
    throw new Error("blocked");
  };
  const blocked = { getItem: refuse, setItem: refuse, removeItem: refuse };
  assert.equal(checkVisit(`${SITE}?nocount`, blocked).counted, false);
  assert.equal(checkVisit(SITE, blocked).counted, true);
});
