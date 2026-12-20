# Event system

## Source of historical truth

Committed events, not a per-year map table, are the canonical historical record. Entity IDs remain stable; territory ownership changes over time. Initial territorial assignment is represented by `TERRITORY_TRANSFER` events with `metadata.initial: true`; founding is represented by `FOUNDING`. Later changes such as conquest use the same event stream.

Each event has a world, year, per-world sequence number, event type, title/description, optional actor and target empires, structured metadata, and zero or more affected territory IDs. The event type is a stable string rather than a table discriminator, so details can evolve without making each feature require a dedicated event table. The database currently constrains it to the initial supported vocabulary, including `CUSTOM`.

## Ordering and year semantics

Events sort by `(year, sequence_no)`. Sequence numbers are unique within a world/year and provide deterministic ordering when several events occur in the same year. Events at year N are applied for a state query at N; events after N are excluded. A requested year must be within the world's configured range. Events in a year must be applied sequentially, so an earlier same-year transfer affects validation of a later same-year event.

Drawn border takeovers store `metadata.geometryRevisions`, a list of `{ territoryId, geometry }` updates on the conquest event. A `null` geometry means the defender has lost that entire territory. These revisions take effect at the event year and are replayed from the event stream, so earlier years retain the previous outline. `metadata.conqueredFromEmpireIds` records each defender whose land was reduced, allowing the simulation to count their losses even when one drawn expansion crosses several empires.

## Event lifecycle

1. The caller proposes an event for the current simulation year.
2. The application loads the relevant world, entities, and prior state.
3. The domain validator verifies references, year/order, and event-specific preconditions (for example, conquest target ownership and distinct active empires).
4. Within one database transaction, the API assigns the next sequence number, writes the immutable event, and links affected territories.
5. A subsequent state reconstruction applies that committed event through the same deterministic reducer used for replay.

The API now implements this lifecycle for event commits. It locks the world row before choosing the next sequence and reconstructing state, which serializes concurrent event writes for that world. The database triggers and restrictive foreign keys provide a second integrity layer; live database execution still needs verification against PostGIS.

## Corrections and extension

Committed history must not be silently edited or deleted. A correction will be an explicit replacement/rebuild workflow, and future alternate timelines can fork an event stream at a branch year. Current events carry extensible JSON metadata; stable common fields (year, actor, target, affected territories) remain queryable without embedding business rules in arbitrary metadata.
