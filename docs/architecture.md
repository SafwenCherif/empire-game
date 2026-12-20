# Architecture

## Repository status

This repository was empty at initial inspection: there was no application framework, dependency manifest, database setup, source code, or existing project configuration to preserve. The implementation therefore starts as a TypeScript monorepo, with the web client, API, shared domain logic, and database schema kept in separate, explicit boundaries.

## Runtime components

- **Web (`apps/web`)**: React + TypeScript + Vite. Map rendering, forms, timeline controls, and presentation live here. Components consume state and domain/API services; they do not own simulation rules.
- **API (`apps/api`)**: NestJS + TypeScript + REST. Controllers handle transport and authorization concerns, application services coordinate use cases, and domain rules are delegated to the shared domain package. PostgreSQL is the durable source for worlds and their ordered event logs.
- **Domain (`packages/domain`)**: framework-independent TypeScript models and deterministic event/state logic. This package is the authority for event validation, replay, and derived history and is usable by both API and browser replay code. It has no database, React, or NestJS dependency.
- **Database (`database`)**: PostgreSQL with PostGIS, versioned SQL migrations, and repeatable/demo seed data. World, empire, territory, and event records are persisted here. Event rows are the canonical record of historical changes; current ownership is derived rather than an independent historical truth.

The initial workspace uses npm workspaces and strict TypeScript. The API can start without Supabase or PostgreSQL; world routes require `DATABASE_URL`, and private-world routes require a Supabase access token verified against the configured project's asymmetric JWKS. The seeded demo world is publicly readable and read-only by default. `owner_id` remains a provider-neutral UUID and domain events contain no auth-provider claims.

## Domain and temporal model

A world has a bounded discrete year range and a starting state. Empires and territories have stable IDs and are retained even when inactive. Territory geometry is stored as PostGIS Polygon/MultiPolygon in WGS 84. An ordered, append-only event stream describes founding, initial ownership, and subsequent changes. Ownership changes are represented by typed events and their affected territory IDs, not by yearly map snapshots. The API validates an event against the reconstructed state before appending it.

For a requested year, the simulation starts with the declared initial state and applies events in deterministic `(year, sequence)` order through that year. Events in a year are inclusive at that year: an event at year N has already taken effect in `getWorldState(world, N)`. A stable insertion sequence disambiguates same-year events. Replay uses the same event reducer and can stop at a year or event. Derived empire statistics and territory histories are computed from these states/events; they are not maintained as competing sources of truth. Checkpoints/caches can be added behind the domain/repository boundary if event volume later warrants them.

Committed events are immutable. Correcting committed history will require an explicit replacement/rebuild or future branch mechanism, never a silent update to an old event. Database transactions will encompass event validation and append operations. The database schema is an integrity layer; chronological and ownership legality are application/domain invariants because they depend on prior events.

## Dependency direction

```text
apps/web  ──> packages/domain
    │                 ▲
    └── REST ──> apps/api ──> packages/domain
                         │
                         └── database (PostgreSQL/PostGIS)
```

The web client fetches one world bundle for its map and can replay a fetched event sequence locally. It does not authoritatively commit events: the API revalidates all mutations. MapLibre is the current map renderer; Turf.js belongs with the upcoming polygon editor. Geographic geometry remains data-driven and must be validated again by PostGIS. Statistics/charting are presentation of domain-derived results.

## Data boundaries

- World, empire, territory, and event IDs are UUIDs suitable for shareable URLs later.
- World ownership is an external user UUID; auth-provider-specific claims are not embedded in domain events.
- Territory geometry is GeoJSON-compatible at API boundaries and SRID 4326 in PostgreSQL.
- Event type is a stable string with structured JSON metadata and a normalized affected-territory relation, so adding event variants does not require creating a table per event type.
- World/UI state such as camera position, selected feature, and playback speed is client-side and is not written to the historical log.

## Development and operations

The workspace provides separate web/API development and type-check/test commands. `.env.example` documents local configuration; secrets remain in an untracked `.env`. Database changes are SQL migrations and are applied in order. A seeded Mediterranean sandbox supports development without authentication. Docker Compose may be used for a local PostGIS service, but the application can still be type-checked and domain-tested without a running database.

## Deliberate MVP limits

The current milestone does not implement world/entity creation, map and timeline UI, collaborative worlds, alternate-history branches, combat simulation, background jobs, or world-scale caching. API persistence and replay interfaces are structured so those can be added without making the UI authoritative for simulation behavior.
