import { findCastle, type Castle } from '../castles.js';
import {
  applyFieldBattle,
  assaultChance,
  chooseAttackerAction,
  chooseDefenderAction,
  createSiege,
  escalade,
  playRound,
  type AttackerAction,
  type DefenderAction,
  type SiegeRoundReport,
  type SiegeState,
} from '../siege.js';
import { winChance } from '../army.js';
import { gunScaleFor, judgeArmy, reserveStrength } from './forces.js';
import { findRoute, travelDays } from './routes.js';
import { WORLD_RULES } from './rules.js';
import {
  armyCannons,
  armySoldiers,
  ask,
  clamp,
  done,
  emptyStores,
  isFriendlyGround,
  isWinter,
  landChanged,
  moveStore,
  moveTroops,
  newId,
  record,
  refuse,
  roll,
  type ActiveSiege,
  type BattleReport,
  type FieldArmy,
  type ForceReport,
  type GameState,
  type Contingent,
  type Outcome,
  type Realm,
  type Stronghold,
  type War,
} from './state.js';
import {
  approaches,
  begin,
  checkFallen,
  describeSpoils,
  fileReport,
  looseArmy,
  removeArmy,
  stage,
} from './war.js';

/**
 * Sieges run on the same clock as the rest of the world, one week at a time,
 * whether the player watches in 3D or only reads the news. Men, guns, food and
 * powder are read from the real army and castle before each week and written
 * back after it.
 */

const WEEK = 7;
const WEEKS_PER_MONTH = WORLD_RULES.daysPerMonth / WEEK;

const castleOf = (castle: Stronghold): Castle =>
  findCastle(castle.id) ?? {
    id: castle.id,
    name: castle.name,
    position: castle.position,
    tier: castle.tier,
    foundedYear: castle.foundedYear,
    abandonedYear: null,
    region: castle.region,
    defense: castle.defense,
  };

const weeksOfFood = (food: number, men: number): number =>
  food / Math.max(1, (men * WORLD_RULES.fieldRation) / WEEKS_PER_MONTH);

/**
 * Soldiers of the capital who could be brought into a besieged castle, and the
 * weeks they would need. The player's reserve only marches if he says so.
 */
export function reliefFor(
  state: GameState,
  castle: Stronghold,
): { soldiers: number; weeks: number } {
  const owner = state.realms[castle.ownerId]!;
  const siege = state.sieges[castle.id];
  const asked =
    owner.id !== state.playerId || !!siege?.callReserve || !!siege?.commanded;
  const room = WORLD_RULES.castleRoom[castle.tier] - castle.garrison.soldiers;
  const soldiers = Math.max(
    0,
    Math.floor(Math.min(owner.reserve.soldiers * 0.4, room)),
  );
  if (!owner.capitalId || !asked || soldiers < 1) {
    return { soldiers: 0, weeks: 3 };
  }
  const route = findRoute(state, owner.id, owner.capitalId, castle.provinceId, {
    lastStepOpen: true,
  });
  if (!route) return { soldiers: 0, weeks: 3 };
  const days = travelDays(route, soldiers, 0, 'STEADY', isWinter(state.day));
  return { soldiers, weeks: Math.max(2, Math.ceil(days / WEEK) + 1) };
}

