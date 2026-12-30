// Reads FAA SWIM SFDPS messages (en route flight data from ERAM, in FIXM XML).
//
// Written from the FAA's SFDPS Data Consumer Reference Manual: flight plan (FH),
// amendment (AH/HU), departure (DH), arrival (HV), track (TH, about every 12 s) and
// cancellation (CL) messages. It has not yet been run against a live FAA message, so
// the first step after the FAA account exists is to save one real message of each
// kind into test/fixtures and adjust the patterns below if the shape differs.
//
// The parser is deliberately loose (regular expressions over attributes, not a full
// XML schema) because 99.9% of the stream is thrown away: it only has to pull a
// callsign and tail cheaply enough to decide, then read the few fields we keep.
import { toIata } from "../shared/airports.ts";

export type StreamKind = "plan" | "amend" | "departure" | "arrival" | "track" | "cancel" | "other";

export interface StreamMessage {
  kind: StreamKind;
  callsign: string;
  registration: string | null;
  origin: string | null;
  destination: string | null;
  aircraftType: string | null;
  departureActual: string | null;
  departureEstimated: string | null;
  arrivalEstimated: string | null;
  arrivalActual: string | null;
  position: { lat: number; lon: number; altitudeFt: number; groundspeedKt: number; heading: number; at: string } | null;
  at: string;
}

const SOURCE_KIND: Record<string, StreamKind> = { FH: "plan", AH: "amend", HU: "amend", DH: "departure", HV: "arrival", TH: "track", HP: "track", PH: "track", CL: "cancel" };

const attr = (xml: string, el: string, name: string) =>
  new RegExp(`<(?:\\w+:)?${el}\\b[^>]*\\b${name}="([^"]*)"`, "i").exec(xml)?.[1] ?? null;
const inner = (xml: string, el: string) => new RegExp(`<(?:\\w+:)?${el}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${el}>`, "i").exec(xml)?.[1] ?? null;

/** Splits a message collection into its individual <flight> elements. */
export function splitFlights(xml: string): string[] {
  return [...xml.matchAll(/<(?:\w+:)?flight\b[\s\S]*?<\/(?:\w+:)?flight>/gi)].map((m) => m[0]);
}

/** Cheap pre-check used before full parsing: the callsign and tail, nothing else. */
export function peekIds(flightXml: string): { callsign: string | null; registration: string | null } {
  return {
    callsign: attr(flightXml, "flightIdentification", "aircraftIdentification"),
    registration: attr(flightXml, "aircraftDescription", "registration") ?? inner(flightXml, "registration"),
  };
}

function timeIn(block: string | null, which: "actual" | "estimated"): string | null {
  if (!block) return null;
  const t = new RegExp(`<(?:\\w+:)?${which}\\b[^>]*\\btime="([^"]+)"`, "i").exec(block)?.[1];
  return t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : null;
}

export function parseFlight(flightXml: string): StreamMessage | null {
  const { callsign, registration } = peekIds(flightXml);
  if (!callsign) return null;
  const src = attr(flightXml, "flight", "source")?.toUpperCase() ?? "";
  const ts = attr(flightXml, "flight", "timestamp");
  const departure = inner(flightXml, "departure");
  const arrival = inner(flightXml, "arrival");
  const dep = attr(flightXml, "departure", "departurePoint");
  const arr = attr(flightXml, "arrival", "arrivalPoint");
  let kind = SOURCE_KIND[src] ?? "other";
  const status = attr(flightXml, "flightStatus", "fdpsFlightStatus")?.toUpperCase();
  if (status === "CANCELLED") kind = "cancel";

  let position: StreamMessage["position"] = null;
  const pos = /<(?:\w+:)?pos>\s*(-?[\d.]+)\s+(-?[\d.]+)\s*<\/(?:\w+:)?pos>/i.exec(flightXml);
  if (pos) {
    const alt = inner(flightXml, "altitude");
    const speed = inner(flightXml, "surveillance") ?? inner(flightXml, "actualSpeed");
    const posTime = attr(flightXml, "position", "positionTime") ?? ts;
    position = {
      lat: Number(pos[1]),
      lon: Number(pos[2]),
      altitudeFt: alt ? Number(alt.replace(/[^\d.]/g, "")) || 0 : 0,
      groundspeedKt: speed ? Number(speed.replace(/[^\d.]/g, "")) || 0 : 0,
      heading: Number(attr(flightXml, "trackVelocity", "heading") ?? 0) || 0,
      at: posTime ? new Date(posTime).toISOString() : new Date().toISOString(),
    };
  }

  return {
    kind,
    callsign: callsign.toUpperCase(),
    registration: registration ? registration.toUpperCase() : null,
    origin: dep ? toIata(dep) : null,
    destination: arr ? toIata(arr) : null,
    aircraftType: attr(flightXml, "aircraftDescription", "aircraftType") ?? inner(flightXml, "icaoModelIdentifier"),
    departureActual: timeIn(departure, "actual"),
    departureEstimated: timeIn(departure, "estimated"),
    arrivalEstimated: timeIn(arrival, "estimated"),
    arrivalActual: timeIn(arrival, "actual"),
    position,
    at: ts && !Number.isNaN(Date.parse(ts)) ? new Date(ts).toISOString() : new Date().toISOString(),
  };
}
