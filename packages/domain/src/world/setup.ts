import { surveyFrontier } from './intelligence.js';
import {
  CASTLES,
  geometryContainsPoint,
  type Castle,
  type CastleTier,
} from '../castles.js';
import { haversineKm } from '../geo.js';
import { buildGeography, type District } from './geography.js';
import { GREAT_CITIES, POWERS, REALM_COLORS, REALM_TITLES } from './powers.js';
import { DIFFICULTIES, WORLD_RULES, type Difficulty } from './rules.js';
import { planMonth } from './treasury.js';
import {
  chanceOf,
  clamp,
  emptyStores,
  foldCapital,
  hashText,
  record,
  type GameState,
  type Province,
  type Realm,
  type Stronghold,
} from './state.js';

export interface NewGame {
  /** The district the player rules from. */
  cityId: string;
  /** Rule the empire that already holds this city instead of a new one. */
  takeOver?: boolean;
  name?: string;
  color?: string;
  difficulty?: Difficulty;
  seed: string;
}

export interface WorldPlan {
  /** Empire name, colour and districts, capital first. */
  realms: { name: string; color: string; districtIds: string[] }[];
}

const CASTLES_PER_PROVINCE = 3;
const TIER_RANK: Record<CastleTier, number> = {
  CITADEL: 3,
  FORTRESS: 2,
  CASTLE: 1,
};

/** Who holds what in 1450, before the player picks a throne. */
export function planPowers(
  districts: readonly District[],
  geography: ReturnType<typeof buildGeography>,
): WorldPlan {
  const byName = new Map<string, District>();
  // Of two cities with one name the first (larger) one is meant.
  for (const district of districts) {
    if (!byName.has(district.name)) byName.set(district.name, district);
  }
  const taken = new Set<string>();
  const realms: WorldPlan['realms'] = [];
  for (const power of POWERS) {
    const ids = power.cities.flatMap((name) => {
      const district = byName.get(name);
      if (!district || taken.has(district.id)) return [];
      taken.add(district.id);
      return [district.id];
    });
    if (ids.length > 0) {
      realms.push({ name: power.name, color: power.color, districtIds: ids });
    }
  }
  // Everywhere else, local realms of one to six neighbouring districts.
  for (const district of districts) {
    if (taken.has(district.id)) continue;
    const size = 1 + Math.floor(chanceOf(`size|${district.id}`) * 6);
    const held = [district.id];
    taken.add(district.id);
    for (let at = 0; at < held.length && held.length < size; at += 1) {
      for (const link of geography[held[at]!]!.links) {
        if (held.length >= size) break;
        if (link.kind === 'SEA' || taken.has(link.id)) continue;
        taken.add(link.id);
        held.push(link.id);
      }
    }
    const hash = hashText(`realm|${district.id}`);
    realms.push({
      name:
        held.length === 1
          ? `Free City of ${district.name}`
          : `${REALM_TITLES[hash % REALM_TITLES.length]} ${district.name}`,
      color: REALM_COLORS[(hash >>> 8) % REALM_COLORS.length]!,
      districtIds: held,
    });
  }
  return { realms };
}

/** Which castles of the time stand in which district. */
export function placeCastles(
  districts: readonly District[],
  year: number = WORLD_RULES.startYear,
  castles: readonly Castle[] = CASTLES,
): Map<string, Castle[]> {
  const placed = new Map<string, Castle[]>();
  for (const castle of castles) {
    if (castle.foundedYear > year) continue;
    const near = districts
      .map((district) => ({
        district,
        km: haversineKm(district.center, castle.position),
      }))
      .filter((entry) => entry.km < 900)
      .sort((a, b) => a.km - b.km);
    const home =
      near.find((entry) =>
        geometryContainsPoint(entry.district.geometry, castle.position),
      ) ?? near[0];
    // Off the simplified coast, but clearly beside this city.
    if (!home) continue;
    const list = placed.get(home.district.id) ?? [];
    list.push(castle);
    placed.set(home.district.id, list);
  }
  for (const [id, list] of placed) {
    const center = districts.find((entry) => entry.id === id)!.center;
    list.sort(
      (a, b) =>
        TIER_RANK[b.tier] - TIER_RANK[a.tier] ||
        haversineKm(a.position, center) - haversineKm(b.position, center),
    );
    placed.set(id, list.slice(0, CASTLES_PER_PROVINCE));
  }
  return placed;
}

/** How densely a part of the world was settled around 1450. */
function settledShare([lng, lat]: readonly [number, number]): number {
  if (lng < -34) {
    if (lat > 23) return 0.42;
    // The Andes and central Mexico had large states of their own.
    return lng < -65 || lat > 12 ? 0.85 : 0.45;
  }
  if (lat > 58 && lng > 34) return 0.45;
  if (lng > 60 && lat > 45) return 0.55;
  if (lng > 112 && lat < -10) return 0.35;
  if (lat < 12 && lat > -35 && lng > -18 && lng < 52) return 0.7;
  return 1;
}

