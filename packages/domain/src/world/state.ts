import type { ArmyStats, MarchPace, RationPolicy } from '../army.js';
import type { CastleTier } from '../castles.js';
import type { Position } from '../models.js';
import type { SiegeState } from '../siege.js';
import { WORLD_RULES, type Difficulty } from './rules.js';

/**
 * The one authoritative state of a campaign. Everything on screen is read
 * from here, and only the functions in this folder change it. It is plain
 * data, so a saved game is simply this object written as JSON.
 */
export interface GameState {
  intelligence?: import('./intelligence.js').Intelligence;
  format: 'empire-campaign';
  version: 1;
  seed: string;
  rng: number;
  /** Days since the first of January of the starting year (30-day months). */
  day: number;
  /** Months already processed: a month can never be counted twice. */
  monthsDone: number;
  nextId: number;
  difficulty: Difficulty;
  playerId: string;
  realms: Record<string, Realm>;
  provinces: Record<string, Province>;
  castles: Record<string, Stronghold>;
  armies: Record<string, FieldArmy>;
  wars: Record<string, War>;
  battles: Record<string, PendingBattle>;
  /** Sieges in progress, by castle. */
  sieges: Record<string, ActiveSiege>;
  /** Friendship (0-100) of every pair whose relations have changed. */
  relations: Record<string, number>;
  /** Alliances in force: pair key to the day they were signed. */
  alliances: Record<string, number>;
  /** Truces: pair key to the day they end. */
  truces: Record<string, number>;
  /** Days on which a diplomatic action may be repeated. */
  cooldowns: Record<string, number>;
  /** Questions waiting for the player; the clock stops while any is open. */
  decisions: Decision[];
  reports: BattleReport[];
  log: LogEntry[];
  /** Set when the player's empire has fallen or rules everything. */
  ending: 'DEFEAT' | 'VICTORY' | null;
}

export interface Stores {
  gold: number;
  food: number;
  powder: number;
  /** Sets of arms and armour. */
  equipment: number;
}

/** Soldiers and guns standing in one place. */
export interface Troops {
  soldiers: number;
  cannons: number;
}

export type LinkKind = 'LAND' | 'STRAIT' | 'SEA';
export interface Link {
  id: string;
  kind: LinkKind;
  /** Distance between the two cities. */
  km: number;
}

export interface TaxRates {
  citizens: number;
  market: number;
  port: number;
}

export interface Province {
  id: string;
  name: string;
  center: Position;
  areaSqKm: number;
  coastal: boolean;
  port: boolean;
  /** The territorial graph: who can be reached from here, and how. */
  links: Link[];
  ownerId: string;
  /** The empire that held it when the campaign began. */
  homeId: string;
  population: number;
  /** Food surplus per month. */
  farmland: number;
  /** Monthly turnover that market tax is taken from. */
  market: number;
  /** Monthly trade that port tax is taken from (0 without a port). */
  harbour: number;
  /** Gold per month from mines and workshops. */
  production: number;
  /** 0.4-1.2: how lively commerce is; crushing taxes wear it down. */
  marketHealth: number;
  portHealth: number;
  satisfaction: number;
  /** Local tax policy, or null to follow the empire's. */
  taxes: TaxRates | null;
  garrison: Troops;
  store: Stores;
  /** The day it was last conquered, or null if it never was. */
  conqueredDay: number | null;
  castleIds: string[];
}

export interface Stronghold {
  id: string;
  name: string;
  position: Position;
  tier: CastleTier;
  defense: number;
  region: string;
  foundedYear: number;
  provinceId: string;
  ownerId: string;
  homeId: string;
  garrison: Troops;
  store: Stores;
  /** 0-100: how much of the wall still stands. */
  wall: number;
  conqueredDay: number | null;
}

export interface Budget {
  military: number;
  social: number;
  savings: number;
}
export interface MilitaryFocus {
  recruits: number;
  cannons: number;
  equipment: number;
  food: number;
  powder: number;
}

