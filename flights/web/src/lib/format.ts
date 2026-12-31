import { airport } from "../../../shared/airports.ts";
import type { Endpoint, FlightSnapshot, Phase, Prediction, Risk } from "../../../shared/types.ts";

export function tzOf(code: string) {
  return airport(code)?.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function clock(iso: string | null | undefined, code: string) {
  if (!iso) return "--:--";
  return new Intl.DateTimeFormat("en-US", { timeZone: tzOf(code), hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function tzAbbr(iso: string | null | undefined, code: string) {
  if (!iso) return "";
  const part = new Intl.DateTimeFormat("en-US", { timeZone: tzOf(code), timeZoneName: "short" }).formatToParts(new Date(iso)).find((p) => p.type === "timeZoneName");
  return part?.value ?? "";
}

export function dayLabel(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  const today = new Date();
  const key = (x: Date) => x.toISOString().slice(0, 10);
  const t = key(today), y = key(new Date(today.getTime() - 86_400_000)), tm = key(new Date(today.getTime() + 86_400_000));
  const name = date === t ? "Today" : date === y ? "Yesterday" : date === tm ? "Tomorrow" : null;
  const long = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(d);
  return name ? `${name}, ${long}` : long;
}

export function minutes(n: number) {
  const a = Math.abs(Math.round(n));
  if (a < 60) return `${a} min`;
  const h = Math.floor(a / 60), m = a % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function relative(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "";
  const diff = (Date.parse(iso) - now) / 60_000;
  if (Math.abs(diff) < 1) return "now";
  return diff > 0 ? `in ${minutes(diff)}` : `${minutes(diff)} ago`;
}

/** The time to show for one end: actual, else estimate, else schedule; gate times first, wheels times as fallback. */
export function best(e: Endpoint) {
  return e.gate.actual ?? e.gate.estimated ?? e.gate.scheduled ?? e.runway.actual ?? e.runway.estimated ?? e.runway.scheduled;
}

export function lateBy(e: Endpoint) {
  const sched = Date.parse(e.gate.scheduled ?? e.runway.scheduled ?? "");
  const now = Date.parse(best(e) ?? "");
  if (!sched || !now) return 0;
  return Math.round((now - sched) / 60_000);
}

export const PHASE: Record<Phase, string> = {
  scheduled: "Scheduled",
  boarding: "Boarding",
  departed: "Departed",
  airborne: "In the air",
  landed: "Landed",
  arrived: "Arrived",
  cancelled: "Cancelled",
  diverted: "Diverted",
};

export const RISK: Record<Risk, { label: string; color: string; bg: string }> = {
  on_time: { label: "On time", color: "text-green", bg: "bg-green" },
  watch: { label: "Worth watching", color: "text-orange", bg: "bg-orange" },
  likely_late: { label: "Likely late", color: "text-red", bg: "bg-red" },
  cancelled: { label: "Cancelled", color: "text-gray", bg: "bg-gray" },
  done: { label: "", color: "text-ink", bg: "bg-ink" },
};

/** One headline per flight, the way you'd say it out loud. */
export function headline(f: FlightSnapshot, p: Prediction | null) {
  if (f.phase === "cancelled") return { text: "Cancelled", tone: "text-gray" };
  if (f.phase === "airborne") {
    const late = lateBy(f.destination);
    return { text: `Lands ${relative(best(f.destination))}${late >= 10 ? `, ${late} min late` : late <= -5 ? `, ${-late} min early` : ""}`, tone: late >= 15 ? "text-red" : "text-blue" };
  }
  if (f.phase === "landed" || f.phase === "arrived") {
    const late = lateBy(f.destination);
    return { text: late >= 10 ? `Arrived ${late} min late` : late <= -5 ? `Arrived ${-late} min early` : "Arrived on time", tone: "text-ink" };
  }
  if (p && p.risk !== "done") {
    if (p.risk === "likely_late") return { text: `Forecast ${p.delayMinutes} min late`, tone: "text-red" };
    if (p.risk === "watch") return { text: p.delayMinutes >= 5 ? `Forecast ${p.delayMinutes} min late` : "On time, tight connection for the plane", tone: "text-orange" };
    return { text: `On time, leaves ${relative(best(f.origin))}`, tone: "text-green" };
  }
  return { text: PHASE[f.phase], tone: "text-ink" };
}
