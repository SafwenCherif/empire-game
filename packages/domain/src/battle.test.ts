import { describe, expect, it } from 'vitest';
import {
  autoResolveBattle,
  createBattle,
  declareVictory,
  forceOutcomes,
  orderGroupMove,
  orderUnits,
  planBattleLine,
  setFormation,
  setStance,
  stepBattle,
  unitAt,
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

describe('formations and battle lines', () => {
  const field = () =>
    createBattle({
      attackers: [force('a', 40, { cannons: 6 })],
      defenders: [force('b', 40)],
      seed: 'line',
    });

  it('keeps blocks in their places when a group moves', () => {
    const state = field();
    const pair = state.units
      .filter((unit) => unit.side === 'A' && unit.type === 'INFANTRY')
      .slice(4, 6);
    const gap = pair[0]!.y - pair[1]!.y;
    orderGroupMove(
      state,
      pair.map((unit) => unit.id),
      600,
      450,
    );
    expect(pair[0]!.order.y! - pair[1]!.order.y!).toBeCloseTo(gap);
  });

  it('draws blocks up along a line, facing the enemy, without piling up', () => {
    const state = field();
    const foot = state.units.filter(
      (unit) => unit.side === 'A' && unit.type === 'INFANTRY',
    );
    const slots = planBattleLine(foot, { x: 500, y: 200 }, { x: 500, y: 700 });
    expect(slots).toHaveLength(foot.length);
    expect(Math.cos(slots[0]!.face)).toBeCloseTo(1);
    for (const a of slots) {
      for (const b of slots) {
        if (a.id !== b.id) {
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(15);
        }
      }
    }
  });

  it('only allows formations that suit the troops', () => {
    const state = field();
    const guns = state.units.find((unit) => unit.type === 'CANNON')!;
    const horse = state.units.find((unit) => unit.type === 'CAVALRY')!;
    setFormation(state, [guns.id, horse.id], 'WEDGE');
    expect(guns.formation).toBe('LINE');
    expect(horse.formation).toBe('WEDGE');
  });

  it('hurts men when the ball lands, not when the gun fires', () => {
    const state = field();
    setStance(state, 'A', 'HOLD');
    setStance(state, 'B', 'HOLD');
    state.ai.B = false;
    const guns = state.units.find((unit) => unit.type === 'CANNON')!;
    guns.x = 900;
    guns.cooldown = 0;
    const men = () =>
      state.units
        .filter((unit) => unit.side === 'B')
        .reduce((sum, unit) => sum + unit.count, 0);
    const before = men();
    stepBattle(state, 0.1);
    expect(state.fx.some((fx) => fx.kind === 'shot')).toBe(true);
    expect(men()).toBe(before);
    for (let i = 0; i < 12; i += 1) stepBattle(state, 0.1);
    expect(men()).toBeLessThan(before);
  });
});