/** What one month brought in and cost, and where the money went. */
export interface MonthLedger {
  income: {
    citizens: number;
    market: number;
    port: number;
    production: number;
    total: number;
  };
  /** The income divided by the budget percentages. */
  allocated: { military: number; social: number; savings: number };
  /** Money that really left the treasury. */
  spent: {
    upkeep: number;
    /** Extra pay of the soldiers who are away from home. */
    war: number;
    recruits: number;
    cannons: number;
    equipment: number;
    food: number;
    powder: number;
    social: number;
    local: number;
    total: number;
  };
  /** Income minus spending: what the treasury gains or loses. */
  balance: number;
  treasury: number;
  recruits: number;
  /** May be a fraction: large guns take more than a month to cast. */
  cannons: number;
  equipment: number;
  powder: number;
  foodHarvest: number;
  foodBought: number;
  foodEaten: number;
  foodSpoiled: number;
  foodChange: number;
  populationChange: number;
  satisfaction: number;
  satisfactionChange: number;
  /** Plain sentences on what held the empire back this month. */
  notes: string[];
}

export interface HistoryPoint {
  day: number;
  power: number;
  gold: number;
  soldiers: number;
  provinces: number;
  income: number;
}

export interface Realm {
  id: string;
  name: string;
  color: string;
  /** Null once every city is lost and only castles remain. */
  capitalId: string | null;
  alive: boolean;
  /** Who absorbed it, once it has fallen. */
  conqueredBy: string | null;
  /** Soldiers and guns in the capital, ready to be sent anywhere. */
  reserve: Troops;
  /** The central treasury and arsenal. */
  store: Stores;
  budget: Budget;
  focus: MilitaryFocus;
  taxes: TaxRates;
  /** 0-100: quality and drill of the soldiers. */
  training: number;
  /** 0-100: how tired the people are of war. */
  weariness: number;
  /** Part of a cannon still in the foundry. */
  foundry: number;
  /** Soldiers and cannons bought outside the budget this month. */
  emergency: Troops;
  ledger: MonthLedger | null;
  history: HistoryPoint[];
  /** 0.5-1.5: how eagerly the computer seeks war. */
  ambition: number;
  /** The ruler is on his way to take command of another army. */
  ride?: { armyId: string; arriveDay: number } | null;
}

/** Soldiers in an army who belong to one empire. */
export interface Contingent extends Troops {
  realmId: string;
}

export type MissionKind =
  /** March on an enemy city and give battle. */
  | 'ATTACK'
  /** March to a castle and lay siege. */
  | 'SIEGE'
  /** March to a besieged castle and attack the besiegers. */
  | 'RELIEVE'
  /** Go home and join the reserve in the capital. */
  | 'RETURN'
  /** Join the garrison of a city or castle. */
  | 'GARRISON'
  /** Bring reinforcements and supplies to another army. */
  | 'JOIN'
  /** Camp somewhere friendly. */
  | 'MOVE';

export interface Mission {
  /** The column was sighted on its current approach. */
  spotted?: boolean;
  /** Interpolation origin after a pace change. The real start date stays fixed. */
  progressOrigin?: number;
  briefing?: import('./intelligence.js').Briefing;
  kind: MissionKind;
  provinceId: string;
  castleId: string | null;
  armyId: string | null;
  /** Provinces along the road, first the start and last the destination. */
  path: string[];
  km: number;
  startDay: number;
  arriveDay: number;
  /** The last step is a landing from the sea. */
  naval: boolean;
}

export type ArmyStatus =
  | 'CAMPED'
  | 'MARCHING'
  | 'SIEGE'
  | 'BATTLE'
  /** Beaten out of a city: its ruler decides where the survivors go. */
  | 'RETREAT';

/** A place where soldiers of an empire stand, and can be called from. */
export type Post =
  | { kind: 'CAPITAL' }
  | { kind: 'CITY'; id: string }
  | { kind: 'CASTLE'; id: string }
  | { kind: 'ARMY'; id: string };

export interface FieldArmy {
  id: string;
  name: string;
  /** Who commands it. */
  realmId: string;
  contingents: Contingent[];
  food: number;
  powder: number;
  equipment: number;
  /** Where it stands (or marched from). */
  provinceId: string;
  status: ArmyStatus;
  mission: Mission | null;
  pace: MarchPace;
  rations: RationPolicy;
  king: boolean;
  morale: number;
  health: number;
  fatigue: number;
  /** 0-30: lessons learned in battle, added to training. */
  experience: number;
  warId: string | null;
  /** Soldiers it set out with, to judge how worn down it is. */
  startSoldiers: number;
  /**
   * The empire's main army, or a column that only brings men from one place
   * to another. Everything else is an ordinary field army.
   */
  role?: 'MAIN' | 'COLUMN';
  /** Columns called to the same place join up into one army there. */
  musterId?: string;
  /** Garrisons its men were called from, so they can be sent back. */
  origins?: Record<string, Troops>;
}

