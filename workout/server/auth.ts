import type { Request, Response, NextFunction } from "express";
import type { DB } from "./db.ts";
import type { Config } from "./config.ts";
import { now } from "./db.ts";
import { randomToken, sha256, safeEqual } from "./crypto.ts";

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  role: "admin" | "member";
  color: string;
  totpEnabled: boolean;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: SessionUser;
    sessionHash?: string;
    csrfToken?: string;
  }
}

export const cookieName = (cfg: Config) => (cfg.secureCookies ? "__Host-wt_session" : "wt_session");

export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

export function audit(db: DB, req: Request | null, event: string, opts: { userId?: number | null; username?: string | null; detail?: string } = {}) {
  db.prepare("INSERT INTO audit_events (at, user_id, username, event, ip, detail) VALUES (?, ?, ?, ?, ?, ?)").run(
    now(), opts.userId ?? null, opts.username ?? null, event, req ? clientIp(req) : "cli", opts.detail ?? null,
  );
  // Keep the log bounded.
  db.prepare("DELETE FROM audit_events WHERE id < (SELECT MAX(id) - 5000 FROM audit_events)").run();
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
export function createSession(db: DB, cfg: Config, res: Response, req: Request, userId: number): string {
  const token = randomToken(32);
  const csrf = randomToken(32);
  const t = now();
  const expires = t + cfg.sessionAbsoluteDays * 86_400_000;
  db.prepare(
    "INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, last_seen, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(sha256(token), userId, csrf, t, t, expires, clientIp(req), String(req.get("user-agent") ?? "").slice(0, 200));
  res.cookie(cookieName(cfg), token, {
    httpOnly: true,
    secure: cfg.secureCookies,
    sameSite: "strict",
    path: "/",
    maxAge: cfg.sessionAbsoluteDays * 86_400_000,
  });
  return csrf;
}

export function clearSessionCookie(cfg: Config, res: Response) {
  res.clearCookie(cookieName(cfg), { httpOnly: true, secure: cfg.secureCookies, sameSite: "strict", path: "/" });
}

export function revokeUserSessions(db: DB, userId: number, exceptHash?: string) {
  if (exceptHash) db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash <> ?").run(userId, exceptHash);
  else db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

/** Loads the session (if any) and enforces idle and absolute timeouts. */
export function loadSession(db: DB, cfg: Config) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = req.cookies?.[cookieName(cfg)];
    if (!token || typeof token !== "string" || token.length > 100) return next();
    const hash = sha256(token);
    const row = db
      .prepare(
        `SELECT s.id_hash, s.csrf_token, s.last_seen, s.expires_at, u.id, u.username, u.display_name, u.role, u.color, u.disabled,
                u.totp_secret IS NOT NULL AS totp
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`,
      )
      .get(hash) as Record<string, any> | undefined;
    const t = now();
    if (!row || row.disabled || row.expires_at < t || row.last_seen + cfg.sessionIdleHours * 3_600_000 < t) {
      if (row) db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(hash);
      clearSessionCookie(cfg, res);
      return next();
    }
    if (t - row.last_seen > 60_000) db.prepare("UPDATE sessions SET last_seen = ? WHERE id_hash = ?").run(t, hash);
    req.user = {
      id: row.id, username: row.username, displayName: row.display_name, role: row.role, color: row.color, totpEnabled: !!row.totp,
    };
    req.sessionHash = hash;
    req.csrfToken = row.csrf_token;
    next();
  };
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "unauthenticated" });
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "unauthenticated" });
  if (req.user.role !== "admin") return res.status(403).json({ error: "forbidden" });
  next();
}

/** Every state-changing request from a signed-in user must echo the session's CSRF token. */
export function requireCsrf(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const sent = req.get("x-csrf-token");
  if (!req.csrfToken || !sent || !safeEqual(sent, req.csrfToken)) return res.status(403).json({ error: "csrf" });
  next();
}

// ---------------------------------------------------------------------------
// Login throttling. Two independent keys: client IP and username. Failures
// within a 15-minute window lock the key, with the lock doubling each time.
// Stored in SQLite so a restart doesn't reset it. Unknown usernames are
// throttled the same way, so lockouts don't reveal which accounts exist.
// ---------------------------------------------------------------------------
const WINDOW = 15 * 60_000;
const LIMITS = { ip: 10, user: 5 };

export function throttleCheck(db: DB, keys: string[]): number {
  const t = now();
  let wait = 0;
  for (const key of keys) {
    const row = db.prepare("SELECT locked_until FROM login_throttle WHERE key = ?").get(key) as { locked_until: number } | undefined;
    if (row && row.locked_until > t) wait = Math.max(wait, row.locked_until - t);
  }
  return wait;
}

export function throttleFail(db: DB, keys: string[]) {
  const t = now();
  for (const key of keys) {
    const limit = key.startsWith("ip:") ? LIMITS.ip : LIMITS.user;
    const row = db.prepare("SELECT failures, window_start FROM login_throttle WHERE key = ?").get(key) as
      | { failures: number; window_start: number }
      | undefined;
    let failures = 1, start = t;
    if (row && t - row.window_start < WINDOW * 8) {
      failures = row.failures + 1;
      start = row.window_start;
    }
    let locked = 0;
    if (failures >= limit) {
      const over = failures - limit; // 0,1,2,... -> 1,2,4,... minutes, max 1 hour
      locked = t + Math.min(60, 2 ** over) * 60_000;
    }
    db.prepare(
      "INSERT INTO login_throttle (key, failures, window_start, locked_until) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, window_start = excluded.window_start, locked_until = excluded.locked_until",
    ).run(key, failures, start, locked);
  }
}

export function throttleClear(db: DB, keys: string[]) {
  for (const key of keys) db.prepare("DELETE FROM login_throttle WHERE key = ?").run(key);
}

/** Simple in-memory fixed-window limiter for general API traffic. */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const t = Date.now();
    const key = clientIp(req);
    let h = hits.get(key);
    if (!h || h.reset < t) {
      h = { n: 0, reset: t + windowMs };
      hits.set(key, h);
    }
    if (++h.n > max) {
      res.set("Retry-After", String(Math.ceil((h.reset - t) / 1000)));
      return res.status(429).json({ error: "rate_limited" });
    }
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
    next();
  };
}
