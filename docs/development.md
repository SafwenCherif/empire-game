# Development

## Quick local setup (no database/cloud account)

Requirements: Node.js 20.19+ or 22.12+ and npm. From the repository root:

```sh
npm install
cp .env.local.example .env.local
```

Run each command in a separate terminal:

```sh
npm run dev:api
npm run dev:web
```

Open `http://localhost:5173`. `LOCAL_DEMO_MODE` serves the seeded Mediterranean world from an in-memory API provider; no `DATABASE_URL`, Docker, PostGIS, or Supabase account is needed. Local API writes reset when the API restarts. This mode is rejected in production. The map's public OpenStreetMap tile server requires internet access but no API key; the demo API and event data are local.

## Optional PostgreSQL/PostGIS setup

Requirements: Docker Compose and `psql` (or an equivalent client). Copy `.env.example` to `.env`, start PostGIS, then apply the schema before the seed:

```sh
cp .env.example .env
docker compose up -d db
set -a
. ./.env
set +a
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/001_initial_schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seeds/001_mediterranean_sandbox.sql
```

The API loads `.env.local` before `.env`. Without local demo mode, world routes require a working PostGIS `DATABASE_URL` and applied migration/seed. Supabase auth is optional for public demo reads and private-world auth. See [configuration.md](configuration.md) for all variables and map-provider notes.

## Run the applications

Run each command in a separate terminal:

```sh
npm run dev:api
npm run dev:web
```

The API listens on `127.0.0.1:3000` by default and has `GET /health` plus the world read/state/event/advance routes documented in [api.md](api.md). Vite serves the MapLibre map workspace on port 5173. The web app now has local year navigation, slider scrubbing, play/pause, playback speeds, and event-year markers. World/entity creation, territory editing, conquest actions, and dedicated replay modes remain future work.

## Checks

```sh
npm test
npm run typecheck
npm run lint
npm run format:check
npm run build
npm audit
```

The simulation tests are pure TypeScript and do not require PostGIS. To apply or test SQL changes, start the database and apply each numbered migration once, then run the seed if demo entities are wanted. Keep migration files immutable after they have been applied to shared databases; add a new numbered migration for later schema changes.

## Current environment note

The app tests, typecheck, lint, formatting, and production build are verified. For database-free local development, copy `.env.local.example` to `.env.local`; the checked-in workspace already has that local config. Docker/PostGIS remains optional, and this environment currently has no `psql` binary or running Docker daemon, so migration/seed execution is still pending. The local in-memory demo mode is the default recommended path until PostGIS is intentionally configured.
