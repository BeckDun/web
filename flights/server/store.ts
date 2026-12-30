// SQLite storage: the flights you track, the little that's kept from the FAA
// stream for them, and a timeline of changes.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { FlightEvent, FlightSnapshot, TrackedFlight } from "../shared/types.ts";

export type DB = DatabaseSync;

export function openDb(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS tracked (
      id INTEGER PRIMARY KEY,
      ident TEXT NOT NULL,
      callsign TEXT NOT NULL,
      date TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (ident, date)
    );
    CREATE TABLE IF NOT EXISTS legs (
      key TEXT PRIMARY KEY,          -- callsign|local departure date
      callsign TEXT NOT NULL,
      date TEXT NOT NULL,
      registration TEXT,
      origin TEXT,
      destination TEXT,
      snapshot TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS legs_by_tail ON legs (registration, destination);
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      key TEXT NOT NULL,
      at TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_by_key ON events (key, at);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  `);
  return db;
}

export const legKey = (callsign: string, date: string) => `${callsign}|${date}`;

export class Store {
  db: DB;
  constructor(db: DB) {
    this.db = db;
  }

  tracked(): TrackedFlight[] {
    return this.db.prepare("SELECT id, ident, date, note FROM tracked ORDER BY date, ident").all() as any;
  }
  trackedWithCallsign(): Array<TrackedFlight & { callsign: string }> {
    return this.db.prepare("SELECT id, ident, callsign, date, note FROM tracked").all() as any;
  }
  getTracked(id: number): (TrackedFlight & { callsign: string }) | null {
    return (this.db.prepare("SELECT id, ident, callsign, date, note FROM tracked WHERE id = ?").get(id) as any) ?? null;
  }
  addTracked(ident: string, callsign: string, date: string, note: string | null): TrackedFlight {
    const now = new Date().toISOString();
    this.db.prepare("INSERT INTO tracked (ident, callsign, date, note, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (ident, date) DO UPDATE SET note = excluded.note").run(ident, callsign, date, note, now);
    const row = this.db.prepare("SELECT id, ident, date, note FROM tracked WHERE ident = ? AND date = ?").get(ident, date) as any;
    this.addEvent(legKey(callsign, date), now, "info", "Started tracking.");
    return row;
  }
  removeTracked(id: number) {
    this.db.prepare("DELETE FROM tracked WHERE id = ?").run(id);
  }

  leg(key: string): FlightSnapshot | null {
    const row = this.db.prepare("SELECT snapshot FROM legs WHERE key = ?").get(key) as any;
    return row ? JSON.parse(row.snapshot) : null;
  }
  saveLeg(key: string, s: FlightSnapshot) {
    this.db
      .prepare(
        `INSERT INTO legs (key, callsign, date, registration, origin, destination, snapshot, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET registration = excluded.registration, origin = excluded.origin, destination = excluded.destination,
         snapshot = excluded.snapshot, updated_at = excluded.updated_at`,
      )
      .run(key, s.callsign, s.date, s.registration, s.origin.airport, s.destination.airport, JSON.stringify(s), s.updatedAt);
  }
  /** Legs flown by one airframe into one airport, newest first: how we find the inbound plane. */
  legsByTailInto(registration: string, airport: string): FlightSnapshot[] {
    return (this.db.prepare("SELECT snapshot FROM legs WHERE registration = ? AND destination = ? ORDER BY updated_at DESC LIMIT 5").all(registration, airport) as any[]).map((r) => JSON.parse(r.snapshot));
  }

  events(key: string): FlightEvent[] {
    return this.db.prepare("SELECT at, kind, text FROM events WHERE key = ? ORDER BY at").all(key) as any;
  }
  addEvent(key: string, at: string, kind: FlightEvent["kind"], text: string) {
    this.db.prepare("INSERT INTO events (key, at, kind, text) VALUES (?, ?, ?, ?)").run(key, at, kind, text);
  }

  getMeta(k: string): string | null {
    return ((this.db.prepare("SELECT v FROM meta WHERE k = ?").get(k) as any)?.v as string) ?? null;
  }
  setMeta(k: string, v: string) {
    this.db.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").run(k, v);
  }

  /** Drops stream data and timelines for flights more than a week old. */
  prune(now = Date.now()) {
    const cutoff = new Date(now - 7 * 86_400_000).toISOString();
    this.db.prepare("DELETE FROM legs WHERE updated_at < ?").run(cutoff);
    this.db.prepare("DELETE FROM events WHERE at < ? AND key NOT IN (SELECT callsign || '|' || date FROM tracked)").run(cutoff);
  }
}
