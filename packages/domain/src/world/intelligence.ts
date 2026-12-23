import { winChance } from '../army.js';
import {
  judgeArmy,
  oddsAgainst,
  scoutDefence,
  wallsOf,
  type DefenceEstimate,
} from './forces.js';
import { findRoute, reachableProvinces, travelDays } from './routes.js';
import { WORLD_RULES } from './rules.js';
import {
  armySoldiers,
  done,
  formatDate,
  isWinter,
  record,
  refuse,
  type FieldArmy,
  type GameState,
  type Outcome,
  type Mission,
  type Province,
} from './state.js';

interface Observation {
  day: number;
  owner: string;
  patrol: boolean;
  local: DefenceEstimate;
  posts: (DefenceEstimate & { id: string })[];
}
export interface Intelligence {
  reports: Record<string, Observation>;
  patrol?: { id: string; due: number };
}
export interface Briefing {
  day: number;
  source: string;
  local: DefenceEstimate;
  odds: number;
  relief: { soldiers: number; days: number; odds: number } | null;
  soldiers: number;
  fatigue: number;
  health: number;
  morale: number;
}

// A border report counts troops at rest only. No routes or orders of moving
// armies are copied. The capital and neighbouring posts are possible sources.
function observe(
  state: GameState,
  city: Province,
  patrol: boolean,
): Observation {
  const capital = state.realms[city.ownerId]!.capitalId;
  const ids = new Set(city.links.map((link) => link.id));
  if (capital) ids.add(capital);
  ids.delete(city.id);
  const posts = [];
  for (const id of ids) {
    const post = state.provinces[id]!;
    if (post.ownerId !== city.ownerId) continue;
    const force = scoutDefence(state, id);
    if (force.soldiers < 600) continue;
    // Stress scenario: three quarters of capital forces, half of other
    // posts. Remove each post's home fortification bonus.
    const share = id === capital ? 0.75 : 0.5;
    posts.push({
      id,
      soldiers: Math.floor(force.soldiers * share),
      cannons: Math.floor(force.cannons * share),
      strength: (force.strength * share) / wallsOf(state, post),
    });
  }
  return {
    day: state.day,
    owner: city.ownerId,
    patrol,
    local: scoutDefence(state, city.id, patrol),
    posts,
  };
}

export function surveyFrontier(state: GameState, onlyNew = false) {
  const book: Intelligence = (state.intelligence ??= { reports: {} });
  for (const city of reachableProvinces(state, state.playerId)) {
    const last = book.reports[city.id];
    if (
      last?.owner === city.ownerId &&
      (onlyNew || (last.patrol && state.day - last.day <= 7))
    )
      continue;
    book.reports[city.id] = observe(state, city, false);
  }
}

export function restoreIntelligence(state: GameState) {
  // Older campaigns have no historic observations. Take a first survey now,
  // never manufacture departure numbers for armies already on the road.
  if (state.intelligence === undefined) surveyFrontier(state);
  const { reports, patrol } = state.intelligence!;
  const valid = (n: number) => Number.isFinite(n) && n >= 0;
  const force = (f: DefenceEstimate) =>
    valid(f.strength) && valid(f.soldiers) && valid(f.cannons);
  if (typeof reports !== 'object' || Array.isArray(reports))
    throw Error('Invalid observations');
  for (const a of Object.values(state.armies)) {
    const m = a.mission;
    if (
      m?.progressOrigin !== undefined &&
      (!Number.isFinite(m.progressOrigin) || m.progressOrigin > m.startDay)
    )
      throw Error('Invalid march progress');
  }
  for (const d of state.decisions) {
    if (
      d.kind === 'COLUMN' &&
      (!valid(d.day) || d.day > state.day || !valid(d.soldiers))
    )
      throw Error('Invalid sighting');
  }
  for (const [id, r] of Object.entries(reports)) {
    if (
      !state.provinces[id] ||
      !state.realms[r.owner] ||
      typeof r.patrol !== 'boolean' ||
      !valid(r.day) ||
      r.day > state.day ||
      !force(r.local) ||
      !r.posts.every((p) => state.provinces[p.id] && force(p))
    )
      throw Error('Invalid border report');
  }
  if (
    patrol &&
    (!state.provinces[patrol.id] ||
      !valid(patrol.due) ||
      patrol.due <= state.day ||
      patrol.due > state.day + patrolCost.days)
  )
    throw Error('Invalid patrol');
  for (const b of [
    ...Object.values(state.armies).map((a) => a.mission?.briefing),
    ...Object.values(state.battles).map((b) => b.briefing),
  ]) {
    if (
      b &&
      (!force(b.local) ||
        !valid(b.day) ||
        b.day > state.day ||
        !valid(b.odds) ||
        b.odds > 1 ||
        ![b.health, b.morale, b.fatigue, b.soldiers].every(valid) ||
        typeof b.source !== 'string' ||
        (b.relief &&
          (!valid(b.relief.odds) ||
            b.relief.odds > 1 ||
            !valid(b.relief.days) ||
            !valid(b.relief.soldiers))))
    )
      throw Error('Invalid briefing');
  }
}

