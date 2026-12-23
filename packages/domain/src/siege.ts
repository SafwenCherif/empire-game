import type { Castle, CastleTier } from './castles.js';

/**
 * Sieges are played turn by turn (one turn is about a week). A castle does not
 * fall to cannon alone: its food, water and the health of everyone inside, the
 * weather, and the besiegers' own supplies and health all decide the outcome.
 * The besieger can bombard, tighten the blockade, storm, hold and prepare,
 * call reinforcements, accept an offer of battle or a white flag, or
 * withdraw. The garrison can repair, sally, call for relief, challenge the
 * besiegers to open battle, or raise the white flag to save lives. Cannons
 * are part of every siege, in every year of the timeline.
 */

export const GARRISON_MEN: Readonly<Record<CastleTier, number>> = {
  CITADEL: 9000,
  FORTRESS: 5000,
  CASTLE: 2500,
};

/** Weeks of food in a castle's stores when the siege begins (before the
 * variation between individual castles). */
export const GARRISON_FOOD: Readonly<Record<CastleTier, number>> = {
  CITADEL: 22,
  FORTRESS: 16,
  CASTLE: 12,
};

/** Weeks of water in wells and cisterns. */
export const GARRISON_WATER: Readonly<Record<CastleTier, number>> = {
  CITADEL: 24,
  FORTRESS: 17,
  CASTLE: 12,
};

/** Townsfolk sheltering behind the walls. */
export const CITIZENS: Readonly<Record<CastleTier, number>> = {
  CITADEL: 5000,
  FORTRESS: 2500,
  CASTLE: 900,
};

/** Guns mounted on the walls (used if the garrison offers open battle). */
export const CASTLE_GUNS: Readonly<Record<CastleTier, number>> = {
  CITADEL: 8,
  FORTRESS: 5,
  CASTLE: 3,
};

export const SIEGE_MAX_ROUNDS = 40;
/** Powder one gun on the walls uses in a week. */
export const POWDER_ON_WALLS = 6;
export const MAX_SIEGE_SOLDIERS = 300;
export const MAX_SIEGE_CANNONS = 200;

export type SiegeOutcome = 'FALLEN' | 'SURRENDERED' | 'PEACE' | 'HELD';
export type Weather = 'CLEAR' | 'RAIN' | 'STORM' | 'SNOW' | 'HEAT';
export type Season = 'SPRING' | 'SUMMER' | 'AUTUMN' | 'WINTER';

export type AttackerAction =
  | 'BOMBARD'
  | 'BLOCKADE'
  | 'STORM'
  | 'HOLD'
  | 'WITHDRAW'
  | 'ACCEPT_PEACE'
  | 'ACCEPT_BATTLE';

export type DefenderAction =
  'FIGHT' | 'REPAIR' | 'SORTIE' | 'CALL_RELIEF' | 'OPEN_BATTLE' | 'WHITE_FLAG';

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
  /** 0-100, from the army's stats; when missing, `condition` stands in. */
  morale?: number;
}

export interface SiegeSetup {
  castle: Castle;
  year: number;
  forces: readonly SiegeForce[];
  seed: string;
  /**
   * The real garrison and stores of a castle in a campaign. Without it, the
   * castle gets the usual garrison for its size.
   */
  garrison?: GarrisonSetup;
  /** Strength of one cannon (default 1), for armies with very many guns. */
  gunScale?: number;
}

export interface GarrisonSetup {
  men: number;
  cannons: number;
  foodWeeks: number;
  wall: number;
  /** Soldiers outside who could come to the rescue. */
  relief: number;
  /** Most soldiers the castle has room and wells for. */
  room?: number;
  /** Powder for the guns on the walls. */
  powder?: number;
}

export interface PendingReinforcement {
  force: SiegeForce;
  arrivesRound: number;
}

