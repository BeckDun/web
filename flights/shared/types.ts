// Shapes shared by the server, the web app and the in-browser demo.
// Every time is an ISO 8601 string in UTC; the web app shows it in the airport's own time zone.

export type Phase = "scheduled" | "boarding" | "departed" | "airborne" | "landed" | "arrived" | "cancelled" | "diverted";

export interface Times {
  scheduled: string | null;
  /** Latest estimate from the source (airline schedule or FAA). */
  estimated: string | null;
  actual: string | null;
}

export interface Endpoint {
  airport: string; // IATA code, e.g. "DEN"
  /** Gate pushback (departure) or gate arrival times. */
  gate: Times;
  /** Wheels off (departure) or wheels on (arrival) times. */
  runway: Times;
  terminal: string | null;
  gateName: string | null;
  baggage: string | null;
}

export interface Position {
  lat: number;
  lon: number;
  altitudeFt: number;
  groundspeedKt: number;
  heading: number;
  at: string;
}

export interface FlightSnapshot {
  /** Airline-style flight number the user typed, e.g. "WN 2187". */
  ident: string;
  /** ATC callsign used on the FAA stream, e.g. "SWA2187". */
  callsign: string;
  date: string; // local departure date, YYYY-MM-DD
  airline: string;
  phase: Phase;
  origin: Endpoint;
  destination: Endpoint;
  aircraftType: string | null;
  registration: string | null;
  position: Position | null;
  progress: number | null; // 0..1 when airborne
  updatedAt: string;
  /** Where each part came from, shown on the page so it's clear what to trust. */
  sources: string[];
}

export interface FaaProgram {
  airport: string;
  kind: "ground_stop" | "ground_delay" | "departure_delay" | "arrival_delay" | "closure";
  reason: string;
  detail: string;
  /** Average or typical delay in minutes, when the FAA gives one. */
  minutes: number | null;
  until: string | null;
}

export type Risk = "on_time" | "watch" | "likely_late" | "cancelled" | "done";

export interface Prediction {
  risk: Risk;
  /** Best guess for gate departure. */
  departure: string | null;
  /** Minutes after the scheduled departure (negative = early). */
  delayMinutes: number;
  /** Minutes between the inbound plane reaching the gate and our departure, if known. */
  turnBufferMinutes: number | null;
  reasons: string[];
}

export interface FlightEvent {
  at: string;
  kind: "delay" | "gate" | "departed" | "landed" | "arrived" | "inbound" | "faa" | "cancelled" | "info";
  text: string;
}

export interface TrackedFlight {
  id: number;
  ident: string;
  date: string;
  note: string | null;
}

export interface FlightDetail {
  tracked: TrackedFlight;
  flight: FlightSnapshot | null;
  inbound: FlightSnapshot | null;
  prediction: Prediction | null;
  programs: FaaProgram[];
  events: FlightEvent[];
}

export interface SourceStatus {
  flights: { name: string; live: boolean; detail: string };
  gates: { name: string; live: boolean; detail: string };
  faa: { name: string; live: boolean; detail: string };
  /** Stream counters, so it's visible how much of the FAA feed is dropped. */
  stream: { received: number; kept: number; since: string } | null;
}
