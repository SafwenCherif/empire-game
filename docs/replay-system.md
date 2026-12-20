# Replay system

Replay is a view over the same state reducer used by direct year queries; it does not maintain a second set of ownership rules. The current implementation is synchronous and local to `SimulationEngine`, ready for a frontend playback controller to consume after loading one world/event payload.

## API

`replay(startYear, endYear, untilEventId?)` returns an ordered `ReplayResult`:

- one `ReplayFrame` per year, including years without events;
- each frame contains the reconstructed state for that year and that year's events;
- when `untilEventId` is supplied, the selected event is applied and replay stops immediately, even if further events share that year;
- `stoppedAtEventId` identifies the selected stop event, or is `null` for a range replay.

The event is inclusive in its stop frame. A range is bounded to 100,000 years to avoid accidental unbounded allocations. Requested years and stop-event range membership are validated.

`replayUntilTerritoryConquest(territoryId, empireId?)` finds the first matching conquest in chronological/sequence order and replays from the world start through that event. If `empireId` is provided, only conquests by that empire are considered. Missing territories/events produce a descriptive `SimulationError`.

## UI integration contract

The playback controller should load the relevant world data once, then step through frames locally. It should update the map from `frame.state`, show `frame.events` as notifications, and pause on user input without asking the server for every animation frame. A selected event or territory conquest can use the stop-event result to replay from the world's beginning and finish at the exact historical turning point.

This module does not animate maps, control playback speed, load API data, or provide alternate-timeline branching yet. Those are presentation/transport concerns built on top of the frame sequence and the canonical event log.
