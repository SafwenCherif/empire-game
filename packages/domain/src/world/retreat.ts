import { travelDays, findRoute } from './routes.js';
import { WORLD_RULES } from './rules.js';
import {
  armiesOf,
  armyCannons,
  armySoldiers,
  ask,
  castlesOf,
  clamp,
  done,
  formatDate,
  isWinter,
  moveTroops,
  provincesOf,
  refuse,
  type Contingent,
  type FieldArmy,
  type GameState,
  type Outcome,
  type Province,
  type Realm,
  type Stronghold,
  type Troops,
} from './state.js';
import {
  absorb,
  begin,
  looseArmy,
  releaseAllies,
  removeArmy,
  straightRoute,
} from './war.js';

/**
 * What becomes of an army that has lost its city. The survivors are real men
 * with real guns: they shut themselves up in the castle, fall back to another
 * friendly place, or both. Every ruler chooses under the same limits.
 */

/** Guns of the arsenal that can still be dragged away from a lost capital. */
const SAVED_GUNS = 0.6;

export interface Refuge {
  kind: 'CITY' | 'CASTLE';
  id: string;
  name: string;
  provinceId: string;
  capital: boolean;
  km: number;
  days: number;
}

export interface RetreatOptions {
  army: FieldArmy;
  soldiers: number;
  cannons: number;
  /** The loser's own castle beside the city, if there is one. */
  castle: Stronghold | null;
  /** Most soldiers who still fit behind its walls. */
  room: number;
  /** Why nobody can enter it, or null. */
  shut: string | null;
  /** Other friendly places, nearest first. */
  refuges: Refuge[];
}

export interface RetreatPlan {
  /** Who shuts the castle gate behind them; the others march away. */
  inside: Troops;
  /** Share of the wagons that goes into the castle, 0-1. */
  supplies: number;
  refuge: { kind: Refuge['kind']; id: string } | null;
}

export const castleRoom = (castle: Stronghold): number =>
  Math.max(0, WORLD_RULES.castleRoom[castle.tier] - castle.garrison.soldiers);

/** Weeks the castle's cellars would feed so many men. */
export const weeksInside = (food: number, soldiers: number): number =>
  food /
  Math.max(
    1,
    (soldiers * WORLD_RULES.fieldRation * 7) / WORLD_RULES.daysPerMonth,
  );

/**
 * Collects everyone who defended a city that has just fallen into one body:
 * the garrison, the reserve if it was the capital, and the armies camped
 * there. They keep their arms and what food they can carry.
 */
export function gatherSurvivors(
  state: GameState,
  province: Province,
  loser: Realm,
  victorArmy: FieldArmy,
  spoils: Troops,
): FieldArmy | null {
  const force: Contingent = { realmId: loser.id, soldiers: 0, cannons: 0 };
  moveTroops(province.garrison, force, 'soldiers');
  const stores = [province.store];
  if (loser.capitalId === province.id) {
    moveTroops(loser.reserve, force, 'soldiers');
    const saved = Math.min(
      Math.floor(loser.reserve.cannons * SAVED_GUNS),
      Math.floor(force.soldiers / 10),
    );
    moveTroops(loser.reserve, force, 'cannons', saved);
    const lead = victorArmy.contingents.find(
      (part) => part.realmId === victorArmy.realmId,
    );
    // The rest stand in the arsenal when the victor walks in.
    if (lead) spoils.cannons += moveTroops(loser.reserve, lead, 'cannons');
    stores.push(loser.store);
  }
  const camped = armiesOf(state, loser.id)
    .filter(
      (army) => army.provinceId === province.id && army.status === 'CAMPED',
    )
    .sort(
      (a, b) =>
        Number(b.role === 'MAIN') - Number(a.role === 'MAIN') ||
        armySoldiers(b) - armySoldiers(a),
    );
  for (const army of camped) releaseAllies(state, army);
  let body = camped[0] ?? null;
  for (const army of camped.slice(1)) absorb(state, army, body!);
  if (force.soldiers > 0) {
    const guards = looseArmy(state, loser.id, province.id, force);
    guards.name = `Survivors of ${province.name}`;
    guards.role = 'COLUMN';
    guards.morale = 48;
    guards.health = 86;
    guards.fatigue = 12;
    for (const store of stores) {
      const take = (key: 'food' | 'powder' | 'equipment', most: number) => {
        const moved = clamp(Math.min(most, store[key]), 0, Infinity);
        store[key] -= moved;
        guards[key] += moved;
      };
      take('equipment', force.soldiers - guards.equipment);
      take(
        'food',
        Math.min(
          force.soldiers * WORLD_RULES.fieldRation - guards.food,
          store.food * 0.4,
        ),
      );
      take('powder', store.powder * 0.3);
    }
    if (body) absorb(state, guards, body);
    else body = guards;
  }
  if (!body || armySoldiers(body) <= 0) {
    if (body) removeArmy(state, body.id);
    return null;
  }
  body.provinceId = province.id;
  body.mission = null;
  body.status = 'RETREAT';
  return body;
}

