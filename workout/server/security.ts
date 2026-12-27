import type { Request, Response, NextFunction } from "express";
import type { Config } from "./config.ts";

export function securityHeaders(cfg: Config) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(cfg.secureCookies ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
  return (_req: Request, res: Response, next: NextFunction) => {
    res.set({
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Robots-Tag": "noindex, nofollow",
    });
    if (cfg.secureCookies) res.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    next();
  };
}

/**
 * Blocks cross-site writes before they reach any handler: unsafe methods must
 * come from our own origin and carry JSON (an HTML form can't send JSON).
 */
export function sameOriginWrites(cfg: Config) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const origin = req.get("origin");
    const site = req.get("sec-fetch-site");
    if (origin !== cfg.publicOrigin) return res.status(403).json({ error: "bad_origin" });
    if (site && site !== "same-origin") return res.status(403).json({ error: "bad_origin" });
    const hasBody = Number(req.get("content-length") ?? 0) > 0 || req.get("transfer-encoding") !== undefined;
    if (hasBody && !req.is("application/json")) return res.status(415).json({ error: "json_only" });
    next();
  };
}

/** Minimal cookie parser (avoids another dependency). */
export function parseCookies(req: Request, _res: Response, next: NextFunction) {
  const out: Record<string, string> = {};
  const header = req.headers.cookie;
  if (header && header.length < 8192) {
    for (const part of header.split(";")) {
      const i = part.indexOf("=");
      if (i < 0) continue;
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      if (k && !(k in out)) {
        try {
          out[k] = decodeURIComponent(v);
        } catch {
          /* ignore malformed */
        }
      }
    }
  }
  (req as any).cookies = out;
  next();
}

export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  next();
}
