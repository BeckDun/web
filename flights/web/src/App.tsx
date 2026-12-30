import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { DEMO, session } from "./lib/api";
import FlightsPage from "./pages/Flights";
import FlightPage from "./pages/Flight";
import AirportsPage from "./pages/Airports";
import SourcesPage from "./pages/Sources";
import LockPage from "./pages/Lock";

function Logo() {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden>
        <rect width="32" height="32" rx="7" fill="#1f77b4" />
        <path d="M6 22 L20 12" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        <path d="M14 11 L21 11.5 L20.5 18" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="24" cy="23" r="3" fill="#fff" />
      </svg>
      <span className="text-[17px] font-semibold tracking-tight">Inbound</span>
    </span>
  );
}

export default function App() {
  const [state, setState] = useState<"loading" | "locked" | "open">(DEMO ? "open" : "loading");

  useEffect(() => {
    if (DEMO) return;
    session.get().then((s) => setState(s.unlocked ? "open" : "locked"), () => setState("locked"));
    const onLocked = () => setState("locked");
    window.addEventListener("flights:locked", onLocked);
    return () => window.removeEventListener("flights:locked", onLocked);
  }, []);

  if (state === "loading") return null;
  if (state === "locked") return <LockPage onOpen={() => setState("open")} />;

  const link = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-2.5 py-1.5 text-sm ${isActive ? "bg-blue/10 font-medium text-blue" : "text-muted hover:text-ink"}`;

  return (
    <div className="min-h-full">
      {DEMO && (
        <div className="border-b border-orange/30 bg-orange/10 px-4 py-1.5 text-center text-xs text-[#9a4a00]">
          Preview with made-up flights. Nothing here is real or live.
        </div>
      )}
      <header className="sticky top-0 z-10 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <NavLink to="/" className="shrink-0"><Logo /></NavLink>
          <nav className="flex gap-1">
            <NavLink to="/" end className={link}>Flights</NavLink>
            <NavLink to="/airports" className={link}>Airports</NavLink>
            <NavLink to="/sources" className={link}>Sources</NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Routes>
          <Route path="/" element={<FlightsPage />} />
          <Route path="/flight/:id" element={<FlightPage />} />
          <Route path="/airports" element={<AirportsPage />} />
          <Route path="/sources" element={<SourcesPage />} />
        </Routes>
      </main>
    </div>
  );
}
