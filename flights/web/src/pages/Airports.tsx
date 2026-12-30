import { useEffect, useState } from "react";
import { airport } from "../../../shared/airports.ts";
import type { FaaProgram } from "../../../shared/types.ts";
import { Card, CardTitle, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { ProgramRow } from "./Flight";

const ORDER: FaaProgram["kind"][] = ["ground_stop", "ground_delay", "departure_delay", "arrival_delay", "closure"];

export default function AirportsPage() {
  const [programs, setPrograms] = useState<FaaProgram[] | null>(null);
  useEffect(() => {
    const load = () => api.programs().then(setPrograms);
    load();
    const t = setInterval(load, 120_000);
    return () => clearInterval(t);
  }, []);
  if (!programs) return <Spinner />;
  const sorted = [...programs].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.airport.localeCompare(b.airport));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">US airport delays</h1>
        <p className="text-sm text-muted">Ground stops, ground delay programs and general delays the FAA has posted right now, from its free airport status feed.</p>
      </div>
      <Card>
        <CardTitle right={<span className="text-sm text-muted">{programs.length} active</span>}>FAA programs</CardTitle>
        <div className="divide-y divide-line">
          {sorted.map((p, i) => (
            <div key={i}>
              <ProgramRow p={p} />
              {airport(p.airport) && <div className="-mt-2 px-4 pb-3 text-xs text-faint">{airport(p.airport)!.name}</div>}
            </div>
          ))}
          {!sorted.length && <p className="px-4 py-6 text-sm text-muted">No delays posted. Everything is running normally.</p>}
        </div>
      </Card>
    </div>
  );
}
