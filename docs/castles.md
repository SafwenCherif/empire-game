# Castles (v1, Phase 1)

Medieval strongholds are shown on the map once the player zooms in.

- **Data:** `packages/domain/src/castles.ts` — a curated list of ~125 castles with tier (`CITADEL`, `FORTRESS`, `CASTLE`), approximate founding year, region and a baseline `defense` value. Positions are `[longitude, latitude]`.
- **Visibility by year:** `castlesAtYear(year)` hides castles that were not yet built (or were abandoned).
- **Ownership:** derived, not stored. `castleControl()` finds the mapped territory containing the castle and returns that territory's owner from the event-derived world state, so scrubbing the timeline moves castles between empires automatically.
- **Zoom gating:** citadels appear at zoom 4.2, fortresses at 4.9, castles at 5.6 (names appear ~0.8 zoom later). See `CASTLE_TIER_MIN_ZOOM` in `apps/web/src/features/map/world-map.tsx`.
- **Icons:** drawn on a canvas per owner colour with a light outline, created on demand through MapLibre's `styleimagemissing` event.
- **Selecting:** clicking a castle opens its details in the side panel (`selectedCastleId` in the simulator store).

Planned next: sieges (castle capture events and the land around a castle), siege scenes, and strategy depth.

## Sieges (Phase 2)

Select a castle, choose a besieging empire and press **Besiege and capture** (local demo mode).

- The castle's _control radius_ depends on its tier (`CASTLE_TIER_CONTROL_RADIUS_KM`: citadel 90 km, fortress 65 km, castle 45 km). `siegeRegion()` builds that circle; the client cuts it to real land and always keeps a 3 km patch around the castle itself.
- The captor's own land is subtracted, and enemy land inside the circle is **conquered**: the defenders' territories get a geometry revision that removes the circle (same mechanism as the border-overlap "Conquer overlapping land" choice).
- The result is one new territory, `Lands of <castle>`, recorded as a `CONQUEST` event with `metadata.siege = { castleId, castleName }` through `POST /worlds/:id/territories/conquest` (`siege: { castleId }` in the body; the API validates the id against the castle dataset and fills in the name).
- Castle ownership needs no extra storage: the castle now stands inside the captor's territory.
- Sieges currently always succeed; the contest (attacker strength vs. castle defense) and siege scenes come in Phase 3.

Also fixed on the way: `normalizeGeometry` in `land-clip.ts` un-kinked polygons with holes, turning holes into separate islands. Territories carved out of the interior of another empire kept the whole area.
