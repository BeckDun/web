import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Exercise, type Workout } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Alert, Button, Card, Empty, Field, Input, PageHeader, Select, TextArea } from "../components/ui";
import ScheduleModal from "../components/ScheduleModal";

const blank = (): Exercise => ({ name: "", kind: "strength", targetSets: 3, targetReps: 8, targetWeight: null });

export default function Workouts() {
  const { user } = useAuth();
  const [list, setList] = useState<Workout[] | null>(null);
  const [editing, setEditing] = useState<Partial<Workout> | null>(null);
  const [scheduling, setScheduling] = useState<number | null>(null);
  const load = useCallback(() => api<Workout[]>("GET", "/workouts").then(setList), []);
  useEffect(() => {
    load();
  }, [load]);

  const canEdit = (w: Workout) => user!.role === "admin" || w.createdBy === user!.id;

  return (
    <div>
      <PageHeader
        title="Workouts"
        subtitle="Build a workout once, then schedule it as often as you like."
        action={<Button onClick={() => setEditing({ name: "", description: "", exercises: [blank()] })}>New workout</Button>}
      />
      {editing && (
        <Editor
          initial={editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {!list ? (
        <div className="text-sm text-muted">Loading…</div>
      ) : list.length === 0 ? (
        <Empty>No workouts yet. Create one to get started.</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((w) => (
            <Card
              key={w.id}
              title={<span className="text-base font-semibold text-white">{w.name}</span>}
              action={<span className="text-xs text-muted">scheduled {w.timesScheduled}×</span>}
            >
              {w.description && <p className="-mt-2 mb-3 text-sm text-muted">{w.description}</p>}
              <ul className="mb-4 space-y-1.5">
                {w.exercises.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex items-center gap-2">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${e.kind === "cardio" ? "bg-sky-950 text-sky-300" : "bg-neutral-800 text-neutral-300"}`}>
                        {e.kind}
                      </span>
                      {e.name}
                    </span>
                    <span className="num text-muted">{target(e)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted">by {w.creator ?? "unknown"}</span>
                <div className="flex gap-2">
                  {canEdit(w) && (
                    <Button variant="ghost" onClick={() => setEditing(w)}>Edit</Button>
                  )}
                  <Button variant="subtle" onClick={() => setScheduling(w.id)}>Schedule</Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {scheduling && <ScheduleModal workoutId={scheduling} onClose={() => setScheduling(null)} onDone={() => { setScheduling(null); load(); }} />}
    </div>
  );
}

export function target(e: Exercise) {
  if (e.kind === "cardio") {
    return [e.targetMinutes && `${e.targetMinutes} min`, e.targetDistance && `${e.targetDistance} mi`].filter(Boolean).join(" · ") || "—";
  }
  const sr = e.targetSets && e.targetReps ? `${e.targetSets} × ${e.targetReps}` : e.targetSets ? `${e.targetSets} sets` : "";
  return [sr, e.targetWeight && `${e.targetWeight} lb`].filter(Boolean).join(" @ ") || "—";
}

function Editor({ initial, onCancel, onSaved }: { initial: Partial<Workout>; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial.name ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [exercises, setExercises] = useState<Exercise[]>(initial.exercises?.length ? initial.exercises.map((e) => ({ ...e })) : [blank()]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (i: number, patch: Partial<Exercise>) => setExercises((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: number) =>
    setExercises((xs) => {
      const j = i + d;
      if (j < 0 || j >= xs.length) return xs;
      const c = [...xs];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
  const n = (v: string) => (v === "" ? null : Number(v));

  async function save() {
    setBusy(true);
    setError("");
    const body = {
      name,
      description,
      exercises: exercises.map(({ id: _id, ...e }) => e),
    };
    try {
      if (initial.id) await api("PUT", `/workouts/${initial.id}`, body);
      else await api("POST", "/workouts", body);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    if (!initial.id || !confirm("Remove this workout? Logged history stays, and future unlogged dates are removed.")) return;
    await api("DELETE", `/workouts/${initial.id}`);
    onSaved();
  }

  return (
    <Card title={initial.id ? "Edit workout" : "New workout"} className="mb-6">
      <div className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Upper body A" />
          </Field>
          <Field label="Notes (optional)">
            <TextArea rows={1} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="Warm-up, rest times…" />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="hidden grid-cols-[1fr_110px_80px_80px_90px_72px] gap-2 px-1 text-xs text-muted sm:grid">
            <span>Exercise</span><span>Type</span><span>Sets / min</span><span>Reps / mi</span><span>Weight (lb)</span><span />
          </div>
          {exercises.map((e, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-line p-2 sm:grid-cols-[1fr_110px_80px_80px_90px_72px] sm:border-0 sm:p-0">
              <Input className="col-span-2 sm:col-span-1" placeholder="Exercise name" value={e.name} onChange={(ev) => set(i, { name: ev.target.value })} />
              <Select value={e.kind} onChange={(ev) => set(i, { kind: ev.target.value as Exercise["kind"] })}>
                <option value="strength">Strength</option>
                <option value="cardio">Cardio</option>
              </Select>
              {e.kind === "strength" ? (
                <>
                  <Input type="number" min={0} placeholder="Sets" value={e.targetSets ?? ""} onChange={(ev) => set(i, { targetSets: n(ev.target.value) })} />
                  <Input type="number" min={0} placeholder="Reps" value={e.targetReps ?? ""} onChange={(ev) => set(i, { targetReps: n(ev.target.value) })} />
                  <Input type="number" min={0} step="2.5" placeholder="lb" value={e.targetWeight ?? ""} onChange={(ev) => set(i, { targetWeight: n(ev.target.value) })} />
                </>
              ) : (
                <>
                  <Input type="number" min={0} placeholder="Min" value={e.targetMinutes ?? ""} onChange={(ev) => set(i, { targetMinutes: n(ev.target.value) })} />
                  <Input type="number" min={0} step="0.1" placeholder="Miles" value={e.targetDistance ?? ""} onChange={(ev) => set(i, { targetDistance: n(ev.target.value) })} />
                  <span className="hidden sm:block" />
                </>
              )}
              <div className="flex items-center justify-end gap-1 text-muted">
                <button className="px-1 hover:text-white" onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                <button className="px-1 hover:text-white" onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                <button className="px-1 hover:text-red-400" onClick={() => setExercises((xs) => xs.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
              </div>
            </div>
          ))}
          <Button variant="ghost" onClick={() => setExercises((xs) => [...xs, blank()])}>+ Add exercise</Button>
        </div>
        <div className="flex items-center justify-between border-t border-line pt-4">
          {initial.id ? <Button variant="danger" onClick={archive}>Remove workout</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onCancel}>Cancel</Button>
            <Button onClick={save} disabled={busy || !name.trim() || exercises.length === 0 || exercises.some((e) => !e.name.trim())}>
              {busy ? "Saving…" : "Save workout"}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
