import type { Castle, CastleTier } from './castles.js';

/**
 * Sieges are played turn by turn (one turn is about a week). The besieger
 * chooses between bombarding, storming, holding to prepare, calling
 * reinforcements or withdrawing; the garrison repairs, sallies, calls for
 * relief or raises the white flag. Cannons are part of every siege, in every
 * year of the timeline.
 */

export const GARRISON_MEN: Readonly<Record<CastleTier, number>> = {
  CITADEL: 9000,
  FORTRESS: 5000,
  CASTLE: 2500,
};

/** Weeks of food in a castle's stores when the siege begins. */
export const GARRISON_FOOD: Readonly<Record<CastleTier, number>> = {
  CITADEL: 22,
  FORTRESS: 16,
  CASTLE: 12,
};

export const SIEGE_MAX_ROUNDS = 40;
export const MAX_SIEGE_SOLDIERS = 300;
export const MAX_SIEGE_CANNONS = 200;

export type SiegeOutcome = 'FALLEN' | 'SURRENDERED' | 'PEACE' | 'HELD';

export type AttackerAction =
  'BOMBARD' | 'STORM' | 'HOLD' | 'WITHDRAW' | 'ACCEPT_PEACE';

export type DefenderAction =
  'FIGHT' | 'REPAIR' | 'SORTIE' | 'CALL_RELIEF' | 'WHITE_FLAG';

export interface SiegeForce {
  empireId: string;
  name: string;
  color: string;
  /** Thousands of soldiers. */
  soldiers: number;
  cannons: number;
  /** 0-100, from the empire's mobilization assessment. */
  condition: number;
  /** Weeks of rations the army carries. */
  supply: number;
}

export interface SiegeSetup {
  castle: Castle;
  year: number;
  forces: readonly SiegeForce[];
  seed: string;
}

export interface PendingReinforcement {
  force: SiegeForce;
  arrivesRound: number;
}

export interface SiegeRoundReport {
  round: number;
  attackerAction: AttackerAction;
  defenderAction: DefenderAction;
  wallDamage: number;
  wallRepair: number;
  attackerLosses: number;
  garrisonLosses: number;
  /** Set when a storm was attempted. */
  assault: 'SUCCEEDED' | 'REPULSED' | null;
  reinforcementsArrived: string[];
  reliefArrived: boolean;
  notes: string[];
}

export interface SiegeState {
  castle: Castle;
  year: number;
  seed: string;
  rng: number;
  round: number;
  /** Wall integrity, 0-100. */
  wall: number;
  garrisonMen: number;
  garrisonStartMen: number;
  garrisonMorale: number;
  /** Weeks of food left in the castle. */
  garrisonFood: number;
  attackerMen: number;
  attackerStartMen: number;
  cannons: number;
  ammo: number;
  attackerMorale: number;
  attackerCondition: number;
  /** Weeks of rations left to the besiegers. */
  supply: number;
  forces: SiegeForce[];
  /** Men of each force at the moment it joined the siege (for casualties). */
  forceStartMen: number[];
  pending: PendingReinforcement[];
  reliefArrivesRound: number | null;
  attackerDead: number;
  garrisonDead: number;
  cannonsLost: number;
  outcome: SiegeOutcome | null;
  scripted: boolean;
  log: { round: number; text: string }[];
}

