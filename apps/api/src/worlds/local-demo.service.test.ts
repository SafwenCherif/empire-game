import { describe, expect, it } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PolygonGeometry } from '@empire/domain';
import { LocalDemoService } from './local-demo.service.js';

const worldId = '10000000-0000-4000-8000-000000000001';
const drawnGeometry: PolygonGeometry = {
  type: 'Polygon',
  coordinates: [
    [
      [17, 34],
      [19, 34],
      [19, 36],
      [17, 36],
      [17, 34],
    ],
  ],
};

function createService(options: { enabled?: boolean; writes?: boolean } = {}) {
  const config = {
    get: (key: string) => {
      if (key === 'LOCAL_DEMO_MODE') return options.enabled ? 'true' : 'false';
      if (key === 'LOCAL_DEMO_WRITES') return options.writes ? 'true' : 'false';
      if (key === 'DEMO_WORLD_ID') return worldId;
      return undefined;
    },
  } as unknown as ConfigService;
  return new LocalDemoService(config);
}

function createEmpire(service: LocalDemoService, name = 'Safwenian Empire') {
  const result = service.createConquestTerritory(worldId, {
    name: `${name} Homeland`,
    geometry: drawnGeometry,
    defenderEmpireId: null,
    attackerEmpireId: null,
    newEmpire: { name, color: '#D8A640' },
  });
  return { empire: result.empire!, territoryId: result.territory.id };
}

