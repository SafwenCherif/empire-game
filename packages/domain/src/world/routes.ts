import { marchKmPerDay } from './forces.js';
import { WORLD_RULES } from './rules.js';
import {
  areAlliedRealms,
  dateOf,
  pairKey,
  provincesOf,
  warBetween,
  type FieldArmy,
  type GameState,
  type Link,
  type LinkKind,
  type Province,
} from './state.js';

/**
 * The rules of geography: what an empire can reach, and why it cannot reach
 * the rest. The same checks bind the player and the computer.
 */

export interface Access {
  ok: boolean;
  /** Always filled in, whether the answer is yes or no. */
  reason: string;
  /** Own provinces an attack can start from, nearest first. */
  from: { provinceId: string; kind: LinkKind; km: number }[];
}

const no = (reason: string): Access => ({ ok: false, reason, from: [] });

/** Own provinces from which this one can be entered. */
export function approachesTo(
  state: GameState,
  realmId: string,
  provinceId: string,
): Access['from'] {
  const target = state.provinces[provinceId]!;
  const from = target.links.flatMap((link) => {
    const near = state.provinces[link.id]!;
    if (near.ownerId !== realmId) return [];
    if (link.kind === 'SEA' && !near.port) return [];
    return [{ provinceId: near.id, kind: link.kind, km: link.km }];
  });
  // A castle held inside the province is a foothold of its own.
  if (target.castleIds.some((id) => state.castles[id]!.ownerId === realmId)) {
    from.push({ provinceId: target.id, kind: 'LAND', km: 10 });
  }
  const order: Record<LinkKind, number> = { LAND: 0, STRAIT: 1, SEA: 2 };
  return from.sort((a, b) => order[a.kind] - order[b.kind] || a.km - b.km);
}

/** Whether geography lets this empire attack a province at all. */
export function reach(
  state: GameState,
  realmId: string,
  provinceId: string,
): Access {
  const target = state.provinces[provinceId];
  if (!target) return no('There is no such territory.');
  if (target.ownerId === realmId) return no('This territory is already yours.');
  const from = approachesTo(state, realmId, provinceId);
  if (from.length > 0) {
    const nearest = from[0]!;
    const name = state.provinces[nearest.provinceId]!.name;
    return {
      ok: true,
      from,
      reason:
        nearest.kind === 'LAND'
          ? nearest.provinceId === provinceId
            ? 'Your castle here is a foothold.'
            : `It borders your territory of ${name}.`
          : nearest.kind === 'STRAIT'
            ? `It can be reached across the strait from ${name}.`
            : `A fleet can land here from the port of ${name}.`,
    };
  }
  const seaFrom = target.links.find(
    (link) =>
      link.kind === 'SEA' && state.provinces[link.id]!.ownerId === realmId,
  );
  if (seaFrom) {
    return no(
      `Only the sea connects it to ${state.provinces[seaFrom.id]!.name}, which has no port to sail from.`,
    );
  }
  const steps = stepsTowards(state, realmId, provinceId);
  return no(
    steps
      ? `It does not border your empire. The way there leads through ${steps.join(', then ')}.`
      : 'It does not border your empire, and no road or sea lane leads there.',
  );
}

/** The provinces that would have to be taken first to reach a target. */
export function stepsTowards(
  state: GameState,
  realmId: string,
  provinceId: string,
): string[] | null {
  const seen = new Map<string, string | null>([[provinceId, null]]);
  const queue = [provinceId];
  for (let at = 0; at < queue.length; at += 1) {
    const here = state.provinces[queue[at]!]!;
    for (const link of here.links) {
      if (seen.has(link.id)) continue;
      const near = state.provinces[link.id]!;
      if (link.kind === 'SEA' && !near.port) continue;
      seen.set(link.id, here.id);
      if (near.ownerId === realmId) {
        const names: string[] = [];
        for (
          let step: string | null = here.id;
          step !== null && step !== provinceId;
          step = seen.get(step) ?? null
        ) {
          names.push(state.provinces[step]!.name);
        }
        return names.length > 4
          ? [...names.slice(0, 3), `${names.length - 3} more territories`]
          : names;
      }
      queue.push(link.id);
    }
  }
  return null;
}

