import { judgeArmy, reserveStrength } from './forces.js';
import { castleRoom } from './retreat.js';
import { findRoute, travelDays } from './routes.js';
import { WORLD_RULES } from './rules.js';
import {
  armiesOf,
  armyCannons,
  armySoldiers,
  castlesOf,
  clamp,
  done,
  isFriendlyGround,
  isWinter,
  moveStore,
  moveTroops,
  newId,
  provincesOf,
  refuse,
  type Contingent,
  type FieldArmy,
  type GameState,
  type Mission,
  type Outcome,
  type Post,
  type Stores,
  type Troops,
} from './state.js';
import {
  absorb,
  begin,
  looseArmy,
  meetingPlace,
  nameArmy,
  ordered,
  raiseArmy,
  releaseAllies,
  sendHome,
  suggestSupplies,
  turnOff,
} from './war.js';

/**
 * One command post for the whole army. Every soldier stands at a post: the
 * capital, a city, a castle or a field army. `mobilise` calls men and guns
 * from any number of posts to one goal; they march there on real roads and
 * join up. Nothing here creates or destroys a single man.
 */

export type MusterGoal =
  Post | { kind: 'MUSTER'; provinceId: string; name?: string };

/** What is called from one post. Supplies are worked out if left open. */
export interface Call extends Troops {
  from: Post;
  food?: number;
  powder?: number;
  equipment?: number;
}

export const postKey = (post: Post): string =>
  post.kind === 'CAPITAL' ? 'CAPITAL' : `${post.kind}:${post.id}`;

export const samePost = (a: Post, b: Post): boolean =>
  postKey(a) === postKey(b);

export interface PostInfo {
  post: Post;
  name: string;
  /** Where these soldiers are, or where they are going. */
  provinceId: string;
  troops: Troops;
  /** Why nobody can be called from here right now, or null. */
  blocked: string | null;
  /** A marching army can only be redirected as a whole. */
  whole: boolean;
}

/** What stands at a post, and whether it can be called away. */
export function inspectPost(
  state: GameState,
  realmId: string,
  post: Post,
): PostInfo | null {
  const realm = state.realms[realmId]!;
  if (post.kind === 'CAPITAL') {
    if (!realm.capitalId) return null;
    return {
      post,
      name: `${state.provinces[realm.capitalId]!.name} (capital)`,
      provinceId: realm.capitalId,
      troops: realm.reserve,
      blocked: null,
      whole: false,
    };
  }
  if (post.kind === 'CITY') {
    const province = state.provinces[post.id];
    if (!province || province.ownerId !== realmId) return null;
    if (province.id === realm.capitalId) {
      return inspectPost(state, realmId, { kind: 'CAPITAL' });
    }
    return {
      post,
      name: province.name,
      provinceId: province.id,
      troops: province.garrison,
      blocked: null,
      whole: false,
    };
  }
  if (post.kind === 'CASTLE') {
    const castle = state.castles[post.id];
    if (!castle || castle.ownerId !== realmId) return null;
    return {
      post,
      name: castle.name,
      provinceId: castle.provinceId,
      troops: castle.garrison,
      blocked: state.sieges[castle.id]
        ? 'Under siege: nobody can get in or out.'
        : null,
      whole: false,
    };
  }
  const army = state.armies[post.id];
  if (!army || army.realmId !== realmId) return null;
  const own = army.contingents.find((part) => part.realmId === realmId);
  return {
    post,
    name: army.name,
    provinceId: army.provinceId,
    troops: own ?? { soldiers: 0, cannons: 0 },
    blocked:
      army.status === 'BATTLE'
        ? 'About to give battle.'
        : army.status === 'RETREAT'
          ? 'Waiting for you to decide where the survivors go.'
          : null,
    whole: army.status === 'MARCHING',
  };
}

