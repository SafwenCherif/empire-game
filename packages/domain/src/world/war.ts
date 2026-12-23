import { departure, slowdownDays, surveyFrontier } from './intelligence.js';

import type { ArmyStats, MarchPace, RationPolicy } from '../army.js';
import {
  autoResolveBattle,
  forceOutcomes,
  type BattleSetup,
  type BattleState,
  type ForceSpec,
  type SideId,
} from '../battle.js';
import { winChance } from '../army.js';
import {
  dailyFood,
  idleArmies,
  defendersOf,
  gunScaleFor,
  judgeArmy,
  strengthOfPools,
  wallsOf,
  type DefenderPool,
} from './forces.js';
import {
  approachesTo,
  attackRoute,
  canAttack,
  castleAccess,
  findRoute,
  travelDays,
  type Route,
} from './routes.js';
import {
  askRetreats,
  carryOutRetreat,
  gatherSurvivors,
  planRetreat,
} from './retreat.js';
import { WORLD_RULES } from './rules.js';
import { liftSiege, openSiege } from './sieges.js';
import {
  activeWarsOf,
  alliesOfRealm,
  areAlliedRealms,
  armiesOf,
  armyCannons,
  armySoldiers,
  ask,
  castlesOf,
  cityTroops,
  clamp,
  done,
  emptyStores,
  foldCapital,
  isFriendlyGround,
  isWinter,
  landChanged,
  livingRealms,
  months,
  moveStore,
  moveTroops,
  newId,
  pairKey,
  provincesOf,
  record,
  refuse,
  roll,
  STORE_KEYS,
  warBetween,
  type BattleReport,
  type Contingent,
  type FieldArmy,
  type ForceReport,
  type GameState,
  type Mission,
  type MissionKind,
  type Outcome,
  type PendingBattle,
  type Province,
  type Realm,
  type StageKind,
  type Stores,
  type Stronghold,
  type Troops,
  type War,
} from './state.js';

/**
 * Wars as campaigns: armies leave the capital with real soldiers and real
 * supplies, fight one battle after another with whoever is left, and only
 * come back as the men who survived.
 */

// -------------------------------------------------------------------- wars

export function stage(
  state: GameState,
  war: War,
  kind: StageKind,
  byId: string,
  placeName: string,
  text: string,
): void {
  war.stages.push({ day: state.day, kind, byId, placeName, text });
  if (war.stages.length > 60) war.stages.splice(1, 1);
  if (kind !== 'ALLY') war.lastActionDay = state.day;
}

export function declareWar(
  state: GameState,
  attackerId: string,
  defenderId: string,
): Outcome<War> {
  const attacker = state.realms[attackerId]!;
  const defender = state.realms[defenderId];
  if (!defender?.alive) return refuse('That empire no longer exists.');
  if (attackerId === defenderId)
    return refuse('An empire cannot fight itself.');
  const known = warBetween(state, attackerId, defenderId);
  if (known) return done(known);

  const targets = [
    ...provincesOf(state, defenderId).map((entry) =>
      canAttack(state, attackerId, entry.id),
    ),
    ...castlesOf(state, defenderId)
      .filter(
        (entry) => state.provinces[entry.provinceId]!.ownerId === attackerId,
      )
      .map((entry) => castleAccess(state, attackerId, entry.id)),
  ];
  if (!targets.some((entry) => entry.ok)) {
    return refuse(
      targets.find((entry) => entry.from.length > 0)?.reason ??
        `${defender.name} does not border your empire, so there is nowhere to attack.`,
    );
  }
  const war: War = {
    id: newId(state, 'w'),
    attackerId,
    defenderId,
    startDay: state.day,
    endDay: null,
    outcome: null,
    stages: [],
    losses: {},
    gains: {},
    lastActionDay: state.day,
  };
  state.wars[war.id] = war;
  state.relations[pairKey(attackerId, defenderId)] = 4;
  // Friends of the victim think less of the aggressor.
  for (const friend of alliesOfRealm(state, defenderId)) {
    const key = pairKey(friend.id, attackerId);
    if (friend.id !== attackerId && state.relations[key] !== undefined) {
      state.relations[key] = clamp(state.relations[key] - 15, 0, 100);
    }
  }
  const text = `${attacker.name} declares war on ${defender.name}.`;
  stage(state, war, 'DECLARED', attackerId, defender.name, text);
  record(state, 'war', text, [attackerId, defenderId], defender.capitalId);
  if (defenderId === state.playerId) {
    ask(state, { kind: 'WAR_DECLARED', warId: war.id });
  }
  return done(war);
}

/** Sends everyone home and freezes the borders as they are. */
export function endWar(
  state: GameState,
  war: War,
  outcome: 'PEACE' | 'CONQUEST',
  text: string,
): void {
  if (war.endDay !== null) return;
  war.endDay = state.day;
  war.outcome = outcome;
  stage(
    state,
    war,
    outcome === 'PEACE' ? 'PEACE' : 'CONQUERED',
    war.attackerId,
    '',
    text,
  );
  const pair = [war.attackerId, war.defenderId] as const;
  if (outcome === 'PEACE') {
    state.truces[pairKey(...pair)] =
      state.day + months(WORLD_RULES.truceMonths);
    state.relations[pairKey(...pair)] = 24;
  }
  for (const siege of Object.values(state.sieges)) {
    if (siege.warId === war.id) liftSiege(state, siege.castleId, text);
  }
  for (const battle of Object.values(state.battles)) {
    if (battle.warId !== war.id) continue;
    delete state.battles[battle.id];
    state.decisions = state.decisions.filter(
      (entry) => entry.kind !== 'BATTLE' || entry.battleId !== battle.id,
    );
    const army = state.armies[battle.armyId];
    if (army) army.status = 'CAMPED';
  }
  state.decisions = state.decisions.filter(
    (entry) =>
      !('warId' in entry && entry.warId === war.id) &&
      !(
        entry.kind === 'THREAT' && state.armies[entry.armyId]?.warId === war.id
      ),
  );
  for (const army of Object.values(state.armies)) {
    if (army.warId !== war.id) continue;
    army.warId = null;
    if (army.mission?.kind === 'ATTACK' || army.mission?.kind === 'SIEGE') {
      army.mission = null;
      army.status = 'CAMPED';
    }
    releaseAllies(state, army);
    // The player decides when his own army goes home; others just go.
    if (army.realmId !== state.playerId && army.status === 'CAMPED') {
      sendHome(state, army);
    }
  }
}

// ----------------------------------------------------------------- raising

export interface Levy {
  soldiers: number;
  cannons: number;
  food: number;
  powder: number;
  equipment: number;
  king?: boolean;
  pace?: MarchPace;
  rations?: RationPolicy;
  name?: string;
  /** A column only brings men somewhere; it is not an army of its own. */
  column?: boolean;
}

/** A sensible load for so many soldiers, within what the stores hold. */
export function suggestSupplies(
  realm: Realm,
  soldiers: number,
  cannons: number,
  monthsOut = 3,
): Pick<Levy, 'food' | 'powder' | 'equipment'> {
  const rules = WORLD_RULES;
  return {
    food: Math.floor(
      Math.min(
        realm.store.food * 0.9,
        soldiers * rules.fieldRation * monthsOut,
      ),
    ),
    powder: Math.floor(
      Math.min(
        realm.store.powder,
        cannons * rules.powderPerBattle * 3.5 + cannons * 6,
      ),
    ),
    equipment: Math.floor(
      Math.min(realm.store.equipment, Math.ceil(soldiers * 1.05)),
    ),
  };
}

function checkLevy(realm: Realm, levy: Levy): string | null {
  const wanted: [number, number, string][] = [
    [levy.soldiers, realm.reserve.soldiers, 'soldiers in the capital'],
    [levy.cannons, realm.reserve.cannons, 'cannons in the capital'],
    [levy.food, realm.store.food, 'food in the granaries'],
    [levy.powder, realm.store.powder, 'gunpowder in the arsenal'],
    [levy.equipment, realm.store.equipment, 'sets of arms in the arsenal'],
  ];
  for (const [need, have, label] of wanted) {
    if (!Number.isFinite(need) || need < 0) return 'Enter whole numbers only.';
    if (Math.floor(need) > Math.floor(have + 1e-6)) {
      return `Only ${Math.floor(have).toLocaleString('en')} ${label}.`;
    }
  }
  return null;
}

const ORDINALS = [
  'Second',
  'Third',
  'Fourth',
  'Fifth',
  'Sixth',
  'Seventh',
  'Eighth',
  'Ninth',
  'Tenth',
];
export const MAIN_ARMY = 'First Imperial Army';

/** A free name for a new army, and whether it becomes the main one. */
export function nameArmy(
  state: GameState,
  realmId: string,
): { name: string; main: boolean } {
  const own = armiesOf(state, realmId);
  if (!own.some((army) => army.role === 'MAIN')) {
    return { name: MAIN_ARMY, main: true };
  }
  const used = new Set(own.map((army) => army.name));
  const name =
    ORDINALS.map((word) => `${word} Army`).find((title) => !used.has(title)) ??
    `Army ${state.nextId}`;
  return { name, main: false };
}

