import { useEffect, useState } from "react";
import type { SourceStatus } from "../../../shared/types.ts";
import { Card, CardTitle, Dot, Spinner } from "../components/ui";
import { DEMO, api, session } from "../lib/api";
import { relative } from "../lib/format";

function Row({ label, s }: { label: string; s: SourceStatus["flights"] }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3 text-sm">
      <Dot className={`mt-1.5 ${s.live ? "bg-green" : "bg-faint"}`} />
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          {label}: {s.name}
        </div>
        <div className="text-muted">{s.detail}</div>
      </div>
      <span className="text-xs text-muted">{s.live ? "Live" : "Off"}</span>
    </div>
  );
}

export default function SourcesPage() {
  const [s, setS] = useState<SourceStatus | null>(null);
  useEffect(() => {
    api.status().then(setS);
  }, []);
  if (!s) return <Spinner />;
  const kept = s.stream ? s.stream.kept / Math.max(1, s.stream.received) : 0;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Where the data comes from</h1>
        <p className="text-sm text-muted">Inbound reads the FAA's own feeds and keeps only what's about your flights and the planes flying them.</p>
      </div>
      <Card>
        <CardTitle>Sources</CardTitle>
        <div className="divide-y divide-line">
          <Row label="Flights" s={s.flights} />
          <Row label="Gates and bags" s={s.gates} />
          <Row label="Airport delays" s={s.faa} />
        </div>
      </Card>
      {s.stream && (
        <Card>
          <CardTitle right={<span className="text-xs text-muted">since {relative(s.stream.since)}</span>}>FAA stream</CardTitle>
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3 sm:gap-4">
            <div>
              <div className="text-xs text-muted">Messages in</div>
              <div className="num text-xl font-semibold break-all sm:text-2xl">{s.stream.received.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Kept for your flights</div>
              <div className="num text-xl font-semibold text-blue break-all sm:text-2xl">{s.stream.kept.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-xs text-muted">Dropped</div>
              <div className="num text-xl font-semibold sm:text-2xl">{(100 - kept * 100).toFixed(2)}%</div>
            </div>
          </div>
          <div className="mx-4 mb-4 h-2 overflow-hidden rounded-full bg-line">
            <div className="h-full bg-blue" style={{ width: `${Math.max(0.5, kept * 100)}%` }} />
          </div>
        </Card>
      )}
      {!DEMO && (
        <button onClick={() => session.lock().then(() => window.dispatchEvent(new Event("flights:locked")))} className="rounded-md border border-line px-3 py-1.5 text-sm hover:border-ink">
          Lock this device
        </button>
      )}
    </div>
  );
}
