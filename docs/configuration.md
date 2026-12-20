# Configuration

## Run without a database (recommended for quick local development)

Copy `.env.local.example` to `.env.local` and run the API and web app. The seeded Mediterranean demo is served by a local in-memory provider, so neither PostgreSQL/PostGIS nor cloud credentials are needed. Local demo event writes and API year advancement are allowed with this config, but reset when the API process restarts. The mode is explicitly local-only and refuses to start if `NODE_ENV=production`.

`LOCAL_DEMO_MODE=true` selects the local provider; `LOCAL_DEMO_WRITES=true` enables its in-memory mutations. `DATABASE_URL=` prevents the unused PostgreSQL pool from being created. The API reads `.env.local` before `.env`; Vite loads root `.env.local` for its `VITE_` values.

## Optional PostgreSQL/PostGIS mode

The checked-in local values are intended to match `docker-compose.yml`:

- database: `empire`
- user/password: `empire` / `empire`
- host/port: `localhost:5432`
- connection string: `postgresql://empire:empire@localhost:5432/empire`

The API reads `DATABASE_URL` from the repository-root `.env`. If you use a different PostgreSQL/PostGIS instance, update that value to match its host, port, database, username, password, and SSL requirements. The API can start without a database, but world endpoints intentionally return `503` until `DATABASE_URL` is configured and migrations/seed have been applied. `/health` does not check database readiness.

Apply `database/migrations/001_initial_schema.sql` before `database/seeds/001_mediterranean_sandbox.sql`. If Docker reports a port conflict, either stop the service already using 5432 or change the published port in `docker-compose.yml` and use that same host port in `DATABASE_URL`.

## API settings

| Variable             | Default                                | Purpose                                                                                                 |
| -------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `API_HOST`           | `127.0.0.1`                            | Bind address; use `0.0.0.0` only when intentionally exposing the API behind a deployment boundary.      |
| `API_PORT`           | `3000`                                 | NestJS listener port.                                                                                   |
| `CORS_ORIGINS`       | `http://localhost:5173`                | Comma-separated browser origin allowlist.                                                               |
| `SUPABASE_URL`       | unset                                  | Enables Supabase asymmetric-JWKS access-token verification for private worlds.                          |
| `LOCAL_DEMO_MODE`    | `false`                                | Serves the seeded in-memory demo instead of PostgreSQL when explicitly enabled. Local development only. |
| `LOCAL_DEMO_WRITES`  | `false`                                | Allows in-memory demo event writes/year advancement; changes reset when the API restarts.               |
| `DEMO_WORLD_ID`      | `10000000-0000-4000-8000-000000000001` | Seeded public read-only demo world ID.                                                                  |
| `ENABLE_DEMO_WRITES` | `false`                                | Optional local-only demo mutation switch; ignored in production. Keep disabled on exposed servers.      |

The public demo can be read without Supabase. Private worlds require a verified Supabase bearer token whose subject matches the world owner UUID. The current API does not implement world creation, so private-world owner IDs must come from an authenticated user when creation support is added.

## Web settings

The Vite app reads the repository-root `.env` through its `envDir` setting:

| Variable               | Default                                | Purpose                                       |
| ---------------------- | -------------------------------------- | --------------------------------------------- |
| `VITE_API_BASE_URL`    | `http://127.0.0.1:3000`                | API origin used by the web client.            |
| `VITE_DEMO_WORLD_ID`   | `10000000-0000-4000-8000-000000000001` | World loaded by the initial simulator screen. |
| `VITE_LOCAL_DEMO_MODE` | `false`                                | Labels the UI as local in-memory demo mode.   |

Only `VITE_` variables are exposed to browser code. Do not place `DATABASE_URL`, Supabase service-role keys, or other secrets in a `VITE_` variable. A Supabase public project URL is not a secret, but is not currently needed for the read-only demo.

## Basemap provider and network

The MapLibre view requests raster tiles directly from `tile.openstreetmap.org` and attributes © OpenStreetMap contributors. No API key/account is needed, but the browser requires internet access and sends requests to the public OSM tile service. Follow the tile usage policy; this public endpoint is for light development/demo traffic, not bulk/offline or high-volume production use. For production, choose a provider whose terms fit the application or self-host tiles, then update the source URL and attribution in `apps/web/src/features/map/world-map.tsx`.
