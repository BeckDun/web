import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseIdent } from "../shared/airlines.ts";
import { mockWorld } from "../shared/mock.ts";
import { predict } from "../shared/predict.ts";
import { MockService } from "../shared/service.ts";
import { minutesOf, parseFaaStatus } from "../server/faa-status.ts";
import { mapAeroDataBox } from "../server/aerodatabox.ts";

const fixture = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

test("flight numbers map to FAA callsigns", () => {
  assert.equal(parseIdent("wn2187")?.callsign, "SWA2187");
  assert.equal(parseIdent("UA 1534")?.ident, "UA 1534");
  assert.equal(parseIdent("AAL2210")?.ident, "AA 2210");
  assert.equal(parseIdent("hello"), null);
});

test("FAA airport status feed is read", () => {
  const p = parseFaaStatus(fixture("faa-status.xml"));
  const gs = p.find((x) => x.kind === "ground_stop")!;
  assert.equal(gs.airport, "ATL");
  assert.equal(gs.until, "2026-11-04T17:30:00.000Z"); // 12:30 pm EST
  const gdp = p.find((x) => x.kind === "ground_delay")!;
  assert.deepEqual([gdp.airport, gdp.minutes], ["SAN", 37]);
  assert.equal(p.find((x) => x.kind === "departure_delay")?.airport, "MIA");
  // Private-aircraft NOTAM closures are skipped, real closures kept.
  assert.deepEqual(p.filter((x) => x.kind === "closure").map((x) => x.airport), ["RNO"]);
  assert.equal(minutesOf("1 hour and 11 minutes"), 71);
});

test("forecast: a late inbound plane makes the flight likely late", () => {
  const now = Date.parse("2026-12-30T16:00:00Z");
  const w = mockWorld(now);
  const mine = w.flights.find((f) => f.ident === "WN 2187")!;
  const inbound = w.flights.find((f) => f.ident === "WN 1440")!;
  const p = predict(mine, inbound, w.programs.filter((x) => x.airport === "DEN"), now);
  assert.equal(p.risk, "likely_late");
  assert.ok(p.delayMinutes >= 30, `delay ${p.delayMinutes}`);
  assert.ok(p.reasons.some((r) => r.includes("WN 1440")));
  assert.ok(p.reasons.some((r) => r.includes("still lists it on time")));
});

test("forecast: no inbound and no programs means on time", () => {
  const now = Date.parse("2026-12-30T16:00:00Z");
  const mine = mockWorld(now).flights.find((f) => f.ident === "WN 2187")!;
  const p = predict(mine, null, [], now);
  assert.equal(p.risk, "on_time");
  assert.equal(p.delayMinutes, 0);
});

test("forecast: a ground stop at the origin holds the departure", () => {
  const now = Date.parse("2026-12-30T16:00:00Z");
  const mine = mockWorld(now).flights.find((f) => f.ident === "WN 2187")!;
  const until = new Date(Date.parse(mine.origin.gate.scheduled!) + 45 * 60_000).toISOString();
  const p = predict(mine, null, [{ airport: "ABQ", kind: "ground_stop", reason: "weather", detail: "", minutes: null, until }], now);
  assert.equal(p.delayMinutes, 45);
});

test("demo service lists, adds and removes flights", async () => {
  const s = new MockService(() => Date.parse("2026-12-30T16:00:00Z"));
  assert.equal((await s.list()).length, 4);
  const wn = (await s.list()).find((r) => r.tracked.ident === "WN 2187")!;
  assert.equal(wn.detail.inbound?.ident, "WN 1440");
  const t = await s.add("b6 101", "2027-01-05", null);
  assert.equal(t.ident, "B6 101");
  await s.remove(t.id);
  assert.equal((await s.list()).length, 4);
  await assert.rejects(() => s.add("nope", "2027-01-05", null));
});

test("AeroDataBox answers map to gates and tail", () => {
  const info = mapAeroDataBox(JSON.parse(fixture("aerodatabox-flight.json")))!;
  assert.equal(info.origin.gateName, "A7");
  assert.equal(info.destination.baggage, "9");
  assert.equal(info.registration, "N8817L");
  assert.equal(info.origin.gate!.scheduled, "2026-12-30T18:00:00.000Z");
});
