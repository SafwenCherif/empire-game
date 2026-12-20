BEGIN;

-- The original sandbox fixtures used reserved, deterministic ID prefixes.
-- App-created records use random UUIDs and are intentionally preserved.
CREATE TEMP TABLE legacy_demo_events ON COMMIT DROP AS
SELECT events.id
FROM events
WHERE events.world_id = '10000000-0000-4000-8000-000000000001'
  AND (
      events.id::text LIKE '40000000-0000-4000-8000-%'
      OR events.actor_empire_id::text LIKE '20000000-0000-4000-8000-%'
      OR events.target_empire_id::text LIKE '20000000-0000-4000-8000-%'
      OR events.id IN (
          SELECT event_territories.event_id
          FROM event_territories
          WHERE event_territories.world_id = '10000000-0000-4000-8000-000000000001'
            AND event_territories.territory_id::text LIKE '30000000-0000-4000-8000-%'
      )
  );

ALTER TABLE events DISABLE TRIGGER events_are_immutable;
ALTER TABLE event_territories DISABLE TRIGGER event_territories_are_immutable;

DELETE FROM event_territories
WHERE world_id = '10000000-0000-4000-8000-000000000001'
  AND (
      event_id IN (SELECT id FROM legacy_demo_events)
      OR territory_id::text LIKE '30000000-0000-4000-8000-%'
  );

DELETE FROM events
WHERE world_id = '10000000-0000-4000-8000-000000000001'
  AND id IN (SELECT id FROM legacy_demo_events);

ALTER TABLE event_territories ENABLE TRIGGER event_territories_are_immutable;
ALTER TABLE events ENABLE TRIGGER events_are_immutable;

UPDATE empires
SET capital_territory_id = NULL
WHERE world_id = '10000000-0000-4000-8000-000000000001'
  AND capital_territory_id::text LIKE '30000000-0000-4000-8000-%'
  AND id::text NOT LIKE '20000000-0000-4000-8000-%';

DELETE FROM empires
WHERE world_id = '10000000-0000-4000-8000-000000000001'
  AND id::text LIKE '20000000-0000-4000-8000-%';

DELETE FROM territories
WHERE world_id = '10000000-0000-4000-8000-000000000001'
  AND id::text LIKE '30000000-0000-4000-8000-%';

UPDATE worlds
SET description = 'A blank world for creating territories, empires, and history through time.'
WHERE id = '10000000-0000-4000-8000-000000000001';

COMMIT;
