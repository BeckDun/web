// Bundles the server into one file (dist/server.mjs) so the droplet needs only
// Node 22.13+ and no `npm install`.
import { build } from "esbuild";

await build({
  entryPoints: ["server/main.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: "dist/server.mjs",
  external: ["node:*", "solclientjs"],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  legalComments: "none",
  minify: true,
  logLevel: "warning",
});
console.log("bundled dist/server.mjs");
