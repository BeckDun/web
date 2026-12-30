import { randomBytes } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import type { Config } from "./config.ts";

/**
 * The content security policy. Without a map provider only this site's own files
 * load. With Google Maps or Apple Maps, the provider's own published settings are
 * added, and scripts must carry this response's nonce (so only our page can load
 * the map library, which then loads its own pieces).
 */
export function contentSecurityPolicy(cfg: Config, nonce: string) {
  const d: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`],
    "style-src": ["'self'"],
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  if (cfg.map.provider === "google") {
    // From Google's strict CSP guide for the Maps JavaScript API.
    d["script-src"].push("'strict-dynamic'", "https:", "'unsafe-eval'", "blob:");
    d["style-src"].push(`'nonce-${nonce}'`, "https://fonts.googleapis.com");
    d["img-src"].push("https://*.googleapis.com", "https://*.gstatic.com", "*.google.com", "*.googleusercontent.com");
    d["connect-src"].push("https://*.googleapis.com", "*.google.com", "https://*.gstatic.com", "data:", "blob:");
    d["font-src"].push("https://fonts.gstatic.com");
    d["frame-src"] = ["*.google.com"];
    d["worker-src"] = ["blob:"];
  } else if (cfg.map.provider === "apple") {
    d["script-src"].push("'strict-dynamic'", "https://cdn.apple-mapkit.com");
    d["style-src"].push("'unsafe-inline'");
    d["img-src"].push("blob:", "https://*.apple-mapkit.com", "https://*.ls.apple.com");
    d["connect-src"].push("https://*.apple-mapkit.com", "https://*.ls.apple.com");
    d["worker-src"] = ["blob:"];
  }
  const parts = Object.entries(d).map(([k, v]) => `${k} ${v.join(" ")}`);
  if (cfg.production) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function securityHeaders(cfg: Config) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const nonce = randomBytes(16).toString("base64");
    res.locals.nonce = nonce;
    res.set({
      "Content-Security-Policy": contentSecurityPolicy(cfg, nonce),
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      // Only the site's origin goes to other sites: map keys are locked to it.
      "Referrer-Policy": "strict-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Robots-Tag": "noindex, nofollow",
    });
    if (cfg.production) res.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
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