/** Every post of the realm that has soldiers, in a fixed order. */
export function postsOf(state: GameState, realmId: string): PostInfo[] {
  const posts: Post[] = [
    ...armiesOf(state, realmId)
      .sort(
        (a, b) =>
          Number(b.role === 'MAIN') - Number(a.role === 'MAIN') ||
          Number(a.role === 'COLUMN') - Number(b.role === 'COLUMN'),
      )
      .map((army): Post => ({ kind: 'ARMY', id: army.id })),
    { kind: 'CAPITAL' },
    ...provincesOf(state, realmId)
      .filter((entry) => entry.id !== state.realms[realmId]!.capitalId)
      .map((entry): Post => ({ kind: 'CITY', id: entry.id })),
    ...castlesOf(state, realmId).map((entry): Post => ({
      kind: 'CASTLE',
      id: entry.id,
    })),
  ];
  return posts.flatMap((post) => {
    const info = inspectPost(state, realmId, post);
    return info ? [info] : [];
  });
}

/** Where a muster goal is, for an army on the march where it can be met. */
export function goalPlace(
  state: GameState,
  realmId: string,
  goal: MusterGoal,
): string | null {
  if (goal.kind === 'MUSTER') return goal.provinceId;
  if (goal.kind === 'ARMY') {
    const army = state.armies[goal.id];
    return army ? meetingPlace(state, army) : null;
  }
  return inspectPost(state, realmId, goal)?.provinceId ?? null;
}

export interface Journey {
  km: number;
  days: number;
  arriveDay: number;
  path: string[];
}

/** How long men from a post need to reach a goal, or null without a road. */
export function journeyFrom(
  state: GameState,
  realmId: string,
  from: Post,
  goal: MusterGoal,
  troops: Troops,
  pace: FieldArmy['pace'] = 'STEADY',
): Journey | null {
  const start = inspectPost(state, realmId, from);
  const end = goalPlace(state, realmId, goal);
  if (!start || !end) return null;
  const friendId =
    goal.kind === 'ARMY' ? state.armies[goal.id]?.realmId : undefined;
  // An army on the march first has to turn round, or simply goes on.
  const army = from.kind === 'ARMY' ? state.armies[from.id] : undefined;
  const turn =
    army?.status === 'MARCHING' && army.mission ? turnOff(state, army) : null;
  const route = findRoute(
    state,
    realmId,
    turn?.provinceId ?? start.provinceId,
    end,
    {
      ...(friendId ? { friendId } : {}),
      lastStepOpen: goal.kind === 'ARMY',
    },
  );
  if (!route) return null;
  const march =
    route.path.length < 2
      ? 0
      : travelDays(
          route,
          troops.soldiers,
          troops.cannons,
          pace,
          isWinter(state.day),
        );
  const detour = turn?.detour;
  const days = !detour
    ? march
    : route.path[1] === detour.nextId
      ? Math.max(1, march - detour.back)
      : march + detour.back;
  return {
    km: route.km + (detour?.km ?? 0),
    days,
    arriveDay: state.day + days,
    path: route.path,
  };
}

/** Fewest soldiers a place should keep so that it is not simply walked into. */
export function wantedGarrison(state: GameState, post: Post): number {
  if (post.kind === 'CITY') {
    const province = state.provinces[post.id]!;
    return Math.round(300 + province.population * 0.0035);
  }
  if (post.kind === 'CASTLE') {
    return { CITADEL: 1500, FORTRESS: 1000, CASTLE: 600 }[
      state.castles[post.id]!.tier
    ];
  }
  return post.kind === 'CAPITAL' ? 1500 : 0;
}

/** A warning if this call leaves the place all but undefended, or null. */
export function weakSpot(
  state: GameState,
  realmId: string,
  post: Post,
  leaving: number,
): string | null {
  if (post.kind === 'ARMY' || leaving <= 0) return null;
  const info = inspectPost(state, realmId, post);
  if (!info) return null;
  const left = info.troops.soldiers - leaving;
  if (left >= wantedGarrison(state, post)) return null;
  const near = state.provinces[info.provinceId]!.links.map(
    (link) => state.provinces[link.id]!.ownerId,
  ).find((id) => id !== realmId);
  const neighbour = near ? state.realms[near]!.name : null;
  const what =
    left < 1
      ? 'would be left empty'
      : `would keep only ${left.toLocaleString('en')} soldiers`;
  return `${info.name} ${what}${neighbour ? `, and ${neighbour} is next door` : ''}.`;
}

// ----------------------------------------------------------- moving the men

const storeAt = (state: GameState, realmId: string, post: Post): Stores =>
  post.kind === 'CITY'
    ? state.provinces[post.id]!.store
    : post.kind === 'CASTLE'
      ? state.castles[post.id]!.store
      : state.realms[realmId]!.store;

