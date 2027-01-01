import { useEffect, useState } from "react";
import { api, ApiError, type Workout } from "../lib/api";
import { useAuth } from "../lib/auth";
import { addDays, parseIso, shortDate, today } from "../lib/format";
import { Alert, Button, Field, Input, Modal, Select } from "./ui";

const DAYS = [
  { n: 0, letter: "S", short: "Sun", name: "Sunday" },
  { n: 1, letter: "M", short: "Mon", name: "Monday" },
  { n: 2, letter: "T", short: "Tue", name: "Tuesday" },
  { n: 3, letter: "W", short: "Wed", name: "Wednesday" },
  { n: 4, letter: "R", short: "Thu", name: "Thursday" },
  { n: 5, letter: "F", short: "Fri", name: "Friday" },
  { n: 6, letter: "S", short: "Sat", name: "Saturday" },
];

/** Same rule as the server: the picked weekdays for `weeks` weeks, never before the start. */
function occurrences(start: string, days: number[], weeks: number): string[] {
  if (!start) return [];
  if (days.length === 0) return [];
  const sunday = addDays(start, -parseIso(start).getDay());
  const out: string[] = [];
  for (let w = 0; w < weeks; w++) for (const d of days) {
    const date = addDays(sunday, w * 7 + d);
    if (date >= start) out.push(date);
  }
  return out;
}

export default function ScheduleModal({
  date: initialDate, workoutId, onClose, onDone,
}: { date?: string; workoutId?: number; onClose: () => void; onDone: () => void }) {
  const { people, user } = useAuth();
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [wid, setWid] = useState<number | "">(workoutId ?? "");
  const [date, setDate] = useState(initialDate ?? today());
  const [who, setWho] = useState<number[]>(people.map((p) => p.id));
  // Outlook-style repeat: weekdays (0 = Sunday) and how many weeks. Starts with the
  // start date's own weekday picked and 1 week, which is a single workout.
  const [days, setDays] = useState<number[]>([parseIso(initialDate ?? today()).getDay()]);
  const [weeks, setWeeks] = useState(1);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Workout[]>("GET", "/workouts").then((w) => {
      setWorkouts(w);
      if (!workoutId && w[0]) setWid(w[0].id);
    });
  }, [workoutId]);

  async function save() {
    setError("");
    try {
      await api("POST", "/schedule", { workoutId: wid, date, assignees: who, days, weeks });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't schedule that.");
    }
  }

  const toggle = (id: number) => setWho((w) => (w.includes(id) ? w.filter((x) => x !== id) : [...w, id]));
  const toggleDay = (d: number) => setDays((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d].sort()));
  const dates = occurrences(date, days, weeks);
  const changeDate = (v: string) => {
    // Keep the old default (only the start's weekday) in step with a new start date.
    if (v && days.length === 1 && days[0] === parseIso(date).getDay()) setDays([parseIso(v).getDay()]);
    setDate(v);
  };

  return (
    <Modal title="Schedule a workout" onClose={onClose}>
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        {workouts.length === 0 ? (
          <Alert tone="info">Create a workout first on the Workouts page.</Alert>
        ) : (
          <Field label="Workout">
            <Select value={wid} onChange={(e) => setWid(Number(e.target.value))}>
              {workouts.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Starts">
          <Input type="date" value={date} onChange={(e) => changeDate(e.target.value)} />
        </Field>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-muted">Repeat on</span>
          <div className="flex gap-1.5" role="group" aria-label="Repeat on these days">
            {DAYS.map((d) => {
              const on = days.includes(d.n);
              return (
                <button
                  key={d.n}
                  type="button"
                  aria-pressed={on}
                  aria-label={d.name}
                  title={d.name}
                  onClick={() => toggleDay(d.n)}
                  className={`flex h-10 flex-1 items-center justify-center rounded-full border text-sm font-medium transition ${on ? "border-white bg-white text-black" : "border-line text-muted hover:border-neutral-500 hover:text-white"}`}
                >
                  {d.letter}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-muted">For how many weeks</span>
          <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" className="!px-3" onClick={() => setWeeks((w) => Math.max(1, w - 1))} aria-label="One week fewer">−</Button>
              <Input
                type="number"
                min={1}
                max={26}
                value={weeks}
                onChange={(e) => setWeeks(Math.min(26, Math.max(1, Number(e.target.value) || 1)))}
                className="num !w-16 text-center"
                aria-label="Number of weeks"
              />
              <Button type="button" variant="ghost" className="!px-3" onClick={() => setWeeks((w) => Math.min(26, w + 1))} aria-label="One week more">+</Button>
          </div>
        </div>
        <p className="text-sm text-soft">
          {dates.length === 0
            ? "Pick at least one day on or after the start date."
            : dates.length === 1
              ? `One workout on ${shortDate(dates[0])}.`
              : `${dates.length} workouts, ${days.map((d) => DAYS[d].short).join(", ")}, from ${shortDate(dates[0])} to ${shortDate(dates[dates.length - 1])}.`}
        </p>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-muted">Who's doing it</span>
          <div className="flex gap-2">
            {people.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id)}
                className={`flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${who.includes(p.id) ? "border-neutral-400 bg-panel-2 text-white" : "border-line text-muted"}`}
              >
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                {p.id === user?.id ? "Me" : p.displayName}
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!wid || who.length === 0 || dates.length === 0}>
            {dates.length > 1 ? `Schedule ${dates.length}` : "Schedule"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
