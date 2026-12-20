# Castles (v1, Phase 1)

Medieval strongholds are shown on the map once the player zooms in.

- **Data:** `packages/domain/src/castles.ts` — a curated list of ~125 castles with tier (`CITADEL`, `FORTRESS`, `CASTLE`), approximate founding year, region and a baseline `defense` value. Positions are `[longitude, latitude]`.
- **Visibility by year:** `castlesAtYear(year)` hides castles that were not yet built (or were abandoned).
- **Ownership:** derived, not stored. `castleControl()` finds the mapped territory containing the castle and returns that territory's owner from the event-derived world state, so scrubbing the timeline moves castles between empires automatically.
- **Zoom gating:** citadels appear at zoom 4.2, fortresses at 4.9, castles at 5.6 (names appear ~0.8 zoom later). See `CASTLE_TIER_MIN_ZOOM` in `apps/web/src/features/map/world-map.tsx`.
- **Icons:** drawn on a canvas per owner colour with a light outline, created on demand through MapLibre's `styleimagemissing` event.
- **Selecting:** clicking a castle opens its details in the side panel (`selectedCastleId` in the simulator store).

Planned next: sieges (castle capture events and the land around a castle), siege scenes, and strategy depth.
