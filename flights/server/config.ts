// Runtime configuration. Everything comes from environment variables so that no
// key, password or server address ever lives in this public repository.
export interface Config {
  host: string;
  port: number;
  dbPath: string;
  publicOrigin: string;
  production: boolean;
  /** "mock" for the preview, "swim" for the FAA stream, "aerodatabox" for AeroDataBox alone (before the FAA subscription is approved). */
  source: "mock" | "swim" | "aerodatabox";
  swim: { url: string; vpn: string; user: string; password: string; queue: string } | null;
  /** Optional schedule and gate source; FAA data has no gates or baggage claims. */
  gates: { provider: "aerodatabox"; key: string } | null;
  /** FAA airport status feed: "live" (free, no key), "mock" or "off". */
  faaStatus: "live" | "mock" | "off";
  /**
   * The street map under the flight path. Google needs a browser API key locked to
   * this site's address; Apple needs a MapKit JS token locked to it. Neither key is
   * secret in the way a password is (the browser has to see it), but both stay
   * out of the repo and are only handed to a browser that has unlocked the site.
   */
  map: { provider: "google"; key: string } | { provider: "apple"; key: string } | { provider: "none" };
  /** scrypt hash of the one passphrase that opens the site (see README). */
  passphraseHash: string | null;
  sessionSecret: string | null;
  staticDir: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const publicOrigin = env.FLIGHTS_PUBLIC_ORIGIN ?? (production ? "" : "http://localhost:5174");
  if (production && !publicOrigin.startsWith("https://")) throw new Error("FLIGHTS_PUBLIC_ORIGIN must be an https:// origin in production");
  const source = env.FLIGHTS_SOURCE === "swim" ? "swim" : env.FLIGHTS_SOURCE === "aerodatabox" ? "aerodatabox" : "mock";
  const swim =
    source === "swim"
      ? {
          url: need(env, "FLIGHTS_SWIM_URL"),
          vpn: need(env, "FLIGHTS_SWIM_VPN"),
          user: need(env, "FLIGHTS_SWIM_USER"),
          password: need(env, "FLIGHTS_SWIM_PASSWORD"),
          queue: need(env, "FLIGHTS_SWIM_QUEUE"),
        }
      : null;
  const gates = env.FLIGHTS_AERODATABOX_KEY ? { provider: "aerodatabox" as const, key: env.FLIGHTS_AERODATABOX_KEY } : null;
  if (source === "aerodatabox" && !gates) throw new Error("FLIGHTS_AERODATABOX_KEY must be set when FLIGHTS_SOURCE=aerodatabox");
  const faa = env.FLIGHTS_FAA_STATUS;
  const wanted = env.FLIGHTS_MAP_PROVIDER ?? (env.FLIGHTS_GOOGLE_MAPS_KEY ? "google" : env.FLIGHTS_MAPKIT_TOKEN ? "apple" : "none");
  const map: Config["map"] =
    wanted === "google" ? { provider: "google", key: need(env, "FLIGHTS_GOOGLE_MAPS_KEY") } : wanted === "apple" ? { provider: "apple", key: need(env, "FLIGHTS_MAPKIT_TOKEN") } : { provider: "none" };
  const passphraseHash = env.FLIGHTS_PASSPHRASE_HASH ?? null;
  const sessionSecret = env.FLIGHTS_SESSION_SECRET ?? null;
  if (production && (!passphraseHash || !sessionSecret || sessionSecret.length < 32)) {
    throw new Error("FLIGHTS_PASSPHRASE_HASH and FLIGHTS_SESSION_SECRET (32+ chars) must be set in production");
  }
  return {
    host: env.FLIGHTS_HOST ?? "127.0.0.1",
    port: Number(env.FLIGHTS_PORT ?? 8788),
    dbPath: env.FLIGHTS_DB_PATH ?? (production ? need(env, "FLIGHTS_DB_PATH") : "./data/dev.db"),
    publicOrigin,
    production,
    source,
    swim,
    gates,
    map,
    faaStatus: faa === "off" || faa === "mock" ? faa : source === "mock" ? "mock" : "live",
    passphraseHash,
    sessionSecret,
    staticDir: env.FLIGHTS_STATIC_DIR ?? null,
  };
}

function need(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} must be set`);
  return v;
}
