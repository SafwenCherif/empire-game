import type { EmpireEconomy, Position } from '@empire/domain';

export interface ScenarioEmpire {
  key: string;
  name: string;
  color: string;
  /** The empire's economy in the scenario's year. */
  economy: EmpireEconomy;
}

export interface ScenarioTerritory {
  name: string;
  empire: string;
  /** Rough outline (lng/lat); it is cut to real land and to earlier steps. */
  outline: Position[];
  /** A point that must stay inside this territory (e.g. a castle). */
  keepPoint?: Position;
}

export interface Scenario {
  id: string;
  title: string;
  year: number;
  summary: string;
  empires: ScenarioEmpire[];
  /** Applied in order; later steps are cut around earlier ones. */
  territories: ScenarioTerritory[];
  focus: {
    castleId: string;
    besiegerEmpire: string;
    soldiers: number;
    cannons: number;
  };
}

export const CONSTANTINOPLE_1453: Scenario = {
  id: 'constantinople-1453',
  title: 'The Fall of Constantinople',
  year: 1453,
  summary:
    "Sultan Mehmed II besieges the last stronghold of the Byzantine Empire with a vast army and the great bombards. The empires' founding events are placed in 1453 so the scenario starts on the eve of the siege; the siege itself is yours to play.",
  empires: [
    {
      key: 'byzantine',
      name: 'Byzantine Empire',
      color: '#7a4cc4',
      economy: {
        treasury: 3000,
        income: 200,
        food: 500,
        harvest: 100,
        manpower: 60,
        readiness: 62,
        cannons: 14,
      },
    },
    {
      key: 'ottoman',
      name: 'Ottoman Empire',
      color: '#3f9d63',
      economy: {
        treasury: 40000,
        income: 2500,
        food: 3000,
        harvest: 800,
        manpower: 400,
        readiness: 88,
        cannons: 60,
      },
    },
  ],
  territories: [
    {
      name: 'Constantinople',
      empire: 'byzantine',
      keepPoint: [28.9239, 41.0131],
      outline: [
        [28.6, 41.0],
        [28.72, 41.1],
        [28.92, 41.12],
        [28.99, 41.05],
        [28.99, 40.97],
        [28.8, 40.95],
      ],
    },
    {
      name: 'Despotate of the Morea',
      empire: 'byzantine',
      outline: [
        [21.1, 37.9],
        [21.7, 38.2],
        [22.7, 38.05],
        [23.2, 37.7],
        [23.2, 36.8],
        [22.8, 36.4],
        [22.3, 36.4],
        [21.9, 36.8],
        [21.5, 36.9],
        [21.1, 37.3],
      ],
    },
    {
      name: 'Ottoman Anatolia',
      empire: 'ottoman',
      outline: [
        [26.0, 39.5],
        [26.6, 40.3],
        [27.6, 40.5],
        [28.6, 40.2],
        [29.2, 40.65],
        [29.9, 41.2],
        [31.6, 41.4],
        [33.0, 41.9],
        [34.4, 41.5],
        [34.6, 38.6],
        [33.5, 37.1],
        [32.3, 36.1],
        [30.2, 36.2],
        [28.2, 36.7],
        [26.4, 37.5],
      ],
    },
    {
      name: 'Ottoman Rumelia',
      empire: 'ottoman',
      outline: [
        [21.0, 39.6],
        [20.6, 41.3],
        [21.5, 42.4],
        [22.5, 43.2],
        [23.8, 43.8],
        [25.5, 43.9],
        [28.4, 43.5],
        [28.1, 42.0],
        [29.1, 41.3],
        [29.0, 40.95],
        [27.0, 40.9],
        [26.1, 40.4],
        [25.5, 40.8],
        [24.0, 40.7],
        [23.5, 40.2],
        [22.8, 39.9],
        [22.9, 39.3],
        [22.2, 38.9],
        [21.4, 38.9],
      ],
    },
  ],
  focus: {
    castleId: 'constantinople',
    besiegerEmpire: 'ottoman',
    soldiers: 80,
    cannons: 30,
  },
};

export const SCENARIOS: readonly Scenario[] = [CONSTANTINOPLE_1453];