export function openSiege(
  state: GameState,
  army: FieldArmy,
  castle: Stronghold,
  war: War,
): ActiveSiege | null {
  if (state.sieges[castle.id]) return null;
  const judged = judgeArmy(state, army);
  const soldiers = armySoldiers(army);
  const relief = reliefFor(state, castle);
  const engine = createSiege({
    castle: castleOf(castle),
    year: WORLD_RULES.startYear + Math.floor(state.day / 360),
    seed: `${state.seed}|${castle.id}|${state.day}`,
    gunScale: gunScaleFor(armyCannons(army)),
    forces: army.contingents.map((part) => ({
      empireId: part.realmId,
      name: state.realms[part.realmId]!.name,
      color: state.realms[part.realmId]!.color,
      soldiers: part.soldiers / 1000,
      cannons: part.cannons,
      condition: judged.condition,
      morale: judged.stats.morale,
      supply: weeksOfFood(army.food, soldiers),
    })),
    garrison: {
      men: castle.garrison.soldiers,
      cannons: castle.garrison.cannons,
      foodWeeks: weeksOfFood(castle.store.food, castle.garrison.soldiers),
      wall: castle.wall,
      relief: relief.soldiers,
      room: WORLD_RULES.castleRoom[castle.tier],
      powder: castle.store.powder,
    },
  });
  engine.reliefWeeks = relief.weeks;
  // The season of the siege is the season of the world.
  engine.startSeason = Math.floor(((state.day / 30 + 10) % 12) / 3) % 4;
  engine.ammo = 0;
  const siege: ActiveSiege = {
    castleId: castle.id,
    armyId: army.id,
    warId: war.id,
    startDay: state.day,
    nextDay: state.day + WEEK,
    engine,
    standingOrder: 'STAFF',
    lastNotes: [],
  };
  loadGuns(army, engine, 100);
  state.sieges[castle.id] = siege;
  army.status = 'SIEGE';
  army.mission = null;
  const text = `${state.realms[army.realmId]!.name} lays siege to ${castle.name}.`;
  stage(state, war, 'SIEGE_BEGAN', army.realmId, castle.name, text);
  record(state, 'war', text, [army.realmId, castle.ownerId], castle.provinceId);
  // The player always hears of a siege, and can go there from the message.
  if ([army.realmId, castle.ownerId].includes(state.playerId)) {
    ask(state, { kind: 'SIEGE', castleId: castle.id });
  }
  return siege;
}

/** Fills the batteries from the army's powder wagons, never beyond them. */
function loadGuns(army: FieldArmy, engine: SiegeState, wanted: number): void {
  const perPoint =
    (Math.max(1, engine.cannons) * WORLD_RULES.powderPerSiegeLoad) / 100;
  const gain = clamp(wanted - engine.ammo, 0, 100);
  const possible = Math.min(gain, army.powder / perPoint);
  engine.ammo += possible;
  army.powder = Math.max(0, army.powder - possible * perPoint);
}

/** Brings the siege up to date with the real army and castle. */
export function refreshSiege(state: GameState, siege: ActiveSiege): void {
  const { engine } = siege;
  const army = state.armies[siege.armyId]!;
  const castle = state.castles[siege.castleId]!;
  const men = armySoldiers(army);
  if (men > engine.attackerMen) {
    // Reinforcements have come in since last week.
    engine.attackerStartMen += men - engine.attackerMen;
    engine.attackerMorale = Math.min(100, engine.attackerMorale + 6);
  }
  engine.attackerMen = men;
  engine.cannons = armyCannons(army);
  engine.supply = weeksOfFood(army.food, men);
  engine.forces = army.contingents.map((part) => ({
    empireId: part.realmId,
    name: state.realms[part.realmId]!.name,
    color: state.realms[part.realmId]!.color,
    soldiers: part.soldiers / 1000,
    cannons: part.cannons,
    condition: engine.attackerCondition,
    supply: engine.supply,
  }));
  while (engine.forceStartMen.length < engine.forces.length) {
    engine.forceStartMen.push(
      engine.forces[engine.forceStartMen.length]!.soldiers * 1000,
    );
  }
  const inside = castle.garrison.soldiers;
  if (inside > engine.garrisonMen) {
    // Survivors of the city slipped in before the ring was closed.
    engine.garrisonStartMen += inside - engine.garrisonMen;
  }
  engine.gunScale = gunScaleFor(engine.cannons);
  engine.garrisonMen = inside;
  engine.garrisonCannons = castle.garrison.cannons;
  engine.garrisonPowder = castle.store.powder;
  engine.room = WORLD_RULES.castleRoom[castle.tier];
  // An empty cellar can only get emptier in the engine's own account.
  if (castle.store.food > 0 || engine.garrisonFood > 0) {
    engine.garrisonFood = weeksOfFood(castle.store.food, inside);
  }
  const relief = reliefFor(state, castle);
  engine.reliefPool = relief.soldiers;
  engine.reliefWeeks = relief.weeks;
}

