# AI Session Handoff — Empire Timeline

**Purpose:** Give a new AI coding session enough verified project context to continue without repeating completed work or mistaking the current foundation for a finished MVP.

**Start here:** Read this file, then `docs/implementation-plan.md`, `docs/configuration.md`, `docs/architecture.md`, `docs/api.md`, and `docs/development.md`. Inspect the code before editing. Continue from the current milestone; do not scaffold or replace the project again.

## Product and core rule

Empire Timeline is an alternate-history/geopolitical sandbox. Users define worlds, empires, and territories, then create events and replay how control changes over time.

The core rule is **events create history**. Do not store a separate independent ownership map for every year. The simulation reconstructs a requested year from world/entity definitions and events sorted by `(year, sequence)`. An event in year N is already applied in the state for year N. Stable territory IDs persist as their owners change.

## Repository shape

This repository began empty and is now an npm-workspace TypeScript monorepo:

- `apps/web/` — React 19 + TypeScript + Vite; MapLibre renderer; Zustand UI state.
- `apps/api/` — NestJS 11 REST API; PostgreSQL driver; optional Supabase JWT verification.
- `packages/domain/` — framework-independent models and deterministic simulation/replay engine.
- `database/migrations/` — versioned SQL; current initial schema is `001_initial_schema.sql`.
- `database/seeds/` — demo seed `001_mediterranean_sandbox.sql`.
- `docs/` — architecture, API, database, simulation, replay, configuration, development, and implementation plan.

The project uses npm workspaces. The root scripts are `npm run dev:web`, `npm run dev:api`, `npm run build`, `npm run typecheck`, `npm test`, `npm run lint`, `npm run format:check`, and `npm audit`.

## Implemented and verified

### Foundation and database schema

- React/Vite, NestJS, strict TypeScript, lint/format/test configuration, `.env.example`, and a local PostgreSQL 16/PostGIS 3.4 Compose service are present.
- API liveness endpoint: `GET /health`.
- PostGIS schema contains `worlds`, `empires`, `territories`, `events`, and normalized `event_territories`.
- Territory geometry is Polygon/MultiPolygon in SRID 4326, with validity/bounds checks and a GiST index.
- Event rows and event-territory links have append-only guards. Same-world references and timeline sequence uniqueness are constrained in SQL.
- There is no independent yearly ownership table; territory ownership is represented by events.
- The SQL has **not** been run against PostGIS yet. Docker Compose configuration syntax passed, but the Docker daemon was unavailable and `psql` was absent in the implementation environment. Treat all live SQL behavior as unverified until a database is started and migration/seed are applied.

### Deterministic domain engine

`packages/domain/src/simulation.ts` exports `SimulationEngine` and `SimulationError`. It supports:

- Inclusive state reconstruction with `getWorldState(year)` and `initializeWorld()`.
- Stable chronological ordering and same-year sequence handling.
- Event validation and normal-play append validation at the current year.
- Conquest, loss/independence transfer, initial territory ownership, founding, dissolution, and capital movement rules.
- Atomic validation for multi-territory transfers.
- Year-by-year replay and stop-at-event / replay-until-first-territory-conquest.
- Territory ownership history and event-derived empire statistics/history.

State-changing split/merger events currently throw as unsupported. War/treaty/alliance/rebellion/custom events are retained and ordered but do not alter state yet. There are no checkpoints/caches.

### API persistence slice

In normal mode, the API uses `pg` and loads a full world bundle, including PostGIS GeoJSON geometry and event links, then validates/reconstructs with the domain engine. In explicit local mode (`LOCAL_DEMO_MODE=true`), `LocalDemoService` serves an equivalent seeded Mediterranean bundle from memory and does not connect to PostgreSQL. Its event appends/year advancement are validated by the same simulation engine and opt-in via `LOCAL_DEMO_WRITES=true`; local changes reset when the API restarts, and production startup rejects local mode. Implemented routes:

- `GET /health`
- `GET /worlds/:worldId`
- `GET /worlds/:worldId/state/:year`
- `GET /worlds/:worldId/events` (optional `?year=`)
- `POST /worlds/:worldId/events`
- `POST /worlds/:worldId/advance`

PostgreSQL event mutation locks the world row, derives year/sequence on the server, validates ownership/domain rules, and inserts the immutable event and territory links in one transaction. Local mode applies the same domain validation against its in-memory event stream; changes are intentionally ephemeral. Both modes support year advancement.

