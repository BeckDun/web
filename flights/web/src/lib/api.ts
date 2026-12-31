// The web app's one door to data. In the preview build (VITE_DEMO=1) it runs the
// made-up demo service in the browser; otherwise it calls this app's own server.
import { MockService, type FlightService } from "../../../shared/service.ts";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  if (res.status === 401) {
    window.dispatchEvent(new Event("flights:locked"));
    throw new Error("locked");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? `HTTP ${res.status}`);
  return res.status === 204 ? (undefined as T) : res.json();
}

class HttpService implements FlightService {
  list = () => call<any>("GET", "/flights");
  add = (ident: string, date: string, note: string | null) => call<any>("POST", "/flights", { ident, date, note });
  remove = (id: number) => call<void>("DELETE", `/flights/${id}`);
  detail = (id: number) => call<any>("GET", `/flights/${id}`).catch((e) => (e.message === "not_found" ? null : Promise.reject(e)));
  programs = () => call<any>("GET", "/airports");
  status = () => call<any>("GET", "/status");
  mapConfig = () => call<any>("GET", "/map").catch(() => ({ provider: "none" as const }));
}

export const DEMO = import.meta.env.VITE_DEMO === "1";
export const api: FlightService = DEMO ? new MockService() : new HttpService();

export const session = {
  get: (): Promise<{ unlocked: boolean; lockEnabled: boolean }> => (DEMO ? Promise.resolve({ unlocked: true, lockEnabled: false }) : call("GET", "/session")),
  unlock: (passphrase: string) => call<{ unlocked: boolean }>("POST", "/session", { passphrase }),
  lock: () => call("DELETE", "/session"),
};