/** What happened in the siege becomes true in the world. */
function writeBack(
  state: GameState,
  siege: ActiveSiege,
  before: {
    men: number;
    cannons: number;
    ammo: number;
    relief: number;
    food: number;
    garrison: number;
  },
): void {
  const { engine } = siege;
  const army = state.armies[siege.armyId]!;
  const castle = state.castles[siege.castleId]!;
  const war = state.wars[siege.warId]!;
  const dead = Math.max(0, Math.round(before.men - engine.attackerMen));
  let left = dead;
  army.contingents.forEach((part, index) => {
    const share =
      index === army.contingents.length - 1
        ? left
        : Math.round((dead * part.soldiers) / Math.max(1, before.men));
    const loss = Math.min(part.soldiers, share);
    part.soldiers -= loss;
    left -= loss;
    war.losses[part.realmId] = (war.losses[part.realmId] ?? 0) + loss;
  });
  army.equipment = Math.max(0, army.equipment - dead * 0.6);
  let guns = Math.max(0, before.cannons - engine.cannons);
  for (const part of army.contingents) {
    const loss = Math.min(part.cannons, guns);
    part.cannons -= loss;
    guns -= loss;
  }
  // Powder brought up during the week has to come out of the wagons.
  if (engine.ammo > before.ammo) {
    const wanted = engine.ammo;
    engine.ammo = before.ammo;
    loadGuns(army, engine, wanted);
  }
  const relief = engine.reliefUsed - before.relief;
  if (relief > 0) {
    const owner = state.realms[castle.ownerId]!;
    owner.reserve.soldiers = Math.max(0, owner.reserve.soldiers - relief);
  }
  const lost = Math.max(
    0,
    castle.garrison.soldiers + relief - engine.garrisonMen,
  );
  war.losses[castle.ownerId] = (war.losses[castle.ownerId] ?? 0) + lost;
  castle.garrison.soldiers = Math.max(0, Math.round(engine.garrisonMen));
  // What was eaten leaves the cellar; what a raid brings in is taken from the
  // besiegers' wagons.
  const eaters = Math.max(1, (castle.garrison.soldiers + before.garrison) / 2);
  const eaten =
    ((before.food - engine.garrisonFood) * eaters * WORLD_RULES.fieldRation) /
    WEEKS_PER_MONTH;
  if (eaten >= 0) castle.store.food = Math.max(0, castle.store.food - eaten);
  else {
    const taken = Math.min(army.food, -eaten);
    army.food -= taken;
    castle.store.food += taken;
  }
  castle.store.powder = Math.min(
    castle.store.powder,
    engine.garrisonPowder ?? castle.store.powder,
  );
  castle.wall = clamp(engine.wall, 0, 100);
  army.morale = clamp(
    army.morale + (engine.attackerMorale - army.morale) * 0.3,
    5,
    100,
  );
  army.health = clamp(
    army.health + (engine.attackerCondition - army.health) * 0.2,
    5,
    96,
  );
}

/** Plays one week with these orders and writes the result into the world. */
export function playSiegeWeek(
  state: GameState,
  castleId: string,
  attacker: AttackerAction,
  defender: DefenderAction,
): SiegeRoundReport | null {
  const siege = state.sieges[castleId];
  if (!siege || siege.engine.outcome) return null;
  refreshSiege(state, siege);
  const { engine } = siege;
  const before = {
    men: engine.attackerMen,
    cannons: engine.cannons,
    ammo: engine.ammo,
    relief: engine.reliefUsed,
    food: engine.garrisonFood,
    garrison: engine.garrisonMen,
  };
  const report = playRound(engine, attacker, defender);
  writeBack(state, siege, before);
  siege.lastNotes = report.notes;
  siege.nextDay = state.day + WEEK;
  return report;
}

/** The result of an open battle before the walls, fought or worked out. */
export function settleFieldBattle(
  state: GameState,
  castleId: string,
  result: Parameters<typeof applyFieldBattle>[1],
): void {
  const siege = state.sieges[castleId];
  if (!siege || siege.engine.outcome) return;
  refreshSiege(state, siege);
  const { engine } = siege;
  const before = {
    men: engine.attackerMen,
    cannons: engine.cannons,
    ammo: engine.ammo,
    relief: engine.reliefUsed,
    food: engine.garrisonFood,
    garrison: engine.garrisonMen,
  };
  applyFieldBattle(engine, result);
  writeBack(state, siege, before);
}