Supabase access-token signatures are verified via the project’s asymmetric JWKS when `SUPABASE_URL` is set. Private-world access compares the JWT subject to `world.owner_id`. No auth/cloud account is needed for local demo mode; it serves only the configured demo world. No world/entity creation endpoints exist yet.

### Web map

- `apps/web/src/services/worlds-api.ts` loads the configured demo world from the API; it validates the response envelope and shows a real error instead of substituting fake data.
- `apps/web/src/stores/simulator-store.ts` uses Zustand for the snapshot, loading/error state, selected territory/empire, local timeline cursor, playback state, and playback speed.
- `apps/web/src/features/map/world-map.tsx` uses MapLibre to render API GeoJSON with empire colors, neutral fill, hover/selection highlighting, empire focus, navigation/scale controls, and a muted OpenStreetMap raster basemap. Territory drawing is **freehand**: press and drag on the map to trace a boundary (points sampled every ~6 screen px so the shape follows coastlines), with Undo stroke / Finish shape / Cancel controls. This lets users draw arbitrary empire boundaries not limited to current 2026 country borders.
- **Sea exclusion/global claims**: when a drawn shape is finished, `apps/web/src/features/map/land-clip.ts` clips it against bundled global land boundaries (`world-atlas/land-50m.json`) using Turf.js. It is not limited to the 15 demo territories, so Hijaz/Saudi Arabia can be claimed while unowned. Interior rings are preserved through the API so water enclosed inside the outer shape remains unclaimed. Disjoint results are reduced to the largest connected land polygon.
- **Map panning on selection**: when a territory is selected and it is off-screen (e.g. right after drawing and claiming a new territory), the map flies to it so the user sees it colored. This uses `map.getBounds()` to check visibility and `map.flyTo()` to center on the territory.
- `apps/web/src/features/timeline/year-timeline.tsx` provides previous/next, start/end, a year slider, play/pause, 1×/2×/4× speeds, and clickable event-year markers.
- `apps/web/src/App.tsx` reconstructs the selected cursor year with the existing `SimulationEngine` from the single loaded world/event payload, and feeds the result to the map, statistics, details, and event list. Playback does not call the API each year or mutate persisted `world.currentYear`; visible event-feed entries jump to their event year.
- In explicit local demo mode, the selected-territory panel offers a conquest action for another active empire. It requires confirmation, only permits writes when the replay cursor matches `world.currentYear`, submits the normal event request, and reloads the event-derived snapshot so ownership/history update. This is a local demo interaction; the UI does not expose conquest in normal database mode.
- **Free-land conquest and founding**: empires can claim unowned land, and drawn territories can found new empires with a founding event followed by a claim event. Drawing is available at the selected timeline year in local demo mode; new territories are validated against the complete replay stream so historical ownership reconstructs correctly. The API validates optional interior polygon rings so land clipping can exclude enclosed sea.
- MapLibre is lazy-loaded. Its current production chunk is about 1.03 MB minified / 282 KB gzip; the initial JS chunk is about 236 KB / 74 KB gzip. `apps/web/vite.config.ts` raises Vite’s warning threshold for this known renderer chunk.
- Basemap tiles are requested directly from the public OpenStreetMap tile service; no key is needed, but internet is required and production use must follow the tile policy.

The map, local timeline controls, local-demo conquest action, and freehand territory drawing are implemented, but this is not yet a complete replay/conquest product. All 15 pre-mapped territories start unclaimed with no political fill. Players can claim drawn land for an existing empire or found an unlimited number of new empires, each with a chosen color and a first territory.

## Demo world

The seeded world ID is `10000000-0000-4000-8000-000000000001`:

- `Mediterranean Sandbox`, start 1000, end 1200, current year 1080.
- Two empires: Safwenian (red, starts with Tunisia only) and Algerian Empire (gold, starts with Algeria only).
- **15 country-shaped territories** (Morocco, Algeria, Tunisia, Libya, Egypt, Spain, France, Italy, Greece, Turkey, Cyprus, Syria, Lebanon, Israel, Palestine) with real geographic polygons from `apps/api/src/worlds/mediterranean-geometries.ts`.
- The two demo empires are founded at 1000, but every mapped territory starts neutral/unclaimed for free-land and empire-founding tests.

Territory polygons are real country boundaries (not schematic rectangles). In local demo mode, API event writes/advancement are enabled by `.env.local.example` and reset when the API restarts. The separate PostGIS demo remains read-only unless `ENABLE_DEMO_WRITES=true` in non-production. Local mode is prohibited in production. The API defaults to `127.0.0.1` binding.

## Configuration checklist

`docs/configuration.md` is the source of detail. For the working local no-database setup:

- Copy `.env.local.example` to `.env.local` (this repo already has its ignored local copy).
- `LOCAL_DEMO_MODE=true`, `LOCAL_DEMO_WRITES=true`, and blank `DATABASE_URL` serve the seeded demo without PostgreSQL or Supabase.
- API defaults to `127.0.0.1:3000`; CORS allows `http://localhost:5173`; Vite targets `http://127.0.0.1:3000` and the seeded world ID.
- Local demo data/event mutations are in memory and reset when the API restarts.
- OpenStreetMap's public tile service still needs internet; no auth/cloud account/API key is required for the API or local data.

In normal DB mode, world endpoints return HTTP 503 without `DATABASE_URL`; `/health` remains available. Compose defaults still match the documented PostGIS URL if DB work resumes later.

## Validation evidence at handoff

Latest verified checks:

- `npm test --workspace @empire/domain` — **17 passing**; `npm test --workspace @empire/api` — **21 passing**.
- `npm run typecheck` — passed for `@empire/api` and `@empire/web`.
- API smoke after reset: 15 territories, 2 empires, 4 initial events; only Tunisia (Safwenian) and Algeria (Algerian Empire) are owned. Browser test drew and claimed Hijaz as Safwenian; map source feature had owner Safwenian and fill `#D94343`.
- `.env.local.example` provides the local config; ignored `.env.local` was created for this workspace with local mode enabled and `DATABASE_URL` blank.
- Docker/`psql` are absent, and PostGIS migration/seed remain untested. This no longer blocks running the app locally.
- Zed diagnostics for timeline UI files previously reported no issues; rerun after future UI edits.

**Not verified:** applying SQL to live PostGIS; manually inspecting territory selection/conquest interactions; OSM tile availability/policy compliance. A headless browser smoke confirmed the local demo and map canvas; the old CARTO tile URL displayed an API-key-required watermark and has now been replaced by OSM raster tiles.

**Editor diagnostic discrepancy:** Zed’s diagnostics repeatedly reported `./worlds.controller.js` and `./worlds.service.js` unresolved from `apps/api/src/worlds/worlds.module.ts`. The files exist; `npm run typecheck`, `nest build`, and TypeScript NodeNext resolution succeed. Treat this as a likely editor/LSP resolution issue unless a normal compiler/build begins failing. Do not change `.js` ESM specifiers to `.ts` merely to silence the editor.

## Recommended next actions

### 1. Run and verify the local app

If setting up a fresh checkout, run `cp .env.local.example .env.local`, then start `npm run dev:api` and `npm run dev:web` in separate terminals. Open `http://localhost:5173`; verify local map tiles, territory colors, hover/click selection, slider, event markers, and playback. Use years 1036/1037/1062/1080 to check Libya transitions. OSM raster tiles require internet; the seeded data/API do not require a database, cloud account, or tile API key.

The colored-territories enhancement is complete: each territory fills with its owning empire's color (neutral gray when unclaimed), with hover/selection highlighting, empire focus, and color-matched labels and sidebar swatches. The map, sidebar, and territory list all reflect empire colors.

### 2. Verify and extend MVP interactions

Manually verify the local-demo conquest flow in the browser: choose an active attacker, confirm the action at the current simulation year, and check the event feed/map ownership update. Scrub to a historical year and confirm that recording is blocked until returning to `world.currentYear`. The action and server-side event validation are implemented; automated API tests cover event append and reconstructed ownership, but browser interaction has not been manually verified. Keep `world.currentYear` (server write playhead) distinct from the local replay cursor. Then implement replay-until-event/territory-conquest and territory/empire history UI.

### 3. PostGIS later, when desired

PostGIS SQL is still unverified. When returning to DB mode, start PostgreSQL/PostGIS, set `.env` `DATABASE_URL`, apply migration and seed, then verify the same API ownership boundaries and test SQL immutability/seed behavior. This is not required for local UI development.

### 3. World/entity creation and territory editor

Implement world, empire, and territory creation routes/forms. Add Polygon/MultiPolygon drawing and Turf.js client validation, with PostGIS validation authoritative in DB mode. Initial empire founding and territory assignment must append events, not set mutable ownership fields.

### 4. History and statistics

Add APIs/UI for territory ownership histories, empire evolution/growth graphs, and event filtering. The domain engine already derives the underlying histories/statistics; add API and UI tests before broadening event behavior.

## Out of scope for now

Do not spend time on AI-generated narrative, multiplayer/collaboration, detailed combat/economics, alternate timeline branching, monetization, or mobile apps until map + time + events + conquest + replay are validated end-to-end.
