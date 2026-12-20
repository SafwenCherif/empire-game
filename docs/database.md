# Database

## Local PostgreSQL/PostGIS

The local development service is defined in `docker-compose.yml` and uses PostgreSQL 16 with PostGIS 3.4. Copy `.env.example` to `.env`, start the database with `docker compose up -d db`, then apply migrations in numeric order. The first migration is `database/migrations/001_initial_schema.sql`; the Mediterranean seed is optional and lives in `database/seeds/001_mediterranean_sandbox.sql`.

The API now uses `pg` to read a complete world bundle and to append events/advance the playhead. It validates history with the domain engine; event append and territory links run in one transaction while holding a row lock on the world. World/entity creation and editing endpoints are not implemented yet. The SQL path has not been exercised against a live PostGIS server in this environment.

## Tables

- `worlds`: owner UUID, world metadata, year range, current playhead, and lifecycle status. The owner UUID is provider-neutral; private-world API access compares it to the verified Supabase JWT subject.
- `empires`: stable political entity IDs and presentation/profile fields. Empires are retained after dissolution; lifecycle status and founded/dissolved dates are derived from events rather than stored as a second mutable historical record.
- `territories`: stable IDs, names, and PostGIS geometry in SRID 4326. Geometry must be a valid, non-empty Polygon or MultiPolygon within longitude/latitude bounds. A GiST index supports spatial queries. Area is derived from geometry when requested; it is not independently editable data.
- `events`: immutable historical records ordered by `(world_id, year, sequence_no)`. Metadata is a JSON object; actors and targets must belong to the same world.
- `event_territories`: normalized links for events affecting one or more territories, with composite foreign keys ensuring that event, territory, and world agree.

No yearly ownership table or snapshot table is created. Ownership is reconstructed by replaying initial transfer and later political events. `worlds.current_year` is the persisted simulation playhead, not a map-state snapshot.

## Integrity and deletion

Foreign keys use restrictive deletion to avoid orphaning history. World archival is preferred over deleting a world with committed events. Database constraints protect geometry shape/validity, color format, same-world references, event sequence uniqueness, and supported status/event labels. Event and event-territory mutation triggers enforce append-only history. Initial event rows and their territory links are inserted in the same transaction.

Chronological legality and ownership transitions require reconstructed prior state, so they must be checked by the simulation/domain layer inside the event-append transaction. Database constraints alone cannot establish that a territory belonged to the declared defender at that point in time.

## Demo seed

The seed creates `Mediterranean Sandbox` (years 1000–1200, current year 1080), four empires, four schematic territories, initial founding/ownership events, and three Sicily conquests/transfers. The polygons are illustrative development shapes rather than a cartographic boundary dataset. Stable UUIDs make the seed repeatable and easy to use in tests; production worlds should provide user-created or licensed geographic data.