/** What the besieging staff would order this week. */
export function besiegerOrder(
  state: GameState,
  castleId: string,
  defender: DefenderAction,
): AttackerAction {
  const siege = state.sieges[castleId]!;
  const { engine } = siege;
  const army = state.armies[siege.armyId]!;
  const own = army.realmId === state.playerId;
  if (defender === 'WHITE_FLAG') return 'ACCEPT_PEACE';
  let attacker: AttackerAction =
    siege.standingOrder === 'STAFF'
      ? assaultChance(engine) > 0.88
        ? 'STORM'
        : chooseAttackerAction(engine, defender)
      : siege.standingOrder;
  // The staff never risks the player's army in the open without him.
  if (attacker === 'ACCEPT_BATTLE' && own) attacker = 'BLOCKADE';
  if (attacker === 'WITHDRAW' && own && engine.supply > 0) {
    attacker = 'BLOCKADE';
  }
  if (attacker === 'BOMBARD' && (engine.cannons < 1 || engine.ammo < 4)) {
    attacker = army.powder > 20 && engine.cannons > 0 ? 'HOLD' : 'BLOCKADE';
  }
  return attacker;
}

/** Chance that a storm would carry the walls right now. */
export function stormChance(state: GameState, castleId: string): number {
  const siege = state.sieges[castleId];
  if (!siege) return 0;
  refreshSiege(state, siege);
  return assaultChance(siege.engine);
}

/** Before a siege: how the army compares with the garrison behind its wall. */
export function siegeOutlook(
  state: GameState,
  castleId: string,
  soldiers: number,
): { ratio: number; needed: number; text: string } {
  const castle = state.castles[castleId]!;
  const needed =
    castle.garrison.soldiers *
    (castle.defense / 5) *
    (0.3 + castle.wall / 60) *
    escalade(castle.wall) *
    1.15;
  const ratio = soldiers / Math.max(1, needed);
  return {
    ratio,
    needed: Math.round(needed / 100) * 100,
    text:
      ratio >= 1.4
        ? 'Strong enough to storm the walls at once.'
        : ratio >= 0.7
          ? 'Strong enough once cannons have opened a breach.'
          : ratio >= 0.35
            ? 'Too few to storm. Expect a long siege to starve it out.'
            : 'Far too few soldiers for this castle.',
  };
}

/** Every siege whose week is over. Called by the clock. */
export function advanceSieges(state: GameState): void {
  for (const siege of Object.values(state.sieges)) {
    if (state.day < siege.nextDay || siege.commanded) continue;
    if (siege.engine.outcome) continue;
    const army = state.armies[siege.armyId];
    if (!army || armySoldiers(army) <= 0) {
      liftSiege(state, siege.castleId, 'The besieging army is no more.');
      continue;
    }
    refreshSiege(state, siege);
    const { engine } = siege;
    const defender = chooseDefenderAction(engine);
    const attacker = besiegerOrder(state, siege.castleId, defender);
    const report = playSiegeWeek(state, siege.castleId, attacker, defender);
    if (report?.fieldBattle) {
      const castle = state.castles[siege.castleId]!;
      const strength = judgeArmy(state, army).strength;
      const enemy = reserveStrength(state, castle.ownerId, castle.garrison);
      const wins = roll(state) < winChance(strength, enemy);
      settleFieldBattle(state, siege.castleId, {
        winner: wins ? 'ATTACKERS' : 'GARRISON',
        attackerDead: armySoldiers(army) * (wins ? 0.12 : 0.3),
        garrisonDead: castle.garrison.soldiers * (wins ? 0.45 : 0.15),
        cannonsLost: 0,
      });
    }
    if (engine.outcome) concludeSiege(state, siege.castleId);
  }
}

