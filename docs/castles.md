# Castles (v1, Phase 1)

Medieval strongholds are shown on the map once the player zooms in.

- **Data:** `packages/domain/src/castles.ts` — a curated list of ~125 castles with tier (`CITADEL`, `FORTRESS`, `CASTLE`), approximate founding year, region and a baseline `defense` value. Positions are `[longitude, latitude]`.
- **Visibility by year:** `castlesAtYear(year)` hides castles that were not yet built (or were abandoned).
- **Ownership:** derived, not stored. `castleControl()` finds the mapped territory containing the castle and returns that territory's owner from the event-derived world state, so scrubbing the timeline moves castles between empires automatically.
- **Zoom gating:** citadels appear at zoom 4.2, fortresses at 4.9, castles at 5.6 (names appear ~0.8 zoom later). See `CASTLE_TIER_MIN_ZOOM` in `apps/web/src/features/map/world-map.tsx`.
- **Icons:** drawn on a canvas per owner colour with a light outline, created on demand through MapLibre's `styleimagemissing` event.
- **Selecting:** clicking a castle opens its details in the side panel (`selectedCastleId` in the simulator store).

## Sieges (Phase 2)

Select a castle, choose a besieging empire and press **Besiege and capture** (local demo mode).

- The castle's _control radius_ depends on its tier (`CASTLE_TIER_CONTROL_RADIUS_KM`: citadel 90 km, fortress 65 km, castle 45 km). `siegeRegion()` builds that circle; the client cuts it to real land and always keeps a 3 km patch around the castle itself.
- The captor's own land is subtracted, and enemy land inside the circle is **conquered**: the defenders' territories get a geometry revision that removes the circle (same mechanism as the border-overlap "Conquer overlapping land" choice).
- The result is one new territory, `Lands of <castle>`, recorded as a `CONQUEST` event with `metadata.siege = { castleId, castleName }` through `POST /worlds/:id/territories/conquest` (`siege: { castleId }` in the body; the API validates the id against the castle dataset and fills in the name).
- Castle ownership needs no extra storage: the castle now stands inside the captor's territory.
- Sieges are now contested (Phase 3, below).

Also fixed on the way: `normalizeGeometry` in `land-clip.ts` un-kinked polygons with holes, turning holes into separate islands. Territories carved out of the interior of another empire kept the whole area.

## Contested sieges and the siege scene (Phase 3)

"Lay siege" now plays an animated scene before anything is recorded.

- **Setup:** pick an army size (`ARMY_SIZES`: raiding party 3, field army 5, grand army 8, imperial host 12 power) and 1-6 siege engines. The engine type follows the year (`siegeEngineForYear`): battering rams before 1100, trebuchets 1100-1399, cannons from 1400, with power 1 / 1.5 / 2.2 each.
- **Resolution** (`packages/domain/src/siege.ts`, `resolveSiege`): up to 6 rounds. Each round the besiegers deal wall damage `power * 2.4 * random(0.7-1.3) / (defense / 5)`; the garrison may sally out and repair part of the wall (more likely for high-defense castles) and loses morale as the siege drags on. The castle **falls** when the wall reaches 0, **surrenders** when morale drops to 20 or below, and otherwise **holds**. The result is deterministic for a given seed, so a siege can be replayed; the seed is stored with the event.
- **Odds:** the side panel shows an estimate from 200 simulated sieges (`estimateSiegeOdds`).
- **Historical decree:** the outcome selector can force the castle to fall (`scripted: true` is recorded), for recreating known history such as 1453.
- **Scene** (`apps/web/src/features/siege/siege-scene.tsx` + `.siege-*` rules in `styles.css`): SVG castle with cracks and a breach, CSS-animated projectiles, smoke, impacts, arrows and wall shake, wall-integrity and morale bars, narration, and a result banner. Esc or "Skip to result" jumps to the end; `prefers-reduced-motion` shortens everything.
- **Recording:** a fallen or surrendered castle goes through the Phase 2 capture path with `siege.outcome`, `armySize`, `engines`, `seed` and `scripted` in the event metadata. A failed siege is recorded as a `CUSTOM` event "X fails to take Y" (`metadata.siege.outcome = 'HELD'`), using the new optional `year` field on `POST /worlds/:id/events` so it lands in the year being edited.

The outcome is computed in the browser and the server validates the shape of what it is told, not the odds. This is fine for a sandbox; a competitive mode would resolve sieges server-side.

## Scenarios and the 1500 AD timeline (Phase 4)

- The default demo world now runs **1000-1500 AD** (`apps/api/src/worlds/local-demo-world.ts`, and the PostGIS seed), so the cannon era (from 1400) is reachable.
- **Scenarios** (`apps/web/src/features/scenarios/`): a scenario is a set of empires and rough territory outlines for one year. `loadScenario()` cuts each outline to real land and around the earlier ones, then records it through the normal `POST /worlds/:id/territories/conquest` endpoint, so scenarios need no special server support. The "Scenarios" card appears in the side panel while the world is empty (local demo).
- **The Fall of Constantinople, 1453** is the first scenario: Byzantine Empire (the city and the Despotate of the Morea) against the Ottoman Empire. Loading it jumps to 1453, selects Constantinople and pre-fills an Ottoman imperial host with six cannons; you play the siege yourself.
- Founding events of scenario empires are placed in the scenario's year (a simplification: the empires did not literally begin in 1453).
- Captured land is now cut with the plain siege circle instead of its land-clipped version, so no coastal slivers of the old owner's territory survive inside the captured zone. The Constantinople castle entry is named just "Constantinople".