/** Moves soldiers and supplies out of the capital into a new field army. */
export function raiseArmy(
  state: GameState,
  realmId: string,
  levy: Levy,
  minimum = 100,
): Outcome<FieldArmy> {
  const realm = state.realms[realmId]!;
  if (!realm.capitalId) {
    return refuse('Without a capital there is nowhere to raise an army.');
  }
  const problem = checkLevy(realm, levy);
  if (problem) return refuse(problem);
  if (levy.soldiers < minimum) {
    return refuse(`An army needs at least ${minimum} soldiers.`);
  }
  const title = levy.column
    ? { name: levy.name ?? 'Column', main: false }
    : nameArmy(state, realmId);
  const force: Contingent = { realmId, soldiers: 0, cannons: 0 };
  moveTroops(realm.reserve, force, 'soldiers', levy.soldiers);
  moveTroops(realm.reserve, force, 'cannons', levy.cannons);
  const army: FieldArmy = {
    id: newId(state, 'a'),
    name: levy.name ?? title.name,
    realmId,
    contingents: [force],
    food: 0,
    powder: 0,
    equipment: 0,
    provinceId: realm.capitalId,
    status: 'CAMPED',
    mission: null,
    pace: levy.pace ?? 'STEADY',
    rations: levy.rations ?? 'FULL',
    king: levy.king ?? false,
    morale: clamp(58 + realm.training * 0.2 - realm.weariness * 0.2, 25, 90),
    health: 94,
    fatigue: 0,
    experience: 0,
    warId: null,
    startSoldiers: force.soldiers,
    ...(levy.column ? { role: 'COLUMN' } : title.main ? { role: 'MAIN' } : {}),
  };
  if (army.king) {
    realm.ride = null;
    // There is only one king: he leaves any other army he was with.
    for (const other of Object.values(state.armies)) {
      if (other.realmId === realmId) other.king = false;
    }
  }
  loadSupplies(realm.store, army, levy);
  state.armies[army.id] = army;
  return done(army);
}

const loadSupplies = (
  store: Stores,
  army: FieldArmy,
  load: Pick<Levy, 'food' | 'powder' | 'equipment'>,
): void => {
  for (const key of ['food', 'powder', 'equipment'] as const) {
    const moved = Math.min(store[key], Math.max(0, load[key]));
    store[key] -= moved;
    army[key] += moved;
  }
};

// ---------------------------------------------------------------- marching

/** Where an army that is given new orders on the road turns off. */
export interface Detour {
  nextId: string;
  /** Days from the last place it passed to where it is now, and onwards. */
  back: number;
  ahead: number;
  km: number;
}
const detours = new WeakMap<FieldArmy, Detour>();

export function begin(
  state: GameState,
  army: FieldArmy,
  kind: MissionKind,
  route: Route,
  extra: Partial<Mission> = {},
): Mission {
  const days = travelDays(
    route,
    armySoldiers(army),
    armyCannons(army),
    army.pace,
    isWinter(state.day),
  );
  const mission: Mission = {
    kind,
    provinceId: route.path[route.path.length - 1]!,
    castleId: null,
    armyId: null,
    path: route.path,
    km: route.km,
    startDay: state.day,
    arriveDay: state.day + days,
    naval: false,
    ...extra,
  };
  const detour = detours.get(army);
  detours.delete(army);
  if (detour && route.path[1] === detour.nextId) {
    // The new road goes on the way they were already going.
    mission.startDay = state.day - detour.back;
    mission.arriveDay = Math.max(state.day + 1, mission.startDay + days);
  } else if (detour) {
    mission.path = [detour.nextId, ...route.path];
    mission.km += detour.km;
    mission.startDay = state.day - detour.ahead;
    mission.arriveDay =
      state.day + detour.back + (route.path.length > 1 ? days : 0);
    mission.arriveDay = Math.max(state.day + 1, mission.arriveDay);
  }
  army.mission = mission;
  army.status = 'MARCHING';
  // Whoever it was marching against can breathe again.
  state.decisions = state.decisions.filter(
    (entry) => entry.kind !== 'THREAT' || entry.armyId !== army.id,
  );
  return mission;
}

const legKm = (state: GameState, fromId: string, toId: string): number =>
  state.provinces[fromId]!.links.find((link) => link.id === toId)?.km ??
  straightRoute(state, fromId, toId).km;

/** Where a marching army would turn off, and how far along the road it is. */
export function turnOff(
  state: GameState,
  army: FieldArmy,
): { provinceId: string; detour: Detour | null } {
  const { path, arriveDay } = army.mission!;
  const startDay = army.mission!.progressOrigin ?? army.mission!.startDay;
  const legs = path.slice(1).map((id, index) => legKm(state, path[index]!, id));
  const total = legs.reduce((sum, km) => sum + km, 0);
  const days = Math.max(1, arriveDay - startDay);
  let gone = clamp((state.day - startDay) / days, 0, 1) * total;
  let leg = 0;
  while (leg < legs.length - 1 && gone > legs[leg]!) {
    gone -= legs[leg]!;
    leg += 1;
  }
  if (total <= 0 || gone <= 0) return { provinceId: path[leg]!, detour: null };
  const perKm = days / total;
  return {
    provinceId: path[leg]!,
    detour: {
      nextId: path[leg + 1]!,
      back: Math.ceil(gone * perKm),
      ahead: Math.floor((legs[leg]! - gone) * perKm),
      km: Math.round(gone),
    },
  };
}

/** Takes a marching army off its road, at the last place it came through. */
function leaveRoad(state: GameState, army: FieldArmy): void {
  const { provinceId, detour } = turnOff(state, army);
  army.provinceId = provinceId;
  army.status = 'CAMPED';
  army.mission = null;
  if (detour) detours.set(army, detour);
}

const notReady = (army: FieldArmy): string | null =>
  army.status === 'CAMPED' || army.status === 'MARCHING'
    ? null
    : army.status === 'SIEGE'
      ? 'This army is besieging a castle. Lift the siege first.'
      : army.status === 'RETREAT'
        ? 'These survivors are waiting for you to decide where they go.'
        : 'This army is about to give battle.';

/**
 * Gives an order to an army. One that is already marching turns off the road
 * it is on; if the order proves impossible it simply marches on as before.
 */
export function ordered<T>(
  state: GameState,
  army: FieldArmy,
  give: () => Outcome<T>,
): Outcome<T> {
  const busy = notReady(army);
  if (busy) return refuse(busy);
  if (army.status !== 'MARCHING') return give();
  const { provinceId, status, mission } = army;
  leaveRoad(state, army);
  const result = give();
  if (!result.ok) {
    detours.delete(army);
    Object.assign(army, { provinceId, status, mission });
  }
  return result;
}

/** Halts a marching army: it goes back to the last friendly place it passed. */
export function haltArmy(
  state: GameState,
  armyId: string,
): Outcome<Mission | null> {
  const army = state.armies[armyId];
  if (!army) return refuse('That army no longer exists.');
  if (army.status !== 'MARCHING') return refuse('This army is not marching.');
  return ordered(state, army, () => {
    if (!isFriendlyGround(state, army.realmId, army.provinceId)) {
      return refuse('It cannot stop here: this is not friendly land.');
    }
    const detour = detours.get(army);
    if (!detour || detour.back < 1) {
      detours.delete(army);
      return done(null);
    }
    return done(
      begin(state, army, 'MOVE', { path: [army.provinceId], km: 0, seaKm: 0 }),
    );
  });
}

/** Marches to a besieged castle to drive the besiegers off. */
export function orderRelief(
  state: GameState,
  armyId: string,
  castleId: string,
): Outcome<Mission> {
  const army = state.armies[armyId];
  const castle = state.castles[castleId];
  const siege = state.sieges[castleId];
  if (!army || !castle) return refuse('That army no longer exists.');
  const besieger = siege ? state.armies[siege.armyId] : undefined;
  if (!besieger) return refuse('The siege is already over.');
  if (
    castle.ownerId !== army.realmId &&
    !areAlliedRealms(state, castle.ownerId, army.realmId)
  ) {
    return refuse('Only your own and allied castles can be relieved.');
  }
  const war = warBetween(state, army.realmId, besieger.realmId);
  if (!war) {
    return refuse(
      `You are not at war with ${state.realms[besieger.realmId]!.name}.`,
    );
  }
  return ordered(state, army, () => {
    const route = findRoute(
      state,
      army.realmId,
      army.provinceId,
      castle.provinceId,
      { lastStepOpen: true },
    );
    if (!route) return refuse('No open road leads to the castle.');
    army.warId = war.id;
    return done(begin(state, army, 'RELIEVE', route, { castleId }));
  });
}

export interface MarchForecast {
  km: number;
  days: number;
  naval: boolean;
  baseId: string;
  path: string[];
}

/** How an army (or a levy from the capital) would reach a target. */
export function forecastMarch(
  state: GameState,
  realmId: string,
  fromId: string,
  targetId: string,
  troops: Troops,
  pace: MarchPace,
): MarchForecast | null {
  const plan = attackRoute(state, realmId, fromId, targetId);
  if (!plan) return null;
  return {
    km: plan.route.km,
    days: travelDays(
      plan.route,
      troops.soldiers,
      troops.cannons,
      pace,
      isWinter(state.day),
    ),
    naval: plan.naval,
    baseId: plan.baseId,
    path: plan.route.path,
  };
}

/** Preview the actual levy without moving the king or spending supplies. */
export function levyStrength(state: GameState, levy: Levy) {
  const me = state.realms[state.playerId]!;
  const preview = {
    ...state,
    armies: {},
    realms: {
      ...state.realms,
      [me.id]: { ...me, store: { ...me.store }, reserve: { ...me.reserve } },
    },
  };
  const raised = raiseArmy(preview, me.id, levy);
  return raised.ok ? judgeArmy(preview, raised.value).strength : 0;
}

export function defaultExpedition(state: GameState) {
  const me = state.realms[state.playerId]!;
  const army = idleArmies(state, me.id)
    .filter((a) => a.role !== 'COLUMN')
    .sort((a, b) => armySoldiers(b) - armySoldiers(a))[0];
  const soldiers = Math.floor((me.reserve.soldiers * 0.8) / 50) * 50;
  const cannons = me.reserve.cannons;
  const levy = {
    soldiers,
    cannons,
    king: true,
    ...suggestSupplies(me, soldiers, cannons),
  };
  const troops = army
    ? { soldiers: armySoldiers(army), cannons: armyCannons(army) }
    : levy;
  return {
    army,
    levy,
    troops,
    strength: army
      ? judgeArmy(state, army).strength
      : levyStrength(state, levy),
  };
}