/** Reads the outcome of a finished siege and applies it, once. */
export function concludeSiege(
  state: GameState,
  castleId: string,
): BattleReport | null {
  const siege = state.sieges[castleId];
  if (!siege || !siege.engine.outcome) return null;
  const { engine } = siege;
  const castle = state.castles[castleId]!;
  const army = state.armies[siege.armyId];
  const war = state.wars[siege.warId]!;
  const taken = engine.outcome !== 'HELD';
  if (!army) {
    delete state.sieges[castleId];
    return null;
  }
  const attacker = state.realms[army.realmId]!;
  const defender = state.realms[castle.ownerId]!;
  const line = (
    side: 'A' | 'B',
    realmId: string,
    before: number,
    after: number,
    guns: [number, number],
  ): ForceReport => ({
    realmId,
    name: state.realms[realmId]!.name,
    color: state.realms[realmId]!.color,
    side,
    before: Math.round(before),
    killed: Math.max(0, Math.round(before - after)),
    recovered: 0,
    deserted: 0,
    after: Math.round(after),
    cannonsBefore: guns[0],
    cannonsLost: guns[1],
  });
  const report: BattleReport = {
    id: newId(state, 'p'),
    day: state.day,
    kind: 'SIEGE',
    title: `Siege of ${castle.name}`,
    provinceId: castle.provinceId,
    castleId,
    attackerId: attacker.id,
    defenderId: defender.id,
    winnerId: taken ? attacker.id : defender.id,
    forces: [
      line('A', attacker.id, engine.attackerStartMen, armySoldiers(army), [
        armyCannons(army) + engine.cannonsLost,
        engine.cannonsLost,
      ]),
      line(
        'B',
        defender.id,
        engine.garrisonStartMen + engine.reliefUsed,
        castle.garrison.soldiers,
        [castle.garrison.cannons, taken ? castle.garrison.cannons : 0],
      ),
    ],
    captured: taken ? 'CASTLE' : null,
    spoils: { ...emptyStores(), soldiers: 0, cannons: 0 },
    consequences: [],
    armyId: null,
    warId: war.id,
  };
  if (taken) takeCastle(state, castle, army, war, report, engine.outcome!);
  else {
    report.consequences.push(
      `${castle.name} stays with ${defender.name}. ${Math.round(castle.wall)}% of its wall still stands.`,
    );
    liftSiege(state, castleId, `The siege of ${castle.name} is broken.`);
  }
  delete state.sieges[castleId];
  if (state.armies[army.id]) {
    report.consequences.push(
      `${attacker.name} has ${armySoldiers(army).toLocaleString('en')} soldiers and ${armyCannons(army)} cannons left in this army.`,
    );
    if (attacker.id === state.playerId) report.armyId = army.id;
  }
  fileReport(state, report);
  if (taken) checkFallen(state, defender.id, attacker.id, war, report);
  return report;
}

