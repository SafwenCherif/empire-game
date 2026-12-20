import { describe, expect, it } from 'vitest';
import { findCastle } from './castles.js';
import {
  assaultChance,
  callReinforcements,
  chooseAttackerAction,
  chooseDefenderAction,
  createSiege,
  decreeSiege,
  estimateSiegeOdds,
  playRound,
  reinforcementDelay,
  siegeForceOutcomes,
  type SiegeForce,
  type SiegeSetup,
} from './siege.js';

const citadel = findCastle('krak-des-chevaliers')!;
const smallCastle = findCastle('bran-castle')!;

function force(
  soldiers: number,
  cannons: number,
  options: Partial<SiegeForce> = {},
): SiegeForce {
  return {
    empireId: options.empireId ?? 'a',
    name: options.name ?? 'Attackers',
    color: '#3f9d63',
    soldiers,
    cannons,
    condition: options.condition ?? 85,
    supply: options.supply ?? 18,
  };
}

function setup(
  partial: Partial<SiegeSetup> & Pick<SiegeSetup, 'castle'>,
): SiegeSetup {
  return { year: 1100, forces: [force(40, 10)], seed: 'seed', ...partial };
}

describe('siege rounds', () => {
  it('is deterministic for a seed', () => {
    const run = (): number[] => {
      const state = createSiege(setup({ castle: citadel }));
      const walls: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        playRound(state, 'BOMBARD', 'FIGHT');
        walls.push(Math.round(state.wall));
      }
      return walls;
    };
    expect(run()).toEqual(run());
  });

  it('bombardment wears the wall and the powder down; holding restores powder', () => {
    const state = createSiege(setup({ castle: smallCastle }));
    playRound(state, 'BOMBARD', 'FIGHT');
    expect(state.wall).toBeLessThan(100);
    expect(state.ammo).toBeLessThan(100);
    const spent = state.ammo;
    playRound(state, 'HOLD', 'FIGHT');
    expect(state.ammo).toBeGreaterThan(spent);
  });

  it('a storm on an intact wall is a poor bet; on a breach it is a good one', () => {
    const state = createSiege(
      setup({ castle: citadel, forces: [force(15, 3)] }),
    );
    const intact = assaultChance(state);
    state.wall = 10;
    expect(assaultChance(state)).toBeGreaterThan(intact);
    expect(intact).toBeLessThan(0.6);
  });

  it('lets the garrison surrender under a white flag, sparing lives', () => {
    const state = createSiege(setup({ castle: smallCastle }));
    const report = playRound(state, 'ACCEPT_PEACE', 'WHITE_FLAG');
    expect(state.outcome).toBe('PEACE');
    expect(report.attackerLosses).toBe(0);
    expect(state.garrisonDead).toBe(0);
  });

  it('a refused white flag does not end the siege', () => {
    const state = createSiege(setup({ castle: smallCastle }));
    playRound(state, 'BOMBARD', 'WHITE_FLAG');
    expect(state.outcome).toBeNull();
  });

  it('lets the besieger give up', () => {
    const state = createSiege(setup({ castle: smallCastle }));
    playRound(state, 'WITHDRAW', 'FIGHT');
    expect(state.outcome).toBe('HELD');
  });

  it('can be decreed either way', () => {
    const fall = createSiege(setup({ castle: citadel }));
    decreeSiege(fall, 'FALL');
    expect(fall.outcome).toBe('FALLEN');
    expect(fall.scripted).toBe(true);
    const hold = createSiege(setup({ castle: citadel }));
    decreeSiege(hold, 'HOLD');
    expect(hold.outcome).toBe('HELD');
  });
});

describe('reinforcements', () => {
  it('arrive after a delay that grows with distance, adding men and guns', () => {
    expect(reinforcementDelay(50)).toBe(1);
    expect(reinforcementDelay(900)).toBe(5);
    const state = createSiege(setup({ castle: smallCastle }));
    const before = { men: state.attackerMen, cannons: state.cannons };
    const pending = callReinforcements(
      state,
      force(20, 6, { empireId: 'ally', name: 'Ally' }),
      360,
    );
    expect(pending.arrivesRound).toBe(2);
    playRound(state, 'HOLD', 'FIGHT');
    const menBeforeArrival = state.attackerMen;
    expect(state.cannons).toBe(before.cannons);
    const report = playRound(state, 'HOLD', 'FIGHT');
    expect(report.reinforcementsArrived).toEqual(['Ally']);
    expect(state.attackerMen).toBeGreaterThan(menBeforeArrival + 15000);
    expect(state.cannons).toBe(before.cannons + 6);
    expect(siegeForceOutcomes(state)).toHaveLength(2);
  });
});

describe('supplies and relief', () => {
  it('starves a besieger that cannot make a breach', () => {
    const state = createSiege(
      setup({ castle: citadel, forces: [force(5, 1, { supply: 4 })] }),
    );
    for (let i = 0; i < 40 && !state.outcome; i += 1) {
      playRound(state, 'BOMBARD', 'REPAIR');
    }
    expect(state.outcome).toBe('HELD');
  });

  it('brings a relief army when the garrison calls for one', () => {
    const state = createSiege(setup({ castle: smallCastle }));
    playRound(state, 'HOLD', 'CALL_RELIEF');
    expect(state.reliefArrivesRound).toBe(4);
    const garrison = state.garrisonMen;
    playRound(state, 'HOLD', 'FIGHT');
    playRound(state, 'HOLD', 'FIGHT');
    const report = playRound(state, 'HOLD', 'FIGHT');
    expect(report.reliefArrived).toBe(true);
    expect(state.garrisonMen).toBeGreaterThan(garrison);
  });
});

describe('odds and the AI', () => {
  it('rewards guns and men', () => {
    const strong = estimateSiegeOdds(
      setup({ castle: smallCastle, forces: [force(60, 20)] }),
    );
    const weak = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(8, 2)] }),
    );
    expect(strong).toBeGreaterThan(0.85);
    expect(weak).toBeLessThan(0.25);
    const some = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(30, 8)] }),
    );
    const more = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(30, 16)] }),
    );
    expect(more).toBeGreaterThanOrEqual(some);
  });

  it('plays a sensible turn for the besieger and the garrison', () => {
    const state = createSiege(setup({ castle: citadel }));
    expect(chooseAttackerAction(state, 'WHITE_FLAG')).toBe('ACCEPT_PEACE');
    expect(chooseAttackerAction(state)).toBe('BOMBARD');
    state.garrisonMorale = 5;
    state.round = 3;
    expect(chooseDefenderAction(state)).toBe('WHITE_FLAG');
  });

  it('always reaches an outcome when both sides are played by the AI', () => {
    for (let seed = 0; seed < 10; seed += 1) {
      const state = createSiege(setup({ castle: citadel, seed: `s${seed}` }));
      for (let i = 0; i < 60 && !state.outcome; i += 1) {
        const defender = chooseDefenderAction(state);
        playRound(state, chooseAttackerAction(state, defender), defender);
      }
      expect(state.outcome).not.toBeNull();
    }
  });
});
