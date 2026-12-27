import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import CalendarPage from "./pages/Calendar";
import Workouts from "./pages/Workouts";
import Session from "./pages/Session";
import Account from "./pages/Account";
import Admin from "./pages/Admin";

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

function Shell() {
  const { user, loading, logout } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="flex h-full items-center justify-center text-sm text-muted">Loading…</div>;
  if (!user) return loc.pathname === "/login" ? <Login /> : <Navigate to="/login" replace />;

  const links = [
    { to: "/", label: "Dashboard" },
    { to: "/calendar", label: "Calendar" },
    { to: "/workouts", label: "Workouts" },
    ...(user.role === "admin" ? [{ to: "/admin", label: "Admin" }] : []),
    { to: "/account", label: "Account" },
  ];

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-40 border-b border-line bg-black/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3">
          <NavLink to="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <img src="/icon.svg" alt="" className="h-7 w-7" />
            <span>Workout</span>
          </NavLink>
          <nav className="-mx-1 flex flex-1 gap-1 overflow-x-auto">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.to === "/"}
                className={({ isActive }) =>
                  `whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition ${isActive ? "bg-panel-2 text-white" : "text-muted hover:text-white"}`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="hidden items-center gap-3 sm:flex">
            <span className="flex items-center gap-2 text-sm text-soft">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: user.color }} />
              {user.displayName}
            </span>
            <button onClick={logout} className="text-sm text-muted hover:text-white">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/workouts" element={<Workouts />} />
          <Route path="/session/:id" element={<Session />} />
          <Route path="/account" element={<Account />} />
          {user.role === "admin" && <Route path="/admin" element={<Admin />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
