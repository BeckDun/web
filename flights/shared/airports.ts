// A small table of US airports, used to label airports, show local times and
// draw the route map. Airports missing here still work; they just show their code.
export interface Airport {
  iata: string;
  icao: string;
  name: string;
  city: string;
  lat: number;
  lon: number;
  tz: string;
}

const rows: Array<[string, string, string, string, number, number, string]> = [
  ["ABQ", "KABQ", "Albuquerque Sunport", "Albuquerque", 35.0402, -106.6091, "America/Denver"],
  ["ATL", "KATL", "Hartsfield-Jackson Atlanta", "Atlanta", 33.6407, -84.4277, "America/New_York"],
  ["AUS", "KAUS", "Austin-Bergstrom", "Austin", 30.1975, -97.6664, "America/Chicago"],
  ["BNA", "KBNA", "Nashville", "Nashville", 36.1263, -86.6774, "America/Chicago"],
  ["BOS", "KBOS", "Boston Logan", "Boston", 42.3656, -71.0096, "America/New_York"],
  ["BUR", "KBUR", "Hollywood Burbank", "Burbank", 34.2007, -118.3585, "America/Los_Angeles"],
  ["BWI", "KBWI", "Baltimore/Washington", "Baltimore", 39.1774, -76.6684, "America/New_York"],
  ["CLT", "KCLT", "Charlotte Douglas", "Charlotte", 35.2144, -80.9473, "America/New_York"],
  ["DAL", "KDAL", "Dallas Love Field", "Dallas", 32.8471, -96.8518, "America/Chicago"],
  ["DCA", "KDCA", "Reagan Washington National", "Washington", 38.8512, -77.0402, "America/New_York"],
  ["DEN", "KDEN", "Denver", "Denver", 39.8561, -104.6737, "America/Denver"],
  ["DFW", "KDFW", "Dallas/Fort Worth", "Dallas", 32.8998, -97.0403, "America/Chicago"],
  ["DTW", "KDTW", "Detroit Metro", "Detroit", 42.2162, -83.3554, "America/Detroit"],
  ["EWR", "KEWR", "Newark Liberty", "Newark", 40.6895, -74.1745, "America/New_York"],
  ["FLL", "KFLL", "Fort Lauderdale-Hollywood", "Fort Lauderdale", 26.0742, -80.1506, "America/New_York"],
  ["HNL", "PHNL", "Daniel K. Inouye", "Honolulu", 21.3187, -157.9225, "Pacific/Honolulu"],
  ["IAD", "KIAD", "Washington Dulles", "Washington", 38.9531, -77.4565, "America/New_York"],
  ["IAH", "KIAH", "Houston Bush", "Houston", 29.9902, -95.3368, "America/Chicago"],
  ["JFK", "KJFK", "John F. Kennedy", "New York", 40.6413, -73.7781, "America/New_York"],
  ["LAS", "KLAS", "Harry Reid", "Las Vegas", 36.084, -115.1537, "America/Los_Angeles"],
  ["LAX", "KLAX", "Los Angeles", "Los Angeles", 33.9416, -118.4085, "America/Los_Angeles"],
  ["LGA", "KLGA", "LaGuardia", "New York", 40.7769, -73.874, "America/New_York"],
  ["MCO", "KMCO", "Orlando", "Orlando", 28.4312, -81.3081, "America/New_York"],
  ["MDW", "KMDW", "Chicago Midway", "Chicago", 41.7868, -87.7522, "America/Chicago"],
  ["MIA", "KMIA", "Miami", "Miami", 25.7959, -80.287, "America/New_York"],
  ["MSP", "KMSP", "Minneapolis-St. Paul", "Minneapolis", 44.8848, -93.2223, "America/Chicago"],
  ["OAK", "KOAK", "Oakland", "Oakland", 37.7126, -122.2197, "America/Los_Angeles"],
  ["ORD", "KORD", "Chicago O'Hare", "Chicago", 41.9742, -87.9073, "America/Chicago"],
  ["PDX", "KPDX", "Portland", "Portland", 45.5898, -122.5951, "America/Los_Angeles"],
  ["PHL", "KPHL", "Philadelphia", "Philadelphia", 39.8744, -75.2424, "America/New_York"],
  ["PHX", "KPHX", "Phoenix Sky Harbor", "Phoenix", 33.4352, -112.0101, "America/Phoenix"],
  ["RNO", "KRNO", "Reno-Tahoe", "Reno", 39.4991, -119.7681, "America/Los_Angeles"],
  ["SAN", "KSAN", "San Diego", "San Diego", 32.7338, -117.1933, "America/Los_Angeles"],
  ["SEA", "KSEA", "Seattle-Tacoma", "Seattle", 47.4502, -122.3088, "America/Los_Angeles"],
  ["SFO", "KSFO", "San Francisco", "San Francisco", 37.6213, -122.379, "America/Los_Angeles"],
  ["SJC", "KSJC", "San Jose Mineta", "San Jose", 37.3639, -121.9289, "America/Los_Angeles"],
  ["SLC", "KSLC", "Salt Lake City", "Salt Lake City", 40.7899, -111.9791, "America/Denver"],
  ["SMF", "KSMF", "Sacramento", "Sacramento", 38.6951, -121.5908, "America/Los_Angeles"],
  ["TPA", "KTPA", "Tampa", "Tampa", 27.9755, -82.5332, "America/New_York"],
];

export const AIRPORTS: Record<string, Airport> = Object.fromEntries(
  rows.map(([iata, icao, name, city, lat, lon, tz]) => [iata, { iata, icao, name, city, lat, lon, tz }]),
);

const BY_ICAO: Record<string, Airport> = Object.fromEntries(Object.values(AIRPORTS).map((a) => [a.icao, a]));

export function airport(code: string | null | undefined): Airport | null {
  if (!code) return null;
  const c = code.toUpperCase();
  return AIRPORTS[c] ?? BY_ICAO[c] ?? (c.length === 4 && c.startsWith("K") ? AIRPORTS[c.slice(1)] ?? null : null);
}

/** FAA feeds use ICAO codes (KDEN) or bare three-letter codes; the app uses IATA (DEN). */
export function toIata(code: string): string {
  const a = airport(code);
  if (a) return a.iata;
  const c = code.toUpperCase();
  return c.length === 4 && c.startsWith("K") ? c.slice(1) : c;
}
