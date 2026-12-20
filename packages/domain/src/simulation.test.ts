import { describe, expect, it } from 'vitest';
import type { Empire, Territory, World, WorldEvent } from './models.js';
import { SimulationEngine, SimulationError } from './simulation.js';

const world: World = {
  id: 'world-1',
  ownerId: 'user-1',
  name: 'Test World',
  description: '',
  startYear: 1000,
  currentYear: 1030,
  endYear: 1100,
  status: 'ACTIVE',
};

const empires: Empire[] = [
  {
    id: 'empire-a',
    worldId: world.id,
    name: 'Empire A',
    shortName: 'A',
    color: '#3355AA',
    flagUrl: null,
    capitalTerritoryId: 'sicily',
  },
  {
    id: 'empire-b',
    worldId: world.id,
    name: 'Empire B',
    shortName: 'B',
    color: '#AA5533',
    flagUrl: null,
    capitalTerritoryId: null,
  },
  {
    id: 'empire-c',
    worldId: world.id,
    name: 'Empire C',
    shortName: 'C',
    color: '#55AA33',
    flagUrl: null,
    capitalTerritoryId: null,
  },
];

const territories: Territory[] = [
  {
    id: 'sicily',
    worldId: world.id,
    name: 'Sicily',
    areaSqKm: 25_000,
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
  },
  {
    id: 'sardinia',
    worldId: world.id,
    name: 'Sardinia',
    areaSqKm: 24_000,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [8, 39],
          [9, 39],
          [9, 41],
          [8, 41],
          [8, 39],
        ],
      ],
    },
  },
];

function event(
  id: string,
  year: number,
  sequence: number,
  type: WorldEvent['type'],
  actorEmpireId: string | null = null,
  targetEmpireId: string | null = null,
  territoryIds: string[] = [],
  metadata: Record<string, unknown> = {},
): WorldEvent {
  return {
    id,
    worldId: world.id,
    year,
    sequence,
    type,
    title: `${type} ${id}`,
    description: null,
    actorEmpireId,
    targetEmpireId,
    territoryIds,
    metadata,
    createdAt: `${year}-01-01T00:00:00.000Z`,
  };
}

const initialEvents = [
  event('found-a', 1000, 1, 'FOUNDING', null, 'empire-a'),
  event('found-b', 1000, 2, 'FOUNDING', null, 'empire-b'),
  event('found-c', 1000, 3, 'FOUNDING', null, 'empire-c'),
  event(
    'initial-sicily',
    1000,
    4,
    'TERRITORY_TRANSFER',
    null,
    'empire-a',
    ['sicily'],
    {
      initial: true,
    },
  ),
];

const territorialHistory = [
  event('conquest-1010', 1010, 1, 'CONQUEST', 'empire-b', 'empire-a', [
    'sicily',
  ]),
  event('loss-1020', 1020, 1, 'LOSS', 'empire-b', 'empire-a', ['sicily']),
  event('conquest-1030', 1030, 1, 'CONQUEST', 'empire-c', 'empire-a', [
    'sicily',
  ]),
];

function engine(
  events: readonly WorldEvent[] = [...initialEvents, ...territorialHistory],
) {
  return new SimulationEngine({ world, empires, territories, events });
}

