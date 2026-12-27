import { useEffect, useState } from "react";
import { api, ApiError, type Workout } from "../lib/api";
import { useAuth } from "../lib/auth";
import { today } from "../lib/format";
import { Alert, Button, Field, Input, Modal, Select } from "./ui";

export default function ScheduleModal({
  date: initialDate, workoutId, onClose, onDone,
}: { date?: string; workoutId?: number; onClose: () => void; onDone: () => void }) {
  const { people, user } = useAuth();
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [wid, setWid] = useState<number | "">(workoutId ?? "");
  const [date, setDate] = useState(initialDate ?? today());
  const [who, setWho] = useState<number[]>(people.map((p) => p.id));
  const [repeat, setRepeat] = useState(0);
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
      await api("POST", "/schedule", { workoutId: wid, date, assignees: who, repeatWeeks: repeat });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't schedule that.");
    }
  }

  const toggle = (id: number) => setWho((w) => (w.includes(id) ? w.filter((x) => x !== id) : [...w, id]));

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
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Repeat weekly">
            <Select value={repeat} onChange={(e) => setRepeat(Number(e.target.value))}>
              <option value={0}>Just once</option>
              {[1, 2, 3, 4, 6, 8, 12].map((n) => (
                <option key={n} value={n}>{`+${n} more week${n > 1 ? "s" : ""}`}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Who's doing it">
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
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!wid || who.length === 0}>Schedule</Button>
        </div>
      </div>
    </Modal>
  );
}