export const patrolCost = { food: 120, days: 2 };
export function sendScouts(state: GameState, id: string): Outcome<number> {
  if (state.intelligence?.patrol) return refuse('Scouts are already away.');
  const me = state.realms[state.playerId]!;
  if (me.store.food < patrolCost.food)
    return refuse('Too little food for a patrol.');
  if (!reachableProvinces(state, me.id).some((p) => p.id === id))
    return refuse('Beyond the frontier.');
  me.store.food -= patrolCost.food;
  const due = state.day + patrolCost.days;
  (state.intelligence ??= { reports: {} }).patrol = { id, due };
  return done(due);
}

export function lastReport(state: GameState, id: string) {
  const report = state.intelligence?.reports[id];
  return report?.owner === state.provinces[id]?.ownerId ? report : undefined;
}

export function attackEstimate(
  state: GameState,
  id: string,
  strength: number,
  days: number,
) {
  const report = lastReport(state, id);
  if (!report) return null;
  const age = state.day - report.day;
  const source =
    age > 14
      ? 'stale · low reliability'
      : report.patrol && age <= 7
        ? 'scouts · high reliability'
        : 'border reports · moderate reliability';
  let soldiers = 0,
    latest = 0,
    extra = 0;
  for (const post of report.posts) {
    if (state.provinces[post.id]!.ownerId !== report.owner) continue;
    const route = findRoute(state, report.owner, post.id, id);
    if (!route) continue;
    const eta =
      1 +
      travelDays(
        route,
        post.soldiers,
        post.cannons,
        'FORCED',
        isWinter(state.day + 1),
      );
    if (eta > days + WORLD_RULES.battleDays) continue;
    extra += post.strength;
    soldiers += post.soldiers;
    latest = Math.max(latest, eta);
  }
  const relief = soldiers
    ? {
        soldiers,
        days: latest,
        odds: winChance(
          strength,
          report.local.strength + extra * wallsOf(state, state.provinces[id]!),
        ),
      }
    : null;
  return {
    day: report.day,
    source,
    local: report.local,
    odds: oddsAgainst(strength, report.local),
    relief,
  };
}

export function departure(
  state: GameState,
  army: FieldArmy,
  id: string,
  days: number,
): Briefing | undefined {
  const estimate = attackEstimate(
    state,
    id,
    judgeArmy(state, army).strength,
    days,
  );
  if (!estimate) return;
  return {
    ...estimate,
    soldiers: armySoldiers(army),
    health: army.health,
    fatigue: army.fatigue,
    morale: army.morale,
  };
}

export function armyVisible(state: GameState, army: FieldArmy) {
  const m = army.mission;
  return (
    (!m &&
      (army.status === 'SIEGE' ||
        state.provinces[army.provinceId]!.ownerId === state.playerId)) ||
    army.realmId === state.playerId ||
    army.contingents.some((c) => c.realmId === state.playerId) ||
    (!!m &&
      ['ATTACK', 'SIEGE', 'RELIEVE'].includes(m.kind) &&
      state.provinces[m.provinceId]!.ownerId === state.playerId)
  );
}

export const slowdownDays = (mission: Mission, day: number) =>
  Math.max(1, Math.ceil((mission.arriveDay - day) * 0.5));

export function updateScouts(state: GameState) {
  if (state.day % WORLD_RULES.daysPerMonth === 0) surveyFrontier(state);
  const book = state.intelligence;
  if (!book) return;
  const patrol = book.patrol;
  if (patrol && state.day >= patrol.due) {
    delete book.patrol;
    const city = state.provinces[patrol.id]!;
    if (reachableProvinces(state, state.playerId).includes(city)) {
      book.reports[city.id] = observe(state, city, true);
      record(
        state,
        'info',
        `Scouts returned from ${city.name} on ${formatDate(state.day, true)}.`,
        [state.playerId],
        city.id,
      );
    }
  }
  const armies = Object.values(state.armies);
  for (const army of armies) {
    const m = army.mission;
    if (
      army.realmId !== state.playerId ||
      m?.kind !== 'ATTACK' ||
      state.day >= m.arriveDay
    )
      continue;
    const city = state.provinces[m.provinceId]!;
    const report = lastReport(state, city.id);
    const watch = report?.patrol && state.day - report.day <= 7;
    if (
      !watch &&
      (m.km * (m.arriveDay - state.day)) /
        (m.arriveDay - (m.progressOrigin ?? m.startDay)) >
        160
    )
      continue;
    // Only sight a column physically on the final approach, never report
    // its orders, identity or precise arrival time.
    const column = armies.find((other) => {
      const road = other.mission;
      if (
        other.realmId !== city.ownerId ||
        !road ||
        road.spotted ||
        road.provinceId !== city.id ||
        road.km <= 0 ||
        state.day <= road.startDay
      )
        return false;
      const remaining =
        (road.km * (road.arriveDay - state.day)) /
        (road.arriveDay - road.startDay);
      const lastLeg = city.links.find((link) => link.id === road.path.at(-2));
      return lastLeg && remaining <= Math.min(lastLeg.km, watch ? 160 : 80);
    });
    if (!column) continue;
    column.mission!.spotted = true;

    state.decisions.push({
      id: 'sighting-' + army.id + '-' + state.day,
      kind: 'COLUMN',
      armyId: army.id,
      day: state.day,
      soldiers: Math.max(100, Math.round(armySoldiers(column) / 100) * 100),
    });
  }
}