function createProvince(
  district: District,
  geography: ReturnType<typeof buildGeography>[string],
  ownerId: string,
): Province {
  const vary = (key: string): number => chanceOf(`${key}|${district.id}`);
  const size = clamp(Math.sqrt(district.areaSqKm / 45000), 0.35, 1.7);
  const fame = GREAT_CITIES[district.name] ?? 0.75 + 0.35 * vary('fame');
  // Farming thins out towards the poles and in the deserts around 22 degrees.
  const latitude = Math.abs(district.center[1]);
  const climate =
    clamp(1.15 - Math.max(0, latitude - 45) / 28, 0.3, 1.15) *
    (latitude > 15 && latitude < 31 ? 0.75 : 1);
  const population = Math.round(
    (95_000 + 105_000 * size) *
      fame *
      (0.7 + 0.3 * climate) *
      settledShare(district.center),
  );
  return {
    id: district.id,
    name: district.name,
    center: district.center,
    areaSqKm: district.areaSqKm,
    coastal: geography.coastal,
    port: geography.port,
    links: geography.links,
    ownerId,
    homeId: ownerId,
    population,
    farmland: Math.round(
      population * 0.023 * climate * (0.8 + 0.4 * vary('farm')),
    ),
    market: Math.round(
      4200 *
        settledShare(district.center) *
        fame *
        fame *
        (0.8 + 0.5 * vary('market')),
    ),
    harbour: geography.port
      ? Math.round(4800 * fame * (0.6 + 0.8 * vary('port')))
      : 0,
    production: Math.round(200 + 500 * vary('mines')),
    marketHealth: 1,
    portHealth: 1,
    satisfaction: Math.round(66 + 10 * vary('mood')),
    taxes: null,
    garrison: { soldiers: 0, cannons: 0 },
    store: emptyStores(),
    conqueredDay: null,
    castleIds: [],
  };
}

function createRealm(
  id: string,
  name: string,
  color: string,
  capitalId: string,
): Realm {
  return {
    id,
    name,
    color,
    capitalId,
    alive: true,
    conqueredBy: null,
    reserve: { soldiers: 0, cannons: 0 },
    store: emptyStores(),
    budget: { ...WORLD_RULES.budget },
    focus: { ...WORLD_RULES.militaryFocus },
    taxes: { ...WORLD_RULES.taxes },
    training: Math.round(54 + 14 * chanceOf(`training|${id}|${name}`)),
    weariness: 0,
    foundry: 0,
    emergency: { soldiers: 0, cannons: 0 },
    ledger: null,
    history: [],
    ambition: 0.5 + chanceOf(`ambition|${name}`),
  };
}

/** Rough monthly income at the default taxes, used to size the first stores. */
function plainIncome(province: Province): number {
  const { taxes, wealthPerCitizen } = WORLD_RULES;
  return (
    (province.population * wealthPerCitizen * taxes.citizens +
      province.market * taxes.market +
      province.harbour * taxes.port) /
      100 +
    province.production
  );
}

/**
 * Gives a realm its first soldiers and stores. The resources of a fortified
 * region are shared out 30% to the city and 70% to its castles.
 */
export function endowRealm(state: GameState, realm: Realm, bonus = 1): void {
  const provinces = Object.values(state.provinces).filter(
    (entry) => entry.ownerId === realm.id,
  );
  const population = provinces.reduce(
    (sum, entry) => sum + entry.population,
    0,
  );
  const income =
    provinces.reduce((sum, entry) => sum + plainIncome(entry), 0) +
    WORLD_RULES.crownIncome;
  // Every region has its own defenders. The mobile reserve grows more slowly
  // than the realm, or large empires could not pay for it.
  const garrisons = population * 0.019 * warlike(realm);
  const reserve =
    6_400 * Math.pow(population / 250_000, 0.72) * warlike(realm) * bonus;
  const cannons =
    22 *
    Math.pow(provinces.length, 0.75) *
    (bonus > 1 ? 1 + (bonus - 1) * 0.6 : bonus);
  const guns = cannons * 0.35;
  const months = 7 * Math.min(bonus, 2.4);

  for (const province of provinces) {
    const share = plainIncome(province) / Math.max(1, income);
    const local = {
      soldiers: garrisons * share,
      cannons: guns * share,
      gold: plainIncome(province) * 2.2,
      food: (garrisons * share + 600) * WORLD_RULES.fieldRation * 5,
      powder: guns * share * WORLD_RULES.powderPerBattle * 3 + 60,
      equipment: garrisons * share * 1.05,
    };
    const castles = province.castleIds.map((id) => state.castles[id]!);
    const cityShare = castles.length > 0 ? WORLD_RULES.cityShare : 1;
    const strength = castles.reduce((sum, entry) => sum + entry.defense, 0);
    const give = (
      target: Pick<Province, 'garrison' | 'store'>,
      part: number,
    ): void => {
      target.garrison.soldiers = Math.max(
        150,
        Math.round(local.soldiers * part),
      );
      target.garrison.cannons = Math.round(local.cannons * part);
      target.store.gold = Math.round(local.gold * part);
      target.store.food = Math.round(local.food * part);
      target.store.powder = Math.round(local.powder * part);
      target.store.equipment = Math.max(
        target.garrison.soldiers,
        Math.round(local.equipment * part),
      );
    };
    give(province, cityShare);
    for (const castle of castles) {
      give(castle, ((1 - cityShare) * castle.defense) / Math.max(1, strength));
    }
  }
  realm.reserve.soldiers = Math.round(reserve);
  realm.reserve.cannons = Math.round(cannons - guns);
  realm.store.gold = Math.round(income * months);
  realm.store.food = Math.round(
    realm.reserve.soldiers * WORLD_RULES.fieldRation * 6,
  );
  realm.store.powder = Math.round(
    cannons * WORLD_RULES.powderPerBattle * 5 + 300,
  );
  realm.store.equipment = Math.round(realm.reserve.soldiers * 1.15);
}

