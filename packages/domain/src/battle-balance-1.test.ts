import { describe, expect, it } from 'vitest';
import {
  createBattle,
  forceOutcomes,
  sideSummary,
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
  it('always reaches a result and is deterministic for a seed', () => {
    const first = play([force('a', 60)], [force('b', 60)], 'same');
    const second = play([force('a', 60)], [force('b', 60)], 'same');
    expect(first.result).not.toBeNull();
    expect(first.result).toEqual(second.result);
    expect(sideSummary(first, 'A')).toEqual(sideSummary(second, 'A'));
  });

  it('is won by the army in better condition', () => {
    expect(
      winsFor(
        [force('a', 60, { condition: 25 })],
        [force('b', 60, { condition: 90 })],
        6,
      ),
    ).toBe(0);
  });

  it('accounts for casualties per empire', () => {
    const state = play([force('a', 60)], [force('b', 60)], 'x');
    const outcomes = forceOutcomes(state);
    expect(outcomes).toHaveLength(2);
    for (const outcome of outcomes) {
      expect(outcome.deadMen).toBeGreaterThan(0);
      expect(outcome.deadMen + outcome.fledMen + outcome.aliveMen).toBeCloseTo(
        outcome.startMen,
        -1,
      );
    }
  });
});
