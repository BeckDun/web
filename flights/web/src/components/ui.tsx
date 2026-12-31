import type { ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-line bg-white ${className}`}>{children}</section>;
}

export function CardTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-2.5">
      <h2 className="text-[13px] font-semibold uppercase tracking-wide text-muted">{children}</h2>
      {right}
    </div>
  );
}

export function Dot({ className }: { className: string }) {
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${className}`} />;
}

export function Pill({ children, tone }: { children: ReactNode; tone: "green" | "orange" | "red" | "gray" | "blue" }) {
  const map = {
    green: "border-green/30 bg-green/10 text-green",
    orange: "border-orange/30 bg-orange/10 text-[#c25e00]",
    red: "border-red/30 bg-red/10 text-red",
    gray: "border-gray/30 bg-gray/10 text-gray",
    blue: "border-blue/30 bg-blue/10 text-blue",
  } as const;
  return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${map[tone]}`}>{children}</span>;
}

export function Spinner() {
  return <div className="py-16 text-center text-sm text-muted">Loading…</div>;
}
