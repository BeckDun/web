import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { ApiError } from "../lib/api";
import { Alert, Button, Field, Input } from "../components/ui";

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username, password, needTotp ? totp : undefined);
      nav("/", { replace: true });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      if (code === "totp_required") setNeedTotp(true);
      else if (code === "invalid_totp") setError("That code didn't work. Try the newest one.");
      else if (code === "rate_limited") setError("Too many attempts. Please wait a few minutes and try again.");
      else setError("Wrong username or password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src="/icon.svg" alt="" className="mb-4 h-12 w-12" />
          <h1 className="text-xl font-semibold tracking-tight">Workout</h1>
          <p className="mt-1 text-sm text-muted">Private. Sign in to continue.</p>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-line bg-panel p-6">
          {error && <Alert>{error}</Alert>}
          {!needTotp ? (
            <>
              <Field label="Username">
                <Input autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} required />
              </Field>
              <Field label="Password">
                <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </Field>
            </>
          ) : (
            <Field label="Authenticator code" hint="Open your authenticator app and enter the 6-digit code.">
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                autoFocus
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))}
                className="num text-center text-lg tracking-[0.4em]"
              />
            </Field>
          )}
          <Button className="w-full" disabled={busy}>
            {busy ? "Signing in…" : needTotp ? "Verify" : "Sign in"}
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-muted">There's no sign-up. Accounts are created by the admin.</p>
      </div>
    </div>
  );
}
