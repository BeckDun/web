import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AeroDataBox } from "../server/aerodatabox.ts";
import { loadConfig } from "../server/config.ts";
import { LiveService } from "../server/live.ts";
import { Store, openDb } from "../server/store.ts";

const fixture = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

/** A stand-in for AeroDataBox: answers by flight number or tail from the fixtures, and counts calls. */
function fakeFetch() {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(String(url));
    const body = String(url).includes("/flights/reg/") ? fixture("aerodatabox-tail.json") : fixture("aerodatabox-flight.json");
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

function setup() {
  const store = new Store(openDb(":memory:"));
  store.addTracked("WN 2187", "SWA2187", "2026-12-30", null);
  const { f, calls } = fakeFetch();
  const adb = new AeroDataBox("test-key", store, 90, f);
  const cfg = { ...loadConfig({ NODE_ENV: "test", FLIGHTS_SOURCE: "aerodatabox", FLIGHTS_AERODATABOX_KEY: "test-key" } as any), faaStatus: "off" as const };
  return { store, calls, live: new LiveService(cfg, store, null, null, null, adb), adb };
}

test("without the FAA stream, AeroDataBox gives the flight, its gates and the plane flying in", async () => {
  const { live, calls } = setup();
  const d = (await live.detail(1))!;
  assert.equal(d.flight?.origin.gateName, "A7");
  assert.equal(d.flight?.destination.baggage, "9");
  assert.equal(d.flight?.registration, "N8817L");
  assert.deepEqual(d.flight?.sources, ["AeroDataBox"]);
  // The plane's legs that day: the one into ABQ before 18:00 is WN 1440, 49 min late.
  assert.equal(d.inbound?.ident, "WN 1440");
  assert.equal(d.inbound?.phase, "airborne");
  assert.equal(d.inbound?.destination.gate.estimated, "2026-12-30T17:44:00.000Z");
  // Lands 17:44 plus about 40 min to turn it: leaves around 18:24, 24 min late.
  assert.equal(d.prediction?.risk, "watch");
  assert.equal(d.prediction?.delayMinutes, 24);
  assert.ok(calls.some((u) => u.includes("/flights/number/WN2187/2026-12-30")));
  assert.ok(calls.some((u) => u.includes("/flights/reg/N8817L/2026-12-30")));
  assert.ok(calls.every((u) => !u.includes("test-key")), "the key goes in a header, never the URL");
});

test("repeat views are served from the cache, and the monthly cap holds", async () => {
  const { live, calls, store, adb } = setup();
  await live.detail(1);
  await live.detail(1);
  assert.equal(calls.length, 2);
  assert.equal(adb.callsThisMonth(), 2);
  store.setMeta(`adb:${new Date().toISOString().slice(0, 7)}`, "90");
  const fresh = new AeroDataBox("k", store, 90, fakeFetch().f);
  assert.equal(await fresh.lookup("WN", "2187", "2026-12-31"), null);
});

test("a gate change shows on the timeline", async () => {
  const { live, store } = setup();
  await live.detail(1);
  store.setMeta("seen:SWA2187|2026-12-30", JSON.stringify({ depGate: "A3", arrGate: "C34", bags: "9", dep: "2026-12-30T18:00:00.000Z", phase: "scheduled" }));
  const d = (await live.detail(1))!;
  assert.ok(d.events.some((e) => e.text === "Departure gate changed from A3 to A7."));
});