/** Some realms are more warlike than others, within a tenth. */
const warlike = (realm: Realm): number =>
  0.9 + 0.2 * chanceOf(`arms|${realm.name}`);

export function createCampaign(
  districts: readonly District[],
  game: NewGame,
): GameState {
  const geography = buildGeography(districts);
  const plan = planPowers(districts, geography);
  const difficulty = game.difficulty ?? 'NORMAL';
  const state: GameState = {
    format: 'empire-campaign',
    version: 1,
    seed: game.seed,
    rng: hashText(game.seed),
    day: 0,
    monthsDone: 0,
    nextId: 1,
    difficulty,
    playerId: '',
    realms: {},
    provinces: {},
    castles: {},
    armies: {},
    wars: {},
    battles: {},
    sieges: {},
    relations: {},
    alliances: {},
    truces: {},
    cooldowns: {},
    decisions: [],
    reports: [],
    log: [],
    ending: null,
  };

  const home = districts.find((entry) => entry.id === game.cityId);
  if (!home) throw new Error('Choose a city to rule from.');
  const holder = plan.realms.find((entry) =>
    entry.districtIds.includes(home.id),
  )!;
  if (game.takeOver) {
    if (game.name?.trim()) holder.name = game.name.trim();
    if (game.color) holder.color = game.color;
  } else {
    holder.districtIds = holder.districtIds.filter((id) => id !== home.id);
    plan.realms.unshift({
      name: game.name?.trim() || `${home.name} Empire`,
      color: game.color ?? '#1f9d6b',
      districtIds: [home.id],
    });
  }

  const byId = new Map(districts.map((entry) => [entry.id, entry]));
  let next = 1;
  for (const entry of plan.realms) {
    if (entry.districtIds.length === 0) continue;
    const id = `r${next++}`;
    const isPlayer = entry.districtIds.includes(home.id);
    state.realms[id] = createRealm(
      id,
      entry.name,
      entry.color,
      entry.districtIds[0]!,
    );
    if (isPlayer) state.playerId = id;
    for (const districtId of entry.districtIds) {
      state.provinces[districtId] = createProvince(
        byId.get(districtId)!,
        geography[districtId]!,
        id,
      );
    }
  }

  for (const [provinceId, castles] of placeCastles(districts)) {
    const province = state.provinces[provinceId]!;
    for (const castle of castles) {
      const stronghold: Stronghold = {
        id: castle.id,
        name: castle.name,
        position: castle.position,
        tier: castle.tier,
        defense: castle.defense,
        region: castle.region,
        foundedYear: castle.foundedYear,
        provinceId,
        ownerId: province.ownerId,
        homeId: province.ownerId,
        garrison: { soldiers: 0, cannons: 0 },
        store: emptyStores(),
        wall: 100,
        conqueredDay: null,
      };
      state.castles[castle.id] = stronghold;
      province.castleIds.push(castle.id);
    }
  }

  const player = state.realms[state.playerId]!;
  for (const realm of Object.values(state.realms)) {
    // A founder brings followers: one city alone could not hold its own.
    const founder = realm === player && !game.takeOver ? 3.1 : 1;
    endowRealm(
      state,
      realm,
      realm === player ? founder * DIFFICULTIES[difficulty].start : 1,
    );
    foldCapital(state, realm);
  }
  if (!game.takeOver) player.training = 68;
  // The first forecast doubles as the books of the month before the game.
  for (const realm of Object.values(state.realms)) {
    realm.ledger = planMonth(state, realm).ledger;
  }
  record(
    state,
    'good',
    `${player.name} raises its banner over ${home.name}.`,
    [player.id],
    home.id,
  );
  surveyFrontier(state);
  return state;
}
