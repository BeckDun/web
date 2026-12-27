import { Router } from "express";
import { z } from "zod";
import type { DB } from "../db.ts";
import type { Config } from "../config.ts";
import { now } from "../db.ts";
import { audit, requireAdmin, requireCsrf, revokeUserSessions } from "../auth.ts";
import { hashPassword, passwordProblem } from "../crypto.ts";

const NewUser = z.object({
  username: z.string().trim().regex(/^[a-zA-Z0-9_.-]{3,32}$/, "3–32 letters, numbers, dot, dash or underscore"),
  displayName: z.string().trim().min(1).max(40),
  password: z.string().max(256),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});
const ResetPw = z.object({ password: z.string().max(256) });
const Disabled = z.object({ disabled: z.boolean() });

export function adminRoutes(db: DB, cfg: Config) {
  const r = Router();
  r.use(requireAdmin, requireCsrf);

  const getUser = (id: number) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) as Record<string, any> | undefined;

  r.get("/users", (_req, res) => {
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.role, u.color, u.disabled, u.created_at, u.password_changed_at,
                u.totp_secret IS NOT NULL AS totp,
                (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
                (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS sessions
         FROM users u ORDER BY u.id`,
      )
      .all() as Record<string, any>[];
    res.json({
      maxAccounts: cfg.maxAccounts,
      users: rows.map((u) => ({
        id: u.id, username: u.username, displayName: u.display_name, role: u.role, color: u.color, disabled: !!u.disabled,
        totpEnabled: !!u.totp, createdAt: u.created_at, passwordChangedAt: u.password_changed_at, lastSeen: u.last_seen,
        sessions: u.sessions,
      })),
    });
  });

  r.post("/users", async (req, res) => {
    const p = NewUser.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request", message: p.error.issues[0]?.message });
    const count = (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    if (count >= cfg.maxAccounts) {
      return res.status(409).json({ error: "account_limit", message: `This site allows ${cfg.maxAccounts} accounts.` });
    }
    const problem = passwordProblem(p.data.password, p.data.username);
    if (problem) return res.status(400).json({ error: "weak_password", message: problem });
    if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(p.data.username)) {
      return res.status(409).json({ error: "username_taken", message: "That username is taken." });
    }
    const t = now();
    const hash = await hashPassword(p.data.password);
    const info = db
      .prepare(
        "INSERT INTO users (username, display_name, role, password_hash, color, created_at, password_changed_at) VALUES (?, ?, 'member', ?, ?, ?, ?)",
      )
      .run(p.data.username, p.data.displayName, hash, p.data.color ?? "#38bdf8", t, t);
    audit(db, req, "user_created", { userId: req.user!.id, username: req.user!.username, detail: p.data.username });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  r.post("/users/:id/password", async (req, res) => {
    const target = getUser(Number(req.params.id));
    const p = ResetPw.safeParse(req.body);
    if (!target) return res.status(404).json({ error: "not_found" });
    if (!p.success) return res.status(400).json({ error: "invalid_request" });
    const problem = passwordProblem(p.data.password, target.username);
    if (problem) return res.status(400).json({ error: "weak_password", message: problem });
    const hash = await hashPassword(p.data.password);
    db.prepare("UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?").run(hash, now(), target.id);
    revokeUserSessions(db, target.id, target.id === req.user!.id ? req.sessionHash : undefined);
    audit(db, req, "password_reset", { userId: req.user!.id, username: req.user!.username, detail: target.username });
    res.json({ ok: true });
  });

  r.post("/users/:id/disabled", (req, res) => {
    const target = getUser(Number(req.params.id));
    const p = Disabled.safeParse(req.body);
    if (!target) return res.status(404).json({ error: "not_found" });
    if (!p.success) return res.status(400).json({ error: "invalid_request" });
    if (target.role === "admin") return res.status(400).json({ error: "cannot_disable_admin", message: "The admin account can't be disabled." });
    db.prepare("UPDATE users SET disabled = ? WHERE id = ?").run(p.data.disabled ? 1 : 0, target.id);
    if (p.data.disabled) revokeUserSessions(db, target.id);
    audit(db, req, p.data.disabled ? "user_disabled" : "user_enabled", { userId: req.user!.id, username: req.user!.username, detail: target.username });
    res.json({ ok: true });
  });

  r.post("/users/:id/revoke-sessions", (req, res) => {
    const target = getUser(Number(req.params.id));
    if (!target) return res.status(404).json({ error: "not_found" });
    revokeUserSessions(db, target.id, target.id === req.user!.id ? req.sessionHash : undefined);
    audit(db, req, "sessions_revoked", { userId: req.user!.id, username: req.user!.username, detail: target.username });
    res.json({ ok: true });
  });

  r.post("/users/:id/reset-2fa", (req, res) => {
    const target = getUser(Number(req.params.id));
    if (!target) return res.status(404).json({ error: "not_found" });
    if (target.id === req.user!.id) return res.status(400).json({ error: "use_account_page", message: "Turn off your own 2FA on the Account page." });
    db.prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?").run(target.id);
    revokeUserSessions(db, target.id);
    audit(db, req, "totp_reset", { userId: req.user!.id, username: req.user!.username, detail: target.username });
    res.json({ ok: true });
  });

  r.delete("/users/:id", (req, res) => {
    const target = getUser(Number(req.params.id));
    if (!target) return res.status(404).json({ error: "not_found" });
    if (target.role === "admin") return res.status(400).json({ error: "cannot_delete_admin", message: "The admin account can't be deleted." });
    db.prepare("DELETE FROM users WHERE id = ?").run(target.id);
    audit(db, req, "user_deleted", { userId: req.user!.id, username: req.user!.username, detail: target.username });
    res.json({ ok: true });
  });

  r.get("/events", (_req, res) => {
    const rows = db.prepare("SELECT at, username, event, ip, detail FROM audit_events ORDER BY id DESC LIMIT 100").all();
    res.json(rows);
  });

  return r;
}