export type StageKind =
  | 'DECLARED'
  | 'BATTLE_WON'
  | 'BATTLE_LOST'
  | 'BATTLE_DRAWN'
  | 'CITY'
  | 'SIEGE_BEGAN'
  | 'SIEGE_LIFTED'
  | 'CASTLE'
  | 'ALLY'
  | 'PEACE'
  | 'CONQUERED';

/** One step of a campaign, seen from the attacker's side of the war. */
export interface WarStage {
  day: number;
  kind: StageKind;
  /** Whose success it was. */
  byId: string;
  placeName: string;
  text: string;
}

export interface War {
  id: string;
  attackerId: string;
  defenderId: string;
  startDay: number;
  endDay: number | null;
  outcome: 'PEACE' | 'CONQUEST' | null;
  stages: WarStage[];
  /** Soldiers lost by each side, by realm. */
  losses: Record<string, number>;
  /** Provinces and castles taken, by the realm that took them. */
  gains: Record<string, string[]>;
  lastActionDay: number;
}

export interface PendingBattle {
  briefing?: import('./intelligence.js').Briefing;
  id: string;
  day: number;
  provinceId: string;
  armyId: string;
  warId: string;
  attackerId: string;
  defenderId: string;
  naval: boolean;
  seed: string;
  /**
   * A battle in the open between armies, not for the city: a siege is being
   * relieved, or an army stands in the way of one.
   */
  field?: { castleId: string; relief: boolean };
}

export interface ActiveSiege {
  castleId: string;
  armyId: string;
  warId: string;
  startDay: number;
  /** The day the next week of the siege is played. */
  nextDay: number;
  engine: SiegeState;
  /** What the besiegers do each week when nobody commands them in person. */
  standingOrder: 'STAFF' | 'BOMBARD' | 'BLOCKADE' | 'STORM' | 'HOLD';
  lastNotes: string[];
  /** The player lets this castle's garrison call on his reserve. */
  callReserve?: boolean;
  /** The player commands it in person: the clock leaves it alone. */
  commanded?: boolean;
}

export type LogTone = 'good' | 'bad' | 'info' | 'war';
export interface LogEntry {
  id: string;
  day: number;
  tone: LogTone;
  text: string;
  /** Whether the news concerns the player directly. */
  own: boolean;
  provinceId: string | null;
}

export interface ForceReport {
  realmId: string;
  name: string;
  color: string;
  side: 'A' | 'B';
  before: number;
  killed: number;
  /** Hurt, but back in the ranks after the battle. */
  recovered: number;
  /** Ran away and went home for good. */
  deserted: number;
  after: number;
  cannonsBefore: number;
  cannonsLost: number;
}

export interface BattleReport {
  id: string;
  day: number;
  kind: 'BATTLE' | 'SIEGE' | 'ANNEXATION';
  title: string;
  provinceId: string;
  castleId: string | null;
  attackerId: string;
  defenderId: string;
  /** Null for an indecisive fight. */
  winnerId: string | null;
  forces: ForceReport[];
  captured: 'CITY' | 'CASTLE' | null;
  spoils: Stores & Troops;
  /** One sentence for everything that changed. */
  consequences: string[];
  /** The player's army that can carry on from here, if there is one. */
  armyId: string | null;
  warId: string;
}

export type PeaceTerms = 'WHITE' | 'DEMAND_TRIBUTE' | 'OFFER_TRIBUTE';

