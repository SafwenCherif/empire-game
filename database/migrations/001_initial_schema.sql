BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE worlds (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL,
    name text NOT NULL CHECK (length(btrim(name)) > 0),
    description text NOT NULL DEFAULT '',
    start_year integer NOT NULL,
    current_year integer NOT NULL,
    end_year integer NOT NULL,
    status text NOT NULL DEFAULT 'DRAFT'
        CHECK (status IN ('DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED')),
    thumbnail_url text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (start_year <= current_year AND current_year <= end_year)
);

CREATE INDEX worlds_owner_id_idx ON worlds (owner_id);

CREATE TABLE empires (
    id uuid PRIMARY KEY,
    world_id uuid NOT NULL REFERENCES worlds (id) ON DELETE RESTRICT,
    name text NOT NULL CHECK (length(btrim(name)) > 0),
    short_name text,
    color text NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    flag_url text,
    capital_territory_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, world_id),
    UNIQUE (world_id, name)
);

CREATE INDEX empires_world_id_idx ON empires (world_id);

CREATE TABLE territories (
    id uuid PRIMARY KEY,
    world_id uuid NOT NULL REFERENCES worlds (id) ON DELETE RESTRICT,
    name text NOT NULL CHECK (length(btrim(name)) > 0),
    geom geometry(Geometry, 4326) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, world_id),
    UNIQUE (world_id, name),
    CHECK (GeometryType(geom) IN ('POLYGON', 'MULTIPOLYGON')),
    CHECK (NOT ST_IsEmpty(geom)),
    CHECK (ST_IsValid(geom)),
    CHECK (
        ST_XMin(Box3D(geom)) >= -180 AND ST_XMax(Box3D(geom)) <= 180
        AND ST_YMin(Box3D(geom)) >= -90 AND ST_YMax(Box3D(geom)) <= 90
    )
);

CREATE INDEX territories_world_id_idx ON territories (world_id);
CREATE INDEX territories_geom_gix ON territories USING GIST (geom);

ALTER TABLE empires
    ADD CONSTRAINT empires_capital_territory_world_fk
    FOREIGN KEY (capital_territory_id, world_id)
    REFERENCES territories (id, world_id)
    ON DELETE RESTRICT;

CREATE TABLE events (
    id uuid PRIMARY KEY,
    world_id uuid NOT NULL REFERENCES worlds (id) ON DELETE RESTRICT,
    year integer NOT NULL,
    sequence_no integer NOT NULL CHECK (sequence_no > 0),
    event_type text NOT NULL CHECK (event_type IN (
        'FOUNDING', 'CONQUEST', 'LOSS', 'WAR_DECLARED', 'WAR_ENDED',
        'TREATY', 'ALLIANCE', 'REBELLION', 'INDEPENDENCE', 'EMPIRE_SPLIT',
        'EMPIRE_MERGER', 'EMPIRE_DISSOLUTION', 'TERRITORY_TRANSFER',
        'CAPITAL_MOVED', 'CUSTOM'
    )),
    title text NOT NULL CHECK (length(btrim(title)) > 0),
    description text,
    actor_empire_id uuid,
    target_empire_id uuid,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(metadata) = 'object'),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    UNIQUE (world_id, year, sequence_no),
    UNIQUE (id, world_id),
    FOREIGN KEY (actor_empire_id, world_id)
        REFERENCES empires (id, world_id) ON DELETE RESTRICT,
    FOREIGN KEY (target_empire_id, world_id)
        REFERENCES empires (id, world_id) ON DELETE RESTRICT
);

CREATE INDEX events_world_timeline_idx ON events (world_id, year, sequence_no);
CREATE INDEX events_actor_empire_idx ON events (actor_empire_id, year)
    WHERE actor_empire_id IS NOT NULL;
CREATE INDEX events_target_empire_idx ON events (target_empire_id, year)
    WHERE target_empire_id IS NOT NULL;
CREATE INDEX events_metadata_gin_idx ON events USING GIN (metadata);

CREATE TABLE event_territories (
    world_id uuid NOT NULL,
    event_id uuid NOT NULL,
    territory_id uuid NOT NULL,
    PRIMARY KEY (event_id, territory_id),
    FOREIGN KEY (event_id, world_id)
        REFERENCES events (id, world_id) ON DELETE RESTRICT,
    FOREIGN KEY (territory_id, world_id)
        REFERENCES territories (id, world_id) ON DELETE RESTRICT
);

CREATE INDEX event_territories_territory_idx
    ON event_territories (territory_id, event_id);

CREATE FUNCTION reject_committed_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Committed historical events are immutable';
END;
$$;

CREATE TRIGGER events_are_immutable
    BEFORE UPDATE OR DELETE ON events
    FOR EACH ROW EXECUTE FUNCTION reject_committed_event_mutation();

CREATE FUNCTION guard_event_territory_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    linked_event_id uuid;
    event_created_at timestamptz;
BEGIN
    IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Committed event territory links are immutable';
    END IF;

    linked_event_id := NEW.event_id;
    SELECT created_at INTO event_created_at
    FROM events
    WHERE id = linked_event_id AND world_id = NEW.world_id;

    IF event_created_at IS NULL OR event_created_at <> transaction_timestamp() THEN
        RAISE EXCEPTION 'Territories can only be linked while creating an event';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER event_territories_are_immutable
    BEFORE INSERT OR UPDATE OR DELETE ON event_territories
    FOR EACH ROW EXECUTE FUNCTION guard_event_territory_mutation();

COMMIT;
