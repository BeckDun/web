// Optional: schedules, gates, terminals and baggage claims, which the FAA stream
// doesn't carry. AeroDataBox's free plan (400 units a month, non-commercial, with
// attribution) is enough for a handful of trips, so calls are cached and capped.
import { toIata } from "../shared/airports.ts";
import type { Endpoint } from "../shared/types.ts";
import type { Store } from "./store.ts";

export interface ScheduleInfo {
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

export function mapAeroDataBox(json: unknown): ScheduleInfo | null {
  const f = Array.isArray(json) ? json[0] : null;
  if (!f?.departure?.airport || !f?.arrival?.airport) return null;
  const end = (e: any, arrival: boolean) => ({
    airport: toIata(e.airport.iata ?? e.airport.icao ?? "?"),
    gate: { scheduled: utc(e.scheduledTime), estimated: utc(e.revisedTime), actual: null },
    terminal: e.terminal ?? null,
    gateName: e.gate ?? null,
    baggage: arrival ? e.baggageBelt ?? null : null,
  });
  return {
    origin: end(f.departure, false),
    destination: end(f.arrival, true),
    registration: f.aircraft?.reg ? String(f.aircraft.reg).replace(/-/g, "").toUpperCase() : null,
    aircraftType: f.aircraft?.model ?? null,
    cancelled: /cancel/i.test(f.status ?? ""),
  };
}

export class AeroDataBox {
  private cache = new Map<string, { at: number; info: ScheduleInfo | null }>();
  private key: string;
  private store: Store;
  private monthlyLimit: number;
  private fetcher: typeof fetch;

  constructor(key: string, store: Store, monthlyLimit = 350, fetcher: typeof fetch = fetch) {
    this.key = key;
    this.store = store;
    this.monthlyLimit = monthlyLimit;
    this.fetcher = fetcher;
  }

  callsThisMonth(): number {
    return Number(this.store.getMeta(`adb:${new Date().toISOString().slice(0, 7)}`) ?? 0);
  }

  /** Refreshes at most every 30 minutes per flight, and stops at the monthly cap. */
  async lookup(airline: string, number: string, date: string): Promise<ScheduleInfo | null> {
    const k = `${airline}${number}|${date}`;
    const hit = this.cache.get(k);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.info;
    if (this.callsThisMonth() >= this.monthlyLimit) return hit?.info ?? null;
    try {
      const res = await this.fetcher(`https://${HOST}/flights/number/${encodeURIComponent(airline + number)}/${date}?withAircraftImage=false&withLocation=false`, {
        headers: { "x-rapidapi-key": this.key, "x-rapidapi-host": HOST },
        signal: AbortSignal.timeout(10_000),
      });
      this.store.setMeta(`adb:${new Date().toISOString().slice(0, 7)}`, String(this.callsThisMonth() + 1));
      const info = res.ok ? mapAeroDataBox(await res.json()) : null;
      this.cache.set(k, { at: Date.now(), info });
      return info;
    } catch {
      return hit?.info ?? null;
    }
  }
}
