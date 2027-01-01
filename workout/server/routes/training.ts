import { Router } from "express";
import { z } from "zod";
import type { DB } from "../db.ts";
import { now, tx } from "../db.ts";
import { requireCsrf, requireUser } from "../auth.ts";

const num = (max: number) => z.number().finite().min(0).max(max).nullable().optional();
const Exercise = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(["strength", "cardio"]),
  targetSets: num(20),
  targetReps: num(200),
  targetWeight: num(2000),
  targetMinutes: num(600),
  targetDistance: num(200),
});
const WorkoutBody = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(""),
  exercises: z.array(Exercise).min(1).max(30),
});
const Date_ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ScheduleBody = z.object({
  workoutId: z.number().int().positive(),
  date: Date_,
  assignees: z.array(z.number().int().positive()).min(1).max(2),
  // Outlook-style repeat: weekdays (0 = Sunday ... 6 = Saturday) and how many weeks.
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  weeks: z.number().int().min(1).max(26).default(1),
});
const LogBody = z.object({
  completed: z.boolean(),
  notes: z.string().max(1000).default(""),
  entries: z
    .array(
      z.object({
        exerciseId: z.number().int().positive(),
        setNumber: z.number().int().min(1).max(30),
        weight: num(2000),
        reps: num(500),
        minutes: num(1440),
        distance: num(500),
      }),
    )
    .max(400),
});

/** Every date the repeat produces: the chosen weekdays, for `weeks` weeks, starting on `start`. */
export function occurrences(start: string, days: number[], weeks: number): string[] {
  if (days.length === 0) return [start];
  const s = new Date(`${start}T12:00:00Z`);
  const sunday = addDays(start, -s.getUTCDay()); // the week (Sunday first) that holds the start date
  const picked = [...new Set(days)].sort();
  const out: string[] = [];
  for (let w = 0; w < weeks; w++) {
    for (const d of picked) {
      const date = addDays(sunday, w * 7 + d);
      if (date >= start) out.push(date);
    }
  }
  return out;
}

