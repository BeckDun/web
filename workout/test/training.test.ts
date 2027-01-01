import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client, addUser, startServer } from "./helpers.ts";

let s: Awaited<ReturnType<typeof startServer>>;
let beckett: Client, alex: Client, bId: number, aId: number;
before(async () => {
  s = await startServer();
  bId = await addUser(s.db, "beckett", "correct horse battery", "admin");
  aId = await addUser(s.db, "alex", "lifting is fun 2027");
  beckett = new Client(s.base);
  alex = new Client(s.base);
  await beckett.login("beckett", "correct horse battery");
  await alex.login("alex", "lifting is fun 2027");
});
after(() => s.close());

test("create, schedule, log and see metrics for both people", async () => {
  const w = await beckett.req("POST", "/api/workouts", {
    name: "Push day",
    exercises: [
      { name: "Bench press", kind: "strength", targetSets: 3, targetReps: 5, targetWeight: 185 },
      { name: "Treadmill", kind: "cardio", targetMinutes: 20 },
    ],
  });
  assert.equal(w.status, 201);
  const sch = await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: "2026-12-28", assignees: [bId, aId], days: [1], weeks: 2 });
  assert.equal(sch.status, 201);
  assert.equal(sch.json.ids.length, 2);
  const sid = sch.json.ids[0];
  const detail = await alex.req("GET", `/api/schedule/${sid}`);
  const [bench, tread] = detail.json.exercises;

  const r1 = await beckett.req("PUT", `/api/schedule/${sid}/log`, {
    completed: true,
    entries: [
      { exerciseId: bench.id, setNumber: 1, weight: 185, reps: 5 },
      { exerciseId: bench.id, setNumber: 2, weight: 185, reps: 5 },
      { exerciseId: tread.id, setNumber: 1, minutes: 20, distance: 2 },
    ],
  });
  assert.equal(r1.status, 200);
  await alex.req("PUT", `/api/schedule/${sid}/log`, {
    completed: true, entries: [{ exerciseId: bench.id, setNumber: 1, weight: 135, reps: 8 }],
  });

  const m = await alex.req("GET", "/api/metrics");
  const b = m.json.people.find((p: any) => p.id === bId);
  const a = m.json.people.find((p: any) => p.id === aId);
  assert.equal(b.totals.volume, 185 * 5 * 2);
  assert.equal(b.totals.cardioMinutes, 20);
  assert.equal(a.totals.volume, 135 * 8);
  assert.equal(b.prs[0].exercise, "Bench press");

  const cal = await alex.req("GET", "/api/schedule?from=2026-12-01&to=2027-01-31");
  assert.equal(cal.json.length, 2);
  assert.equal(cal.json[0].assignees.every((x: any) => x.completed), true);
  assert.equal(cal.json[1].date, "2027-01-04");
});

test("you can only log your own workout, and only if it's assigned to you", async () => {
  const w = await beckett.req("POST", "/api/workouts", { name: "Solo", exercises: [{ name: "Row", kind: "cardio" }] });
  const sch = await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: "2026-12-29", assignees: [bId] });
  const r = await alex.req("PUT", `/api/schedule/${sch.json.ids[0]}/log`, { completed: true, entries: [] });
  assert.equal(r.status, 403);
});

test("a member can't edit or delete the other person's workouts", async () => {
  const w = await beckett.req("POST", "/api/workouts", { name: "Mine", exercises: [{ name: "Deadlift", kind: "strength" }] });
  assert.equal((await alex.req("DELETE", `/api/workouts/${w.json.id}`)).status, 403);
  assert.equal((await alex.req("PUT", `/api/workouts/${w.json.id}`, { name: "x", exercises: [{ name: "y", kind: "cardio" }] })).status, 403);
});

test("input is validated", async () => {
  assert.equal((await beckett.req("POST", "/api/workouts", { name: "", exercises: [] })).status, 400);
  assert.equal((await beckett.req("POST", "/api/schedule", { workoutId: 1, date: "tomorrow", assignees: [bId] })).status, 400);
  assert.equal((await beckett.req("POST", "/api/workouts", { name: "x", exercises: [{ name: "y", kind: "strength", targetWeight: -5 }] })).status, 400);
});

test("a scheduled workout can be moved to a future day, but not to the past or after it's logged", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const plus = (n: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const w = await beckett.req("POST", "/api/workouts", { name: "Movable", exercises: [{ name: "Row", kind: "cardio" }] });
  const sch = await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: plus(2), assignees: [bId, aId] });
  const sid = sch.json.ids[0];

  // The other person it's scheduled for can move it forward.
  assert.equal((await alex.req("PATCH", `/api/schedule/${sid}`, { date: plus(5) })).status, 200);
  assert.equal((await alex.req("GET", `/api/schedule/${sid}`)).json.date, plus(5));

  // Not into the past, and not to an impossible date.
  const past = await beckett.req("PATCH", `/api/schedule/${sid}`, { date: plus(-3) });
  assert.equal(past.status, 400);
  assert.equal(past.json.error, "past_date");
  assert.equal((await beckett.req("PATCH", `/api/schedule/${sid}`, { date: "2027-02-31" })).status, 400);

  // Someone it isn't scheduled for, who didn't create it and isn't admin, can't move it.
  const solo = await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: plus(3), assignees: [bId] });
  assert.equal((await alex.req("PATCH", `/api/schedule/${solo.json.ids[0]}`, { date: plus(4) })).status, 403);

  // Once anyone has logged it, it stays put.
  await beckett.req("PUT", `/api/schedule/${sid}/log`, { completed: false, entries: [] });
  const logged = await beckett.req("PATCH", `/api/schedule/${sid}`, { date: plus(6) });
  assert.equal(logged.status, 409);
});

