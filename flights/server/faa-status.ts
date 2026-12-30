// The FAA's public airport status feed: ground stops, ground delay programs,
// general delays and closures. Free, no key, one small XML document for the whole country.
import { toIata } from "../shared/airports.ts";
import type { FaaProgram } from "../shared/types.ts";

export const FAA_STATUS_URL = "https://nasstatus.faa.gov/api/airport-status-information";

const tag = (xml: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1]?.trim() ?? "";
const all = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "gi"))].map((m) => m[1]);
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** "1 hour and 11 minutes" -> 71, "37 minutes" -> 37 */
export function minutesOf(text: string): number | null {
  if (!text) return null;
  const h = /(\d+)\s*hour/i.exec(text);
  const m = /(\d+)\s*min/i.exec(text);
  if (!h && !m) return null;
  return (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
}

/** "12:30 pm EST" on the day of the update -> ISO time. Best effort; null if unreadable. */
function clockTime(text: string, updated: Date): string | null {
  const m = /(\d{1,2}):(\d{2})\s*(am|pm)\s*([A-Z]{3})?/i.exec(text);
  if (!m) return null;
  const offsets: Record<string, number> = { EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7, AKST: -9, HST: -10, UTC: 0, GMT: 0, Z: 0 };
  let hour = Number(m[1]) % 12;
  if (m[3].toLowerCase() === "pm") hour += 12;
  const off = offsets[(m[4] ?? "UTC").toUpperCase()] ?? 0;
  const d = new Date(updated);
  d.setUTCHours(hour - off, Number(m[2]), 0, 0);
  if (d.getTime() < updated.getTime() - 6 * 3_600_000) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

export function parseFaaStatus(xml: string): FaaProgram[] {
  const updated = new Date(Date.parse(tag(xml, "Update_Time")) || Date.now());
  const out: FaaProgram[] = [];
  for (const block of all(xml, "Delay_type")) {
    const name = tag(block, "Name").toLowerCase();
    if (name.includes("ground stop")) {
      for (const p of all(block, "Program")) {
        const until = tag(p, "End_Time");
        out.push({ airport: toIata(tag(p, "ARPT")), kind: "ground_stop", reason: decode(tag(p, "Reason")), detail: until ? `Until ${until}` : "Ground stop", minutes: null, until: clockTime(until, updated) });
      }
    } else if (name.includes("ground delay")) {
      for (const p of all(block, "Ground_Delay")) {
        const avg = tag(p, "Avg"), max = tag(p, "Max");
        out.push({ airport: toIata(tag(p, "ARPT")), kind: "ground_delay", reason: decode(tag(p, "Reason")), detail: `Average delay ${avg}${max ? `, max ${max}` : ""}`, minutes: minutesOf(avg), until: null });
      }
    } else if (name.includes("arrival/departure")) {
      for (const d of all(block, "Delay")) {
        const ad = /<Arrival_Departure\s+Type="(\w+)"/i.exec(d)?.[1]?.toLowerCase() ?? "departure";
        const min = tag(d, "Min"), max = tag(d, "Max"), trend = tag(d, "Trend");
        out.push({ airport: toIata(tag(d, "ARPT")), kind: ad === "arrival" ? "arrival_delay" : "departure_delay", reason: decode(tag(d, "Reason")), detail: `${ad === "arrival" ? "Arrivals" : "Departures"} ${min} to ${max}${trend ? `, ${trend.toLowerCase()}` : ""}`, minutes: minutesOf(min), until: null });
      }
    } else if (name.includes("closure")) {
      for (const a of all(block, "Airport")) {
        // Most closures are NOTAMs about private (general aviation) flights, which don't touch airline trips.
        if (/TRANSIENT GA|NON SKED/i.test(tag(a, "Reason"))) continue;
        out.push({ airport: toIata(tag(a, "ARPT")), kind: "closure", reason: decode(tag(a, "Reason")), detail: `Reopens ${tag(a, "Reopen")}`, minutes: null, until: null });
      }
    }
  }
  return out;
}

/** Fetches the feed at most every two minutes; on failure keeps serving the last good copy. */
export class FaaStatusFeed {
  private cache: { at: number; programs: FaaProgram[] } | null = null;
  private fetcher: typeof fetch;
  lastError: string | null = null;
  constructor(fetcher: typeof fetch = fetch) {
    this.fetcher = fetcher;
  }
  async programs(): Promise<FaaProgram[]> {
    if (this.cache && Date.now() - this.cache.at < 120_000) return this.cache.programs;
    try {
      const res = await this.fetcher(FAA_STATUS_URL, { headers: { accept: "application/xml" }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const programs = parseFaaStatus(await res.text());
      this.cache = { at: Date.now(), programs };
      this.lastError = null;
      return programs;
    } catch (e: any) {
      this.lastError = String(e?.message ?? e);
      return this.cache?.programs ?? [];
    }
  }
}
