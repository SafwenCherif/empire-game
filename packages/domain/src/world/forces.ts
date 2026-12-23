import {
  fightingStrength,
  marchSpeedKmPerDay,
  overallCondition,
  winChance,
  type ArmyStats,
  type ArmyStatKey,
} from '../army.js';
import { WORLD_RULES } from './rules.js';
import {
  areAlliedRealms,
  armiesOf,
  armyCannons,
  armySoldiers,
  castlesOf,
  chanceOf,
  clamp,
  livingRealms,
  provincesOf,
  type Contingent,
  type FieldArmy,
  type GameState,
  type Province,
  type Realm,
  type Stronghold,
  type Troops,
} from './state.js';

/**
 * Counting and judging soldiers. Nothing here creates any: an empire's
 * strength is always the sum of the places where its men really stand.
 */

export interface MilitaryCount {
  /** Every living soldier of the empire. */
  total: number;
  /** In the capital, ready to march. */
  reserve: number;
  /** In field armies of its own. */
  deployed: number;
  /** Fighting beside an ally. */
  lent: number;
  cityGarrisons: number;
  castleGarrisons: number;
  cannons: number;
  reserveCannons: number;
}

export function militaryOf(state: GameState, realmId: string): MilitaryCount {
  const realm = state.realms[realmId]!;
  const count: MilitaryCount = {
    total: 0,
    reserve: realm.reserve.soldiers,
    deployed: 0,
    lent: 0,
    cityGarrisons: 0,
    castleGarrisons: 0,
    cannons: realm.reserve.cannons,
    reserveCannons: realm.reserve.cannons,
  };
  for (const province of provincesOf(state, realmId)) {
    count.cityGarrisons += province.garrison.soldiers;
    count.cannons += province.garrison.cannons;
  }
  for (const castle of castlesOf(state, realmId)) {
    count.castleGarrisons += castle.garrison.soldiers;
    count.cannons += castle.garrison.cannons;
  }
  for (const army of Object.values(state.armies)) {
    for (const part of army.contingents) {
      if (part.realmId !== realmId) continue;
      if (army.realmId === realmId) count.deployed += part.soldiers;
      else count.lent += part.soldiers;
      count.cannons += part.cannons;
    }
  }
  count.total =
    count.reserve +
    count.deployed +
    count.lent +
    count.cityGarrisons +
    count.castleGarrisons;
  return count;
}

/** Everything of one kind the empire owns, wherever it is kept. */
export function wealthOf(
  state: GameState,
  realmId: string,
): { central: Realm['store']; local: Realm['store'] } {
  const local = { gold: 0, food: 0, powder: 0, equipment: 0 };
  const add = (store: Realm['store']): void => {
    local.gold += store.gold;
    local.food += store.food;
    local.powder += store.powder;
    local.equipment += store.equipment;
  };
  provincesOf(state, realmId).forEach((entry) => add(entry.store));
  castlesOf(state, realmId).forEach((entry) => add(entry.store));
  return { central: state.realms[realmId]!.store, local };
}

export function populationOf(state: GameState, realmId: string): number {
  return provincesOf(state, realmId).reduce(
    (sum, entry) => sum + entry.population,
    0,
  );
}

export function satisfactionOf(state: GameState, realmId: string): number {
  const provinces = provincesOf(state, realmId);
  const people = provinces.reduce((sum, entry) => sum + entry.population, 0);
  if (people === 0) return 0;
  return (
    provinces.reduce(
      (sum, entry) => sum + entry.satisfaction * entry.population,
      0,
    ) / people
  );
}

// ------------------------------------------------------------ army quality

const RATION_FOOD = { HALF: 0.5, FULL: 1, GENEROUS: 1.3 } as const;

export const rationShare = (army: FieldArmy): number =>
  RATION_FOOD[army.rations];

/** Food an army on campaign eats in a day. */
export const dailyFood = (army: FieldArmy): number =>
  (armySoldiers(army) * WORLD_RULES.fieldRation * rationShare(army)) /
  WORLD_RULES.daysPerMonth;

export interface ArmyJudgement {
  stats: ArmyStats;
  reasons: Record<ArmyStatKey, string>;
  condition: number;
  /** Comparable strength in thousands of decent soldiers. */
  strength: number;
}

/**
 * How many guns of the battle engine one real cannon counts for. Great parks
 * of artillery get in their own way: there is only so much room to fire from.
 */
export const gunScaleFor = (cannons: number): number =>
  WORLD_RULES.gunScale *
  Math.min(1, Math.pow(Math.max(1, cannons) / WORLD_RULES.gunCrowd, -0.4));

