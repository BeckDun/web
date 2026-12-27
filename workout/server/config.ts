// Runtime configuration. Everything comes from environment variables so that
// nothing secret ever lives in the repository.
export interface Config {
  host: string;
  port: number;
  dbPath: string;
  /** Exact origin the browser uses, e.g. https://workout.beckettdunlavy.com */
  publicOrigin: string;
  /** true in production: cookies get Secure + the __Host- prefix. */
  secureCookies: boolean;
  /** Express "trust proxy" setting; nginx runs on the same box. */
  trustProxy: string | boolean;
  maxAccounts: number;
  sessionIdleHours: number;
  sessionAbsoluteDays: number;
  staticDir: string | null;
}

function required(name: string): never {
  throw new Error(`${name} must be set in production`);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const publicOrigin = env.WORKOUT_PUBLIC_ORIGIN ?? (production ? "" : "http://localhost:5173");
  if (production && !publicOrigin.startsWith("https://")) {
    throw new Error("WORKOUT_PUBLIC_ORIGIN must be an https:// origin in production");
  }
  return {
    host: env.WORKOUT_HOST ?? "127.0.0.1",
    port: Number(env.WORKOUT_PORT ?? 8787),
    dbPath: env.WORKOUT_DB_PATH ?? (production ? required("WORKOUT_DB_PATH") : "./data/dev.db"),
    publicOrigin,
    secureCookies: production || env.WORKOUT_SECURE_COOKIES === "1",
    trustProxy: env.WORKOUT_TRUST_PROXY ?? "loopback",
    // Beckett asked for exactly two logins: his admin account and one other.
    maxAccounts: 2,
    sessionIdleHours: Number(env.WORKOUT_SESSION_IDLE_HOURS ?? 72),
    sessionAbsoluteDays: Number(env.WORKOUT_SESSION_ABSOLUTE_DAYS ?? 14),
    staticDir: env.WORKOUT_STATIC_DIR ?? null,
  };
}
