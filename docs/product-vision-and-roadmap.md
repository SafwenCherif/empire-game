# Product Vision and Roadmap — Empire Timeline

## Product in one sentence

Build a lightweight, approachable nation-and-territory strategy sandbox inspired by the simple map gameplay of DummyNation, with a strong historical timeline that lets players watch empires evolve, inspect turning points, and understand how the map changed.

The timeline is not an accessory: it is the product's distinguishing feature. Players should be able to move through history, see territorial ownership and empire strength at each point in time, and replay events at a pace they choose.

## Current state

### What is already in the project

- A React/Vite web client, NestJS API, shared TypeScript domain package, and optional PostgreSQL/PostGIS setup.
- A working local demo of the Mediterranean Sandbox, with an API, four empires, territories, and an event history.
- A deterministic simulation that reconstructs a year's world state from the ordered event history. Events are the source of truth for ownership; the project does not store a separate mutable ownership map for every year.
- A MapLibre map with an OpenStreetMap basemap, territory labels, selection/details UI, and timeline controls.
- Timeline scrubbing/playback and a recent-history panel. The visible year can be replayed locally from the loaded event history.
- A local-demo conquest/drawing workflow that can append an event and update the displayed world.

### Latest test and user feedback

The prior browser check initially timed out waiting for territory labels. That issue was fixed by removing an overly restrictive map-style-loaded check before DOM labels were added. The web production build passed after that change, and the check detected all four initial territory labels.

The automated browser check later timed out while trying to select Rome with a synthetic map click. The user manually tested the app and reported that it worked. The latest screenshot shows the map, timeline, territory selection/details, and a newly recorded conquest of **jozor** by the Roman Empire at 1080 AD; the mapped territory count is now five.

The user's remaining observations are important product issues, not resolved work:

1. **Territories do not appear colored by their owning empires.** The map needs a clear, visible fill for every territory, with a useful distinction between the normal, hovered, and selected states. The basemap should not visually overwhelm the political map.
2. **Drawing a territory using individual points feels poor.** The geometry workflow needs to feel deliberate, predictable, and forgiving rather than like a rough sequence of clicks.
3. **The conquest flow asks for too much bookkeeping.** Players should not have to choose both a defender and an attacker. They should choose the empire they want to play, enter a conquest action, and select or draw the territory targets. The current owner/defender should be determined from the selected year’s world state wherever possible.

The screenshot is a useful visual baseline for future work. It shows the current layout and a successful user-tested action, but it also shows the missing/unclear territory coloring and rough geometry experience.

## Product principles

1. **History is canonical.** Record world changes as ordered events and reconstruct the world at any year. Do not introduce an independent yearly ownership source of truth.
2. **The map communicates ownership first.** Political regions and their owners must be readable before decorative geography, labels, or controls.
3. **The player chooses intent, not database details.** Ask who they want to play as; derive affected owners and event details from the current simulation state.
4. **Keep the game lightweight.** Focus on readable maps, understandable actions, and fast replay. Avoid simulating every detail of a full grand-strategy game.
5. **Timeline changes must be inspectable.** A player should be able to see not only the result at a year, but the events and territorial changes that produced it.
6. **Validate geometry and actions before committing.** Drawing should prevent invalid shapes, and the domain/API should remain authoritative about ownership and event validity.

## Recommended conquest interaction

The intended interaction should be centered on the selected/playable empire:

1. The player selects an empire to control (or uses the currently active empire).
2. The player chooses **Conquer**.
3. The map enters a clear targeting mode. The player selects one or more existing territories and/or draws a target region, depending on the supported game rule.
4. The UI identifies the targets and previews their current ownership and the expected result. It does not ask the player to manually name the defender.
5. The player confirms once. The app derives the current owner of existing territories from the selected simulation year and records a properly ordered event. If a newly drawn polygon represents a new territory rather than an existing one, the UI should explain that distinction and apply the selected empire as its initial owner.
6. On success, the map, details, history, statistics, and timeline state update from the event-derived world state.

**Important design distinction:** conquering an existing territory and creating a new territory are different actions in the historical model. The interface should make the target model explicit rather than silently treating an arbitrary drawn shape as both a new territory and an existing defender's territory. The product can support both, but the event semantics and resulting history must be clear.

## Roadmap

### Priority 1 — Make the map legible and trustworthy

- Ensure owned territories visibly use their empire colors, with enough opacity and contrast against the basemap.
- Verify fill rendering separately from marker labels; labels alone are not evidence that political areas are visible.
- Establish clear visual states for owned, neutral, hovered, selected, focused, and currently targeted territories.
- Reduce basemap contrast/saturation beneath political fills and keep labels readable without obscuring small territories.
- Confirm map clicks, hover, pan, zoom, and selection work at common screen sizes and after timeline scrubbing.
- Add browser-level coverage for rendered territory fill and selection, in addition to DOM checks for labels.

**Done when:** the owner and boundaries of each territory are immediately understandable, and selecting a territory clearly highlights it without hiding its empire color.

### Priority 2 — Redesign territory drawing

