import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import { hashPassword } from "../server/crypto.ts";
import { MockService } from "../shared/service.ts";

const ORIGIN = "http://localhost:5174";

async function start(extra: Record<string, string> = {}) {
  const cfg = loadConfig({ NODE_ENV: "test", ...extra } as any);
  const server = createApp(new MockService(), cfg).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

test("API lists, adds and validates flights", async () => {
  const s = await start();
  try {
    const list = await (await fetch(`${s.base}/flights`)).json();
    assert.equal(list.length, 4);
    const post = (body: unknown, origin = ORIGIN) =>
      fetch(`${s.base}/flights`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
    assert.equal((await post({ ident: "UA 77", date: "2027-01-02" })).status, 201);
    assert.equal((await post({ ident: "not a flight", date: "2027-01-02" })).status, 400);
    assert.equal((await post({ ident: "UA 77", date: "tomorrow" })).status, 400);
    assert.equal((await post({ ident: "UA 77", date: "2027-01-02" }, "https://evil.example")).status, 403);
    const one = await (await fetch(`${s.base}/flights/1`)).json();
    assert.equal(one.flight.ident, "WN 2187");
    assert.equal((await fetch(`${s.base}/flights/999`)).status, 404);
  } finally {
    await s.close();
  }
});

test("with a passphrase set, the API is locked until you unlock it", async () => {
  const s = await start({ FLIGHTS_PASSPHRASE_HASH: await hashPassword("correct horse battery"), FLIGHTS_SESSION_SECRET: "x".repeat(40) });
  try {
    assert.equal((await fetch(`${s.base}/flights`)).status, 401);
    const unlock = (passphrase: string) =>
      fetch(`${s.base}/session`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ passphrase }) });
    assert.equal((await unlock("wrong")).status, 401);
    const ok = await unlock("correct horse battery");
    assert.equal(ok.status, 200);
    const cookie = ok.headers.get("set-cookie")!.split(";")[0];
    assert.match(ok.headers.get("set-cookie")!, /HttpOnly/i);
    assert.equal((await fetch(`${s.base}/flights`, { headers: { cookie } })).status, 200);
    assert.equal((await fetch(`${s.base}/flights`, { headers: { cookie: cookie.slice(0, -3) + "abc" } })).status, 401);
  } finally {
    await s.close();
  }
});

test("production refuses to start without the lock", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production", FLIGHTS_PUBLIC_ORIGIN: "https://flights.example.com", FLIGHTS_DB_PATH: "/tmp/x.db" } as any));
});

test("map settings: none by default, Google or Apple when a key is set", async () => {
  const plain = await start();
  try {
    assert.deepEqual(await (await fetch(`${plain.base}/map`)).json(), { provider: "none" });
    const csp = (await fetch(`${plain.base}/map`)).headers.get("content-security-policy")!;
    assert.doesNotMatch(csp, /googleapis|apple-mapkit/);
  } finally {
    await plain.close();
  }
  const g = await start({ FLIGHTS_GOOGLE_MAPS_KEY: "browser-key" });
  try {
    const res = await fetch(`${g.base}/map`);
    assert.deepEqual(await res.json(), { provider: "google", key: "browser-key" });
    const csp = res.headers.get("content-security-policy")!;
    assert.match(csp, /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    assert.match(csp, /img-src [^;]*https:\/\/\*\.googleapis\.com/);
    assert.equal(res.headers.get("referrer-policy"), "strict-origin");
  } finally {
    await g.close();
  }
  const a = await start({ FLIGHTS_MAPKIT_TOKEN: "mapkit-token" });
  try {
    const res = await fetch(`${a.base}/map`);
    assert.equal((await res.json()).provider, "apple");
    assert.match(res.headers.get("content-security-policy")!, /connect-src [^;]*https:\/\/\*\.apple-mapkit\.com/);
  } finally {
    await a.close();
  }
});

test("the map key is behind the passphrase lock", async () => {
  const s = await start({ FLIGHTS_GOOGLE_MAPS_KEY: "browser-key", FLIGHTS_PASSPHRASE_HASH: await hashPassword("correct horse battery"), FLIGHTS_SESSION_SECRET: "y".repeat(40) });
  try {
    assert.equal((await fetch(`${s.base}/map`)).status, 401);
  } finally {
    await s.close();
  }
});

test("the page's scripts carry the same nonce as its CSP", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "inbound-"));
  writeFileSync(join(dir, "index.html"), '<html><head><script type="module" src="/assets/app.js"></script></head></html>');
  const s = await start({ FLIGHTS_STATIC_DIR: dir });
  try {
    const res = await fetch(s.base.replace(/\/api$/, "/flight/1"));
    const nonce = /'nonce-([^']+)'/.exec(res.headers.get("content-security-policy")!)![1];
    assert.match(await res.text(), new RegExp(`<script nonce="${nonce.replace(/[+/=]/g, (c) => "\\" + c)}" type="module"`));
  } finally {
    await s.close();
  }
});
