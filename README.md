# Paparazzi

Celebrity Chef & Pop-Up Tracker
A background tool that keeps an eye on Swiggy Dineout's curated restaurant listings and sends you an alert the moment something interesting changes — a price jump, a guest chef takeover, a new ticketed dinner dropping, or seats filling up fast. Alerts land in your WhatsApp!

The system continuously polls Dineout inventory, compares structured snapshots over time, and sends instant alerts through WhatsApp or webhooks when something interesting changes.

Built for:
- Curated dining discovery
- Premium experience tracking
- Event & pop-up monitoring
- Competitive intelligence
- Reservation scarcity detection

Alerts might look like:
- “New guest chef experience detected”
- “Ticketed dining event just appeared”
- “Reservations selling out rapidly”


**Stack:** Node 20+, TypeScript, SQLite (`better-sqlite3`) for snapshots and per-venue runtime state.

---

## Table of contents

1. [High-level architecture](#high-level-architecture)
2. [End-to-end data flow](#end-to-end-data-flow)
3. [Quickstart](#quickstart)
4. [Repository layout](#repository-layout)
5. [Watchlist configuration](#watchlist-configuration)
6. [Swiggy Dineout MCP](#swiggy-dineout-mcp)
7. [Local Dineout MCP stub](#local-dineout-mcp-stub)
8. [Anomaly detection](#anomaly-detection)
9. [Notifications](#notifications)
10. [Environment variables](#environment-variables)
11. [CLI and npm scripts](#cli-and-npm-scripts)
12. [Persistence](#persistence)
13. [Polling cadence](#polling-cadence)
14. [Troubleshooting](#troubleshooting)
15. [References](#references)

---

## High-level architecture

Paparazzi is intentionally thin: a **Dineout HTTP client** speaks JSON-RPC `tools/call` to one base URL; a **watcher** loops over venues, fetches normalized snapshots, runs **anomaly rules**, persists state, and fans out to **notifiers**.

```mermaid
flowchart TB
  subgraph inputs["Inputs"]
    WL["config/watchlist.json"]
    ENV[".env"]
  end

  subgraph core["Core"]
    IDX["src/index.ts\nentry + flags"]
    W["src/watcher.ts\nresolve id, poll, schedule"]
    DC["src/dineout-client.ts\nJSON-RPC tools/call"]
    AN["src/anomalies.ts\ndetect + signal strength"]
    SS["src/snapshot-store.ts\nSQLite snapshots + runtime"]
  end

  subgraph outbound["Outbound"]
    NT["src/notify.ts\nconsole + webhook"]
    WA["src/whatsapp.ts\nMeta or Twilio"]
    ATTR["src/attribution.ts\nBrave Search hints"]
  end

  subgraph external["External systems"]
    MCP["Swiggy MCP\n/dineout or stub"]
    WH["Webhook URL"]
    TW["Twilio / Meta WhatsApp"]
    BR["Brave Search API"]
  end

  WL --> W
  ENV --> IDX
  IDX --> W
  W --> DC
  DC --> MCP
  W --> AN
  W --> SS
  AN --> NT
  AN --> ATTR
  ATTR --> BR
  NT --> WH
  NT --> WA
  WA --> TW
```

---

## End-to-end data flow

Each **watch cycle** walks the watchlist. For each venue that is due (see [Polling cadence](#polling-cadence)), Paparazzi resolves a **restaurant id** (from config or from `search_restaurants_dineout`), loads the **previous snapshot** from SQLite, fetches **current** details + slot summaries, computes **anomalies**, optionally enriches with **attribution**, notifies, then **saves** the new snapshot.

```mermaid
sequenceDiagram
  participant W as watcher
  participant SS as snapshot-store
  participant DC as dineout-client
  participant MCP as Dineout MCP
  participant AN as anomalies
  participant N as notify

  W->>SS: loadSnapshot(restaurantId)
  W->>DC: getRestaurantDetails + getAvailableSlots
  DC->>MCP: POST tools/call JSON-RPC
  MCP-->>DC: success envelope + data
  DC-->>W: normalized RestaurantSnapshot
  W->>AN: detectAnomalies(prev, cur)
  AN-->>W: Anomaly list
  alt non-BASELINE anomalies
    W->>N: notifyAnomalies
    N->>N: console + webhook + WhatsApp
  end
  W->>SS: saveSnapshot + saveRuntimeState
```

**Important:** The first time a venue is seen, only a **`BASELINE`** anomaly is recorded (informational). **No** “interesting” WhatsApp/webhook payload is sent for that alone. After a second poll with a **diff**, rules like `HIGHLIGHT_SIGNAL` or `COST_SPIKE` can fire and trigger notifications.

---

---

## Quickstart

Get Paparazzi running locally in under 5 minutes.

### 1. Clone and install

```bash
git clone <repo-url>
cd paparazzi
npm install
```

### 2. Create environment file

```bash
cp .env.example .env
```

Minimum required values:

```env
SWIGGY_TOKEN=stub
SWIGGY_DINEOUT_URL=http://127.0.0.1:3041/dineout
PAPARAZZI_BASELINE_MS=0
```

### 3. Start the local Dineout MCP stub

```bash
npm run stub:dineout
```

This starts a local mock server that behaves like the Swiggy Dineout MCP API, so you can test Paparazzi without production credentials.

### 4. Run a watch cycle

In a second terminal:

```bash
npm run once -- --no-attribution
```

Run it a second time to simulate live changes and trigger anomaly detection.

### 5. Expected result

You should see anomalies such as:

- `COST_SPIKE`
- `HIGHLIGHT_SIGNAL`
- `NEW_DEAL_TITLES`
- `PAID_OR_TICKETED`

along with formatted console alerts.

---

### Running against real Swiggy MCP

Replace the stub values in `.env`:

```env
SWIGGY_TOKEN=<real-access-token>
SWIGGY_DINEOUT_URL=https://mcp.swiggy.com/dineout
```

Then run:

```bash
npm run dev
```

## Repository layout

| Path | Role |
|------|------|
| `src/index.ts` | CLI entry: `--demo`, `--once`, `--whatsapp-demo`, `--no-attribution`, main watch loop |
| `src/watcher.ts` | Resolve restaurant id, poll venue, call notify, update runtime |
| `src/dineout-client.ts` | JSON-RPC client, `normalizeRestaurantDetails`, `summarizeSlotsPayload` |
| `src/anomalies.ts` | Rule engine + `deriveSignalStrength` |
| `src/snapshot-store.ts` | SQLite: snapshots + `venue_runtime` (+ legacy JSON migration) |
| `src/notify.ts` | `notifyConsole`, `notifyWebhook`, `notifyWhatsApp` |
| `src/whatsapp.ts` | Meta Cloud API and/or Twilio WhatsApp; `getWhatsAppConfig()` |
| `src/env.ts` | Loads `.env`, `getSwiggyDineoutUrl()`, getters |
| `src/load-config.ts` | Reads `config/watchlist.json` (Zod-shaped) |
| `src/attribution.ts` | Optional Brave-backed hints |
| `src/dates.ts` | `Asia/Kolkata` calendar dates for slot windows |
| `src/demo-fixtures.ts` | Synthetic before/after for `--demo` |
| `config/watchlist.json` | Venues to watch |
| `scripts/dineout-stub.ts` | **Local MCP stub** (no Swiggy credentials) |
| `.env.example` | Documented environment variables |

---

## Watchlist configuration

`config/watchlist.json` lists `venues`. Each venue needs:

- **`name`**, **`city`**, **`latitude`**, **`longitude`**
- Either a stable **`id`** (Swiggy restaurant id), **or** a **`searchQuery`** (and optional **`entityType`**) so `resolveRestaurantId` can call `search_restaurants_dineout` and pick a match

Replace placeholder ids and names with **real** venues before relying on production alerts.
### Example

```json
{
  "venues": [
    {
      "name": "Masque",
      "city": "Mumbai",
      "latitude": 19.076,
      "longitude": 72.8777,
      "id": "123456"
    },
    {
      "name": "Le Cirque",
      "city": "Bengaluru",
      "latitude": 12.9716,
      "longitude": 77.5946,
      "searchQuery": "Le Cirque Bengaluru",
      "entityType": "restaurant"
    }
  ]
}
```

### Notes

- Use `id` when you already know the Swiggy Dineout restaurant id
- Use `searchQuery` when Paparazzi should resolve the restaurant dynamically
- `entityType` is optional but improves matching accuracy
- Latitude and longitude are used for location-aware search relevance

---

## Swiggy Dineout MCP

Swiggy exposes Dineout as HTTP JSON-RPC (`method: "tools/call"`) secured with OAuth 2.1 + PKCE.

Paparazzi only requires a valid access token in `SWIGGY_TOKEN`, but the token itself must first be generated through Swiggy’s OAuth flow.

Typical flow:

1. Create or access your Swiggy MCP developer account
2. Open the authorization URL with a PKCE challenge
3. Authenticate using phone + OTP
4. Receive an authorization `code`
5. Exchange the code + `code_verifier` for an `access_token`
6. Use that token as `SWIGGY_TOKEN`

Helpful links:
- Swiggy MCP access: https://mcp.swiggy.com/access
- Authentication docs: https://mcp.swiggy.com/builders/docs/start/authenticate.md

For local development or demos, you can skip OAuth entirely by using the included local MCP stub.

### OAuth at a glance (external to this repo)

```mermaid
flowchart LR
  A["Browser: /auth/authorize\n+ PKCE challenge"] --> B["User: phone + OTP"]
  B --> C["Redirect: code"]
  C --> D["POST /auth/token\n+ code_verifier"]
  D --> E["access_token JWT"]
  E --> F["Paparazzi: SWIGGY_TOKEN"]
  F --> G["POST .../dineout\nAuthorization: Bearer"]
```

### Configurable MCP base URL

By default the client posts to:

`https://mcp.swiggy.com/dineout`

You can override with **`SWIGGY_DINEOUT_URL`** (for example Swiggy **staging** after you are allowlisted):

`https://mcp-staging.swiggy.com/dineout`

The **token must be issued for the same host** you call (production vs staging).

### Tools used

| Tool name | Used for |
|-----------|----------|
| `search_restaurants_dineout` | Resolve `restaurantId` when watchlist has no concrete id |
| `get_restaurant_details` | Name, cost, highlights, deals |
| `get_available_slots` | Per-date slots (merged into `slotDays` on the snapshot) |

---

## Local Dineout MCP stub

For **demos, CI, or Swiggy access applications** before you have credentials, this repo includes a **local HTTP server** that mimics the same JSON-RPC surface and response envelope shape (`success` + `data`).

```mermaid
flowchart TB
  subgraph prod["Production"]
    P1["mcp.swiggy.com/dineout"]
    T1["Real OAuth JWT"]
  end

  subgraph local["Local dev"]
    S["scripts/dineout-stub.ts\n127.0.0.1:3041/dineout"]
    T2["SWIGGY_TOKEN=stub\n(any non-empty)"]
  end

  DC["dineout-client.ts"]
  DC -->|SWIGGY_DINEOUT_URL default| P1
  DC -->|SWIGGY_DINEOUT_URL=http://127.0.0.1:3041/dineout| S
```

**Run the stub**

```bash
npm run stub:dineout
```

Env knobs: `PAPARAZZI_DINEOUT_STUB_PORT` (default `3041`), `PAPARAZZI_DINEOUT_STUB_HOST` (default `127.0.0.1`).

**Run Paparazzi against it** (second terminal). Use a **short** baseline interval so you can run `once` twice in a row without waiting 24 hours:

```bash
SWIGGY_DINEOUT_URL=http://127.0.0.1:3041/dineout SWIGGY_TOKEN=stub PAPARAZZI_BASELINE_MS=0 npm run once -- --no-attribution
```

Run **`once` twice** with the same `PAPARAZZI_DATA_DIR` (or a fresh dir for the first run): the stub advances an internal **poll phase** per restaurant so the **second** cycle returns “exciting” data and surface multiple anomaly codes (cost spike, highlight signal, new deals, paid/ticketed, slot burst).

If **`EADDRINUSE`** appears on `3041`, another process (often a previous stub) is still bound. Either stop it (`lsof -nP -iTCP:3041 -sTCP:LISTEN` then `kill <pid>`) or start the stub on another port and point `SWIGGY_DINEOUT_URL` at that port.

---

## Anomaly detection

`detectAnomalies(prev, cur, venueName)` compares two **`RestaurantSnapshot`** values. Highlights are scanned with a regex for pop-up / guest-chef style language; deals and slot summaries drive inventory and ticketing signals.

| Code | Typical severity | Meaning (short) |
|------|------------------|-----------------|
| `BASELINE` | info | First snapshot only; used to seed state, not “alerted” as interesting |
| `COST_SPIKE` | warn / critical | Large jump in `costForTwo` |
| `HIGHLIGHT_SIGNAL` | warn | Highlights newly match pop-up / guest-chef patterns |
| `NEW_DEAL_TITLES` | warn | New deal titles, especially ticket / chef / night style |
| `PAID_OR_TICKETED` | critical | Paid or ticketed path appears where absent before |
| `NEAR_TERM_AVAILABILITY_BURST` | warn | Tomorrow slots jump sharply |
| `SLOTS_SELLING_FAST` | critical | Total slots drop sharply |
| … | … | Additional rules in `src/anomalies.ts` |

`deriveSignalStrength` maps these codes to **`none` / `weak` / `strong`**, which feeds **polling intervals** (hotter when signals are stronger).

```mermaid
stateDiagram-v2
  [*] --> FirstPoll: new restaurantId
  FirstPoll --> BaselineOnly: save snapshot\nBASELINE only
  BaselineOnly --> SteadyPoll: later polls
  SteadyPoll --> Interesting: diff matches rules
  Interesting --> Notify: notifyAnomalies
  Interesting --> SteadyPoll: save new snapshot
  SteadyPoll --> SteadyPoll: no diff
```

---

## Notifications

When there is at least one anomaly with **`code !== "BASELINE"`**, `notifyAnomalies` runs:

1. **Console** — formatted block
2. **Webhook** — JSON POST to `NOTIFY_WEBHOOK_URL` (if set)
3. **WhatsApp** — if `getWhatsAppConfig()` returns Meta or Twilio config

Attribution (Brave) runs for non-info anomalies unless **`--no-attribution`** is passed.

```mermaid
flowchart LR
  NA["notifyAnomalies"]
  NA --> C["console"]
  NA --> W["webhook"]
  NA --> WA["WhatsApp"]
  GW["getWhatsAppConfig"]
  GW -->|Meta| M["Graph API\noptional template"]
  GW -->|Twilio| T["Twilio REST"]
```

### WhatsApp: demo vs real alerts

| Mechanism | Command / trigger | Message content |
|-----------|-------------------|-----------------|
| **Twilio demo** | `npm run whatsapp-demo -- +<e164>` | Fixed Twilio test string (proves delivery) |
| **Production-style alerts** | Anomalies after a real or stub **diff** | `buildAlertText`: venue + bullet list of anomaly lines (+ optional attribution) |

**Twilio:** needs `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, and for alert routing **`WHATSAPP_TO`**. Set **`WHATSAPP_PROVIDER=twilio`** to skip Meta auto-detection.

**Meta:** needs `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TO`; optional template envs for business-initiated messaging outside the 24h window.

---

## Environment variables

| Variable | Required? | Purpose |
|----------|-----------|---------|
| `SWIGGY_TOKEN` | For live/stub HTTP (must be non-empty for watcher) | Bearer JWT for Dineout MCP |
| `SWIGGY_DINEOUT_URL` | No | Default `https://mcp.swiggy.com/dineout`; override for staging or local stub |
| `NOTIFY_WEBHOOK_URL` | No | POST JSON on anomaly |
| `BRAVE_SEARCH_API_KEY` | No | Chef / venue attribution hints |
| `PAPARAZZI_DATA_DIR` | No | Data root (default `./data`) |
| `PAPARAZZI_DB_PATH` | No | SQLite file (default `<data>/paparazzi.db`) |
| `PAPARAZZI_BASELINE_MS` | No | Min ms between “cold” polls (default 24h) |
| `PAPARAZZI_HOT_MS` | No | Poll interval when signal is weak (default 1h) |
| `PAPARAZZI_STRONG_MS` | No | Poll interval when signal is strong (default 15m) |
| `WHATSAPP_PROVIDER` | No | `meta` or `twilio`; omit = try Meta then Twilio |
| Twilio / Meta vars | For WhatsApp | See `.env.example` |

Copy **`.env.example`** to **`.env`** and fill values. **`.env` is gitignored.**

---

## CLI and npm scripts

| Script | Equivalent | Behavior |
|--------|------------|----------|
| `npm run dev` | `tsx src/index.ts` | Infinite watch loop (~60s sleep between cycles) |
| `npm run once` | `tsx src/index.ts --once` | Single watch cycle |
| `npm run dev -- --demo` | | Offline fixtures → print anomalies JSON, exit |
| `npm run dev -- --whatsapp-demo +9198…` | | Send Twilio WhatsApp demo message |
| `npm run whatsapp-demo` | | Same as above; recipient from arg or `WHATSAPP_TO` |
| `npm run stub:dineout` | | Start local Dineout MCP stub |
| `npm run build` | `tsc` | Emit `dist/` |
| `npm run start` | `node dist/index.js` | Run compiled output |
| `npm run lint` | `tsc --noEmit` | Typecheck only |

**Flags**

- **`--once`** — one cycle then exit (when not in `--demo` / `--whatsapp-demo` mode)
- **`--demo`** — no Swiggy; uses `demo-fixtures.ts`
- **`--whatsapp-demo [phone]`** — Twilio-only smoke test
- **`--no-attribution`** — skip Brave attribution calls

---

## Persistence

- **SQLite** (`paparazzi.db` under the data dir by default): latest **snapshot** per `restaurant_id`, plus **`venue_runtime`** (`signal_strength`, `last_poll_at`, `last_total_slot_count`).
- On first boot, legacy **`data/snapshots/*.json`** may be migrated into SQLite if the DB is empty (see `snapshot-store.ts`).

Use a dedicated **`PAPARAZZI_DATA_DIR`** (for example `./data-stub-test`) when experimenting with the stub so you do not mix stub state with production-shaped data.

---

## Polling cadence

`shouldPollVenue` uses the last **`signalStrength`** (`none` / weak / strong mapping) and **`lastPollAt`**:

- **`none`** → `PAPARAZZI_BASELINE_MS` (default 24h)
- **Weak** → `PAPARAZZI_HOT_MS` (default 1h)
- **Strong** → `PAPARAZZI_STRONG_MS` (default 15m)

After the first baseline, signals usually stay **`none`** until something interesting happens, so **local stub testing** almost always sets **`PAPARAZZI_BASELINE_MS=0`** (or a small value) to force the second `once` to poll immediately.

---

## Troubleshooting

| Symptom | Likely cause | What to do |
|---------|----------------|------------|
| `Missing SWIGGY_TOKEN` | Empty token in `.env` | Set token, or use `--demo`, or point at stub + `SWIGGY_TOKEN=stub` |
| `Dineout HTTP 401` | Expired or wrong JWT | Re-run OAuth; confirm URL matches token (prod vs staging) |
| `EADDRINUSE` on `3041` | Stub already running | Kill old PID or change `PAPARAZZI_DINEOUT_STUB_PORT` |
| WhatsApp demo fails | Twilio sandbox | Join sandbox from the handset; check `TWILIO_*` and `TWILIO_WHATSAPP_FROM` |
| No WhatsApp on real anomalies | Incomplete WhatsApp env | Ensure `getWhatsAppConfig()` returns Twilio or Meta (all required vars + `WHATSAPP_TO`) |
| Second `once` does nothing | Baseline interval | Lower `PAPARAZZI_BASELINE_MS` for testing |

---

## References

- Swiggy MCP authenticate: [https://mcp.swiggy.com/builders/docs/start/authenticate.md](https://mcp.swiggy.com/builders/docs/start/authenticate.md)
- Swiggy access / onboarding: [https://mcp.swiggy.com/access](https://mcp.swiggy.com/access)
- Dineout reference (tools): [https://mcp.swiggy.com/builders/docs/reference/dineout/index.md](https://mcp.swiggy.com/builders/docs/reference/dineout/index.md)
- Twilio WhatsApp: [https://www.twilio.com/docs/whatsapp](https://www.twilio.com/docs/whatsapp)
- Meta WhatsApp Cloud API: [https://developers.facebook.com/docs/whatsapp/cloud-api](https://developers.facebook.com/docs/whatsapp/cloud-api)

---

*This README describes the Paparazzi codebase as of the documented features: configurable Dineout URL, local MCP stub, SQLite persistence, multi-channel notifications, and CLI modes.*
