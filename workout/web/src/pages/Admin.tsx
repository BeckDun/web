import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { relTime } from "../lib/format";
import { Alert, Button, Card, Field, Input, Modal, PageHeader } from "../components/ui";

interface AdminUser {
  id: number; username: string; displayName: string; role: string; color: string; disabled: boolean;
  totpEnabled: boolean; createdAt: number; passwordChangedAt: number; lastSeen: number | null; sessions: number;
}
interface Event { at: number; username: string | null; event: string; ip: string; detail: string | null }

const EVENT_LABEL: Record<string, string> = {
  login: "Signed in", login_failed: "Failed sign-in", login_failed_totp: "Wrong 2FA code", logout: "Signed out",
  user_created: "Created account", password_reset: "Reset password", password_changed: "Changed password",
  password_change_failed: "Wrong current password", totp_enabled: "Turned on 2FA", totp_disabled: "Turned off 2FA",
  totp_reset: "Reset 2FA", sessions_revoked: "Signed out sessions", user_disabled: "Disabled account",
  user_enabled: "Enabled account", user_deleted: "Deleted account", admin_created: "Admin created (server)",
  "reset-password": "Reset password (server)", "reset-2fa": "Reset 2FA (server)",
};

export default function Admin() {
  const { user, refresh } = useAuth();
  const [data, setData] = useState<{ maxAccounts: number; users: AdminUser[] } | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [resetFor, setResetFor] = useState<AdminUser | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = async () => {
    setData(await api("GET", "/admin/users"));
    setEvents(await api("GET", "/admin/events"));
  };
  useEffect(() => { load(); }, []);

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      await load();
      refresh();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ApiError ? e.message : "That didn't work." });
    }
  }

  if (!data) return <div className="text-sm text-muted">Loading…</div>;
  const full = data.users.length >= data.maxAccounts;

  return (
    <div className="space-y-6">
      <PageHeader title="Admin" subtitle={`${data.users.length} of ${data.maxAccounts} accounts in use. There's no public sign-up.`} />
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      <Card title="Accounts">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs text-muted">
              <tr className="border-b border-line">
                <th className="py-2 font-normal">Person</th><th className="font-normal">Role</th><th className="font-normal">2FA</th>
                <th className="font-normal">Last active</th><th className="font-normal">Password set</th><th />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.users.map((u) => (
                <tr key={u.id} className={u.disabled ? "opacity-50" : ""}>
                  <td className="py-3">
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: u.color }} />
                      <span className="font-medium">{u.displayName}</span>
                      <span className="text-muted">@{u.username}</span>
                      {u.disabled && <span className="rounded bg-neutral-800 px-1.5 text-[10px] uppercase">disabled</span>}
                    </div>
                  </td>
                  <td className="capitalize text-soft">{u.role}</td>
                  <td>{u.totpEnabled ? <span className="text-emerald-300">On</span> : <span className="text-muted">Off</span>}</td>
                  <td className="text-soft">{relTime(u.lastSeen)}{u.sessions ? <span className="text-muted"> · {u.sessions} device{u.sessions > 1 ? "s" : ""}</span> : null}</td>
                  <td className="text-soft">{relTime(u.passwordChangedAt)}</td>
                  <td className="py-2 text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button variant="ghost" className="!px-2.5 !py-1 text-xs" onClick={() => setResetFor(u)}>Reset password</Button>
                      <Button variant="ghost" className="!px-2.5 !py-1 text-xs" onClick={() => act(() => api("POST", `/admin/users/${u.id}/revoke-sessions`, {}), `Signed ${u.displayName} out everywhere${u.id === user!.id ? " else" : ""}.`)}>
                        Sign out
                      </Button>
                      {u.role !== "admin" && (
                        <>
                          {u.totpEnabled && (
                            <Button variant="ghost" className="!px-2.5 !py-1 text-xs" onClick={() => act(() => api("POST", `/admin/users/${u.id}/reset-2fa`, {}), "2FA reset.")}>Reset 2FA</Button>
                          )}
                          <Button variant="ghost" className="!px-2.5 !py-1 text-xs" onClick={() => act(() => api("POST", `/admin/users/${u.id}/disabled`, { disabled: !u.disabled }), u.disabled ? "Account enabled." : "Account disabled.")}>
                            {u.disabled ? "Enable" : "Disable"}
                          </Button>
                          <Button
                            variant="danger"
                            className="!px-2.5 !py-1 text-xs"
                            onClick={() => confirm(`Delete ${u.displayName}'s account and all their logs? This can't be undone.`) && act(() => api("DELETE", `/admin/users/${u.id}`), "Account deleted.")}
                          >
                            Delete
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <CreateCard full={full} max={data.maxAccounts} onCreated={() => act(async () => {}, "Account created. Share the password with them in person or over a secure channel.")} />
        <Card title="Security log" action={<span className="text-xs text-muted">last 100 events</span>}>
          <div className="max-h-[360px] overflow-y-auto">
            <table className="w-full text-left text-sm">
              <tbody className="divide-y divide-line">
                {events.map((e, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap py-2 pr-3 text-xs text-muted">{relTime(e.at)}</td>
                    <td className={`pr-3 ${e.event.includes("failed") || e.event.startsWith("login_failed") ? "text-red-400" : "text-soft"}`}>
                      {EVENT_LABEL[e.event] ?? e.event}
                      {e.detail ? <span className="text-muted"> · {e.detail}</span> : null}
                    </td>
                    <td className="pr-3 text-muted">{e.username ?? "—"}</td>
                    <td className="num text-right text-xs text-muted">{e.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {resetFor && (
        <ResetModal
          u={resetFor}
          onClose={() => setResetFor(null)}
          onDone={() => { setResetFor(null); act(async () => {}, `New password set for ${resetFor.displayName}. Their other sessions were signed out.`); }}
        />
      )}
    </div>
  );
}

function CreateCard({ full, max, onCreated }: { full: boolean; max: number; onCreated: () => void }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [color, setColor] = useState("#38bdf8");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api("POST", "/admin/users", { username, displayName, password, color });
      setUsername(""); setDisplayName(""); setPassword("");
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message || "Couldn't create it." : "Couldn't create it.");
    }
  }
  return (
    <Card title="Create account">
      {full ? (
        <Alert tone="info">All {max} accounts are in use. Delete the other account first if you need to replace it.</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-3" autoComplete="off">
          {error && <Alert>{error}</Alert>}
          <Field label="Username"><Input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" spellCheck={false} required /></Field>
          <Field label="Display name"><Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required /></Field>
          <Field label="Password" hint="At least 12 characters. They can change it on their Account page.">
            <Input type="password" autoComplete="new-password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Field label="Chart color">
            <div className="flex gap-2">
              {["#38bdf8", "#a3e635", "#f59e0b", "#c084fc", "#f472b6"].map((c) => (
                <button key={c} type="button" onClick={() => setColor(c)} aria-label={c}
                  className={`h-7 w-7 rounded-full transition ${color === c ? "ring-2 ring-white ring-offset-2 ring-offset-black" : ""}`}
                  style={{ background: c }} />
              ))}
            </div>
          </Field>
          <div className="flex justify-end"><Button>Create account</Button></div>
        </form>
      )}
    </Card>
  );
}

function ResetModal({ u, onClose, onDone }: { u: AdminUser; onClose: () => void; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await api("POST", `/admin/users/${u.id}/password`, { password: pw });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message || "Couldn't reset it." : "Couldn't reset it.");
    }
  }
  return (
    <Modal title={`New password for ${u.displayName}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {error && <Alert>{error}</Alert>}
        <Field label="New password" hint="At least 12 characters."><Input type="password" autoComplete="new-password" minLength={12} value={pw} onChange={(e) => setPw(e.target.value)} autoFocus required /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button>Set password</Button></div>
      </form>
    </Modal>
  );
}
