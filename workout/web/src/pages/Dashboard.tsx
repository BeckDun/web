import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ScheduleItem } from "../lib/api";
import { useAuth, usePerson } from "../lib/auth";
import { addDays, compact, fmt, niceDate, shortDate, today, weekStart } from "../lib/format";
import { BarChart, LineChart } from "../components/Charts";
import { Card, Dot, Empty, PageHeader, Select } from "../components/ui";

interface PersonMetrics {
  id: number;
  displayName: string;
  color: string;
  totals: { workouts: number; volume: number; sets: number; reps: number; cardioMinutes: number; cardioDistance: number };
  workouts: { date: string; name: string; scheduledId: number; volume: number; cardioMinutes: number; cardioDistance: number }[];
  lifts: { date: string; exercise: string; e1rm: number; topWeight: number }[];
  prs: { exercise: string; weight: number; e1rm: number; date: string }[];
}

const RANGES = [
  { key: "30", label: "30 days", days: 30 },
  { key: "90", label: "90 days", days: 90 },
  { key: "all", label: "All time", days: 0 },
];

export default function Dashboard() {
  const { user } = useAuth();
  const person = usePerson();
  const [people, setPeople] = useState<PersonMetrics[] | null>(null);
  const [upcoming, setUpcoming] = useState<ScheduleItem[]>([]);
  const [range, setRange] = useState("90");
  const [exercise, setExercise] = useState("");

  useEffect(() => {
    api<{ people: PersonMetrics[] }>("GET", "/metrics").then((m) => setPeople(m.people));
    api<ScheduleItem[]>("GET", `/schedule?from=${today()}&to=${addDays(today(), 13)}`).then(setUpcoming);
  }, []);

  const since = useMemo(() => {
    const r = RANGES.find((x) => x.key === range)!;
    return r.days ? addDays(today(), -r.days) : "0000-00-00";
  }, [range]);

  const scoped = useMemo(
    () =>
      (people ?? []).map((p) => {
        const workouts = p.workouts.filter((w) => w.date >= since);
        const lifts = p.lifts.filter((l) => l.date >= since);
        return {
          ...p,
          workouts,
          lifts,
          totals: {
            workouts: workouts.length,
            volume: workouts.reduce((a, w) => a + w.volume, 0),
            cardioMinutes: workouts.reduce((a, w) => a + w.cardioMinutes, 0),
            cardioDistance: workouts.reduce((a, w) => a + w.cardioDistance, 0),
          },
        };
      }),
    [people, since],
  );

  const exercises = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of people ?? []) for (const l of p.lifts) counts.set(l.exercise, (counts.get(l.exercise) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  }, [people]);
  const selected = exercise || exercises[0] || "";

  const weeks = useMemo(() => {
    const set = new Set<string>();
    for (const p of scoped) for (const w of p.workouts) if (w.cardioMinutes > 0) set.add(weekStart(w.date));
    return [...set].sort().slice(-12);
  }, [scoped]);

  if (!people) return <div className="text-sm text-muted">Loading…</div>;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hey, ${user!.displayName}`}
        subtitle="How you're both doing"
        action={
          <div className="flex rounded-lg border border-line p-0.5">
            {RANGES.map((r) => (
              <button
                key={r.key}
                onClick={() => setRange(r.key)}
                className={`rounded-md px-3 py-1 text-xs transition ${range === r.key ? "bg-white text-black" : "text-muted hover:text-white"}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        {scoped.map((p) => (
          <div key={p.id} className="relative overflow-hidden rounded-2xl border border-line bg-panel p-5">
            <div className="absolute inset-x-0 top-0 h-0.5" style={{ background: p.color }} />
            <div className="mb-4 flex items-center gap-2 text-sm font-medium">
              <Dot color={p.color} /> {p.displayName}
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
              <Stat label="Weight lifted" value={compact(p.totals.volume)} unit="lb" />
              <Stat label="Cardio" value={fmt(p.totals.cardioMinutes)} unit="min" />
              <Stat label="Distance" value={fmt(p.totals.cardioDistance, 1)} unit="mi" />
              <Stat label="Workouts" value={fmt(p.totals.workouts)} />
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Weight lifted per workout" className="lg:col-span-2">
          <LineChart
            unit="lb"
            series={scoped.map((p) => ({
              label: p.displayName,
              color: p.color,
              points: p.workouts.filter((w) => w.volume > 0).map((w) => ({ x: w.date, y: w.volume, note: w.name })),
            }))}
          />
        </Card>
        <Card title="Personal records" action={<span className="text-xs text-muted">est. 1-rep max</span>}>
          <div className="space-y-4">
            {people.map((p) => (
              <div key={p.id}>
                <div className="mb-1.5 flex items-center gap-2 text-xs text-muted">
                  <Dot color={p.color} size={6} /> {p.displayName}
                </div>
                {p.prs.length === 0 ? (
                  <div className="text-sm text-muted">No lifts logged yet</div>
                ) : (
                  <ul className="space-y-1">
                    {p.prs.slice(0, 3).map((r) => (
                      <li key={r.exercise} className="flex justify-between text-sm">
                        <span className="text-soft">{r.exercise}</span>
                        <span className="num font-medium">{fmt(r.e1rm)} lb</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Strength progress"
          action={
            exercises.length > 0 && (
              <Select value={selected} onChange={(e) => setExercise(e.target.value)} className="!w-auto !py-1 text-xs">
                {exercises.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            )
          }
        >
          <LineChart
            unit="lb (est. 1RM)"
            empty="Log some sets to see progress"
            series={scoped.map((p) => ({
              label: p.displayName,
              color: p.color,
              points: p.lifts.filter((l) => l.exercise.toLowerCase() === selected.toLowerCase()).map((l) => ({ x: l.date, y: l.e1rm, note: `top set ${fmt(l.topWeight)} lb` })),
            }))}
          />
        </Card>
        <Card title="Cardio minutes per week">
          <BarChart
            unit="min"
            groups={weeks}
            series={scoped.map((p) => ({
              label: p.displayName,
              color: p.color,
              values: weeks.map((wk) => p.workouts.filter((w) => weekStart(w.date) === wk).reduce((a, w) => a + w.cardioMinutes, 0)),
            }))}
          />
        </Card>
      </div>

      <Card title="Coming up" action={<Link to="/calendar" className="text-xs text-muted hover:text-white">Open calendar →</Link>}>
        {upcoming.length === 0 ? (
          <Empty>Nothing scheduled in the next two weeks.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {upcoming.slice(0, 6).map((s) => (
              <li key={s.id}>
                <Link to={`/session/${s.id}`} className="flex items-center justify-between gap-4 py-3 hover:text-white">
                  <div className="flex items-center gap-4">
                    <div className="w-24 text-sm text-muted">{s.date === today() ? "Today" : niceDate(s.date)}</div>
                    <div className="text-sm font-medium">{s.name}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {s.assignees.map((a) => {
                      const p = person(a.userId);
                      return p ? <Dot key={a.userId} color={p.color} hollow={!a.completed} /> : null;
                    })}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-center text-xs text-muted">Totals count completed workouts. Est. 1-rep max uses the Epley formula. Updated {shortDate(today())}.</p>
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className="num mt-1 text-2xl font-semibold tracking-tight">
        {value}
        {unit && <span className="ml-1 text-sm font-normal text-muted">{unit}</span>}
      </div>
    </div>
  );
}
