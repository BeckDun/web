import { useState, type FormEvent } from "react";
import { session } from "../lib/api";

export default function LockPage({ onOpen }: { onOpen: () => void }) {
  const [pass, setPass] = useState("");
  const [error, setError] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await session.unlock(pass);
      onOpen();
    } catch {
      setError(true);
    }
  }
  return (
    <div className="grid-bg flex min-h-screen items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-xs rounded-lg border border-line bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Inbound</h1>
        <p className="mt-1 text-sm text-muted">Enter the passphrase to see your flights.</p>
        <input type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} className="mt-4 w-full rounded-md border border-line px-3 py-2 outline-none focus:border-blue" />
        {error && <p className="mt-2 text-sm text-red">That passphrase didn't work.</p>}
        <button className="mt-4 w-full rounded-md bg-blue px-4 py-2 text-sm font-medium text-white">Open</button>
      </form>
    </div>
  );
}
