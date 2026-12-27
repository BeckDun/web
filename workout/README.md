# Workout tracker

Private workout log for two people at **workout.beckettdunlavy.com**: schedule workouts, log sets
and cardio, and compare progress. Lives beside the main site in this repo but builds and deploys
separately: the main site's build ignores this folder, and the Deploy workflow has its own job for it.

- **Server:** Node 22 + Express, SQLite (`node:sqlite`), bundled to one file (`dist/server.mjs`).
- **Web:** Vite + React + Tailwind, served by the same server, same origin.

Server setup notes and the security design are kept out of this public repository.

## Develop

```bash
npm ci
npm run dev:server     # API on 127.0.0.1:8787 (uses ./data/dev.db)
npm run dev:web        # http://localhost:5173
npm run create-admin   # make a local admin
WORKOUT_DB_PATH=./data/demo.db node scripts/seed-demo.ts   # optional made-up demo data
npm test
npm run build
```