function takeCastle(
  state: GameState,
  castle: Stronghold,
  army: FieldArmy,
  war: War,
  report: BattleReport,
  outcome: 'FALLEN' | 'SURRENDERED' | 'PEACE' | 'HELD',
): void {
  const victor = state.realms[army.realmId]!;
  const loser = state.realms[castle.ownerId]!;
  const province = state.provinces[castle.provinceId]!;
  const { spoils, consequences } = report;
  // Under a white flag the garrison marches out free, without its guns.
  // Otherwise it is disarmed and sent home.
  const freed =
    outcome === 'PEACE' && castle.garrison.soldiers >= 100
      ? marchOut(state, loser, castle)
      : null;
  const disarmed = castle.garrison.soldiers;
  castle.garrison.soldiers = 0;
  province.population += disarmed;
  const lead = army.contingents.find((part) => part.realmId === victor.id);
  castle.ownerId = victor.id;
  landChanged(state);
  castle.conqueredDay = state.day;
  spoils.gold += moveStore(castle.store, victor.store, 'gold');
  for (const key of ['food', 'powder', 'equipment'] as const) {
    const amount = castle.store[key];
    // A little stays behind for the new garrison.
    const keep = key === 'food' ? Math.min(amount, 300) : 0;
    castle.store[key] = keep;
    army[key] += amount - keep;
    spoils[key] += amount - keep;
  }
  army.equipment += disarmed * 0.8;
  spoils.equipment += disarmed * 0.8;
  if (lead) {
    // The castle's guns stay on its walls, now under a new flag.
    spoils.cannons += castle.garrison.cannons;
    const stay = Math.min(
      Math.floor(lead.soldiers / 2),
      Math.max(
        WORLD_RULES.conquest.minGarrison,
        Math.round(lead.soldiers * WORLD_RULES.conquest.garrisonShare),
      ),
    );
    moveTroops(lead, castle.garrison, 'soldiers', stay);
    consequences.push(
      `${castle.name} now flies the banner of ${victor.name}, with ${stay.toLocaleString('en')} soldiers as its garrison.`,
    );
  }
  consequences.push(
    outcome === 'PEACE'
      ? `The garrison surrendered: everyone inside was spared.${freed ? ` ${freed}` : ''}`
      : outcome === 'SURRENDERED'
        ? 'The exhausted garrison laid down its arms.'
        : 'The walls were carried by storm.',
    `Taken in the castle: ${describeSpoils(spoils)}.`,
  );
  army.status = 'CAMPED';
  army.mission = null;
  army.experience = clamp(army.experience + 3, 0, 30);
  if (isFriendlyGround(state, victor.id, castle.provinceId)) {
    army.provinceId = castle.provinceId;
  }
  (war.gains[victor.id] ??= []).push(castle.name);
  const text = `${victor.name} takes ${castle.name} from ${loser.name}.`;
  stage(state, war, 'CASTLE', victor.id, castle.name, text);
  record(
    state,
    victor.id === state.playerId ? 'good' : 'bad',
    text,
    [victor.id, loser.id],
    castle.provinceId,
  );
}

/** The garrison leaves a castle it has handed over, if it has a home left. */
function marchOut(
  state: GameState,
  realm: Realm,
  castle: Stronghold,
): string | null {
  if (!realm.capitalId || realm.capitalId === castle.provinceId) return null;
  const route = findRoute(state, realm.id, castle.provinceId, realm.capitalId);
  if (!route) return null;
  const force: Contingent = { realmId: realm.id, soldiers: 0, cannons: 0 };
  moveTroops(castle.garrison, force, 'soldiers');
  const army = looseArmy(state, realm.id, castle.provinceId, force);
  army.name = `Garrison of ${castle.name}`;
  army.role = 'COLUMN';
  army.food = Math.min(
    castle.store.food,
    force.soldiers * WORLD_RULES.fieldRation,
  );
  castle.store.food -= army.food;
  begin(state, army, 'RETURN', route);
  return `${force.soldiers.toLocaleString('en')} soldiers of ${realm.name} march home without their cannons.`;
}

/** Ends a siege without a result; the army goes back to friendly ground. */
export function liftSiege(
  state: GameState,
  castleId: string,
  text: string,
): void {
  const siege = state.sieges[castleId];
  if (!siege) return;
  delete state.sieges[castleId];
  const army = state.armies[siege.armyId];
  const castle = state.castles[castleId]!;
  const war = state.wars[siege.warId];
  if (!army) return;
  // Powder already carried up to the guns goes back on the wagons.
  army.powder +=
    (siege.engine.ammo / 100) *
    siege.engine.cannons *
    WORLD_RULES.powderPerSiegeLoad;
  army.status = 'CAMPED';
  army.mission = null;
  if (!isFriendlyGround(state, army.realmId, army.provinceId)) {
    const base = approaches(state, army.realmId, castle.provinceId);
    if (base) army.provinceId = base;
  }
  if (war && war.endDay === null) {
    stage(state, war, 'SIEGE_LIFTED', castle.ownerId, castle.name, text);
  }
  record(
    state,
    'info',
    text,
    [army.realmId, castle.ownerId],
    castle.provinceId,
  );
  if (armySoldiers(army) <= 0) removeArmy(state, army.id);
}

export function withdrawSiege(state: GameState, castleId: string): Outcome {
  const siege = state.sieges[castleId];
  if (!siege) return refuse('There is no siege here.');
  liftSiege(
    state,
    castleId,
    `The siege of ${state.castles[castleId]!.name} is lifted.`,
  );
  return done(undefined);
}
