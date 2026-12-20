# Empire Timeline

An event-driven world-building sandbox: players define a world and its territories, create historical events, and replay how ownership changes over time.

## Quick local demo (no Docker, database, or cloud account)

Requirements: Node.js 20.19+ (or 22.12+) with npm.

```sh
npm install
cp .env.local.example .env.local
```

Start the apps in separate terminals:

```sh
npm run dev:api
npm run dev:web
```

Open `http://localhost:5173`. The API serves the seeded Mediterranean world from an explicitly local in-memory provider; timeline playback and map rendering use the normal domain engine/API path. Demo API mutations are in memory and reset when the API restarts; the web app also starts every page load from a blank world (set `VITE_FRESH_START=false` in `.env.local` to keep data across refreshes). The map uses the public OpenStreetMap raster tile service, so map background tiles still need internet but no API key; the territory/event data and API are local.

## Optional PostgreSQL/PostGIS mode

For database-backed development, copy `.env.example` to `.env`, start the Compose PostGIS service, then apply the schema and demo seed:

```sh
docker compose up -d db
set -a
. ./.env
set +a
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/001_initial_schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seeds/001_mediterranean_sandbox.sql
```

The API health endpoint is `http://127.0.0.1:3000/health`; routes are described in [docs/api.md](docs/api.md). Vite serves the web client at `http://localhost:5173`.

## Workspace commands

- `npm run build` — build all workspaces
- `npm run typecheck` — strict TypeScript checks
- `npm test` — run workspace tests
- `npm run lint` — ESLint
- `npm run format:check` — Prettier formatting check

Database migration and seed SQL are repeatable only where explicitly made idempotent; apply migrations once, in numeric order. See [database documentation](docs/database.md), [configuration](docs/configuration.md), [API documentation](docs/api.md), and [architecture](docs/architecture.md).