/** Takes men and guns out of a post as a column that can be given orders. */
function detach(
  state: GameState,
  realmId: string,
  call: Call,
  pace: FieldArmy['pace'],
  days: number,
): Outcome<FieldArmy> {
  const { from, soldiers, cannons } = call;
  const info = inspectPost(state, realmId, from)!;
  if (from.kind === 'CAPITAL') {
    const realm = state.realms[realmId]!;
    const plan = suggestSupplies(
      realm,
      soldiers,
      cannons,
      1 + (days * 1.2) / WORLD_RULES.daysPerMonth,
    );
    const raised = raiseArmy(
      state,
      realmId,
      {
        soldiers,
        cannons,
        food: call.food ?? plan.food,
        powder: call.powder ?? plan.powder,
        equipment: call.equipment ?? plan.equipment,
        pace,
        column: true,
        name: 'Reinforcements',
      },
      1,
    );
    if (!raised.ok) return raised;
    return raised;
  }
  const force: Contingent = { realmId, soldiers: 0, cannons: 0 };
  const share = soldiers / Math.max(1, info.troops.soldiers);
  moveTroops(info.troops, force, 'soldiers', soldiers);
  moveTroops(info.troops, force, 'cannons', cannons);
  const column = looseArmy(state, realmId, info.provinceId, force);
  column.role = 'COLUMN';
  column.name = `Column from ${info.name}`;
  column.pace = pace;
  if (from.kind === 'ARMY') {
    const army = state.armies[from.id]!;
    for (const key of ['morale', 'health', 'fatigue', 'experience'] as const) {
      column[key] = army[key];
    }
    column.warId = army.warId;
    for (const key of ['food', 'powder', 'equipment'] as const) {
      const part =
        key === 'powder' && cannons + info.troops.cannons > 0
          ? army.powder * (cannons / (cannons + info.troops.cannons))
          : army[key] * Math.min(1, share);
      const moved = Math.min(army[key], call[key] ?? part);
      army[key] -= moved;
      column[key] += moved;
    }
    army.startSoldiers = Math.max(
      armySoldiers(army),
      army.startSoldiers - soldiers,
    );
    return done(column);
  }
  // Garrisons march rested, in their own arms, with bread from the cellar.
  column.morale = 58;
  column.health = 92;
  column.fatigue = 0;
  column.origins = { [postKey(from)]: { soldiers, cannons } };
  const store = storeAt(state, realmId, from);
  const load = { ...column, gold: 0 } as Stores;
  moveStore(store, load, 'equipment', call.equipment ?? soldiers);
  moveStore(
    store,
    load,
    'food',
    call.food ??
      Math.min(
        store.food * Math.min(1, share),
        soldiers * WORLD_RULES.fieldRation,
      ),
  );
  moveStore(
    store,
    load,
    'powder',
    call.powder ??
      (cannons > 0
        ? store.powder * (cannons / (cannons + info.troops.cannons))
        : 0),
  );
  column.food = load.food;
  column.powder = load.powder;
  column.equipment = load.equipment;
  return done(column);
}

