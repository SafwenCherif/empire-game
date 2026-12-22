import { it, expect } from 'vitest';
import {
  economiesAt,
  DEFAULT_ECONOMY,
  economyDeltaMetadata,
  type WorldEvent,
} from '@empire/domain';
import { population, budget, strategy, lastCouncil } from './solo-policy.js';
import { SCENARIOS } from './features/scenarios/scenarios.js';
const e = DEFAULT_ECONOMY,
  s = population(e);
it('applies income and harvest only once through the V1 history', () => {
  const b = budget(e, s, 20, 'fermes', false, 2, 1454);
  const v = [
    { year: 1453, sequence: 1, metadata: economyDeltaMetadata({ a: {} }) },
    {
      year: 1454,
      sequence: 1,
      metadata: {
        ...economyDeltaMetadata({ a: b.delta }),
        soloV2: { player: 'a', people: { a: b.people } },
      },
    },
  ] as WorldEvent[];
  const replay = JSON.parse(JSON.stringify(v));
  const result = economiesAt(replay, ['a'], 1454).a!;
  expect(result.treasury).toBe(e.treasury + b.balance);
  expect(result.food).toBe(e.food + b.food);
  expect(result.harvest).toBeGreaterThan(e.harvest);
  expect(lastCouncil(replay)?.year).toBe(1454);
});
it('high taxes fund the army at a social cost', () => {
  const high = budget(e, s, 30, 'armée', true, 2, 1454);
  const low = budget(e, s, 10, 'aide', false, 2, 1454);
  expect(high.balance).toBeGreaterThan(low.balance);
  expect(high.people.support).toBeLessThan(low.people.support);
  expect(high.people.population).toBeLessThan(low.people.population);
  expect(high.people.fatigue).toBeGreaterThan(low.people.fatigue);
});
it('the Ottoman AI attacks unless its armies are exhausted or starving', () => {
  const [a, b] = SCENARIOS[0]!.empires;
  const ai = b!.economy,
    enemy = a!.economy;
  expect(strategy(ai, population(ai), enemy, 1454).attack).toBe(true);
  expect(
    strategy(ai, { ...population(ai), fatigue: 80 }, enemy, 1454).attack,
  ).toBe(false);
  expect(strategy({ ...ai, food: 0 }, population(ai), enemy, 1454).attack).toBe(
    false,
  );
});
it('prevents investment on credit and models shortages', () => {
  const b = budget(
    { ...e, food: 0, harvest: 0, treasury: 0, income: 0 },
    s,
    10,
    'armée',
    true,
    1,
    1454,
  );
  expect(b.spent).toBe(0);
  expect(b.delta.manpower).toBeLessThan(0);
  expect(b.people.support).toBeLessThan(s.support);
});
