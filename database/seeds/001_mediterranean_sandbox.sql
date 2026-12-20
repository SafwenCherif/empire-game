BEGIN;

INSERT INTO worlds (id, owner_id, name, description, start_year, current_year, end_year, status)
VALUES (
    '10000000-0000-4000-8000-000000000001',
    'f0000000-0000-4000-8000-000000000001',
    'Mediterranean Sandbox',
    'A blank world for creating territories, empires, and history through time.',
    1000, 1000, 1500, 'ACTIVE'
)
ON CONFLICT (id) DO NOTHING;

COMMIT;
