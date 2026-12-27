import type { AddressInfo } from "node:net";
import { openDb, now } from "../server/db.ts";
import { createApp } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import { hashPassword } from "../server/crypto.ts";

export const ORIGIN = "http://localhost:5173";

export async function startServer() {
  const db = openDb(":memory:");
  const cfg = { ...loadConfig({ NODE_ENV: "test" } as any), publicOrigin: ORIGIN };
  const app = createApp(db, cfg);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { db, cfg, base, close: () => new Promise((r) => server.close(r)) };
}

export async function addUser(db: any, username: string, password: string, role: "admin" | "member" = "member") {
  const t = now();
  const info = db
    .prepare("INSERT INTO users (username, display_name, role, password_hash, created_at, password_changed_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(username, username, role, await hashPassword(password), t, t);
  return Number(info.lastInsertRowid);
}

/** A tiny browser-like client: keeps the cookie and CSRF token, sends Origin. */
export class Client {
  cookie = "";
  csrf = "";
  base: string;
  constructor(base: string) {
    this.base = base;
  }
  async req(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = { origin: ORIGIN, ...extra };
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf) headers["x-csrf-token"] = this.csrf;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, json, headers: res.headers };
  }
  async login(username: string, password: string, totp?: string) {
    const r = await this.req("POST", "/api/auth/login", { username, password, totp });
    if (r.json?.csrf) this.csrf = r.json.csrf;
    return r;
  }
}