// ------------------------------------------------------------------ helpers

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function random(state: SiegeState): number {
  let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const conditionFactor = (condition: number): number =>
  0.55 + 0.55 * (condition / 100);

function log(state: SiegeState, text: string): void {
  state.log.push({ round: state.round, text });
  if (state.log.length > 60) state.log.shift();
}

function weightedCondition(
  currentMen: number,
  currentCondition: number,
  addedMen: number,
  addedCondition: number,
): number {
  const total = currentMen + addedMen;
  if (total <= 0) return currentCondition;
  return (currentMen * currentCondition + addedMen * addedCondition) / total;
}

/** Weeks it takes a column to reach the castle from `distanceKm` away. */
export function reinforcementDelay(distanceKm: number): number {
  return Math.max(1, Math.ceil(Math.max(0, distanceKm) / 180));
}

// ------------------------------------------------------------------ set-up

export function createSiege(setup: SiegeSetup): SiegeState {
  const { castle } = setup;
  const men = setup.forces.reduce(
    (sum, force) => sum + force.soldiers * 1000,
    0,
  );
  const cannons = setup.forces.reduce((sum, force) => sum + force.cannons, 0);
  const condition = men
    ? setup.forces.reduce(
        (sum, force) => sum + force.condition * force.soldiers * 1000,
        0,
      ) / men
    : 50;
  const lead = setup.forces[0];
  const garrison = GARRISON_MEN[castle.tier];
  const state: SiegeState = {
    castle,
    year: setup.year,
    seed: setup.seed,
    rng: hashSeed(`${setup.seed}|${castle.id}`),
    round: 0,
    wall: 100,
    garrisonMen: garrison,
    garrisonStartMen: garrison,
    garrisonMorale: clamp(60 + castle.defense * 2.5, 50, 90),
    garrisonFood: GARRISON_FOOD[castle.tier],
    attackerMen: men,
    attackerStartMen: men,
    cannons,
    ammo: 100,
    attackerMorale: clamp(40 + 0.5 * condition, 20, 95),
    attackerCondition: condition,
    supply: lead?.supply ?? 12,
    forces: [...setup.forces],
    forceStartMen: setup.forces.map((force) => force.soldiers * 1000),
    pending: [],
    reliefArrivesRound: null,
    attackerDead: 0,
    garrisonDead: 0,
    cannonsLost: 0,
    outcome: null,
    scripted: false,
    log: [],
  };
  log(
    state,
    `${lead?.name ?? 'The besiegers'} encamp before ${castle.name} with ${Math.round(men / 1000)}k men and ${cannons} cannons.`,
  );
  return state;
}

// ------------------------------------------------------------ reinforcements

/**
 * Calls an extra army to the siege. It arrives after a delay that depends on
 * how far away it marches from, and adds its men, guns and supplies then.
 */
export function callReinforcements(
  state: SiegeState,
  force: SiegeForce,
  distanceKm: number,
): PendingReinforcement {
  const pending: PendingReinforcement = {
    force: { ...force },
    arrivesRound: state.round + reinforcementDelay(distanceKm),
  };
  state.pending.push(pending);
  log(
    state,
    `${force.name} is called to the siege: ${Math.round(force.soldiers)}k men and ${force.cannons} cannons will arrive in week ${pending.arrivesRound}.`,
  );
  return pending;
}

// -------------------------------------------------------------- power maths

export function gunPower(state: SiegeState): number {
  return (
    2.2 *
    Math.pow(Math.max(0, state.cannons), 0.85) *
    (0.4 + 0.6 * (state.ammo / 100)) *
    conditionFactor(state.attackerCondition)
  );
}

function resistance(state: SiegeState): number {
  return state.castle.defense / 5;
}

/** Chance (0-1) that a storm launched right now carries the walls. */
export function assaultChance(state: SiegeState): number {
  const strength =
    state.attackerMen *
    conditionFactor(state.attackerCondition) *
    (0.4 + 0.6 * (state.attackerMorale / 100));
  const defence =
    state.garrisonMen *
    (0.5 + 0.5 * (state.garrisonMorale / 100)) *
    resistance(state) *
    (0.3 + state.wall / 60);
  if (defence <= 0) return 1;
  const ratio = strength / defence;
  return clamp((ratio * 1.2 - 1) / (ratio * 0.4), 0, 1);
}

// ------------------------------------------------------------------- the AI

/** What the garrison does when the player does not command it. */
export function chooseDefenderAction(state: SiegeState): DefenderAction {
  const hopeless =
    state.garrisonMorale < 18 ||
    state.garrisonMen < state.garrisonStartMen * 0.2 ||
    (state.wall < 12 && state.garrisonMorale < 45);
  if (hopeless && state.round >= 2) return 'WHITE_FLAG';
  if (
    state.reliefArrivesRound === null &&
    state.round >= 2 &&
    state.round % 3 === 2 &&
    random(state) < 0.7
  ) {
    return 'CALL_RELIEF';
  }
  if (state.wall < 60) return 'REPAIR';
  if (state.ammo > 60 && random(state) < 0.3) return 'SORTIE';
  return 'FIGHT';
}

/**
 * A reasonable besieger: batter the wall, rest when the powder runs low,
 * storm once a breach is open and the odds are good, accept a surrender.
 */
export function chooseAttackerAction(
  state: SiegeState,
  defender: DefenderAction = 'FIGHT',
): AttackerAction {
  if (defender === 'WHITE_FLAG') return 'ACCEPT_PEACE';
  if (state.supply <= 0 || state.attackerMorale < 8) return 'WITHDRAW';
  if (assaultChance(state) > 0.72 && state.wall < 55) return 'STORM';
  if (state.ammo < 22 && state.cannons > 0) return 'HOLD';
  if (state.cannons === 0) return state.supply > 3 ? 'HOLD' : 'WITHDRAW';
  return 'BOMBARD';
}

// ------------------------------------------------------------------- a turn

function arrivals(state: SiegeState, report: SiegeRoundReport): void {
  const arrived = state.pending.filter(
    (entry) => entry.arrivesRound <= state.round,
  );
  state.pending = state.pending.filter(
    (entry) => entry.arrivesRound > state.round,
  );
  for (const { force } of arrived) {
    const men = force.soldiers * 1000;
    state.attackerCondition = weightedCondition(
      state.attackerMen,
      state.attackerCondition,
      men,
      force.condition,
    );
    state.attackerMen += men;
    state.attackerStartMen += men;
    state.cannons += force.cannons;
    state.forces.push(force);
    state.forceStartMen.push(men);
    state.attackerMorale = Math.min(100, state.attackerMorale + 8);
    state.supply += Math.min(6, Math.round(force.supply * 0.3));
    state.ammo = Math.min(100, state.ammo + 15);
    report.reinforcementsArrived.push(force.name);
    report.notes.push(
      `${force.name} marches into camp with ${Math.round(force.soldiers)}k men and ${force.cannons} cannons.`,
    );
    log(state, `${force.name} joins the siege.`);
  }
  if (
    state.reliefArrivesRound !== null &&
    state.reliefArrivesRound <= state.round
  ) {
    state.reliefArrivesRound = null;
    const relief = Math.round(state.garrisonStartMen * 0.5);
    state.garrisonMen += relief;
    state.garrisonMorale = Math.min(100, state.garrisonMorale + 25);
    const harried = Math.round(
      state.attackerMen * (0.03 + 0.04 * random(state)),
    );
    state.attackerMen -= harried;
    state.attackerDead += harried;
    state.attackerMorale = Math.max(0, state.attackerMorale - 8);
    state.ammo = Math.max(0, state.ammo - 12);
    report.reliefArrived = true;
    report.attackerLosses += harried;
    report.notes.push(
      'A relief army reaches the castle and harries the besiegers’ camp.',
    );
    log(state, 'A relief army reaches the castle.');
  }
}

/**
 * Plays one turn. The garrison's choice is `defender` (use
 * `chooseDefenderAction` when nobody commands it) and the besieger's is
 * `attacker`.
 */
export function playRound(
  state: SiegeState,
  attacker: AttackerAction,
  defender: DefenderAction,
): SiegeRoundReport {
  const report: SiegeRoundReport = {
    round: state.round + 1,
    attackerAction: attacker,
    defenderAction: defender,
    wallDamage: 0,
    wallRepair: 0,
    attackerLosses: 0,
    garrisonLosses: 0,
    assault: null,
    reinforcementsArrived: [],
    reliefArrived: false,
    notes: [],
  };
  if (state.outcome) return report;
  state.round += 1;
  arrivals(state, report);

  // The garrison acts first.
  if (defender === 'WHITE_FLAG') {
    if (attacker === 'ACCEPT_PEACE') {
      state.outcome = 'PEACE';
      report.notes.push(
        'The offer is accepted: the gates open and every life is spared.',
      );
      log(state, 'Peace is made; the castle changes hands without a storm.');
      return report;
    }
    report.notes.push(
      'The white flag is ignored. The garrison fights on, bitter.',
    );
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 4);
  } else if (defender === 'REPAIR') {
    const repair = 8 + 7 * random(state);
    state.wall = Math.min(100, state.wall + repair);
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 1.5);
    report.wallRepair = Math.round(repair);
    report.notes.push(
      'Masons and townsfolk work through the night to patch the wall.',
    );
  } else if (defender === 'CALL_RELIEF') {
    if (state.reliefArrivesRound === null) {
      state.reliefArrivesRound = state.round + 3;
      report.notes.push(
        'Riders slip through the lines to call for a relief army.',
      );
    }
  } else if (defender === 'SORTIE') {
    const wins = random(state) < 0.55;
    const hit = Math.round(state.attackerMen * (wins ? 0.03 : 0.01));
    const lost = Math.round(state.garrisonMen * (wins ? 0.03 : 0.1));
    state.attackerMen -= hit;
    state.attackerDead += hit;
    state.garrisonMen -= lost;
    state.garrisonDead += lost;
    report.attackerLosses += hit;
    report.garrisonLosses += lost;
    if (wins) {
      state.ammo = Math.max(0, state.ammo - 10);
      state.garrisonMorale = Math.min(100, state.garrisonMorale + 5);
      const spiked = state.cannons > 1 && random(state) < 0.4 ? 1 : 0;
      state.cannons -= spiked;
      state.cannonsLost += spiked;
      report.notes.push(
        spiked
          ? 'A sortie burns powder and spikes a cannon before it is driven back.'
          : 'A sortie burns powder carts before it is driven back.',
      );
    } else {
      state.garrisonMorale = Math.max(0, state.garrisonMorale - 5);
      report.notes.push('A sortie is cut down outside the gates.');
    }
  } else {
    state.garrisonMorale = Math.min(100, state.garrisonMorale + 1);
    const harass = Math.round(state.attackerMen * 0.004);
    state.attackerMen -= harass;
    state.attackerDead += harass;
    report.attackerLosses += harass;
  }

  // Then the besieger.
  const resist = resistance(state);
  if (attacker === 'WITHDRAW') {
    state.outcome = 'HELD';
    report.notes.push('The besiegers strike camp and march away.');
    log(state, 'The siege is lifted.');
    return report;
  }

  if (attacker === 'BOMBARD' && state.cannons > 0) {
    const damage =
      (gunPower(state) * 2.4 * (0.7 + 0.6 * random(state))) / resist;
    state.wall = Math.max(0, state.wall - damage);
    state.ammo = Math.max(0, state.ammo - (14 + 6 * random(state)));
    state.garrisonMorale = Math.max(
      0,
      state.garrisonMorale - (damage * 0.25 + 1.5),
    );
    const killed = Math.round(Math.min(state.garrisonMen, damage * 6));
    state.garrisonMen -= killed;
    state.garrisonDead += killed;
    report.garrisonLosses += killed;
    report.wallDamage = Math.round(damage);
    const burst = random(state) < 0.04 * Math.min(6, state.cannons / 4) ? 1 : 0;
    state.cannons -= burst;
    state.cannonsLost += burst;
    report.notes.push(
      burst
        ? 'The guns thunder; one bursts its barrel.'
        : 'The guns thunder against the walls.',
    );
  } else if (attacker === 'STORM') {
    const chance = assaultChance(state);
    const wins = random(state) < chance;
    report.assault = wins ? 'SUCCEEDED' : 'REPULSED';
    const exposure = 0.5 + state.wall / 100;
    const attackerLoss = Math.round(
      state.attackerMen *
        (wins ? 0.04 : 0.1) *
        exposure *
        (0.8 + 0.4 * random(state)),
    );
    const garrisonLoss = Math.round(
      state.garrisonMen * (wins ? 0.5 : 0.15) * (0.8 + 0.4 * random(state)),
    );
    state.attackerMen = Math.max(0, state.attackerMen - attackerLoss);
    state.attackerDead += attackerLoss;
    state.garrisonMen = Math.max(0, state.garrisonMen - garrisonLoss);
    state.garrisonDead += garrisonLoss;
    report.attackerLosses += attackerLoss;
    report.garrisonLosses += garrisonLoss;
    if (wins) {
      state.outcome = 'FALLEN';
      report.notes.push('The storm carries the walls: the castle falls.');
      log(state, 'The castle is taken by storm.');
      return report;
    }
    state.attackerMorale = Math.max(0, state.attackerMorale - 12);
    state.garrisonMorale = Math.min(100, state.garrisonMorale + 8);
    state.wall = Math.max(0, state.wall - 4);
    report.notes.push(
      'The assault is thrown back from the walls with heavy loss.',
    );
  } else {
    // Holding: rest, resupply the guns, take stock.
    state.ammo = Math.min(100, state.ammo + 35);
    state.attackerMorale = Math.min(100, state.attackerMorale + 8);
    state.attackerCondition = Math.min(100, state.attackerCondition + 3);
    if (defender !== 'REPAIR') state.wall = Math.min(100, state.wall + 4);
    report.notes.push(
      attacker === 'ACCEPT_PEACE'
        ? 'No flag flies; the besiegers wait.'
        : 'The besiegers hold their lines, rest and bring up powder.',
    );
  }

  // Upkeep: rations run down on both sides.
  state.supply -= 1;
  state.garrisonFood -= 1;
  if (state.supply < 0) {
    const starved = Math.round(state.attackerMen * 0.03);
    state.attackerMen -= starved;
    state.attackerDead += starved;
    report.attackerLosses += starved;
    state.attackerMorale = Math.max(0, state.attackerMorale - 12);
    report.notes.push(
      'The besiegers’ rations are spent; men sicken and desert.',
    );
  }
  if (state.garrisonFood < 0) {
    const starved = Math.round(state.garrisonMen * 0.03);
    state.garrisonMen -= starved;
    state.garrisonDead += starved;
    report.garrisonLosses += starved;
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 10);
    report.notes.push('Famine grips the castle.');
  }

  // Endings that need nobody's choice.
  if (state.garrisonMorale <= 5 || state.garrisonMen <= 50) {
    state.outcome = 'SURRENDERED';
    report.notes.push('The garrison, broken, lays down its arms.');
    log(state, 'The garrison surrenders.');
  } else if (
    state.attackerMorale <= 3 ||
    state.attackerMen < state.attackerStartMen * 0.12 ||
    (state.supply < -2 && state.pending.length === 0)
  ) {
    state.outcome = 'HELD';
    report.notes.push(
      'The besieging army disintegrates and the siege collapses.',
    );
    log(state, 'The siege collapses.');
  } else if (state.round >= SIEGE_MAX_ROUNDS) {
    state.outcome = 'HELD';
    report.notes.push('Winter closes in and the siege is abandoned.');
  }
  return report;
}