/** Puts a column where it was called to, or on the road there. */
function dispatch(
  state: GameState,
  realmId: string,
  column: FieldArmy,
  goal: MusterGoal,
  musterId: string,
): Outcome<Mission | null> {
  const end = goalPlace(state, realmId, goal)!;
  const here = column.status !== 'MARCHING' && column.provinceId === end;
  if (goal.kind === 'CAPITAL') return sendHome(state, column);
  if (goal.kind === 'ARMY') {
    const host = state.armies[goal.id]!;
    if (here && (host.status === 'CAMPED' || host.status === 'SIEGE')) {
      absorb(state, column, host);
      return done(null);
    }
    return ordered<Mission | null>(state, column, () => {
      const route = findRoute(state, realmId, column.provinceId, end, {
        friendId: host.realmId,
        lastStepOpen: true,
      });
      if (!route) return refuse(`No open road leads to the ${host.name}.`);
      column.warId = host.warId;
      return done(begin(state, column, 'JOIN', route, { armyId: host.id }));
    });
  }
  if (goal.kind === 'MUSTER') {
    column.musterId = musterId;
    if (here) {
      const host = armiesOf(state, realmId).find(
        (army) =>
          army.id !== column.id &&
          army.musterId === musterId &&
          army.status === 'CAMPED' &&
          army.provinceId === end,
      );
      if (host) absorb(state, column, host);
      return done(null);
    }
    return ordered<Mission | null>(state, column, () => {
      const route = findRoute(state, realmId, column.provinceId, end);
      if (!route) return refuse('No open road leads there.');
      return done(begin(state, column, 'MOVE', route));
    });
  }
  // A garrison: the men stay there for good, allied guests go home.
  releaseAllies(state, column);
  if (here) {
    const target = inspectPost(state, realmId, goal)!;
    const store = storeAt(state, realmId, goal);
    for (const part of column.contingents) {
      if (part.realmId !== realmId) continue;
      moveTroops(part, target.troops, 'soldiers');
      moveTroops(part, target.troops, 'cannons');
    }
    for (const key of ['food', 'powder', 'equipment'] as const) {
      store[key] += column[key];
      column[key] = 0;
    }
    column.contingents = [];
    delete state.armies[column.id];
    return done(null);
  }
  return ordered<Mission | null>(state, column, () => {
    const route = findRoute(state, realmId, column.provinceId, end);
    if (!route) return refuse('No open road leads there.');
    return done(
      begin(state, column, 'GARRISON', route, {
        castleId: goal.kind === 'CASTLE' ? goal.id : null,
      }),
    );
  });
}

const PLAIN = (value: number): string => value.toLocaleString('en');

/** The first thing that stands in the way of these calls, or null. */
export function checkCalls(
  state: GameState,
  realmId: string,
  calls: readonly Call[],
  goal: MusterGoal,
): string | null {
  const active = calls.filter((call) => call.soldiers > 0 || call.cannons > 0);
  if (active.length === 0) return 'Choose how many soldiers to send.';
  const end = goalPlace(state, realmId, goal);
  if (!end) return 'That destination no longer exists.';
  if (goal.kind === 'MUSTER' && !isFriendlyGround(state, realmId, end)) {
    return 'Armies can only gather on your own or allied land.';
  }
  if (goal.kind !== 'MUSTER' && goal.kind !== 'ARMY') {
    const target = inspectPost(state, realmId, goal);
    if (target?.blocked) return `${target.name}: ${target.blocked}`;
  }
  if (goal.kind === 'ARMY') {
    const host = state.armies[goal.id]!;
    if (host.status === 'BATTLE' || host.status === 'RETREAT') {
      return `The ${host.name} cannot take anyone in right now.`;
    }
  }
  if (goal.kind === 'CASTLE') {
    const room = castleRoom(state.castles[goal.id]!);
    const men = active.reduce((sum, call) => sum + call.soldiers, 0);
    if (men > room) {
      return `The castle has room for ${PLAIN(room)} more soldiers.`;
    }
  }
  const seen = new Set<string>();
  for (const call of active) {
    const { soldiers, cannons, from } = call;
    const info = inspectPost(state, realmId, from);
    if (!info) return 'One of these forces no longer exists.';
    const key = postKey(info.post);
    if (seen.has(key)) return `${info.name} is listed twice.`;
    seen.add(key);
    if (goal.kind !== 'MUSTER' && key === postKey(goal)) {
      return `${info.name} cannot send men to itself.`;
    }
    if (info.blocked) return `${info.name}: ${info.blocked}`;
    if (
      !Number.isInteger(soldiers) ||
      !Number.isInteger(cannons) ||
      soldiers < 0 ||
      cannons < 0
    ) {
      return 'Enter whole numbers only.';
    }
    if (soldiers > info.troops.soldiers) {
      return `${info.name} has only ${PLAIN(info.troops.soldiers)} soldiers.`;
    }
    if (cannons > info.troops.cannons) {
      return `${info.name} has only ${PLAIN(info.troops.cannons)} cannons.`;
    }
    const all =
      soldiers === info.troops.soldiers && cannons === info.troops.cannons;
    if (info.whole && !all) {
      return `The ${info.name} is marching and can only be called as a whole. Halt it first to split it.`;
    }
    const road = journeyFrom(state, realmId, from, goal, call);
    if (!road) return `No open road leads there from ${info.name}.`;
    if (road.path.length > 1 && soldiers < WORLD_RULES.escort) {
      return `${info.name}: a column needs at least ${WORLD_RULES.escort} soldiers to guard the road.`;
    }
    if (
      all &&
      from.kind === 'ARMY' &&
      state.armies[from.id]!.status === 'SIEGE'
    ) {
      return `The ${info.name} is besieging a castle. Lift the siege first, or call only a part of it.`;
    }
    const left = info.troops.soldiers - soldiers;
    if (from.kind === 'ARMY' && !all && left < WORLD_RULES.escort) {
      return `The ${info.name} must keep at least ${WORLD_RULES.escort} soldiers, or be sent as a whole.`;
    }
  }
  return null;
}

