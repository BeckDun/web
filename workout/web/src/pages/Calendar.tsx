import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, type ScheduleItem } from "../lib/api";
import { useAuth, usePerson } from "../lib/auth";
import { isoDate, today } from "../lib/format";
import { Alert, Button, Dot, PageHeader } from "../components/ui";
import ScheduleModal from "../components/ScheduleModal";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function CalendarPage() {
  const { people, user } = useAuth();
  const person = usePerson();
  const now = new Date();
  const [month, setMonth] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [filter, setFilter] = useState<number | "all">("all");
  const [scheduleFor, setScheduleFor] = useState<string | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overDay, setOverDay] = useState<string | null>(null);
  const [moveError, setMoveError] = useState("");

  const grid = useMemo(() => {
    const first = new Date(month.y, month.m, 1);
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return { iso: isoDate(d), day: d.getDate(), inMonth: d.getMonth() === month.m };
    });
  }, [month]);

  const load = useCallback(() => {
    api<ScheduleItem[]>("GET", `/schedule?from=${grid[0].iso}&to=${grid[41].iso}`).then(setItems);
  }, [grid]);
  useEffect(load, [load]);

  const visible = items.filter((s) => filter === "all" || s.assignees.some((a) => a.userId === filter));
  const byDay = new Map<string, ScheduleItem[]>();
  for (const s of visible) byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]);

  const label = new Date(month.y, month.m, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const shift = (n: number) => setMonth(({ y, m }) => ({ y: m + n < 0 ? y - 1 : m + n > 11 ? y + 1 : y, m: (m + n + 12) % 12 }));
  const t = today();

  // A workout can be dragged if nobody has logged it yet and you're the admin,
  // the person who scheduled it, or someone it's scheduled for.
  const movable = (s: ScheduleItem) =>
    !s.assignees.some((a) => a.started) &&
    (user?.role === "admin" || s.createdBy === user?.id || s.assignees.some((a) => a.userId === user?.id));

  async function moveTo(id: number, date: string) {
    const item = items.find((s) => s.id === id);
    if (!item || item.date === date || date < t) return;
    setMoveError("");
    setItems((xs) => xs.map((s) => (s.id === id ? { ...s, date } : s)));
    try {
      await api("PATCH", `/schedule/${id}`, { date });
    } catch (e) {
      setMoveError(e instanceof ApiError && e.message !== e.code ? e.message : "Couldn't move that workout.");
    }
    load();
  }

  return (
    <div>
      <PageHeader
        title="Calendar"
        subtitle="Tap a day to schedule. Tap a workout to log it. Drag a workout to move it to today or a later day."
        action={<Button onClick={() => setScheduleFor(t)}>Schedule workout</Button>}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => shift(-1)} aria-label="Previous month">‹</Button>
          <div className="w-40 text-center font-medium">{label}</div>
          <Button variant="ghost" onClick={() => shift(1)} aria-label="Next month">›</Button>
          <button onClick={() => setMonth({ y: now.getFullYear(), m: now.getMonth() })} className="ml-1 text-xs text-muted hover:text-white">
            Today
          </button>
        </div>
        <div className="flex rounded-lg border border-line p-0.5">
          {[{ id: "all" as const, name: "Both", color: "" }, ...people.map((p) => ({ id: p.id, name: p.id === user?.id ? "Mine" : p.displayName, color: p.color }))].map((o) => (
            <button
              key={String(o.id)}
              onClick={() => setFilter(o.id)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs transition ${filter === o.id ? "bg-white text-black" : "text-muted hover:text-white"}`}
            >
              {o.color && <span className="inline-block h-2 w-2 rounded-full" style={{ background: o.color }} />}
              {o.name}
            </button>
          ))}
        </div>
      </div>

      {moveError && <div className="mb-3"><Alert>{moveError}</Alert></div>}
      <div className="overflow-hidden rounded-2xl border border-line">
        <div className="grid grid-cols-7 border-b border-line bg-panel text-center text-xs text-muted">
          {DOW.map((d) => (
            <div key={d} className="py-2">{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {grid.map((c, i) => (
            <div
              key={c.iso}
              onClick={() => setScheduleFor(c.iso)}
              onDragOver={(e) => {
                if (dragId === null || c.iso < t) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overDay !== c.iso) setOverDay(c.iso);
              }}
              onDragLeave={() => overDay === c.iso && setOverDay(null)}
              onDrop={(e) => {
                e.preventDefault();
                const id = Number(e.dataTransfer.getData("text/plain"));
                setOverDay(null);
                setDragId(null);
                if (id) moveTo(id, c.iso);
              }}
              className={`group min-h-[92px] cursor-pointer border-line p-1.5 transition hover:bg-panel-2 sm:min-h-[112px] ${i % 7 ? "border-l" : ""} ${i >= 7 ? "border-t" : ""} ${c.inMonth ? "bg-black" : "bg-panel/60"} ${dragId !== null && c.iso < t ? "cursor-not-allowed opacity-40" : ""} ${overDay === c.iso ? "bg-panel-2 ring-2 ring-inset ring-accent" : ""}`}
            >
              <div className="mb-1 flex justify-end">
                <span
                  className={`num flex h-6 w-6 items-center justify-center rounded-full text-xs ${c.iso === t ? "bg-accent font-semibold text-white" : c.inMonth ? "text-soft" : "text-neutral-700"}`}
                >
                  {c.day}
                </span>
              </div>
              <div className="space-y-1">
                {(byDay.get(c.iso) ?? []).map((s) => {
                  const shown = filter === "all" ? s.assignees : s.assignees.filter((a) => a.userId === filter);
                  const done = shown.every((a) => a.completed);
                  return (
                    <Link
                      key={s.id}
                      to={`/session/${s.id}`}
                      onClick={(e) => e.stopPropagation()}
                      draggable={movable(s)}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", String(s.id));
                        e.dataTransfer.effectAllowed = "move";
                        setDragId(s.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOverDay(null);
                      }}
                      title={movable(s) ? "Drag to another day" : undefined}
                      className={`flex items-center gap-1.5 truncate rounded-md border px-1.5 py-1 text-[11px] leading-tight transition hover:border-neutral-500 ${movable(s) ? "cursor-grab active:cursor-grabbing" : ""} ${dragId === s.id ? "opacity-40" : ""} ${done ? "border-line bg-panel-2 text-soft" : "border-line bg-panel text-white"}`}
                    >
                      <span className="flex shrink-0 gap-0.5">
                        {shown.map((a) => {
                          const p = person(a.userId);
                          return p ? <Dot key={a.userId} color={p.color} hollow={!a.completed} size={7} /> : null;
                        })}
                      </span>
                      <span className={`truncate ${done ? "line-through decoration-neutral-600" : ""}`}>{s.name}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted">
        {people.map((p) => (
          <span key={p.id} className="flex items-center gap-1.5"><Dot color={p.color} size={7} /> {p.displayName}</span>
        ))}
        <span className="flex items-center gap-1.5"><Dot color="#8a8a8a" size={7} /> done</span>
        <span className="flex items-center gap-1.5"><Dot color="#8a8a8a" size={7} hollow /> to do</span>
      </div>

      {scheduleFor && (
        <ScheduleModal
          date={scheduleFor}
          onClose={() => setScheduleFor(null)}
          onDone={() => {
            setScheduleFor(null);
            load();
          }}
        />
      )}
    </div>
  );
}