export function slowAdvance(state: GameState, id: string): Outcome<number> {
  const army = state.armies[id];
  const m = army?.mission;
  if (
    !army ||
    army.realmId !== state.playerId ||
    m?.kind !== 'ATTACK' ||
    !state.decisions.some((d) => d.kind === 'COLUMN' && d.armyId === id) ||
    m.arriveDay <= state.day
  )
    return refuse('No attack to slow.');
  // Preserve distance already covered when stretching the remaining journey.
  const remaining = m.arriveDay - state.day;
  const delay = slowdownDays(m, state.day);
  const origin = m.progressOrigin ?? m.startDay;
  m.progressOrigin = origin - ((state.day - origin) * delay) / remaining;
  m.arriveDay += delay;
  army.pace = 'CAREFUL';
  return done(m.arriveDay);
}

/** Marches on an enemy city, declaring war first if there is peace. */
export function orderAttack(
  state: GameState,
  armyId: string,
  provinceId: string,
): Outcome<Mission> {
  const army = state.armies[armyId];
  if (!army) return refuse('That army no longer exists.');
  const access = canAttack(state, army.realmId, provinceId);
  if (!access.ok) return refuse(access.reason);
  const target = state.provinces[provinceId]!;
  const order = ordered(state, army, () => {
    const plan = attackRoute(state, army.realmId, army.provinceId, provinceId);
    if (!plan) return refuse('No friendly road leads to that border.');
    const war = declareWar(state, army.realmId, target.ownerId);
    if (!war.ok) return war;
    army.warId = war.value.id;
    return done(
      begin(state, army, 'ATTACK', plan.route, { naval: plan.naval }),
    );
  });
  if (!order.ok) return order;
  record(
    state,
    'war',
    `${state.realms[army.realmId]!.name} marches on ${target.name}.`,
    [army.realmId, target.ownerId],
    provinceId,
  );
  if (army.realmId === state.playerId) {
    const briefing = departure(
      state,
      army,
      provinceId,
      order.value.arriveDay - state.day,
    );
    if (briefing) order.value.briefing = briefing;
  }
  announceThreat(state, army, provinceId);
  return order;
}

/** Marches to a castle and begins a siege there. */
export function orderSiege(
  state: GameState,
  armyId: string,
  castleId: string,
): Outcome<Mission> {
  const army = state.armies[armyId];
  const castle = state.castles[castleId];
  if (!army || !castle) return refuse('That army no longer exists.');
  const access = castleAccess(state, army.realmId, castleId);
  if (!access.ok) return refuse(access.reason);
  if (state.sieges[castleId]) {
    return refuse('The castle is already under siege. Send reinforcements.');
  }
  const own = state.provinces[castle.provinceId]!.ownerId === army.realmId;
  const order = ordered(state, army, () => {
    const plan = own
      ? {
          route: findRoute(
            state,
            army.realmId,
            army.provinceId,
            castle.provinceId,
          ),
          naval: false,
        }
      : attackRoute(state, army.realmId, army.provinceId, castle.provinceId);
    if (!plan?.route) return refuse('No friendly road leads to that castle.');
    const war = declareWar(state, army.realmId, castle.ownerId);
    if (!war.ok) return war;
    army.warId = war.value.id;
    return done(
      begin(state, army, 'SIEGE', plan.route, {
        castleId,
        naval: plan.naval,
      }),
    );
  });
  if (!order.ok) return order;
  record(
    state,
    'war',
    `${state.realms[army.realmId]!.name} marches to besiege ${castle.name}.`,
    [army.realmId, castle.ownerId],
    castle.provinceId,
  );
  announceThreat(state, army, castle.provinceId, castle.ownerId);
  return order;
}

/** Camps the army in another friendly province. */
export function orderMove(
  state: GameState,
  armyId: string,
  provinceId: string,
): Outcome<Mission> {
  const army = state.armies[armyId];
  if (!army) return refuse('That army no longer exists.');
  if (army.status === 'CAMPED' && army.provinceId === provinceId)
    return refuse('The army is already there.');
  if (!isFriendlyGround(state, army.realmId, provinceId)) {
    return refuse('Armies can only camp on your own or allied land.');
  }
  return ordered(state, army, () => {
    const route = findRoute(state, army.realmId, army.provinceId, provinceId);
    if (!route) return refuse('No open road leads there.');
    return done(begin(state, army, 'MOVE', route));
  });
}

/** Back to the capital, where the survivors rejoin the reserve. */
export function sendHome(
  state: GameState,
  army: FieldArmy,
): Outcome<Mission | null> {
  const realm = state.realms[army.realmId]!;
  if (!realm.capitalId) return refuse('There is no capital to return to.');
  const home = realm.capitalId;
  return ordered<Mission | null>(state, army, () => {
    releaseAllies(state, army);
    if (army.provinceId === home && !detours.has(army)) {
      disband(state, army);
      return done(null);
    }
    const route =
      findRoute(state, army.realmId, army.provinceId, home) ??
      straightRoute(state, army.provinceId, home);
    return done(begin(state, army, 'RETURN', route));
  });
}

