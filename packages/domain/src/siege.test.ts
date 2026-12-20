import { describe, expect, it } from 'vitest';
import { findCastle } from './castles.js';
import {
  estimateSiegeOdds,
  resolveSiege,
  siegeEngineForYear,
  type SiegeSetup,
} from './siege.js';

const citadel = findCastle('krak-des-chevaliers')!;
const smallCastle = findCastle('bran-castle')!;

function setup(
  partial: Partial<SiegeSetup> & Pick<SiegeSetup, 'castle'>,
): SiegeSetup {
  return { year: 1200, armySize: 'FIELD_ARMY', engines: 2, ...partial };
}

describe('siege engines by era', () => {
  it('moves from rams to trebuchets to cannons', () => {
    expect(siegeEngineForYear(1000)).toBe('RAM');
    expect(siegeEngineForYear(1100)).toBe('TREBUCHET');
    expect(siegeEngineForYear(1399)).toBe('TREBUCHET');
    expect(siegeEngineForYear(1453)).toBe('CANNON');
  });
});

describe('resolveSiege', () => {
  it('is deterministic for the same seed', () => {
    const input = setup({ castle: citadel });
    expect(resolveSiege(input, 'abc')).toEqual(resolveSiege(input, 'abc'));
  });

  it('produces consistent rounds', () => {
    const result = resolveSiege(setup({ castle: smallCastle }), 'seed');
    expect(result.rounds.length).toBeGreaterThan(0);
    expect(result.rounds.length).toBeLessThanOrEqual(6);
    for (const round of result.rounds) {
      expect(round.wallHealth).toBeGreaterThanOrEqual(0);
      expect(round.wallHealth).toBeLessThanOrEqual(100);
    }
    const last = result.rounds.at(-1)!;
    if (result.outcome === 'FALLEN') expect(last.wallHealth).toBe(0);
    if (result.outcome === 'SURRENDERED')
      expect(last.morale).toBeLessThanOrEqual(20);
    if (result.outcome === 'HELD') expect(result.rounds).toHaveLength(6);
  });

  it('favours big armies against weak castles and vice versa', () => {
    const strong = estimateSiegeOdds(
      setup({
        castle: smallCastle,
        armySize: 'IMPERIAL_HOST',
        engines: 6,
        year: 1453,
      }),
    );
    const weak = estimateSiegeOdds(
      setup({
        castle: citadel,
        armySize: 'RAIDING_PARTY',
        engines: 1,
        year: 1000,
      }),
    );
    expect(strong).toBeGreaterThan(0.95);
    expect(weak).toBeLessThan(0.1);
  });

  it('more engines never hurt the odds', () => {
    const few = estimateSiegeOdds(setup({ castle: citadel, engines: 1 }));
    const many = estimateSiegeOdds(setup({ castle: citadel, engines: 6 }));
    expect(many).toBeGreaterThanOrEqual(few);
  });

  it('forces a victory when scripted', () => {
    const hopeless = setup({
      castle: citadel,
      armySize: 'RAIDING_PARTY',
      engines: 1,
      year: 1000,
    });
    expect(resolveSiege(hopeless, 'x').outcome).toBe('HELD');
    const scripted = resolveSiege(hopeless, 'x', { scripted: true });
    expect(scripted.outcome).not.toBe('HELD');
    expect(scripted.scripted).toBe(true);
  });
});