test("the other person can be added to or taken off a scheduled workout", async () => {
  const w = await beckett.req("POST", "/api/workouts", { name: "Shared later", exercises: [{ name: "Squat", kind: "strength" }] });
  const sch = await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: "2027-03-01", assignees: [bId] });
  const sid = sch.json.ids[0];

  // Alex isn't on it and didn't create it, so Alex can't change it yet.
  assert.equal((await alex.req("PUT", `/api/schedule/${sid}/assignees`, { assignees: [bId, aId] })).status, 403);

  // Beckett adds Alex; now Alex can log it.
  assert.equal((await beckett.req("PUT", `/api/schedule/${sid}/assignees`, { assignees: [bId, aId] })).status, 200);
  assert.deepEqual((await alex.req("GET", `/api/schedule/${sid}`)).json.assignees.sort(), [bId, aId].sort());
  assert.equal((await alex.req("PUT", `/api/schedule/${sid}/log`, { completed: false, entries: [] })).status, 200);

  // Alex has a log now, so Alex can't be taken off; Beckett (no log) can be.
  const r = await beckett.req("PUT", `/api/schedule/${sid}/assignees`, { assignees: [bId] });
  assert.equal(r.status, 409);
  assert.equal((await alex.req("PUT", `/api/schedule/${sid}/assignees`, { assignees: [aId] })).status, 200);
  assert.deepEqual((await beckett.req("GET", `/api/schedule/${sid}`)).json.assignees, [aId]);

  // Nobody left isn't allowed.
  assert.equal((await alex.req("PUT", `/api/schedule/${sid}/assignees`, { assignees: [] })).status, 400);
});

test("repeat on chosen weekdays for a number of weeks, then cancel one or the whole series", async () => {
  const w = await beckett.req("POST", "/api/workouts", { name: "MWF", exercises: [{ name: "Bike", kind: "cardio" }] });
  // Starts Wednesday 2027-03-03; Mon/Wed/Fri for 3 weeks. Monday Mar 1 is before the start, so it's skipped.
  const sch = await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: "2027-03-03", assignees: [bId], days: [1, 3, 5], weeks: 3 });
  assert.equal(sch.status, 201);
  const list = await beckett.req("GET", "/api/schedule?from=2027-03-01&to=2027-03-31");
  const mine = list.json.filter((s: any) => s.workoutId === w.json.id);
  assert.deepEqual(mine.map((s: any) => s.date), ["2027-03-03", "2027-03-05", "2027-03-08", "2027-03-10", "2027-03-12", "2027-03-15", "2027-03-17", "2027-03-19"]);
  assert.ok(mine.every((s: any) => s.seriesId === mine[0].id));

  // Cancel just one occurrence.
  assert.equal((await beckett.req("DELETE", `/api/schedule/${mine[1].id}`)).json.removed, 1);

  // Log the Mar 10 one, then cancel the series from Mar 8 on: the logged one stays, Mar 3 (before) stays.
  await beckett.req("PUT", `/api/schedule/${mine[3].id}/log`, { completed: true, entries: [] });
  const detail = await beckett.req("GET", `/api/schedule/${mine[2].id}`);
  assert.equal(detail.json.seriesLeft, 5); // Mar 8, 12, 15, 17, 19 (Mar 10 is logged)
  const del = await beckett.req("DELETE", `/api/schedule/${mine[2].id}?scope=series`);
  assert.equal(del.json.removed, 5);
  const after = (await beckett.req("GET", "/api/schedule?from=2027-03-01&to=2027-03-31")).json.filter((s: any) => s.workoutId === w.json.id);
  assert.deepEqual(after.map((s: any) => s.date), ["2027-03-03", "2027-03-10"]);

  // A member who didn't schedule it can't cancel the series.
  const sch2 = await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: "2027-04-05", assignees: [bId, aId], days: [1], weeks: 2 });
  assert.equal((await alex.req("DELETE", `/api/schedule/${sch2.json.ids[0]}?scope=series`)).status, 403);

  // Limits: at most 26 weeks, valid weekdays only.
  assert.equal((await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: "2027-04-05", assignees: [bId], days: [1], weeks: 27 })).status, 400);
  assert.equal((await beckett.req("POST", "/api/schedule", { workoutId: w.json.id, date: "2027-04-05", assignees: [bId], days: [7], weeks: 1 })).status, 400);
});
