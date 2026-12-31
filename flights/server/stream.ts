// Takes in the FAA stream and keeps only what matters for your flights.
//
// The SFDPS feed carries every IFR flight in US airspace (millions of messages a
// day). For each message we peek at two identifiers, the callsign and the tail,
// and drop it unless it's one of your flights or the airplane that will fly one of
// them. Only then is it parsed and saved.
import { AIRPORTS } from "../shared/airports.ts";
import { airlineName } from "../shared/airlines.ts";
import type { Endpoint, FlightSnapshot, Phase } from "../shared/types.ts";
import { parseFlight, peekIds, splitFlights, type StreamMessage } from "./sfdps.ts";
import { legKey, type Store } from "./store.ts";

const MIN = 60_000;

function localDate(iso: string, airport: string | null): string {
  const tz = (airport && AIRPORTS[airport]?.tz) || "UTC";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

const emptyEnd = (airport: string): Endpoint => ({
  airport,
  gate: { scheduled: null, estimated: null, actual: null },
  runway: { scheduled: null, estimated: null, actual: null },
  terminal: null,
  gateName: null,
  baggage: null,
});

const fmt = (iso: string, airport: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: AIRPORTS[airport]?.tz ?? "UTC", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export class StreamFilter {
  received = 0;
  kept = 0;
  since = new Date().toISOString();
  private callsigns = new Map<string, Set<string>>(); // callsign -> dates tracked
  private tails = new Set<string>();
  private store: Store;

  constructor(store: Store) {
    this.store = store;
    this.refreshWatchList();
  }

  /** Rebuilds the two lookup sets. Called when you add or remove a flight, and every few minutes. */
  refreshWatchList(now = Date.now()) {
    this.callsigns.clear();
    this.tails.clear();
    const from = new Date(now - 2 * 86_400_000).toISOString().slice(0, 10);
    const to = new Date(now + 3 * 86_400_000).toISOString().slice(0, 10);
    for (const t of this.store.trackedWithCallsign()) {
      if (t.date < from || t.date > to) continue;
      if (!this.callsigns.has(t.callsign)) this.callsigns.set(t.callsign, new Set());
      this.callsigns.get(t.callsign)!.add(t.date);
      const leg = this.store.leg(legKey(t.callsign, t.date));
      if (leg?.registration) this.tails.add(leg.registration);
    }
  }

  watching() {
    return { callsigns: [...this.callsigns.keys()], tails: [...this.tails] };
  }

  /** One message from the queue, which may hold many flights. Returns how many were kept. */
  handle(xml: string, now = Date.now()): number {
    let kept = 0;
    for (const f of splitFlights(xml)) {
      this.received++;
      const { callsign, registration } = peekIds(f);
      const mine = callsign && this.callsigns.has(callsign.toUpperCase());
      const myPlane = registration && this.tails.has(registration.toUpperCase());
      if (!mine && !myPlane) continue; // the other 99.9%
      const msg = parseFlight(f);
      if (!msg) continue;
      this.apply(msg, now);
      kept++;
    }
    this.kept += kept;
    return kept;
  }

  apply(msg: StreamMessage, now = Date.now()) {
    const when = msg.departureActual ?? msg.departureEstimated ?? msg.at;
    const date = localDate(when, msg.origin);
    const key = legKey(msg.callsign, date);
    const prev = this.store.leg(key);
    const s: FlightSnapshot = prev ?? {
      ident: msg.callsign,
      callsign: msg.callsign,
      date,
      airline: airlineName(msg.callsign.slice(0, 2)),
      phase: "scheduled",
      origin: emptyEnd(msg.origin ?? "?"),
      destination: emptyEnd(msg.destination ?? "?"),
      aircraftType: null,
      registration: null,
      position: null,
      progress: null,
      updatedAt: msg.at,
      sources: ["FAA SWIM (SFDPS)"],
    };
    const ev = (kind: Parameters<Store["addEvent"]>[2], text: string) => this.store.addEvent(key, msg.at, kind, text);

    if (msg.origin) s.origin.airport = msg.origin;
    if (msg.destination) s.destination.airport = msg.destination;
    if (msg.aircraftType) s.aircraftType = msg.aircraftType;
    if (msg.registration && msg.registration !== s.registration) {
      s.registration = msg.registration;
      this.tails.add(msg.registration);
      ev("inbound", `Plane assigned: ${msg.registration}.`);
    }
    if (msg.departureEstimated) {
      s.origin.runway.estimated = msg.departureEstimated;
      s.origin.runway.scheduled ??= msg.departureEstimated;
    }
    if (msg.departureActual && !s.origin.runway.actual) {
      s.origin.runway.actual = msg.departureActual;
      ev("departed", `Took off from ${s.origin.airport} at ${fmt(msg.departureActual, s.origin.airport)}.`);
    }
    if (msg.arrivalEstimated) {
      const before = s.destination.runway.estimated;
      s.destination.runway.estimated = msg.arrivalEstimated;
      s.destination.runway.scheduled ??= msg.arrivalEstimated;
      if (before && Math.abs(Date.parse(before) - Date.parse(msg.arrivalEstimated)) >= 5 * MIN) {
        const diff = Math.round((Date.parse(msg.arrivalEstimated) - Date.parse(before)) / MIN);
        ev("delay", `Landing estimate moved ${Math.abs(diff)} min ${diff > 0 ? "later" : "earlier"}, now ${fmt(msg.arrivalEstimated, s.destination.airport)}.`);
      }
    }
    if (msg.arrivalActual && !s.destination.runway.actual) {
      s.destination.runway.actual = msg.arrivalActual;
      ev("landed", `Landed at ${s.destination.airport} at ${fmt(msg.arrivalActual, s.destination.airport)}.`);
    }
    if (msg.position) s.position = msg.position;

    let phase: Phase = s.phase;
    if (msg.kind === "cancel") phase = "cancelled";
    else if (s.destination.runway.actual) phase = "landed";
    else if (s.origin.runway.actual || msg.kind === "track") phase = "airborne";
    if (phase === "cancelled" && s.phase !== "cancelled") ev("cancelled", "The FAA flight plan was cancelled.");
    s.phase = phase;

    // Progress along the route, from time flown over total time.
    const off = Date.parse(s.origin.runway.actual ?? ""), on = Date.parse(s.destination.runway.estimated ?? "");
    s.progress = phase === "landed" ? 1 : off && on && on > off ? Math.min(1, Math.max(0, (now - off) / (on - off))) : s.progress;
    s.updatedAt = msg.at;
    this.store.saveLeg(key, s);
  }
}
