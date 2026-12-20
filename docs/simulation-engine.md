# Simulation engine

## Module and API

The framework-independent reducer lives in `packages/domain/src/simulation.ts` and is exported by `@empire/domain`. Construct `SimulationEngine` with one world definition, its empire profiles, territories (including derived square-kilometre area), and the ordered event stream. The constructor copies its inputs, indexes entities, checks world membership/years/event sequences, and validates the entire history by replaying it. Invalid historical transitions fail at construction rather than yielding a plausible but incorrect map.

Primary methods:

- `initializeWorld()` — state at the world's start year, after all start-year events.
- `getWorldState(year)` — deterministic reconstruction through the requested year, inclusive.
- `applyEvent(state, event)` — validate and apply one event to an immutable-by-copy state.
- `validateEventForAppend(event)` — enforce current-year, next-sequence, and event-specific rules before a proposed append.
- `getEventsForYear(year)` — events ordered by year and sequence.
- `getEmpireStatistics(id, year)` / `getEmpireHistory(id, start, end)` — event-derived ownership and growth data.
- `getTerritoryHistory(id)` — ownership changes with the responsible event and empire.

`WorldState` contains per-territory owner IDs (including `null` for neutral/unassigned), active empire IDs, capital territory IDs, and derived per-empire territory count, area, conquest/loss event counts, and founding/dissolution years. A multi-territory event counts once as one conquest/loss. Arrays/maps are returned as copies; the reducer does not mutate the caller's input state.

## Event semantics implemented

- `FOUNDING` activates `targetEmpireId` once and records its founding year.
- `TERRITORY_TRANSFER` with `metadata.initial: true` assigns an unowned territory at `world.startYear`; subsequent transfers require the active source in `actorEmpireId` and an active destination in `targetEmpireId` (or `null` for neutral).
- `CONQUEST` requires distinct, active attacker/defender empires and every affected territory to be controlled by the defender; ownership changes atomically to the attacker.
- `LOSS` and `INDEPENDENCE` transfer affected territory from active `actorEmpireId` to active `targetEmpireId`.
- `EMPIRE_DISSOLUTION` deactivates `targetEmpireId` and makes its remaining territories neutral.
- `CAPITAL_MOVED` requires `metadata.territoryId` to be owned by the active target empire.
- War declarations/endings, treaties, alliances, rebellions, and custom events are retained and ordered but do not yet alter simulation state. Empire split/merger events are explicitly rejected until their reducer behavior is implemented; combat, diplomacy relations, and other advanced consequences are not implemented in this MVP reducer.

These rules are deliberately small and explicit. New state-changing event types must add validation, reducer behavior, and tests together; they must not silently alter UI state.

## Determinism and validation

Input order does not affect replay: events are copied and sorted by `(year, sequence)`, and duplicate IDs/sequences, unknown entities, cross-world references, invalid years, and impossible ownership changes are rejected. A year-N event is included in `getWorldState(N)`. Same-year events apply in sequence order. Multi-territory events validate every affected territory before changing any ownership.

`validateEventForAppend` is the normal-simulation guard: it requires `world.currentYear`, the next sequence number in that year, no later committed events, and valid preconditions against current state. Editing a past year is intentionally rejected; a future timeline-edit/rebuild workflow must be explicit.

The initial implementation reconstructs from the beginning on each query and stores no checkpoints. This keeps the rule path simple and deterministic; periodic cached states can later be added behind this API without changing event semantics.

## Tests

`packages/domain/src/simulation.test.ts` covers the required A→B→A→C year boundaries, repeatable state reconstruction, replay through an event, territory/empire history and statistics, invalid conquests, multi-territory atomicity, same-year sequence order, duplicate sequence rejection, and current-year append validation.