export interface Muster {
  /** The army that gathers there, when a new one is formed. */
  armyId: string | null;
  soldiers: number;
  cannons: number;
  /** The day the last column arrives. */
  lastDay: number;
}

/**
 * Calls soldiers and cannons from any number of posts to one goal. Checked as
 * a whole first: either every column sets out, or none does.
 */
export function mobilise(
  state: GameState,
  realmId: string,
  calls: readonly Call[],
  goal: MusterGoal,
  options: { pace?: FieldArmy['pace']; warId?: string | null } = {},
): Outcome<Muster> {
  const problem = checkCalls(state, realmId, calls, goal);
  if (problem) return refuse(problem);
  const pace = options.pace ?? 'STEADY';
  const musterId = newId(state, 'm');
  const muster: Muster = {
    armyId: null,
    soldiers: 0,
    cannons: 0,
    lastDay: state.day,
  };
  const title =
    goal.kind === 'MUSTER'
      ? nameArmy(state, realmId)
      : { name: '', main: false };
  // Whoever is already there comes first, so the others find a host.
  const active = calls
    .filter((call) => call.soldiers > 0 || call.cannons > 0)
    .map((call) => ({
      call,
      road: journeyFrom(state, realmId, call.from, goal, call, pace)!,
      info: inspectPost(state, realmId, call.from)!,
    }))
    .sort((a, b) => a.road.days - b.road.days);
  for (const { call, road, info } of active) {
    const { from } = call;
    const all =
      from.kind === 'ARMY' &&
      call.soldiers === info.troops.soldiers &&
      call.cannons === info.troops.cannons;
    let column: FieldArmy;
    if (all) {
      column = state.armies[from.id]!;
      column.pace = pace;
    } else {
      const made = detach(state, realmId, call, pace, road.days);
      if (!made.ok) return made;
      column = made.value;
    }
    if (options.warId) column.warId = options.warId;
    const sent = dispatch(state, realmId, column, goal, musterId);
    if (!sent.ok) return sent;
    muster.soldiers += call.soldiers;
    muster.cannons += call.cannons;
    const now = state.armies[column.id];
    muster.lastDay = Math.max(muster.lastDay, now?.mission?.arriveDay ?? 0);
  }
  if (goal.kind === 'MUSTER') {
    // One of them carries the name of the new army; the others join it.
    const parts = armiesOf(state, realmId).filter(
      (army) => army.musterId === musterId,
    );
    const host =
      parts.find((army) => army.role === 'MAIN') ??
      parts.find((army) => army.role !== 'COLUMN') ??
      parts[0];
    if (host) {
      if (host.role === 'COLUMN') {
        delete host.role;
        host.name = goal.name?.trim() || title.name;
        if (title.main) host.role = 'MAIN';
      } else if (goal.name?.trim()) host.name = goal.name.trim();
      muster.armyId = host.id;
    }
  }
  return done(muster);
}

// ------------------------------------------------------- orders for armies

/** The whole army marches to another one and joins it. */
export const orderJoin = (
  state: GameState,
  armyId: string,
  intoId: string,
): Outcome<Muster> => {
  const army = state.armies[armyId];
  if (!army) return refuse('That army no longer exists.');
  return mobilise(
    state,
    army.realmId,
    [
      {
        from: { kind: 'ARMY', id: armyId },
        soldiers:
          army.contingents.find((part) => part.realmId === army.realmId)
            ?.soldiers ?? 0,
        cannons:
          army.contingents.find((part) => part.realmId === army.realmId)
            ?.cannons ?? 0,
      },
    ],
    { kind: 'ARMY', id: intoId },
    { pace: army.pace },
  );
};