export type Decision =
  | {
      id: string;
      kind: 'COLUMN';
      armyId: string;
      soldiers: number;
      day: number;
    }
  | { id: string; kind: 'BATTLE'; battleId: string }
  | { id: string; kind: 'REPORT'; reportId: string }
  | { id: string; kind: 'THREAT'; armyId: string; provinceId: string }
  | { id: string; kind: 'WAR_DECLARED'; warId: string }
  /** A siege by the player, or of one of his castles, has begun. */
  | { id: string; kind: 'SIEGE'; castleId: string }
  /** Survivors of a lost city wait to hear where to go. */
  | { id: string; kind: 'RETREAT'; armyId: string; provinceId: string }
  | {
      id: string;
      kind: 'PEACE_OFFER';
      warId: string;
      fromId: string;
      terms: PeaceTerms;
      gold: number;
    }
  | { id: string; kind: 'ALLIANCE_OFFER'; fromId: string }
  | { id: string; kind: 'COUNCIL'; matter: string }
  | { id: string; kind: 'ENDING' };

/** Every order answers with this: done, or a sentence on why not. */
export type Outcome<T = undefined> =
  { ok: true; value: T; message?: string } | { ok: false; reason: string };

export const done = <T>(value: T, message?: string): Outcome<T> => ({
  ok: true,
  value,
  ...(message ? { message } : {}),
});
export const refuse = (reason: string): { ok: false; reason: string } => ({
  ok: false,
  reason,
});

// ------------------------------------------------------------------ helpers

export function hashText(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  // Finish with a scramble: short keys differ only in their last letters.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  return hash >>> 0;
}

/** A fixed number in [0, 1) for a key: the same in every session. */
export const chanceOf = (key: string): number => hashText(key) / 4294967296;