/** Geography and politics together: may this empire attack here and now? */
export function canAttack(
  state: GameState,
  realmId: string,
  provinceId: string,
): Access {
  const access = reach(state, realmId, provinceId);
  if (!access.ok) return access;
  const block = politicalBlock(
    state,
    realmId,
    state.provinces[provinceId]!.ownerId,
  );
  return block ? { ...access, ok: false, reason: block } : access;
}

/** Why two empires may not fight, or null if they may. */
export function politicalBlock(
  state: GameState,
  realmId: string,
  otherId: string,
): string | null {
  const other = state.realms[otherId]!;
  if (areAlliedRealms(state, realmId, otherId)) {
    return `${other.name} is your ally. Break the alliance first.`;
  }
  const truce = state.truces[pairKey(realmId, otherId)];
  if (truce !== undefined && truce > state.day) {
    const until = dateOf(truce);
    return `A truce with ${other.name} holds until ${until.day}/${until.month + 1}/${until.year}.`;
  }
  return null;
}

/** Every foreign province this empire could attack, by geography. */
export function reachableProvinces(
  state: GameState,
  realmId: string,
): Province[] {
  const found = new Map<string, Province>();
  for (const own of provincesOf(state, realmId)) {
    for (const link of own.links) {
      const near = state.provinces[link.id]!;
      if (near.ownerId === realmId || found.has(near.id)) continue;
      if (link.kind === 'SEA' && !own.port) continue;
      found.set(near.id, near);
    }
  }
  for (const castle of Object.values(state.castles)) {
    const province = state.provinces[castle.provinceId]!;
    if (castle.ownerId === realmId && province.ownerId !== realmId) {
      found.set(province.id, province);
    }
  }
  return [...found.values()];
}

/** Whether a castle can be besieged, and why not. */
export function castleAccess(
  state: GameState,
  realmId: string,
  castleId: string,
): Access {
  const castle = state.castles[castleId]!;
  if (castle.ownerId === realmId) return no('This castle is already yours.');
  const province = state.provinces[castle.provinceId]!;
  const owner = state.realms[castle.ownerId]!;
  const block = politicalBlock(state, realmId, castle.ownerId);
  let access: Access;
  if (province.ownerId === realmId) {
    access = {
      ok: true,
      reason: `It stands inside your territory of ${province.name}.`,
      from: [{ provinceId: province.id, kind: 'LAND', km: 10 }],
    };
  } else {
    access = reach(state, realmId, province.id);
    if (access.ok && province.ownerId !== castle.ownerId) {
      // Somebody else's land lies around the castle.
      const landlord = state.realms[province.ownerId]!;
      if (!warBetween(state, realmId, province.ownerId)) {
        return no(
          `The castle stands in ${province.name}, which belongs to ${landlord.name}. You are not at war with them.`,
        );
      }
    }
  }
  if (!access.ok) return access;
  if (block) return { ...access, ok: false, reason: block };
  const siege = state.sieges[castleId];
  if (siege) {
    const army = state.armies[siege.armyId];
    if (army && army.realmId !== realmId) {
      return no(
        `${state.realms[army.realmId]!.name} is already besieging ${owner.name}'s castle.`,
      );
    }
  }
  return access;
}

// ------------------------------------------------------------------- roads

/** The cheapest open road first (a small binary heap). */
class Queue {
  private readonly items: { id: string; cost: number }[] = [];

  push(id: string, cost: number): void {
    const { items } = this;
    let at = items.push({ id, cost }) - 1;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (items[up]!.cost <= items[at]!.cost) break;
      [items[up], items[at]] = [items[at]!, items[up]!];
      at = up;
    }
  }

  pop(): { id: string; cost: number } | undefined {
    const { items } = this;
    const first = items[0];
    const last = items.pop();
    if (!first || items.length === 0) return first;
    items[0] = last!;
    for (let at = 0; ;) {
      let least = at;
      for (const child of [at * 2 + 1, at * 2 + 2]) {
        if (items[child] && items[child].cost < items[least]!.cost) {
          least = child;
        }
      }
      if (least === at) return first;
      [items[least], items[at]] = [items[at]!, items[least]!];
      at = least;
    }
  }
}

