import express, { type Request, type Response, type NextFunction } from "express";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { InvalidIdent, type FlightService } from "../shared/service.ts";
import type { Config } from "./config.ts";
import { authEnabled, checkToken, cookieName, login, rateLimit, requireAuth } from "./auth.ts";
import { noStore, parseCookies, sameOriginWrites, securityHeaders } from "./security.ts";

const AddFlight = z.object({
  ident: z.string().trim().min(3).max(12),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(80).nullish(),
});

export function createApp(service: FlightService, cfg: Config) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.set("etag", false);
  app.use(securityHeaders(cfg));

  const api = express.Router();
  api.use(noStore);
  api.use(rateLimit(300, 60_000));
  api.use(sameOriginWrites(cfg));
  api.use(express.json({ limit: "8kb", strict: true }));
  api.use(parseCookies);

  api.get("/session", (req, res) => {
    const ok = !authEnabled(cfg) || checkToken(cfg.sessionSecret!, (req as any).cookies?.[cookieName(cfg)]);
    res.json({ unlocked: ok, lockEnabled: authEnabled(cfg) });
  });
  api.post("/session", rateLimit(10, 60_000), async (req, res) => {
    const pass = typeof req.body?.passphrase === "string" ? req.body.passphrase.slice(0, 200) : "";
    if (await login(cfg, pass, res)) return res.json({ unlocked: true });
    res.status(401).json({ error: "wrong_passphrase" });
  });
  api.delete("/session", (_req, res) => {
    res.clearCookie(cookieName(cfg), { path: "/" });
    res.json({ unlocked: false });
  });

  api.use(requireAuth(cfg));
  api.get("/flights", async (_req, res) => res.json(await service.list()));
  api.post("/flights", async (req, res) => {
    const body = AddFlight.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "bad_request" });
    try {
      res.status(201).json(await service.add(body.data.ident, body.data.date, body.data.note ?? null));
    } catch (e) {
      if (e instanceof InvalidIdent) return res.status(400).json({ error: "not_a_flight_number" });
      throw e;
    }
  });
  api.get("/flights/:id", async (req, res) => {
    const d = await service.detail(Number(req.params.id));
    if (!d) return res.status(404).json({ error: "not_found" });
    res.json(d);
  });
  api.delete("/flights/:id", async (req, res) => {
    await service.remove(Number(req.params.id));
    res.status(204).end();
  });
  api.get("/map", (_req, res) => res.json(cfg.map));
  api.get("/airports", async (_req, res) => res.json(await service.programs()));
  api.get("/status", async (_req, res) => res.json(await service.status()));
  api.use((_req, res) => res.status(404).json({ error: "not_found" }));
  app.use("/api", api);

  if (cfg.staticDir && existsSync(cfg.staticDir)) {
    const dir = resolve(cfg.staticDir);
    // index.html gets this response's nonce on its scripts, which the CSP requires.
    const html = readFileSync(join(dir, "index.html"), "utf8");
    const page = (_req: Request, res: Response) => {
      res.set("Cache-Control", "no-cache");
      res.type("html").send(html.replace(/<script /g, `<script nonce="${res.locals.nonce}" `));
    };
    app.get(["/", "/index.html"], page);
    app.use("/assets", express.static(join(dir, "assets"), { immutable: true, maxAge: "365d", index: false, fallthrough: false }));
    app.use(express.static(dir, { index: false, maxAge: "1h" }));
    app.get(/.*/, page);
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? "server_error" : "bad_request" });
  });
  return app;
}
