// Schedules, gates, terminals, baggage claims and the tail number a day ahead,
// which the FAA stream doesn't carry. It can also run alone until the FAA
// subscription is approved. AeroDataBox's free plan on RapidAPI gives 400 units a
// month (non-commercial, with attribution). A US flight-status call can count as
// several units, so calls are cached and capped at 90 a month by default.
import { toIata } from "../shared/airports.ts";
import type { Endpoint, Phase } from "../shared/types.ts";
import type { Store } from "./store.ts";

export interface ScheduleInfo {
  /** Flight number as AeroDataBox writes it, e.g. "WN 1440". */
  number: string | null;
  callsign: string | null;
  phase: Phase | null;
  origin: Partial<Endpoint> & { airport: string };
  destination: Partial<Endpoint> & { airport: string };
  registration: string | null;
  aircraftType: string | null;
  cancelled: boolean;
}

const HOST = "aerodatabox.p.rapidapi.com";

/** AeroDataBox writes UTC times like "2026-12-30 18:15Z". */
const utc = (t: any): string | null => {
  const s = t?.utc as string | undefined;
  if (!s) return null;
  const d = Date.parse(s.replace(" ", "T"));
  return Number.isNaN(d) ? null : new Date(d).toISOString();
};

/** AeroDataBox status words to our phases. */
function phaseOf(status: string | undefined): Phase | null {
  const s = (status ?? "").toLowerCase();
  if (!s) return null;
  if (s.includes("cancel")) return "cancelled";
  if (s.includes("divert")) return "diverted";
  if (s.includes("arrived")) return "arrived";
  if (s.includes("approach") || s.includes("enroute") || s.includes("departed")) return "airborne";
  if (s.includes("boarding") || s.includes("gateclosed")) return "boarding";
  return "scheduled";
}

/** Maps one AeroDataBox flight (or the first of a list). */
export function mapAeroDataBox(json: unknown): ScheduleInfo | null {
  const f: any = Array.isArray(json) ? json[0] : json;
  if (!f?.departure?.airport || !f?.arrival?.airport) return null;
  const phase = phaseOf(f.status);
  const end = (e: any, arrival: boolean) => ({
    airport: toIata(e.airport.iata ?? e.airport.icao ?? "?"),
    gate: {
      scheduled: utc(e.scheduledTime),
      estimated: utc(e.revisedTime),
      // AeroDataBox gives no separate "actual" field; once a leg has departed or arrived, its revised time is the actual one.
      actual: (arrival ? phase === "arrived" : phase === "airborne" || phase === "arrived") ? utc(e.revisedTime) : null,
    },
    runway: { scheduled: null, estimated: utc(e.runwayTime), actual: null },
    terminal: e.terminal ?? null,
    gateName: e.gate ?? null,
    baggage: arrival ? e.baggageBelt ?? null : null,
  });
  return {
    number: f.number ?? null,
    callsign: f.callSign ? String(f.callSign).replace(/\s+/g, "").toUpperCase() : null,
    phase,
    origin: end(f.departure, false),
    destination: end(f.arrival, true),
    registration: f.aircraft?.reg ? String(f.aircraft.reg).replace(/-/g, "").toUpperCase() : null,
    aircraftType: f.aircraft?.model ?? null,
    cancelled: phase === "cancelled",
  };
}

export function mapAll(json: unknown): ScheduleInfo[] {
  return Array.isArray(json) ? (json.map(mapAeroDataBox).filter(Boolean) as ScheduleInfo[]) : [];
}

export class AeroDataBox {
  private cache = new Map<string, { at: number; info: ScheduleInfo[] }>();
  private key: string;
  private store: Store;
  private monthlyLimit: number;
  private fetcher: typeof fetch;

  constructor(key: string, store: Store, monthlyLimit = 90, fetcher: typeof fetch = fetch) {
    this.key = key;
    this.store = store;
    this.monthlyLimit = monthlyLimit;
    this.fetcher = fetcher;
  }

  callsThisMonth(): number {
    return Number(this.store.getMeta(`adb:${new Date().toISOString().slice(0, 7)}`) ?? 0);
  }

  /**
   * One flight-status call, cached. Refreshes every 30 minutes, every 10 within
   * 3 hours of departure, and stops at the monthly cap so the free plan isn't exceeded.
   */
  private async search(searchBy: "number" | "reg", param: string, date: string, soon: boolean): Promise<ScheduleInfo[]> {
    const k = `${searchBy}:${param}|${date}`;
    const hit = this.cache.get(k);
    if (hit && Date.now() - hit.at < (soon ? 10 : 30) * 60_000) return hit.info;
    if (this.callsThisMonth() >= this.monthlyLimit) return hit?.info ?? [];
    try {
      const res = await this.fetcher(`https://${HOST}/flights/${searchBy}/${encodeURIComponent(param)}/${date}?withAircraftImage=false&withLocation=false`, {
        headers: { "x-rapidapi-key": this.key, "x-rapidapi-host": HOST },
        signal: AbortSignal.timeout(10_000),
      });
      this.store.setMeta(`adb:${new Date().toISOString().slice(0, 7)}`, String(this.callsThisMonth() + 1));
      const info = res.ok && res.status !== 204 ? mapAll(await res.json()) : [];
      this.cache.set(k, { at: Date.now(), info });
      return info;
    } catch {
      return hit?.info ?? [];
    }
  }

  /** The flight by its number on its departure date. */
  async lookup(airline: string, number: string, date: string, soon = false): Promise<ScheduleInfo | null> {
    return (await this.search("number", airline + number, date, soon))[0] ?? null;
  }

  /** Every leg one airplane flies on a date: how the inbound plane is found without the FAA stream. */
  async legsByTail(registration: string, date: string, soon = false): Promise<ScheduleInfo[]> {
    return this.search("reg", registration, date, soon);
  }
}
