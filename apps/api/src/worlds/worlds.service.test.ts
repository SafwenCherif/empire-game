import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

import { DatabaseService } from '../database/database.service.js';
import { WorldsService } from './worlds.service.js';

const worldId = '10000000-0000-4000-8000-000000000001';
const userId = 'user-1';

const worldRow = {
  id: worldId,
  owner_id: userId,
  name: 'Test World',
  description: '',
  start_year: 1000,
  current_year: 1000,
  end_year: 1010,
  status: 'ACTIVE',
};

const empireRows = [
  {
    id: 'empire-a',
    world_id: worldId,
    name: 'Empire A',
    short_name: 'A',
    color: '#3355AA',
    flag_url: null,
    capital_territory_id: null,
  },
  {
    id: 'empire-b',
    world_id: worldId,
    name: 'Empire B',
    short_name: 'B',
    color: '#AA5533',
    flag_url: null,
    capital_territory_id: null,
  },
];

const territoryRows = [
  {
    id: 'sicily',
    world_id: worldId,
    name: 'Sicily',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [12, 36],
          [13, 36],
          [13, 37],
          [12, 37],
          [12, 36],
        ],
      ],
    },
    area_sq_km: '25000',
  },
];

const eventRows = [
  {
    id: 'found-a',
    world_id: worldId,
    year: 1000,
    sequence_no: 1,
    event_type: 'FOUNDING',
    title: 'Empire A founded',
    description: null,
    actor_empire_id: null,
    target_empire_id: 'empire-a',
    territory_ids: [],
    metadata: {},
    created_at: new Date('1000-01-01T00:00:00.000Z'),
  },
  {
    id: 'found-b',
    world_id: worldId,
    year: 1000,
    sequence_no: 2,
    event_type: 'FOUNDING',
    title: 'Empire B founded',
    description: null,
    actor_empire_id: null,
    target_empire_id: 'empire-b',
    territory_ids: [],
    metadata: {},
    created_at: new Date('1000-01-01T00:00:00.000Z'),
  },
  {
    id: 'initial-sicily',
    world_id: worldId,
    year: 1000,
    sequence_no: 3,
    event_type: 'TERRITORY_TRANSFER',
    title: 'Sicily assigned to Empire A',
    description: null,
    actor_empire_id: null,
    target_empire_id: 'empire-a',
    territory_ids: ['sicily'],
    metadata: { initial: true },
    created_at: new Date('1000-01-01T00:00:00.000Z'),
  },
];

function createService(options: { failTerritoryLink?: boolean } = {}) {
  const statements: string[] = [];
  const query = vi.fn(async (statement: string) => {
    statements.push(statement.trim());
    if (
      options.failTerritoryLink &&
      statement.includes('INSERT INTO event_territories')
    ) {
      throw new Error('simulated territory-link constraint failure');
    }
    if (statement.includes('FROM worlds')) return { rows: [worldRow] };
    if (statement.includes('FROM empires')) return { rows: empireRows };
    if (statement.includes('FROM territories')) return { rows: territoryRows };
    if (statement.includes('FROM events e')) return { rows: eventRows };
    if (statement.includes('INSERT INTO events')) {
      return { rows: [{ created_at: new Date('2026-01-01T00:00:00.000Z') }] };
    }
    return { rows: [] };
  });
  const client = { query, release: vi.fn() };
  const database = {
    getPool: () => ({ connect: async () => client }),
  } as unknown as DatabaseService;
  const config = {
    get: (key: string) => (key === 'DEMO_WORLD_ID' ? worldId : undefined),
  } as unknown as ConfigService;
  return {
    service: new WorldsService(database, config),
    statements,
    query,
    release: client.release,
  };
}

const conquest = {
  type: 'CONQUEST' as const,
  title: 'Empire B conquers Sicily',
  description: null,
  actorEmpireId: 'empire-b',
  targetEmpireId: 'empire-a',
  territoryIds: ['sicily'],
  metadata: { result: 'VICTORY' },
};

describe('WorldsService event transactions', () => {
  it('validates and appends an event and affected territories in one transaction', async () => {
    const { service, statements, release } = createService();

    const created = await service.createEvent(worldId, userId, conquest);

    expect(created).toMatchObject({
      worldId,
      year: 1000,
      sequence: 4,
      type: 'CONQUEST',
      territoryIds: ['sicily'],
    });
    expect(statements[0]).toBe('BEGIN');
    expect(
      statements.some((statement) => statement.includes('FOR UPDATE')),
    ).toBe(true);
    expect(statements).toContain('COMMIT');
    expect(
      statements.findIndex((statement) =>
        statement.startsWith('INSERT INTO events'),
      ),
    ).toBeLessThan(
      statements.findIndex((statement) =>
        statement.startsWith('INSERT INTO event_territories'),
      ),
    );
    expect(statements.indexOf('COMMIT')).toBeGreaterThan(
      statements.findIndex((statement) =>
        statement.startsWith('INSERT INTO event_territories'),
      ),
    );
    expect(release).toHaveBeenCalledOnce();
  });

  it('rolls back an invalid ownership transfer without inserting an event', async () => {
    const { service, statements, release } = createService();
    const invalid = { ...conquest, targetEmpireId: 'empire-b' };

    await expect(service.createEvent(worldId, userId, invalid)).rejects.toThrow(
      BadRequestException,
    );
    expect(statements).toContain('ROLLBACK');
    expect(
      statements.some((statement) =>
        statement.startsWith('INSERT INTO events'),
      ),
    ).toBe(false);
    expect(release).toHaveBeenCalledOnce();
  });

  it('rolls back the event row if an affected-territory link fails', async () => {
    const { service, statements } = createService({ failTerritoryLink: true });

    await expect(
      service.createEvent(worldId, userId, conquest),
    ).rejects.toThrow('simulated territory-link constraint failure');
    expect(
      statements.some((statement) =>
        statement.startsWith('INSERT INTO events'),
      ),
    ).toBe(true);
    expect(
      statements.some((statement) =>
        statement.startsWith('INSERT INTO event_territories'),
      ),
    ).toBe(true);
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
  });

  it('advances the owner-controlled playhead in a transaction', async () => {
    const { service, statements } = createService();

    const advanced = await service.advanceYear(worldId, userId);

    expect(advanced.year).toBe(1001);
    expect(advanced.state.year).toBe(1001);
    expect(statements[0]).toBe('BEGIN');
    expect(
      statements.some((statement) => statement.startsWith('UPDATE worlds')),
    ).toBe(true);
    expect(statements).toContain('COMMIT');
  });

  it('does not allow a non-owner to append to a private world', async () => {
    const { service, statements } = createService();

    await expect(
      service.createEvent(worldId, 'other-user', conquest),
    ).rejects.toThrow(ForbiddenException);
    expect(statements).toContain('ROLLBACK');
    expect(
      statements.some((statement) =>
        statement.startsWith('INSERT INTO events'),
      ),
    ).toBe(false);
  });
});
