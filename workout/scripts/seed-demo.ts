// Fills a NEW, EMPTY database with made-up demo data for local previews and
// PR screenshots. Refuses to touch a database that already has accounts.
//   WORKOUT_DB_PATH=./data/demo.db node scripts/seed-demo.ts
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { openDb, now } from "../server/db.ts";
import { hashPassword } from "../server/crypto.ts";

const path = process.env.WORKOUT_DB_PATH ?? "./data/demo.db";
if (process.env.NODE_ENV === "production") throw new Error("Not in production.");
const db = openDb(path);
if ((db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n > 0) {
  throw new Error(`${path} already has accounts; seed-demo only fills an empty database.`);
}

// Deterministic pseudo-random so screenshots are stable.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const pw = { demo_admin: randomBytes(12).toString("base64url"), demo_partner: randomBytes(12).toString("base64url") };
const t = now();
const add = async (u: string, name: string, role: string, color: string) =>
  Number(
    db.prepare("INSERT INTO users (username, display_name, role, password_hash, color, created_at, password_changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(u, name, role, await hashPassword(pw[u as keyof typeof pw]), color, t - 80 * 86_400_000, t - 80 * 86_400_000).lastInsertRowid,
  );
const A = await add("demo_admin", "Beckett", "admin", "#e82127");
const B = await add("demo_partner", "Alex", "member", "#38bdf8");

type Ex = [string, "strength" | "cardio", number | null, number | null, number | null, number | null, number | null];
const workouts: Record<string, Ex[]> = {
  "Push day": [["Bench press", "strength", 4, 6, 185, null, null], ["Overhead press", "strength", 3, 8, 105, null, null], ["Incline dumbbell press", "strength", 3, 10, 60, null, null], ["Treadmill incline walk", "cardio", null, null, null, 15, 1]],
  "Pull day": [["Deadlift", "strength", 3, 5, 275, null, null], ["Barbell row", "strength", 4, 8, 155, null, null], ["Lat pulldown", "strength", 3, 12, 130, null, null]],
  "Leg day": [["Back squat", "strength", 4, 6, 225, null, null], ["Romanian deadlift", "strength", 3, 10, 185, null, null], ["Walking lunge", "strength", 3, 12, 40, null, null], ["Bike", "cardio", null, null, null, 10, 3]],
  "Long run": [["Run", "cardio", null, null, null, 40, 4.5]],
  "Intervals": [["Rower intervals", "cardio", null, null, null, 20, 3], ["Assault bike", "cardio", null, null, null, 10, 2]],
};
const wid: Record<string, number> = {};
const exIds: Record<string, { id: number; e: Ex }[]> = {};
for (const [name, list] of Object.entries(workouts)) {
  const id = Number(db.prepare("INSERT INTO workouts (name, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
    name, name === "Long run" ? "Easy conversational pace." : "", rnd() > 0.3 ? A : B, t, t).lastInsertRowid);
  wid[name] = id;
  exIds[name] = list.map((e, i) => ({
    id: Number(db.prepare("INSERT INTO exercises (workout_id, position, name, kind, target_sets, target_reps, target_weight, target_minutes, target_distance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, i, ...e).lastInsertRowid),
    e,
  }));
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const plan = ["Push day", "Long run", "Pull day", null, "Leg day", "Intervals", null]; // Mon..Sun
// Dates are relative to today: about 12 weeks of history and 3 weeks ahead.
const local = new Date();
const todayIso = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
const start = new Date(`${todayIso}T12:00:00Z`);
start.setUTCDate(start.getUTCDate() - 84 - ((start.getUTCDay() + 6) % 7));
const end = new Date(`${todayIso}T12:00:00Z`);
end.setUTCDate(end.getUTCDate() + 21);
for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
  const w = plan[(d.getUTCDay() + 6) % 7];
  if (!w) continue;
  const date = iso(d);
  const who = w === "Long run" && rnd() > 0.5 ? [A] : [A, B];
  const sid = Number(db.prepare("INSERT INTO scheduled (workout_id, date, created_by, created_at) VALUES (?, ?, ?, ?)").run(wid[w], date, A, t).lastInsertRowid);
  for (const u of who) db.prepare("INSERT INTO scheduled_assignees VALUES (?, ?)").run(sid, u);
  if (date > todayIso) continue;
  const weeks = (d.getTime() - start.getTime()) / (7 * 86_400_000);
  for (const u of who) {
    if (rnd() < 0.12) continue; // the occasional skipped day
    const isToday = date === todayIso;
    const lid = Number(db.prepare("INSERT INTO logs (scheduled_id, user_id, completed, notes, updated_at) VALUES (?, ?, ?, ?, ?)").run(
      sid, u, isToday && u === B ? 0 : 1, rnd() > 0.85 ? "Felt strong today." : "", t).lastInsertRowid);
    for (const { id, e } of exIds[w]) {
      if (e[1] === "strength") {
        const base = (e[4] ?? 50) * (u === A ? 0.92 : 0.66);
        const weight = Math.round((base * (1 + 0.012 * weeks)) / 5) * 5;
        for (let s = 1; s <= (e[2] ?? 3); s++) {
          const reps = Math.max(3, (e[3] ?? 8) + Math.round(rnd() * 2 - 1) - (s > 3 ? 1 : 0));
          db.prepare("INSERT INTO log_entries (log_id, exercise_id, set_number, weight, reps) VALUES (?, ?, ?, ?, ?)").run(lid, id, s, weight, reps);
        }
      } else {
        const minutes = Math.round((e[5] ?? 20) * (u === A ? 1 : 1.15) * (0.85 + rnd() * 0.3) * (1 + 0.01 * weeks));
        const dist = Math.round((e[6] ?? 2) * (u === A ? 1 : 1.1) * (0.9 + rnd() * 0.2) * (1 + 0.012 * weeks) * 10) / 10;
        db.prepare("INSERT INTO log_entries (log_id, exercise_id, set_number, minutes, distance) VALUES (?, ?, ?, ?, ?)").run(lid, id, 1, minutes, dist);
      }
    }
  }
}

// Make each workout's upcoming dates a weekly series, so cancelling shows both choices.
for (const id of Object.values(wid)) {
  const first = db.prepare("SELECT MIN(id) AS id FROM scheduled WHERE workout_id = ? AND date > ?").get(id, todayIso) as { id: number | null };
  if (first.id) db.prepare("UPDATE scheduled SET series_id = ? WHERE workout_id = ? AND date > ?").run(first.id, id, todayIso);
}

// A few security-log entries so the admin page isn't empty.
const ev = db.prepare("INSERT INTO audit_events (at, user_id, username, event, ip, detail) VALUES (?, ?, ?, ?, ?, ?)");
ev.run(t - 9 * 86_400_000, A, "demo_admin", "user_created", "203.0.113.10", "demo_partner");
ev.run(t - 3 * 86_400_000, null, "admin", "login_failed", "198.51.100.23", null);
ev.run(t - 3 * 86_400_000 + 5000, null, "root", "login_failed", "198.51.100.23", null);
ev.run(t - 2 * 86_400_000, B, "demo_partner", "totp_enabled", "203.0.113.44", null);
ev.run(t - 86_400_000, B, "demo_partner", "login", "203.0.113.44", null);

writeFileSync(`${path}.passwords.json`, JSON.stringify(pw, null, 2), { mode: 0o600 });
console.log(`Seeded ${path}. Demo passwords written to ${path}.passwords.json (local only, gitignored).`);
