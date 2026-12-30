// Made-up flights for the preview. Times are built relative to "now" so the demo
// always shows one flight about to leave, one in the air, one tomorrow and one done.
// None of this is real: flight numbers, tails and gates are invented for the preview.
import { AIRPORTS } from "./airports.ts";
import type { Endpoint, FaaProgram, FlightEvent, FlightSnapshot, Phase, Position } from "./types.ts";

const MIN = 60_000;
const iso = (t: number) => new Date(Math.round(t / MIN) * MIN).toISOString();

function localDate(t: number, airportCode: string): string {
  const tz = AIRPORTS[airportCode]?.tz ?? "UTC";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

function endpoint(airport: string, sched: number, est: number | null, act: number | null, extra: Partial<Endpoint> = {}, taxi = 14): Endpoint {
  const off = (t: number | null) => (t == null ? null : iso(t + taxi * MIN));
  return {
    airport,
    gate: { scheduled: iso(sched), estimated: est == null ? null : iso(est), actual: act == null ? null : iso(act) },
    runway: { scheduled: off(sched), estimated: off(est), actual: off(act) },
    terminal: null,
    gateName: null,
    baggage: null,
    ...extra,
  };
}

function arrivalEndpoint(airport: string, sched: number, est: number | null, act: number | null, extra: Partial<Endpoint> = {}): Endpoint {
  const on = (t: number | null) => (t == null ? null : iso(t - 7 * MIN));
  return {
    airport,
    gate: { scheduled: iso(sched), estimated: est == null ? null : iso(est), actual: act == null ? null : iso(act) },
    runway: { scheduled: on(sched), estimated: on(est), actual: on(act) },
    terminal: null,
    gateName: null,
    baggage: null,
    ...extra,
  };
}

function along(from: string, to: string, f: number, now: number, alt: number, gs: number): Position {
  const a = AIRPORTS[from], b = AIRPORTS[to];
  const lat = a.lat + (b.lat - a.lat) * f;
  const lon = a.lon + (b.lon - a.lon) * f;
  const heading = (Math.atan2(b.lon - a.lon, b.lat - a.lat) * 180) / Math.PI;
  return { lat, lon, altitudeFt: alt, groundspeedKt: gs, heading: (heading + 360) % 360, at: iso(now) };
}

function snap(p: {
  ident: string; callsign: string; airline: string; phase: Phase; origin: Endpoint; destination: Endpoint;
  type: string; reg: string | null; position?: Position | null; progress?: number | null; now: number;
}): FlightSnapshot {
  return {
    ident: p.ident,
    callsign: p.callsign,
    date: localDate(Date.parse(p.origin.gate.scheduled!), p.origin.airport),
    airline: p.airline,
    phase: p.phase,
    origin: p.origin,
    destination: p.destination,
    aircraftType: p.type,
    registration: p.reg,
    position: p.position ?? null,
    progress: p.progress ?? null,
    updatedAt: iso(p.now),
    sources: ["Demo data"],
  };
}

export interface MockWorld {
  flights: FlightSnapshot[];
  programs: FaaProgram[];
  events: Record<string, FlightEvent[]>;
}

export function mockWorld(now = Date.now()): MockWorld {
  const h = 60 * MIN;
  const flights: FlightSnapshot[] = [];

  // 1. Leaves in 75 minutes, but the plane flying in from Phoenix is running late.
  const wnDep = now + 75 * MIN;
  flights.push(snap({
    ident: "WN 2187", callsign: "SWA2187", airline: "Southwest", phase: "scheduled", now,
    origin: endpoint("ABQ", wnDep, wnDep, null, { gateName: "A7" }),
    destination: arrivalEndpoint("DEN", wnDep + 85 * MIN, wnDep + 85 * MIN, null, { gateName: "C34" }),
    type: "B38M", reg: "N8817L",
  }));
  const inDep = now - 28 * MIN; // left Phoenix 47 min late
  flights.push(snap({
    ident: "WN 1440", callsign: "SWA1440", airline: "Southwest", phase: "airborne", now,
    origin: endpoint("PHX", inDep - 47 * MIN, inDep, inDep, { gateName: "C9" }),
    destination: arrivalEndpoint("ABQ", now + 3 * MIN, now + 50 * MIN, null, { gateName: "A7" }),
    type: "B38M", reg: "N8817L", progress: 0.3, position: along("PHX", "ABQ", 0.3, now, 34000, 452),
  }));

  // 2. In the air right now, a little ahead of schedule.
  const uaOut = now - 110 * MIN;
  flights.push(snap({
    ident: "UA 1534", callsign: "UAL1534", airline: "United", phase: "airborne", now,
    origin: endpoint("SFO", uaOut - 5 * MIN, uaOut, uaOut, { terminal: "3", gateName: "F12" }),
    destination: arrivalEndpoint("AUS", now + 95 * MIN, now + 88 * MIN, null, { gateName: "23", baggage: "6" }),
    type: "A320", reg: "N479UA", progress: 0.55, position: along("SFO", "AUS", 0.55, now, 37000, 488),
  }));

  // 3. Tomorrow morning. The airline hasn't picked the plane yet.
  const tomorrow = new Date(now + 24 * h);
  const aaDep = Date.parse(`${localDate(tomorrow.getTime(), "DFW")}T14:15:00Z`); // 8:15 AM Central
  flights.push(snap({
    ident: "AA 2210", callsign: "AAL2210", airline: "American", phase: "scheduled", now,
    origin: endpoint("DFW", aaDep, null, null, { terminal: "C" }),
    destination: arrivalEndpoint("ORD", aaDep + 140 * MIN, null, null, { terminal: "3" }),
    type: "B738", reg: null,
  }));

  // 4. Yesterday, landed early.
  const dlOut = now - 26 * h;
  flights.push(snap({
    ident: "DL 1180", callsign: "DAL1180", airline: "Delta", phase: "arrived", now,
    origin: endpoint("ATL", dlOut, dlOut, dlOut + 3 * MIN, { terminal: "S", gateName: "B21" }),
    destination: arrivalEndpoint("LAX", dlOut + 290 * MIN, dlOut + 278 * MIN, dlOut + 278 * MIN, { terminal: "3", gateName: "35", baggage: "4" }),
    type: "A321", reg: "N384DN", progress: 1,
  }));

  const programs: FaaProgram[] = [
    { airport: "DEN", kind: "ground_delay", reason: "snow and ice", detail: "Average delay 22 min, max 51 min", minutes: 22, until: iso(now + 5 * h) },
    { airport: "SFO", kind: "ground_delay", reason: "low ceilings", detail: "Average delay 41 min, max 1 hr 32 min", minutes: 41, until: iso(now + 3 * h) },
    { airport: "ORD", kind: "departure_delay", reason: "wind", detail: "Departures 16 to 30 min, increasing", minutes: 16, until: null },
    { airport: "LGA", kind: "ground_stop", reason: "equipment outage", detail: "Ground stop for flights headed to LGA", minutes: null, until: iso(now + 55 * MIN) },
  ];

  const ev = (t: number, kind: FlightEvent["kind"], text: string): FlightEvent => ({ at: iso(t), kind, text });
  const events: Record<string, FlightEvent[]> = {
    "WN 2187": [
      ev(now - 20 * h, "info", "Started tracking."),
      ev(now - 6 * h, "inbound", "Plane assigned: N8817L, flying in as WN 1440 from Phoenix."),
      ev(now - 40 * MIN, "inbound", "WN 1440 is 47 min late leaving Phoenix."),
      ev(now - 12 * MIN, "faa", "FAA ground delay program at DEN: average 22 min."),
      ev(now - 5 * MIN, "delay", "Forecast moved to about 35 min late. Southwest still shows on time."),
    ],
    "UA 1534": [
      ev(now - 30 * h, "info", "Started tracking."),
      ev(now - 3 * h, "gate", "Departure gate F12."),
      ev(uaOut, "departed", "Pushed back from F12, 5 min late."),
      ev(uaOut + 16 * MIN, "departed", "Took off from SFO."),
      ev(now - 20 * MIN, "info", "Arrival moved 7 min earlier. Baggage claim 6."),
    ],
    "AA 2210": [ev(now - 2 * h, "info", "Started tracking. The plane is usually assigned about a day before.")],
    "DL 1180": [
      ev(dlOut, "departed", "Pushed back from B21."),
      ev(dlOut + 278 * MIN, "arrived", "Arrived at gate 35, 12 min early."),
    ],
  };

  return { flights, programs, events };
}

export const DEMO_TRACKED = [
  { ident: "WN 2187", note: "Denver ski trip" },
  { ident: "UA 1534", note: null },
  { ident: "AA 2210", note: "Chicago" },
  { ident: "DL 1180", note: null },
];
