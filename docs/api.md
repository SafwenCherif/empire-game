# API

## Implemented endpoints

The NestJS REST API uses `SimulationEngine` as its temporal authority. Normal mode reads/writes PostgreSQL/PostGIS; local demo mode serves the same seeded Mediterranean world from an in-memory provider so the map can run without a database.

- `GET /health` — process health; does not require PostgreSQL or authentication.
- `GET /worlds/:worldId` — world metadata, empires, GeoJSON territory geometry, ordered events, and state at `currentYear`.
- `GET /worlds/:worldId/state/:year` — deterministic reconstructed world state for an inclusive year.
- `GET /worlds/:worldId/events` — ordered event list; optional `?year=1037` filter.
- `POST /worlds/:worldId/events` — append a validated event at the world's current year.
- `POST /worlds/:worldId/advance` — advance the simulation playhead by one year; marks the world completed at its end year.

Entity/world creation, empire/territory editing, replay-specific endpoints, statistics, and history endpoints are not implemented yet. The demo seed is required for initial world reads.

## Authentication and access

World routes accept Supabase access tokens using `Authorization: Bearer <token>`. Configure `SUPABASE_URL`; the guard verifies the JWT signature from the Supabase asymmetric JWKS endpoint, issuer, `authenticated` audience, and subject. An absent token is permitted through the optional guard, but private worlds still require the authenticated subject to equal `world.owner_id`.

The configured `DEMO_WORLD_ID` (defaults to the ID in the seed) is publicly readable for local/demo use. In PostgreSQL mode, it is read-only unless `ENABLE_DEMO_WRITES=true` and the server is not running in production. In local mode (`LOCAL_DEMO_MODE=true`), `LOCAL_DEMO_WRITES=true` enables event append/year advancement in memory; these changes reset when the API process restarts. Local mode is rejected in production and only serves the seeded demo world. The API binds to `127.0.0.1` by default; set `API_HOST=0.0.0.0` only when intentionally exposing it behind an appropriately configured deployment boundary. `CORS_ORIGINS` is a comma-separated allowlist.

## Event creation body

The client submits only event intent; it cannot choose the event year, sequence, ID, or creation timestamp. Example:

```json
{
  "type": "CONQUEST",
  "title": "Roman forces conquer Sicily",
  "description": "A decisive campaign changes control of the island.",
  "actorEmpireId": "20000000-0000-4000-8000-000000000003",
  "targetEmpireId": "20000000-0000-4000-8000-000000000001",
  "territoryIds": ["30000000-0000-4000-8000-000000000002"],
  "metadata": { "result": "VICTORY" }
}
```

The API derives year from the world playhead and sequence from the event stream. PostgreSQL mode locks the world row, reconstructs and validates the current state, inserts the immutable event and affected-territory links in one transaction, then commits. Local mode applies the same domain validation and appends to its in-memory event stream. Both reject invalid ownership transitions and past/future event dates; local mutations are not durable across API restarts.

## Error behavior

- Invalid request shape/year/ownership transition: `400 Bad Request` with a domain-oriented message.
- Missing world: `404 Not Found`.
- Non-owner access or mutation: `403 Forbidden`.
- Missing database or Supabase configuration when required: `503 Service Unavailable`.
- Corrupt persisted event history: `500 Internal Server Error`; the API does not silently return a partial state.

PostgreSQL reads are currently loaded as a complete world bundle for each request. The local demo provider keeps its seeded bundle and appended events in process memory. Neither path currently implements pagination, snapshots, or repository query optimization.
