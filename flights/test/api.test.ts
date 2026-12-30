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
