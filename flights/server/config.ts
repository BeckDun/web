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
