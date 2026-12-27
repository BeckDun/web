import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client, addUser, startServer, ORIGIN } from "./helpers.ts";
import { totpAt } from "../server/crypto.ts";

let s: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  s = await startServer();
  await addUser(s.db, "beckett", "correct horse battery", "admin");
});
after(() => s.close());

test("API needs a session", async () => {
  const c = new Client(s.base);
  for (const p of ["/api/workouts", "/api/metrics", "/api/admin/users", "/api/schedule?from=2026-01-01&to=2026-02-01"]) {
    assert.equal((await c.req("GET", p)).status, 401, p);
  }
});

test("there is no signup endpoint", async () => {
  const c = new Client(s.base);
  assert.notEqual((await c.req("POST", "/api/auth/signup", { username: "x", password: "y" })).status, 200);
  assert.equal((await c.req("POST", "/api/admin/users", { username: "xyz", displayName: "x", password: "a long enough password" })).status, 401);
  assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM users").get() as any).n, 1);
});

test("wrong password and unknown user give the same answer", async () => {
  const c = new Client(s.base);
  const a = await c.login("beckett", "nope nope nope");
  const b = await c.login("nobody-here", "nope nope nope");
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.deepEqual(a.json, b.json);
});

test("session cookie is HttpOnly and SameSite=Strict, and login sets security headers", async () => {
  const res = await fetch(s.base + "/api/auth/login", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ username: "beckett", password: "correct horse battery" }),
  });
  const cookie = res.headers.get("set-cookie") ?? "";
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  assert.match(res.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("writes need the right Origin, JSON and the CSRF token", async () => {
  const c = new Client(s.base);
  assert.equal((await c.login("beckett", "correct horse battery")).status, 200);
  const body = { name: "Legs", exercises: [{ name: "Squat", kind: "strength" }] };
  // Missing CSRF token
  const tok = c.csrf;
  c.csrf = "";
  assert.equal((await c.req("POST", "/api/workouts", body)).status, 403);
  // Wrong origin
  c.csrf = tok;
  assert.equal((await c.req("POST", "/api/workouts", body, { origin: "https://evil.example" })).status, 403);
  // Cross-site fetch metadata
  assert.equal((await c.req("POST", "/api/workouts", body, { "sec-fetch-site": "cross-site" })).status, 403);
  // Form-encoded body
  const form = await fetch(s.base + "/api/workouts", {
    method: "POST",
    headers: { origin: ORIGIN, cookie: c.cookie, "x-csrf-token": c.csrf, "content-type": "application/x-www-form-urlencoded" },
    body: "name=x",
  });
  assert.equal(form.status, 415);
  // All good
  assert.equal((await c.req("POST", "/api/workouts", body)).status, 201);
});

test("repeated failures lock the username, even for the right password", async () => {
  await addUser(s.db, "locktest", "another fine passphrase");
  const c = new Client(s.base);
  for (let i = 0; i < 5; i++) await c.login("locktest", "wrong wrong wrong");
  const r = await c.login("locktest", "another fine passphrase");
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) > 0);
  s.db.prepare("DELETE FROM users WHERE username = 'locktest'").run();
});

test("admin can create exactly one more account, and no more", async () => {
  s.db.prepare("DELETE FROM login_throttle").run();
  s.db.prepare("DELETE FROM users WHERE role <> 'admin'").run();
  const admin = new Client(s.base);
  await admin.login("beckett", "correct horse battery");
  const weak = await admin.req("POST", "/api/admin/users", { username: "alex", displayName: "Alex", password: "short" });
  assert.equal(weak.status, 400);
  const ok = await admin.req("POST", "/api/admin/users", { username: "alex", displayName: "Alex", password: "lifting is fun 2027" });
  assert.equal(ok.status, 201);
  const third = await admin.req("POST", "/api/admin/users", { username: "sam", displayName: "Sam", password: "a third account pw" });
  assert.equal(third.status, 409);
  assert.equal(third.json.error, "account_limit");

  // The member can't reach admin endpoints.
  const alex = new Client(s.base);
  assert.equal((await alex.login("alex", "lifting is fun 2027")).status, 200);
  assert.equal((await alex.req("GET", "/api/admin/users")).status, 403);
  assert.equal((await alex.req("DELETE", `/api/admin/users/1`)).status, 403);
});

test("resetting a password signs that person out", async () => {
  s.db.prepare("DELETE FROM login_throttle").run();
  const admin = new Client(s.base);
  await admin.login("beckett", "correct horse battery");
  const alex = new Client(s.base);
  await alex.login("alex", "lifting is fun 2027");
  assert.equal((await alex.req("GET", "/api/auth/me")).status, 200);
  const id = (s.db.prepare("SELECT id FROM users WHERE username = 'alex'").get() as any).id;
  assert.equal((await admin.req("POST", `/api/admin/users/${id}/password`, { password: "brand new passphrase" })).status, 200);
  assert.equal((await alex.req("GET", "/api/auth/me")).status, 401);
});

test("logout ends the session server-side", async () => {
  s.db.prepare("DELETE FROM login_throttle").run();
  const c = new Client(s.base);
  await c.login("beckett", "correct horse battery");
  const saved = c.cookie;
  assert.equal((await c.req("POST", "/api/auth/logout", {})).status, 200);
  c.cookie = saved; // replay the old cookie
  assert.equal((await c.req("GET", "/api/auth/me")).status, 401);
});

test("two-factor login works and codes can't be replayed", async () => {
  s.db.prepare("DELETE FROM login_throttle").run();
  const c = new Client(s.base);
  await c.login("beckett", "correct horse battery");
  const setup = await c.req("POST", "/api/account/totp/setup", { currentPassword: "correct horse battery" });
  assert.equal(setup.status, 200);
  assert.match(setup.json.qr, /^data:image\/png;base64,/);
  const code = totpAt(setup.json.secret, Math.floor(Date.now() / 30000));
  assert.equal((await c.req("POST", "/api/account/totp/enable", { code })).status, 200);

  const d = new Client(s.base);
  assert.equal((await d.login("beckett", "correct horse battery")).json.error, "totp_required");
  assert.equal((await d.login("beckett", "correct horse battery", code)).status, 401, "same code twice is rejected");
  const next = totpAt(setup.json.secret, Math.floor(Date.now() / 30000) + 1);
  assert.equal((await d.login("beckett", "correct horse battery", next)).status, 200);
  s.db.prepare("UPDATE users SET totp_secret = NULL WHERE username = 'beckett'").run();
});
