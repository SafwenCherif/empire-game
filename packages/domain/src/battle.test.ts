import { describe, expect, it } from 'vitest';
import {
  autoResolveBattle,
  createBattle,
  declareVictory,
  forceOutcomes,
  orderUnits,
  setStance,
  sideSummary,
  stepBattle,
  unitAt,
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

describe('battle set-up', () => {
  it('deploys blocks, batteries and a starting strength per side', () => {
    const state = createBattle({
      attackers: [force('a', 80, { cannons: 20 })],
      defenders: [force('b', 40)],
      seed: 's',
    });
    expect(state.startMen.A).toBeGreaterThan(79000);
    expect(state.startMen.B).toBeGreaterThan(39000);
    const batteries = state.units.filter((unit) => unit.type === 'CANNON');
    expect(batteries.reduce((sum, unit) => sum + unit.count, 0)).toBe(20);
    expect(state.units.length).toBeLessThan(140);
    expect(unitAt(state, batteries[0]!.x, batteries[0]!.y)?.id).toBeDefined();
  });
});

describe('battle simulation', () => {
  it('always reaches a result and is deterministic for a seed', () => {
    const first = play([force('a', 60)], [force('b', 60)], 'same');
    const second = play([force('a', 60)], [force('b', 60)], 'same');
    expect(first.result).not.toBeNull();
    expect(first.result).toEqual(second.result);
    expect(sideSummary(first, 'A')).toEqual(sideSummary(second, 'A'));
  });

  it('is roughly fair between equal armies', () => {
    const wins = winsFor([force('a', 60)], [force('b', 60)], 8);
    expect(wins).toBeGreaterThan(1);
    expect(wins).toBeLessThan(7);
  });

  it('is won by the bigger army', () => {
    expect(winsFor([force('a', 80)], [force('b', 40)], 6)).toBe(6);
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

  it('lets a coalition fight like one army of the same size', () => {
    const wins = winsFor([force('a', 40), force('c', 40)], [force('b', 80)], 8);
    expect(wins).toBeGreaterThan(1);
    expect(wins).toBeLessThan(8);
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

describe('player control', () => {
  it('holds the line when ordered to and lets a decree end the fight', () => {
    const state = createBattle({
      attackers: [force('a', 40)],
      defenders: [force('b', 40)],
      seed: 'hold',
    });
    state.ai.B = false;
    setStance(state, 'A', 'HOLD');
    setStance(state, 'B', 'HOLD');
    const before = state.units.map((unit) => unit.x);
    for (let i = 0; i < 300; i += 1) stepBattle(state, 0.1);
    const moved = state.units.filter(
      (unit, i) => unit.type !== 'KING' && Math.abs(unit.x - before[i]!) > 5,
    );
    expect(moved.length).toBe(0);
    declareVictory(state, 'B');
    expect(state.result).toMatchObject({ winner: 'B', reason: 'DECREE' });
  });

  it('moves a unit to a point when ordered', () => {
    const state = createBattle({
      attackers: [force('a', 20)],
      defenders: [force('b', 20)],
      seed: 'move',
    });
    setStance(state, 'A', 'HOLD');
    const unit = state.units.find(
      (u) => u.side === 'A' && u.type === 'INFANTRY',
    )!;
    orderUnits(state, [unit.id], { kind: 'MOVE', x: unit.x + 120, y: unit.y });
    for (let i = 0; i < 200; i += 1) stepBattle(state, 0.1);
    expect(Math.abs(unit.x - (250 + 120))).toBeLessThan(80);
  });

  describe('kings', () => {
    it('puts a king with a royal guard behind each empire\u2019s line', () => {
      const state = createBattle({
        attackers: [force('a', 40), force('c', 30)],
        defenders: [force('b', 40)],
        seed: 'kings',
      });
      const kings = state.units.filter((unit) => unit.type === 'KING');
      expect(kings.filter((unit) => unit.side === 'A')).toHaveLength(2);
      expect(kings.filter((unit) => unit.side === 'B')).toHaveLength(1);
      const opted = createBattle({
        attackers: [{ ...force('a', 40), king: false }],
        defenders: [force('b', 40)],
        seed: 'kings',
      });
      expect(
        opted.units.some((unit) => unit.side === 'A' && unit.type === 'KING'),
      ).toBe(false);
    });

    it('ends the battle when the lead king is slain', () => {
      const state = createBattle({
        attackers: [force('a', 40)],
        defenders: [force('b', 40)],
        seed: 'regicide',
      });
      const king = state.units.find(
        (unit) => unit.side === 'B' && unit.type === 'KING',
      )!;
      king.count = 1;
      stepBattle(state, 0.1);
      expect(state.result).toMatchObject({ winner: 'A', reason: 'KING_SLAIN' });
      expect(forceOutcomes(state).find((o) => o.side === 'B')!.kingFate).toBe(
        'SLAIN',
      );
    });

    it('keeps guards and escorts next to their king', () => {
      const state = createBattle({
        attackers: [force('a', 40)],
        defenders: [force('b', 40)],
        seed: 'guard',
      });
      const king = state.units.find(
        (unit) => unit.side === 'A' && unit.type === 'KING',
      )!;
      const block = state.units.find(
        (unit) => unit.side === 'A' && unit.type === 'INFANTRY',
      )!;
      setStance(state, 'A', 'HOLD');
      setStance(state, 'B', 'HOLD');
      state.ai.B = false;
      orderUnits(state, [block.id], { kind: 'GUARD', targetId: king.id });
      for (let i = 0; i < 600; i += 1) stepBattle(state, 0.1);
      expect(Math.hypot(block.x - king.x, block.y - king.y)).toBeLessThan(140);
      setStance(state, 'A', 'ADVANCE');
      expect(block.order.kind).toBe('GUARD');
    });
  });

  it('can be fought out instantly with both sides under the AI', () => {
    const state = autoResolveBattle({
      attackers: [force('a', 60)],
      defenders: [force('b', 30)],
      seed: 'auto',
    });
    expect(state.result).not.toBeNull();
    expect(state.result!.winner).toBe('A');
  });

  it('starts shaken armies with less morale', () => {
    const base = createBattle({
      attackers: [force('a', 20)],
      defenders: [force('b', 20)],
      seed: 'm',
    });
    const shaken = createBattle({
      attackers: [force('a', 20)],
      defenders: [{ ...force('b', 20), moraleBonus: -15 }],
      seed: 'm',
    });
    const morale = (state: ReturnType<typeof createBattle>) =>
      state.units.find((u) => u.side === 'B' && u.type === 'INFANTRY')!.morale;
    expect(morale(shaken)).toBeLessThan(morale(base));
  });
});
