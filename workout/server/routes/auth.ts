import { Router } from "express";
import { z } from "zod";
import QRCode from "qrcode";
import type { DB } from "../db.ts";
import type { Config } from "../config.ts";
import { now } from "../db.ts";
import {
  audit, clearSessionCookie, clientIp, createSession, requireCsrf, requireUser, revokeUserSessions,
  throttleCheck, throttleClear, throttleFail,
} from "../auth.ts";
import { dummyHash, hashPassword, newTotpSecret, passwordProblem, verifyPassword, verifyTotp } from "../crypto.ts";

const LoginBody = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
  totp: z.string().trim().max(10).optional(),
});

export function userJson(u: Record<string, any>) {
  return {
    id: u.id, username: u.username, displayName: u.display_name ?? u.displayName, role: u.role, color: u.color,
    totpEnabled: u.totpEnabled ?? !!u.totp_secret,
  };
}

export function authRoutes(db: DB, cfg: Config) {
  const r = Router();

  r.post("/login", async (req, res) => {
    const parsed = LoginBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "invalid_request" });
    const { username, password, totp } = parsed.data;
    const keys = [`ip:${clientIp(req)}`, `user:${username.toLowerCase()}`];

    const wait = throttleCheck(db, keys);
    if (wait > 0) {
      res.set("Retry-After", String(Math.ceil(wait / 1000)));
      return res.status(429).json({ error: "rate_limited", retryAfter: Math.ceil(wait / 1000) });
    }

    const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as Record<string, any> | undefined;
    // Always run one scrypt so response time doesn't reveal whether the user exists.
    const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash()));
    if (!user || !ok || user.disabled) {
      throttleFail(db, keys);
      audit(db, req, "login_failed", { userId: user?.id, username });
      return res.status(401).json({ error: "invalid_credentials" });
    }

    if (user.totp_secret) {
      if (!totp) return res.status(401).json({ error: "totp_required" });
      const step = verifyTotp(user.totp_secret, totp, user.totp_last_step);
      if (step === null) {
        throttleFail(db, keys);
        audit(db, req, "login_failed_totp", { userId: user.id, username: user.username });
        return res.status(401).json({ error: "invalid_totp" });
      }
      db.prepare("UPDATE users SET totp_last_step = ? WHERE id = ?").run(step, user.id);
    }

    throttleClear(db, keys);
    // Fresh session id on every login (prevents session fixation).
    if (req.sessionHash) db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(req.sessionHash);
    const csrf = createSession(db, cfg, res, req, user.id);
    audit(db, req, "login", { userId: user.id, username: user.username });
    res.json({ user: userJson(user), csrf });
  });

  r.post("/logout", requireUser, requireCsrf, (req, res) => {
    db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(req.sessionHash!);
    clearSessionCookie(cfg, res);
    audit(db, req, "logout", { userId: req.user!.id, username: req.user!.username });
    res.json({ ok: true });
  });

  r.get("/me", (req, res) => {
    if (!req.user) return res.status(401).json({ error: "unauthenticated" });
    res.json({ user: req.user, csrf: req.csrfToken });
  });

  return r;
}

const PasswordChange = z.object({ currentPassword: z.string().min(1).max(256), newPassword: z.string().max(256) });
const PasswordOnly = z.object({ currentPassword: z.string().min(1).max(256) });
const CodeOnly = z.object({ code: z.string().trim().max(10) });

export function accountRoutes(db: DB) {
  const r = Router();
  r.use(requireUser, requireCsrf);

  async function checkCurrent(userId: number, pw: string) {
    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(userId) as { password_hash: string };
    return verifyPassword(pw, row.password_hash);
  }

  r.post("/password", async (req, res) => {
    const p = PasswordChange.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request" });
    if (!(await checkCurrent(req.user!.id, p.data.currentPassword))) {
      audit(db, req, "password_change_failed", { userId: req.user!.id, username: req.user!.username });
      return res.status(403).json({ error: "wrong_password" });
    }
    const problem = passwordProblem(p.data.newPassword, req.user!.username);
    if (problem) return res.status(400).json({ error: "weak_password", message: problem });
    const hash = await hashPassword(p.data.newPassword);
    db.prepare("UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?").run(hash, now(), req.user!.id);
    revokeUserSessions(db, req.user!.id, req.sessionHash);
    audit(db, req, "password_changed", { userId: req.user!.id, username: req.user!.username });
    res.json({ ok: true });
  });

  r.post("/totp/setup", async (req, res) => {
    const p = PasswordOnly.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request" });
    if (!(await checkCurrent(req.user!.id, p.data.currentPassword))) return res.status(403).json({ error: "wrong_password" });
    const secret = newTotpSecret();
    db.prepare("UPDATE users SET totp_pending = ? WHERE id = ?").run(secret, req.user!.id);
    const label = encodeURIComponent(`Workout:${req.user!.username}`);
    const otpauth = `otpauth://totp/${label}?secret=${secret}&issuer=Workout&algorithm=SHA1&digits=6&period=30`;
    const qr = await QRCode.toDataURL(otpauth, { margin: 1, width: 220, color: { dark: "#000000", light: "#ffffff" } });
    res.json({ secret, otpauth, qr });
  });

  r.post("/totp/enable", (req, res) => {
    const p = CodeOnly.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request" });
    const row = db.prepare("SELECT totp_pending FROM users WHERE id = ?").get(req.user!.id) as { totp_pending: string | null };
    if (!row.totp_pending) return res.status(400).json({ error: "no_pending_setup" });
    const step = verifyTotp(row.totp_pending, p.data.code, 0);
    if (step === null) return res.status(400).json({ error: "invalid_totp" });
    db.prepare("UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_last_step = ? WHERE id = ?").run(step, req.user!.id);
    revokeUserSessions(db, req.user!.id, req.sessionHash);
    audit(db, req, "totp_enabled", { userId: req.user!.id, username: req.user!.username });
    res.json({ ok: true });
  });

  r.post("/totp/disable", async (req, res) => {
    const p = PasswordOnly.extend({ code: z.string().trim().max(10) }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request" });
    if (!(await checkCurrent(req.user!.id, p.data.currentPassword))) return res.status(403).json({ error: "wrong_password" });
    const row = db.prepare("SELECT totp_secret, totp_last_step FROM users WHERE id = ?").get(req.user!.id) as Record<string, any>;
    if (!row.totp_secret) return res.status(400).json({ error: "not_enabled" });
    if (verifyTotp(row.totp_secret, p.data.code, row.totp_last_step) === null) return res.status(400).json({ error: "invalid_totp" });
    db.prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?").run(req.user!.id);
    audit(db, req, "totp_disabled", { userId: req.user!.id, username: req.user!.username });
    res.json({ ok: true });
  });

  r.get("/sessions", (req, res) => {
    const rows = db
      .prepare("SELECT id_hash, created_at, last_seen, ip, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen DESC")
      .all(req.user!.id) as Record<string, any>[];
    res.json(
      rows.map((s) => ({
        id: s.id_hash.slice(0, 16), createdAt: s.created_at, lastSeen: s.last_seen, ip: s.ip, userAgent: s.user_agent,
        current: s.id_hash === req.sessionHash,
      })),
    );
  });

  r.post("/sessions/revoke-others", (req, res) => {
    revokeUserSessions(db, req.user!.id, req.sessionHash);
    audit(db, req, "sessions_revoked", { userId: req.user!.id, username: req.user!.username });
    res.json({ ok: true });
  });

  return r;
}
