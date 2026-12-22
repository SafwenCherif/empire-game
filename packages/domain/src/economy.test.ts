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
  suggestArmy,
  type EmpireEconomy,
  type Mobilization,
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

describe('peace', () => {
  it('restores readiness and men up to the level the player set', () => {
    const events = [
      event({
        year: 1100,
        targetEmpireId: 'a',
        metadata: economySetMetadata(rich),
      }),
      event({
        year: 1100,
        metadata: economyDeltaMetadata({
          a: { readiness: -30, manpower: -40 },
        }),
      }),
    ];
    expect(economiesAt(events, ['a'], 1100).a!.readiness).toBe(60);
    expect(economiesAt(events, ['a'], 1102).a!.readiness).toBe(74);
    expect(economiesAt(events, ['a'], 1120).a!.readiness).toBe(90);
    expect(economiesAt(events, ['a'], 1120).a!.manpower).toBe(300);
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

  const poor: EmpireEconomy = {
    treasury: 800,
    income: 100,
    food: 150,
    harvest: 60,
    manpower: 80,
    readiness: 45,
    cannons: 6,
  };

  it('wrecks a poor empire that raises everyone far from home', () => {
    const result = assessMobilization(poor, {
      soldiers: 80,
      cannons: 6,
      distanceKm: 700,
    });
    expect(result.condition).toBeLessThan(40);
    expect(result.goldShortfall).toBeGreaterThan(0);
    expect(result.foodShortfall).toBeGreaterThan(0);
    expect(result.arriving).toBeLessThan(75);
    expect(result.warnings.some((w) => w.level === 'danger')).toBe(true);
    const modest = assessMobilization(poor, {
      soldiers: 20,
      cannons: 2,
      distanceKm: 60,
      homeSoil: true,
    });
    expect(modest.condition).toBeGreaterThan(result.condition + 25);
  });

  it('never raises more men than the realm has', () => {
    const result = assessMobilization(poor, {
      soldiers: 500,
      cannons: 0,
      distanceKm: 0,
    });
    expect(result.soldiers).toBe(80);
  });

  it('makes every kilometre, day of rest and meal count', () => {
    const at = (extra: Partial<Mobilization>) =>
      assessMobilization(rich, {
        soldiers: 60,
        cannons: 10,
        distanceKm: 600,
        ...extra,
      });
    const base = at({});
    expect(at({ distanceKm: 1500 }).stats.stamina).toBeLessThan(
      base.stats.stamina,
    );
    expect(at({ distanceKm: 1500 }).arriving).toBeLessThan(base.arriving);
    expect(at({ distanceKm: 1500 }).foodNeed).toBeGreaterThan(base.foodNeed);
    expect(at({ restDays: 6 }).stats.stamina).toBeGreaterThan(
      base.stats.stamina,
    );
    expect(at({ pace: 'FORCED' }).marchDays).toBeLessThan(base.marchDays);
    expect(at({ pace: 'FORCED' }).stats.stamina).toBeLessThan(
      base.stats.stamina,
    );
    expect(at({ rations: 'HALF' }).stats.nourishment).toBeLessThan(
      base.stats.nourishment - 25,
    );
    expect(at({ pay: 'NONE' }).stats.morale).toBeLessThan(base.stats.morale);
    expect(at({ soldiers: 200 }).kmPerDay).toBeLessThan(base.kmPerDay);
    expect(at({ soldiers: 200 }).stats.training).toBeLessThan(
      base.stats.training,
    );
  });

  it('lets the player override any stat by hand', () => {
    const result = assessMobilization(poor, {
      soldiers: 40,
      cannons: 0,
      distanceKm: 400,
      overrides: { morale: 95 },
    });
    expect(result.stats.morale).toBe(95);
    expect(result.calculated.morale).toBeLessThan(80);
    expect(result.stats.training).toBe(result.calculated.training);
  });

  it('suggests armies the realm can afford', () => {
    for (const economy of [rich, poor, DEFAULT_ECONOMY]) {
      const plan = suggestArmy(economy, 400, 'BALANCED');
      const result = assessMobilization(economy, { ...plan, distanceKm: 400 });
      expect(result.goldShortfall).toBe(0);
      expect(result.foodShortfall).toBe(0);
      const elite = suggestArmy(economy, 400, 'ELITE');
      const mass = suggestArmy(economy, 400, 'MASS');
      expect(elite.soldiers).toBeLessThan(mass.soldiers);
    }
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
