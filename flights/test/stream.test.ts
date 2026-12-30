import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LiveService } from "../server/live.ts";
import { loadConfig } from "../server/config.ts";
import { Store, legKey, openDb } from "../server/store.ts";
import { StreamFilter } from "../server/stream.ts";

const fixture = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-30T16:31:00Z");

function setup() {
  const store = new Store(openDb(":memory:"));
  store.addTracked("WN 2187", "SWA2187", "2026-12-30", null);
  const filter = new StreamFilter(store);
  filter.refreshWatchList(NOW);
  const cfg = { ...loadConfig({ NODE_ENV: "test" } as any), source: "swim" as const, faaStatus: "off" as const };
  const live = new LiveService(cfg, store, filter, { connected: true, lastMessageAt: null, error: null }, null, null);
  return { store, filter, live };
}

test("keeps your flight, drops everyone else's", () => {
  const { store, filter } = setup();
  const kept = filter.handle(fixture("sfdps-mixed.xml"), NOW);
  assert.equal(kept, 1);
  assert.equal(filter.received, 2);
  const leg = store.leg(legKey("SWA2187", "2026-12-30"))!;
  assert.equal(leg.origin.airport, "ABQ");
  assert.equal(leg.destination.airport, "DEN");
  assert.equal(leg.registration, "N8817L");
  assert.equal(store.leg(legKey("UAL900", "2026-12-30")), null);
});

test("once the tail is known, the plane flying in is kept too and becomes the inbound", async () => {
  const { store, filter, live } = setup();
  filter.handle(fixture("sfdps-mixed.xml"), NOW);
  assert.deepEqual(filter.watching().tails, ["N8817L"]);
  assert.equal(filter.handle(fixture("sfdps-inbound.xml"), NOW), 2);
  const inbound = store.leg(legKey("SWA1440", "2026-12-30"))!;
  assert.equal(inbound.phase, "airborne");
  assert.equal(inbound.position?.altitudeFt, 34000);
  assert.ok(store.events(legKey("SWA1440", "2026-12-30")).some((e) => e.kind === "delay" && e.text.includes("12 min later")));

  const d = (await live.detail(1))!;
  assert.equal(d.flight?.ident, "WN 2187");
  assert.equal(d.inbound?.callsign, "SWA1440");
  assert.ok(d.prediction);
});

test("removing a flight stops keeping its messages", async () => {
  const { filter, live } = setup();
  await live.remove(1);
  assert.equal(filter.handle(fixture("sfdps-mixed.xml"), NOW), 0);
});
