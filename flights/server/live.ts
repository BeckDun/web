// The real service: FAA stream data for your flights, plus the optional schedule
// and gate source, plus FAA airport programs, combined into one view per flight.
import { parseIdent } from "../shared/airlines.ts";
import { mockWorld } from "../shared/mock.ts";
import { predict } from "../shared/predict.ts";
import { InvalidIdent, programsFor, type FlightService, type MapConfig } from "../shared/service.ts";
import type { FaaProgram, FlightDetail, FlightSnapshot, SourceStatus } from "../shared/types.ts";
import type { AeroDataBox, ScheduleInfo } from "./aerodatabox.ts";
import type { Config } from "./config.ts";
import type { FaaStatusFeed } from "./faa-status.ts";
import { legKey, type Store } from "./store.ts";
import type { StreamFilter } from "./stream.ts";
import type { SwimStatus } from "./swim.ts";

const blank = (airport: string) => ({
  airport,
  gate: { scheduled: null, estimated: null, actual: null },
  runway: { scheduled: null, estimated: null, actual: null },
  terminal: null,
  gateName: null,
  baggage: null,
});

/** FAA data wins for what happens in the air; the schedule source fills in gates and the timetable. */
export function merge(ident: string, date: string, stream: FlightSnapshot | null, sched: ScheduleInfo | null): FlightSnapshot | null {
  if (!stream && !sched) return null;
  const p = parseIdent(ident) ?? { ident, callsign: sched?.callsign ?? ident.replace(/\s+/g, ""), airlineName: ident.split(" ")[0] };
  const s: FlightSnapshot = stream
    ? structuredClone(stream)
    : {
        ident: p.ident,
        callsign: p.callsign,
        date,
        airline: p.airlineName,
        phase: "scheduled",
        origin: blank(sched!.origin.airport),
        destination: blank(sched!.destination.airport),
        aircraftType: null,
        registration: null,
        position: null,
        progress: null,
        updatedAt: new Date().toISOString(),
        sources: [],
      };
  s.ident = p.ident;
  s.airline = p.airlineName;
  if (sched) {
    for (const side of ["origin", "destination"] as const) {
      const from = sched[side], to = s[side];
      if (to.airport === "?") to.airport = from.airport;
      to.gate.scheduled ??= from.gate?.scheduled ?? null;
      to.gate.estimated = from.gate?.estimated ?? to.gate.estimated;
      to.gate.actual ??= from.gate?.actual ?? null;
      // Takeoff and landing times from the FAA stream win when there are any.
      to.runway.estimated ??= from.runway?.estimated ?? null;
      to.terminal = from.terminal ?? to.terminal;
      to.gateName = from.gateName ?? to.gateName;
      to.baggage = from.baggage ?? to.baggage;
    }
    s.registration ??= sched.registration;
    s.aircraftType ??= sched.aircraftType;
    if (!stream && sched.phase) s.phase = sched.phase;
    if (sched.cancelled) s.phase = "cancelled";
    s.sources = [...s.sources, stream ? "AeroDataBox (schedule, gates)" : "AeroDataBox"];
  }
  if (s.phase === "landed" && s.destination.gate.actual) s.phase = "arrived";
  return s;
}

export class LiveService implements FlightService {
  private cfg: Config;
  private store: Store;
  private filter: StreamFilter | null;
  private swimStatus: SwimStatus | null;
  private faa: FaaStatusFeed | null;
  private gates: AeroDataBox | null;

  constructor(cfg: Config, store: Store, filter: StreamFilter | null, swimStatus: SwimStatus | null, faa: FaaStatusFeed | null, gates: AeroDataBox | null) {
    this.cfg = cfg;
    this.store = store;
    this.filter = filter;
    this.swimStatus = swimStatus;
    this.faa = faa;
    this.gates = gates;
  }

  private async allPrograms(): Promise<FaaProgram[]> {
    if (this.cfg.faaStatus === "off") return [];
    if (this.cfg.faaStatus === "mock" || !this.faa) return mockWorld().programs;
    return this.faa.programs();
  }

  async list() {
    const out = [];
    for (const t of this.store.tracked()) {
      const detail = (await this.detail(t.id))!;
      out.push({ tracked: t, flight: detail.flight, detail });
    }
    return out;
  }

  async add(ident: string, date: string, note: string | null) {
    const p = parseIdent(ident);
    if (!p) throw new InvalidIdent("not a flight number");
    const t = this.store.addTracked(p.ident, p.callsign, date, note);
    this.filter?.refreshWatchList();
    return t;
  }

  async remove(id: number) {
    this.store.removeTracked(id);
    this.filter?.refreshWatchList();
  }

