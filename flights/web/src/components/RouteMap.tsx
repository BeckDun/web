// The route drawn like a plot: longitude and latitude axes, the planned path,
// and the plane where the latest position puts it. No map tiles, so no third party sees your trips.
import { airport } from "../../../shared/airports.ts";
import type { FlightSnapshot } from "../../../shared/types.ts";

export function RouteMap({ flight, inbound }: { flight: FlightSnapshot; inbound?: FlightSnapshot | null }) {
  const legs = [inbound, flight].filter(Boolean) as FlightSnapshot[];
  const pts = legs.flatMap((l) => [airport(l.origin.airport), airport(l.destination.airport)]).filter(Boolean) as NonNullable<ReturnType<typeof airport>>[];
  if (pts.length < 2) return <p className="px-4 py-6 text-sm text-muted">No map for this route yet.</p>;

  const W = 640, H = 300, pad = { l: 44, r: 16, t: 16, b: 30 };
  let minLon = Math.min(...pts.map((p) => p.lon)), maxLon = Math.max(...pts.map((p) => p.lon));
  let minLat = Math.min(...pts.map((p) => p.lat)), maxLat = Math.max(...pts.map((p) => p.lat));
  const span = Math.max(maxLon - minLon, (maxLat - minLat) * 1.6, 4);
  const cx = (minLon + maxLon) / 2, cy = (minLat + maxLat) / 2;
  minLon = cx - span * 0.6; maxLon = cx + span * 0.6;
  const latSpan = (span * 1.2 * (H - pad.t - pad.b)) / (W - pad.l - pad.r) / Math.cos((cy * Math.PI) / 180);
  minLat = cy - latSpan / 2; maxLat = cy + latSpan / 2;
  const x = (lon: number) => pad.l + ((lon - minLon) / (maxLon - minLon)) * (W - pad.l - pad.r);
  const y = (lat: number) => H - pad.b - ((lat - minLat) / (maxLat - minLat)) * (H - pad.t - pad.b);

  const step = span > 30 ? 10 : span > 12 ? 5 : 2;
  const lonTicks: number[] = [], latTicks: number[] = [];
  for (let v = Math.ceil(minLon / step) * step; v <= maxLon; v += step) lonTicks.push(v);
  for (let v = Math.ceil(minLat / step) * step; v <= maxLat; v += step) latTicks.push(v);

  const curve = (l: FlightSnapshot) => {
    const a = airport(l.origin.airport)!, b = airport(l.destination.airport)!;
    const x1 = x(a.lon), y1 = y(a.lat), x2 = x(b.lon), y2 = y(b.lat);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - Math.hypot(x2 - x1, y2 - y1) * 0.12;
    return { d: `M${x1},${y1} Q${mx},${my} ${x2},${y2}`, x1, y1, x2, y2, mx, my };
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Route map">
      <rect x={pad.l} y={pad.t} width={W - pad.l - pad.r} height={H - pad.t - pad.b} fill="#fff" stroke="#bdbdbd" />
      {lonTicks.map((v) => (
        <g key={`x${v}`}>
          <line x1={x(v)} x2={x(v)} y1={pad.t} y2={H - pad.b} stroke="#eee" />
          <text x={x(v)} y={H - pad.b + 16} textAnchor="middle" className="fill-faint text-[10px]">{Math.abs(v)}°{v < 0 ? "W" : "E"}</text>
        </g>
      ))}
      {latTicks.map((v) => (
        <g key={`y${v}`}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#eee" />
          <text x={pad.l - 6} y={y(v) + 3} textAnchor="end" className="fill-faint text-[10px]">{v}°N</text>
        </g>
      ))}
      {legs.map((l, i) => {
        const c = curve(l);
        const mine = l === flight;
        return (
          <g key={i}>
            <path d={c.d} fill="none" stroke={mine ? "#1f77b4" : "#ff7f0e"} strokeWidth={mine ? 2.5 : 2} strokeDasharray={l.phase === "scheduled" ? "6 5" : undefined} />
            {[{ px: c.x1, py: c.y1, code: l.origin.airport }, { px: c.x2, py: c.y2, code: l.destination.airport }].map((p) => (
              <g key={p.code + i}>
                <circle cx={p.px} cy={p.py} r={4.5} fill="#fff" stroke="#1a1a1a" strokeWidth={1.5} />
                <text x={p.px + 8} y={p.py - 7} className="fill-ink text-[12px] font-semibold">{p.code}</text>
              </g>
            ))}
            {l.phase === "airborne" && l.progress != null && (() => {
              const t = l.progress;
              const px = (1 - t) ** 2 * c.x1 + 2 * (1 - t) * t * c.mx + t ** 2 * c.x2;
              const py = (1 - t) ** 2 * c.y1 + 2 * (1 - t) * t * c.my + t ** 2 * c.y2;
              const dx = 2 * (1 - t) * (c.mx - c.x1) + 2 * t * (c.x2 - c.mx), dy = 2 * (1 - t) * (c.my - c.y1) + 2 * t * (c.y2 - c.my);
              const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
              return (
                <g transform={`translate(${px},${py}) rotate(${ang})`}>
                  <path d="M10,0 L-6,-7 L-3,0 L-6,7 Z" fill={mine ? "#1f77b4" : "#ff7f0e"} stroke="#fff" strokeWidth={1.2} />
                </g>
              );
            })()}
          </g>
        );
      })}
      {inbound && (
        <g className="text-[11px]">
          <line x1={W - pad.r - 168} x2={W - pad.r - 150} y1={pad.t + 14} y2={pad.t + 14} stroke="#ff7f0e" strokeWidth={2} />
          <text x={W - pad.r - 145} y={pad.t + 18} className="fill-muted">your plane, {inbound.ident}</text>
          <line x1={W - pad.r - 168} x2={W - pad.r - 150} y1={pad.t + 30} y2={pad.t + 30} stroke="#1f77b4" strokeWidth={2.5} />
          <text x={W - pad.r - 145} y={pad.t + 34} className="fill-muted">your flight, {flight.ident}</text>
        </g>
      )}
    </svg>
  );
}
