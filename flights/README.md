# Inbound

A personal flight tracker for a subdomain of beckettdunlavy.com. Add a flight number and a date,
and Inbound follows it: gate and runway times, delays, the airplane flying in to operate it, its own
departure forecast and FAA delay programs at both airports.

Lives beside the main site in this repo but builds and deploys on its own, like `workout/`.

- **Server:** Node 22 + Express, SQLite (`node:sqlite`), bundled to one file (`dist/server.mjs`).
- **Web:** Vite + React + Tailwind, served by the same server.
- **Preview:** `npm run build:demo` builds a static copy that runs on made-up flights in the browser.

## Where the data comes from

| What | Source | Cost |
| --- | --- | --- |
| Flight plans, takeoff and landing times, position, cancellations | FAA SWIM, SFDPS feed, through the SWIM Cloud Distribution Service (SCDS) | Free, needs an approved SCDS subscription |
| Airport ground stops, ground delay programs, general delays | FAA airport status feed (nasstatus.faa.gov) | Free, no key |
| Timetable, gates, terminals, baggage claim, tail number a day ahead, the plane's earlier legs | AeroDataBox | Free plan on RapidAPI: 400 units a month, non-commercial, attribution |

FAA data has no gates or baggage claims; those only come from airline-sourced data, hence
AeroDataBox. With its key set, Inbound also:

- learns the tail number about a day ahead and looks up that airplane's legs for the day, so
  "Where's your plane" works before the FAA flight plan is filed (or with no FAA stream at all);
- records gate changes, baggage claims, moved departure times and cancellations on the timeline;
- can run on its own with `FLIGHTS_SOURCE=aerodatabox` while the FAA subscription is pending.

Each flight is looked up only when you open it, at most every 30 minutes (every 10 within 3 hours
of departure), and calls stop at `FLIGHTS_AERODATABOX_MONTHLY_LIMIT` (90 by default) so the free
plan isn't exceeded. The field mapping in `server/aerodatabox.ts` follows AeroDataBox's documented
flight contract; check it against the first real answer.

### How the stream is kept small

SFDPS carries every IFR flight in US airspace. For each message, `server/stream.ts` reads only the
callsign and the tail number and drops the message unless it belongs to a tracked flight or to the
airplane that will fly one. Only kept messages are parsed and saved, and saved data older than a
week is deleted. The Sources page shows how many messages came in and how many were kept.

The inbound plane is found by tail number: once a tracked flight's tail is known (from its FAA
flight plan, or a day ahead from AeroDataBox), any flight by that tail heading into your departure
airport is kept and shown as "Where's your plane".

### Not checked against live data yet

`server/sfdps.ts` was written from the FAA's SFDPS consumer manual, not from captured messages,
because there is no SCDS subscription yet. After subscribing, save one real message of each kind
(flight plan, departure, track, arrival, cancellation) into `test/fixtures/`, point the tests at them
and adjust the patterns if needed. The Solace client that SCDS uses (`solclientjs`) is published
under Solace's own license, so it is installed on the server only, not listed in `package.json`.

## The map

The flight page shows the route and the live plane on Google Maps or Apple Maps, whichever key the
server has (`components/FlightMap.tsx`). The route is drawn as the great-circle path: the part flown
solid, the rest dashed, with the plane at its latest position and the inbound plane in orange.

- **Google Maps:** a browser API key for the Maps JavaScript API, restricted to the site's address.
  Dynamic Maps is in Google's Essentials tier: 10,000 free map loads a month, then $7 per 1,000.
  Google requires a Cloud project with billing set up for production use.
- **Apple Maps:** a MapKit JS token, domain-restricted, made in an Apple Developer account. MapKit JS
  includes 250,000 map views and 25,000 service calls a day per Apple Developer Program membership.

The key only reaches a browser that has unlocked the site, and the page's content security policy
adds just that provider's hosts (from Google's strict CSP guide; for Apple, its MapKit hosts). The
map library runs in the browser, so the provider sees which area of the map is viewed and when.
Without a key, and in the static preview, the page uses a built-in outline map (US states from
us-atlas) that needs no outside service. The Google and Apple code follows their documentation and
has not been run with a real key yet.

## The forecast

`shared/predict.ts` works out when the flight is most likely to leave: the later of the posted
departure time and the inbound plane's gate arrival plus a minimum turn (40 min for narrowbodies,
30 for regional jets, 75 for widebodies), then FAA holds: a ground stop at the origin, a ground
delay program at the destination, posted departure delays at the origin.

## Configuration

Everything comes from environment variables, so nothing secret is in this repository.

| Variable | Meaning |
| --- | --- |
| `FLIGHTS_SOURCE` | `mock` (default, made-up flights), `swim` (FAA stream) or `aerodatabox` (AeroDataBox alone) |
| `FLIGHTS_SWIM_URL`, `FLIGHTS_SWIM_VPN`, `FLIGHTS_SWIM_USER`, `FLIGHTS_SWIM_PASSWORD`, `FLIGHTS_SWIM_QUEUE` | SCDS connection details from the FAA's SWIFT portal |
| `FLIGHTS_AERODATABOX_KEY` | RapidAPI key for AeroDataBox; `FLIGHTS_AERODATABOX_MONTHLY_LIMIT` caps calls (default 90) |
| `FLIGHTS_GOOGLE_MAPS_KEY` or `FLIGHTS_MAPKIT_TOKEN` | Street map under the flight path; `FLIGHTS_MAP_PROVIDER` (`google`, `apple`, `none`) picks one if both are set |
| `FLIGHTS_FAA_STATUS` | `live` (default with `swim`), `mock` or `off` |
| `FLIGHTS_PASSPHRASE_HASH`, `FLIGHTS_SESSION_SECRET` | The passphrase lock; required in production (`npm run hash-passphrase`) |
| `FLIGHTS_PUBLIC_ORIGIN`, `FLIGHTS_DB_PATH`, `FLIGHTS_STATIC_DIR`, `FLIGHTS_PORT` | Server basics |

The site stays behind a passphrase: the free data plans are for personal use.

## Develop

```bash
npm ci
npm run dev:server   # API on 127.0.0.1:8788 with made-up flights
npm run dev:web      # http://localhost:5174
npm test
npm run build        # dist/server.mjs + dist/web
npm run build:demo   # dist/demo, a static preview
```

Server setup notes are kept out of this public repository. Deploying is off until the
`FLIGHTS_DEPLOY_ENABLED` repository variable is set to `true`.