export interface SiegeRoundReport {
  round: number;
  attackerAction: AttackerAction;
  defenderAction: DefenderAction;
  weather: Weather;
  wallDamage: number;
  wallRepair: number;
  attackerLosses: number;
  garrisonLosses: number;
  citizenLosses: number;
  /** Set when a storm was attempted. */
  assault: 'SUCCEEDED' | 'REPULSED' | null;
  /** The garrison challenged the besiegers and they accepted: fight it out. */
  fieldBattle: boolean;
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
  startSeason: number;
  weather: Weather;
  /** Wall integrity, 0-100. */
  wall: number;
  garrisonMen: number;
  garrisonStartMen: number;
  garrisonMorale: number;
  /** Weeks of food left in the castle. */
  garrisonFood: number;
  /** Weeks of water left in the castle. */
  garrisonWater: number;
  waterCapacity: number;
  /** 0-100: the health of everyone inside (soldiers and townsfolk). */
  garrisonHealth: number;
  citizens: number;
  citizensStart: number;
  citizensDead: number;
  attackerMen: number;
  attackerStartMen: number;
  cannons: number;
  ammo: number;
  attackerMorale: number;
  /** 0-100: health and fitness of the besieging army. */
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
  /** True when the castle was decided by a battle in the open field. */
  decidedInField: boolean;
  gunScale: number;
  /** Guns on the walls. */
  garrisonCannons: number;
  /** Men outside who can still march to the rescue; null = always enough. */
  reliefPool: number | null;
  /** Men who already came in from outside. */
  reliefUsed: number;
  /** Weeks a relief army needs to get here (3 when nobody has worked it out). */
  reliefWeeks?: number;
  /** Most soldiers the castle has room for. */
  room?: number;
  /** Powder left for the guns on the walls. Without it they stay silent. */
  garrisonPowder?: number;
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

// ------------------------------------------------------------------ weather

export const SEASONS: readonly Season[] = [
  'SPRING',
  'SUMMER',
  'AUTUMN',
  'WINTER',
];

/** The season in a given week of the siege. */
export function seasonAt(
  state: Pick<SiegeState, 'startSeason'>,
  round: number,
): Season {
  return SEASONS[(state.startSeason + Math.floor(round / 13)) % 4]!;
}

const WEATHER_ODDS: Readonly<Record<Season, readonly [Weather, number][]>> = {
  SPRING: [
    ['CLEAR', 0.5],
    ['RAIN', 0.38],
    ['STORM', 0.12],
  ],
  SUMMER: [
    ['CLEAR', 0.55],
    ['HEAT', 0.3],
    ['STORM', 0.1],
    ['RAIN', 0.05],
  ],
  AUTUMN: [
    ['CLEAR', 0.3],
    ['RAIN', 0.5],
    ['STORM', 0.2],
  ],
  WINTER: [
    ['CLEAR', 0.25],
    ['SNOW', 0.5],
    ['STORM', 0.25],
  ],
};

export interface WeatherEffects {
  /** Multiplies the power of the guns (wet powder, wind). */
  guns: number;
  /** Multiplies the chance of a storm succeeding. */
  assault: number;
  /** Weekly change to the besiegers' health. */
  attackerHealth: number;
  /** How much faster the besiegers eat through supplies. */
  supplyUse: number;
  /** Weekly change to the castle's water (rain fills the cisterns). */
  water: number;
  /** How much faster the castle eats through food. */
  foodUse: number;
  /** Weekly change to the health of those inside. */
  garrisonHealth: number;
}

export const WEATHER_EFFECTS: Readonly<Record<Weather, WeatherEffects>> = {
  CLEAR: {
    guns: 1,
    assault: 1,
    attackerHealth: 0,
    supplyUse: 1,
    water: 0,
    foodUse: 1,
    garrisonHealth: 0,
  },
  RAIN: {
    guns: 0.75,
    assault: 0.9,
    attackerHealth: -1.2,
    supplyUse: 1,
    water: 1.2,
    foodUse: 1,
    garrisonHealth: 0,
  },
  STORM: {
    guns: 0.5,
    assault: 0.8,
    attackerHealth: -2.2,
    supplyUse: 1,
    water: 0.8,
    foodUse: 1,
    garrisonHealth: -0.5,
  },
  SNOW: {
    guns: 0.85,
    assault: 0.85,
    attackerHealth: -3,
    supplyUse: 1.3,
    water: 0.4,
    foodUse: 1.15,
    garrisonHealth: -1,
  },
  HEAT: {
    guns: 1,
    assault: 0.95,
    attackerHealth: -1,
    supplyUse: 1,
    water: 0,
    foodUse: 1,
    garrisonHealth: -0.5,
  },
};

function rollWeather(state: SiegeState): Weather {
  const odds = WEATHER_ODDS[seasonAt(state, state.round)];
  const roll = random(state);
  let total = 0;
  for (const [weather, chance] of odds) {
    total += chance;
    if (roll <= total) return weather;
  }
  return odds[0]![0];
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
  const spirit = men
    ? setup.forces.reduce(
        (sum, force) =>
          sum + (force.morale ?? force.condition) * force.soldiers * 1000,
        0,
      ) / men
    : 50;
  const lead = setup.forces[0];
  const real = setup.garrison;
  const garrison = real ? Math.round(real.men) : GARRISON_MEN[castle.tier];
  // Castles differ: a hill fort with a deep well outlasts a dry rock.
  const siteHash = hashSeed(`site|${castle.id}`);
  const waterFactor = 0.75 + 0.5 * ((siteHash % 1000) / 1000);
  const foodFactor = 0.85 + 0.3 * (((siteHash >>> 10) % 1000) / 1000);
  // The same wells last a crowd half as long as a small guard.
  const crowd = real?.room
    ? clamp(1.25 - (0.8 * garrison) / real.room, 0.45, 1.2)
    : 1;
  const water = Math.round(GARRISON_WATER[castle.tier] * waterFactor * crowd);
  const state: SiegeState = {
    castle,
    year: setup.year,
    seed: setup.seed,
    rng: hashSeed(`${setup.seed}|${castle.id}`),
    round: 0,
    startSeason: hashSeed(`season|${setup.seed}`) % 4,
    weather: 'CLEAR',
    wall: real?.wall ?? 100,
    garrisonMen: garrison,
    garrisonStartMen: garrison,
    garrisonMorale: clamp(60 + castle.defense * 2.5, 50, 90),
    garrisonFood:
      real?.foodWeeks ?? Math.round(GARRISON_FOOD[castle.tier] * foodFactor),
    garrisonWater: water,
    waterCapacity: water,
    garrisonHealth: 90,
    citizens: CITIZENS[castle.tier],
    citizensStart: CITIZENS[castle.tier],
    citizensDead: 0,
    attackerMen: men,
    attackerStartMen: men,
    cannons,
    ammo: 100,
    attackerMorale: clamp(38 + 0.55 * spirit, 20, 97),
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
    decidedInField: false,
    gunScale: setup.gunScale ?? 1,
    garrisonCannons: real?.cannons ?? CASTLE_GUNS[castle.tier],
    reliefPool: real ? Math.round(real.relief) : null,
    reliefUsed: 0,
    ...(real?.room === undefined ? {} : { room: real.room }),
    ...(real?.powder === undefined ? {} : { garrisonPowder: real.powder }),
    log: [],
  };
  log(
    state,
    `${lead ? `${lead.name} encamps` : 'The besiegers encamp'} before ${castle.name} with ${men < 1000 ? Math.round(men) : `${Math.round(men / 1000)}k`} men and ${cannons} cannons.`,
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

export function gunPower(
  state: SiegeState,
  weather: Weather = state.weather,
): number {
  return (
    2.2 *
    Math.pow(Math.max(0, state.cannons) * state.gunScale, 0.85) *
    (0.4 + 0.6 * (state.ammo / 100)) *
    conditionFactor(state.attackerCondition) *
    WEATHER_EFFECTS[weather].guns
  );
}

function resistance(state: SiegeState): number {
  return state.castle.defense / 5;
}

/** How fit those inside are to fight: health, morale and thirst all count. */
export function garrisonFitness(state: SiegeState): number {
  const thirst = state.garrisonWater <= 0 ? 0.6 : 1;
  const hunger = state.garrisonFood <= 0 ? 0.7 : 1;
  return (
    (0.45 + 0.55 * (state.garrisonHealth / 100)) *
    (0.5 + 0.5 * (state.garrisonMorale / 100)) *
    thirst *
    hunger
  );
}

/**
 * How much harder it is to climb a wall that still stands than to rush a
 * breach. Campaigns use it, so that guns and patience are worth their price.
 */
export const escalade = (wall: number): number =>
  1 + (1.1 * Math.max(0, wall - 45)) / 55;

function assaultStrengths(
  state: SiegeState,
  weather: Weather,
): { strength: number; defence: number } {
  const strength =
    state.attackerMen *
    conditionFactor(state.attackerCondition) *
    (0.4 + 0.6 * (state.attackerMorale / 100)) *
    WEATHER_EFFECTS[weather].assault;
  const defence =
    state.garrisonMen *
    garrisonFitness(state) *
    resistance(state) *
    (0.3 + state.wall / 60) *
    (state.room ? escalade(state.wall) : 1);
  return { strength, defence };
}

/** Chance (0-1) that a storm launched right now carries the walls. */
export function assaultChance(state: SiegeState): number {
  const { strength, defence } = assaultStrengths(state, state.weather);
  if (defence <= 0) return 1;
  const ratio = strength / defence;
  // No storm is ever quite certain in a campaign.
  return clamp((ratio * 1.2 - 1) / (ratio * 0.4), 0, state.room ? 0.95 : 1);
}

function attackerPower(state: SiegeState): number {
  return (
    state.attackerMen *
    conditionFactor(state.attackerCondition) *
    (0.5 + 0.5 * (state.attackerMorale / 100))
  );
}

function garrisonPower(state: SiegeState): number {
  return (
    state.garrisonMen * garrisonFitness(state) * (1 + resistance(state) * 0.3)
  );
}

// ------------------------------------------------------------------- the AI

/** What the garrison does when the player does not command it. */
export function chooseDefenderAction(state: SiegeState): DefenderAction {
  const citizenLoss =
    state.citizensStart > 0 ? state.citizensDead / state.citizensStart : 0;
  const thirstyOrHungry = state.garrisonFood <= 0 || state.garrisonWater <= 0;
  const hopeless =
    state.garrisonMorale < 18 ||
    state.garrisonMen < state.garrisonStartMen * 0.2 ||
    state.garrisonHealth < 25 ||
    citizenLoss > 0.2 ||
    (thirstyOrHungry && state.garrisonMorale < 45) ||
    (state.wall < 12 && state.garrisonMorale < 45);
  if (hopeless && state.round >= 2) return 'WHITE_FLAG';
  // A strong garrison, or a weakened besieger, may risk a battle in the field.
  if (
    state.round >= 3 &&
    !thirstyOrHungry &&
    garrisonPower(state) >= attackerPower(state) * 0.55 &&
    random(state) < 0.22
  ) {
    return 'OPEN_BATTLE';
  }
  if (
    state.reliefArrivesRound === null &&
    (state.reliefPool === null || state.reliefPool >= 100) &&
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
 * A reasonable besieger: starve the castle when its stores are low, batter
 * the wall, rest when the powder runs low, storm once the breach is open and
 * the odds are good, and answer offers of peace or battle sensibly.
 */
export function chooseAttackerAction(
  state: SiegeState,
  defender: DefenderAction = 'FIGHT',
): AttackerAction {
  if (defender === 'WHITE_FLAG') return 'ACCEPT_PEACE';
  if (
    defender === 'OPEN_BATTLE' &&
    attackerPower(state) > garrisonPower(state) * 1.4
  ) {
    return 'ACCEPT_BATTLE';
  }
  if (state.supply <= 0 || state.attackerMorale < 8) return 'WITHDRAW';
  if (assaultChance(state) > 0.72 && state.wall < 55) return 'STORM';
  const stores = Math.min(state.garrisonFood, state.garrisonWater);
  const staying = state.supply - 1 > stores / 1.8;
  const bombardWorking =
    state.cannons > 0 && (state.wall < 55 || state.round < 3);
  if (state.ammo < 22 && state.cannons > 0 && bombardWorking) return 'HOLD';
  if (bombardWorking && stores > 8) return 'BOMBARD';
  // The guns cannot crack it (or the stores are nearly gone): starve it out.
  return staying || state.supply > 3 ? 'BLOCKADE' : 'WITHDRAW';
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
    const relief = Math.min(
      Math.round(state.garrisonStartMen * 0.5),
      state.reliefPool ?? Infinity,
    );
    if (state.reliefPool !== null) state.reliefPool -= relief;
    state.reliefUsed += relief;
    if (relief < 1) return;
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

function killInside(
  state: SiegeState,
  report: SiegeRoundReport,
  men: number,
  townsfolk: number,
): void {
  const soldiers = Math.round(Math.min(state.garrisonMen, men));
  const civilians = Math.round(Math.min(state.citizens, townsfolk));
  state.garrisonMen -= soldiers;
  state.garrisonDead += soldiers;
  state.citizens -= civilians;
  state.citizensDead += civilians;
  report.garrisonLosses += soldiers;
  report.citizenLosses += civilians;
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
    weather: state.weather,
    wallDamage: 0,
    wallRepair: 0,
    attackerLosses: 0,
    garrisonLosses: 0,
    citizenLosses: 0,
    assault: null,
    fieldBattle: false,
    reinforcementsArrived: [],
    reliefArrived: false,
    notes: [],
  };
  if (state.outcome) return report;
  state.round += 1;
  state.weather = rollWeather(state);
  report.weather = state.weather;
  const weather = WEATHER_EFFECTS[state.weather];
  arrivals(state, report);

  // The garrison acts first.
  let blockadeEdge = 0;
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
  } else if (defender === 'OPEN_BATTLE') {
    if (attacker === 'ACCEPT_BATTLE') {
      report.fieldBattle = true;
      report.notes.push(
        'The challenge is accepted: both armies form up in the open field before the walls.',
      );
      log(state, 'The garrison marches out to give battle.');
      return report;
    }
    report.notes.push(
      'The challenge to open battle is refused; the siege goes on.',
    );
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 2);
  } else if (defender === 'REPAIR') {
    const repair = 8 + 7 * random(state);
    state.wall = Math.min(100, state.wall + repair);
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 1.5);
    report.wallRepair = Math.round(repair);
    report.notes.push(
      'Masons and townsfolk work through the night to patch the wall.',
    );
  } else if (defender === 'CALL_RELIEF') {
    if (state.reliefPool !== null && state.reliefPool < 1) {
      report.notes.push('No army is left outside to call for relief.');
    } else if (state.reliefArrivesRound === null) {
      state.reliefArrivesRound = state.round + (state.reliefWeeks ?? 3);
      report.notes.push(
        'Riders slip through the lines to call for a relief army.',
      );
    }
  } else if (defender === 'SORTIE') {
    // A tight blockade makes sorties costly; a loose one lets them through.
    const wins = random(state) < (attacker === 'BLOCKADE' ? 0.35 : 0.55);
    const hit = Math.round(state.attackerMen * (wins ? 0.03 : 0.01));
    const lost = Math.round(state.garrisonMen * (wins ? 0.03 : 0.1));
    state.attackerMen -= hit;
    state.attackerDead += hit;
    killInside(state, report, lost, 0);
    report.attackerLosses += hit;
    if (wins) {
      state.ammo = Math.max(0, state.ammo - 10);
      state.garrisonMorale = Math.min(100, state.garrisonMorale + 5);
      // A raid also brings in a little grain and a few buckets of water.
      state.garrisonFood += 0.5;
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

  // The guns on the walls answer for as long as there is powder.
  const load = state.garrisonCannons * POWDER_ON_WALLS;
  if (
    (state.garrisonPowder ?? 0) > 0 &&
    load > 0 &&
    defender !== 'WHITE_FLAG'
  ) {
    const fired = Math.min(1, state.garrisonPowder! / load);
    state.garrisonPowder = Math.max(0, state.garrisonPowder! - load);
    const near = attacker === 'STORM' ? 2.5 : attacker === 'BOMBARD' ? 1 : 0.5;
    const hit = Math.min(
      Math.round(state.attackerMen * 0.02),
      Math.round(
        Math.pow(state.garrisonCannons, 0.8) *
          fired *
          near *
          weather.guns *
          (3 + 3 * random(state)),
      ),
    );
    state.attackerMen -= hit;
    state.attackerDead += hit;
    report.attackerLosses += hit;
    if (state.garrisonPowder === 0) {
      report.notes.push('The guns on the walls have fired their last powder.');
    }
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
      (gunPower(state, state.weather) * 1.5 * (0.7 + 0.6 * random(state))) /
      resist;
    state.wall = Math.max(0, state.wall - damage);
    state.ammo = Math.max(0, state.ammo - (14 + 6 * random(state)));
    state.garrisonMorale = Math.max(
      0,
      state.garrisonMorale - (damage * 0.2 + 1),
    );
    state.garrisonHealth = Math.max(0, state.garrisonHealth - damage * 0.06);
    killInside(state, report, damage * 5, damage * 3);
    report.wallDamage = Math.round(damage);
    const burst = random(state) < 0.04 * Math.min(6, state.cannons / 4) ? 1 : 0;
    state.cannons -= burst;
    state.cannonsLost += burst;
    const hindered =
      state.weather === 'RAIN' || state.weather === 'STORM'
        ? ' Wet powder spoils much of the fire.'
        : '';
    report.notes.push(
      (burst
        ? 'The guns thunder; one bursts its barrel.'
        : 'The guns thunder against the walls.') + hindered,
    );
  } else if (attacker === 'BLOCKADE') {
    // Cutting off foraging parties, wells and aqueducts: the slow way.
    blockadeEdge = 0.8;
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 2.5);
    state.ammo = Math.min(100, state.ammo + 10);
    report.notes.push(
      'The besiegers tighten the ring: foragers are cut off and the wells are watched.',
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
    killInside(state, report, garrisonLoss, wins ? state.citizens * 0.06 : 0);
    report.attackerLosses += attackerLoss;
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
    report.notes.push(
      attacker === 'ACCEPT_PEACE' || attacker === 'ACCEPT_BATTLE'
        ? 'The besiegers wait.'
        : 'The besiegers hold their lines, rest and bring up powder.',
    );
  }

  // The garrison patches its walls a little each week while it is fit.
  if (defender !== 'REPAIR' && state.garrisonHealth > 40 && state.wall < 100) {
    const patch = attacker === 'BLOCKADE' ? 5 : 3;
    state.wall = Math.min(100, state.wall + patch);
    report.wallRepair += patch;
  }

  // Upkeep: the weather, rations and health on both sides.
  state.supply -= weather.supplyUse;
  state.attackerCondition = clamp(
    state.attackerCondition +
      weather.attackerHealth -
      (state.supply < 3 ? 2 : 0),
    5,
    100,
  );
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
  if (state.attackerCondition < 45 && random(state) < 0.5) {
    const fever = Math.round(state.attackerMen * 0.015);
    state.attackerMen -= fever;
    state.attackerDead += fever;
    report.attackerLosses += fever;
    state.attackerMorale = Math.max(0, state.attackerMorale - 2);
    report.notes.push('Camp fever spreads through the besiegers.');
  }

  state.garrisonFood -= weather.foodUse + blockadeEdge;
  const heat = state.weather === 'HEAT' ? 1.3 : 1;
  state.garrisonWater = clamp(
    state.garrisonWater - heat - blockadeEdge + weather.water,
    -5,
    state.waterCapacity,
  );
  state.garrisonHealth = clamp(
    state.garrisonHealth +
      weather.garrisonHealth -
      0.6 +
      (state.garrisonFood > 0 && state.garrisonWater > 0 ? 1.8 : 0),
    0,
    100,
  );
  const packed = state.room ? state.garrisonMen / state.room : 0;
  if (packed > 0.75) {
    // Too many men behind too few walls: fever follows.
    state.garrisonHealth = Math.max(
      0,
      state.garrisonHealth - (packed - 0.75) * 8,
    );
  }
  if (state.garrisonWater <= 0 || state.garrisonFood <= 0) {
    const thirst = state.garrisonWater <= 0;
    state.garrisonHealth = Math.max(0, state.garrisonHealth - (thirst ? 9 : 6));
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 8);
    killInside(
      state,
      report,
      state.garrisonMen * (thirst ? 0.035 : 0.02),
      state.citizens * (thirst ? 0.05 : 0.03),
    );
    report.notes.push(
      thirst
        ? 'The cisterns are dry: thirst and fever tear through the castle.'
        : 'Famine grips the castle.',
    );
  } else if (state.garrisonHealth < 55 && random(state) < 0.5) {
    state.garrisonHealth = Math.max(0, state.garrisonHealth - 4);
    killInside(state, report, state.garrisonMen * 0.01, state.citizens * 0.02);
    report.notes.push('Sickness spreads among the crowded townsfolk.');
  }

  // Endings that need nobody's choice.
  if (
    state.garrisonMorale <= 5 ||
    state.garrisonMen <= Math.min(50, state.garrisonStartMen * 0.1) ||
    state.garrisonHealth <= 5
  ) {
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
    report.notes.push('The campaign season ends and the siege is abandoned.');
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

// -------------------------------------------------- the open-field alternative

export interface FieldBattleSides {
  /** Thousands of besieging soldiers able to take the field. */
  attackerSoldiers: number;
  attackerCannons: number;
  attackerCondition: number;
  garrisonSoldiers: number;
  garrisonCannons: number;
  garrisonCondition: number;
}

/** What each side brings out of the siege lines if the garrison offers battle. */
export function fieldBattleSides(state: SiegeState): FieldBattleSides {
  // Campaigns count every man; free battles are drawn up in thousands.
  const thousands = (men: number): number =>
    state.reliefPool === null
      ? Math.max(1, Math.round(men / 1000))
      : Math.max(0.05, men / 1000);
  return {
    attackerSoldiers: thousands(state.attackerMen),
    attackerCannons: state.cannons,
    attackerCondition: Math.round(state.attackerCondition),
    garrisonSoldiers: thousands(state.garrisonMen),
    garrisonCannons: state.garrisonCannons,
    garrisonCondition: Math.round(
      clamp(
        (state.garrisonHealth * 0.5 + state.garrisonMorale * 0.5) *
          (state.garrisonFood > 0 && state.garrisonWater > 0 ? 1 : 0.7),
        5,
        100,
      ),
    ),
  };
}

export interface FieldBattleResult {
  winner: 'ATTACKERS' | 'GARRISON' | 'DRAW';
  attackerDead: number;
  garrisonDead: number;
  cannonsLost: number;
}

/**
 * Applies the outcome of the open battle: if the garrison loses, the castle
 * is taken; if it wins, the siege is broken; a draw leaves both weakened.
 */
export function applyFieldBattle(
  state: SiegeState,
  result: FieldBattleResult,
): void {
  const attackerDead = Math.min(
    state.attackerMen,
    Math.round(result.attackerDead),
  );
  const garrisonDead = Math.min(
    state.garrisonMen,
    Math.round(result.garrisonDead),
  );
  state.attackerMen -= attackerDead;
  state.attackerDead += attackerDead;
  state.garrisonMen -= garrisonDead;
  state.garrisonDead += garrisonDead;
  const cannonsLost = Math.min(state.cannons, Math.round(result.cannonsLost));
  state.cannons -= cannonsLost;
  state.cannonsLost += cannonsLost;
  if (result.winner === 'ATTACKERS') {
    state.decidedInField = true;
    state.outcome = 'FALLEN';
    state.attackerMorale = Math.min(100, state.attackerMorale + 10);
    log(state, 'The garrison is beaten in the field and the castle falls.');
  } else if (result.winner === 'GARRISON') {
    state.decidedInField = true;
    state.outcome = 'HELD';
    log(state, 'The garrison wins in the field and the siege is broken.');
  } else {
    state.attackerMorale = Math.max(0, state.attackerMorale - 5);
    state.garrisonMorale = Math.max(0, state.garrisonMorale - 5);
    log(state, 'The battle in the field is indecisive; the siege goes on.');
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
      // Odds assume the siege is fought out, not decided by a field battle.
      playRound(
        state,
        defender === 'OPEN_BATTLE'
          ? 'HOLD'
          : chooseAttackerAction(state, defender),
        defender,
      );
    }
    if (state.outcome && state.outcome !== 'HELD') wins += 1;
  }
  return wins / samples;
}
