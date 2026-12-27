import { useState } from "react";
import { compact, fmt, shortDate } from "../lib/format";

export interface Series {
  label: string;
  color: string;
  points: { x: string; y: number; note?: string }[]; // x = YYYY-MM-DD
}

const W = 640, H = 240, PAD = { l: 44, r: 12, t: 12, b: 28 };

function niceMax(v: number) {
  if (v <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
const dayNum = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86_400_000;

export function LineChart({ series, unit = "", empty = "No data yet" }: { series: Series[]; unit?: string; empty?: string }) {
  const [hover, setHover] = useState<{ s: number; i: number } | null>(null);
  const all = series.flatMap((s) => s.points);
  if (all.length === 0) return <div className="flex h-[200px] items-center justify-center text-sm text-muted">{empty}</div>;
  const xs = all.map((p) => dayNum(p.x));
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 3; x1 += 3; }
  const yMax = niceMax(Math.max(...all.map((p) => p.y)) * 1.05);
  const sx = (x: string) => PAD.l + ((dayNum(x) - x0) / (x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (y: number) => H - PAD.b - (y / yMax) * (H - PAD.t - PAD.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const xTicks = Array.from({ length: 5 }, (_, i) => {
    const d = new Date((x0 + ((x1 - x0) * i) / 4) * 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const hp = hover ? series[hover.s].points[hover.i] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} stroke="#1f1f1f" />
            <text x={PAD.l - 8} y={sy(t) + 4} textAnchor="end" fontSize="11" fill="#6b6b6b">{compact(t)}</text>
          </g>
        ))}
        {xTicks.map((t, i) => (
          <text key={i} x={sx(t)} y={H - 8} textAnchor="middle" fontSize="11" fill="#6b6b6b">{shortDate(t)}</text>
        ))}
        {series.map((s, si) => {
          const pts = [...s.points].sort((a, b) => a.x.localeCompare(b.x));
          const d = pts.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
          const area = pts.length > 1 ? `${d} L${sx(pts[pts.length - 1].x)},${sy(0)} L${sx(pts[0].x)},${sy(0)} Z` : "";
          return (
            <g key={s.label}>
              <defs>
                <linearGradient id={`g${si}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity="0.22" />
                  <stop offset="100%" stopColor={s.color} stopOpacity="0" />
                </linearGradient>
              </defs>
              {area && <path d={area} fill={`url(#g${si})`} />}
              <path d={d} fill="none" stroke={s.color} strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" />
              {s.points.map((p, i) => (
                <circle
                  key={i}
                  cx={sx(p.x)}
                  cy={sy(p.y)}
                  r={hover && hover.s === si && hover.i === i ? 5 : 3.25}
                  fill="#000"
                  stroke={s.color}
                  strokeWidth="2"
                  onMouseEnter={() => setHover({ s: si, i })}
                />
              ))}
            </g>
          );
        })}
      </svg>
      {hp && hover && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-md border border-line bg-black/90 px-2.5 py-1.5 text-xs"
          style={{ left: `${(sx(hp.x) / W) * 100}%`, top: `${(sy(hp.y) / H) * 100}%`, marginTop: -10 }}
        >
          <div className="font-medium" style={{ color: series[hover.s].color }}>{series[hover.s].label}</div>
          <div className="num text-white">{fmt(hp.y)} {unit}</div>
          <div className="text-muted">{shortDate(hp.x)}{hp.note ? ` · ${hp.note}` : ""}</div>
        </div>
      )}
      <Legend series={series} />
    </div>
  );
}

export function BarChart({ groups, series, unit = "" }: { groups: string[]; series: { label: string; color: string; values: number[] }[]; unit?: string }) {
  if (groups.length === 0) return <div className="flex h-[200px] items-center justify-center text-sm text-muted">No data yet</div>;
  const yMax = niceMax(Math.max(1, ...series.flatMap((s) => s.values)) * 1.05);
  const sy = (y: number) => H - PAD.b - (y / yMax) * (H - PAD.t - PAD.b);
  const gw = (W - PAD.l - PAD.r) / groups.length;
  const bw = Math.min(18, (gw * 0.7) / series.length);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const every = Math.ceil(groups.length / 8);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} stroke="#1f1f1f" />
            <text x={PAD.l - 8} y={sy(t) + 4} textAnchor="end" fontSize="11" fill="#6b6b6b">{compact(t)}</text>
          </g>
        ))}
        {groups.map((g, gi) => {
          const cx = PAD.l + gw * gi + gw / 2;
          const start = cx - (bw * series.length + 3 * (series.length - 1)) / 2;
          return (
            <g key={g}>
              {series.map((s, si) => {
                const v = s.values[gi] ?? 0;
                const x = start + si * (bw + 3);
                return (
                  <rect key={si} x={x} y={sy(v)} width={bw} height={Math.max(0, sy(0) - sy(v))} rx="3" fill={s.color} opacity={0.9}>
                    <title>{`${s.label}: ${fmt(v)} ${unit} (week of ${shortDate(g)})`}</title>
                  </rect>
                );
              })}
              {gi % every === 0 && (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill="#6b6b6b">{shortDate(g)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <Legend series={series} />
    </div>
  );
}

function Legend({ series }: { series: { label: string; color: string }[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-4 text-xs text-soft">
      {series.map((s) => (
        <span key={s.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2 w-4 rounded-full" style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}
