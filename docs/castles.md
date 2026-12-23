# Castles (v1, Phase 1)

Medieval strongholds are shown on the map once the player zooms in.

- **Data:** `packages/domain/src/castles.ts` — a curated list of ~125 castles with tier (`CITADEL`, `FORTRESS`, `CASTLE`), approximate founding year, region and a baseline `defense` value. Positions are `[longitude, latitude]`.
- **Visibility by year:** `castlesAtYear(year)` hides castles that were not yet built (or were abandoned).
- **Ownership:** derived, not stored. `castleControl()` finds the mapped territory containing the castle and returns that territory's owner from the event-derived world state, so scrubbing the timeline moves castles between empires automatically.
- **Zoom gating:** citadels appear at zoom 4.2, fortresses at 4.9, castles at 5.6 (names appear ~0.8 zoom later). See `CASTLE_TIER_MIN_ZOOM` in `apps/web/src/features/map/world-map.tsx`.
- **Icons:** drawn on a canvas per owner colour with a light outline, created on demand through MapLibre's `styleimagemissing` event.
- **Selecting:** clicking a castle opens its details in the side panel (`selectedCastleId` in the simulator store).

## Sieges

Select a castle, choose a besieging empire, size its army (soldiers and cannons) and press **Lay siege** (local demo mode). Cannons exist in every year of the timeline.

- The army is raised from the empire's economy (see `docs/war.md`): the cost, the supplies it carries and the **condition** of the troops come from `assessMobilization`, with distance measured from the empire's capital to the castle.
- **Turn-based siege** (`packages/domain/src/siege.ts`): each turn is about a week. Cannons do not win a siege on their own. A castle's **food, water and health** (soldiers and townsfolk), the **weather** and **season**, and the besiegers' **supplies and army health** all decide it. The besieger chooses **Bombard** (cannons batter the wall; wet powder in rain and storms halves the fire), **Tighten the siege** (cut foragers, wells and aqueducts so food and water run out much faster), **Storm the walls** (odds depend on the breach, both armies' fitness and morale), **Hold & prepare** (rest, resupply powder, restore morale), **Call reinforcements** or **Withdraw**. Nothing advances until you act, so you can pause and plan; "Let the siege run" hands the weeks to the besieging staff and can be paused again.
- **Water, food and health inside:** each castle has its own wells and stores (a hill fort with a deep well outlasts a dry rock). Rain refills cisterns; heat drinks them; snow stretches food. When water or food runs out health collapses, men and townsfolk die and morale falls; sickness spreads through the crowded town. A garrison that is starving, sick or has lost many civilians raises the white flag to save lives.
- **Weather and health outside:** rain, storms, snow and heat wear the besiegers' health down, snow eats supplies faster, and camp fever strikes an unhealthy army. Long sieges run into the campaign season.
- **Open battle:** the garrison can **challenge the besiegers to a battle in the open field**. If the besieger accepts, both armies (the besiegers with their cannons and kings, the garrison with its wall guns) fight the normal real-time battle scene. If the garrison loses, the castle is taken; if it wins, the siege is broken; a draw leaves both weakened and the siege goes on (`applyFieldBattle`).
- **Reinforcements:** call extra armies from the besieger or its allies, choosing soldiers and cannons per column. Each column is assessed against its own empire's economy and arrives after a delay that grows with distance (`reinforcementDelay`), adding men, guns, morale and a little supply.
- **The garrison** (AI by default, or take command of it): hold the walls, repair, sally out, call a relief army, or **raise the white flag**. The besieger can accept (`PEACE`: the castle changes hands, every life is spared) or refuse. Garrison food and besieger supplies run down weekly; famine or an empty larder breaks either side.
- **Outcomes:** `FALLEN` (stormed), `SURRENDERED` (the garrison breaks), `PEACE` (white flag accepted) or `HELD` (besieger withdraws or collapses). "Overrule fate" decrees the castle falls or holds (`scripted`).
- **Recording:** a taken castle goes through the territory API as a `CONQUEST` with `metadata.siege` (castle, outcome, soldiers, cannons, weeks, reinforcements, seed) and `metadata.economyDeltas`. A failed siege is a `CUSTOM` event. In both cases the campaign's gold, rations, dead and lost guns are deducted from each empire's economy, and the holder loses its garrison's dead.
- **Captured land:** the captor takes the castle plus the land within `CASTLE_TIER_CONTROL_RADIUS_KM` (citadel 90 km, fortress 65 km, castle 45 km) cut to real land; enemy land in that circle is conquered. `normalizeGeometry` keeps polygon holes intact.
- **Scene** (`apps/web/src/features/siege/siege-view.ts`): a 3D view of the whole siege: the castle and the town inside it, the battery, regiments, riders and the camp. The number of men, guns and townsfolk follows the siege, the fallen stay on the field, and the wall loses and regains real stones. The siege works creep closer each week behind mantlets and trenches; a battering ram and siege towers are built and roll to the wall in a storm. Archers, the guns on the walls and fires inside follow the state of the siege.
  - **Each week is staged** as a few shots: the battery firing and the shot striking, ladders and the fight for the breach, riders closing the roads, a sally against the guns, masons at work, a relief column, the gates opening. "Skip this week" cuts it short; "Short scenes" and "No scenes" change the pace for good.
  - **Camera:** drag to turn, wheel to zoom, or jump to the field, guns, wall, town or camp. With "Follow action" off, your view stays put and the action plays in the close-up window.
  - **Time and weather:** a day passes in under a minute (nights faster) and each week moves it on, with sun, moon, lit windows, rain, storms with lightning, and settling snow. `prefers-reduced-motion` starts with scenes off.

## Scenarios and the 1500 AD timeline

- The default demo world runs **1000-1500 AD**.
- **Scenarios** (`apps/web/src/features/scenarios/`): a scenario is a set of empires (each with an economy) and rough territory outlines for one year. `loadScenario()` cuts each outline to real land and around the earlier ones, records it through the normal conquest endpoint, then sets each empire's economy. The "Scenarios" card appears while the world is empty.
- **The Fall of Constantinople, 1453** starts the Ottomans (rich, 60 cannons) against the Byzantines (poor, 14 cannons); loading it selects Constantinople with an Ottoman 80k army and 30 cannons suggested.

## Fresh start

Local demo worlds start blank on every page load: the web app calls `POST /worlds/:id/reset`, which removes every empire, territory and event. Set `VITE_FRESH_START=false` to keep data across refreshes (it is still cleared when the API restarts).

## Instant options

Every simulation has an instant alternative: **Capture instantly** for a castle, **Create and conquer land** for drawn land, **Resolve instantly** in the war room (the AI commands both armies and you see the result), and the plain "Prepare conquest" for a territory.

## In a campaign

Castles belong to an empire of their own and are part of the saved world. A siege
takes its garrison, food, wall and relief from that world (`SiegeSetup.garrison`)
and writes the result back every week, see [campaign.md](campaign.md).
