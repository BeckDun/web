import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, type Exercise } from "../lib/api";
import { useAuth, usePerson } from "../lib/auth";
import { fmt, niceDate, today } from "../lib/format";
import { Alert, Button, Card, Dot, Input, Modal, TextArea } from "../components/ui";
import { target } from "./Workouts";

interface Entry { exerciseId: number; setNumber: number; weight?: number | null; reps?: number | null; minutes?: number | null; distance?: number | null }
interface Log { userId: number; completed: boolean; notes: string; updatedAt: number; entries: Entry[] }
interface Detail {
  id: number; date: string; name: string; description: string; createdBy: number | null; seriesId: number | null; seriesLeft: number;
  assignees: number[]; exercises: (Exercise & { id: number })[]; logs: Log[];
}

type Row = { weight: string; reps: string; minutes: string; distance: string };
const emptyRow = (): Row => ({ weight: "", reps: "", minutes: "", distance: "" });

export default function Session() {
  const { id } = useParams();
  const { user, people } = useAuth();
  const person = usePerson();
  const nav = useNavigate();
  const [d, setD] = useState<Detail | null>(null);
  const [rows, setRows] = useState<Record<number, Row[]>>({});
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [moveDate, setMoveDate] = useState("");
  const [askCancel, setAskCancel] = useState(false);

  const load = useCallback(async () => {
    const det = await api<Detail>("GET", `/schedule/${id}`);
    setD(det);
    const mine = det.logs.find((l) => l.userId === user!.id);
    const r: Record<number, Row[]> = {};
    for (const e of det.exercises) {
      const logged = mine?.entries.filter((x) => x.exerciseId === e.id) ?? [];
      const s = (v: number | null | undefined) => (v == null ? "" : String(v));
      if (logged.length) r[e.id] = logged.map((x) => ({ weight: s(x.weight), reps: s(x.reps), minutes: s(x.minutes), distance: s(x.distance) }));
      else if (e.kind === "cardio") r[e.id] = [emptyRow()];
      else r[e.id] = Array.from({ length: e.targetSets || 3 }, () => ({ ...emptyRow(), weight: s(e.targetWeight) }));
    }
    setRows(r);
    setNotes(mine?.notes ?? "");
  }, [id, user]);
  useEffect(() => {
    load().catch(() => setD(null));
  }, [load]);

  if (!d) return <div className="text-sm text-muted">Loading…</div>;
  const assigned = d.assignees.includes(user!.id);
  const mine = d.logs.find((l) => l.userId === user!.id);
  const others = d.assignees.filter((u) => u !== user!.id);
  const canDelete = user!.role === "admin" || d.createdBy === user!.id;
  // Same rule as dragging on the calendar: nobody has logged it yet.
  const canMove = d.logs.length === 0 && (canDelete || assigned);
  // Same people who can move it can change who it's for.
  const canChangePeople = canDelete || assigned;

  async function togglePerson(uid: number) {
    const next = d!.assignees.includes(uid) ? d!.assignees.filter((x) => x !== uid) : [...d!.assignees, uid];
    if (next.length === 0) return;
    setMsg(null);
    try {
      await api("PUT", `/schedule/${d!.id}/assignees`, { assignees: next });
      load();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ApiError && e.message !== e.code ? e.message : "Couldn't change who's doing it." });
    }
  }

  async function move() {
    setMsg(null);
    try {
      await api("PATCH", `/schedule/${d!.id}`, { date: moveDate });
      setMoveDate("");
      setMsg({ tone: "ok", text: `Moved to ${niceDate(moveDate, { weekday: "long", month: "long", day: "numeric" })}.` });
      load();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ApiError && e.message !== e.code ? e.message : "Couldn't move it." });
    }
  }

  const setRow = (eid: number, i: number, patch: Partial<Row>) =>
    setRows((r) => ({ ...r, [eid]: r[eid].map((x, j) => (j === i ? { ...x, ...patch } : x)) }));

  async function save(completed: boolean) {
    setMsg(null);
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const entries: Entry[] = [];
    for (const e of d!.exercises) {
      (rows[e.id] ?? []).forEach((r, i) => {
        const entry = { exerciseId: e.id, setNumber: i + 1, weight: num(r.weight), reps: num(r.reps), minutes: num(r.minutes), distance: num(r.distance) };
        if ([entry.weight, entry.reps, entry.minutes, entry.distance].some((v) => v != null)) entries.push(entry);
      });
    }
    try {
      await api("PUT", `/schedule/${d!.id}/log`, { completed, notes, entries });
      setMsg({ tone: "ok", text: completed ? "Nice work. Logged as complete." : "Progress saved." });
      load();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "Couldn't save." });
    }
  }

  async function remove(scope: "one" | "series") {
    setAskCancel(false);
    try {
      await api("DELETE", `/schedule/${d!.id}${scope === "series" ? "?scope=series" : ""}`);
      nav("/calendar");
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "Couldn't remove it." });
    }
  }

  const volume = (entries: Entry[]) => entries.reduce((a, e) => a + (e.weight ?? 0) * (e.reps ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/calendar" className="text-xs text-muted hover:text-white">← Calendar</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{d.name}</h1>
          <div className="mt-1 flex items-center gap-3 text-sm text-muted">
            <span>{niceDate(d.date, { weekday: "long", month: "long", day: "numeric" })}</span>
            {canChangePeople ? (
              <span className="flex items-center gap-1.5">
                {people.map((p) => {
                  const on = d.assignees.includes(p.id);
                  const locked = on && (d.assignees.length === 1 || d.logs.some((l) => l.userId === p.id));
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => togglePerson(p.id)}
                      disabled={locked}
                      title={
                        on
                          ? locked
                            ? d.assignees.length === 1
                              ? "At least one person has to be on it"
                              : "Already logged, so they stay on it"
                            : `Take ${p.id === user!.id ? "yourself" : p.displayName} off this workout`
                          : `Add ${p.id === user!.id ? "yourself" : p.displayName} to this workout`
                      }
                      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition disabled:cursor-not-allowed ${on ? "border-neutral-500 bg-panel-2 text-white" : "border-dashed border-line text-muted hover:border-neutral-500 hover:text-white"}`}
                    >
                      <Dot color={p.color} size={7} hollow={!on} />
                      {on ? p.displayName : `+ ${p.displayName}`}
                    </button>
                  );
                })}
              </span>
            ) : (
              <span className="flex items-center gap-1.5">
                {d.assignees.map((u) => {
                  const p = person(u);
                  return p ? <span key={u} className="flex items-center gap-1"><Dot color={p.color} size={7} />{p.displayName}</span> : null;
                })}
              </span>
            )}
          </div>
          {d.description && <p className="mt-2 max-w-2xl text-sm text-soft">{d.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canMove && (
            <>
              <Input type="date" min={today()} value={moveDate} onChange={(e) => setMoveDate(e.target.value)} className="!w-auto" aria-label="Move to day" />
              <Button variant="ghost" onClick={move} disabled={!moveDate || moveDate < today()}>Move</Button>
            </>
          )}
          {canDelete && <Button variant="danger" onClick={() => setAskCancel(true)}>Cancel workout</Button>}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card
          title={assigned ? "Your log" : "Logs"}
          action={mine?.completed ? <span className="rounded-full bg-emerald-950 px-2 py-0.5 text-xs text-emerald-300">Completed</span> : null}
        >
          {!assigned ? (
            <Alert tone="info">This workout isn't scheduled for you, so you can only view it.</Alert>
          ) : (
            <div className="space-y-6">
              {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
              {d.exercises.map((e) => (
                <div key={e.id}>
                  <div className="mb-2 flex items-baseline justify-between">
                    <h3 className="font-medium">{e.name}</h3>
                    <span className="num text-xs text-muted">target {target(e)}</span>
                  </div>
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-[36px_1fr_1fr_28px] gap-2 px-1 text-[11px] uppercase tracking-wide text-muted">
                      <span>Set</span>
                      <span>{e.kind === "cardio" ? "Minutes" : "Weight (lb)"}</span>
                      <span>{e.kind === "cardio" ? "Miles" : "Reps"}</span>
                      <span />
                    </div>
                    {(rows[e.id] ?? []).map((r, i) => (
                      <div key={i} className="grid grid-cols-[36px_1fr_1fr_28px] items-center gap-2">
                        <span className="num pl-1 text-sm text-muted">{i + 1}</span>
                        {e.kind === "cardio" ? (
                          <>
                            <Input type="number" inputMode="decimal" min={0} value={r.minutes} placeholder={e.targetMinutes ? String(e.targetMinutes) : ""} onChange={(ev) => setRow(e.id, i, { minutes: ev.target.value })} />
                            <Input type="number" inputMode="decimal" min={0} step="0.1" value={r.distance} placeholder={e.targetDistance ? String(e.targetDistance) : ""} onChange={(ev) => setRow(e.id, i, { distance: ev.target.value })} />
                          </>
                        ) : (
                          <>
                            <Input type="number" inputMode="decimal" min={0} step="2.5" value={r.weight} onChange={(ev) => setRow(e.id, i, { weight: ev.target.value })} />
                            <Input type="number" inputMode="numeric" min={0} value={r.reps} placeholder={e.targetReps ? String(e.targetReps) : ""} onChange={(ev) => setRow(e.id, i, { reps: ev.target.value })} />
                          </>
                        )}
                        <button
                          className="text-muted hover:text-red-400"
                          aria-label="Remove set"
                          onClick={() => setRows((x) => ({ ...x, [e.id]: x[e.id].filter((_, j) => j !== i) }))}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    <button
                      className="pl-1 text-xs text-muted hover:text-white"
                      onClick={() => setRows((x) => {
                        const prev = x[e.id]?.[x[e.id].length - 1];
                        return { ...x, [e.id]: [...(x[e.id] ?? []), prev ? { ...prev } : emptyRow()] };
                      })}
                    >
                      + Add {e.kind === "cardio" ? "interval" : "set"}
                    </button>
                  </div>
                </div>
              ))}
              <div>
                <h3 className="mb-2 text-sm font-medium">Notes</h3>
                <TextArea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="How did it feel?" />
              </div>
              <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                <Button variant="ghost" onClick={() => save(false)}>Save progress</Button>
                <Button onClick={() => save(true)}>{mine?.completed ? "Update log" : "Mark complete"}</Button>
              </div>
            </div>
          )}
        </Card>

        <div className="space-y-4">
          {others.length === 0 && <Card title="Just you"><p className="text-sm text-muted">Only you are scheduled for this one.</p></Card>}
          {others.map((uid) => {
            const p = person(uid);
            const log = d.logs.find((l) => l.userId === uid);
            return (
              <Card
                key={uid}
                title={<span className="flex items-center gap-2"><Dot color={p?.color ?? "#888"} />{p?.displayName ?? "Partner"}</span>}
                action={log?.completed ? <span className="text-xs text-emerald-300">Completed</span> : <span className="text-xs text-muted">{log ? "In progress" : "Not started"}</span>}
              >
                {!log ? (
                  <p className="text-sm text-muted">Nothing logged yet.</p>
                ) : (
                  <div className="space-y-3">
                    {d.exercises.map((e) => {
                      const es = log.entries.filter((x) => x.exerciseId === e.id);
                      if (!es.length) return null;
                      return (
                        <div key={e.id}>
                          <div className="text-sm font-medium">{e.name}</div>
                          <div className="num mt-0.5 text-sm text-soft">
                            {e.kind === "cardio"
                              ? es.map((x) => [x.minutes && `${fmt(x.minutes)} min`, x.distance && `${fmt(x.distance, 1)} mi`].filter(Boolean).join(", ")).join(" · ")
                              : es.map((x) => `${fmt(x.weight ?? 0)}×${x.reps ?? 0}`).join("  ")}
                          </div>
                        </div>
                      );
                    })}
                    <div className="border-t border-line pt-2 text-xs text-muted">Volume {fmt(volume(log.entries))} lb</div>
                    {log.notes && <p className="text-sm italic text-soft">“{log.notes}”</p>}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      </div>
      {askCancel && (
        <Modal title="Cancel this workout?" onClose={() => setAskCancel(false)}>
          <div className="space-y-3">
            {d.seriesId && d.seriesLeft > 1 ? (
              <>
                <p className="text-sm text-soft">This workout repeats. Workouts someone has already logged always stay on the calendar.</p>
                <button
                  type="button"
                  onClick={() => remove("one")}
                  className="w-full rounded-xl border border-line px-4 py-3 text-left transition hover:border-neutral-500"
                >
                  <div className="text-sm font-medium">Just this one</div>
                  <div className="text-xs text-muted">{niceDate(d.date, { weekday: "long", month: "long", day: "numeric" })}</div>
                </button>
                <button
                  type="button"
                  onClick={() => remove("series")}
                  className="w-full rounded-xl border border-red-900/70 px-4 py-3 text-left transition hover:bg-red-950/40"
                >
                  <div className="text-sm font-medium text-red-400">The whole series</div>
                  <div className="text-xs text-muted">This one and the {d.seriesLeft - 1} after it that nobody has logged</div>
                </button>
              </>
            ) : (
              <>
                <p className="text-sm text-soft">It comes off the calendar for everyone on it.</p>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setAskCancel(false)}>Keep it</Button>
                  <Button variant="danger" onClick={() => remove("one")}>Cancel workout</Button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
