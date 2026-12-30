// Airline codes: the user types an airline flight number ("WN 2187"), while the
// FAA stream identifies flights by ATC callsign ("SWA2187").
const AIRLINES: Record<string, { icao: string; name: string }> = {
  AA: { icao: "AAL", name: "American" },
  AS: { icao: "ASA", name: "Alaska" },
  B6: { icao: "JBU", name: "JetBlue" },
  DL: { icao: "DAL", name: "Delta" },
  F9: { icao: "FFT", name: "Frontier" },
  G4: { icao: "AAY", name: "Allegiant" },
  HA: { icao: "HAL", name: "Hawaiian" },
  NK: { icao: "NKS", name: "Spirit" },
  QX: { icao: "QXE", name: "Horizon" },
  SY: { icao: "SCX", name: "Sun Country" },
  UA: { icao: "UAL", name: "United" },
  WN: { icao: "SWA", name: "Southwest" },
  OO: { icao: "SKW", name: "SkyWest" },
  YX: { icao: "RPA", name: "Republic" },
  MQ: { icao: "ENY", name: "Envoy" },
};

export interface ParsedIdent {
  ident: string; // normalized "WN 2187"
  airline: string; // "WN"
  number: string; // "2187"
  callsign: string; // "SWA2187"
  airlineName: string;
}

/** Accepts "WN2187", "wn 2187", "SWA2187". Returns null when it isn't a flight number. */
export function parseIdent(input: string): ParsedIdent | null {
  const s = input.toUpperCase().replace(/\s+/g, "");
  let m = /^([A-Z][A-Z0-9]|[A-Z0-9][A-Z])(\d{1,4}[A-Z]?)$/.exec(s);
  if (m && AIRLINES[m[1]]) {
    const a = AIRLINES[m[1]];
    return { ident: `${m[1]} ${m[2]}`, airline: m[1], number: m[2], callsign: a.icao + m[2], airlineName: a.name };
  }
  m = /^([A-Z]{3})(\d{1,4}[A-Z]?)$/.exec(s);
  if (m) {
    const entry = Object.entries(AIRLINES).find(([, a]) => a.icao === m![1]);
    if (entry) return { ident: `${entry[0]} ${m[2]}`, airline: entry[0], number: m[2], callsign: m[1] + m[2], airlineName: entry[1].name };
  }
  return null;
}

export function airlineName(code: string): string {
  return AIRLINES[code]?.name ?? code;
}