const strengthOf = (
  troops: Troops,
  stats: ArmyStats,
  scale = gunScaleFor(troops.cannons),
): number =>
  fightingStrength(troops.soldiers / 1000, troops.cannons * scale, stats);

export function judgeArmy(state: GameState, army: FieldArmy): ArmyJudgement {
  const realm = state.realms[army.realmId]!;
  const soldiers = Math.max(1, armySoldiers(army));
  const cover = Math.min(1, army.equipment / soldiers);
  const cannons = armyCannons(army);
  const powder =
    cannons > 0
      ? Math.min(1, army.powder / (cannons * WORLD_RULES.powderPerBattle))
      : 1;
  const days = army.food / Math.max(0.01, dailyFood(army));
  const home = isHomeGround(state, army.realmId, army.provinceId);
  const stats: ArmyStats = {
    training: Math.round(clamp(realm.training + army.experience, 5, 100)),
    equipment: Math.round(clamp(12 + 58 * cover + 26 * powder, 5, 100)),
    nourishment: Math.round(
      days <= 0
        ? 14
        : clamp(
            (army.rations === 'HALF'
              ? 58
              : army.rations === 'FULL'
                ? 90
                : 100) - (days < 5 ? 20 : 0),
            5,
            100,
          ),
    ),
    stamina: Math.round(clamp(98 - army.fatigue, 5, 100)),
    health: Math.round(clamp(army.health, 5, 100)),
    morale: Math.round(
      clamp(army.morale + (army.king ? 6 : 0) + (home ? 6 : 0), 5, 100),
    ),
  };
  return {
    stats,
    condition: overallCondition(stats),
    strength: strengthOf({ soldiers, cannons }, stats),
    reasons: {
      training: `The realm drills its men to ${Math.round(realm.training)}${army.experience >= 1 ? `, plus ${Math.round(army.experience)} from battles fought` : ''}.`,
      equipment: `Arms for ${Math.round(cover * 100)}% of the men${cannons > 0 ? `, powder for ${Math.round(powder * 100)}% of a battle` : ''}.`,
      nourishment:
        days <= 0
          ? 'The wagons are empty and the men go hungry.'
          : `Food for ${Math.floor(days)} days at the chosen rations.`,
      stamina:
        army.fatigue < 3
          ? 'Fresh and rested.'
          : 'Tired from marching. Days in camp restore it.',
      health: 'Sickness grows on long campaigns and heals in camp.',
      morale: `Spirit of the ranks${army.king ? ', with the king among them' : ''}${home ? ', on home ground' : ''}.`,
    },
  };
}

/** Garrisons and the capital's reserve: rested, fed, and behind their walls. */
export function garrisonStats(state: GameState, realmId: string): ArmyStats {
  const realm = state.realms[realmId];
  const mood = realm?.alive ? satisfactionOf(state, realmId) : 50;
  const broke = realm ? realm.store.food <= 0 : false;
  return {
    training: Math.round(clamp((realm?.training ?? 50) - 4, 5, 100)),
    equipment: 80,
    nourishment: broke ? 45 : 88,
    stamina: 97,
    health: 90,
    morale: Math.round(clamp(46 + mood * 0.42, 20, 95)),
  };
}

export const isHomeGround = (
  state: GameState,
  realmId: string,
  provinceId: string,
): boolean => state.provinces[provinceId]!.ownerId === realmId;

export const marchKmPerDay = (
  soldiers: number,
  cannons: number,
  pace: FieldArmy['pace'],
): number =>
  marchSpeedKmPerDay(
    soldiers / 1000,
    // Guns slow a column down, but a small one hitches up horses for them.
    Math.min(cannons * gunScaleFor(cannons), (soldiers / 1000) * 1.2),
    pace,
  );

// --------------------------------------------------------------- defenders

/** One group of soldiers standing in the way of an attack. */
export interface DefenderPool {
  kind: 'GARRISON' | 'RESERVE' | 'ARMY';
  realmId: string;
  troops: Troops;
  stats: ArmyStats;
  army: FieldArmy | null;
}

