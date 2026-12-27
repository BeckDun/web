import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { relTime } from "../lib/format";
import { Alert, Button, Card, Field, Input, PageHeader } from "../components/ui";

const errText = (e: unknown, fallback: string) =>
  e instanceof ApiError ? (e.code === "wrong_password" ? "Your current password isn't right." : e.code === "invalid_totp" ? "That code didn't work." : e.message || fallback) : fallback;

export default function Account() {
  const { user, refresh } = useAuth();
  return (
    <div>
      <PageHeader title="Account" subtitle={`Signed in as ${user!.username}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <PasswordCard />
        <TwoFactorCard enabled={user!.totpEnabled} onChange={refresh} />
        <SessionsCard />
      </div>
    </div>
  );
}

function PasswordCard() {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== again) return setMsg({ tone: "error", text: "The new passwords don't match." });
    try {
      await api("POST", "/account/password", { currentPassword: cur, newPassword: next });
      setMsg({ tone: "ok", text: "Password changed. Other devices were signed out." });
      setCur(""); setNext(""); setAgain("");
    } catch (err) {
      setMsg({ tone: "error", text: errText(err, "Couldn't change it.") });
    }
  }
  return (
    <Card title="Change password">
      <form onSubmit={submit} className="space-y-3">
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        <Field label="Current password"><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></Field>
        <Field label="New password" hint="At least 12 characters. A few random words works well.">
          <Input type="password" autoComplete="new-password" minLength={12} value={next} onChange={(e) => setNext(e.target.value)} required />
        </Field>
        <Field label="Repeat new password"><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></Field>
        <div className="flex justify-end"><Button>Change password</Button></div>
      </form>
    </Card>
  );
}

function TwoFactorCard({ enabled, onChange }: { enabled: boolean; onChange: () => void }) {
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function start(e: FormEvent) {
    e.preventDefault();
    try {
      setSetup(await api("POST", "/account/totp/setup", { currentPassword: pw }));
      setPw(""); setMsg(null);
    } catch (err) { setMsg({ tone: "error", text: errText(err, "Couldn't start setup.") }); }
  }
  async function enable(e: FormEvent) {
    e.preventDefault();
    try {
      await api("POST", "/account/totp/enable", { code });
      setSetup(null); setCode("");
      setMsg({ tone: "ok", text: "Two-factor sign-in is on." });
      onChange();
    } catch (err) { setMsg({ tone: "error", text: errText(err, "Couldn't turn it on.") }); }
  }
  async function disable(e: FormEvent) {
    e.preventDefault();
    try {
      await api("POST", "/account/totp/disable", { currentPassword: pw, code });
      setPw(""); setCode("");
      setMsg({ tone: "ok", text: "Two-factor sign-in is off." });
      onChange();
    } catch (err) { setMsg({ tone: "error", text: errText(err, "Couldn't turn it off.") }); }
  }

  return (
    <Card
      title="Two-factor sign-in"
      action={<span className={`rounded-full px-2 py-0.5 text-xs ${enabled ? "bg-emerald-950 text-emerald-300" : "bg-neutral-800 text-neutral-300"}`}>{enabled ? "On" : "Off"}</span>}
    >
      <div className="space-y-3">
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        {enabled ? (
          <form onSubmit={disable} className="space-y-3">
            <p className="text-sm text-muted">Each sign-in asks for a code from your authenticator app.</p>
            <Field label="Current password"><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
            <Field label="Code from your app"><Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required /></Field>
            <div className="flex justify-end"><Button variant="danger">Turn off</Button></div>
          </form>
        ) : setup ? (
          <form onSubmit={enable} className="space-y-3">
            <p className="text-sm text-muted">Scan this with an authenticator app (1Password, Google Authenticator, Authy), then enter the code it shows.</p>
            <div className="flex items-center gap-4">
              <img src={setup.qr} alt="Authenticator QR code" className="h-36 w-36 rounded-lg bg-white p-1" />
              <code className="break-all text-xs text-muted">{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
            </div>
            <Field label="6-digit code"><Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required /></Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setSetup(null)}>Cancel</Button>
              <Button>Turn on</Button>
            </div>
          </form>
        ) : (
          <form onSubmit={start} className="space-y-3">
            <p className="text-sm text-muted">Add a second step to sign-in so a stolen password isn't enough.</p>
            <Field label="Current password"><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
            <div className="flex justify-end"><Button>Set up</Button></div>
          </form>
        )}
      </div>
    </Card>
  );
}

interface Sess { id: string; createdAt: number; lastSeen: number; ip: string; userAgent: string; current: boolean }

function SessionsCard() {
  const [list, setList] = useState<Sess[]>([]);
  const load = () => api<Sess[]>("GET", "/account/sessions").then(setList);
  useEffect(() => { load(); }, []);
  return (
    <Card
      title="Where you're signed in"
      className="lg:col-span-2"
      action={list.length > 1 && <Button variant="ghost" onClick={async () => { await api("POST", "/account/sessions/revoke-others", {}); load(); }}>Sign out other devices</Button>}
    >
      <ul className="divide-y divide-line">
        {list.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
            <div className="min-w-0">
              <div className="truncate text-soft">{browser(s.userAgent)}</div>
              <div className="text-xs text-muted">{s.ip} · signed in {relTime(s.createdAt)}</div>
            </div>
            <span className="shrink-0 text-xs text-muted">{s.current ? <span className="text-emerald-300">This device</span> : `active ${relTime(s.lastSeen)}`}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function browser(ua: string) {
  const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${b} on ${os}` : b;
}
