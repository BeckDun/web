import express, { type Request, type Response, type NextFunction } from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DB } from "./db.ts";
import type { Config } from "./config.ts";
import { loadSession, rateLimit } from "./auth.ts";
import { noStore, parseCookies, sameOriginWrites, securityHeaders } from "./security.ts";
import { accountRoutes, authRoutes } from "./routes/auth.ts";
import { adminRoutes } from "./routes/admin.ts";
import { trainingRoutes } from "./routes/training.ts";

export function createApp(db: DB, cfg: Config) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", cfg.trustProxy);
  app.set("etag", false);

  app.use(securityHeaders(cfg));

  const api = express.Router();
  api.use(noStore);
  api.use(rateLimit(300, 60_000)); // general ceiling per IP
  api.use(sameOriginWrites(cfg));
  api.use(express.json({ limit: "64kb", strict: true }));
  api.use(parseCookies);
  api.use(loadSession(db, cfg));

  api.use("/auth/login", rateLimit(20, 60_000));
  api.use("/auth", authRoutes(db, cfg));
  api.use("/account", accountRoutes(db));
  api.use("/admin", adminRoutes(db, cfg));
  api.use("/", trainingRoutes(db));
  api.use((_req, res) => res.status(404).json({ error: "not_found" }));

  app.use("/api", api);

  if (cfg.staticDir && existsSync(cfg.staticDir)) {
    const dir = cfg.staticDir;
    app.use("/assets", express.static(join(dir, "assets"), { immutable: true, maxAge: "365d", index: false, fallthrough: false }));
    app.use(express.static(dir, { index: false, maxAge: "1h" }));
    // Single-page app: every other GET gets index.html (it holds no data; the API is what's protected).
    app.get(/.*/, (_req, res) => {
      res.set("Cache-Control", "no-cache");
      res.sendFile(join(dir, "index.html"));
    });
  }

  // Never leak stack traces.
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? "server_error" : "bad_request" });
  });

  return app;
}
