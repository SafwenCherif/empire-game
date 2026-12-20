import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ECONOMY,
  alliancesAt,
  alliesOf,
  assessMobilization,
  economiesAt,
  economyDeltaMetadata,
  economySetMetadata,
  empireCapital,
  empireSeat,
  geometryCentroid,
  randomPointInGeometry,
  haversineKm,
  type EmpireEconomy,
} from './index.js';
import type { WorldEvent } from './models.js';

let sequence = 0;
function event(partial: Partial<WorldEvent>): WorldEvent {
  sequence += 1;
  return {
    id: `e${sequence}`,
    worldId: 'w',
    year: 1000,
    sequence,
    type: 'CUSTOM',
    title: 't',
    description: null,
    actorEmpireId: null,
    targetEmpireId: null,
    territoryIds: [],
    metadata: {},
    createdAt: '',
    ...partial,
  };
}

const rich: EmpireEconomy = {
  treasury: 30000,
  income: 1000,
  food: 2000,
  harvest: 400,
  manpower: 300,
  readiness: 90,
  cannons: 40,
};

describe('economiesAt', () => {
  it('uses defaults until configured, then accrues income each year', () => {
    const events = [
      event({
        year: 1100,
        targetEmpireId: 'a',
        metadata: economySetMetadata({ ...rich, treasury: 1000 }),
      }),
    ];
    expect(economiesAt(events, ['a', 'b'], 1090).a!.configured).toBe(false);
    expect(economiesAt(events, ['a', 'b'], 1090).a!.treasury).toBe(
      DEFAULT_ECONOMY.treasury,
    );
    expect(economiesAt(events, ['a'], 1100).a!.treasury).toBe(1000);
    const later = economiesAt(events, ['a'], 1103).a!;
    expect(later.treasury).toBe(1000 + 3 * 1000);
    expect(later.food).toBe(2000 + 3 * 400);
  });

  it('applies deltas (campaign costs, losses) and never goes negative', () => {
    const events = [
      event({
        year: 1100,
        targetEmpireId: 'a',
        metadata: economySetMetadata(rich),
      }),
      event({
        year: 1101,
        metadata: economyDeltaMetadata({
          a: { treasury: -5000, manpower: -20, cannons: -50 },
        }),
      }),
    ];
    const after = economiesAt(events, ['a'], 1101).a!;
    expect(after.treasury).toBe(30000 + 1000 - 5000);
    expect(after.manpower).toBe(280);
    expect(after.cannons).toBe(0);
  });
});

describe('assessMobilization', () => {
  it('is healthy for a rich empire raising a modest army', () => {
    const result = assessMobilization(rich, {
      soldiers: 40,
      cannons: 10,
      distanceKm: 300,
    });
    expect(result.condition).toBeGreaterThan(80);
    expect(result.goldShortfall).toBe(0);
    expect(result.foodShortfall).toBe(0);
  });

  it('wrecks a poor empire that raises a huge army far from home', () => {
    const poor: EmpireEconomy = { ...DEFAULT_ECONOMY, cannons: 5 };
    const result = assessMobilization(poor, {
      soldiers: 80,
      cannons: 20,
      distanceKm: 800,
    });
    expect(result.condition).toBeLessThan(35);
    expect(result.goldShortfall).toBeGreaterThan(0);
    expect(result.warnings.some((w) => w.level === 'danger')).toBe(true);
  });

  it('never fields more cannons than the arsenal holds', () => {
    const withTwo = assessMobilization(
      { ...rich, cannons: 2 },
      { soldiers: 10, cannons: 30, distanceKm: 0 },
    );
    const exact = assessMobilization(
      { ...rich, cannons: 2 },
      { soldiers: 10, cannons: 2, distanceKm: 0 },
    );
    expect(withTwo.goldCost).toBe(exact.goldCost);
  });
});

describe('alliances', () => {
  it('forms and dissolves alliances in order', () => {
    const events = [
      event({
        year: 1100,
        type: 'ALLIANCE',
        actorEmpireId: 'a',
        targetEmpireId: 'b',
      }),
      event({
        year: 1100,
        type: 'ALLIANCE',
        actorEmpireId: 'c',
        targetEmpireId: 'a',
      }),
      event({
        year: 1120,
        type: 'ALLIANCE',
        actorEmpireId: 'b',
        targetEmpireId: 'a',
        metadata: { dissolved: true },
      }),
    ];
    expect(alliesOf(alliancesAt(events, 1110), 'a').sort()).toEqual(['b', 'c']);
    expect(alliesOf(alliancesAt(events, 1130), 'a')).toEqual(['c']);
    expect(alliancesAt(events, 1050).size).toBe(0);
  });
});

describe('geo', () => {
  it('measures distance and finds centroids', () => {
    expect(haversineKm([0, 0], [0, 1])).toBeCloseTo(111.2, 0);
    const centre = geometryCentroid({
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [4, 0],
          [4, 2],
          [0, 2],
          [0, 0],
        ],
      ],
    });
    expect(centre).toEqual([2, 1]);
  });

  it('places capitals inside the land and tracks whether they are still held', () => {
    const geometry = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 6],
          [0, 6],
          [0, 0],
        ],
      ] as [number, number][][],
    };
    const first = randomPointInGeometry(geometry, 'seed')!;
    expect(first[0]).toBeGreaterThan(0);
    expect(first[0]).toBeLessThan(10);
    expect(first[1]).toBeGreaterThan(0);
    expect(first[1]).toBeLessThan(6);
    expect(randomPointInGeometry(geometry, 'seed')).toEqual(first);
    expect(randomPointInGeometry(geometry, 'other')).not.toEqual(first);

    const territory = {
      id: 't',
      worldId: 'w',
      name: 'T',
      areaSqKm: 100,
      geometry,
    };
    const empire = { id: 'e', capital: first };
    expect(empireCapital(empire, [territory], { t: 'e' })).toEqual(first);
    expect(empireCapital(empire, [territory], { t: 'x' })).toBeNull();
    expect(empireSeat(empire, [territory], { t: 'x' })).toBeNull();
    expect(
      empireSeat({ id: 'e', capital: null }, [territory], { t: 'e' }),
    ).toEqual([5, 3]);
  });
});