function validDate(date: string): boolean {
  const d = new Date(`${date}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function trainingRoutes(db: DB) {
  const r = Router();
  r.use(requireUser, requireCsrf);

  const exercisesFor = (workoutId: number) =>
    (db.prepare("SELECT * FROM exercises WHERE workout_id = ? ORDER BY position").all(workoutId) as Record<string, any>[]).map((e) => ({
      id: e.id, name: e.name, kind: e.kind, targetSets: e.target_sets, targetReps: e.target_reps, targetWeight: e.target_weight,
      targetMinutes: e.target_minutes, targetDistance: e.target_distance,
    }));

  const canEdit = (req: any, createdBy: number | null) => req.user.role === "admin" || createdBy === req.user.id;

  // People (both accounts) - for assignee pickers and colors.
  r.get("/people", (_req, res) => {
    res.json(db.prepare("SELECT id, display_name AS displayName, color, role FROM users WHERE disabled = 0 ORDER BY id").all());
  });

  // ---- Workout library ----------------------------------------------------
  r.get("/workouts", (_req, res) => {
    const rows = db
      .prepare(
        `SELECT w.*, u.display_name AS creator, (SELECT COUNT(*) FROM scheduled s WHERE s.workout_id = w.id) AS times_scheduled
         FROM workouts w LEFT JOIN users u ON u.id = w.created_by WHERE w.archived = 0 ORDER BY w.updated_at DESC`,
      )
      .all() as Record<string, any>[];
    res.json(
      rows.map((w) => ({
        id: w.id, name: w.name, description: w.description, createdBy: w.created_by, creator: w.creator,
        timesScheduled: w.times_scheduled, exercises: exercisesFor(w.id),
      })),
    );
  });

  const writeExercises = (workoutId: number, list: z.infer<typeof Exercise>[]) => {
    const ins = db.prepare(
      "INSERT INTO exercises (workout_id, position, name, kind, target_sets, target_reps, target_weight, target_minutes, target_distance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    list.forEach((e, i) =>
      ins.run(workoutId, i, e.name, e.kind, e.targetSets ?? null, e.targetReps ?? null, e.targetWeight ?? null, e.targetMinutes ?? null, e.targetDistance ?? null),
    );
  };

  r.post("/workouts", (req, res) => {
    const p = WorkoutBody.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request", message: p.error.issues[0]?.message });
    const id = tx(db, () => {
      const t = now();
      const info = db
        .prepare("INSERT INTO workouts (name, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(p.data.name, p.data.description, req.user!.id, t, t);
      const wid = Number(info.lastInsertRowid);
      writeExercises(wid, p.data.exercises);
      return wid;
    });
    res.status(201).json({ id });
  });

  r.put("/workouts/:id", (req, res) => {
    const w = db.prepare("SELECT * FROM workouts WHERE id = ? AND archived = 0").get(Number(req.params.id)) as Record<string, any> | undefined;
    if (!w) return res.status(404).json({ error: "not_found" });
    if (!canEdit(req, w.created_by)) return res.status(403).json({ error: "forbidden" });
    const p = WorkoutBody.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request", message: p.error.issues[0]?.message });
    const logged = (db.prepare(
      "SELECT COUNT(*) AS n FROM log_entries le JOIN exercises e ON e.id = le.exercise_id WHERE e.workout_id = ?",
    ).get(w.id) as { n: number }).n;
    if (logged > 0) {
      return res.status(409).json({ error: "has_logs", message: "This workout already has logged sets. Duplicate it to make changes." });
    }
    tx(db, () => {
      db.prepare("UPDATE workouts SET name = ?, description = ?, updated_at = ? WHERE id = ?").run(p.data.name, p.data.description, now(), w.id);
      db.prepare("DELETE FROM exercises WHERE workout_id = ?").run(w.id);
      writeExercises(w.id, p.data.exercises);
    });
    res.json({ ok: true });
  });

  r.delete("/workouts/:id", (req, res) => {
    const w = db.prepare("SELECT * FROM workouts WHERE id = ?").get(Number(req.params.id)) as Record<string, any> | undefined;
    if (!w) return res.status(404).json({ error: "not_found" });
    if (!canEdit(req, w.created_by)) return res.status(403).json({ error: "forbidden" });
    // Keep history: archive instead of deleting, and drop only future, unlogged schedule items.
    tx(db, () => {
      db.prepare("UPDATE workouts SET archived = 1 WHERE id = ?").run(w.id);
      db.prepare(
        "DELETE FROM scheduled WHERE workout_id = ? AND date >= date('now') AND id NOT IN (SELECT scheduled_id FROM logs)",
      ).run(w.id);
    });
    res.json({ ok: true });
  });

  // ---- Schedule -----------------------------------------------------------
  r.get("/schedule", (req, res) => {
    const from = Date_.safeParse(req.query.from);
    const to = Date_.safeParse(req.query.to);
    if (!from.success || !to.success) return res.status(400).json({ error: "invalid_request" });
    const rows = db
      .prepare(
        `SELECT s.id, s.date, s.workout_id, w.name, s.created_by, s.series_id FROM scheduled s JOIN workouts w ON w.id = s.workout_id
         WHERE s.date BETWEEN ? AND ? ORDER BY s.date, s.id`,
      )
      .all(from.data, to.data) as Record<string, any>[];
    const assignees = db.prepare(
      `SELECT a.user_id, COALESCE(l.completed, 0) AS completed, l.id IS NOT NULL AS started
       FROM scheduled_assignees a LEFT JOIN logs l ON l.scheduled_id = a.scheduled_id AND l.user_id = a.user_id
       WHERE a.scheduled_id = ?`,
    );
    res.json(
      rows.map((s) => ({
        id: s.id, date: s.date, workoutId: s.workout_id, name: s.name, createdBy: s.created_by, seriesId: s.series_id,
        assignees: (assignees.all(s.id) as Record<string, any>[]).map((a) => ({ userId: a.user_id, completed: !!a.completed, started: !!a.started })),
      })),
    );
  });

  r.post("/schedule", (req, res) => {
    const p = ScheduleBody.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request", message: p.error.issues[0]?.message });
    const w = db.prepare("SELECT id FROM workouts WHERE id = ? AND archived = 0").get(p.data.workoutId);
    if (!w) return res.status(404).json({ error: "not_found" });
    const valid = new Set((db.prepare("SELECT id FROM users WHERE disabled = 0").all() as { id: number }[]).map((u) => u.id));
    const people = [...new Set(p.data.assignees)];
    if (!people.every((id) => valid.has(id))) return res.status(400).json({ error: "invalid_assignee" });
    if (!validDate(p.data.date)) return res.status(400).json({ error: "invalid_request" });
    const dates = occurrences(p.data.date, p.data.days, p.data.weeks);
    if (dates.length === 0) return res.status(400).json({ error: "no_dates", message: "Those days don't include any date from the start day on." });
    const ids = tx(db, () => {
      const out: number[] = [];
      for (const date of dates) {
        const info = db
          .prepare("INSERT INTO scheduled (workout_id, date, created_by, created_at) VALUES (?, ?, ?, ?)")
          .run(p.data.workoutId, date, req.user!.id, now());
        const sid = Number(info.lastInsertRowid);
        for (const uid of people) db.prepare("INSERT INTO scheduled_assignees (scheduled_id, user_id) VALUES (?, ?)").run(sid, uid);
        out.push(sid);
      }
      // More than one date makes a series, named after its first occurrence.
      if (out.length > 1) db.prepare(`UPDATE scheduled SET series_id = ? WHERE id IN (${out.map(() => "?").join(",")})`).run(out[0], ...out);
      return out;
    });
    res.status(201).json({ ids });
  });

  // Move a scheduled workout to another day (drag and drop on the calendar).
  // Only to today or later, only before anyone has logged it, and only by the
  // admin, whoever scheduled it, or someone it's scheduled for.
  r.patch("/schedule/:id", (req, res) => {
    const s = db.prepare("SELECT * FROM scheduled WHERE id = ?").get(Number(req.params.id)) as Record<string, any> | undefined;
    if (!s) return res.status(404).json({ error: "not_found" });
    const p = z.object({ date: Date_ }).safeParse(req.body);
    if (!p.success || !validDate(p.data.date)) return res.status(400).json({ error: "invalid_request" });
    const assigned = !!db.prepare("SELECT 1 FROM scheduled_assignees WHERE scheduled_id = ? AND user_id = ?").get(s.id, req.user!.id);
    if (!canEdit(req, s.created_by) && !assigned) return res.status(403).json({ error: "forbidden" });
    // The browser blocks past days in the person's own time zone; the server allows
    // one day of slack because it can't know that zone.
    if (p.data.date < addDays(new Date().toISOString().slice(0, 10), -1)) {
      return res.status(400).json({ error: "past_date", message: "Workouts can only be moved to today or a later day." });
    }
    if (db.prepare("SELECT 1 FROM logs WHERE scheduled_id = ?").get(s.id)) {
      return res.status(409).json({ error: "has_logs", message: "This workout already has a log, so it stays on its day." });
    }
    db.prepare("UPDATE scheduled SET date = ? WHERE id = ?").run(p.data.date, s.id);
    res.json({ ok: true });
  });

  // Change who a scheduled workout is for: add or take away the other person.
  // Allowed for the admin, whoever scheduled it, or someone it's scheduled for.
  // Someone who has already logged it can't be taken off, so their history stays.
  r.put("/schedule/:id/assignees", (req, res) => {
    const s = db.prepare("SELECT * FROM scheduled WHERE id = ?").get(Number(req.params.id)) as Record<string, any> | undefined;
    if (!s) return res.status(404).json({ error: "not_found" });
    const p = z.object({ assignees: z.array(z.number().int().positive()).min(1).max(2) }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request", message: "Pick at least one person." });
    const current = (db.prepare("SELECT user_id FROM scheduled_assignees WHERE scheduled_id = ?").all(s.id) as { user_id: number }[]).map(
      (a) => a.user_id,
    );
    if (!canEdit(req, s.created_by) && !current.includes(req.user!.id)) return res.status(403).json({ error: "forbidden" });
    const next = [...new Set(p.data.assignees)];
    const valid = new Set((db.prepare("SELECT id FROM users WHERE disabled = 0").all() as { id: number }[]).map((u) => u.id));
    if (!next.every((id) => valid.has(id))) return res.status(400).json({ error: "invalid_assignee" });
    const logged = (db.prepare("SELECT user_id FROM logs WHERE scheduled_id = ?").all(s.id) as { user_id: number }[]).map((l) => l.user_id);
    if (logged.some((id) => !next.includes(id))) {
      return res.status(409).json({ error: "has_logs", message: "Someone who already logged this workout can't be taken off it." });
    }
    tx(db, () => {
      db.prepare("DELETE FROM scheduled_assignees WHERE scheduled_id = ?").run(s.id);
      for (const id of next) db.prepare("INSERT INTO scheduled_assignees (scheduled_id, user_id) VALUES (?, ?)").run(s.id, id);
    });
    res.json({ ok: true, assignees: next });
  });

  r.delete("/schedule/:id", (req, res) => {
    const s = db.prepare("SELECT * FROM scheduled WHERE id = ?").get(Number(req.params.id)) as Record<string, any> | undefined;
    if (!s) return res.status(404).json({ error: "not_found" });
    if (!canEdit(req, s.created_by)) return res.status(403).json({ error: "forbidden" });
    const others = db.prepare("SELECT 1 FROM logs WHERE scheduled_id = ? AND user_id <> ?").get(s.id, req.user!.id);
    if (others && req.user!.role !== "admin") {
      return res.status(409).json({ error: "has_logs", message: "Someone else already logged this workout." });
    }
    if (req.query.scope === "series" && s.series_id) {
      // Cancel the series: every occurrence from this one on that nobody has logged.
      // Logged ones stay, so history and metrics are kept.
      const info = db
        .prepare("DELETE FROM scheduled WHERE series_id = ? AND date >= ? AND id NOT IN (SELECT scheduled_id FROM logs)")
        .run(s.series_id, s.date);
      return res.json({ ok: true, removed: Number(info.changes) });
    }
    db.prepare("DELETE FROM scheduled WHERE id = ?").run(s.id);
    res.json({ ok: true, removed: 1 });
  });

  // ---- Scheduled workout detail + logs -----------------------------------
  r.get("/schedule/:id", (req, res) => {
    const s = db
      .prepare("SELECT s.*, w.name, w.description FROM scheduled s JOIN workouts w ON w.id = s.workout_id WHERE s.id = ?")
      .get(Number(req.params.id)) as Record<string, any> | undefined;
    if (!s) return res.status(404).json({ error: "not_found" });
    const assignees = (db.prepare("SELECT user_id FROM scheduled_assignees WHERE scheduled_id = ?").all(s.id) as { user_id: number }[]).map(
      (a) => a.user_id,
    );
    const logs = (db.prepare("SELECT * FROM logs WHERE scheduled_id = ?").all(s.id) as Record<string, any>[]).map((l) => ({
      userId: l.user_id, completed: !!l.completed, notes: l.notes, updatedAt: l.updated_at,
      entries: (db.prepare("SELECT * FROM log_entries WHERE log_id = ? ORDER BY exercise_id, set_number").all(l.id) as Record<string, any>[]).map(
        (e) => ({ exerciseId: e.exercise_id, setNumber: e.set_number, weight: e.weight, reps: e.reps, minutes: e.minutes, distance: e.distance }),
      ),
    }));
    const seriesLeft = s.series_id
      ? (db
          .prepare("SELECT COUNT(*) AS n FROM scheduled WHERE series_id = ? AND date >= ? AND id NOT IN (SELECT scheduled_id FROM logs)")
          .get(s.series_id, s.date) as { n: number }).n
      : 0;
    res.json({
      id: s.id, date: s.date, workoutId: s.workout_id, name: s.name, description: s.description, createdBy: s.created_by,
      seriesId: s.series_id, seriesLeft,
      assignees, exercises: exercisesFor(s.workout_id), logs,
    });
  });

  // Each person can only write their own log, and only for workouts assigned to them.
  r.put("/schedule/:id/log", (req, res) => {
    const sid = Number(req.params.id);
    const s = db.prepare("SELECT * FROM scheduled WHERE id = ?").get(sid) as Record<string, any> | undefined;
    if (!s) return res.status(404).json({ error: "not_found" });
    if (!db.prepare("SELECT 1 FROM scheduled_assignees WHERE scheduled_id = ? AND user_id = ?").get(sid, req.user!.id)) {
      return res.status(403).json({ error: "not_assigned", message: "This workout isn't scheduled for you." });
    }
    const p = LogBody.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "invalid_request", message: p.error.issues[0]?.message });
    const allowed = new Set(exercisesFor(s.workout_id).map((e) => e.id));
    if (!p.data.entries.every((e) => allowed.has(e.exerciseId))) return res.status(400).json({ error: "invalid_exercise" });
    tx(db, () => {
      db.prepare(
        `INSERT INTO logs (scheduled_id, user_id, completed, notes, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scheduled_id, user_id) DO UPDATE SET completed = excluded.completed, notes = excluded.notes, updated_at = excluded.updated_at`,
      ).run(sid, req.user!.id, p.data.completed ? 1 : 0, p.data.notes, now());
      const log = db.prepare("SELECT id FROM logs WHERE scheduled_id = ? AND user_id = ?").get(sid, req.user!.id) as { id: number };
      db.prepare("DELETE FROM log_entries WHERE log_id = ?").run(log.id);
      const ins = db.prepare(
        "INSERT INTO log_entries (log_id, exercise_id, set_number, weight, reps, minutes, distance) VALUES (?, ?, ?, ?, ?, ?, ?)",
      );
      for (const e of p.data.entries) ins.run(log.id, e.exerciseId, e.setNumber, e.weight ?? null, e.reps ?? null, e.minutes ?? null, e.distance ?? null);
    });
    res.json({ ok: true });
  });

  // ---- Metrics ------------------------------------------------------------
  r.get("/metrics", (_req, res) => {
    const people = db.prepare("SELECT id, display_name AS displayName, color FROM users WHERE disabled = 0 ORDER BY id").all() as Record<string, any>[];
    const perWorkout = db
      .prepare(
        `SELECT l.user_id, s.date, w.name, s.id AS scheduled_id,
                COALESCE(SUM(CASE WHEN e.kind = 'strength' THEN COALESCE(le.weight,0) * COALESCE(le.reps,0) END), 0) AS volume,
                COALESCE(SUM(CASE WHEN e.kind = 'strength' THEN COALESCE(le.reps,0) END), 0) AS reps,
                COALESCE(SUM(CASE WHEN e.kind = 'strength' AND le.reps > 0 THEN 1 END), 0) AS sets,
                COALESCE(SUM(CASE WHEN e.kind = 'cardio' THEN COALESCE(le.minutes,0) END), 0) AS cardio_minutes,
                COALESCE(SUM(CASE WHEN e.kind = 'cardio' THEN COALESCE(le.distance,0) END), 0) AS cardio_distance
         FROM logs l JOIN scheduled s ON s.id = l.scheduled_id JOIN workouts w ON w.id = s.workout_id
         LEFT JOIN log_entries le ON le.log_id = l.id LEFT JOIN exercises e ON e.id = le.exercise_id
         WHERE l.completed = 1 GROUP BY l.id ORDER BY s.date`,
      )
      .all() as Record<string, any>[];
    // Best estimated one-rep max (Epley) per person, exercise name and day.
    const lifts = db
      .prepare(
        `SELECT l.user_id, s.date, e.name AS exercise, MAX(le.weight * (1 + le.reps / 30.0)) AS e1rm, MAX(le.weight) AS top_weight
         FROM log_entries le JOIN logs l ON l.id = le.log_id JOIN scheduled s ON s.id = l.scheduled_id JOIN exercises e ON e.id = le.exercise_id
         WHERE l.completed = 1 AND e.kind = 'strength' AND le.weight > 0 AND le.reps > 0
         GROUP BY l.user_id, s.date, lower(e.name) ORDER BY s.date`,
      )
      .all() as Record<string, any>[];

    const out = people.map((p) => {
      const mine = perWorkout.filter((w) => w.user_id === p.id);
      const sum = (k: string) => mine.reduce((a, w) => a + Number(w[k]), 0);
      const myLifts = lifts.filter((l) => l.user_id === p.id);
      const prs = new Map<string, { exercise: string; weight: number; e1rm: number; date: string }>();
      for (const l of myLifts) {
        const key = String(l.exercise).toLowerCase();
        const cur = prs.get(key);
        if (!cur || l.e1rm > cur.e1rm) prs.set(key, { exercise: l.exercise, weight: l.top_weight, e1rm: Math.round(l.e1rm), date: l.date });
      }
      return {
        ...p,
        totals: {
          workouts: mine.length, volume: Math.round(sum("volume")), sets: sum("sets"), reps: sum("reps"),
          cardioMinutes: Math.round(sum("cardio_minutes")), cardioDistance: Math.round(sum("cardio_distance") * 10) / 10,
        },
        workouts: mine.map((w) => ({
          date: w.date, name: w.name, scheduledId: w.scheduled_id, volume: Math.round(w.volume),
          cardioMinutes: Math.round(w.cardio_minutes), cardioDistance: w.cardio_distance,
        })),
        lifts: myLifts.map((l) => ({ date: l.date, exercise: l.exercise, e1rm: Math.round(l.e1rm), topWeight: l.top_weight })),
        prs: [...prs.values()].sort((a, b) => b.e1rm - a.e1rm).slice(0, 6),
      };
    });
    res.json({ people: out });
  });

  return r;
}