- Replace the current click-points-only feel with a guided polygon editor: visible vertices, live preview, clear first/last-point behavior, and obvious finish/cancel controls.
- Add undo-last-point and restart-drawing controls; provide Escape to cancel and keyboard-accessible controls.
- Prevent or explain self-intersections, too few points, duplicate points, invalid coordinate ranges, and implausibly small polygons.
- Let players review the resulting shape before saving; make it easy to retry or adjust points.
- Consider vertex dragging, snapping, and optional drawing assistance after the simpler editor is reliable.
- Decide and clearly label whether drawing creates a new territory or defines a target region for a conquest.

**Done when:** a player can create a reasonable polygon without guessing how to close it, can recover from a misplaced point, and can review the shape before it changes the world.

### Priority 3 — Simplify conquest around the chosen empire

- Add a clear active/player empire selector, or keep the chosen empire persistently visible and editable.
- Make **Conquer** a single map mode rather than a form asking separately for attacker and defender.
- Allow selecting multiple existing target territories; derive each defender from the current reconstructed state.
- Preview the target list, current owners, and resulting owners before confirmation.
- Define behavior for neutral land, already-owned land, inactive/dissolved empires, and targets outside the playable world.
- Keep the historical cursor separate from the live event-commit year. Explain when an action cannot be committed because the player is viewing an earlier year.
- Preserve the event log as the source of truth, including actor empire, affected territories, year, and deterministic sequence.

**Done when:** players express an intention (which empire and which targets) without manually supplying facts already present in the world state.

### Priority 4 — Make the timeline the central play experience

- Make play/pause, speed, current year, start/end, and event markers easy to understand and operate.
- Show clear map transitions when ownership changes during playback, while avoiding disorienting animation.
- Add optional pause-on-event and pause-on-conquest behavior; show a concise event notification when the map changes.
- Add replay presets: play the full history, start from a chosen year, stop at a selected event, or stop at the first conquest of a selected territory.
- Make event markers clickable and show event titles/types without requiring the player to hunt in the history panel.
- Add keyboard shortcuts and ensure slider/playback controls are accessible.
- Make scrubbing and playback deterministic and local; avoid requesting the API for every displayed year.

**Done when:** a new player can start playback, understand why the map changes, pause on an important moment, and return to a chosen year reliably.

### Priority 5 — Show how empires evolve

- Add empire summaries at the selected year: territory count, total area, and change since a comparison year.
- Add simple time-series charts for territory count/area and ownership changes.
- Add territory ownership history: who owned it, when it changed, and which event caused the change.
- Add empire growth/decline summaries and a compact leaderboard for the selected year.
- Allow filtering the history by empire, territory, event type, or year range.
- Make each statistic traceable back to the events that produced it.

**Done when:** timeline replay answers both “what did the map look like?” and “how did this empire get here?”.

### Priority 6 — Make the sandbox reusable

- Add world setup for name, date range, empires, colors, and initial territories.
- Support creating, renaming, and retiring entities through explicit history-aware rules.
- Offer a polished starter scenario and a blank-world path.
- Add scenario reset, duplicate, and export/import options when persistence is ready.
- Keep local demo behavior clearly distinguished from durable database-backed worlds.

### Later, after the core loop is strong

- More historical event types: rebellion, independence, treaty, alliance, dissolution, split, merger, and capital changes, each with defined simulation behavior.
- Optional goals/objectives, milestones, achievements, and “what if?” challenges.
- Alternate-history branches that fork from a chosen year while preserving the original event history.
- Shareable scenarios, saved replays, and compact playback links.
- More map styles, offline/hosted tile options, and better geographic data.
- Localization, responsive mobile/tablet layouts, and additional accessibility improvements.
- Optional lightweight diplomacy/economy systems only if they reinforce the map-and-timeline loop rather than distract from it.

## Suggested milestone order

1. **Visual correctness:** territory fills, ownership colors, selection and hover states.
2. **Map interaction quality:** reliable map hit-testing and a better geometry editor.
3. **Player intent:** select an empire once, then conquer targets without manually choosing defenders.
4. **Historical feedback:** event notifications, ownership history, and clearer timeline replay.
5. **Empire evolution:** area/count charts and comparison between years.
6. **Scenario creation and persistence:** reusable worlds beyond the local demo.
7. **Optional gameplay depth:** additional event types, branching, and challenges.

Keep each milestone small enough to test manually and with focused tests before expanding the rules.

## Constraints and known caveats

- The local demo runs with in-memory data; demo mutations reset when the API process restarts.
- OpenStreetMap raster tiles require an internet connection. The project should continue to keep map ownership and event data independent from tile availability.
- The seeded territories are schematic examples, not authoritative borders.
- The existing timeline cursor is a local replay view. Committing a new event is constrained by the world's current/live year; preserve this distinction.
- PostgreSQL/PostGIS setup exists but its migration/seed path has not yet been verified against a running database, according to the existing handoff notes.
- The full automated browser smoke did not complete its synthetic map-click stage in the previous session. Manual testing by the user succeeded; keep investigating automated hit-testing separately from the reported product issue of invisible/unclear fills.

## Project context for the next session

Before implementing a roadmap item, read `docs/ai-handoff.md`, `docs/architecture.md`, `docs/implementation-plan.md`, and `docs/event-system.md`. Inspect the current map, app, store, and domain code before changing behavior. Preserve the core event-derived simulation model. Start with **Priority 1: visible territory ownership colors**, since the user has directly reported that territories do not look colored by their empires.