/** Everyone who would fight for a city if it were attacked right now. */
export function defendersOf(
  state: GameState,
  province: Province,
): DefenderPool[] {
  const owner = state.realms[province.ownerId]!;
  const stats = garrisonStats(state, owner.id);
  const pools: DefenderPool[] = [];
  if (province.garrison.soldiers > 0 || province.garrison.cannons > 0) {
    pools.push({
      kind: 'GARRISON',
      realmId: owner.id,
      troops: province.garrison,
      stats,
      army: null,
    });
  }
  if (
    owner.capitalId === province.id &&
    (owner.reserve.soldiers > 0 || owner.reserve.cannons > 0)
  ) {
    pools.push({
      kind: 'RESERVE',
      realmId: owner.id,
      troops: owner.reserve,
      stats,
      army: null,
    });
  }
  for (const army of Object.values(state.armies)) {
    if (army.provinceId !== province.id) continue;
    if (army.status !== 'CAMPED' && army.status !== 'SIEGE') continue;
    if (
      army.realmId !== owner.id &&
      !areAlliedRealms(state, army.realmId, owner.id)
    )
      continue;
    const judged = judgeArmy(state, army).stats;
    for (const part of army.contingents) {
      pools.push({
        kind: 'ARMY',
        realmId: part.realmId,
        troops: part,
        stats: judged,
        army,
      });
    }
  }
  return pools;
}

export function strengthOfPools(pools: readonly DefenderPool[]): number {
  const scale = gunScaleFor(
    pools.reduce((sum, pool) => sum + pool.troops.cannons, 0),
  );
  return pools.reduce(
    (sum, pool) => sum + strengthOf(pool.troops, pool.stats, scale),
    0,
  );
}

/** How much their own walls and streets help the defenders of a city. */
export function wallsOf(state: GameState, province: Province): number {
  return state.realms[province.ownerId]!.capitalId === province.id
    ? WORLD_RULES.capitalDefence
    : WORLD_RULES.cityDefence;
}

export interface DefenceEstimate {
  soldiers: number;
  cannons: number;
  strength: number;
}

/**
 * What scouts report about a city. Close to the truth but not exact, and the
 * same for as long as the month lasts.
 */
export function scoutDefence(
  state: GameState,
  provinceId: string,
  patrol = false,
): DefenceEstimate {
  const pools = defendersOf(state, state.provinces[provinceId]!);
  const sample = chanceOf(`scout|${provinceId}|${state.monthsDone}`);
  // A paid patrol narrows the observation error from +/-8% to +/-2%.
  const blur = patrol ? 0.98 + 0.04 * sample : 0.92 + 0.16 * sample;
  const sum = (key: keyof Troops): number =>
    pools.reduce((total, pool) => total + pool.troops[key], 0);
  return {
    soldiers: Math.round((sum('soldiers') * blur) / 100) * 100,
    cannons: Math.round(sum('cannons') * blur),
    strength:
      strengthOfPools(pools) *
      wallsOf(state, state.provinces[provinceId]!) *
      blur,
  };
}

/** Chance that troops of this realm take a city with this estimate. */
export const oddsAgainst = (own: number, estimate: DefenceEstimate): number =>
  winChance(own, estimate.strength);

/** Strength of soldiers of the reserve if they marched out rested. */
export function reserveStrength(
  state: GameState,
  realmId: string,
  troops: Troops,
): number {
  return strengthOf(troops, garrisonStats(state, realmId));
}

// ------------------------------------------------------------------- power

export interface PowerIndex {
  military: number;
  economic: number;
  total: number;
}

export function powerOf(state: GameState, realmId: string): PowerIndex {
  const realm = state.realms[realmId]!;
  if (!realm.alive) return { military: 0, economic: 0, total: 0 };
  const force = militaryOf(state, realmId);
  const income = realm.ledger?.income.total ?? 0;
  const military = Math.round(
    (force.total / 100) * (0.6 + realm.training / 150) + force.cannons * 1.8,
  );
  const economic = Math.round(
    income / 14 +
      Math.max(0, realm.store.gold) / 900 +
      populationOf(state, realmId) / 6000,
  );
  return { military, economic, total: military + economic };
}

export interface RankedRealm extends PowerIndex {
  realm: Realm;
  rank: number;
}

export function rankRealms(state: GameState): RankedRealm[] {
  return livingRealms(state)
    .map((realm) => ({ realm, rank: 0, ...powerOf(state, realm.id) }))
    .sort((a, b) => b.total - a.total)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export const troopsOf = (army: FieldArmy): Troops => ({
  soldiers: armySoldiers(army),
  cannons: armyCannons(army),
});

export const contingentOf = (
  army: FieldArmy,
  realmId: string,
): Contingent | undefined =>
  army.contingents.find((part) => part.realmId === realmId);

/** Soldiers of the player's own armies that stand still and can be used. */
export const idleArmies = (state: GameState, realmId: string): FieldArmy[] =>
  armiesOf(state, realmId).filter((army) => army.status === 'CAMPED');

export const holderOf = (
  state: GameState,
  place: Province | Stronghold,
): Realm => state.realms[place.ownerId]!;

/** Part of its reserve an ally is willing to lend at this friendship. */
export const suggestShare = (relation: number): number =>
  clamp(0.22 + (relation - 60) * 0.009, 0.12, 0.55);
