// The one interface the web app talks to. The server implements it with the FAA
// stream; the demo implements it in the browser with made-up flights.
import { parseIdent } from "./airlines.ts";
import { DEMO_TRACKED, mockWorld } from "./mock.ts";
import { predict } from "./predict.ts";
import type { FaaProgram, FlightDetail, FlightSnapshot, SourceStatus, TrackedFlight } from "./types.ts";

export interface FlightService {
  list(): Promise<Array<{ tracked: TrackedFlight; flight: FlightSnapshot | null; detail: FlightDetail }>>;
  add(ident: string, date: string, note: string | null): Promise<TrackedFlight>;
  remove(id: number): Promise<void>;
  detail(id: number): Promise<FlightDetail | null>;
  programs(): Promise<FaaProgram[]>;
  status(): Promise<SourceStatus>;
  /** Which street map to draw under the flight path, and its browser key. */
  mapConfig(): Promise<MapConfig>;
}

export type MapConfig = { provider: "google"; key: string } | { provider: "apple"; key: string } | { provider: "none" };

export class InvalidIdent extends Error {}

export function programsFor(programs: FaaProgram[], f: FlightSnapshot | null): FaaProgram[] {
  if (!f) return [];
  return programs.filter((p) => p.airport === f.origin.airport || p.airport === f.destination.airport);
}

/** In-memory service over the made-up demo world. Used by the preview and by `FLIGHTS_SOURCE=mock`. */
export class MockService implements FlightService {
  private tracked: TrackedFlight[];
  private nextId: number;
  private clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
    const w = mockWorld(clock());
    this.tracked = DEMO_TRACKED.map((t, i) => ({ id: i + 1, ident: t.ident, date: w.flights.find((f) => f.ident === t.ident)!.date, note: t.note }));
    this.nextId = this.tracked.length + 1;
  }

  async list() {
    const out = [];
    for (const t of this.tracked) {
      const detail = (await this.detail(t.id))!;
      out.push({ tracked: t, flight: detail.flight, detail });
    }
    return out;
  }

  async add(ident: string, date: string, note: string | null) {
    const p = parseIdent(ident);
    if (!p) throw new InvalidIdent("not a flight number");
    const t = { id: this.nextId++, ident: p.ident, date, note };
    this.tracked.push(t);
    return t;
  }

  async remove(id: number) {
    this.tracked = this.tracked.filter((t) => t.id !== id);
  }

  async detail(id: number): Promise<FlightDetail | null> {
    const tracked = this.tracked.find((t) => t.id === id);
    if (!tracked) return null;
    const now = this.clock();
    const w = mockWorld(now);
    const flight = w.flights.find((f) => f.ident === tracked.ident && f.date === tracked.date) ?? null;
    const inbound = flight?.registration
      ? w.flights.find((f) => f !== flight && f.registration === flight.registration && f.destination.airport === flight.origin.airport) ?? null
      : null;
    const programs = programsFor(w.programs, flight);
    return {
      tracked,
      flight,
      inbound,
      prediction: flight ? predict(flight, inbound, programs, now) : null,
      programs,
      events: flight ? w.events[flight.ident] ?? [] : [],
    };
  }

  async programs() {
    return mockWorld(this.clock()).programs;
  }

  async mapConfig(): Promise<MapConfig> {
    return { provider: "none" };
  }

  async status(): Promise<SourceStatus> {
    return {
      flights: { name: "Demo data", live: false, detail: "Made-up flights. The FAA stream (SWIM SFDPS) plugs in here once the FAA account is set up." },
      gates: { name: "Demo data", live: false, detail: "Gates and baggage claims aren't in FAA data. AeroDataBox fills them in, plus the tail number a day ahead." },
      faa: { name: "Demo data", live: false, detail: "On the server this is the FAA's free airport status feed." },
      stream: { received: 1_284_903, kept: 412, since: new Date(this.clock() - 6 * 3_600_000).toISOString() },
    };
  }
}