  async detail(id: number): Promise<FlightDetail | null> {
    const t = this.store.getTracked(id);
    if (!t) return null;
    const p = parseIdent(t.ident)!;
    const key = legKey(t.callsign, t.date);
    const stream = this.store.leg(key);
    const soonFor = (iso: string | null | undefined) => {
      const d = Date.parse(iso ?? "");
      return Boolean(d) && Math.abs(d - Date.now()) < 3 * 3_600_000;
    };
    const sched = this.gates ? await this.gates.lookup(p.airline, p.number, t.date, soonFor(stream?.origin.runway.estimated ?? stream?.origin.runway.scheduled)) : null;
    const flight = merge(t.ident, t.date, stream, sched);

    // A tail learned from the schedule source joins the watch list, so the inbound
    // plane's messages are kept from now on.
    if (flight?.registration && !stream?.registration && this.filter) {
      const leg = stream ?? flight;
      this.store.saveLeg(key, { ...leg, registration: flight.registration });
      this.filter.refreshWatchList();
    }

    if (flight) this.noteChanges(key, flight);

    let inbound: FlightSnapshot | null = null;
    if (flight?.registration) {
      const dep = Date.parse(flight.origin.gate.scheduled ?? flight.origin.runway.scheduled ?? "") || Date.now();
      inbound =
        this.store
          .legsByTailInto(flight.registration, flight.origin.airport)
          .filter((l) => l.callsign !== flight.callsign)
          .find((l) => {
            const arr = Date.parse(l.destination.runway.estimated ?? l.destination.runway.actual ?? "");
            return arr && arr < dep + 3_600_000 && arr > dep - 18 * 3_600_000;
          }) ?? null;
      // Without the FAA stream (or before it has seen the plane), ask AeroDataBox for every leg
      // this tail flies that day and take the last one landing at your departure airport.
      if (!inbound && this.gates) {
        const legs = await this.gates.legsByTail(flight.registration, t.date, soonFor(new Date(dep).toISOString()));
        const into = legs
          .filter((l) => l.destination.airport === flight.origin.airport && l.number?.replace(/\s+/g, "") !== flight.ident.replace(/\s+/g, ""))
          .map((l) => ({ l, arr: Date.parse(l.destination.gate?.estimated ?? l.destination.gate?.scheduled ?? "") }))
          .filter(({ arr }) => arr && arr < dep + 3_600_000 && arr > dep - 18 * 3_600_000)
          .sort((a, b) => b.arr - a.arr)[0];
        if (into) inbound = merge(into.l.number ?? into.l.callsign ?? "?", t.date, null, into.l);
      }
    }
    const programs = programsFor(await this.allPrograms(), flight);
    const { id: _i, ...rest } = t as any;
    return {
      tracked: { id: t.id, ident: t.ident, date: t.date, note: rest.note ?? null },
      flight,
      inbound,
      prediction: flight ? predict(flight, inbound, programs) : null,
      programs,
      events: this.store.events(key),
    };
  }

  /** Adds timeline entries for gate changes and moved times that came from the schedule source. */
  private noteChanges(key: string, f: FlightSnapshot) {
    const now = {
      depGate: f.origin.gateName,
      arrGate: f.destination.gateName,
      bags: f.destination.baggage,
      dep: f.origin.gate.estimated,
      phase: f.phase,
    };
    const raw = this.store.getMeta(`seen:${key}`);
    this.store.setMeta(`seen:${key}`, JSON.stringify(now));
    if (!raw) return;
    const was = JSON.parse(raw) as typeof now;
    const at = new Date().toISOString();
    if (now.depGate && now.depGate !== was.depGate) this.store.addEvent(key, at, "gate", was.depGate ? `Departure gate changed from ${was.depGate} to ${now.depGate}.` : `Departure gate ${now.depGate}.`);
    if (now.arrGate && now.arrGate !== was.arrGate) this.store.addEvent(key, at, "gate", `Arrival gate ${now.arrGate}.`);
    if (now.bags && now.bags !== was.bags) this.store.addEvent(key, at, "info", `Baggage claim ${now.bags}.`);
    if (now.dep && was.dep && Math.abs(Date.parse(now.dep) - Date.parse(was.dep)) >= 5 * 60_000) {
      const diff = Math.round((Date.parse(now.dep) - Date.parse(was.dep)) / 60_000);
      this.store.addEvent(key, at, "delay", `${f.airline} moved the departure ${Math.abs(diff)} min ${diff > 0 ? "later" : "earlier"}.`);
    }
    if (now.phase === "cancelled" && was.phase !== "cancelled") this.store.addEvent(key, at, "cancelled", `${f.airline} cancelled the flight.`);
  }

  async programs() {
    return this.allPrograms();
  }

  async mapConfig(): Promise<MapConfig> {
    return this.cfg.map;
  }

  async status(): Promise<SourceStatus> {
    const swim = this.swimStatus;
    return {
      flights: swim
        ? { name: "FAA SWIM (SFDPS)", live: swim.connected, detail: swim.error ?? (swim.lastMessageAt ? `Last message ${swim.lastMessageAt}` : "Waiting for the first message") }
        : this.gates
          ? { name: "AeroDataBox", live: true, detail: "The FAA stream isn't connected yet, so flight times come from AeroDataBox." }
          : { name: "None", live: false, detail: "Set FLIGHTS_SOURCE=swim with the FAA queue details." },
      gates: this.gates
        ? { name: "AeroDataBox", live: true, detail: `${this.gates.callsThisMonth()} calls this month` }
        : { name: "None", live: false, detail: "Optional. Add FLIGHTS_AERODATABOX_KEY for gates, terminals and baggage claims." },
      faa: { name: "FAA airport status", live: this.cfg.faaStatus === "live" && !this.faa?.lastError, detail: this.faa?.lastError ?? (this.cfg.faaStatus === "live" ? "nasstatus.faa.gov, refreshed every 2 min" : this.cfg.faaStatus) },
      stream: this.filter ? { received: this.filter.received, kept: this.filter.kept, since: this.filter.since } : null,
    };
  }
}