export function retreatOptions(
  state: GameState,
  armyId: string,
): RetreatOptions | null {
  const army = state.armies[armyId];
  if (!army || army.status !== 'RETREAT') return null;
  const here = state.provinces[army.provinceId]!;
  const realm = state.realms[army.realmId]!;
  const troops = {
    soldiers: armySoldiers(army),
    cannons: armyCannons(army),
  };
  const castle =
    here.castleIds
      .map((id) => state.castles[id]!)
      .filter((entry) => entry.ownerId === realm.id)
      .sort((a, b) => castleRoom(b) - castleRoom(a))[0] ?? null;
  const siege = castle ? state.sieges[castle.id] : undefined;
  const room = castle ? castleRoom(castle) : 0;
  const winter = isWinter(state.day);
  const at = (
    kind: Refuge['kind'],
    id: string,
    name: string,
    provinceId: string,
  ): Refuge => {
    const route =
      findRoute(state, realm.id, here.id, provinceId) ??
      straightRoute(state, here.id, provinceId);
    return {
      kind,
      id,
      name,
      provinceId,
      capital: kind === 'CITY' && realm.capitalId === id,
      km: route.km,
      days: travelDays(
        route,
        troops.soldiers,
        troops.cannons,
        army.pace,
        winter,
      ),
    };
  };
  const cities = provincesOf(state, realm.id).filter(
    (entry) => entry.id !== here.id,
  );
  const refuges = [
    ...cities.map((entry) => at('CITY', entry.id, entry.name, entry.id)),
    ...(cities.length > 0
      ? []
      : castlesOf(state, realm.id)
          .filter(
            (entry) =>
              entry.provinceId !== here.id &&
              !state.sieges[entry.id] &&
              castleRoom(entry) > 0,
          )
          .map((entry) =>
            at('CASTLE', entry.id, entry.name, entry.provinceId),
          )),
  ].sort((a, b) => a.days - b.days);
  return {
    army,
    ...troops,
    castle,
    room,
    // On the first day the ring around a castle is not closed yet.
    shut: !castle
      ? 'You hold no castle here.'
      : siege && siege.startDay < state.day
        ? 'The castle is surrounded: nobody can get in.'
        : room < 1
          ? 'The castle is full.'
          : null,
    refuges: refuges.slice(0, 8),
  };
}

/** What a careful staff would do; also what every other ruler does. */
export function planRetreat(state: GameState, armyId: string): RetreatPlan {
  const none = { inside: { soldiers: 0, cannons: 0 }, supplies: 0 };
  const options = retreatOptions(state, armyId);
  if (!options) return { ...none, refuge: null };
  const { army, castle, soldiers, cannons, room } = options;
  const near = options.refuges[0] ?? null;
  const refuge = near ? { kind: near.kind, id: near.id } : null;
  if (!castle || options.shut) return { ...none, refuge };
  // As many as the walls and the cellars can keep for about three months.
  const food = castle.store.food + army.food;
  const fed = Math.floor(food / weeklyFood(13)) - castle.garrison.soldiers;
  const wanted = refuge ? soldiers * 0.6 : soldiers;
  const inside = Math.floor(
    Math.min(room, wanted, refuge ? Math.max(fed, room * 0.15) : room),
  );
  // Too few to matter on the road: they all go in.
  const all = soldiers <= room && soldiers - inside < 300;
  const men = all ? soldiers : Math.max(0, inside);
  const share = men / Math.max(1, soldiers);
  return {
    inside: {
      soldiers: men,
      cannons: Math.min(cannons, Math.round(cannons * share)),
    },
    supplies: Math.min(1, share * 1.25),
    refuge,
  };
}

const weeklyFood = (weeks: number): number =>
  (weeks * WORLD_RULES.fieldRation * 7) / WORLD_RULES.daysPerMonth;