describe('SimulationEngine', () => {
  it('reconstructs territory ownership at inclusive year boundaries', () => {
    const simulation = engine();
    const expected = new Map([
      [1000, 'empire-a'],
      [1009, 'empire-a'],
      [1010, 'empire-b'],
      [1019, 'empire-b'],
      [1020, 'empire-a'],
      [1029, 'empire-a'],
      [1030, 'empire-c'],
      [1040, 'empire-c'],
    ]);

    for (const [year, ownerId] of expected) {
      expect(simulation.getWorldState(year).ownership.sicily).toBe(ownerId);
    }
  });

  it('produces identical states for the same unordered event history', () => {
    const ordered = engine().getWorldState(1030);
    const reversed = engine(
      [...initialEvents, ...territorialHistory].reverse(),
    ).getWorldState(1030);
    expect(reversed).toEqual(ordered);
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(ordered));
  });

  it('replays one frame per year and stops exactly at the selected event', () => {
    const replay = engine().replay(1000, 1100, 'conquest-1010');
    expect(replay.endYear).toBe(1010);
    expect(replay.stoppedAtEventId).toBe('conquest-1010');
    expect(replay.frames).toHaveLength(11);
    expect(replay.frames.at(-1)?.state.ownership.sicily).toBe('empire-b');
    expect(replay.frames.at(-1)?.events.map(({ id }) => id)).toEqual([
      'conquest-1010',
    ]);
  });

  it('replays until the first conquest of a territory', () => {
    const replay = engine().replayUntilTerritoryConquest('sicily');
    expect(replay.endYear).toBe(1010);
    expect(replay.stoppedAtEventId).toBe('conquest-1010');
  });

  it('replays geometry revisions at their event year and counts territorial losses', () => {
    const reducedGeometry = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [12, 36],
          [12.5, 36],
          [12.5, 37],
          [12, 37],
          [12, 36],
        ],
      ],
    };
    const revisionEvent = event(
      'drawn-takeover',
      1040,
      1,
      'CONQUEST',
      'empire-b',
      null,
      ['sardinia'],
      {
        drawnTerritory: true,
        conqueredFromEmpireIds: ['empire-c'],
        geometryRevisions: [
          { territoryId: 'sicily', geometry: reducedGeometry },
        ],
      },
    );
    const simulation = engine([
      ...initialEvents,
      ...territorialHistory,
      revisionEvent,
    ]);

    expect(
      simulation.getTerritoriesForYear(1039).find((t) => t.id === 'sicily')
        ?.geometry,
    ).toEqual(territories[0]!.geometry);
    expect(
      simulation
        .getTerritoriesForYear(1039)
        .some((territory) => territory.id === 'sardinia'),
    ).toBe(false);
    expect(
      simulation
        .getTerritoriesForYear(1040)
        .some((territory) => territory.id === 'sardinia'),
    ).toBe(true);
    expect(
      simulation.getTerritoriesForYear(1040).find((t) => t.id === 'sicily')
        ?.geometry,
    ).toEqual(reducedGeometry);
    expect(
      simulation.getWorldState(1039).empireStatistics['empire-c']?.areaSqKm,
    ).toBe(25_000);
    expect(
      simulation.getWorldState(1040).empireStatistics['empire-c']?.areaSqKm,
    ).toBeLessThan(25_000);
    expect(
      simulation.getWorldState(1040).empireStatistics['empire-c']?.losses,
    ).toBe(1);
  });

  it('reports the full ownership history of a territory', () => {
    expect(engine().getTerritoryHistory('sicily')).toEqual([
      expect.objectContaining({
        year: 1000,
        ownerEmpireId: 'empire-a',
        ownerEmpireName: 'Empire A',
      }),
      expect.objectContaining({
        year: 1010,
        ownerEmpireId: 'empire-b',
        ownerEmpireName: 'Empire B',
      }),
      expect.objectContaining({
        year: 1020,
        ownerEmpireId: 'empire-a',
        ownerEmpireName: 'Empire A',
      }),
      expect.objectContaining({
        year: 1030,
        ownerEmpireId: 'empire-c',
        ownerEmpireName: 'Empire C',
      }),
    ]);
  });

  it('derives empire history and statistics from the event stream', () => {
    const simulation = engine();
    expect(simulation.getEmpireStatistics('empire-b', 1010)).toMatchObject({
      territoryCount: 1,
      areaSqKm: 25_000,
      conquests: 1,
      losses: 0,
      foundedYear: 1000,
    });
    expect(simulation.getEmpireStatistics('empire-b', 1020)).toMatchObject({
      territoryCount: 0,
      losses: 1,
    });
    expect(simulation.getEmpireHistory('empire-c')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          year: 1030,
          territoryCount: 1,
          conquests: 1,
        }),
        expect.objectContaining({
          year: 1100,
          territoryCount: 1,
          conquests: 1,
        }),
      ]),
    );
  });

  it('rejects conquest when the territory is not controlled by the declared defender', () => {
    const invalidConquest = event(
      'invalid-conquest',
      1010,
      1,
      'CONQUEST',
      'empire-b',
      'empire-c',
      ['sicily'],
    );
    expect(() => engine([...initialEvents, invalidConquest])).toThrow(
      'Territory Sicily is controlled by Empire A, not Empire C.',
    );
  });

  it('allows an empire to conquer free land with no defender', () => {
    const freeLandConquest = event(
      'free-land-conquest',
      1010,
      1,
      'CONQUEST',
      'empire-b',
      null,
      ['sardinia'],
    );
    const simulation = engine([...initialEvents, freeLandConquest]);
    expect(simulation.getWorldState(1010).ownership.sardinia).toBe('empire-b');
    expect(
      simulation.getWorldState(1010).empireStatistics['empire-b'],
    ).toMatchObject({ conquests: 1 });
  });

  it('rejects a free-land conquest when the territory already has an owner', () => {
    const invalidFreeConquest = event(
      'invalid-free-conquest',
      1010,
      1,
      'CONQUEST',
      'empire-b',
      null,
      ['sicily'],
    );
    expect(() => engine([...initialEvents, invalidFreeConquest])).toThrow(
      'Territory Sicily already has an owner; a free-land conquest must target unowned territory.',
    );
  });

  it('validates all territories before applying a multi-territory conquest', () => {
    const simulation = engine();
    const before = simulation.getWorldState(1000);
    const invalidMultiConquest = event(
      'invalid-multi-conquest',
      1000,
      5,
      'CONQUEST',
      'empire-b',
      'empire-a',
      ['sicily', 'missing-territory'],
    );

    expect(() => simulation.applyEvent(before, invalidMultiConquest)).toThrow(
      SimulationError,
    );
    expect(before.ownership.sicily).toBe('empire-a');
  });

  it('applies multiple same-year events in sequence order', () => {
    const sameYearEvents = [
      ...initialEvents,
      event('same-year-conquest', 1010, 1, 'CONQUEST', 'empire-b', 'empire-a', [
        'sicily',
      ]),
      event('same-year-reconquest', 1010, 2, 'LOSS', 'empire-b', 'empire-a', [
        'sicily',
      ]),
    ];
    expect(engine(sameYearEvents).getWorldState(1010).ownership.sicily).toBe(
      'empire-a',
    );
  });

  it('establishes a newly drawn territory before applying its same-year conquest', () => {
    const drawnTerritory: Territory = {
      ...territories[0]!,
      id: 'drawn-territory',
      name: 'New March',
      areaSqKm: 800,
    };
    const currentEvents = [...initialEvents, ...territorialHistory];
    const territoryEngine = new SimulationEngine({
      world,
      empires,
      territories: [...territories, drawnTerritory],
      events: currentEvents,
    });
    const establish = event(
      'establish-drawn-territory',
      1030,
      2,
      'TERRITORY_TRANSFER',
      null,
      'empire-b',
      [drawnTerritory.id],
      { establishesTerritory: true },
    );
    territoryEngine.validateEventForAppend(establish);
    const conquestEngine = new SimulationEngine({
      world,
      empires,
      territories: [...territories, drawnTerritory],
      events: [...currentEvents, establish],
    });
    const conquest = event(
      'conquer-drawn-territory',
      1030,
      3,
      'CONQUEST',
      'empire-a',
      'empire-b',
      [drawnTerritory.id],
    );
    conquestEngine.validateEventForAppend(conquest);

    const finalEngine = new SimulationEngine({
      world,
      empires,
      territories: [...territories, drawnTerritory],
      events: [...currentEvents, establish, conquest],
    });
    expect(finalEngine.getWorldState(1030).ownership[drawnTerritory.id]).toBe(
      'empire-a',
    );
    expect(finalEngine.getWorldState(1029).ownership[drawnTerritory.id]).toBe(
      null,
    );
  });

  it('counts a multi-territory conquest as one conquest event', () => {
    const malta: Territory = {
      ...territories[0]!,
      id: 'malta',
      name: 'Malta',
      areaSqKm: 300,
    };
    const assignMalta = event(
      'initial-malta',
      1000,
      5,
      'TERRITORY_TRANSFER',
      null,
      'empire-a',
      ['malta'],
      { initial: true },
    );
    const multiConquest = event(
      'multi-conquest',
      1010,
      1,
      'CONQUEST',
      'empire-b',
      'empire-a',
      ['sicily', 'malta'],
    );
    const simulation = new SimulationEngine({
      world,
      empires,
      territories: [...territories, malta],
      events: [...initialEvents, assignMalta, multiConquest],
    });

    expect(simulation.getEmpireStatistics('empire-b', 1010)).toMatchObject({
      territoryCount: 2,
      conquests: 1,
    });
    expect(simulation.getEmpireStatistics('empire-a', 1010).losses).toBe(1);
  });

  it('rejects duplicate event sequence numbers within a year', () => {
    const duplicate = event('duplicate', 1000, 1, 'CUSTOM');
    expect(() => engine([...initialEvents, duplicate])).toThrow(
      'Duplicate event sequence 1 in year 1000.',
    );
  });

  it('allows new events only at the current year and next sequence', () => {
    const simulation = engine();
    const valid = event('new-event', 1030, 2, 'CUSTOM');
    expect(() => simulation.validateEventForAppend(valid)).not.toThrow();

    const past = event('past-event', 1029, 2, 'CUSTOM');
    expect(() => simulation.validateEventForAppend(past)).toThrow(
      'New events must occur at the world current year.',
    );
  });
});
