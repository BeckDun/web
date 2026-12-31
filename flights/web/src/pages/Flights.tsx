import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { parseIdent } from "../../../shared/airlines.ts";
import { airport } from "../../../shared/airports.ts";
import type { FlightDetail, FlightSnapshot, TrackedFlight } from "../../../shared/types.ts";
import { FlightMap } from "../components/FlightMap";
import { planeAt, type MapLeg } from "../components/LiveMap";
import { Card, CardTitle, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { best, clock, dayLabel, headline, lateBy } from "../lib/format";

type Row = { tracked: TrackedFlight; flight: FlightSnapshot | null; detail: FlightDetail };

function Progress({ f }: { f: FlightSnapshot }) {
  const p = f.phase === "airborne" ? f.progress ?? 0 : f.phase === "landed" || f.phase === "arrived" ? 1 : 0;
  return (
    <div className="relative mx-3 h-px flex-1 bg-line">
      <div className="absolute inset-y-0 left-0 h-px bg-blue" style={{ width: `${p * 100}%` }} />
      {f.phase === "airborne" && (
        <svg viewBox="-8 -8 16 16" className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2" style={{ left: `${p * 100}%` }}>
          <path d="M7,0 L-5,-5 L-2,0 L-5,5 Z" fill="#1f77b4" />
        </svg>
      )}
    </div>
  );
}

function FlightRow({ row }: { row: Row }) {
  const f = row.flight;
  if (!f) {
    return (
      <Link to={`/flight/${row.tracked.id}`} className="block px-4 py-4 hover:bg-panel">
        <div className="flex items-baseline justify-between">
          <span className="font-semibold">{row.tracked.ident}</span>
          <span className="text-sm text-muted">{dayLabel(row.tracked.date)}</span>
        </div>
        <p className="mt-1 text-sm text-muted">Waiting for the first data on this flight.</p>
      </Link>
    );
  }
  const h = headline(f, row.detail.prediction);
  const depLate = lateBy(f.origin), arrLate = lateBy(f.destination);
  return (
    <Link to={`/flight/${row.tracked.id}`} className="block px-4 py-4 hover:bg-panel">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <span className="font-semibold">{f.ident}</span>
          <span className="ml-2 text-sm text-muted">{f.airline}{row.tracked.note ? ` · ${row.tracked.note}` : ""}</span>
        </div>
        <span className="shrink-0 text-sm text-muted">{dayLabel(f.date)}</span>
      </div>
      <div className="mt-3 flex items-center">
        <div className="w-24">
          <div className="text-xl font-semibold tracking-tight">{f.origin.airport}</div>
          <div className={`num text-sm ${depLate >= 10 ? "text-red" : "text-muted"}`}>{clock(best(f.origin), f.origin.airport)}</div>
        </div>
        <Progress f={f} />
        <div className="w-24 text-right">
          <div className="text-xl font-semibold tracking-tight">{f.destination.airport}</div>
          <div className={`num text-sm ${arrLate >= 10 ? "text-red" : "text-muted"}`}>{clock(best(f.destination), f.destination.airport)}</div>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-sm">
        <span className={`font-medium ${h.tone}`}>{h.text}</span>
        <span className="truncate text-muted">
          {airport(f.origin.airport)?.city ?? f.origin.airport} to {airport(f.destination.airport)?.city ?? f.destination.airport}
        </span>
      </div>
    </Link>
  );
}

function AddFlight({ onAdded }: { onAdded: () => void }) {
  const [ident, setIdent] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const parsed = parseIdent(ident);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!parsed) return setError("Enter a flight number like WN 2187 or UA1534.");
    setError(null);
    try {
      await api.add(parsed.ident, date, note.trim() || null);
      setIdent("");
      setNote("");
      onAdded();
    } catch {
      setError("That flight couldn't be added.");
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3 p-4 sm:grid-cols-[1fr_10rem_1fr_auto] sm:items-end">
        <label className="text-sm">
          <span className="mb-1 block text-muted">Flight number</span>
          <input value={ident} onChange={(e) => setIdent(e.target.value)} placeholder="WN 2187" className="w-full rounded-md border border-line px-3 py-2 uppercase outline-none focus:border-blue" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted">Departure date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full rounded-md border border-line px-3 py-2 outline-none focus:border-blue" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted">Note (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Trip home" className="w-full rounded-md border border-line px-3 py-2 outline-none focus:border-blue" />
        </label>
        <button className="rounded-md bg-blue px-4 py-2 text-sm font-medium text-white hover:bg-blue/90">Track</button>
        <p className="text-xs text-muted sm:col-span-4">
          {parsed ? `${parsed.airlineName} ${parsed.number}. On the FAA stream this flight is ${parsed.callsign}.` : error ?? "US flights only: the FAA stream covers US airspace."}
        </p>
      </form>
    </Card>
  );
}

export default function FlightsPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const load = useCallback(() => api.list().then(setRows), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  if (!rows) return <Spinner />;
  const now = Date.now();
  const done = (r: Row) => r.flight && ["arrived", "landed", "cancelled"].includes(r.flight.phase) && now - Date.parse(best(r.flight.destination) ?? "") > 3 * 3_600_000;
  const when = (r: Row) => (r.flight ? best(r.flight.origin) ?? r.tracked.date : r.tracked.date);
  const upcoming = rows.filter((r) => !done(r)).sort((a, b) => when(a).localeCompare(when(b)));
  const past = rows.filter(done);

  // Everything of yours in the air right now: your flights, and planes flying in to operate them.
  const inAir: MapLeg[] = [];
  for (const r of upcoming) {
    if (r.flight && planeAt(r.flight)) inAir.push({ flight: r.flight, color: "#1f77b4", label: r.flight.ident });
    const inb = r.detail.inbound;
    if (r.flight && inb && planeAt(inb) && !planeAt(r.flight)) inAir.push({ flight: inb, color: "#ff7f0e", label: `Plane for ${r.flight.ident}` });
  }

  return (
    <div className="space-y-6">
      {inAir.length > 0 && (
        <Card className="overflow-hidden">
          <CardTitle right={<span className="text-xs text-muted">{inAir.length} in the air</span>}>Live map</CardTitle>
          <FlightMap legs={inAir} height={320} />
        </Card>
      )}
      <AddFlight onAdded={load} />
      <div>
        <h1 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Coming up</h1>
        <Card className="divide-y divide-line">
          {upcoming.length ? upcoming.map((r) => <FlightRow key={r.tracked.id} row={r} />) : <p className="px-4 py-6 text-sm text-muted">No flights coming up.</p>}
        </Card>
      </div>
      {past.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Earlier</h2>
          <Card className="divide-y divide-line">{past.map((r) => <FlightRow key={r.tracked.id} row={r} />)}</Card>
        </div>
      )}
    </div>
  );
}
