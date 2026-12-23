/**
 * Open-field battle between coalitions, played in real time. Armies are
 * blocks of men (and batteries of cannons) on a top-down field; the player
 * gives orders, an AI plays the other side, and the result feeds back into
 * the empires' economies. Deterministic for a given seed and sequence of
 * orders.
 */

import {
  attackFactor,
  gunRounds,
  panicFactor,
  reloadFactor,
  startingMorale,
  tiringFactor,
  uniformStats,
  woundFactor,
  type ArmyStats,
} from './army.js';

export const UNIT_TYPES = [
  'INFANTRY',
  'CAVALRY',
  'ARCHERS',
  'CANNON',
  'KING',
] as const;
export type UnitType = (typeof UNIT_TYPES)[number];
export type SideId = 'A' | 'B';
export type Stance = 'ADVANCE' | 'HOLD' | 'RETREAT';

/**
 * LINE is the all-rounder. SQUARE stops cavalry and cannot be flanked, but is
 * slow and a gift to cannons. LOOSE halves cannon losses but fights weakly
 * hand to hand. WEDGE makes a cavalry charge bite deeper.
 */
export type Formation = 'LINE' | 'SQUARE' | 'LOOSE' | 'WEDGE';

export function formationsFor(type: UnitType): readonly Formation[] {
  if (type === 'INFANTRY') return ['LINE', 'SQUARE', 'LOOSE'];
  if (type === 'ARCHERS') return ['LINE', 'LOOSE'];
  if (type === 'CAVALRY') return ['LINE', 'WEDGE'];
  return ['LINE'];
}

export const FIELD_WIDTH = 1600;
export const FIELD_HEIGHT = 900;
const MAX_BATTLE_SECONDS = 1500;
const ROUT_MORALE = 18;
const BROKEN_RATIO = 0.33;
const ARCHER_RANGE = 230;
const CANNON_RANGE = 600;
const CANNON_RELOAD = 7;
/** Below this distance crews switch from round shot to canister. */
export const CANISTER_RANGE = 170;
/** How fast a cannonball crosses the field, in field units a second. */
export const SHOT_SPEED = 620;
const AI_INTERVAL = 1.5;

export interface ForceSpec {
  empireId: string;
  name: string;
  color: string;
  /** Thousands of soldiers. */
  soldiers: number;
  cavalryShare: number;
  archerShare: number;
  cannons: number;
  /** 0-100, from the empire's mobilization assessment. */
  condition: number;
  /** The six army stats; when missing, `condition` stands in for all of them. */
  stats?: ArmyStats;
  /** Whether the empire's king rides to war (default true). */
  king?: boolean;
  /** Added to the army's morale at the start (e.g. after a naval bombardment). */
  moraleBonus?: number;
  /**
   * Field exactly this many men: the royal guard comes out of the army instead
   * of being added to it. Campaigns need every soldier accounted for.
   */
  exact?: boolean;
  /** Divides the losses these men take: walls, streets and barricades. */
  cover?: number;
}

export interface BattleSetup {
  attackers: readonly ForceSpec[];
  defenders: readonly ForceSpec[];
  seed: string;
  /** Strength of one cannon (default 1), for armies with very many guns. */
  gunScale?: number;
}

export type OrderKind =
  | 'NONE'
  | 'HOLD'
  | 'MOVE'
  | 'ATTACK'
  | 'FLANK'
  /** Stay close to a king (targetId) and defend him. */
  | 'GUARD'
  /** Ride with a king (targetId) wherever he attacks. */
  | 'ESCORT';

export interface UnitOrder {
  kind: OrderKind;
  x?: number;
  y?: number;
  targetId?: number;
  /** MOVE / HOLD: the direction to face on arrival (radians). */
  face?: number;
  /** FLANK: which edge to sweep along (top = low y). */
  edge?: 'TOP' | 'BOTTOM';
  /** FLANK: 0 = sweeping round, 1 = striking. */
  phase?: number;
}

export type UnitState = 'ACTIVE' | 'ROUTING' | 'GONE';

export interface BattleUnit {
  id: number;
  side: SideId;
  forceIndex: number;
  empireId: string;
  type: UnitType;
  count: number;
  maxCount: number;
  x: number;
  y: number;
  heading: number;
  morale: number;
  baseMorale: number;
  condition: number;
  stats: ArmyStats;
  formation: Formation;
  /** The luck of the day: some regiments simply have a better one. */
  fortune: number;
  /** 0-100: tired men hit softer and move slower; resting restores it. */
  energy: number;
  state: UnitState;
  goneReason: 'DEAD' | 'FLED' | null;
  order: UnitOrder;
  cooldown: number;
  ammo: number;
  charge: number;
  killed: number;
  lastHit: number;
  /** When it last loosed arrows or fired. */
  lastShot: number;
  engagedWith: number | null;
}

/** Something worth showing. Scenes consume these by their rising `id`. */
export interface BattleFx {
  id: number;
  kind: 'shot' | 'canister' | 'arrow' | 'clash' | 'charge';
  /** The unit that caused it and, for shots, the unit aimed at. */
  unitId: number;
  targetId: number;
  x: number;
  y: number;
  x2: number;
  y2: number;
  born: number;
  ttl: number;
}

/** Cannonballs in the air: they hurt when they land, not when they are fired. */
interface FlyingShot {
  lands: number;
  targetId: number;
  kills: number;
  shock: number;
}

export interface BattleResult {
  winner: SideId | 'DRAW';
  reason:
    | 'ROUT'
    | 'WITHDRAWAL'
    | 'ANNIHILATION'
    | 'EXHAUSTION'
    | 'DECREE'
    | 'KING_SLAIN';
  time: number;
}

export interface BattleState {
  time: number;
  units: BattleUnit[];
  forces: { A: readonly ForceSpec[]; B: readonly ForceSpec[] };
  stance: Record<SideId, Stance>;
  /** Sides run by the AI. */
  ai: Record<SideId, boolean>;
  nextAi: Record<SideId, number>;
  startMen: Record<SideId, number>;
  gunScale: number;
  fx: BattleFx[];
  nextFx: number;
  shots: FlyingShot[];
  log: { time: number; text: string }[];
  result: BattleResult | null;
  rng: number;
  nextId: number;
}

// ------------------------------------------------------------------ helpers

