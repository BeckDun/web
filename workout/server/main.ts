// Entry point. `serve` runs the web app; the other commands manage accounts
// from a shell on the server, so the admin password is only ever typed by Beckett.
import { createInterface } from "node:readline";
import { loadConfig } from "./config.ts";
import { openDb, now } from "./db.ts";
import { createApp } from "./app.ts";
import { hashPassword, passwordProblem } from "./crypto.ts";
import { audit, revokeUserSessions } from "./auth.ts";

const cfg = loadConfig();
const [cmd = "serve", ...args] = process.argv.slice(2);

function prompt(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Don't echo the password back to the terminal.
      (rl as any)._writeToOutput = (s: string) => {
        if (s.includes(question)) process.stdout.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

async function askNewPassword(username: string): Promise<string> {
  for (;;) {
    const pw = await prompt("New password: ", true);
    const problem = passwordProblem(pw, username);
    if (problem) {
      console.log(problem);
      continue;
    }
    if ((await prompt("Repeat password: ", true)) !== pw) {
      console.log("Those didn't match. Try again.");
      continue;
    }
    return pw;
  }
}

async function main() {
  const db = openDb(cfg.dbPath);

  if (cmd === "serve") {
    const app = createApp(db, cfg);
    // Clean up expired sessions and stale throttle rows every hour.
    setInterval(() => {
      db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now());
      db.prepare("DELETE FROM login_throttle WHERE locked_until < ? AND window_start < ?").run(now(), now() - 2 * 3_600_000);
    }, 3_600_000).unref();
    app.listen(cfg.port, cfg.host, () => console.log(`workout listening on http://${cfg.host}:${cfg.port}`));
    return;
  }

  if (cmd === "create-admin") {
    if (db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
      console.log("An admin account already exists. Use reset-password to change its password.");
      process.exit(1);
    }
    const username = (args[0] ?? (await prompt("Admin username: "))).trim();
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) throw new Error("Username must be 3–32 letters, numbers, dot, dash or underscore.");
    const display = (args[1] ?? (await prompt("Display name: "))).trim() || username;
    const hash = await hashPassword(await askNewPassword(username));
    const t = now();
    db.prepare(
      "INSERT INTO users (username, display_name, role, password_hash, color, created_at, password_changed_at) VALUES (?, ?, 'admin', ?, '#e82127', ?, ?)",
    ).run(username, display, hash, t, t);
    audit(db, null, "admin_created", { username });
    console.log(`Admin account "${username}" created.`);
    return;
  }

  if (cmd === "reset-password" || cmd === "reset-2fa") {
    const username = args[0];
    const user = username && (db.prepare("SELECT id, username FROM users WHERE username = ?").get(username) as Record<string, any> | undefined);
    if (!user) throw new Error(`Usage: ${cmd} <username> (user must exist)`);
    if (cmd === "reset-password") {
      const hash = await hashPassword(await askNewPassword(user.username));
      db.prepare("UPDATE users SET password_hash = ?, password_changed_at = ? WHERE id = ?").run(hash, now(), user.id);
    } else {
      db.prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?").run(user.id);
    }
    revokeUserSessions(db, user.id);
    audit(db, null, cmd, { username: user.username });
    console.log(`Done. All of ${user.username}'s sessions were signed out.`);
    return;
  }

  if (cmd === "list-users") {
    console.table(db.prepare("SELECT id, username, display_name, role, disabled, totp_secret IS NOT NULL AS two_factor FROM users").all());
    return;
  }

  console.log("Commands: serve | create-admin [username] [display name] | reset-password <username> | reset-2fa <username> | list-users");
  process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