/** When every road is closed: small parties slip home the long way round. */
export function straightRoute(
  state: GameState,
  fromId: string,
  toId: string,
): Route {
  const a = state.provinces[fromId]!.center;
  const b = state.provinces[toId]!.center;
  const flat =
    Math.hypot(
      (a[0] - b[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180),
      a[1] - b[1],
    ) * 111;
  return { path: [fromId, toId], km: Math.round(flat * 1.7 + 80), seaKm: 0 };
}

/** The army joins the reserve; its wagons are emptied into the arsenal. */
export function disband(state: GameState, army: FieldArmy): void {
  const realm = state.realms[army.realmId]!;
  for (const part of [...army.contingents]) {
    if (part.realmId !== realm.id) continue;
    moveTroops(part, realm.reserve, 'soldiers');
    moveTroops(part, realm.reserve, 'cannons');
  }
  for (const key of ['food', 'powder', 'equipment'] as const) {
    realm.store[key] += army[key];
    army[key] = 0;
  }
  // Veterans raise the standard of the whole army.
  realm.training = clamp(realm.training + army.experience * 0.12, 20, 95);
  removeArmy(state, army.id);
}

export function removeArmy(state: GameState, armyId: string): void {
  delete state.armies[armyId];
  state.decisions = state.decisions.filter(
    (entry) => !('armyId' in entry) || entry.armyId !== armyId,
  );
  for (const other of Object.values(state.armies)) {
    // Columns on their way to an army that is gone turn round.
    if (other.mission?.kind === 'JOIN' && other.mission.armyId === armyId) {
      other.mission = null;
      other.status = 'CAMPED';
      sendHome(state, other);
    }
  }
}

/** Allied contingents leave and march home as armies of their own realm. */
export function releaseAllies(state: GameState, army: FieldArmy): void {
  for (const part of [...army.contingents]) {
    if (part.realmId === army.realmId) continue;
    army.contingents = army.contingents.filter((entry) => entry !== part);
    const realm = state.realms[part.realmId];
    if (!realm?.alive || part.soldiers <= 0) continue;
    const share =
      part.soldiers / Math.max(1, part.soldiers + armySoldiers(army));
    const own: FieldArmy = {
      ...army,
      id: newId(state, 'a'),
      name: `${realm.name} contingent`,
      realmId: realm.id,
      contingents: [part],
      food: army.food * share,
      powder: army.powder * share,
      equipment: army.equipment * share,
      status: 'CAMPED',
      mission: null,
      king: false,
      warId: null,
      startSoldiers: part.soldiers,
      role: 'COLUMN',
    };
    delete own.musterId;
    delete own.origins;
    army.food -= own.food;
    army.powder -= own.powder;
    army.equipment -= own.equipment;
    state.armies[own.id] = own;
    sendHome(state, own);
  }
}

// ----------------------------------------------------------- reinforcements

/**
 * Where others can join an army: where it camps, or where it is going. They
 * wait on the friendly side of the border if it marches against an enemy.
 */
export function meetingPlace(state: GameState, army: FieldArmy): string {
  if (army.status !== 'MARCHING' || !army.mission) return army.provinceId;
  const { path } = army.mission;
  for (let at = path.length - 1; at >= 0; at -= 1) {
    if (isFriendlyGround(state, army.realmId, path[at]!)) return path[at]!;
  }
  return army.provinceId;
}

/** A convoy of real soldiers and supplies from the capital to an army. */
export function sendReinforcements(
  state: GameState,
  realmId: string,
  armyId: string,
  levy: Levy,
): Outcome<Mission> {
  const target = state.armies[armyId];
  const realm = state.realms[realmId]!;
  if (!target) return refuse('That army no longer exists.');
  if (!realm.capitalId) return refuse('There is no capital to send them from.');
  const problem = checkLevy(realm, levy);
  if (problem) return refuse(problem);
  const goods = levy.food + levy.powder + levy.equipment + levy.cannons;
  if (levy.soldiers < 1 && goods < 1) return refuse('Choose what to send.');
  if (levy.soldiers < 50) {
    return refuse('A convoy needs at least 50 soldiers to guard the road.');
  }
  const goal = meetingPlace(state, target);
  const route = findRoute(state, realmId, realm.capitalId, goal, {
    friendId: target.realmId,
    lastStepOpen: true,
  });
  if (!route) return refuse('No open road leads from the capital to the army.');
  const raised = raiseArmy(
    state,
    realmId,
    {
      ...levy,
      king: false,
      column: true,
      name:
        realmId === target.realmId
          ? 'Reinforcements'
          : `${realm.name} contingent`,
    },
    1,
  );
  if (!raised.ok) return raised;
  raised.value.warId = target.warId;
  return done(begin(state, raised.value, 'JOIN', route, { armyId }));
}

/**
 * Leads part of a castle's garrison out into the field: the way back for an
 * empire that has lost its last city but still holds a castle.
 */
export function sally(
  state: GameState,
  realmId: string,
  castleId: string,
  troops: Troops,
): Outcome<FieldArmy> {
  const castle = state.castles[castleId];
  if (!castle || castle.ownerId !== realmId) {
    return refuse('You do not hold this castle.');
  }
  if (state.sieges[castleId]) {
    return refuse('The castle is under siege: nobody can get out.');
  }
  if (troops.soldiers < 100)
    return refuse('An army needs at least 100 soldiers.');
  if (
    troops.soldiers > castle.garrison.soldiers ||
    troops.cannons > castle.garrison.cannons
  ) {
    return refuse('The garrison is not that large.');
  }
  const force: Contingent = { realmId, soldiers: 0, cannons: 0 };
  moveTroops(castle.garrison, force, 'soldiers', troops.soldiers);
  moveTroops(castle.garrison, force, 'cannons', troops.cannons);
  const title = nameArmy(state, realmId);
  const army = looseArmy(state, realmId, castle.provinceId, force);
  army.name = title.name;
  if (title.main) army.role = 'MAIN';
  army.morale = 62;
  army.health = 90;
  army.fatigue = 0;
  for (const key of ['food', 'powder', 'equipment'] as const) {
    const part = castle.store[key] * 0.6;
    castle.store[key] -= part;
    army[key] += part;
  }
  return done(army);
}

/**
 * An army that did not come out of the reserve: survivors and columns. It
 * starts with empty wagons; whoever sends it loads them from a real store.
 */
export function looseArmy(
  state: GameState,
  realmId: string,
  provinceId: string,
  force: Contingent,
): FieldArmy {
  const army: FieldArmy = {
    id: newId(state, 'a'),
    name: 'Survivors',
    realmId,
    contingents: [force],
    food: 0,
    powder: 0,
    equipment: 0,
    provinceId,
    status: 'CAMPED',
    mission: null,
    pace: 'STEADY',
    rations: 'FULL',
    king: false,
    morale: 45,
    health: 82,
    fatigue: 25,
    experience: 1,
    warId: null,
    startSoldiers: force.soldiers,
  };
  state.armies[army.id] = army;
  return army;
}

/** Joins two armies of one empire that stand in the same province. */
export function mergeArmies(
  state: GameState,
  fromId: string,
  intoId: string,
): Outcome {
  const from = state.armies[fromId];
  const into = state.armies[intoId];
  if (!from || !into || fromId === intoId) return refuse('Choose two armies.');
  if (from.realmId !== into.realmId || from.provinceId !== into.provinceId) {
    return refuse('Both armies must stand in the same place.');
  }
  if (from.status !== 'CAMPED') {
    return refuse(notReady(from) ?? 'This army is on the march.');
  }
  if (into.status !== 'CAMPED' && into.status !== 'SIEGE') {
    return refuse(notReady(into) ?? 'That army is on the march.');
  }
  absorb(state, from, into);
  return done(undefined);
}

export function absorb(
  state: GameState,
  from: FieldArmy,
  into: FieldArmy,
): void {
  const added = armySoldiers(from);
  const total = Math.max(1, added + armySoldiers(into));
  const blend = (key: 'morale' | 'health' | 'fatigue' | 'experience'): void => {
    into[key] = (into[key] * (total - added) + from[key] * added) / total;
  };
  blend('morale');
  blend('health');
  blend('fatigue');
  blend('experience');
  for (const part of from.contingents) {
    const known = into.contingents.find(
      (entry) => entry.realmId === part.realmId,
    );
    if (known) {
      moveTroops(part, known, 'soldiers');
      moveTroops(part, known, 'cannons');
    } else into.contingents.push({ ...part });
  }
  from.contingents = [];
  // Whoever was on the way to the one now looks for the other.
  for (const other of Object.values(state.armies)) {
    if (other.mission?.kind === 'JOIN' && other.mission.armyId === from.id) {
      other.mission.armyId = into.id;
    }
  }
  for (const key of ['food', 'powder', 'equipment'] as const) {
    into[key] += from[key];
    from[key] = 0;
  }
  into.king ||= from.king;
  into.startSoldiers += added;
  if (from.role === 'MAIN') {
    into.role = 'MAIN';
    if (into.name !== MAIN_ARMY) into.name = from.name;
  } else if (into.role === 'COLUMN' && from.role !== 'COLUMN') {
    delete into.role;
    into.name = from.name;
  }
  for (const [key, troops] of Object.entries(from.origins ?? {})) {
    const known = ((into.origins ??= {})[key] ??= { soldiers: 0, cannons: 0 });
    known.soldiers += troops.soldiers;
    known.cannons += troops.cannons;
  }
  removeArmy(state, from.id);
}

// --------------------------------------------------------- the daily routine

/** One day in the life of every army: eating, resting, marching, arriving. */
export function advanceArmies(state: GameState): void {
  const winter = isWinter(state.day) ? WORLD_RULES.winter : null;
  rideOut(state);
  // Attacks come last, so help that arrives on the same day is in time.
  const hostile = (army: FieldArmy): number =>
    army.mission && ['ATTACK', 'SIEGE', 'RELIEVE'].includes(army.mission.kind)
      ? 1
      : 0;
  for (const army of Object.values(state.armies).sort(
    (a, b) => hostile(a) - hostile(b),
  )) {
    if (!state.armies[army.id]) continue;
    if (armySoldiers(army) <= 0) {
      removeArmy(state, army.id);
      continue;
    }
    if (army.status === 'BATTLE') continue;
    if (army.status === 'RETREAT') {
      // Nobody has decided for them: the staff does.
      carryOutRetreat(state, army.id, planRetreat(state, army.id));
      continue;
    }
    feed(state, army);
    if (!state.armies[army.id]) continue;
    if (army.status !== 'MARCHING' || !army.mission) {
      // In winter only a roof over their heads lets men recover.
      const cold =
        winter &&
        (army.status === 'SIEGE' ||
          state.provinces[army.provinceId]!.ownerId !== army.realmId);
      army.fatigue = cold
        ? clamp(army.fatigue + winter.fatigue * 0.4, 0, 85)
        : Math.max(0, army.fatigue - 2.2);
      army.health = clamp(
        army.health +
          (army.status === 'SIEGE' ? -0.12 : 0.35) -
          (cold ? winter.health : 0),
        5,
        96,
      );
      army.morale = clamp(
        army.morale + (army.morale < 62 ? 0.3 : -0.04),
        5,
        100,
      );
      continue;
    }
    const pace = army.pace;
    const naval = army.mission.naval;
    army.fatigue = clamp(
      army.fatigue +
        (naval ? 0.5 : { CAREFUL: 0.35, STEADY: 0.8, FORCED: 1.9 }[pace]) +
        (winter?.fatigue ?? 0),
      0,
      85,
    );
    army.health = clamp(
      army.health -
        { CAREFUL: 0.05, STEADY: 0.1, FORCED: 0.28 }[pace] -
        (winter?.health ?? 0),
      5,
      96,
    );
    if (state.day >= army.mission.arriveDay) arrive(state, army);
  }
}

function feed(state: GameState, army: FieldArmy): void {
  // Friendly villages sell and give what they can; foreign ones hide it.
  const realm = state.realms[army.realmId]!;
  const home = state.provinces[army.provinceId]!.ownerId === army.realmId;
  const winter = isWinter(state.day) ? WORLD_RULES.winter : null;
  const foraged =
    (army.status === 'MARCHING' ? 0.25 : home ? 0.6 : 0.2) *
    (winter?.forage ?? 1);
  let need = dailyFood(army) * (winter?.food ?? 1) * (1 - foraged);
  // Inside the realm the crown's own granaries feed its armies.
  const peaceful =
    army.status === 'CAMPED' ||
    (army.status === 'MARCHING' &&
      ['MOVE', 'JOIN', 'GARRISON', 'RETURN'].includes(army.mission!.kind));
  if (home && peaceful) {
    const given = Math.min(need, Math.max(0, realm.store.food));
    realm.store.food -= given;
    need -= given;
  }
  if (army.food >= need) {
    army.food -= need;
    return;
  }
  army.food = 0;
  army.morale = clamp(army.morale - 1.6, 5, 100);
  army.health = clamp(army.health - 0.9, 5, 100);
  // Hungry men slip away home, a few in every thousand each day.
  for (const part of army.contingents) {
    const gone = Math.min(part.soldiers, Math.ceil(part.soldiers * 0.007));
    part.soldiers -= gone;
    const home = state.realms[part.realmId]?.capitalId;
    if (home) state.provinces[home]!.population += gone;
  }
}

function arrive(state: GameState, army: FieldArmy): void {
  const mission = army.mission!;
  const realm = state.realms[army.realmId]!;
  const from = army.provinceId;
  const target = state.provinces[mission.provinceId]!;
  const settle = (): void => {
    army.mission = null;
    army.status = 'CAMPED';
  };
  const camp = (): void => {
    const { path } = mission;
    settle();
    // If the place was lost meanwhile, they stop at the last friendly one.
    army.provinceId =
      [...path].reverse().find((id) => isFriendlyGround(state, realm.id, id)) ??
      realm.capitalId ??
      army.provinceId;
  };

  if (mission.kind === 'JOIN') {
    const into = mission.armyId ? state.armies[mission.armyId] : undefined;
    if (!into) {
      settle();
      sendHome(state, army);
      return;
    }
    const goal = meetingPlace(state, into);
    if (goal !== target.id) {
      // The army has moved on: follow it.
      camp();
      const here = army.provinceId;
      const route =
        findRoute(state, realm.id, here, goal, {
          friendId: into.realmId,
          lastStepOpen: true,
        }) ?? straightRoute(state, here, goal);
      begin(state, army, 'JOIN', route, { armyId: into.id });
      return;
    }
    if (into.status === 'MARCHING' || into.status === 'BATTLE') {
      // They wait here until it comes in, or comes back.
      army.provinceId = target.id;
      mission.arriveDay = state.day + 1;
      return;
    }
    const men = armySoldiers(army);
    const guns = armyCannons(army);
    record(
      state,
      'good',
      `${men.toLocaleString('en')} soldiers${guns ? ` and ${guns} cannons` : ''} of ${realm.name} reach the ${into.name} in ${target.name}.`,
      [into.realmId, army.realmId],
      target.id,
    );
    absorb(state, army, into);
    return;
  }

  if (mission.kind === 'GARRISON') {
    const place = mission.castleId ? state.castles[mission.castleId]! : target;
    if (
      place.ownerId !== realm.id ||
      (mission.castleId && state.sieges[mission.castleId])
    ) {
      camp();
      sendHome(state, army);
      return;
    }
    const post = mission.castleId ? place.garrison : cityTroops(state, target);
    for (const part of army.contingents) {
      moveTroops(part, post, 'soldiers');
      moveTroops(part, post, 'cannons');
    }
    for (const key of ['food', 'powder', 'equipment'] as const) {
      place.store[key] += army[key];
    }
    removeArmy(state, army.id);
    return;
  }

  if (mission.kind === 'RETURN') {
    if (realm.capitalId === target.id) {
      const men = armySoldiers(army);
      record(
        state,
        'info',
        `The ${army.name} of ${realm.name} is home: ${men.toLocaleString('en')} soldiers join the reserve.`,
        [realm.id],
        target.id,
      );
      army.provinceId = target.id;
      disband(state, army);
      return;
    }
    // The capital has moved or fallen while the army was on the road.
    camp();
    sendHome(state, army);
    return;
  }

  if (mission.kind === 'MOVE') {
    camp();
    gather(state, army);
    return;
  }

  if (mission.kind === 'RELIEVE') {
    const siege = state.sieges[mission.castleId!];
    const besieger = siege ? state.armies[siege.armyId] : undefined;
    const war = besieger && warBetween(state, realm.id, besieger.realmId);
    camp();
    if (!besieger || !war) return;
    army.warId = war.id;
    startBattle(state, army, target.id, war, besieger.realmId, false, {
      castleId: mission.castleId!,
      relief: true,
    });
    return;
  }

  // An attack or a siege: the war may have changed while the army marched.
  const enemyId =
    mission.kind === 'SIEGE'
      ? state.castles[mission.castleId!]!.ownerId
      : target.ownerId;
  const war = warBetween(state, realm.id, enemyId);
  if (enemyId === realm.id || !war) {
    if (target.ownerId === realm.id) army.provinceId = target.id;
    settle();
    record(
      state,
      'info',
      `The ${army.name} of ${realm.name} finds no enemy left at ${target.name}.`,
      [realm.id],
      target.id,
    );
    return;
  }
  const base =
    target.ownerId === realm.id
      ? target.id
      : approachesTo(state, realm.id, target.id)[0]?.provinceId;
  if (!base) {
    // The border was lost behind them: they cannot fight cut off.
    settle();
    record(
      state,
      'bad',
      `The ${army.name} of ${realm.name} turns back: ${target.name} no longer borders its territory.`,
      [realm.id],
      target.id,
    );
    return;
  }
  army.provinceId =
    target.ownerId === realm.id || state.provinces[from]!.ownerId !== realm.id
      ? base
      : (mission.path[mission.path.length - 2] ?? base);
  if (!isFriendlyGround(state, realm.id, army.provinceId)) {
    army.provinceId = base;
  }
  army.warId = war.id;
  if (mission.kind === 'SIEGE') {
    const castle = state.castles[mission.castleId!]!;
    settle();
    // Nobody walks past an army: whoever camps here has to be beaten first.
    const guards = fieldPools(state, target.id, army.realmId);
    if (guards.length > 0) {
      startBattle(state, army, target.id, war, castle.ownerId, mission.naval, {
        castleId: castle.id,
        relief: false,
      });
    } else openSiege(state, army, castle, war);
    return;
  }
  settle();
  startBattle(
    state,
    army,
    target.id,
    war,
    target.ownerId,
    mission.naval,
    undefined,
    mission.briefing,
  );
}

/** Columns called to the same muster become one army when they meet. */
function gather(state: GameState, army: FieldArmy): void {
  if (!army.musterId) return;
  const host = armiesOf(state, army.realmId).find(
    (other) =>
      other.id !== army.id &&
      other.musterId === army.musterId &&
      // Others who are still on their way here will come to them.
      !(
        other.mission?.kind === 'MOVE' &&
        other.mission.provinceId === army.provinceId
      ),
  );
  if (!host) return;
  if (host.provinceId === army.provinceId && host.status === 'CAMPED') {
    absorb(state, army, host);
    return;
  }
  // The others have moved on: follow them.
  const route = findRoute(
    state,
    army.realmId,
    army.provinceId,
    meetingPlace(state, host),
    { lastStepOpen: true },
  );
  if (route) begin(state, army, 'JOIN', route, { armyId: host.id });
}

/** The ruler reaches the army he has chosen to lead. */
function rideOut(state: GameState): void {
  for (const realm of Object.values(state.realms)) {
    if (!realm.ride || realm.ride.arriveDay > state.day) continue;
    const army = state.armies[realm.ride.armyId];
    realm.ride = null;
    if (!army) continue;
    army.king = true;
    record(
      state,
      'good',
      `The ruler of ${realm.name} takes command of the ${army.name}.`,
      [realm.id],
      army.provinceId,
    );
  }
}

/** Armies at war with a realm that camp or besiege in a province. */
function fieldPools(
  state: GameState,
  provinceId: string,
  againstId: string,
): DefenderPool[] {
  return Object.values(state.armies)
    .filter(
      (army) =>
        army.provinceId === provinceId &&
        (army.status === 'CAMPED' || army.status === 'SIEGE') &&
        !!warBetween(state, army.realmId, againstId),
    )
    .flatMap((army) => poolsOf(state, army));
}

const poolsOf = (state: GameState, army: FieldArmy): DefenderPool[] => {
  const { stats } = judgeArmy(state, army);
  return army.contingents.map((part) => ({
    kind: 'ARMY',
    realmId: part.realmId,
    troops: part,
    stats,
    army,
  }));
};

/**
 * A battle takes a day or two. Columns that would come in before it is over
 * hurry to the sound of the guns, on both sides.
 */
function lateArrivals(
  state: GameState,
  attacker: FieldArmy,
  provinceId: string,
  defenderId: string | null,
): void {
  const last = state.day + WORLD_RULES.battleDays;
  for (const army of Object.values(state.armies)) {
    const { mission } = army;
    if (army.id === attacker.id || army.status !== 'MARCHING' || !mission) {
      continue;
    }
    if (mission.arriveDay > last) continue;
    const helps =
      mission.kind === 'JOIN' &&
      mission.armyId === attacker.id &&
      mission.provinceId === attacker.provinceId;
    const defends =
      defenderId !== null &&
      mission.provinceId === provinceId &&
      ['MOVE', 'JOIN', 'GARRISON', 'RETURN'].includes(mission.kind) &&
      mission.castleId === null &&
      (army.realmId === defenderId ||
        areAlliedRealms(state, army.realmId, defenderId));
    if (!helps && !defends) continue;
    army.fatigue = clamp(army.fatigue + 4, 0, 85);
    record(
      state,
      'info',
      `${armySoldiers(army).toLocaleString('en')} soldiers of ${state.realms[army.realmId]!.name} reach the field at ${state.provinces[provinceId]!.name} while the battle is on.`,
      [army.realmId, attacker.realmId],
      provinceId,
    );
    arrive(state, army);
  }
}

/** Two armies face each other: the player decides how, or the staffs do. */
function startBattle(
  state: GameState,
  army: FieldArmy,
  provinceId: string,
  war: War,
  defenderId: string,
  naval: boolean,
  field?: PendingBattle['field'],
  briefing?: PendingBattle['briefing'],
): void {
  lateArrivals(state, army, provinceId, field ? null : defenderId);
  const battle: PendingBattle = {
    id: newId(state, 'b'),
    day: state.day,
    provinceId,
    armyId: army.id,
    warId: war.id,
    attackerId: army.realmId,
    defenderId,
    naval,
    seed: `${state.seed}|${state.nextId}|${state.day}`,
    ...(field ? { field } : {}),
    ...(briefing ? { briefing } : {}),
  };
  state.battles[battle.id] = battle;
  army.status = 'BATTLE';
  state.decisions = state.decisions.filter(
    (entry) => entry.kind !== 'THREAT' || entry.armyId !== army.id,
  );
  if ([battle.attackerId, battle.defenderId].includes(state.playerId)) {
    ask(state, { kind: 'BATTLE', battleId: battle.id });
  } else {
    settleBattle(state, battle.id, quickBattle(state, battle));
  }
}

function announceThreat(
  state: GameState,
  army: FieldArmy,
  provinceId: string,
  victimId: string = state.provinces[provinceId]!.ownerId,
): void {
  if (victimId !== state.playerId) return;
  ask(state, { kind: 'THREAT', armyId: army.id, provinceId });
}

// ----------------------------------------------------------------- battles

export interface BattleSides {
  army: FieldArmy;
  attackers: DefenderPool[];
  defenders: DefenderPool[];
}

/** Who is really there on the day of the battle. */
export function sidesOf(
  state: GameState,
  battle: PendingBattle,
): BattleSides | null {
  const army = state.armies[battle.armyId];
  if (!army) return null;
  const { stats } = judgeArmy(state, army);
  const landed: ArmyStats = battle.naval
    ? { ...stats, stamina: Math.max(5, stats.stamina - 10) }
    : stats;
  return {
    army,
    attackers: army.contingents.map((part) => ({
      kind: 'ARMY',
      realmId: part.realmId,
      troops: part,
      stats: landed,
      army,
    })),
    defenders: opponentsIn(state, battle),
  };
}

function opponentsIn(state: GameState, battle: PendingBattle): DefenderPool[] {
  if (!battle.field) {
    return defendersOf(state, state.provinces[battle.provinceId]!);
  }
  if (!battle.field.relief) {
    return fieldPools(state, battle.provinceId, battle.attackerId);
  }
  const siege = state.sieges[battle.field.castleId];
  const besieger = siege ? state.armies[siege.armyId] : undefined;
  return besieger ? poolsOf(state, besieger) : [];
}

/** In the open nobody has walls to stand behind. */
export const coverIn = (state: GameState, battle: PendingBattle): number =>
  battle.field ? 1 : wallsOf(state, state.provinces[battle.provinceId]!);

const blendStats = (pools: readonly DefenderPool[]): ArmyStats => {
  const men = pools.reduce((sum, pool) => sum + pool.troops.soldiers, 0) || 1;
  const keys = Object.keys(pools[0]!.stats) as (keyof ArmyStats)[];
  return Object.fromEntries(
    keys.map((key) => [
      key,
      Math.round(
        pools.reduce(
          (sum, pool) => sum + pool.stats[key] * pool.troops.soldiers,
          0,
        ) / men,
      ) || pools[0]!.stats[key],
    ]),
  ) as ArmyStats;
};

/** The battle as the 3D engine wants it, with exactly the men who are there. */
export function battleSetup(
  state: GameState,
  battle: PendingBattle,
): BattleSetup | null {
  const sides = sidesOf(state, battle);
  if (!sides) return null;
  const forcesOf = (pools: DefenderPool[], attacking: boolean): ForceSpec[] => {
    const realms = [...new Set(pools.map((pool) => pool.realmId))];
    return realms.map((realmId) => {
      const realm = state.realms[realmId]!;
      const own = pools.filter((pool) => pool.realmId === realmId);
      const stats = blendStats(own);
      const count = (key: keyof Troops): number =>
        own.reduce((sum, pool) => sum + pool.troops[key], 0);
      return {
        empireId: realmId,
        name: realm.name,
        color: realm.color,
        soldiers: count('soldiers') / 1000,
        cavalryShare: attacking ? 0.16 : 0.11,
        archerShare: attacking ? 0.2 : 0.26,
        cannons: count('cannons'),
        condition: stats.morale,
        stats,
        exact: true,
        cover: attacking ? 1 : coverIn(state, battle),
        king: attacking
          ? realmId === battle.attackerId && sides.army.king
          : own.some((pool) => pool.kind === 'RESERVE' || pool.army?.king),
      };
    });
  };
  const defenders = forcesOf(sides.defenders, false);
  return {
    attackers: forcesOf(sides.attackers, true),
    defenders:
      defenders.length > 0
        ? defenders
        : [
            {
              empireId: battle.defenderId,
              name: state.realms[battle.defenderId]!.name,
              color: state.realms[battle.defenderId]!.color,
              soldiers: 0.1,
              cavalryShare: 0,
              archerShare: 0.3,
              cannons: 0,
              condition: 30,
              king: false,
            },
          ],
    seed: battle.seed,
    // One scale for both sides, set by the larger park of artillery.
    gunScale: gunScaleFor(
      Math.max(
        ...[sides.attackers, sides.defenders].map((pools) =>
          pools.reduce((sum, pool) => sum + pool.troops.cannons, 0),
        ),
      ),
    ),
  };
}

/** Shares of each force lost, whatever way the battle was fought. */
export interface BattleOutcome {
  winner: SideId | 'DRAW';
  losses: {
    side: SideId;
    realmId: string;
    /** Killed or wounded, 0-1. */
    fallen: number;
    /** Ran from the field, 0-1. */
    fled: number;
    /** Guns lost, 0-1. */
    cannons: number;
  }[];
}

/** Reads the result of a battle that was fought in the 3D engine. */
export function outcomeOf(engine: BattleState): BattleOutcome {
  return {
    winner: engine.result?.winner ?? 'DRAW',
    losses: forceOutcomes(engine).map((entry) => ({
      side: entry.side,
      realmId: entry.empireId,
      fallen: clamp(entry.deadMen / Math.max(1, entry.startMen), 0, 1),
      fled: clamp(entry.fledMen / Math.max(1, entry.startMen), 0, 1),
      cannons: clamp(entry.lostCannons / Math.max(1, entry.startCannons), 0, 1),
    })),
  };
}

/** Fights the battle in the engine with both staffs in command. */
export function resolveByEngine(
  state: GameState,
  battleId: string,
): BattleOutcome | null {
  const battle = state.battles[battleId];
  const setup = battle ? battleSetup(state, battle) : null;
  return setup ? outcomeOf(autoResolveBattle(setup)) : null;
}

/** How a battle between two computer-led empires ends, without fighting it. */
export function quickBattle(
  state: GameState,
  battle: PendingBattle,
): BattleOutcome {
  const sides = sidesOf(state, battle)!;
  const strength = {
    A: strengthOfPools(sides.attackers),
    B: strengthOfPools(sides.defenders) * coverIn(state, battle),
  };
  const winner: SideId =
    roll(state) < winChance(strength.A, strength.B) ? 'A' : 'B';
  const loser: SideId = winner === 'A' ? 'B' : 'A';
  const closeness = clamp(
    strength[loser] / Math.max(0.001, strength[winner]),
    0,
    1.2,
  );
  const luck = 0.8 + 0.4 * roll(state);
  const share = {
    [winner]: {
      fallen: (0.04 + 0.27 * closeness ** 1.4) * luck,
      fled: 0.02,
      cannons: 0.03,
    },
    [loser]: {
      fallen: (0.3 + 0.14 * closeness) * luck,
      fled: 0.24,
      cannons: 0.45,
    },
  } as Record<SideId, { fallen: number; fled: number; cannons: number }>;
  const listed = (side: SideId, pools: DefenderPool[]) =>
    [...new Set(pools.map((pool) => pool.realmId))].map((realmId) => ({
      side,
      realmId,
      ...share[side],
    }));
  return {
    winner,
    losses: [...listed('A', sides.attackers), ...listed('B', sides.defenders)],
  };
}

const PLURALS: Record<keyof (Stores & Troops), string> = {
  gold: 'gold',
  food: 'food',
  powder: 'gunpowder',
  equipment: 'sets of arms',
  soldiers: 'soldiers',
  cannons: 'cannons',
};

export function describeSpoils(spoils: Stores & Troops): string {
  const parts = (Object.keys(PLURALS) as (keyof typeof PLURALS)[])
    .filter((key) => spoils[key] >= 1)
    .map(
      (key) =>
        `${Math.round(spoils[key]).toLocaleString('en')} ${PLURALS[key]}`,
    );
  return parts.length > 0 ? parts.join(', ') : 'nothing of value';
}

/**
 * Writes a battle into the world: the dead, the deserters, the lost guns, the
 * captured city. A battle can be settled only once.
 */
export function settleBattle(
  state: GameState,
  battleId: string,
  outcome: BattleOutcome,
): BattleReport | null {
  const battle = state.battles[battleId];
  if (!battle) return null;
  const sides = sidesOf(state, battle);
  delete state.battles[battleId];
  state.decisions = state.decisions.filter(
    (entry) => entry.kind !== 'BATTLE' || entry.battleId !== battleId,
  );
  const war = state.wars[battle.warId]!;
  if (!sides) return null;
  const { army } = sides;
  army.mission = null;
  army.status = 'CAMPED';

  const province = state.provinces[battle.provinceId]!;
  const attacker = state.realms[battle.attackerId]!;
  const defender = state.realms[battle.defenderId]!;
  const forces = new Map<string, ForceReport>();
  const lostGuns = { A: 0, B: 0 };
  const lostArms = { A: 0, B: 0 };
  const hurt = (side: SideId, pools: DefenderPool[]): void => {
    const won = outcome.winner === side;
    const held = won || outcome.winner === 'DRAW';
    for (const pool of pools) {
      const share = outcome.losses.find(
        (entry) => entry.side === side && entry.realmId === pool.realmId,
      ) ?? { fallen: won ? 0.05 : 0.5, fled: 0, cannons: won ? 0 : 0.5 };
      const before = pool.troops.soldiers;
      const guns = pool.troops.cannons;
      const fallen = Math.min(before, Math.round(before * share.fallen));
      // Whoever holds the field can save the wounded.
      const recovered = Math.floor(fallen * (held ? 0.45 : 0.15));
      const killed = fallen - recovered;
      const fled = Math.min(before - fallen, Math.round(before * share.fled));
      const deserted = Math.floor(fled * (won ? 0.04 : 0.3));
      pool.troops.soldiers = before - killed - deserted;
      const gunsLost = Math.min(guns, Math.round(guns * share.cannons));
      pool.troops.cannons = guns - gunsLost;
      lostGuns[side] += gunsLost;
      lostArms[side] += killed * 0.8;
      if (pool.army) {
        pool.army.equipment = Math.max(0, pool.army.equipment - killed * 0.8);
      }
      const home = state.realms[pool.realmId]?.capitalId;
      if (home) state.provinces[home]!.population += deserted;
      war.losses[pool.realmId] =
        (war.losses[pool.realmId] ?? 0) + killed + deserted;
      const realm = state.realms[pool.realmId]!;
      const key = `${side}|${realm.id}`;
      const line = forces.get(key) ?? {
        realmId: realm.id,
        name: realm.name,
        color: realm.color,
        side,
        before: 0,
        killed: 0,
        recovered: 0,
        deserted: 0,
        after: 0,
        cannonsBefore: 0,
        cannonsLost: 0,
      };
      line.before += before;
      line.killed += killed;
      line.recovered += recovered;
      line.deserted += deserted;
      line.after += pool.troops.soldiers;
      line.cannonsBefore += guns;
      line.cannonsLost += gunsLost;
      forces.set(key, line);
    }
  };
  const strengthBefore = {
    A: sides.attackers.reduce((sum, pool) => sum + pool.troops.soldiers, 0),
    B: sides.defenders.reduce((sum, pool) => sum + pool.troops.soldiers, 0),
  };
  hurt('A', sides.attackers);
  hurt('B', sides.defenders);

  // Guns fire real powder: from the wagons, or from the city's magazine.
  const burnt = Math.min(
    army.powder,
    armyCannons(army) * WORLD_RULES.powderPerBattle,
  );
  army.powder -= burnt;
  const defendingGuns = sides.defenders.reduce(
    (sum, pool) => sum + pool.troops.cannons,
    0,
  );
  const magazine = sides.defenders[0]?.army ?? province.store;
  magazine.powder = Math.max(
    0,
    magazine.powder - defendingGuns * WORLD_RULES.powderPerBattle,
  );

  const won = outcome.winner === 'A';
  const spoils = { ...emptyStores(), soldiers: 0, cannons: 0 };
  const consequences: string[] = [];
  const lead = army.contingents.find((part) => part.realmId === attacker.id);
  army.fatigue = clamp(army.fatigue + 12, 0, 90);
  army.experience = clamp(army.experience + (won ? 4 : 2), 0, 30);
  army.morale = clamp(
    army.morale + (won ? 9 : outcome.winner === 'DRAW' ? -4 : -16),
    5,
    100,
  );
  for (const pool of sides.defenders) {
    if (!pool.army || pool.army.contingents[0]?.realmId !== pool.realmId)
      continue;
    pool.army.experience = clamp(pool.army.experience + (won ? 2 : 4), 0, 30);
    pool.army.morale = clamp(pool.army.morale + (won ? -14 : 8), 5, 100);
  }

  // The victor picks up two in five of the guns and arms left on the field.
  const guns = Math.floor((won ? lostGuns.B : lostGuns.A) * 0.4);
  const arms = Math.floor((won ? lostArms.B : lostArms.A) * 0.35);
  if (won && lead) {
    lead.cannons += guns;
    army.equipment += arms;
    spoils.cannons += guns;
    spoils.equipment += arms;
  } else if (outcome.winner === 'B') {
    cityTroops(state, province).cannons += guns;
    defender.store.equipment += arms;
    if (defender.id === state.playerId) {
      spoils.cannons += guns;
      spoils.equipment += arms;
    }
  }

  const wear = (realm: Realm, side: SideId): void => {
    const line = forces.get(`${side}|${realm.id}`);
    if (!line) return;
    const share = (line.killed + line.deserted) / Math.max(1, line.before);
    realm.weariness = clamp(
      realm.weariness + share * 16 + (outcome.winner === side ? 0 : 4),
      0,
      100,
    );
  };
  wear(attacker, 'A');
  wear(defender, 'B');

  const report: BattleReport = {
    id: newId(state, 'p'),
    day: state.day,
    kind: 'BATTLE',
    title: battle.field
      ? `Battle before ${state.castles[battle.field.castleId]!.name}`
      : `Battle of ${province.name}`,
    provinceId: province.id,
    castleId: null,
    attackerId: attacker.id,
    defenderId: defender.id,
    winnerId: won ? attacker.id : outcome.winner === 'B' ? defender.id : null,
    forces: [...forces.values()],
    captured: null,
    spoils,
    consequences,
    armyId: null,
    warId: war.id,
  };

  if (battle.field) {
    settleField(state, battle, army, war, report);
  } else if (won) {
    stage(
      state,
      war,
      'BATTLE_WON',
      attacker.id,
      province.name,
      `${attacker.name} wins the battle of ${province.name}.`,
    );
    report.captured = 'CITY';
    captureCity(state, province, army, war, report);
  } else {
    const text =
      outcome.winner === 'B'
        ? `${defender.name} beats back ${attacker.name} at ${province.name}.`
        : `The battle of ${province.name} ends without a victor.`;
    stage(
      state,
      war,
      outcome.winner === 'B' ? 'BATTLE_LOST' : 'BATTLE_DRAWN',
      outcome.winner === 'B' ? defender.id : attacker.id,
      province.name,
      text,
    );
    record(
      state,
      defender.id === state.playerId ? 'good' : 'bad',
      text,
      [attacker.id, defender.id],
      province.id,
    );
    consequences.push(
      `${province.name} stays with ${defender.name}.`,
      `The survivors of ${attacker.name} fall back to ${state.provinces[army.provinceId]!.name}.`,
    );
    if (guns > 0) {
      consequences.push(`${defender.name} picks up ${guns} abandoned cannons.`);
    }
  }
  consequences.push(
    `${attacker.name} has ${armySoldiers(army).toLocaleString('en')} soldiers and ${armyCannons(army)} cannons left in this army.`,
  );

  if (armySoldiers(army) < 40) {
    for (const part of army.contingents) {
      const home = state.realms[part.realmId]?.capitalId;
      if (home) state.provinces[home]!.population += part.soldiers;
    }
    army.contingents = [];
    removeArmy(state, army.id);
    consequences.push(`The army of ${attacker.name} has ceased to exist.`);
  } else if (attacker.id === state.playerId) report.armyId = army.id;
  void strengthBefore;
  fileReport(state, report);
  if (!checkFallen(state, defender.id, attacker.id, war, report)) {
    askRetreats(state, province.id);
  }
  return report;
}

/** What a battle in the open means for the siege it was fought over. */
function settleField(
  state: GameState,
  battle: PendingBattle,
  army: FieldArmy,
  war: War,
  report: BattleReport,
): void {
  const { castleId, relief } = battle.field!;
  const castle = state.castles[castleId]!;
  const attacker = state.realms[battle.attackerId]!;
  const defender = state.realms[battle.defenderId]!;
  const won = report.winnerId === attacker.id;
  const kind = won
    ? 'BATTLE_WON'
    : report.winnerId
      ? 'BATTLE_LOST'
      : 'BATTLE_DRAWN';
  const text = !report.winnerId
    ? `The battle before ${castle.name} ends without a victor.`
    : `${won ? attacker.name : defender.name} wins the battle before ${castle.name}.`;
  stage(state, war, kind, report.winnerId ?? attacker.id, castle.name, text);
  record(
    state,
    report.winnerId === state.playerId ? 'good' : 'bad',
    text,
    [attacker.id, defender.id],
    castle.provinceId,
  );
  if (relief) {
    if (won) {
      liftSiege(state, castleId, `The siege of ${castle.name} is broken.`);
      report.consequences.push(`${castle.name} is relieved.`);
    } else {
      report.consequences.push(`The siege of ${castle.name} goes on.`);
    }
    return;
  }
  if (!won) {
    report.consequences.push(
      `${attacker.name} is thrown back and cannot besiege ${castle.name}.`,
    );
    return;
  }
  for (const other of Object.values(state.armies)) {
    if (other.id === army.id || other.provinceId !== battle.provinceId)
      continue;
    if (!warBetween(state, other.realmId, attacker.id)) continue;
    if (other.status === 'CAMPED') {
      releaseAllies(state, other);
      other.status = 'RETREAT';
      if (other.realmId !== state.playerId) {
        report.consequences.push(
          ...carryOutRetreat(state, other.id, planRetreat(state, other.id)),
        );
      }
    }
  }
  report.consequences.push(
    `${defender.name} withdraws and ${attacker.name} surrounds ${castle.name}.`,
  );
  if (armySoldiers(army) >= 40) openSiege(state, army, castle, war);
}

export function fileReport(state: GameState, report: BattleReport): void {
  const own = [
    report.attackerId,
    report.defenderId,
    ...report.forces.map((entry) => entry.realmId),
  ].includes(state.playerId);
  if (!own) return;
  state.reports.push(report);
  if (state.reports.length > 80) state.reports.shift();
  ask(state, { kind: 'REPORT', reportId: report.id });
}

// ---------------------------------------------------------------- conquest

/** Friendly ground next to a province, for an army that has to pull back. */
export const approaches = (
  state: GameState,
  realmId: string,
  provinceId: string,
): string | null =>
  approachesTo(state, realmId, provinceId)[0]?.provinceId ?? null;

/**
 * A city changes hands. Only what is really kept in the city goes with it;
 * castles in the region stay with their garrisons and must be taken alone.
 */
export function captureCity(
  state: GameState,
  province: Province,
  army: FieldArmy,
  war: War,
  report: BattleReport,
): void {
  const victor = state.realms[army.realmId]!;
  const loser = state.realms[province.ownerId]!;
  const wasCapital = loser.capitalId === province.id;
  const { spoils, consequences } = report;
  const heldCastles = province.castleIds
    .map((id) => state.castles[id]!)
    .filter((castle) => castle.ownerId === loser.id);

  // Whoever is left of the defenders gathers outside the gates.
  const survivors = gatherSurvivors(state, province, loser, army, spoils);

  province.ownerId = victor.id;
  landChanged(state);
  province.conqueredDay = state.day;
  province.taxes = null;
  province.satisfaction = Math.min(
    province.satisfaction,
    WORLD_RULES.conquest.startSatisfaction,
  );
  province.population = Math.round(
    province.population * (1 - WORLD_RULES.conquest.populationLoss),
  );

  // Stores of the city: gold to the treasury, the rest to the army's wagons.
  const seize = (from: Stores): void => {
    spoils.gold += moveStore(from, victor.store, 'gold');
    for (const key of ['food', 'powder', 'equipment'] as const) {
      const amount = from[key];
      from[key] = 0;
      army[key] += amount;
      spoils[key] += amount;
    }
  };
  seize(province.store);
  if (wasCapital) {
    // Part of the central treasury is caught in the city; the court saves
    // the rest, or keeps it behind the castle's walls.
    const caught = emptyStores();
    for (const key of STORE_KEYS) {
      moveStore(
        loser.store,
        caught,
        key,
        loser.store[key] * WORLD_RULES.cityShare,
      );
    }
    seize(caught);
  }

  const lead = army.contingents.find((part) => part.realmId === victor.id);
  spoils.cannons += lead ? moveTroops(province.garrison, lead, 'cannons') : 0;
  if (wasCapital) moveCapital(state, loser, province.id, consequences);
  if (!victor.capitalId) victor.capitalId = province.id;
  if (survivors) {
    survivors.warId = war.id;
    if (loser.id === state.playerId) {
      consequences.push(
        `${armySoldiers(survivors).toLocaleString('en')} of your soldiers got away and wait for your orders.`,
      );
    } else {
      consequences.push(
        ...carryOutRetreat(
          state,
          survivors.id,
          planRetreat(state, survivors.id),
        ),
      );
    }
  }
  for (const other of Object.values(state.armies)) {
    if (other.id === army.id || other.provinceId !== province.id) continue;
    if (
      other.realmId === victor.id ||
      areAlliedRealms(state, other.realmId, victor.id)
    )
      continue;
    if (state.sieges && other.status === 'SIEGE') {
      const siege = Object.values(state.sieges).find(
        (entry) => entry.armyId === other.id,
      );
      if (siege)
        liftSiege(state, siege.castleId, 'The besiegers are driven off.');
    }
    if (other.status === 'MARCHING' || other.status === 'RETREAT') continue;
    // Allies of the loser march home by themselves.
    other.mission = null;
    other.status = 'CAMPED';
    other.fatigue = clamp(other.fatigue + 8, 0, 90);
    if (!sendHome(state, other).ok) {
      for (const part of other.contingents) {
        const realm = state.realms[part.realmId]!;
        moveTroops(part, realm.reserve, 'soldiers');
        moveTroops(part, realm.reserve, 'cannons');
      }
      for (const key of ['food', 'powder', 'equipment'] as const) {
        state.realms[other.realmId]!.store[key] += other[key];
      }
      removeArmy(state, other.id);
    }
  }

  // The victor moves in and leaves a garrison behind.
  army.provinceId = province.id;
  army.status = 'CAMPED';
  army.mission = null;
  if (lead) {
    const stay = Math.min(
      Math.floor(lead.soldiers / 2),
      Math.max(
        WORLD_RULES.conquest.minGarrison,
        Math.round(lead.soldiers * WORLD_RULES.conquest.garrisonShare),
      ),
    );
    const posted = moveTroops(
      lead,
      cityTroops(state, province),
      'soldiers',
      stay,
    );
    consequences.push(
      `${province.name} is now yours to rule: ${posted.toLocaleString('en')} soldiers stay as its garrison.`.replace(
        'yours to rule',
        `ruled by ${victor.name}`,
      ),
    );
  }
  if (victor.id === state.playerId || loser.id === state.playerId)
    surveyFrontier(state, true);
  (war.gains[victor.id] ??= []).push(province.name);
  stage(
    state,
    war,
    'CITY',
    victor.id,
    province.name,
    `${victor.name} takes the city of ${province.name}.`,
  );
  record(
    state,
    victor.id === state.playerId ? 'good' : 'bad',
    `${victor.name} takes ${province.name} from ${loser.name}.`,
    [victor.id, loser.id],
    province.id,
  );
  consequences.push(`Taken in the city: ${describeSpoils(spoils)}.`);
  for (const castle of heldCastles) {
    consequences.push(
      `${castle.name} still belongs to ${loser.name} and keeps its own soldiers and gold. It must be besieged separately.`,
    );
  }
}

/** The court flees to the largest city left; without one, it has no seat. */
export function moveCapital(
  state: GameState,
  realm: Realm,
  lostId: string,
  consequences: string[] = [],
): void {
  const next = provincesOf(state, realm.id)
    .filter((entry) => entry.id !== lostId)
    .sort((a, b) => b.population - a.population)[0];
  realm.capitalId = next?.id ?? null;
  foldCapital(state, realm);
  const text = next
    ? `The court of ${realm.name} flees to ${next.name}, its new capital.`
    : `${realm.name} has lost its last city.`;
  consequences.push(text);
  record(state, 'info', text, [realm.id], next?.id ?? lostId);
}

/**
 * When the last city and the last castle are gone, the empire is annexed: its
 * remaining stores pass on, and 15% of its soldiers take the victor's oath.
 */
export function checkFallen(
  state: GameState,
  loserId: string,
  victorId: string,
  war: War,
  report: BattleReport | null,
): boolean {
  const loser = state.realms[loserId]!;
  if (
    !loser.alive ||
    provincesOf(state, loserId).length > 0 ||
    castlesOf(state, loserId).length > 0
  ) {
    return false;
  }
  const victor = state.realms[victorId]!;
  const spoils = { ...emptyStores(), soldiers: 0, cannons: 0 };
  let soldiers = loser.reserve.soldiers;
  let cannons = loser.reserve.cannons;
  loser.reserve = { soldiers: 0, cannons: 0 };
  for (const army of Object.values(state.armies)) {
    for (const part of army.contingents) {
      if (part.realmId !== loserId) continue;
      soldiers += part.soldiers;
      cannons += part.cannons;
      part.soldiers = 0;
      part.cannons = 0;
    }
    if (army.realmId === loserId) {
      for (const key of ['food', 'powder', 'equipment'] as const) {
        loser.store[key] += army[key];
        army[key] = 0;
      }
      releaseAllies(state, army);
      const siege = Object.values(state.sieges).find(
        (entry) => entry.armyId === army.id,
      );
      if (siege) liftSiege(state, siege.castleId, `${loser.name} is no more.`);
      for (const battle of Object.values(state.battles)) {
        if (battle.armyId === army.id) {
          delete state.battles[battle.id];
          state.decisions = state.decisions.filter(
            (entry) => entry.kind !== 'BATTLE' || entry.battleId !== battle.id,
          );
        }
      }
      removeArmy(state, army.id);
    } else {
      army.contingents = army.contingents.filter(
        (part) => part.realmId !== loserId,
      );
    }
  }
  spoils.soldiers = Math.floor(soldiers * WORLD_RULES.integrationShare);
  spoils.cannons = cannons;
  for (const key of STORE_KEYS) {
    spoils[key] = moveStore(loser.store, victor.store, key);
  }
  victor.reserve.soldiers += spoils.soldiers;
  victor.reserve.cannons += spoils.cannons;
  // The others lay down their arms and go back to their villages.
  const lands = provincesOf(state, victorId).filter(
    (entry) => entry.homeId === loserId,
  );
  const home = lands[0] ?? provincesOf(state, victorId)[0];
  if (home) home.population += soldiers - spoils.soldiers;

  loser.alive = false;
  loser.conqueredBy = victorId;
  loser.capitalId = null;
  loser.ledger = null;
  for (const key of Object.keys(state.alliances)) {
    if (key.split('|').includes(loserId)) delete state.alliances[key];
  }
  const text = `${victor.name} has conquered ${loser.name}.`;
  record(
    state,
    victorId === state.playerId ? 'good' : 'war',
    text,
    [victorId, loserId],
    home?.id ?? null,
  );
  for (const other of activeWarsOf(state, loserId)) {
    endWar(
      state,
      other,
      'CONQUEST',
      other.id === war.id ? text : `${loser.name} is no more.`,
    );
  }
  state.decisions = state.decisions.filter(
    (entry) => !('fromId' in entry && entry.fromId === loserId),
  );
  if (report) {
    report.consequences.push(
      `${loser.name} has fallen: its last city and castle are yours.`.replace(
        'yours',
        `in the hands of ${victor.name}`,
      ),
      `Annexed from its remaining stores: ${describeSpoils(spoils)}. That includes 15% of its last ${soldiers.toLocaleString('en')} soldiers; the rest go home.`,
    );
    for (const key of [...STORE_KEYS, 'soldiers', 'cannons'] as const) {
      report.spoils[key] += spoils[key];
    }
  }
  if (loserId === state.playerId) {
    state.ending = 'DEFEAT';
    ask(state, { kind: 'ENDING' });
  } else if (victorId === state.playerId && livingRealms(state).length === 1) {
    state.ending = 'VICTORY';
    ask(state, { kind: 'ENDING' });
  }
  return true;
}

/** Drops a city without a fight, in the face of a stronger enemy. */
export function yieldCity(state: GameState, battleId: string): Outcome {
  const battle = state.battles[battleId];
  if (!battle) return refuse('That battle is already decided.');
  const realms = (side: SideId, ids: string[]) =>
    ids.map((realmId) => ({
      side,
      realmId,
      fallen: 0,
      fled: side === 'B' ? 0.1 : 0,
      cannons: 0,
    }));
  const sides = sidesOf(state, battle);
  if (!sides) return refuse('That battle is already decided.');
  // In the open, giving way costs the field but no city.
  settleBattle(state, battleId, {
    winner: 'A',
    losses: [
      ...realms('A', [...new Set(sides.attackers.map((p) => p.realmId))]),
      ...realms('B', [...new Set(sides.defenders.map((p) => p.realmId))]),
    ],
  });
  return done(undefined);
}

/** The attacker thinks better of it before the first shot. */
export function callOffAttack(state: GameState, battleId: string): Outcome {
  const battle = state.battles[battleId];
  const army = battle ? state.armies[battle.armyId] : undefined;
  if (!battle || !army) return refuse('That battle is already decided.');
  delete state.battles[battleId];
  state.decisions = state.decisions.filter(
    (entry) => entry.kind !== 'BATTLE' || entry.battleId !== battleId,
  );
  army.status = 'CAMPED';
  army.mission = null;
  army.morale = clamp(army.morale - 6, 5, 100);
  return done(undefined);
}

export type { Stronghold };