describe('LocalDemoService', () => {
  it('starts with an empty world and no preloaded history', () => {
    const service = createService({ enabled: true });
    const snapshot = service.getWorld(worldId);

    expect(snapshot.world.currentYear).toBe(snapshot.world.startYear);
    expect(snapshot.empires).toEqual([]);
    expect(snapshot.territories).toEqual([]);
    expect(snapshot.events).toEqual([]);
    expect(
      service.getState(worldId, snapshot.world.startYear).ownership,
    ).toEqual({});
  });

  it('founds an empire and claims its first drawn territory', () => {
    const service = createService({ enabled: true, writes: true });
    const result = service.createConquestTerritory(worldId, {
      name: 'New Homeland',
      geometry: drawnGeometry,
      year: 1042,
      defenderEmpireId: null,
      attackerEmpireId: null,
      newEmpire: { name: 'Marcher Empire', color: '#336699' },
    });
    const territoryId = result.territory.id;

    expect(result.empire).toMatchObject({
      name: 'Marcher Empire',
      color: '#336699',
      capitalTerritoryId: territoryId,
    });
    expect(result.events.map((event) => [event.year, event.type])).toEqual([
      [1042, 'FOUNDING'],
      [1042, 'CONQUEST'],
    ]);
    expect(service.getState(worldId, 1042).ownership[territoryId]).toBe(
      result.empire!.id,
    );
    expect(service.getState(worldId, 1041).ownership[territoryId]).toBeNull();
  });

  it('transfers a newly drawn territory to the selected attacking empire', () => {
    const service = createService({ enabled: true, writes: true });
    const defender = createEmpire(service, 'Defender Empire');
    const attacker = createEmpire(service, 'Attacker Empire');
    const result = service.createConquestTerritory(worldId, {
      name: 'New March',
      geometry: drawnGeometry,
      defenderEmpireId: defender.empire.id,
      attackerEmpireId: attacker.empire.id,
    });
    const territoryId = result.territory.id;

    expect(result.events.map((event) => event.type)).toEqual([
      'TERRITORY_TRANSFER',
      'CONQUEST',
    ]);
    expect(service.getState(worldId, 1000).ownership[territoryId]).toBe(
      attacker.empire.id,
    );
    expect(service.getWorld(worldId).empires).toHaveLength(2);
  });

  it('records a takeover as a geometry revision so earlier-year borders stay intact', () => {
    const service = createService({ enabled: true, writes: true });
    const defender = createEmpire(service, 'Defender Empire');
    const attacker = createEmpire(service, 'Attacker Empire');
    const result = service.createConquestTerritory(worldId, {
      name: 'Captured Borderlands',
      geometry: drawnGeometry,
      year: 1002,
      defenderEmpireId: null,
      attackerEmpireId: attacker.empire.id,
      geometryRevisions: [
        { territoryId: defender.territoryId, geometry: null },
      ],
    });

    expect(
      service.getState(worldId, 1001).empireStatistics[defender.empire.id]
        ?.areaSqKm,
    ).toBeGreaterThan(0);
    expect(
      service.getState(worldId, 1002).empireStatistics[defender.empire.id]
        ?.areaSqKm,
    ).toBe(0);
    expect(
      service.getState(worldId, 1002).ownership[defender.territoryId],
    ).toBe(null);
    expect(
      result.events.find((event) => event.type === 'CONQUEST')?.metadata,
    ).toMatchObject({ conqueredFromEmpireIds: [defender.empire.id] });
    expect(service.getState(worldId, 1002).ownership[result.territory.id]).toBe(
      attacker.empire.id,
    );
  });

  it('does not persist a drawn territory when its conquest is invalid', () => {
    const service = createService({ enabled: true, writes: true });
    const empire = createEmpire(service);

    expect(() =>
      service.createConquestTerritory(worldId, {
        name: 'Invalid March',
        geometry: drawnGeometry,
        defenderEmpireId: empire.empire.id,
        attackerEmpireId: empire.empire.id,
      }),
    ).toThrow(BadRequestException);
    expect(service.getWorld(worldId).territories).toHaveLength(1);
    expect(service.getWorld(worldId).events).toHaveLength(2);
  });

  it('allows playhead advancement when future drawn events are scheduled', () => {
    const service = createService({ enabled: true, writes: true });
    const result = service.createConquestTerritory(worldId, {
      name: 'Future Homeland',
      geometry: drawnGeometry,
      year: 1090,
      defenderEmpireId: null,
      attackerEmpireId: null,
      newEmpire: { name: 'Future Empire', color: '#336699' },
    });

    expect(service.advanceYear(worldId)).toMatchObject({
      year: 1001,
      state: { year: 1001 },
    });
    expect(
      service.getState(worldId, 1001).ownership[result.territory.id],
    ).toBeNull();
  });

  it('keeps local writes disabled unless explicitly enabled', () => {
    const service = createService({ enabled: true });

    expect(() =>
      service.createConquestTerritory(worldId, {
        name: 'Blocked Homeland',
        geometry: drawnGeometry,
        defenderEmpireId: null,
        attackerEmpireId: null,
        newEmpire: { name: 'Blocked Empire', color: '#336699' },
      }),
    ).toThrow(ForbiddenException);
  });

  it('advances the local simulation playhead without a database', () => {
    const service = createService({ enabled: true, writes: true });

    expect(service.advanceYear(worldId)).toMatchObject({
      year: 1001,
      state: { year: 1001 },
    });
    expect(service.getWorld(worldId).world.currentYear).toBe(1001);
  });

  it('records the castle in the event when land is taken by a siege', () => {
    const service = createService({ enabled: true, writes: true });
    const { empire } = createEmpire(service);
    const result = service.createConquestTerritory(worldId, {
      name: 'Lands of Bran Castle',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [24, 45],
            [26, 45],
            [26, 46],
            [24, 46],
            [24, 45],
          ],
        ],
      },
      defenderEmpireId: null,
      attackerEmpireId: empire.id,
      siege: {
        castleId: 'bran-castle',
        castleName: 'Bran Castle',
        outcome: 'FALLEN',
        soldiers: 40,
        cannons: 6,
        weeks: 4,
        reinforcements: 0,
        seed: 'test',
        scripted: false,
        decidedInField: false,
      },
    });
    const event = result.events.find((entry) => entry.type === 'CONQUEST');
    expect(event?.title).toBe(`${empire.name} captures Bran Castle`);
    expect(event?.metadata).toMatchObject({
      siege: {
        castleId: 'bran-castle',
        castleName: 'Bran Castle',
        outcome: 'FALLEN',
        cannons: 6,
      },
    });
  });

  it('records a custom event in a chosen year', () => {
    const service = createService({ enabled: true, writes: true });
    const event = service.createEvent(worldId, {
      type: 'CUSTOM',
      title: 'Siege of Bran Castle repelled',
      description: null,
      actorEmpireId: null,
      targetEmpireId: null,
      territoryIds: [],
      metadata: { siege: { outcome: 'HELD' } },
      year: 1050,
    });
    expect(event.year).toBe(1050);
    expect(() =>
      service.createEvent(worldId, {
        type: 'CUSTOM',
        title: 'Out of range',
        description: null,
        actorEmpireId: null,
        targetEmpireId: null,
        territoryIds: [],
        metadata: {},
        year: 99999,
      }),
    ).toThrow(BadRequestException);
  });

  it('resets to a blank world on request', () => {
    const service = createService({ enabled: true, writes: true });
    createEmpire(service);
    expect(service.getWorld(worldId).empires).toHaveLength(1);
    const fresh = service.reset(worldId);
    expect(fresh.empires).toEqual([]);
    expect(fresh.territories).toEqual([]);
    expect(fresh.events).toEqual([]);
    expect(fresh.world.currentYear).toBe(fresh.world.startYear);
  });
});

it('restores JSON history and preserves it on invalid import', () => {
  const s = createService({ enabled: true, writes: true });
  createEmpire(s);
  const before = s.getWorld(worldId);
  const save = JSON.parse(
    JSON.stringify({
      ...before,
      format: 'empire-timeline',
      version: 1,
      year: 1000,
    }),
  );
  s.reset(worldId);
  s.restore(worldId, save);
  expect(s.getWorld(worldId)).toEqual(before);
  for (const broken of [
    null,
    { ...save, version: 2 },
    { ...save, territories: [{}] },
    { ...save, events: [{}] },
  ]) {
    expect(() => s.restore(worldId, broken)).toThrow(BadRequestException);
    expect(s.getWorld(worldId)).toEqual(before);
  }
});