/** Divides an army where it stands. Supplies are shared out fairly. */
export function splitArmy(
  state: GameState,
  armyId: string,
  part: Troops,
  name?: string,
): Outcome<FieldArmy> {
  const army = state.armies[armyId];
  if (!army) return refuse('That army no longer exists.');
  if (army.status === 'MARCHING') {
    return refuse('Halt the army first: it cannot be divided on the march.');
  }
  if (part.soldiers < 100) {
    return refuse('A new army needs at least 100 soldiers.');
  }
  const made = mobilise(
    state,
    army.realmId,
    [{ from: { kind: 'ARMY', id: armyId }, ...part }],
    {
      kind: 'MUSTER',
      provinceId: army.provinceId,
      ...(name ? { name } : {}),
    },
    { pace: army.pace },
  );
  if (!made.ok) return made;
  const fresh = state.armies[made.value.armyId!]!;
  delete fresh.musterId;
  return done(fresh);
}

export function renameArmy(
  state: GameState,
  armyId: string,
  name: string,
): Outcome {
  const army = state.armies[armyId];
  const title = name.trim().replace(/\s+/g, ' ');
  if (!army) return refuse('That army no longer exists.');
  if (title.length < 1 || title.length > 32) {
    return refuse('Choose a name of 1 to 32 letters.');
  }
  army.name = title;
  if (army.role === 'COLUMN') delete army.role;
  return done(undefined);
}

/** Makes this the empire's main army. There is only one. */
export function chooseMainArmy(state: GameState, armyId: string): Outcome {
  const army = state.armies[armyId];
  if (!army) return refuse('That army no longer exists.');
  for (const other of armiesOf(state, army.realmId)) {
    if (other.role === 'MAIN') delete other.role;
  }
  army.role = 'MAIN';
  return done(undefined, `The ${army.name} is now your main army.`);
}

/** Where the ruler is: with an army, on his way to one, or at court. */
export function rulerPlace(state: GameState, realmId: string): string | null {
  const army = armiesOf(state, realmId).find((entry) => entry.king);
  return army?.provinceId ?? state.realms[realmId]!.capitalId;
}

/** The ruler rides to an army to lead it in person. He leads only one. */
export function takeCommand(
  state: GameState,
  realmId: string,
  armyId: string,
): Outcome<{ days: number }> {
  const army = state.armies[armyId];
  const realm = state.realms[realmId]!;
  if (!army || army.realmId !== realmId) {
    return refuse('That army no longer exists.');
  }
  if (army.king) return refuse('You already lead this army.');
  if (army.status === 'BATTLE') {
    return refuse(
      'The battle is about to begin: it is too late to ride there.',
    );
  }
  const from = rulerPlace(state, realmId) ?? army.provinceId;
  const goal = meetingPlace(state, army);
  const route = findRoute(state, realmId, from, goal, { lastStepOpen: true });
  if (!route) return refuse('No open road leads to that army.');
  const days = Math.ceil(route.km / WORLD_RULES.rideKmPerDay);
  for (const other of armiesOf(state, realmId)) other.king = false;
  if (days <= 0) {
    realm.ride = null;
    army.king = true;
    return done({ days }, `You now lead the ${army.name}.`);
  }
  realm.ride = { armyId, arriveDay: state.day + days };
  return done(
    { days },
    `You ride to the ${army.name} and arrive in ${days} ${days === 1 ? 'day' : 'days'}.`,
  );
}

/**
 * Sends the men who were called from garrisons back to their posts, fewer by
 * what the campaign has cost. Whoever belongs to the army stays with it.
 */
