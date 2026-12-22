import { it, expect } from 'vitest';
import { atlas, homeland, realm, spoils } from './atlas.js';
import {
  SimulationEngine,
  economiesAt,
  DEFAULT_ECONOMY,
  type World,
  type EmpireEconomy,
} from '@empire/domain';
const world: World = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Earth',
  ownerId: 'f0000000-0000-4000-8000-000000000001',
  description: '',
  startYear: 1000,
  endYear: 1500,
  currentYear: 1000,
  status: 'ACTIVE',
};
it('limits every starting capital', () => {
  for (const city of atlas) {
    const home = homeland(city);
    if (home.areaSqKm <= 0 || home.areaSqKm > 5000) throw Error(city.name);
  }
}, 30000);
it('creates a playable V1 world with cities and working economies', () => {
  const g = realm(
    world,
    atlas.find((t) => t.name === 'Paris')!,
    'Test',
    '#aad233',
    1000,
  );
  const state = new SimulationEngine(g).getWorldState(1000);
  expect(Object.keys(state.ownership)).toHaveLength(g.territories.length);
  expect(state.empireStatistics[g.empires[0]!.id]?.territoryCount).toBe(1);
  expect(
    economiesAt(
      g.events,
      g.empires.map((e) => e.id),
      1000,
    )[g.empires[0]!.id]?.manpower,
  ).toBe(20);
});
it('transfers only surviving resources after battle', () => {
  const d: Record<string, Partial<EmpireEconomy>> = {
    a: { manpower: -20, treasury: -40 },
    b: { treasury: -100 },
  };
  const loot = spoils(d, 'a', 'b', DEFAULT_ECONOMY);
  expect(loot.manpower).toBe(70);
  expect(d.b!.treasury).toBe(1360);
  expect(d.a!.treasury).toBe(-1500);
});