export interface Route {
  path: string[];
  km: number;
  /** Kilometres of it by ship. */
  seaKm: number;
}

/**
 * The best road for troops of a realm. Its own and allied land is quickest;
 * neutral land means detours; enemy land is closed except for the last step
 * of an attack.
 */
export function findRoute(
  state: GameState,
  realmId: string,
  fromId: string,
  toId: string,
  options: { friendId?: string; lastStepOpen?: boolean } = {},
): Route | null {
  if (fromId === toId) return { path: [fromId], km: 0, seaKm: 0 };
  const friendly = (ownerId: string): boolean =>
    ownerId === realmId ||
    ownerId === options.friendId ||
    areAlliedRealms(state, ownerId, realmId);
  const cost = (link: Link): number => {
    const owner = state.provinces[link.id]!.ownerId;
    const passable = link.id === toId && options.lastStepOpen;
    if (!passable && warBetween(state, realmId, owner)) return Infinity;
    const land = friendly(owner) || passable ? 1 : 2.2;
    return link.km * land * (link.kind === 'SEA' ? 0.6 : 1);
  };
  const best = new Map<string, number>([[fromId, 0]]);
  const before = new Map<string, { id: string; link: Link }>();
  const open = new Queue();
  open.push(fromId, 0);
  const closed = new Set<string>();
  for (let next = open.pop(); next; next = open.pop()) {
    const { id: here, cost: least } = next;
    if (here === toId) break;
    if (closed.has(here)) continue;
    closed.add(here);
    const place = state.provinces[here]!;
    for (const link of place.links) {
      if (closed.has(link.id)) continue;
      if (link.kind === 'SEA' && !place.port) continue;
      const value = least + cost(link);
      if (!Number.isFinite(value) || value >= (best.get(link.id) ?? Infinity))
        continue;
      best.set(link.id, value);
      before.set(link.id, { id: here, link });
      open.push(link.id, value);
    }
  }
  if (!before.has(toId)) return null;
  const path = [toId];
  let km = 0;
  let seaKm = 0;
  for (let at = toId; at !== fromId;) {
    const step = before.get(at)!;
    const owner = state.provinces[at]!.ownerId;
    const length =
      step.link.km *
      (friendly(owner) || (at === toId && options.lastStepOpen) ? 1 : 1.4);
    if (step.link.kind === 'SEA') seaKm += length;
    km += length;
    at = step.id;
    path.unshift(at);
  }
  return { path, km: Math.round(km), seaKm: Math.round(seaKm) };
}

/** Days a column needs for a route. */
export function travelDays(
  route: Route,
  soldiers: number,
  cannons: number,
  pace: FieldArmy['pace'],
  winter = false,
): number {
  const land =
    (route.km - route.seaKm) /
    (marchKmPerDay(soldiers, cannons, pace) *
      (winter ? WORLD_RULES.winter.march : 1));
  const sea =
    route.seaKm > 0
      ? WORLD_RULES.embarkDays + route.seaKm / WORLD_RULES.shipKmPerDay
      : 0;
  return Math.max(1, Math.ceil(land + sea));
}

/**
 * The road to an attack: through friendly land to a neighbouring province,
 * then across the border.
 */
export function attackRoute(
  state: GameState,
  realmId: string,
  fromId: string,
  targetId: string,
): { route: Route; baseId: string; naval: boolean } | null {
  let best: { route: Route; baseId: string; naval: boolean } | null = null;
  for (const base of approachesTo(state, realmId, targetId)) {
    const road = findRoute(state, realmId, fromId, base.provinceId);
    if (!road) continue;
    const last = base.provinceId === targetId ? 0 : base.km;
    const route: Route = {
      path: last > 0 ? [...road.path, targetId] : road.path,
      km: road.km + last,
      seaKm: road.seaKm + (base.kind === 'SEA' ? last : 0),
    };
    const effort = route.km + (base.kind === 'SEA' ? 150 : 0);
    const known = best ? best.route.km + (best.naval ? 150 : 0) : Infinity;
    if (effort < known) {
      best = {
        route,
        baseId: base.provinceId,
        naval: base.kind === 'SEA',
      };
    }
  }
  return best;
}