function nextRandom(state: BattleState): number {
  let t = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export function unitRadius(unit: Pick<BattleUnit, 'type' | 'count'>): number {
  if (unit.type === 'CANNON') return 7 + Math.sqrt(unit.count) * 2.4;
  return 7 + Math.min(34, Math.sqrt(unit.count) * 0.46);
}

const SPEED: Record<UnitType, number> = {
  INFANTRY: 9,
  CAVALRY: 21,
  ARCHERS: 9,
  CANNON: 3.5,
  KING: 11,
};

const TURN_RATE: Record<UnitType, number> = {
  INFANTRY: 1.1,
  CAVALRY: 2.2,
  ARCHERS: 1.3,
  CANNON: 0.5,
  KING: 1.4,
};

const MELEE_POWER: Record<UnitType, number> = {
  INFANTRY: 1,
  CAVALRY: 1.45,
  ARCHERS: 0.35,
  CANNON: 0.15,
  KING: 2,
};

const energyFactor = (energy: number): number => 0.62 + 0.38 * (energy / 100);

/** Everything about a unit's men that decides how hard they hit. */
function prowess(unit: BattleUnit): number {
  return (
    attackFactor(unit.stats) *
    energyFactor(unit.energy) *
    (0.8 + 0.23 * (unit.morale / 100)) *
    unit.fortune
  );
}

function addFx(
  state: BattleState,
  fx: Omit<BattleFx, 'id' | 'born'> & { born?: number },
): void {
  if (state.fx.length > 300) return;
  state.fx.push({ born: state.time, ...fx, id: state.nextFx++ });
}

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pushLog(state: BattleState, text: string): void {
  state.log.push({ time: state.time, text });
  if (state.log.length > 40) state.log.shift();
}

// ------------------------------------------------------------------- set-up

interface Pending {
  forceIndex: number;
  count: number;
}

const ROYAL_GUARD = 1200;

/** Men around the king; in an exact army they are taken from its ranks. */
function guardOf(force: ForceSpec): number {
  if (force.king === false) return 0;
  return force.exact
    ? Math.max(1, Math.min(ROYAL_GUARD, Math.round(force.soldiers * 80)))
    : ROYAL_GUARD;
}

function spawnSide(
  state: BattleState,
  side: SideId,
  forces: readonly ForceSpec[],
  blockSize: number,
): void {
  const dir = side === 'A' ? 1 : -1;
  const frontX = side === 'A' ? 250 : FIELD_WIDTH - 250;
  const yStart = 40;
  const yEnd = FIELD_HEIGHT - 40;
  const span = yEnd - yStart;
  const fortune = 0.93 + 0.14 * nextRandom(state);

  const rows: Record<string, Pending[]> = {
    front: [],
    second: [],
    archers: [],
    cavalry: [],
    cannons: [],
  };
  const exact = forces.some((force) => force.exact);
  const blocksOf = (totalMen: number): number[] => {
    if (totalMen < (exact ? 1 : 100)) return [];
    const blocks = Math.max(1, Math.round(totalMen / blockSize));
    return Array.from({ length: blocks }, () => Math.round(totalMen / blocks));
  };

  forces.forEach((force, forceIndex) => {
    const whole = Math.round(force.soldiers * 1000);
    const men = force.exact
      ? Math.max(1, whole - guardOf(force))
      : Math.max(500, whole);
    const cav = clamp(force.cavalryShare, 0, 0.6);
    const arch = clamp(force.archerShare, 0, 0.6);
    const infMen = men * Math.max(0.2, 1 - cav - arch);
    for (const count of blocksOf(infMen * 0.55))
      rows.front!.push({ forceIndex, count });
    for (const count of blocksOf(infMen * 0.45))
      rows.second!.push({ forceIndex, count });
    for (const count of blocksOf(men * arch))
      rows.archers!.push({ forceIndex, count });
    for (const count of blocksOf(men * cav))
      rows.cavalry!.push({ forceIndex, count });
    if (force.cannons > 0) {
      const perUnit = Math.ceil(force.cannons / 12);
      const batteries = Math.ceil(force.cannons / perUnit);
      for (let i = 0; i < batteries; i += 1) {
        rows.cannons!.push({
          forceIndex,
          count: Math.min(perUnit, force.cannons - i * perUnit),
        });
      }
    }
  });

  const add = (type: UnitType, item: Pending, x: number, y: number): void => {
    const force = forces[item.forceIndex]!;
    const stats = force.stats ?? uniformStats(force.condition);
    const morale0 = clamp(
      startingMorale(stats) + (force.moraleBonus ?? 0),
      12,
      98,
    );
    state.units.push({
      id: state.nextId++,
      side,
      forceIndex: item.forceIndex,
      empireId: force.empireId,
      type,
      count: item.count,
      maxCount: item.count,
      x,
      y,
      heading: side === 'A' ? 0 : Math.PI,
      morale: morale0,
      baseMorale: morale0,
      condition: force.condition,
      stats,
      formation: 'LINE',
      fortune: fortune * (0.9 + 0.2 * nextRandom(state)),
      energy: clamp(40 + stats.stamina * 0.6, 20, 100),
      state: 'ACTIVE',
      goneReason: null,
      order: { kind: 'NONE' },
      cooldown: 2 + nextRandom(state) * 4,
      ammo: type === 'CANNON' ? gunRounds(stats) : 0,
      charge: 0,
      killed: 0,
      lastHit: -100,
      lastShot: -100,
      engagedWith: null,
    });
  };

  const place = (
    type: UnitType,
    items: readonly Pending[],
    x: number,
    from: number,
    to: number,
  ): void => {
    items.forEach((item, i) => {
      const y =
        items.length === 1
          ? (from + to) / 2
          : from + ((to - from) * i) / (items.length - 1);
      add(type, item, x, y);
    });
  };

  const centreFrom = yStart + span * 0.12;
  const centreTo = yEnd - span * 0.12;
  place('INFANTRY', rows.front!, frontX, centreFrom, centreTo);
  place(
    'INFANTRY',
    rows.second!,
    frontX - dir * 62,
    centreFrom + 20,
    centreTo - 20,
  );
  place(
    'ARCHERS',
    rows.archers!,
    frontX - dir * 125,
    centreFrom + 10,
    centreTo - 10,
  );
  const cavalry = rows.cavalry!;
  const half = Math.ceil(cavalry.length / 2);
  place(
    'CAVALRY',
    cavalry.slice(0, half),
    frontX - dir * 40,
    yStart + 8,
    yStart + span * 0.1,
  );
  place(
    'CAVALRY',
    cavalry.slice(half),
    frontX - dir * 40,
    yEnd - span * 0.1,
    yEnd - 8,
  );
  place('CANNON', rows.cannons!, frontX + dir * 55, centreFrom, centreTo);
  // Each empire's king rides behind its lines with a royal guard; other
  // blocks can be told to guard or escort him.
  forces.forEach((force, forceIndex) => {
    if (force.king === false) return;
    const kx = frontX - dir * 190;
    const ky = yStart + (span * (forceIndex + 0.5)) / forces.length;
    add('KING', { forceIndex, count: guardOf(force) }, kx, ky);
    const king = state.units[state.units.length - 1]!;
    king.baseMorale = Math.min(100, king.baseMorale + 10);
    king.morale = king.baseMorale;
  });
}

export function createBattle(setup: BattleSetup): BattleState {
  const state: BattleState = {
    time: 0,
    units: [],
    forces: { A: setup.attackers, B: setup.defenders },
    stance: { A: 'ADVANCE', B: 'HOLD' },
    ai: { A: false, B: true },
    nextAi: { A: 0, B: 0 },
    startMen: { A: 0, B: 0 },
    gunScale: setup.gunScale ?? 1,
    fx: [],
    nextFx: 1,
    shots: [],
    log: [],
    result: null,
    rng: hashSeed(setup.seed),
    nextId: 1,
  };

  // One block size for the whole battle, so a coalition of small armies is
  // not at a disadvantage against one big army of the same total strength.
  const sideMen = (forces: readonly ForceSpec[]): number =>
    forces.reduce((sum, force) => sum + force.soldiers * 1000, 0);
  const blockSize = clamp(
    Math.round(
      Math.max(sideMen(setup.attackers), sideMen(setup.defenders)) / 26 / 250,
    ) * 250,
    250,
    3000,
  );

  for (const side of ['A', 'B'] as const) {
    spawnSide(state, side, state.forces[side], blockSize);
    state.startMen[side] = state.units
      .filter((unit) => unit.side === side)
      .reduce((sum, unit) => sum + unit.count, 0);
  }
  pushLog(state, 'The armies take the field.');
  return state;
}

// ------------------------------------------------------------------- orders

export function setStance(
  state: BattleState,
  side: SideId,
  stance: Stance,
): void {
  state.stance[side] = stance;
  for (const unit of state.units) {
    if (
      unit.side === side &&
      unit.order.kind !== 'GUARD' &&
      unit.order.kind !== 'ESCORT'
    ) {
      unit.order = { kind: 'NONE' };
    }
  }
}

export function orderUnits(
  state: BattleState,
  unitIds: readonly number[],
  order: UnitOrder,
): void {
  const ids = new Set(unitIds);
  for (const unit of state.units) {
    if (ids.has(unit.id) && unit.state === 'ACTIVE') {
      unit.order = { ...order, phase: 0 };
    }
  }
}

export function orderType(
  state: BattleState,
  side: SideId,
  type: UnitType,
  order: UnitOrder,
): void {
  orderUnits(
    state,
    state.units
      .filter((unit) => unit.side === side && unit.type === type)
      .map((unit) => unit.id),
    order,
  );
}

export function setFormation(
  state: BattleState,
  unitIds: readonly number[],
  formation: Formation,
): void {
  const ids = new Set(unitIds);
  for (const unit of state.units) {
    if (ids.has(unit.id) && formationsFor(unit.type).includes(formation)) {
      unit.formation = formation;
    }
  }
}

const inField = (x: number, y: number): { x: number; y: number } => ({
  x: clamp(x, 20, FIELD_WIDTH - 20),
  y: clamp(y, 25, FIELD_HEIGHT - 25),
});

/** Moves several blocks together, keeping their places relative to each other. */
export function orderGroupMove(
  state: BattleState,
  unitIds: readonly number[],
  x: number,
  y: number,
): void {
  const ids = new Set(unitIds);
  const units = state.units.filter(
    (unit) => ids.has(unit.id) && unit.state === 'ACTIVE',
  );
  if (units.length === 0) return;
  const cx = units.reduce((sum, unit) => sum + unit.x, 0) / units.length;
  const cy = units.reduce((sum, unit) => sum + unit.y, 0) / units.length;
  for (const unit of units) {
    unit.order = {
      kind: 'MOVE',
      ...inField(x + unit.x - cx, y + unit.y - cy),
      phase: 0,
    };
  }
}

const RANK_ORDER: Record<UnitType, number> = {
  CANNON: 0,
  INFANTRY: 1,
  CAVALRY: 2,
  ARCHERS: 3,
  KING: 4,
};

/**
 * Draws up the chosen blocks along a line from one point to another, in as
 * many ranks as they need, facing away from the player's right hand: guns in
 * front, then foot, horse, archers and the king.
 */
export function planBattleLine(
  units: readonly BattleUnit[],
  from: { x: number; y: number },
  to: { x: number; y: number },
): { id: number; x: number; y: number; face: number }[] {
  const length = Math.max(30, Math.hypot(to.x - from.x, to.y - from.y));
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  const face = Math.atan2(-ux, uy);
  const fx = Math.cos(face);
  const fy = Math.sin(face);
  const sorted = [...units].sort(
    (a, b) =>
      RANK_ORDER[a.type] - RANK_ORDER[b.type] ||
      a.x * ux + a.y * uy - (b.x * ux + b.y * uy),
  );
  const slots: { id: number; x: number; y: number; face: number }[] = [];
  let index = 0;
  let depth = 0;
  while (index < sorted.length) {
    const rank: BattleUnit[] = [];
    let width = 0;
    while (index < sorted.length) {
      const next = unitRadius(sorted[index]!) * 2 + 4;
      if (rank.length > 0 && width + next > length + 6) break;
      rank.push(sorted[index]!);
      width += next;
      index += 1;
    }
    rank.sort((a, b) => a.x * ux + a.y * uy - (b.x * ux + b.y * uy));
    const gap = rank.length > 1 ? length / rank.length : length;
    rank.forEach((unit, at) => {
      const along = gap * (at + 0.5);
      slots.push({
        id: unit.id,
        ...inField(
          from.x + ux * along - fx * depth,
          from.y + uy * along - fy * depth,
        ),
        face,
      });
    });
    depth += Math.max(...rank.map(unitRadius)) * 2 + 8;
  }
  return slots;
}

export function orderBattleLine(
  state: BattleState,
  unitIds: readonly number[],
  from: { x: number; y: number },
  to: { x: number; y: number },
): void {
  const ids = new Set(unitIds);
  const units = state.units.filter(
    (unit) => ids.has(unit.id) && unit.state === 'ACTIVE',
  );
  for (const slot of planBattleLine(units, from, to)) {
    const unit = units.find((entry) => entry.id === slot.id)!;
    unit.order = {
      kind: 'MOVE',
      x: slot.x,
      y: slot.y,
      face: slot.face,
      phase: 0,
    };
  }
}

export function unitAt(
  state: BattleState,
  x: number,
  y: number,
  slack = 6,
): BattleUnit | null {
  let best: BattleUnit | null = null;
  let bestDistance = Infinity;
  for (const unit of state.units) {
    if (unit.state === 'GONE') continue;
    const d = Math.hypot(unit.x - x, unit.y - y);
    if (d <= unitRadius(unit) + slack && d < bestDistance) {
      best = unit;
      bestDistance = d;
    }
  }
  return best;
}

/**
 * A commander gives the field up. His men break off as they are: everyone who
 * has fallen so far stays fallen, and the day belongs to the enemy.
 */
export function concedeBattle(state: BattleState, side: SideId): void {
  if (state.result) return;
  for (const unit of state.units) {
    if (unit.side === side && unit.state === 'ACTIVE') unit.state = 'ROUTING';
  }
  state.result = {
    winner: side === 'A' ? 'B' : 'A',
    reason: 'WITHDRAWAL',
    time: state.time,
  };
  pushLog(
    state,
    `The ${side === 'A' ? 'attackers' : 'defenders'} give up the field.`,
  );
}

/** The player rules that one side wins; the other breaks and flees. */
export function declareVictory(state: BattleState, winner: SideId): void {
  if (state.result) return;
  for (const unit of state.units) {
    if (unit.side !== winner && unit.state === 'ACTIVE') unit.state = 'ROUTING';
  }
  state.result = { winner, reason: 'DECREE', time: state.time };
  pushLog(
    state,
    `Victory is decreed for the ${winner === 'A' ? 'attackers' : 'defenders'}.`,
  );
}

// -------------------------------------------------------------- simulation

function activeEnemies(state: BattleState, side: SideId): BattleUnit[] {
  return state.units.filter(
    (unit) => unit.side !== side && unit.state === 'ACTIVE',
  );
}

function nearest(
  unit: BattleUnit,
  candidates: readonly BattleUnit[],
): BattleUnit | null {
  let best: BattleUnit | null = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const d = distance(unit, candidate);
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

function turnToward(unit: BattleUnit, desired: number, dt: number): void {
  const max = TURN_RATE[unit.type] * dt;
  const diff = angleDiff(desired, unit.heading);
  unit.heading += clamp(diff, -max, max);
}

function inflict(
  state: BattleState,
  target: BattleUnit,
  killedRaw: number,
  moraleScale: number,
): number {
  // Damage is measured in men; a battery is destroyed far more slowly than
  // a block of soldiers is cut down.
  const scaled =
    ((target.type === 'CANNON' ? killedRaw / 150 : killedRaw) *
      woundFactor(target.stats)) /
    (state.forces[target.side][target.forceIndex]?.cover ?? 1);
  const killed = Math.min(target.count, Math.max(0, scaled));
  if (killed <= 0) return 0;
  target.count -= killed;
  target.killed += killed;
  target.lastHit = state.time;
  target.morale -=
    (killed / target.maxCount) * 55 * moraleScale * panicFactor(target.stats);
  return killed;
}

function meleeDamage(
  state: BattleState,
  attacker: BattleUnit,
  target: BattleUnit,
  dt: number,
): void {
  let power =
    attacker.count *
    MELEE_POWER[attacker.type] *
    0.011 *
    prowess(attacker) *
    (0.85 + 0.3 * nextRandom(state));
  let moraleScale = 1;

  const bearing = Math.atan2(attacker.y - target.y, attacker.x - target.x);
  const square = target.formation === 'SQUARE';
  const flanked = !square && Math.abs(angleDiff(bearing, target.heading)) > 1.8;
  if (flanked) {
    power *= 1.8;
    moraleScale = 2;
  }
  if (attacker.type === 'CAVALRY') {
    if (square) {
      power *= 0.55;
    } else if (attacker.charge > 0) {
      power *= target.type === 'INFANTRY' ? 1.6 : 2.2;
      if (attacker.formation === 'WEDGE') power *= 1.3;
      moraleScale += 0.6;
    } else if (target.type === 'INFANTRY') {
      power *= 0.8;
    }
  }
  if (attacker.formation === 'SQUARE') {
    power *= target.type === 'CAVALRY' ? 1.4 : 0.85;
  }
  if (attacker.formation === 'LOOSE') power *= 0.82;
  if (target.formation === 'LOOSE') power *= 1.15;
  if (target.formation === 'WEDGE') power *= 1.1;
  if (target.type === 'CANNON') power *= 1.6;
  if (target.type === 'ARCHERS') power *= 1.25;

  inflict(state, target, power * dt, moraleScale);
  attacker.morale = Math.min(
    attacker.baseMorale + 10,
    attacker.morale + dt * 0.6,
  );
  if (nextRandom(state) < 0.12) {
    addFx(state, {
      kind: 'clash',
      unitId: attacker.id,
      targetId: target.id,
      x: (attacker.x + target.x) / 2,
      y: (attacker.y + target.y) / 2,
      x2: 0,
      y2: 0,
      ttl: 0.7,
    });
  }
}

function fireArchers(
  state: BattleState,
  archer: BattleUnit,
  target: BattleUnit,
  dt: number,
): void {
  const d = distance(archer, target);
  const accuracy = d < ARCHER_RANGE * 0.6 ? 1 : 0.7;
  archer.lastShot = state.time;
  inflict(
    state,
    target,
    archer.count *
      0.0042 *
      prowess(archer) *
      (target.formation === 'LOOSE' ? 0.65 : 1) *
      accuracy *
      dt *
      (0.8 + 0.4 * nextRandom(state)),
    0.8,
  );
  if (nextRandom(state) < 0.07) {
    addFx(state, {
      kind: 'arrow',
      unitId: archer.id,
      targetId: target.id,
      x: archer.x,
      y: archer.y,
      x2: target.x + (nextRandom(state) - 0.5) * 30,
      y2: target.y + (nextRandom(state) - 0.5) * 30,
      ttl: 1.2,
    });
  }
}

function fireCannons(
  state: BattleState,
  battery: BattleUnit,
  target: BattleUnit,
): void {
  const d = distance(battery, target);
  const canister = d < CANISTER_RANGE;
  const accuracy = canister ? 1.7 : d < 350 ? 1 : 0.75;
  const guns = battery.count * state.gunScale;
  let kills =
    guns *
    (12 + 14 * nextRandom(state)) *
    accuracy *
    attackFactor(battery.stats);
  if (target.type === 'CANNON') kills *= 0.4;
  if (target.type === 'CAVALRY') kills *= 0.8;
  if (target.formation === 'LOOSE') kills *= 0.5;
  if (target.formation === 'SQUARE') kills *= 1.5;
  const flight = canister ? 0.15 : d / SHOT_SPEED;
  state.shots.push({
    lands: state.time + flight,
    targetId: target.id,
    kills,
    shock: 3 + Math.min(7, guns * 0.4) + (canister ? 2 : 0),
  });
  battery.cooldown =
    CANNON_RELOAD *
    reloadFactor(battery.stats) *
    (0.9 + 0.2 * nextRandom(state));
  battery.ammo -= 1;
  battery.lastShot = state.time;
  battery.heading = Math.atan2(target.y - battery.y, target.x - battery.x);
  addFx(state, {
    kind: canister ? 'canister' : 'shot',
    unitId: battery.id,
    targetId: target.id,
    x: battery.x,
    y: battery.y,
    x2: target.x + (nextRandom(state) - 0.5) * 24,
    y2: target.y + (nextRandom(state) - 0.5) * 24,
    ttl: flight + 1,
  });
}

function landShots(state: BattleState): void {
  if (state.shots.length === 0) return;
  const flying: FlyingShot[] = [];
  for (const shot of state.shots) {
    if (shot.lands > state.time) {
      flying.push(shot);
      continue;
    }
    const target = state.units.find((unit) => unit.id === shot.targetId);
    if (!target || target.state === 'GONE') continue;
    inflict(state, target, shot.kills, 0.5);
    target.morale -= shot.shock * panicFactor(target.stats);
  }
  state.shots = flying;
}

function chooseCannonTarget(
  battery: BattleUnit,
  enemies: readonly BattleUnit[],
): BattleUnit | null {
  let best: BattleUnit | null = null;
  let bestScore = -Infinity;
  for (const enemy of enemies) {
    const d = distance(battery, enemy);
    if (d > CANNON_RANGE) continue;
    // Dense, near blocks make the best targets.
    const score = enemy.count / (d + 150) + (enemy.type === 'CANNON' ? 4 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = enemy;
    }
  }
  return best;
}

function effectiveOrder(state: BattleState, unit: BattleUnit): UnitOrder {
  const given = unit.order;
  if (given.kind === 'GUARD' || given.kind === 'ESCORT') {
    const alive = state.units.some(
      (other) => other.id === given.targetId && other.state === 'ACTIVE',
    );
    if (alive) return given;
  } else if (given.kind !== 'NONE') {
    return given;
  }
  if (unit.type === 'KING') {
    // Kings stay behind the lines unless told otherwise (or the army fails).
    return state.stance[unit.side] === 'RETREAT'
      ? {
          kind: 'MOVE',
          x: unit.side === 'A' ? -80 : FIELD_WIDTH + 80,
          y: unit.y,
        }
      : { kind: 'HOLD' };
  }
  const stance = state.stance[unit.side];
  if (stance === 'HOLD') return { kind: 'HOLD' };
  if (stance === 'RETREAT') {
    return {
      kind: 'MOVE',
      x: unit.side === 'A' ? -80 : FIELD_WIDTH + 80,
      y: unit.y,
    };
  }
  return { kind: 'ATTACK' };
}

function stepUnit(
  state: BattleState,
  unit: BattleUnit,
  enemies: readonly BattleUnit[],
  dt: number,
): void {
  const speed =
    SPEED[unit.type] *
    (0.72 + 0.28 * (unit.energy / 100)) *
    (unit.morale < 35 ? 0.85 : 1) *
    (unit.formation === 'SQUARE' ? 0.4 : 1);
  const radius = unitRadius(unit);
  const order = effectiveOrder(state, unit);
  unit.engagedWith = null;
  if (unit.charge > 0) unit.charge = Math.max(0, unit.charge - dt);
  unit.cooldown = Math.max(0, unit.cooldown - dt);

  // Who is in melee contact right now?
  let contact: BattleUnit | null = null;
  let contactDistance = Infinity;
  for (const enemy of enemies) {
    const d = distance(unit, enemy);
    if (d < radius + unitRadius(enemy) + 6 && d < contactDistance) {
      contact = enemy;
      contactDistance = d;
    }
  }

  let target: BattleUnit | null = null;
  if (order.kind === 'ATTACK' || order.kind === 'FLANK') {
    if (order.targetId !== undefined) {
      target = enemies.find((enemy) => enemy.id === order.targetId) ?? null;
    }
    if (!target) target = nearest(unit, enemies);
  }

  let moveTo: { x: number; y: number } | null = null;
  let moving = false;

  if (
    (order.kind === 'GUARD' || order.kind === 'ESCORT') &&
    order.targetId !== undefined
  ) {
    const king = state.units.find(
      (other) => other.id === order.targetId && other.state === 'ACTIVE',
    );
    if (king) {
      const dir = unit.side === 'A' ? 1 : -1;
      const reach = order.kind === 'GUARD' ? 230 : 320;
      const threat = nearest(
        king,
        enemies.filter((enemy) => distance(king, enemy) < reach),
      );
      if (threat && unit.type !== 'CANNON' && unit.type !== 'ARCHERS') {
        target = threat;
        moveTo = { x: threat.x, y: threat.y };
      } else {
        const angle = (unit.id * 2.399) % (Math.PI * 2);
        const ring = 55 + (unit.id % 3) * 24;
        const slot =
          order.kind === 'GUARD'
            ? {
                x: king.x + Math.cos(angle) * ring,
                y: king.y + Math.sin(angle) * ring,
              }
            : {
                x: king.x + dir * (70 + ring / 2),
                y: king.y + Math.sin(angle) * ring,
              };
        moveTo = distance(unit, slot) < 14 ? null : slot;
      }
    }
  }

  if (order.kind === 'MOVE' && order.x !== undefined && order.y !== undefined) {
    moveTo = { x: order.x, y: order.y };
  } else if (order.kind === 'FLANK') {
    const phase = order.phase ?? 0;
    if (phase === 0) {
      const enemyX = enemies.length
        ? enemies.reduce((sum, enemy) => sum + enemy.x, 0) / enemies.length
        : FIELD_WIDTH / 2;
      const edgeY = order.edge === 'BOTTOM' ? FIELD_HEIGHT - 30 : 30;
      moveTo = { x: enemyX, y: edgeY };
      if (distance(unit, moveTo) < 60 + radius) {
        order.phase = 1;
        delete order.targetId;
      }
    }
  }

  if (unit.type === 'CANNON') {
    const focus =
      order.kind === 'ATTACK' && order.targetId !== undefined
        ? enemies.find(
            (enemy) =>
              enemy.id === order.targetId &&
              distance(unit, enemy) <= CANNON_RANGE,
          )
        : undefined;
    const shootTarget = focus ?? chooseCannonTarget(unit, enemies);
    if (shootTarget && unit.ammo > 0 && unit.cooldown <= 0 && !contact) {
      fireCannons(state, unit, shootTarget);
    }
    // Batteries deploy as soon as anything is in range, otherwise creep forward.
    if (order.kind === 'ATTACK' && !shootTarget && target) {
      moveTo = { x: target.x, y: target.y };
    }
  } else if (unit.type === 'ARCHERS') {
    const shootTarget = nearest(
      unit,
      enemies.filter((enemy) => distance(unit, enemy) <= ARCHER_RANGE),
    );
    if (shootTarget) fireArchers(state, unit, shootTarget, dt);
    if (order.kind === 'ATTACK' && target && !shootTarget) {
      moveTo = { x: target.x, y: target.y };
    }
  } else if (
    order.kind === 'ATTACK' ||
    (order.kind === 'FLANK' && (order.phase ?? 0) === 1)
  ) {
    if (target) moveTo = { x: target.x, y: target.y };
  }

  // Melee: whoever is in contact fights; melee troops also hold their ground.
  if (contact) {
    unit.engagedWith = contact.id;
    meleeDamage(state, unit, contact, dt);
  }

  const holdsGround =
    (contact !== null && unit.type !== 'CANNON' && order.kind !== 'MOVE') ||
    order.kind === 'HOLD' ||
    (unit.type === 'CANNON' &&
      order.kind === 'ATTACK' &&
      chooseCannonTarget(unit, enemies) !== null) ||
    (unit.type === 'ARCHERS' &&
      order.kind === 'ATTACK' &&
      enemies.some((enemy) => distance(unit, enemy) <= ARCHER_RANGE * 0.85));

  if (moveTo && !holdsGround) {
    const dx = moveTo.x - unit.x;
    const dy = moveTo.y - unit.y;
    const d = Math.hypot(dx, dy);
    if (d > 3) {
      const step = Math.min(speed * dt, d);
      unit.x += (dx / d) * step;
      unit.y += (dy / d) * step;
      moving = true;
      turnToward(unit, Math.atan2(dy, dx), dt);
      if (
        unit.type === 'CAVALRY' &&
        contact === null &&
        d < 120 &&
        unit.charge === 0 &&
        target
      ) {
        unit.charge = 5;
        addFx(state, {
          kind: 'charge',
          unitId: unit.id,
          targetId: target.id,
          x: unit.x,
          y: unit.y,
          x2: target.x,
          y2: target.y,
          ttl: 2,
        });
      }
    } else if (unit.order.kind === 'MOVE') {
      // Arrived: hold the ground, facing the way the order asked for.
      unit.order =
        order.face === undefined
          ? { kind: 'HOLD' }
          : { kind: 'HOLD', face: order.face };
    }
  }
  if (!moving && target) {
    turnToward(unit, Math.atan2(target.y - unit.y, target.x - unit.x), dt);
  } else if (!moving && contact) {
    turnToward(unit, Math.atan2(contact.y - unit.y, contact.x - unit.x), dt);
  } else if (!moving && order.face !== undefined) {
    turnToward(unit, order.face, dt);
  }

  // Men tire as they march and fight, and recover when they stand easy.
  const tiring = tiringFactor(unit.stats);
  if (contact) unit.energy -= 0.42 * tiring * dt;
  else if (moving) unit.energy -= (unit.charge > 0 ? 0.5 : 0.1) * tiring * dt;
  else unit.energy += (0.5 + 0.5 * (unit.stats.health / 100)) * dt;
  unit.energy = clamp(unit.energy, 5, 100);
  unit.x = clamp(unit.x, -120, FIELD_WIDTH + 120);
  unit.y = clamp(unit.y, 10, FIELD_HEIGHT - 10);
}

function separate(state: BattleState): void {
  const live = state.units.filter((unit) => unit.state !== 'GONE');
  for (let i = 0; i < live.length; i += 1) {
    const a = live[i]!;
    for (let j = i + 1; j < live.length; j += 1) {
      const b = live[j]!;
      const minDistance = unitRadius(a) + unitRadius(b);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d >= minDistance || d < 0.001) continue;
      const overlap = (minDistance - d) * (a.side === b.side ? 0.5 : 0.3);
      const nx = dx / d;
      const ny = dy / d;
      a.x -= nx * overlap * 0.5;
      a.y -= ny * overlap * 0.5;
      b.x += nx * overlap * 0.5;
      b.y += ny * overlap * 0.5;
    }
  }
}

function kingFalls(
  state: BattleState,
  king: BattleUnit,
  cause: 'SLAIN' | 'FLED',
): void {
  const name = state.forces[king.side][king.forceIndex]?.name ?? 'The';
  const lead = king.forceIndex === 0;
  pushLog(
    state,
    cause === 'SLAIN'
      ? `The king of ${name} has fallen!`
      : `The king of ${name} flees the field!`,
  );
  for (const other of state.units) {
    if (other.state !== 'ACTIVE' || other.id === king.id) continue;
    if (other.side === king.side && other.forceIndex === king.forceIndex) {
      other.morale -= cause === 'SLAIN' ? 32 : 22;
    } else if (other.side !== king.side) {
      other.morale = Math.min(100, other.morale + 8);
    }
  }
  if (lead && cause === 'SLAIN' && !state.result) {
    for (const other of state.units) {
      if (other.side === king.side && other.state === 'ACTIVE') {
        other.state = 'ROUTING';
      }
    }
    state.result = {
      winner: king.side === 'A' ? 'B' : 'A',
      reason: 'KING_SLAIN',
      time: state.time,
    };
  }
}

function updateMorale(state: BattleState, dt: number): void {
  const foes: Record<SideId, BattleUnit[]> = {
    A: activeEnemies(state, 'A'),
    B: activeEnemies(state, 'B'),
  };
  const kings = state.units.filter(
    (unit) => unit.type === 'KING' && unit.state === 'ACTIVE',
  );
  for (const unit of state.units) {
    if (unit.state !== 'ACTIVE') continue;
    const enemies = foes[unit.side];
    const safe =
      state.time - unit.lastHit > 4 &&
      !enemies.some(
        (enemy) => enemy.state === 'ACTIVE' && distance(unit, enemy) < 140,
      );
    if (safe) {
      unit.morale = Math.min(
        unit.baseMorale,
        unit.morale + (0.7 + 0.65 * (unit.stats.health / 100)) * dt,
      );
    }
    // Soldiers fight harder in sight of their king.
    if (
      unit.type !== 'KING' &&
      kings.some(
        (king) =>
          king.state === 'ACTIVE' &&
          king.side === unit.side &&
          king.forceIndex === unit.forceIndex &&
          distance(king, unit) < 220,
      )
    ) {
      unit.morale = Math.min(unit.baseMorale + 5, unit.morale + 0.7 * dt);
    }
    unit.morale = clamp(unit.morale, 0, 100);

    const dead =
      unit.type === 'CANNON'
        ? unit.count <= 0.05
        : unit.count <= Math.max(3, unit.maxCount * 0.04);
    if (dead) {
      unit.state = 'GONE';
      unit.goneReason = 'DEAD';
      unit.killed += unit.count;
      unit.count = 0;
      if (unit.type === 'KING') kingFalls(state, unit, 'SLAIN');
      continue;
    }
    if (unit.morale <= (unit.type === 'KING' ? 9 : ROUT_MORALE)) {
      unit.state = 'ROUTING';
      unit.order = { kind: 'NONE' };
      if (unit.type === 'KING') {
        kingFalls(state, unit, 'FLED');
        continue;
      }
      for (const other of state.units) {
        if (other.state !== 'ACTIVE' || other.id === unit.id) continue;
        if (distance(unit, other) > 230) continue;
        if (other.side === unit.side) other.morale -= 7;
        else other.morale = Math.min(100, other.morale + 3);
      }
      pushLog(
        state,
        `${unit.type === 'CANNON' ? 'A battery' : 'A block of ' + Math.round(unit.count / 100) / 10 + 'k'} breaks and flees.`,
      );
    }
  }
}

function moveRouters(state: BattleState, dt: number): void {
  for (const unit of state.units) {
    if (unit.state !== 'ROUTING') continue;
    const away = unit.side === 'A' ? -1 : 1;
    unit.x += away * SPEED[unit.type] * 1.25 * dt;
    unit.heading = away === 1 ? 0 : Math.PI;
    if (unit.x < -60 || unit.x > FIELD_WIDTH + 60) {
      unit.state = 'GONE';
      unit.goneReason = 'FLED';
    }
  }
}

function checkEnd(state: BattleState): void {
  if (state.result) return;
  const strength = (
    side: SideId,
  ): { fighting: number; ratio: number; hasMelee: boolean } => {
    const own = state.units.filter(
      (unit) => unit.side === side && unit.state === 'ACTIVE',
    );
    const fighting = own.reduce((sum, unit) => sum + unit.count, 0);
    // Cannons alone cannot win a battle, so they do not count as an army.
    const menFighting = own
      .filter((unit) => unit.type !== 'CANNON')
      .reduce((sum, unit) => sum + unit.count, 0);
    return {
      fighting,
      ratio: state.startMen[side] > 0 ? menFighting / state.startMen[side] : 0,
      hasMelee: own.some((unit) => unit.type !== 'CANNON'),
    };
  };
  const a = strength('A');
  const b = strength('B');
  const aBroken = a.ratio < BROKEN_RATIO || !a.hasMelee;
  const bBroken = b.ratio < BROKEN_RATIO || !b.hasMelee;
  if (aBroken || bBroken) {
    const winner: SideId | 'DRAW' =
      aBroken && bBroken
        ? a.ratio === b.ratio
          ? 'DRAW'
          : a.ratio > b.ratio
            ? 'A'
            : 'B'
        : aBroken
          ? 'B'
          : 'A';
    const loser = winner === 'A' ? 'B' : 'A';
    const withdrew = winner !== 'DRAW' && state.stance[loser] === 'RETREAT';
    state.result = {
      winner,
      reason:
        winner === 'DRAW'
          ? 'ANNIHILATION'
          : withdrew
            ? 'WITHDRAWAL'
            : (winner === 'A' ? b : a).fighting === 0
              ? 'ANNIHILATION'
              : 'ROUT',
      time: state.time,
    };
    pushLog(
      state,
      winner === 'DRAW'
        ? 'Both armies are shattered.'
        : `The ${loser === 'A' ? 'attackers' : 'defenders'} are broken.`,
    );
    return;
  }
  if (state.time >= MAX_BATTLE_SECONDS) {
    const close = Math.abs(a.ratio - b.ratio) < 0.1;
    state.result = {
      winner: close ? 'DRAW' : a.ratio > b.ratio ? 'A' : 'B',
      reason: 'EXHAUSTION',
      time: state.time,
    };
    pushLog(state, 'Night falls on an exhausted field.');
  }
}

// ----------------------------------------------------------------------- AI

function aiThink(state: BattleState, side: SideId): void {
  const own = state.units.filter(
    (unit) => unit.side === side && unit.state === 'ACTIVE',
  );
  const enemies = activeEnemies(state, side);
  if (own.length === 0 || enemies.length === 0) return;

  const ownMen = own.reduce((sum, unit) => sum + unit.count, 0);
  const enemyMen = enemies.reduce((sum, unit) => sum + unit.count, 0);
  const ownCannons = own
    .filter((unit) => unit.type === 'CANNON')
    .reduce((s, u) => s + u.count, 0);
  const enemyCannons = enemies
    .filter((unit) => unit.type === 'CANNON')
    .reduce((s, u) => s + u.count, 0);

  const closest = Math.min(
    ...own
      .filter((u) => u.type !== 'CANNON')
      .map((u) =>
        nearest(u, enemies) ? distance(u, nearest(u, enemies)!) : Infinity,
      ),
  );

  // A side that is losing badly falls back; a defender waits for the attack
  // unless its guns can reach the enemy or it outnumbers them.
  let stance: Stance = 'ADVANCE';
  if (
    ownMen < state.startMen[side] * 0.55 &&
    ownMen < enemyMen * 0.5 &&
    ownCannons <= enemyCannons
  )
    stance = 'RETREAT';
  else if (
    side === 'B' &&
    closest > 330 &&
    (ownCannons > enemyCannons * 1.25 + 1 || ownMen < enemyMen * 0.7)
  )
    stance = 'HOLD';
  if (state.stance[side] !== stance) {
    state.stance[side] = stance;
    for (const unit of own) {
      if (
        unit.type !== 'CAVALRY' &&
        unit.order.kind !== 'GUARD' &&
        unit.order.kind !== 'ESCORT'
      ) {
        unit.order = { kind: 'NONE' };
      }
    }
    if (stance === 'ADVANCE')
      pushLog(
        state,
        `The ${side === 'A' ? 'attackers' : 'defenders'} advance.`,
      );
  }

  // Protect the king: pull him back and rally guards when the enemy nears.
  for (const king of own.filter((unit) => unit.type === 'KING')) {
    const danger = enemies.some((enemy) => distance(king, enemy) < 300);
    if (danger) {
      king.order = {
        kind: 'MOVE',
        x: side === 'A' ? 25 : FIELD_WIDTH - 25,
        y: king.y,
      };
      const guards = own.filter(
        (unit) =>
          unit.forceIndex === king.forceIndex &&
          unit.type === 'INFANTRY' &&
          unit.order.kind === 'GUARD' &&
          unit.order.targetId === king.id,
      ).length;
      if (guards < 3) {
        own
          .filter(
            (unit) =>
              unit.forceIndex === king.forceIndex &&
              unit.type === 'INFANTRY' &&
              unit.order.kind === 'NONE',
          )
          .sort((a, b) => distance(a, king) - distance(b, king))
          .slice(0, 3 - guards)
          .forEach((unit) => {
            unit.order = { kind: 'GUARD', targetId: king.id };
          });
      }
    } else if (king.order.kind !== 'NONE') {
      king.order = { kind: 'NONE' };
    }
  }

  // Foot soldiers close up against horsemen and spread out under cannon fire.
  const enemyHorse = enemies.filter((enemy) => enemy.type === 'CAVALRY');
  for (const foot of own.filter((unit) => unit.type === 'INFANTRY')) {
    const closestFoe = nearest(foot, enemies);
    const gap = closestFoe ? distance(foot, closestFoe) : Infinity;
    const horse = nearest(foot, enemyHorse);
    foot.formation =
      horse && distance(foot, horse) < 130 && closestFoe === horse
        ? 'SQUARE'
        : enemyCannons > 0 && gap > 260 && gap < CANNON_RANGE + 80
          ? 'LOOSE'
          : 'LINE';
  }

  // Cavalry hunts guns and archers, sweeping round the flank when it can.
  const softTargets = enemies.filter(
    (enemy) => enemy.type === 'CANNON' || enemy.type === 'ARCHERS',
  );
  for (const rider of own.filter((unit) => unit.type === 'CAVALRY')) {
    if (stance === 'RETREAT') {
      rider.order = { kind: 'NONE' };
      continue;
    }
    const current = rider.order;
    const valid =
      current.kind === 'FLANK' &&
      (current.phase === 0 ||
        enemies.some((enemy) => enemy.id === current.targetId));
    if (valid) continue;
    const prey = nearest(rider, softTargets);
    if (prey) {
      rider.order =
        stance === 'ADVANCE' ||
        (stance === 'HOLD' && distance(rider, prey) < 520)
          ? {
              kind: 'FLANK',
              edge: rider.y < FIELD_HEIGHT / 2 ? 'TOP' : 'BOTTOM',
              phase: 0,
              targetId: prey.id,
            }
          : { kind: 'NONE' };
      if (rider.order.kind === 'FLANK') delete rider.order.targetId;
    } else if (rider.order.kind === 'FLANK') {
      rider.order = { kind: 'NONE' };
    }
  }
}

// ---------------------------------------------------------------- main step

export function stepBattle(state: BattleState, dt: number): void {
  if (state.result) {
    moveRouters(state, dt);
    state.time += dt;
    state.fx = state.fx.filter((fx) => fx.born + fx.ttl > state.time);
    return;
  }
  state.time += dt;

  for (const side of ['A', 'B'] as const) {
    if (state.ai[side] && state.time >= state.nextAi[side]) {
      aiThink(state, side);
      state.nextAi[side] = state.time + AI_INTERVAL;
    }
  }

  const byEnemy: Record<SideId, BattleUnit[]> = {
    A: activeEnemies(state, 'A'),
    B: activeEnemies(state, 'B'),
  };
  for (const unit of state.units) {
    if (unit.state !== 'ACTIVE') continue;
    stepUnit(state, unit, byEnemy[unit.side], dt);
  }
  landShots(state);
  separate(state);
  updateMorale(state, dt);
  moveRouters(state, dt);
  checkEnd(state);
  state.fx = state.fx.filter((fx) => fx.born + fx.ttl > state.time);
}

// ------------------------------------------------------------------ results

export interface ForceOutcome {
  side: SideId;
  forceIndex: number;
  empireId: string;
  name: string;
  startMen: number;
  deadMen: number;
  /** Men who broke and fled the field (alive, scattered). */
  fledMen: number;
  aliveMen: number;
  startCannons: number;
  lostCannons: number;
  /** What became of the empire's king. */
  kingFate: 'ALIVE' | 'SLAIN' | 'FLED' | 'ABSENT';
}

export function forceOutcomes(state: BattleState): ForceOutcome[] {
  const outcomes: ForceOutcome[] = [];
  for (const side of ['A', 'B'] as const) {
    state.forces[side].forEach((force, forceIndex) => {
      const units = state.units.filter(
        (unit) => unit.side === side && unit.forceIndex === forceIndex,
      );
      const men = units.filter((unit) => unit.type !== 'CANNON');
      const cannons = units.filter((unit) => unit.type === 'CANNON');
      const startMen = men.reduce((sum, unit) => sum + unit.maxCount, 0);
      const deadMen = Math.round(
        men.reduce((sum, unit) => sum + unit.killed, 0),
      );
      const fledMen = Math.round(
        men
          .filter(
            (unit) => unit.state === 'ROUTING' || unit.goneReason === 'FLED',
          )
          .reduce((sum, unit) => sum + unit.count, 0),
      );
      const aliveMen = Math.max(0, startMen - deadMen - fledMen);
      const startCannons = cannons.reduce(
        (sum, unit) => sum + unit.maxCount,
        0,
      );
      const keptCannons = Math.round(
        cannons
          .filter((unit) => unit.state === 'ACTIVE')
          .reduce((sum, unit) => sum + unit.count, 0),
      );
      const king = units.find((unit) => unit.type === 'KING');
      const kingFate: ForceOutcome['kingFate'] = !king
        ? 'ABSENT'
        : king.goneReason === 'DEAD'
          ? 'SLAIN'
          : king.state === 'ACTIVE'
            ? 'ALIVE'
            : 'FLED';
      outcomes.push({
        side,
        forceIndex,
        empireId: force.empireId,
        name: force.name,
        startMen,
        deadMen,
        fledMen,
        aliveMen,
        startCannons,
        lostCannons: Math.max(0, startCannons - keptCannons),
        kingFate,
      });
    });
  }
  return outcomes;
}

export function sideSummary(
  state: BattleState,
  side: SideId,
): {
  startMen: number;
  activeMen: number;
  routedMen: number;
  cannons: number;
  averageMorale: number;
  averageEnergy: number;
  kingsAlive: number;
  kingsTotal: number;
} {
  const units = state.units.filter((unit) => unit.side === side);
  const active = units.filter((unit) => unit.state === 'ACTIVE');
  const men = (list: BattleUnit[]): number =>
    list
      .filter((unit) => unit.type !== 'CANNON')
      .reduce((sum, unit) => sum + unit.count, 0);
  const weighted = active.reduce((sum, unit) => sum + unit.count, 0) || 1;
  return {
    startMen: state.startMen[side],
    activeMen: Math.round(men(active)),
    routedMen: Math.round(
      men(units.filter((unit) => unit.state === 'ROUTING')),
    ),
    cannons: Math.round(
      active
        .filter((unit) => unit.type === 'CANNON')
        .reduce((sum, unit) => sum + unit.count, 0),
    ),
    kingsTotal: units.filter((unit) => unit.type === 'KING').length,
    kingsAlive: active.filter((unit) => unit.type === 'KING').length,
    averageEnergy: Math.round(
      active.reduce((sum, unit) => sum + unit.energy * unit.count, 0) /
        weighted,
    ),
    averageMorale: Math.round(
      active.reduce((sum, unit) => sum + unit.morale * unit.count, 0) /
        weighted,
    ),
  };
}

/**
 * Fights the whole battle with the AI commanding both armies and returns the
 * finished state: the "no scene, just the result" way to settle a war.
 */
export function autoResolveBattle(setup: BattleSetup): BattleState {
  const state = createBattle(setup);
  state.ai.A = true;
  state.ai.B = true;
  for (let step = 0; step < 30000 && !state.result; step += 1) {
    stepBattle(state, 0.1);
  }
  return state;
}
