// One passphrase opens the site. The AeroDataBox free plan and FAA SWIM data are
// for your own use, so the tracker stays private rather than public.
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import type { Config } from "./config.ts";
import { verifyPassword } from "./crypto.ts";

const DAYS = 30;

export function cookieName(cfg: Config) {
  return cfg.production ? "__Host-flights" : "flights";
}

function sign(secret: string, payload: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function makeToken(secret: string, now = Date.now()) {
  const payload = `${now + DAYS * 86_400_000}.${randomBytes(9).toString("base64url")}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function checkToken(secret: string, token: string | undefined, now = Date.now()) {
  if (!token) return false;
  const i = token.lastIndexOf(".");
  if (i < 0) return false;
  const payload = token.slice(0, i), sig = Buffer.from(token.slice(i + 1));
  const want = Buffer.from(sign(secret, payload));
  if (sig.length !== want.length || !timingSafeEqual(sig, want)) return false;
  return Number(payload.split(".")[0]) > now;
}

export function authEnabled(cfg: Config) {
  return Boolean(cfg.passphraseHash && cfg.sessionSecret);
}

export function requireAuth(cfg: Config) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!authEnabled(cfg)) return next(); // local preview only; production refuses to start without it
    if (checkToken(cfg.sessionSecret!, (req as any).cookies?.[cookieName(cfg)])) return next();
    res.status(401).json({ error: "locked" });
  };
}

export async function login(cfg: Config, passphrase: string, res: Response) {
  if (!authEnabled(cfg)) return true;
  if (!(await verifyPassword(passphrase, cfg.passphraseHash!))) return false;
  res.cookie(cookieName(cfg), makeToken(cfg.sessionSecret!), {
    httpOnly: true,
    secure: cfg.production,
    sameSite: "strict",
    path: "/",
    maxAge: DAYS * 86_400_000,
  });
  return true;
}

/** Tiny fixed-window limiter per IP. */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; at: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const k = req.ip ?? "?";
    const now = Date.now();
    const h = hits.get(k);
    if (!h || now - h.at > windowMs) hits.set(k, { n: 1, at: now });
    else if (++h.n > max) return res.status(429).json({ error: "slow_down" });
    if (hits.size > 10_000) hits.clear();
    next();
  };
}