/** Sends the survivors on their way. Returns one sentence per movement. */
export function carryOutRetreat(
  state: GameState,
  armyId: string,
  plan: RetreatPlan,
): string[] {
  const options = retreatOptions(state, armyId);
  if (!options) return [];
  const { army, castle } = options;
  const realm = state.realms[army.realmId]!;
  const own = army.contingents.find((part) => part.realmId === realm.id)!;
  state.decisions = state.decisions.filter(
    (entry) => entry.kind !== 'RETREAT' || entry.armyId !== armyId,
  );
  const lines: string[] = [];
  const text = (troops: Troops): string =>
    `${troops.soldiers.toLocaleString('en')} soldiers${troops.cannons > 0 ? ` and ${troops.cannons} cannons` : ''} of ${realm.name}`;

  if (castle && !options.shut) {
    const men = Math.floor(
      clamp(plan.inside.soldiers, 0, Math.min(options.room, own.soldiers)),
    );
    if (men > 0) {
      const went: Troops = { soldiers: 0, cannons: 0 };
      moveTroops(own, went, 'soldiers', men);
      moveTroops(own, went, 'cannons', plan.inside.cannons);
      castle.garrison.soldiers += went.soldiers;
      castle.garrison.cannons += went.cannons;
      const share = own.soldiers > 0 ? clamp(plan.supplies, 0, 1) : 1;
      for (const key of ['food', 'powder', 'equipment'] as const) {
        const part = army[key] * share;
        army[key] -= part;
        castle.store[key] += part;
      }
      lines.push(`${text(went)} withdraw into ${castle.name}.`);
    }
  }
  if (own.soldiers <= 0) {
    // Guns without men to pull them are left for the castle to haul in.
    if (castle && own.cannons > 0) {
      castle.garrison.cannons += own.cannons;
      own.cannons = 0;
    }
    army.contingents = [];
    removeArmy(state, army.id);
    return lines;
  }

  const refuge =
    options.refuges.find(
      (entry) =>
        entry.kind === plan.refuge?.kind && entry.id === plan.refuge.id,
    ) ?? options.refuges[0];
  if (!refuge) {
    if (castlesOf(state, realm.id).length > 0) {
      // Surrounded with no castle to take them: they slip away one by one.
      state.provinces[army.provinceId]!.population += own.soldiers;
      lines.push(`${text(own)} have nowhere to go and disband.`);
      army.contingents = [];
      removeArmy(state, army.id);
    } else army.status = 'CAMPED';
    return lines;
  }
  const here = army.provinceId;
  const route =
    findRoute(state, realm.id, here, refuge.provinceId) ??
    straightRoute(state, here, refuge.provinceId);
  army.status = 'CAMPED';
  const mission = begin(
    state,
    army,
    refuge.kind === 'CASTLE' ? 'GARRISON' : refuge.capital ? 'RETURN' : 'MOVE',
    route,
    refuge.kind === 'CASTLE' ? { castleId: refuge.id } : {},
  );
  lines.push(
    `${text(own)} fall back towards ${refuge.name} and arrive on ${formatDate(mission.arriveDay, true)}.`,
  );
  return lines;
}

/** The player decides for his own survivors, once he has read the report. */
export function askRetreats(state: GameState, provinceId: string): void {
  for (const army of armiesOf(state, state.playerId)) {
    if (army.status !== 'RETREAT') continue;
    if (
      state.decisions.some(
        (entry) => entry.kind === 'RETREAT' && entry.armyId === army.id,
      )
    )
      continue;
    ask(state, { kind: 'RETREAT', armyId: army.id, provinceId });
  }
}

/** The player's order for the survivors of a lost city. */
export function orderRetreat(
  state: GameState,
  realmId: string,
  armyId: string,
  plan: RetreatPlan,
): Outcome<string[]> {
  const options = retreatOptions(state, armyId);
  if (!options || options.army.realmId !== realmId) {
    return refuse('These soldiers have already moved on.');
  }
  const { inside } = plan;
  if (inside.soldiers > 0 && options.shut) return refuse(options.shut);
  if (inside.soldiers > options.room) {
    return refuse(
      `The castle has room for ${options.room.toLocaleString('en')} more soldiers.`,
    );
  }
  if (
    inside.soldiers > options.soldiers ||
    inside.cannons > options.cannons ||
    inside.soldiers < 0 ||
    inside.cannons < 0
  ) {
    return refuse('There are not that many survivors.');
  }
  const lines = carryOutRetreat(state, armyId, plan);
  return done(lines, lines.join(' '));
}
