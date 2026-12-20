/**
 * Open-field battle between coalitions, played in real time. Armies are
 * blocks of men (and batteries of cannons) on a top-down field; the player
 * gives orders, an AI plays the other side, and the result feeds back into
 * the empires' economies. Deterministic for a given seed and sequence of
 * orders.
 */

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

export const FIELD_WIDTH = 1600;
export const FIELD_HEIGHT = 900;
const MAX_BATTLE_SECONDS = 1500;
const ROUT_MORALE = 18;
const BROKEN_RATIO = 0.33;
const ARCHER_RANGE = 230;
const CANNON_RANGE = 600;
const CANNON_RELOAD = 7;
const CANNON_AMMO = 26;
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
  /** Whether the empire's king rides to war (default true). */
  king?: boolean;
  /** Added to the army's morale at the start (e.g. after a naval bombardment). */
  moraleBonus?: number;
}

export interface BattleSetup {
  attackers: readonly ForceSpec[];
  defenders: readonly ForceSpec[];
  seed: string;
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
  state: UnitState;
  goneReason: 'DEAD' | 'FLED' | null;
  order: UnitOrder;
  cooldown: number;
  ammo: number;
  charge: number;
  killed: number;
  lastHit: number;
  engagedWith: number | null;
}

export interface BattleFx {
  kind: 'shot' | 'arrow' | 'impact' | 'smoke' | 'clash';
  x: number;
  y: number;
  x2: number;
  y2: number;
  born: number;
  ttl: number;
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
  fx: BattleFx[];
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

const conditionFactor = (condition: number): number =>
  0.55 + 0.55 * (condition / 100);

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

  const rows: Record<string, Pending[]> = {
    front: [],
    second: [],
    archers: [],
    cavalry: [],
    cannons: [],
  };
  const blocksOf = (totalMen: number): number[] => {
    if (totalMen < 100) return [];
    const blocks = Math.max(1, Math.round(totalMen / blockSize));
    return Array.from({ length: blocks }, () => Math.round(totalMen / blocks));
  };

  forces.forEach((force, forceIndex) => {
    const men = Math.max(500, Math.round(force.soldiers * 1000));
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
    const morale0 = clamp(
      45 + 0.5 * force.condition + (force.moraleBonus ?? 0),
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
      state: 'ACTIVE',
      goneReason: null,
      order: { kind: 'NONE' },
      cooldown: 2 + nextRandom(state) * 4,
      ammo: type === 'CANNON' ? CANNON_AMMO : 0,
      charge: 0,
      killed: 0,
      lastHit: -100,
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
    add('KING', { forceIndex, count: 1200 }, kx, ky);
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
    fx: [],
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
  const scaled = target.type === 'CANNON' ? killedRaw / 150 : killedRaw;
  const killed = Math.min(target.count, Math.max(0, scaled));
  if (killed <= 0) return 0;
  target.count -= killed;
  target.killed += killed;
  target.lastHit = state.time;
  target.morale -= (killed / target.maxCount) * 55 * moraleScale;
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
    conditionFactor(attacker.condition) *
    (0.85 + 0.3 * nextRandom(state));
  let moraleScale = 1;

  const bearing = Math.atan2(attacker.y - target.y, attacker.x - target.x);
  const flanked = Math.abs(angleDiff(bearing, target.heading)) > 1.8;
  if (flanked) {
    power *= 1.8;
    moraleScale = 2;
  }
  if (attacker.type === 'CAVALRY' && attacker.charge > 0) {
    power *= target.type === 'INFANTRY' ? 1.6 : 2.2;
    moraleScale += 0.6;
  } else if (attacker.type === 'CAVALRY' && target.type === 'INFANTRY') {
    power *= 0.8;
  }
  if (target.type === 'CANNON') power *= 1.6;
  if (target.type === 'ARCHERS') power *= 1.25;

  inflict(state, target, power * dt, moraleScale);
  attacker.morale = Math.min(
    attacker.baseMorale + 10,
    attacker.morale + dt * 0.6,
  );
  if (state.fx.length < 260 && nextRandom(state) < 0.08) {
    state.fx.push({
      kind: 'clash',
      x: (attacker.x + target.x) / 2,
      y: (attacker.y + target.y) / 2,
      x2: 0,
      y2: 0,
      born: state.time,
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
  inflict(
    state,
    target,
    archer.count *
      0.0042 *
      conditionFactor(archer.condition) *
      accuracy *
      dt *
      (0.8 + 0.4 * nextRandom(state)),
    0.8,
  );
  if (nextRandom(state) < 0.05) {
    state.fx.push({
      kind: 'arrow',
      x: archer.x,
      y: archer.y,
      x2: target.x + (nextRandom(state) - 0.5) * 30,
      y2: target.y + (nextRandom(state) - 0.5) * 30,
      born: state.time,
      ttl: 0.5,
    });
  }
}

function fireCannons(
  state: BattleState,
  battery: BattleUnit,
  target: BattleUnit,
): void {
  const d = distance(battery, target);
  const accuracy = d < 350 ? 1 : 0.75;
  let kills =
    battery.count *
    (12 + 14 * nextRandom(state)) *
    accuracy *
    conditionFactor(battery.condition);
  if (target.type === 'CANNON') kills *= 0.4;
  if (target.type === 'CAVALRY') kills *= 0.8;
  inflict(state, target, kills, 0.5);
  target.morale -= 3 + Math.min(7, battery.count * 0.4);
  battery.cooldown = CANNON_RELOAD * (0.9 + 0.2 * nextRandom(state));
  battery.ammo -= 1;
  const jitterX = (nextRandom(state) - 0.5) * 24;
  const jitterY = (nextRandom(state) - 0.5) * 24;
  state.fx.push(
    {
      kind: 'smoke',
      x: battery.x,
      y: battery.y,
      x2: 0,
      y2: 0,
      born: state.time,
      ttl: 2.2,
    },
    {
      kind: 'shot',
      x: battery.x,
      y: battery.y,
      x2: target.x + jitterX,
      y2: target.y + jitterY,
      born: state.time,
      ttl: 0.55,
    },
    {
      kind: 'impact',
      x: target.x + jitterX,
      y: target.y + jitterY,
      x2: 0,
      y2: 0,
      born: state.time + 0.5,
      ttl: 1.2,
    },
  );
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
    (0.7 + 0.3 * (unit.condition / 100)) *
    (unit.morale < 35 ? 0.85 : 1);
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
    if (
      unit.type === 'CAVALRY' &&
      unit.charge === 0 &&
      contact.state === 'ACTIVE'
    ) {
      // charge bonus lasts only for the first clash
    }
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
      }
    }
  }
  if (!moving && target) {
    turnToward(unit, Math.atan2(target.y - unit.y, target.x - unit.x), dt);
  } else if (!moving && contact) {
    turnToward(unit, Math.atan2(contact.y - unit.y, contact.x - unit.x), dt);
  }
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
  for (const unit of state.units) {
    if (unit.state !== 'ACTIVE') continue;
    const enemies = activeEnemies(state, unit.side);
    const safe =
      state.time - unit.lastHit > 4 &&
      !enemies.some((enemy) => distance(unit, enemy) < 140);
    if (safe) unit.morale = Math.min(unit.baseMorale, unit.morale + 1.2 * dt);
    // Soldiers fight harder in sight of their king.
    if (
      unit.type !== 'KING' &&
      state.units.some(
        (king) =>
          king.type === 'KING' &&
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
    (ownCannons > enemyCannons || ownMen < enemyMen * 0.7)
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
    } else if (king.order.kind === 'MOVE') {
      king.order = { kind: 'NONE' };
    }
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
