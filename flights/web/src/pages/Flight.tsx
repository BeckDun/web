import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { airport } from "../../../shared/airports.ts";
import { minTurnMinutes } from "../../../shared/predict.ts";
import type { Endpoint, FaaProgram, FlightDetail, FlightEvent, FlightSnapshot } from "../../../shared/types.ts";
import { FlightMap } from "../components/FlightMap";
import { planeAt } from "../components/LiveMap";
import { Card, CardTitle, Dot, Pill, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { PHASE, RISK, best, clock, dayLabel, headline, lateBy, minutes, relative, tzAbbr } from "../lib/format";

function TimeLine({ label, value, code, strike }: { label: string; value: string | null; code: string; strike?: boolean }) {
  if (!value) return null;
  return (
    <div className="flex items-baseline justify-between text-sm">
      <span className="text-muted">{label}</span>
      <span className={`num ${strike ? "text-faint line-through" : ""}`}>{clock(value, code)}</span>
    </div>
  );
}

function End({ e, kind }: { e: Endpoint; kind: "dep" | "arr" }) {
  const a = airport(e.airport);
  const shown = best(e);
  const late = lateBy(e);
  const moved = late >= 5 || late <= -5;
  return (
    <div className="p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{kind === "dep" ? "Departs" : "Arrives"}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-3xl font-semibold tracking-tight">{e.airport}</span>
        <span className="truncate text-sm text-muted">{a?.name ?? ""}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className={`num text-2xl font-semibold ${late >= 10 ? "text-red" : late <= -5 ? "text-green" : ""}`}>{clock(shown, e.airport)}</span>
        <span className="text-xs text-muted">{tzAbbr(shown, e.airport)}</span>
        {moved && <span className={`text-sm ${late > 0 ? "text-red" : "text-green"}`}>{late > 0 ? `${minutes(late)} late` : `${minutes(late)} early`}</span>}
      </div>
      <div className="mt-3 space-y-1">
        <TimeLine label={kind === "dep" ? "Scheduled gate departure" : "Scheduled gate arrival"} value={e.gate.scheduled} code={e.airport} strike={moved} />
        <TimeLine label={kind === "dep" ? "Takeoff" : "Landing"} value={e.runway.actual ?? e.runway.estimated} code={e.airport} />
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 text-center">
        {[
          ["Terminal", e.terminal],
          ["Gate", e.gateName],
          [kind === "dep" ? "Check-in" : "Bags", kind === "dep" ? null : e.baggage],
        ].map(([k, v]) => (
          <div key={k as string}>
            <dt className="text-[11px] uppercase tracking-wide text-faint">{k}</dt>
            <dd className="text-lg font-semibold">{v ?? "–"}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Forecast({ d }: { d: FlightDetail }) {
  const p = d.prediction!;
  if (p.risk === "done") return null;
  const r = RISK[p.risk];
  const f = d.flight!;
  return (
    <Card>
      <CardTitle right={<span className={`text-sm font-semibold ${r.color}`}>{r.label}</span>}>Departure forecast</CardTitle>
      <div className="grid gap-4 p-4 sm:grid-cols-[12rem_1fr]">
        <div>
          <div className="text-xs text-muted">Most likely leaves at</div>
          <div className={`num text-3xl font-semibold ${r.color}`}>{clock(p.departure, f.origin.airport)}</div>
          <div className="text-sm text-muted">
            {p.delayMinutes >= 5 ? `${minutes(p.delayMinutes)} after the schedule` : "On schedule"}
          </div>
        </div>
        <ul className="space-y-2 text-sm">
          {p.reasons.map((x, i) => (
            <li key={i} className="flex gap-2">
              <Dot className={`mt-1.5 ${r.bg}`} />
              <span>{x}</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="border-t border-line px-4 py-2 text-xs text-muted">
        Inbound's own estimate: the airline's posted time, the plane flying in plus about {minTurnMinutes(f.aircraftType)} min to turn it around, and FAA programs at both airports.
      </p>
    </Card>
  );
}

function MapLegend({ d }: { d: FlightDetail }) {
  if (!d.inbound) return null;
  return (
    <span className="flex gap-3 text-xs text-muted">
      <span className="flex items-center gap-1.5"><Dot className="bg-blue" />{d.flight!.ident}</span>
      <span className="flex items-center gap-1.5"><Dot className="bg-orange" />Your plane</span>
    </span>
  );
}

function YourPlane({ d }: { d: FlightDetail }) {
  const f = d.flight!;
  const inb = d.inbound;
  const p = d.prediction;
  return (
    <Card>
      <CardTitle right={f.registration ? <span className="num text-sm font-medium">{f.registration}</span> : undefined}>Where's your plane</CardTitle>
      {!inb ? (
        <p className="p-4 text-sm text-muted">
          {f.registration
            ? `${f.registration} doesn't have a flight into ${f.origin.airport} before yours, so it's likely already there or starting the day with your flight.`
            : "The airline hasn't put a plane on this flight yet. That usually happens about a day before; Inbound starts following it as soon as it does."}
        </p>
      ) : (
        <div className="p-4">
          <div className="flex items-baseline justify-between gap-3">
            <div>
              <span className="font-semibold">{inb.ident}</span>
              <span className="ml-2 text-sm text-muted">
                {inb.origin.airport} to {inb.destination.airport} · {PHASE[inb.phase]}
              </span>
            </div>
            {lateBy(inb.destination) >= 10 ? <Pill tone="red">{minutes(lateBy(inb.destination))} late</Pill> : <Pill tone="green">On time</Pill>}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
            <div>
              <div className="text-xs text-muted">Left {inb.origin.airport}</div>
              <div className="num font-medium">{clock(inb.origin.gate.actual ?? inb.origin.runway.actual, inb.origin.airport)}</div>
            </div>
            <div>
              <div className="text-xs text-muted">At your gate</div>
              <div className="num font-medium">{clock(best(inb.destination), inb.destination.airport)}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Time to turn it</div>
              <div className={`num font-medium ${p?.turnBufferMinutes != null && p.turnBufferMinutes < minTurnMinutes(f.aircraftType) ? "text-red" : ""}`}>
                {p?.turnBufferMinutes != null ? minutes(p.turnBufferMinutes) : "–"}
              </div>
            </div>
          </div>
          {p?.turnBufferMinutes != null && (
            <div className="mt-4">
              <div className="relative h-2 rounded-full bg-line">
                <div className="absolute inset-y-0 left-0 rounded-full bg-orange" style={{ width: `${Math.min(100, Math.max(4, (p.turnBufferMinutes / 120) * 100))}%` }} />
                <div className="absolute -top-1 h-4 w-0.5 bg-ink" style={{ left: `${(minTurnMinutes(f.aircraftType) / 120) * 100}%` }} />
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-muted">
                <span>Plane at gate</span>
                <span>Needs about {minTurnMinutes(f.aircraftType)} min</span>
                <span>2 h</span>
              </div>
            </div>
          )}
        </div>
      )}
      {(f.aircraftType || f.registration) && (
        <p className="border-t border-line px-4 py-2 text-xs text-muted">
          Aircraft {f.aircraftType ?? "type unknown"}{f.registration ? `, tail ${f.registration}` : ""}
        </p>
      )}
    </Card>
  );
}

const PROGRAM: Record<FaaProgram["kind"], string> = {
  ground_stop: "Ground stop",
  ground_delay: "Ground delay program",
  departure_delay: "Departure delays",
  arrival_delay: "Arrival delays",
  closure: "Closure",
};

export function ProgramRow({ p }: { p: FaaProgram }) {
  const tone = p.kind === "ground_stop" || p.kind === "closure" ? "red" : "orange";
  return (
    <div className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
      <div>
        <div className="font-medium">
          {p.airport} · {PROGRAM[p.kind]}
        </div>
        <div className="text-muted">
          {p.detail}. Reason: {p.reason}.
        </div>
      </div>
      <Pill tone={tone}>{p.minutes ? `~${p.minutes} min` : p.kind === "ground_stop" ? "Stopped" : "Active"}</Pill>
    </div>
  );
}

function Timeline({ events, f }: { events: FlightEvent[]; f: FlightSnapshot }) {
  const color: Record<FlightEvent["kind"], string> = {
    delay: "bg-red", gate: "bg-purple", departed: "bg-blue", landed: "bg-blue", arrived: "bg-green", inbound: "bg-orange", faa: "bg-orange", cancelled: "bg-gray", info: "bg-faint",
  };
  return (
    <ol className="space-y-3 p-4">
      {[...events].reverse().map((e, i) => (
        <li key={i} className="flex gap-3 text-sm">
          <Dot className={`mt-1.5 ${color[e.kind]}`} />
          <div className="min-w-0 flex-1">{e.text}</div>
          <div className="num shrink-0 text-xs text-muted">{relative(e.at)}</div>
        </li>
      ))}
      {!events.length && <li className="text-sm text-muted">Nothing has changed yet. Changes to {f.ident} show here as they happen.</li>}
    </ol>
  );
}

export default function FlightPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [d, setD] = useState<FlightDetail | null | undefined>(undefined);
  useEffect(() => {
    const load = () => api.detail(Number(id)).then(setD);
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [id]);

  if (d === undefined) return <Spinner />;
  if (d === null) return <p className="text-sm text-muted">That flight isn't tracked. <Link to="/" className="text-blue">Back to flights</Link></p>;
  const f = d.flight;

  async function stop() {
    await api.remove(d!.tracked.id);
    nav("/");
  }

  if (!f) {
    // Also how a mistyped flight number gets removed, so it keeps the back link and Stop tracking.
    return (
      <div className="space-y-4">
        <Link to="/" className="text-sm text-blue">← Flights</Link>
        <Card className="p-6 text-sm">
          <h1 className="text-xl font-semibold">{d.tracked.ident}</h1>
          <p className="mt-1 text-muted">
            {dayLabel(d.tracked.date)}
            {d.tracked.note ? ` · ${d.tracked.note}` : ""}
          </p>
          <p className="mt-4">No data on this flight yet. It shows up once the airline's schedule or the FAA flight plan has it, usually a day to a few hours before departure. If the number or date is wrong, stop tracking it and add it again.</p>
        </Card>
        <div className="flex justify-end">
          <button onClick={stop} className="rounded-md border border-line px-3 py-1.5 text-sm text-ink hover:border-red hover:text-red">Stop tracking</button>
        </div>
      </div>
    );
  }

  const h = headline(f, d.prediction);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/" className="text-sm text-blue">← Flights</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {f.ident} <span className="font-normal text-muted">{f.airline}</span>
          </h1>
          <p className="text-sm text-muted">
            {dayLabel(f.date)} · {airport(f.origin.airport)?.city ?? f.origin.airport} to {airport(f.destination.airport)?.city ?? f.destination.airport}
            {d.tracked.note ? ` · ${d.tracked.note}` : ""}
          </p>
        </div>
        <div className="text-right">
          <div className={`text-lg font-semibold ${h.tone}`}>{h.text}</div>
          <div className="text-xs text-muted">{PHASE[f.phase]} · updated {relative(f.updatedAt)}</div>
        </div>
      </div>

      <Card className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <End e={f.origin} kind="dep" />
        <End e={f.destination} kind="arr" />
      </Card>

      {d.prediction && d.prediction.risk !== "done" && <Forecast d={d} />}

      <Card className="overflow-hidden">
        <CardTitle right={<MapLegend d={d} />}>{planeAt(f) ? "Where it is now" : "Route"}</CardTitle>
        <FlightMap
          legs={[
            ...(d.inbound ? [{ flight: d.inbound, color: "#ff7f0e", label: `Your plane, ${d.inbound.ident}` }] : []),
            { flight: f, color: "#1f77b4", label: f.ident },
          ]}
        />
        <p className="num border-t border-line px-4 py-2 text-xs text-muted">
          {f.position && f.phase === "airborne"
            ? `${Math.round(f.position.altitudeFt).toLocaleString()} ft · ${Math.round(f.position.groundspeedKt)} kt · ${Math.round((f.progress ?? 0) * 100)}% of the way · position ${relative(f.position.at)}`
            : d.inbound && planeAt(d.inbound)
              ? `Your plane is in the air as ${d.inbound.ident}, ${minutes(Math.max(0, (Date.parse(best(d.inbound.destination) ?? "") - Date.now()) / 60_000))} from ${f.origin.airport}.`
              : f.phase === "scheduled"
                ? "The plane shows here once it's in the air."
                : PHASE[f.phase]}
        </p>
      </Card>

      <YourPlane d={d} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle>FAA at {f.origin.airport} and {f.destination.airport}</CardTitle>
          <div className="divide-y divide-line">
            {d.programs.length ? d.programs.map((p, i) => <ProgramRow key={i} p={p} />) : <p className="px-4 py-3 text-sm text-muted">No FAA delay programs at either airport.</p>}
          </div>
        </Card>
        <Card>
          <CardTitle>What changed</CardTitle>
          <Timeline events={d.events} f={f} />
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>Data: {f.sources.join(", ")}</span>
        <button onClick={stop} className="rounded-md border border-line px-3 py-1.5 text-ink hover:border-red hover:text-red">Stop tracking</button>
      </div>
    </div>
  );
}
