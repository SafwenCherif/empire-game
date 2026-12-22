import { describe, expect, it } from 'vitest';
import {
  createBattle,
  stepBattle,
  type BattleState,
  type ForceSpec,
} from './battle.js';

function force(
  name: string,
  soldiers: number,
  options: { cannons?: number; condition?: number } = {},
): ForceSpec {
  return {
    empireId: name,
    name,
    color: '#ffffff',
    soldiers,
    cavalryShare: 0.15,
    archerShare: 0.15,
    cannons: options.cannons ?? 0,
    condition: options.condition ?? 80,
  };
}

function play(
  attackers: ForceSpec[],
  defenders: ForceSpec[],
  seed: string,
): BattleState {
  const state = createBattle({ attackers, defenders, seed });
  state.ai.A = true;
  for (let step = 0; step < 20000 && !state.result; step += 1) {
    stepBattle(state, 0.1);
  }
  return state;
}

function winsFor(
  attackers: ForceSpec[],
  defenders: ForceSpec[],
  seeds: number,
): number {
  let wins = 0;
  for (let seed = 0; seed < seeds; seed += 1) {
    if (play(attackers, defenders, `t${seed}`).result?.winner === 'A')
      wins += 1;
  }
  return wins;
}

// Whole simulated battles are slow, so they are split over files that run in
// parallel.
describe('battle simulation', () => {
  it('is roughly fair between equal armies', () => {
    const wins = winsFor([force('a', 60)], [force('b', 60)], 8);
    expect(wins).toBeGreaterThan(1);
    expect(wins).toBeLessThan(7);
  });

  it('is changed by cannons', () => {
    const withGuns = winsFor(
      [force('a', 60, { cannons: 30 })],
      [force('b', 60)],
      6,
    );
    const without = winsFor([force('a', 60)], [force('b', 60)], 6);
    expect(withGuns).toBeGreaterThanOrEqual(5);
    expect(withGuns).toBeGreaterThan(without);
  });
});