export function roll(state: GameState): number {
  let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export function newId(state: GameState, prefix: string): string {
  return `${prefix}${state.nextId++}`;
}

export const pairKey = (a: string, b: string): string =>
  a < b ? `${a}|${b}` : `${b}|${a}`;

export const emptyStores = (): Stores => ({
  gold: 0,
  food: 0,
  powder: 0,
  equipment: 0,
});

export const STORE_KEYS = ['gold', 'food', 'powder', 'equipment'] as const;

/** Moves up to `amount` from one store to another; never creates anything. */
export function moveStore(
  from: Stores,
  to: Stores,
  key: keyof Stores,
  amount = Infinity,
): number {
  const moved = Math.max(0, Math.min(from[key], amount));
  from[key] -= moved;
  to[key] += moved;
  return moved;
}

export function moveTroops(
  from: Troops,
  to: Troops,
  key: keyof Troops,
  amount = Infinity,
): number {
  const moved = Math.max(0, Math.min(from[key], Math.floor(amount)));
  from[key] -= moved;
  to[key] += moved;
  return moved;
}

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function dateOf(day: number): {
  day: number;
  month: number;
  year: number;
} {
  const months = Math.floor(day / WORLD_RULES.daysPerMonth);
  return {
    day: (day % WORLD_RULES.daysPerMonth) + 1,
    month: months % WORLD_RULES.monthsPerYear,
    year:
      WORLD_RULES.startYear + Math.floor(months / WORLD_RULES.monthsPerYear),
  };
}

export function formatDate(day: number, withDay = false): string {
  const date = dateOf(day);
  const month = `${MONTH_NAMES[date.month]} ${date.year}`;
  return withDay ? `${date.day} ${month}` : month;
}

export type SeasonName = 'Spring' | 'Summer' | 'Autumn' | 'Winter';
export const seasonOf = (day: number): SeasonName =>
  (['Spring', 'Summer', 'Autumn', 'Winter'] as const)[
    Math.floor(((dateOf(day).month + 10) % 12) / 3)
  ]!;
export const isWinter = (day: number): boolean => seasonOf(day) === 'Winter';

export const months = (count: number): number =>
  count * WORLD_RULES.daysPerMonth;

export function record(
  state: GameState,
  tone: LogTone,
  text: string,
  involved: readonly (string | null)[] = [],
  provinceId: string | null = null,
): void {
  state.log.push({
    id: newId(state, 'n'),
    day: state.day,
    tone,
    text,
    own: involved.includes(state.playerId),
    provinceId,
  });
  if (state.log.length <= 400) return;
  // Forget old news from abroad first; the player's own history stays longer.
  const old = state.log.findIndex((entry) => !entry.own);
  state.log.splice(old >= 0 && old < 300 ? old : 0, 1);
}

export function ask(
  state: GameState,
  decision: Decision extends infer D
    ? D extends { id: string }
      ? Omit<D, 'id'>
      : never
    : never,
): void {
  state.decisions.push({ ...decision, id: newId(state, 'd') } as Decision);
}

export function answer(state: GameState, decisionId: string): Decision | null {
  const index = state.decisions.findIndex((entry) => entry.id === decisionId);
  return index < 0 ? null : state.decisions.splice(index, 1)[0]!;
}

// ------------------------------------------------------------------ look-ups

interface Holdings {
  provinces: Map<string, Province[]>;
  castles: Map<string, Stronghold[]>;
}
/** Who holds what, worked out once and kept until land changes hands. */
const holdings = new WeakMap<GameState, Holdings>();

/** Must be called whenever an `ownerId` changes. */
export function landChanged(state: GameState): void {
  holdings.delete(state);
}

function holdingsOf(state: GameState): Holdings {
  const known = holdings.get(state);
  if (known) return known;
  const group = <T extends { ownerId: string }>(
    places: readonly T[],
  ): Map<string, T[]> => {
    const map = new Map<string, T[]>();
    for (const place of places) {
      const list = map.get(place.ownerId);
      if (list) list.push(place);
      else map.set(place.ownerId, [place]);
    }
    return map;
  };
  const fresh = {
    provinces: group(Object.values(state.provinces)),
    castles: group(Object.values(state.castles)),
  };
  holdings.set(state, fresh);
  return fresh;
}

export const provincesOf = (
  state: GameState,
  realmId: string,
): readonly Province[] => holdingsOf(state).provinces.get(realmId) ?? [];

export const castlesOf = (
  state: GameState,
  realmId: string,
): readonly Stronghold[] => holdingsOf(state).castles.get(realmId) ?? [];

export const armiesOf = (state: GameState, realmId: string): FieldArmy[] =>
  Object.values(state.armies).filter((entry) => entry.realmId === realmId);

export const livingRealms = (state: GameState): Realm[] =>
  Object.values(state.realms).filter((realm) => realm.alive);

export function warBetween(
  state: GameState,
  a: string,
  b: string,
): War | undefined {
  return Object.values(state.wars).find(
    (war) =>
      war.endDay === null &&
      ((war.attackerId === a && war.defenderId === b) ||
        (war.attackerId === b && war.defenderId === a)),
  );
}

export const activeWarsOf = (state: GameState, realmId: string): War[] =>
  Object.values(state.wars).filter(
    (war) =>
      war.endDay === null &&
      (war.attackerId === realmId || war.defenderId === realmId),
  );

export const areAlliedRealms = (
  state: GameState,
  a: string,
  b: string,
): boolean => state.alliances[pairKey(a, b)] !== undefined;

export const alliesOfRealm = (state: GameState, realmId: string): Realm[] =>
  Object.keys(state.alliances).flatMap((key) => {
    const [a, b] = key.split('|') as [string, string];
    const other = a === realmId ? b : b === realmId ? a : null;
    const realm = other ? state.realms[other] : undefined;
    return realm?.alive ? [realm] : [];
  });

/** Everything the empire owns is on friendly ground: its own or an ally's. */
export const isFriendlyGround = (
  state: GameState,
  realmId: string,
  provinceId: string,
): boolean => {
  const owner = state.provinces[provinceId]!.ownerId;
  return owner === realmId || areAlliedRealms(state, owner, realmId);
};

/**
 * Where the soldiers of a city really stand. The capital has no garrison of
 * its own: the reserve is there, and defends it as one body.
 */
export const cityTroops = (state: GameState, province: Province): Troops => {
  const owner = state.realms[province.ownerId]!;
  return owner.capitalId === province.id ? owner.reserve : province.garrison;
};

/** Joins the garrison of a (new) capital to the reserve. */
export function foldCapital(state: GameState, realm: Realm): void {
  if (!realm.capitalId) return;
  const { garrison } = state.provinces[realm.capitalId]!;
  moveTroops(garrison, realm.reserve, 'soldiers');
  moveTroops(garrison, realm.reserve, 'cannons');
}

export const armySoldiers = (army: FieldArmy): number =>
  army.contingents.reduce((sum, entry) => sum + entry.soldiers, 0);
export const armyCannons = (army: FieldArmy): number =>
  army.contingents.reduce((sum, entry) => sum + entry.cannons, 0);

export type { ArmyStats };
