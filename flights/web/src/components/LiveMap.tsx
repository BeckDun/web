// A map of where your flight is: US states and coastlines drawn from a map file
// bundled with the app (US Census outlines via us-atlas), so no map service ever
// sees your trips. The plane sits at its latest reported position.
import { geoAlbers, geoPath } from "d3-geo";
import { feature, mesh } from "topojson-client";
import { useMemo } from "react";
import us from "us-atlas/states-10m.json";
import { airport } from "../../../shared/airports.ts";
import { along, bearing, routeLine, type LatLon } from "../../../shared/geo.ts";
import type { FlightSnapshot } from "../../../shared/types.ts";

const topo = us as any;
const STATES = feature(topo, topo.objects.states) as any;
const BORDERS = mesh(topo, topo.objects.states, (a: any, b: any) => a !== b);
const COAST = mesh(topo, topo.objects.states, (a: any, b: any) => a === b);

export interface MapLeg {
  flight: FlightSnapshot;
  color: string;
  label: string;
}

/** Where the plane is: its reported position, else worked out from progress, else on the ground. */
export function planeAt(f: FlightSnapshot): LatLon | null {
  if (f.position && f.phase === "airborne") return { lat: f.position.lat, lon: f.position.lon };
  const a = airport(f.origin.airport), b = airport(f.destination.airport);
  if (!a || !b) return null;
  if (f.phase === "airborne") return along(a, b, f.progress ?? 0.5);
  return null;
}

/** What to draw for one leg: the part flown, the part ahead, and the plane with its heading. */
export function legGeometry(f: FlightSnapshot) {
  const a = airport(f.origin.airport), b = airport(f.destination.airport);
  if (!a || !b) return null;
  const plane = planeAt(f);
  const done = f.phase === "landed" || f.phase === "arrived";
  return {
    from: a,
    to: b,
    flown: plane ? routeLine(a, plane, 48) : done ? routeLine(a, b, 48) : [],
    ahead: plane ? routeLine(plane, b, 48) : done ? [] : routeLine(a, b, 48),
    plane,
    heading: plane ? (f.position && f.phase === "airborne" && f.position.heading ? f.position.heading : bearing(plane, b)) : 0,
  };
}

const line = (pts: LatLon[]) => ({ type: "LineString" as const, coordinates: pts.map((p) => [p.lon, p.lat]) });

export function LiveMap({ legs, height = 340 }: { legs: MapLeg[]; height?: number }) {
  const W = 760, H = height;
  const usable = legs.filter((l) => airport(l.flight.origin.airport) && airport(l.flight.destination.airport));

  const drawn = useMemo(() => {
    if (!usable.length) return null;
    const pts: LatLon[] = usable.flatMap((l) => routeLine(airport(l.flight.origin.airport)!, airport(l.flight.destination.airport)!, 16));
    // Keep at least a few hundred miles in view, so a short hop still shows its surroundings.
    const lat = pts.reduce((s, p) => s + p.lat, 0) / pts.length, lon = pts.reduce((s, p) => s + p.lon, 0) / pts.length;
    pts.push({ lat: lat - 3, lon: lon - 5 }, { lat: lat + 3, lon: lon + 5 });
    const projection = geoAlbers().fitExtent([[36, 30], [W - 36, H - 30]], { type: "MultiPoint", coordinates: pts.map((p) => [p.lon, p.lat]) } as any);
    const path = geoPath(projection);
    return { projection, path };
  }, [usable.map((l) => `${l.flight.origin.airport}${l.flight.destination.airport}`).join(), H]);

  if (!drawn) return <p className="px-4 py-6 text-sm text-muted">No map for this route yet.</p>;
  const { projection, path } = drawn;
  const xy = (p: LatLon) => projection([p.lon, p.lat]);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full bg-[#eef4fa]" role="img" aria-label="Map of the flight's location">
      <path d={path(STATES) ?? ""} fill="#ffffff" />
      <path d={path(BORDERS as any) ?? ""} fill="none" stroke="#dcdcdc" strokeWidth={0.8} />
      <path d={path(COAST as any) ?? ""} fill="none" stroke="#b8c4cf" strokeWidth={1} />

      {usable.map((l, i) => {
        const f = l.flight;
        const a = airport(f.origin.airport)!, b = airport(f.destination.airport)!;
        const plane = planeAt(f);
        const done = f.phase === "landed" || f.phase === "arrived";
        // Split the route at the plane: the part flown solid, the rest dashed.
        const flown = plane ? routeLine(a, plane, 48) : done ? routeLine(a, b, 48) : [];
        const ahead = plane ? routeLine(plane, b, 48) : done ? [] : routeLine(a, b, 48);
        const p = plane ? xy(plane) : null;
        const next = plane ? xy(along(plane, b, 0.05)) : null;
        const ang = p && next ? (Math.atan2(next[1] - p[1], next[0] - p[0]) * 180) / Math.PI : 0;
        return (
          <g key={i}>
            {flown.length > 1 && <path d={path(line(flown)) ?? ""} fill="none" stroke={l.color} strokeWidth={2.5} strokeLinecap="round" />}
            {ahead.length > 1 && <path d={path(line(ahead)) ?? ""} fill="none" stroke={l.color} strokeWidth={2} strokeDasharray="5 5" opacity={0.7} />}
            {p && (
              <g transform={`translate(${p[0]},${p[1]})`}>
                <circle r={13} fill={l.color} opacity={0.15} />
                <g transform={`rotate(${ang})`}>
                  <path d="M11,0 L-7,-8 L-3,0 L-7,8 Z" fill={l.color} stroke="#fff" strokeWidth={1.5} strokeLinejoin="round" />
                </g>
                <text x={16} y={-10} className="fill-ink text-[12px] font-semibold" paintOrder="stroke" stroke="#fff" strokeWidth={3}>
                  {l.label}
                </text>
                {f.position && (
                  <text x={16} y={4} className="fill-muted text-[11px]" paintOrder="stroke" stroke="#fff" strokeWidth={3}>
                    {Math.round(f.position.altitudeFt).toLocaleString()} ft · {Math.round(f.position.groundspeedKt)} kt
                  </text>
                )}
              </g>
            )}
          </g>
        );
      })}

      {[...new Set(usable.flatMap((l) => [l.flight.origin.airport, l.flight.destination.airport]))].map((code) => {
        const ap = airport(code)!;
        const q = xy(ap);
        if (!q) return null;
        return (
          <g key={code} transform={`translate(${q[0]},${q[1]})`}>
            <circle r={4.5} fill="#fff" stroke="#1a1a1a" strokeWidth={1.6} />
            <text y={-9} textAnchor="middle" className="fill-ink text-[12px] font-semibold" paintOrder="stroke" stroke="#fff" strokeWidth={3}>
              {code}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
