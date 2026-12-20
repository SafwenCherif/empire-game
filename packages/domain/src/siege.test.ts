import { describe, expect, it } from 'vitest';
import { findCastle } from './castles.js';
import {
  applyFieldBattle,
  assaultChance,
  callReinforcements,
  chooseAttackerAction,
  chooseDefenderAction,
  createSiege,
  decreeSiege,
  estimateSiegeOdds,
  fieldBattleSides,
  gunPower,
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
  it('rewards guns, men and supplies, and cannon alone is not enough', () => {
    const strong = estimateSiegeOdds(
      setup({ castle: smallCastle, forces: [force(60, 20)] }),
    );
    expect(strong).toBeGreaterThan(0.85);
    const guns = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(60, 30)] }),
    );
    const fewGuns = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(60, 4)] }),
    );
    expect(guns).toBeGreaterThan(fewGuns);
    // A mighty battery with almost no food to wait on a strong castle fails.
    const hungry = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(60, 12, { supply: 4 })] }),
    );
    expect(hungry).toBeLessThan(0.15);
    const sick = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(60, 12, { condition: 20 })] }),
    );
    const healthy = estimateSiegeOdds(
      setup({ castle: citadel, forces: [force(60, 12, { condition: 90 })] }),
    );
    expect(healthy).toBeGreaterThanOrEqual(sick);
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

describe('food, water, health and weather', () => {
  it('a blockade drains the castle faster than a bombardment does', () => {
    const a = createSiege(setup({ castle: citadel, seed: 'w' }));
    const b = createSiege(setup({ castle: citadel, seed: 'w' }));
    for (let i = 0; i < 4; i += 1) {
      playRound(a, 'BLOCKADE', 'FIGHT');
      playRound(b, 'BOMBARD', 'FIGHT');
    }
    expect(a.garrisonFood).toBeLessThan(b.garrisonFood);
    expect(a.garrisonWater).toBeLessThan(b.garrisonWater);
  });

  it('starves out a castle when the besiegers can outwait it', () => {
    const state = createSiege(
      setup({ castle: smallCastle, forces: [force(20, 0, { supply: 40 })] }),
    );
    for (let i = 0; i < 40 && !state.outcome; i += 1) {
      const defender = chooseDefenderAction(state);
      playRound(
        state,
        defender === 'OPEN_BATTLE'
          ? 'BLOCKADE'
          : chooseAttackerAction(state, defender),
        defender,
      );
    }
    expect(['SURRENDERED', 'PEACE', 'FALLEN']).toContain(state.outcome);
  });

  it('thirst and hunger wreck the health of those inside', () => {
    const state = createSiege(setup({ castle: smallCastle }));
    state.garrisonWater = 0;
    state.garrisonFood = 0;
    const health = state.garrisonHealth;
    playRound(state, 'HOLD', 'FIGHT');
    expect(state.garrisonHealth).toBeLessThan(health - 5);
    expect(state.citizensDead).toBeGreaterThan(0);
  });

  it('rain and storms spoil the guns', () => {
    const state = createSiege(setup({ castle: citadel }));
    expect(gunPower(state, 'RAIN')).toBeLessThan(gunPower(state, 'CLEAR'));
    expect(gunPower(state, 'STORM')).toBeLessThan(gunPower(state, 'RAIN'));
  });

  it('rolls weather that suits the season', () => {
    const state = createSiege(setup({ castle: citadel, seed: 'sea' }));
    state.startSeason = 3; // winter
    const seen = new Set<string>();
    for (let i = 0; i < 12; i += 1) {
      playRound(state, 'HOLD', 'FIGHT');
      seen.add(state.weather);
    }
    expect(seen.has('HEAT')).toBe(false);
    expect(
      [...seen].some((weather) => weather === 'SNOW' || weather === 'STORM'),
    ).toBe(true);
  });

  it('the garrison raises the white flag to save lives when the town is dying', () => {
    const state = createSiege(setup({ castle: citadel }));
    state.round = 4;
    state.citizensDead = Math.round(state.citizensStart * 0.3);
    expect(chooseDefenderAction(state)).toBe('WHITE_FLAG');
  });
});

describe('open battle', () => {
  it('opens a field battle only when the challenge is accepted', () => {
    const accepted = createSiege(setup({ castle: smallCastle }));
    const report = playRound(accepted, 'ACCEPT_BATTLE', 'OPEN_BATTLE');
    expect(report.fieldBattle).toBe(true);
    expect(accepted.outcome).toBeNull();
    const refused = createSiege(setup({ castle: smallCastle }));
    expect(playRound(refused, 'BOMBARD', 'OPEN_BATTLE').fieldBattle).toBe(
      false,
    );
  });

  it('captures the castle if the garrison loses in the field, and breaks the siege if it wins', () => {
    const lost = createSiege(setup({ castle: smallCastle }));
    applyFieldBattle(lost, {
      winner: 'ATTACKERS',
      attackerDead: 3000,
      garrisonDead: 2000,
      cannonsLost: 1,
    });
    expect(lost.outcome).toBe('FALLEN');
    expect(lost.decidedInField).toBe(true);
    expect(lost.attackerDead).toBe(3000);

    const won = createSiege(setup({ castle: smallCastle }));
    applyFieldBattle(won, {
      winner: 'GARRISON',
      attackerDead: 9000,
      garrisonDead: 500,
      cannonsLost: 0,
    });
    expect(won.outcome).toBe('HELD');

    const draw = createSiege(setup({ castle: smallCastle }));
    applyFieldBattle(draw, {
      winner: 'DRAW',
      attackerDead: 500,
      garrisonDead: 500,
      cannonsLost: 0,
    });
    expect(draw.outcome).toBeNull();
    const sides = fieldBattleSides(draw);
    expect(sides.garrisonSoldiers).toBeGreaterThan(0);
    expect(sides.garrisonCannons).toBeGreaterThan(0);
  });
});
