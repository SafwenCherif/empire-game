import type { Castle } from './castles.js';

export const SIEGE_ENGINES = ['RAM', 'TREBUCHET', 'CANNON'] as const;
export type SiegeEngine = (typeof SIEGE_ENGINES)[number];

/** Siege technology available in a given year. */
export function siegeEngineForYear(year: number): SiegeEngine {
  if (year < 1100) return 'RAM';
  if (year < 1400) return 'TREBUCHET';
  return 'CANNON';
}

export const SIEGE_ENGINE_POWER: Readonly<Record<SiegeEngine, number>> = {
  RAM: 1,
  TREBUCHET: 1.5,
  CANNON: 2.2,
};

export const ARMY_SIZES = [
  'RAIDING_PARTY',
  'FIELD_ARMY',
  'GRAND_ARMY',
  'IMPERIAL_HOST',
] as const;
export type ArmySize = (typeof ARMY_SIZES)[number];

export const ARMY_POWER: Readonly<Record<ArmySize, number>> = {
  RAIDING_PARTY: 3,
  FIELD_ARMY: 5,
  GRAND_ARMY: 8,
  IMPERIAL_HOST: 12,
};

export const MIN_SIEGE_ENGINES = 1;
export const MAX_SIEGE_ENGINES = 6;
export const SIEGE_ROUNDS = 6;

export type SiegeOutcome = 'FALLEN' | 'SURRENDERED' | 'HELD';

export interface SiegeSetup {
  castle: Castle;
  year: number;
  armySize: ArmySize;
  engines: number;
}

export interface SiegeRound {
  round: number;
  /** Wall damage dealt this round (0-100 scale). */
  damage: number;
  /** Wall integrity after the round, 0-100. */
  wallHealth: number;
  /** Garrison morale after the round, 0-100. */
  morale: number;
  /** The garrison sallied out and repaired part of the wall. */
  sortie: boolean;
  /** The wall dropped below half for the first time this round. */
  breach: boolean;
}

export interface SiegeResult {
  engine: SiegeEngine;
  outcome: SiegeOutcome;
  rounds: SiegeRound[];
  seed: string;
  /** True when the outcome was forced to a victory (historical decree). */
  scripted: boolean;
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(initial: number): () => number {
  let state = initial;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function simulate(
  setup: SiegeSetup,
  seed: string,
  boost: number,
): Omit<SiegeResult, 'scripted'> {
  const engine = siegeEngineForYear(setup.year);
  const engines = clamp(
    Math.round(setup.engines),
    MIN_SIEGE_ENGINES,
    MAX_SIEGE_ENGINES,
  );
  const power =
    ARMY_POWER[setup.armySize] + engines * SIEGE_ENGINE_POWER[engine];
  const resistance = setup.castle.defense / 5;
  const sortieChance = 0.2 + 0.03 * setup.castle.defense;
  const random = mulberry32(hashSeed(`${seed}|${setup.castle.id}`));

  let wall = 100;
  let morale = 100;
  let breached = false;
  const rounds: SiegeRound[] = [];
  let outcome: SiegeOutcome = 'HELD';

  for (let round = 1; round <= SIEGE_ROUNDS; round += 1) {
    const damage = (power * 2.4 * boost * (0.7 + 0.6 * random())) / resistance;
    const sortie = random() < sortieChance;
    const repair = sortie ? 4 + 6 * random() : 0;
    wall = clamp(wall - damage + repair, 0, 100);
    morale = clamp(
      morale - damage * 0.35 - round * 1.5 + (sortie ? 3 : 0),
      0,
      100,
    );
    const breach = !breached && wall < 50;
    if (breach) breached = true;
    rounds.push({
      round,
      damage: Math.round(damage),
      wallHealth: Math.round(wall),
      morale: Math.round(morale),
      sortie,
      breach,
    });
    if (wall <= 0) {
      outcome = 'FALLEN';
      break;
    }
    if (morale <= 20) {
      outcome = 'SURRENDERED';
      break;
    }
  }
  return { engine, outcome, rounds, seed };
}

/**
 * Plays out a siege deterministically for a seed, so the same siege can be
 * replayed. With `scripted`, the attackers are given whatever advantage it
 * takes for the castle to fall (for recreating known history).
 */
export function resolveSiege(
  setup: SiegeSetup,
  seed: string,
  options: { scripted?: boolean } = {},
): SiegeResult {
  const natural = simulate(setup, seed, 1);
  if (!options.scripted || natural.outcome !== 'HELD') {
    return { ...natural, scripted: false };
  }
  for (const boost of [1.5, 2, 3, 4, 6, 10, 20]) {
    const forced = simulate(setup, seed, boost);
    if (forced.outcome !== 'HELD') return { ...forced, scripted: true };
  }
  const last = simulate(setup, seed, 50);
  return { ...last, scripted: true };
}

/** Share of simulated sieges (0-1) in which the castle does not hold. */
export function estimateSiegeOdds(setup: SiegeSetup, samples = 200): number {
  let wins = 0;
  for (let index = 0; index < samples; index += 1) {
    if (resolveSiege(setup, `odds-${index}`).outcome !== 'HELD') wins += 1;
  }
  return wins / samples;
}