/** The sovereign overrules fate: the castle falls, or holds. */
export function decreeSiege(state: SiegeState, result: 'FALL' | 'HOLD'): void {
  if (state.outcome) return;
  state.scripted = true;
  if (result === 'FALL') {
    state.wall = 0;
    state.outcome = 'FALLEN';
    log(state, 'The fall of the castle is decreed.');
  } else {
    state.outcome = 'HELD';
    log(state, 'It is decreed that the castle holds.');
  }
}

// --------------------------------------------------------------- the result

export interface SiegeForceOutcome {
  empireId: string;
  name: string;
  startMen: number;
  deadMen: number;
  cannonsLost: number;
}

/** Casualties per empire, shared out by each force's share of the men. */
export function siegeForceOutcomes(state: SiegeState): SiegeForceOutcome[] {
  const totalStart =
    state.forceStartMen.reduce((sum, men) => sum + men, 0) || 1;
  const totalCannons =
    state.forces.reduce((sum, force) => sum + force.cannons, 0) || 1;
  return state.forces.map((force, index) => {
    const share = state.forceStartMen[index]! / totalStart;
    return {
      empireId: force.empireId,
      name: force.name,
      startMen: Math.round(state.forceStartMen[index]!),
      deadMen: Math.round(state.attackerDead * share),
      cannonsLost: Math.round(
        state.cannonsLost * (force.cannons / totalCannons),
      ),
    };
  });
}

/** Share of simulated sieges (0-1) in which the castle is taken. */
export function estimateSiegeOdds(setup: SiegeSetup, samples = 100): number {
  let wins = 0;
  for (let index = 0; index < samples; index += 1) {
    const state = createSiege({ ...setup, seed: `odds-${index}` });
    for (
      let guard = 0;
      guard < SIEGE_MAX_ROUNDS + 2 && !state.outcome;
      guard += 1
    ) {
      const defender = chooseDefenderAction(state);
      playRound(state, chooseAttackerAction(state, defender), defender);
    }
    if (state.outcome && state.outcome !== 'HELD') wins += 1;
  }
  return wins / samples;
}
