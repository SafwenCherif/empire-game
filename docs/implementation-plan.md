# Implementation plan

The plan reflects the repository as found: it contained no existing code or dependencies. Work is staged so temporal correctness is established before building a map-heavy UI.

## Phase 0 — Project foundation (implemented)

- Established npm workspaces for `apps/web`, `apps/api`, and `packages/domain` with strict TypeScript and repeatable scripts.
- Added React/Vite and NestJS entrypoints, lint/format/type-check/test configuration, `.env.example`, and `.env.local.example`.
- Added both an optional PostgreSQL/PostGIS configuration and a no-database local demo setup.
- Workspace installation, type checks, lint, formatting, production build, and local API HTTP smoke pass. PostGIS execution is still pending, but is no longer required to run the demo UI.

## Phase 1 — Database and domain foundation (schema implemented; PostGIS execution pending)

- Added the initial PostGIS migration for worlds, empires, territories, events, and event-to-territory associations.
- Added stable identifiers, same-world references, valid WGS 84 polygon/multipolygon geometry, spatial/timeline indexes, and append-only committed event rows/territory links.
- Seeded a Mediterranean sandbox with stable entities, initial ownership, and later territorial changes.
- Documented the schema and event lifecycle. No yearly map snapshots or mutable ownership source of truth are stored.
- SQL has not been applied against a live PostGIS instance: `psql` is absent and the Docker daemon is unavailable. This does not block local demo mode.

## Phase 2 — Deterministic simulation and API persistence (domain/API implemented; PostGIS execution pending)

- Implemented pure world-state reconstruction, ordered event application, validation, replay, territory history, and empire history/statistics in `packages/domain`.
- Connected PostgreSQL-backed world/state/event reads, owner checks, event append, and year advancement in the API. Event commits lock the world row, validate through the domain engine, and append event plus territory links in one transaction.
- Added `LocalDemoService`, an explicit local-only in-memory API data provider initialized from the Mediterranean demo fixture. It supports reads, validated event append, and year advancement without opening a database connection; changes reset at API restart and production startup rejects the mode.
- Added Supabase JWKS token verification for private-world ownership, public demo access, and separate write guards for database and local demo modes.
- Domain and API tests cover inclusive year semantics, same-year ordering, conquest/loss/reconquest, invalid transitions, replay, deterministic reconstruction, transactional commit/rollback, owner rejection, and local-mode behavior. All 24 tests pass.
- Live PostGIS execution remains unverified because Docker/psql are unavailable. Complete that integration check before depending on the SQL path in deployment; use local demo mode for UI development meanwhile.

## Phase 3 — Map (initial view implemented)

- Added a MapLibre view driven by API GeoJSON and reconstructed ownership state, with pan/zoom, empire coloring, territory hover/selection, empire focus, and a details panel.
- Added Zustand client state and explicit loading/API/database error states; no territory data is hardcoded in the React view.
- Headless Chromium verified the local API-powered demo, MapLibre canvas, and timeline DOM. Manual browser inspection/interactions and OSM tile policy/availability still need checking.
- Remaining: territory drawing/editing and Turf.js/PostGIS geometry validation are part of Phase 4.

## Phase 4 — World creation

- Add world/empire/territory creation flows, initial ownership events, polygon drawing, and starting-map confirmation.

## Phase 5 — Timeline (initial controls implemented)

- Added previous/next year, jump-to-start/end, a year slider, play/pause, 1×/2×/4× speed, and clickable event-year markers in `apps/web/src/features/timeline/year-timeline.tsx`.
- Zustand holds a separate local playback cursor. The loaded world/event payload is reused and `SimulationEngine.getWorldState(year)` reconstructs the map and statistics at each cursor year; playback does not call the API per frame or change the persisted `world.currentYear`.
- Recent history is limited to events at or before the cursor, and selecting a visible event jumps to its year.
- Remaining: explicit replay modes/stopping at a selected event or conquest and replay UI. Headless rendering of the local timeline passed; manual playback/hover/click and conquest interaction verification remains. OSM basemap tiles still require internet.

## Phase 6 — Conquest (local-demo interaction implemented; manual UI verification pending)

- Added a selected-territory local-demo action with an active attacking-empire selector, confirmation/cancel flow, and a guard that only permits recording when the local replay cursor matches the server's current year.
- The action submits the normal conquest event request; the API derives the event year/sequence and the domain engine authoritatively validates ownership transitions. On success, the web client reloads the world/event snapshot so ownership, event history, and derived statistics update from the event stream.
- API/domain tests cover valid and invalid event append and reconstructed ownership. Manual browser verification of selection, confirmation, year guard, and map update remains outstanding. The UI action is intentionally limited to explicit local demo mode.

## Phase 7 — Replay

- The domain engine already exposes deterministic replay frames and replay-until-event/territory-conquest helpers; the web UI does not yet offer these as dedicated replay actions.
- Add replay of a full range, from a chosen year, through an event/conquest, and filtered to an empire or territory. Reuse the loaded event/state data rather than fetching per frame.

## Phase 8 — History and statistics

- Add event feed/filtering, territory ownership histories, empire evolution, derived growth statistics, and charts.

## Phase 9 — Polish

- Improve loading/error/empty states, map transitions, accessibility, responsive layouts, keyboard controls, and performance based on measured needs.

## Validation gates

Each phase gets focused tests/type checks/lint/build before moving on. The simulation gate is the most important: for the same initial state and ordered event stream, every requested year must reconstruct identically. Database-backed checks are run when PostGIS is available; pure domain tests remain runnable without it. Any check that cannot run in the current environment is reported rather than represented as passing.
