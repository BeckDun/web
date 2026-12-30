import { createInterface } from "node:readline/promises";
import { MockService } from "../shared/service.ts";
import { createApp } from "./app.ts";
import { AeroDataBox } from "./aerodatabox.ts";
import { loadConfig } from "./config.ts";
import { hashPassword } from "./crypto.ts";
import { FaaStatusFeed } from "./faa-status.ts";
import { LiveService } from "./live.ts";
import { Store, openDb } from "./store.ts";
import { StreamFilter } from "./stream.ts";
import { startSwim, type SwimStatus } from "./swim.ts";

const command = process.argv[2] ?? "serve";

if (command === "hash-passphrase") {
  // Prints a hash for FLIGHTS_PASSPHRASE_HASH. The passphrase itself is never stored.
  const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  const pass = await rl.question("Passphrase: ");
  rl.close();
  if (pass.length < 12) throw new Error("Use at least 12 characters.");
  console.log(await hashPassword(pass));
  process.exit(0);
}

const cfg = loadConfig();
let service;
if (cfg.source === "mock") {
  service = new MockService();
  console.log("[flights] demo data (FLIGHTS_SOURCE=mock)");
} else {
  const store = new Store(openDb(cfg.dbPath));
  let filter: StreamFilter | null = null;
  let status: SwimStatus | null = null;
  if (cfg.source === "swim") {
    filter = new StreamFilter(store);
    status = { connected: false, lastMessageAt: null, error: null };
    await startSwim(cfg.swim!, filter, status);
  }
  setInterval(() => {
    filter?.refreshWatchList();
    store.prune();
  }, 5 * 60_000).unref();
  const gates = cfg.gates ? new AeroDataBox(cfg.gates.key, store, Number(process.env.FLIGHTS_AERODATABOX_MONTHLY_LIMIT ?? 90)) : null;
  service = new LiveService(cfg, store, filter, status, cfg.faaStatus === "live" ? new FaaStatusFeed() : null, gates);
}

createApp(service, cfg).listen(cfg.port, cfg.host, () => console.log(`[flights] listening on ${cfg.host}:${cfg.port}`));