export function sendBack(
  state: GameState,
  armyId: string,
): Outcome<{ soldiers: number }> {
  const army = state.armies[armyId];
  if (!army) return refuse('That army no longer exists.');
  if (army.status !== 'CAMPED') {
    return refuse('The army has to be in camp to send men away.');
  }
  const { realmId } = army;
  const own = army.contingents.find((part) => part.realmId === realmId)!;
  const alive = clamp(
    armySoldiers(army) / Math.max(1, army.startSoldiers),
    0,
    1,
  );
  let soldiers = 0;
  for (const [key, was] of Object.entries(army.origins ?? {})) {
    const [kind, id] = key.split(':') as ['CITY' | 'CASTLE', string];
    const post: Post = { kind, id };
    if (!inspectPost(state, realmId, post)) continue;
    const men = Math.min(
      Math.floor(was.soldiers * alive),
      own.soldiers - WORLD_RULES.escort,
    );
    const call: Call = {
      from: { kind: 'ARMY', id: armyId },
      soldiers: men,
      cannons: Math.min(own.cannons, Math.floor(was.cannons * alive)),
    };
    if (men < WORLD_RULES.escort) continue;
    if (mobilise(state, realmId, [call], post).ok) soldiers += men;
  }
  delete army.origins;
  if (soldiers === 0) {
    return refuse('Nobody in this army can be sent back to a garrison.');
  }
  return done(
    { soldiers },
    `${PLAIN(soldiers)} soldiers march back to their garrisons.`,
  );
}

// ---------------------------------------------------------------- garrisons

/** Stations soldiers of the capital in a city or castle. */
export function sendGarrison(
  state: GameState,
  realmId: string,
  place: { provinceId: string; castleId?: string | null },
  troops: Troops,
): Outcome<Muster> {
  return mobilise(
    state,
    realmId,
    [{ from: { kind: 'CAPITAL' }, ...troops }],
    place.castleId
      ? { kind: 'CASTLE', id: place.castleId }
      : { kind: 'CITY', id: place.provinceId },
  );
}

/** Calls spare garrison troops back to the capital. */
export function recallGarrison(
  state: GameState,
  realmId: string,
  place: { provinceId: string; castleId?: string | null },
  troops: Troops,
): Outcome<Muster> {
  return mobilise(
    state,
    realmId,
    [
      {
        from: place.castleId
          ? { kind: 'CASTLE', id: place.castleId }
          : { kind: 'CITY', id: place.provinceId },
        ...troops,
      },
    ],
    { kind: 'CAPITAL' },
  );
}

/** How a careful staff would spread the present garrisons and a reserve. */
export function suggestGarrisons(
  state: GameState,
  realmId: string,
  /** Soldiers to spread out in all, over cities and castles. */
  total: number,
): Record<string, number> {
  const places = postsOf(state, realmId).filter(
    (info) =>
      (info.post.kind === 'CITY' || info.post.kind === 'CASTLE') &&
      !info.blocked,
  );
  const weights = places.map((info) => {
    const { links } = state.provinces[info.provinceId]!;
    const border = links.some(
      (link) => state.provinces[link.id]!.ownerId !== realmId,
    );
    return wantedGarrison(state, info.post) * (border ? 2 : 1);
  });
  const sum = weights.reduce((all, weight) => all + weight, 0) || 1;
  return Object.fromEntries(
    places.map((info, index) => {
      const fair = Math.floor((total * weights[index]!) / sum / 50) * 50;
      const most =
        info.post.kind === 'CASTLE'
          ? WORLD_RULES.castleRoom[state.castles[info.post.id]!.tier]
          : Infinity;
      return [postKey(info.post), Math.min(fair, most)];
    }),
  );
}

/**
 * Brings every garrison to the strength asked for. Men go straight from where
 * there are too many to where there are too few, nearest first; the capital
 * gives or takes the rest.
 */
export function redistribute(
  state: GameState,
  realmId: string,
  targets: Readonly<Record<string, Troops>>,
): Outcome<{ columns: number; soldiers: number }> {
  const places = postsOf(state, realmId).filter(
    (info) => targets[postKey(info.post)] !== undefined,
  );
  const gives: { post: Post; soldiers: number; cannons: number }[] = [];
  const needs: { post: Post; soldiers: number; cannons: number }[] = [];
  for (const info of places) {
    const wish = targets[postKey(info.post)]!;
    if (info.blocked) {
      if (
        wish.soldiers === info.troops.soldiers &&
        wish.cannons === info.troops.cannons
      )
        continue;
      return refuse(`${info.name}: ${info.blocked}`);
    }
    if (info.post.kind === 'CASTLE') {
      const room = WORLD_RULES.castleRoom[state.castles[info.post.id]!.tier];
      if (wish.soldiers > room && wish.soldiers > info.troops.soldiers) {
        return refuse(`${info.name} has room for ${PLAIN(room)} soldiers.`);
      }
    }
    const men = wish.soldiers - info.troops.soldiers;
    const guns = wish.cannons - info.troops.cannons;
    if (men < 0 || guns < 0) {
      gives.push({
        post: info.post,
        soldiers: Math.max(0, -men),
        cannons: Math.max(0, -guns),
      });
    }
    if (men > 0 || guns > 0) {
      needs.push({
        post: info.post,
        soldiers: Math.max(0, men),
        cannons: Math.max(0, guns),
      });
    }
  }
  const reserve = state.realms[realmId]!.reserve;
  for (const key of ['soldiers', 'cannons'] as const) {
    const net =
      needs.reduce((sum, entry) => sum + entry[key], 0) -
      gives.reduce((sum, entry) => sum + entry[key], 0);
    if (net > reserve[key]) {
      return refuse(
        `That takes ${PLAIN(net - reserve[key])} more ${key} than the capital has to spare.`,
      );
    }
  }
  const orders: { call: Call; goal: Post }[] = [];
  const pair = (from: (typeof gives)[number], to: (typeof needs)[number]) => {
    const soldiers = Math.min(from.soldiers, to.soldiers);
    const cannons = Math.min(from.cannons, to.cannons);
    if (soldiers < WORLD_RULES.escort) return;
    from.soldiers -= soldiers;
    from.cannons -= cannons;
    to.soldiers -= soldiers;
    to.cannons -= cannons;
    orders.push({
      call: { from: from.post, soldiers, cannons },
      goal: to.post,
    });
  };
  for (const need of needs) {
    const near = gives
      .map((give) => ({
        give,
        road: journeyFrom(state, realmId, give.post, need.post, give),
      }))
      .filter((entry) => entry.road)
      .sort((a, b) => a.road!.days - b.road!.days);
    for (const { give } of near) pair(give, need);
  }
  for (const need of needs) {
    if (need.soldiers + need.cannons === 0) continue;
    // Guns travel with an escort, small differences in men are let go.
    if (need.soldiers < WORLD_RULES.escort && need.cannons === 0) continue;
    orders.push({
      call: {
        from: { kind: 'CAPITAL' },
        soldiers: Math.max(need.soldiers, WORLD_RULES.escort),
        cannons: need.cannons,
      },
      goal: need.post,
    });
  }
  for (const give of gives) {
    if (give.soldiers + give.cannons === 0) continue;
    if (give.soldiers < WORLD_RULES.escort) continue;
    orders.push({
      call: {
        from: give.post,
        soldiers: give.soldiers,
        cannons: give.cannons,
      },
      goal: { kind: 'CAPITAL' },
    });
  }
  if (orders.length === 0) {
    return refuse(
      `Nothing to move: columns carry at least ${WORLD_RULES.escort} soldiers.`,
    );
  }
  let columns = 0;
  let soldiers = 0;
  for (const { call, goal } of orders) {
    const sent = mobilise(state, realmId, [call], goal);
    if (!sent.ok) {
      if (columns === 0) return sent;
      continue;
    }
    columns += 1;
    soldiers += call.soldiers;
  }
  return done(
    { columns, soldiers },
    `${PLAIN(soldiers)} soldiers in ${columns} ${columns === 1 ? 'column' : 'columns'} are on the move.`,
  );
}

/** Comparable strength of the men a call would bring. */
export function callStrength(
  state: GameState,
  realmId: string,
  call: Call,
): number {
  if (call.from.kind !== 'ARMY') return reserveStrength(state, realmId, call);
  const army = state.armies[call.from.id];
  if (!army) return 0;
  return (
    judgeArmy(state, army).strength *
    ((call.soldiers + call.cannons * 60) /
      Math.max(1, armySoldiers(army) + armyCannons(army) * 60))
  );
}

/** Columns of the realm that are on the road, soonest first. */
export const onTheRoad = (state: GameState, realmId: string): FieldArmy[] =>
  armiesOf(state, realmId)
    .filter((army) => army.status === 'MARCHING' && army.mission)
    .sort((a, b) => a.mission!.arriveDay - b.mission!.arriveDay);
