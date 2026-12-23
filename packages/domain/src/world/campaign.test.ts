import { describe, expect, it } from 'vitest';
import { concedeBattle, createBattle, forceOutcomes } from '../battle.js';
import { adviceFor } from './advice.js';
import { checkState } from './audit.js';
import { advanceDay, advanceUntil } from './clock.js';
import { testCampaign } from './fixtures.js';
import { militaryOf, wealthOf } from './forces.js';
import { canAttack, reach, reachableProvinces } from './routes.js';
import { concludeSiege, playSiegeWeek } from './sieges.js';
import {
  armySoldiers,
  castlesOf,
  provincesOf,
  type FieldArmy,
  type GameState,
} from './state.js';
import {
  battleSetup,
  orderAttack,
  orderRelief,
  orderSiege,
  outcomeOf,
  raiseArmy,
  sendHome,
  sendReinforcements,
  settleBattle,
  type BattleOutcome,
} from './war.js';

const levy = (soldiers: number, cannons = 0) => ({
  soldiers,
  cannons,
  food: soldiers,
  powder: cannons * 20,
  equipment: soldiers,
});

/** Quiet neighbours, so a test only sees what it does itself. */
function calm(state: GameState): void {
  for (const realm of Object.values(state.realms)) realm.ambition = -1e6;
}

function mustRaise(state: GameState, soldiers: number, cannons = 0): FieldArmy {
  const raised = raiseArmy(state, state.playerId, levy(soldiers, cannons));
  if (!raised.ok) throw new Error(raised.reason);
  return raised.value;
}

const everySoldier = (state: GameState): number =>
  Object.values(state.realms).reduce(
    (sum, realm) => sum + militaryOf(state, realm.id).total,
    0,
  );

const win = (state: GameState, share = 0.2): BattleOutcome => ({
  winner: 'A',
  losses: Object.keys(state.realms).flatMap((realmId) => [
    { side: 'A' as const, realmId, fallen: share, fled: 0, cannons: 0 },
    { side: 'B' as const, realmId, fallen: 0.5, fled: 0, cannons: 0.5 },
  ]),
});

/** Marches to a city and stops on the day of the battle. */
function meetAt(state: GameState, army: FieldArmy, provinceId: string): string {
  const order = orderAttack(state, army.id, provinceId);
  if (!order.ok) throw new Error(order.reason);
  for (let day = 0; day < 200; day += 1) {
    const battle = Object.values(state.battles).find(
      (entry) => entry.armyId === army.id,
    );
    if (battle) return battle.id;
    advanceDay(state);
    state.decisions = state.decisions.filter(
      (entry) => entry.kind === 'BATTLE',
    );
  }
  throw new Error('The army never arrived.');
}

describe('territorial conquest', () => {
  it('builds the graph from shared borders, not from distance', () => {
    const { state } = testCampaign();
    const near = (id: string): string[] =>
      state.provinces[id]!.links.filter((link) => link.kind === 'LAND')
        .map((link) => link.id)
        .sort();
    expect(near('ankara')).toEqual(['bursa', 'konya']);
    // Ankara and Istanbul only touch at a corner.
    expect(near('istanbul')).toEqual(['bursa', 'thessaloniki']);
    expect(near('bursa')).toEqual(['ankara', 'istanbul', 'izmir']);
    expect(
      state.provinces.athens!.links.every((link) => link.kind !== 'LAND'),
    ).toBe(true);
  });

  it('refuses distant cities with a reason, and opens them after a conquest', () => {
    const { state, me } = testCampaign();
    calm(state);
    expect(canAttack(state, me.id, 'bursa').ok).toBe(true);
    for (const id of ['istanbul', 'izmir', 'thessaloniki']) {
      const access = reach(state, me.id, id);
      expect(access.ok).toBe(false);
      expect(access.reason).toMatch(/does not border your empire/);
    }
    expect(reach(state, me.id, 'thessaloniki').reason).toContain('Istanbul');

    const army = mustRaise(state, 12_000, 10);
    expect(orderAttack(state, army.id, 'istanbul').ok).toBe(false);
    settleBattle(state, meetAt(state, army, 'bursa'), win(state));

    expect(state.provinces.bursa!.ownerId).toBe(me.id);
    const open = reachableProvinces(state, me.id).map((entry) => entry.id);
    expect(open).toEqual(
      expect.arrayContaining(['istanbul', 'izmir', 'konya']),
    );
    expect(open).not.toContain('thessaloniki');
    expect(checkState(state)).toEqual([]);
  });

  it('conquers an empire city by city, not all at once', () => {
    const { state, me, byzantium } = testCampaign();
    calm(state);
    const army = mustRaise(state, 12_000, 10);
    settleBattle(state, meetAt(state, army, 'bursa'), win(state));
    expect(byzantium.alive).toBe(true);
    expect(provincesOf(state, byzantium.id)).toHaveLength(3);
    expect(provincesOf(state, me.id)).toHaveLength(2);
  });
});

describe('persistent soldiers', () => {
  it('moves men between pools without creating any', () => {
    const { state, me } = testCampaign();
    const before = militaryOf(state, me.id);
    const army = mustRaise(state, 5000, 4);
    const after = militaryOf(state, me.id);
    expect(after.total).toBe(before.total);
    expect(after.reserve).toBe(before.reserve - 5000);
    expect(after.deployed).toBe(5000);
    expect(after.cannons).toBe(before.cannons);
    expect(armySoldiers(army)).toBe(5000);
  });

  it('refuses to raise more men, guns or food than exist', () => {
    const { state, me } = testCampaign();
    const { soldiers, cannons } = me.reserve;
    for (const wish of [
      levy(soldiers + 1),
      levy(1000, cannons + 1),
      { ...levy(1000), food: me.store.food + 10 },
      levy(-5),
      levy(Number.NaN),
    ]) {
      expect(raiseArmy(state, me.id, wish).ok).toBe(false);
    }
    expect(me.reserve).toEqual({ soldiers, cannons });
  });

  it('keeps the losses of one battle for the next, on both sides', () => {
    const { state, byzantium } = testCampaign();
    calm(state);
    const army = mustRaise(state, 12_000, 10);
    const id = meetAt(state, army, 'bursa');
    const enemyBefore = militaryOf(state, byzantium.id).total;
    const report = settleBattle(state, id, win(state))!;
    const mine = report.forces.find((entry) => entry.side === 'A')!;
    const theirs = report.forces.find((entry) => entry.side === 'B')!;
    expect(mine.after).toBe(mine.before - mine.killed - mine.deserted);
    expect(mine.after).toBeLessThan(mine.before);
    // The army that marches on is the army that survived, less its garrison.
    expect(armySoldiers(army)).toBe(
      mine.after - state.provinces.bursa!.garrison.soldiers,
    );
    expect(militaryOf(state, byzantium.id).total).toBe(
      enemyBefore - theirs.killed - theirs.deserted,
    );
    const next = battleSetup(
      state,
      state.battles[meetAt(state, army, 'istanbul')]!,
    )!;
    expect(Math.round(next.attackers[0]!.soldiers * 1000)).toBe(
      armySoldiers(army),
    );
  });

  it('settles a battle only once', () => {
    const { state } = testCampaign();
    calm(state);
    const army = mustRaise(state, 12_000, 10);
    const id = meetAt(state, army, 'bursa');
    expect(settleBattle(state, id, win(state))).not.toBeNull();
    const soldiers = everySoldier(state);
    expect(settleBattle(state, id, win(state))).toBeNull();
    expect(everySoldier(state)).toBe(soldiers);
  });

  it('puts exactly the real soldiers on the battlefield', () => {
    const { state } = testCampaign();
    calm(state);
    const army = mustRaise(state, 8000, 6);
    army.king = true;
    const id = meetAt(state, army, 'bursa');
    const engine = createBattle(battleSetup(state, state.battles[id]!)!);
    const fielded = forceOutcomes(engine).find((entry) => entry.side === 'A')!;
    // Rounding into blocks may shift a handful of men, never a regiment.
    expect(Math.abs(fielded.startMen - armySoldiers(army))).toBeLessThan(25);
    expect(fielded.startCannons).toBe(6);
  });

  it('counts leaving a battle as a defeat with its losses', () => {
    const { state, me, byzantium } = testCampaign();
    calm(state);
    const army = mustRaise(state, 8000, 6);
    const id = meetAt(state, army, 'bursa');
    const engine = createBattle(battleSetup(state, state.battles[id]!)!);
    concedeBattle(engine, 'A');
    expect(engine.result?.winner).toBe('B');
    const report = settleBattle(state, id, outcomeOf(engine))!;
    expect(report.winnerId).toBe(byzantium.id);
    expect(state.provinces.bursa!.ownerId).toBe(byzantium.id);
    expect(state.battles[id]).toBeUndefined();
    // Nobody gets a second try with the same army on the same day.
    expect(armySoldiers(army)).toBeLessThan(8000);
    expect(army.status).toBe('CAMPED');
    expect(me.alive).toBe(true);
  });

  it('brings survivors, guns and supplies home', () => {
    const { state, me } = testCampaign();
    calm(state);
    const army = mustRaise(state, 12_000, 10);
    settleBattle(state, meetAt(state, army, 'bursa'), win(state));
    const survivors = armySoldiers(army);
    const before = militaryOf(state, me.id);
    expect(sendHome(state, army).ok).toBe(true);
    state.decisions = [];
    const recruitsBefore = me.reserve.soldiers;
    advanceUntil(state, 60, (now) => !now.armies[army.id]);
    expect(me.reserve.soldiers).toBeGreaterThanOrEqual(
      recruitsBefore + survivors * 0.98,
    );
    expect(militaryOf(state, me.id).total).toBeGreaterThanOrEqual(
      before.total * 0.99,
    );
    // What was conquered stays conquered.
    expect(state.provinces.bursa!.ownerId).toBe(me.id);
  });
});

describe('reinforcements and recruits', () => {
  it('sends real men from the capital, and they need time to arrive', () => {
    const { state, me } = testCampaign();
    calm(state);
    const army = mustRaise(state, 8000, 6);
    settleBattle(state, meetAt(state, army, 'bursa'), win(state));
    state.decisions = [];
    const reserve = me.reserve.soldiers;
    const before = armySoldiers(army);
    const sent = sendReinforcements(state, me.id, army.id, levy(2000, 2));
    expect(sent.ok).toBe(true);
    expect(me.reserve.soldiers).toBe(reserve - 2000);
    expect(armySoldiers(army)).toBe(before);
    if (sent.ok) expect(sent.value.arriveDay).toBeGreaterThan(state.day + 3);
    advanceUntil(state, 60, () => armySoldiers(army) > before);
    expect(armySoldiers(army)).toBe(before + 2000);
    expect(
      sendReinforcements(state, me.id, army.id, levy(me.reserve.soldiers + 1))
        .ok,
    ).toBe(false);
  });

  it('keeps recruiting at home during a campaign', () => {
    const { state, me } = testCampaign();
    calm(state);
    mustRaise(state, 8000, 6);
    const start = me.reserve.soldiers;
    const cannons = me.reserve.cannons;
    let recruits = 0;
    for (let month = 0; month < 6; month += 1) {
      for (let day = 0; day < 30; day += 1) advanceDay(state);
      state.decisions = [];
      recruits += me.ledger!.recruits;
    }
    expect(recruits).toBeGreaterThan(800);
    expect(me.reserve.soldiers).toBe(start + recruits);
    expect(me.reserve.cannons).toBeGreaterThan(cannons + 5);
  });
});

describe('castles', () => {
  it('splits local resources 30% to the city and 70% to the castle', () => {
    const { state } = testCampaign();
    const city = state.provinces.bursa!;
    const castles = city.castleIds.map((id) => state.castles[id]!);
    expect(castles.map((entry) => entry.name)).toContain('Bursa Castle');
    const inside = castles.reduce((sum, entry) => sum + entry.store.gold, 0);
    expect(city.store.gold / (city.store.gold + inside)).toBeCloseTo(0.3, 2);
    const men = castles.reduce(
      (sum, entry) => sum + entry.garrison.soldiers,
      0,
    );
    expect(city.garrison.soldiers / (city.garrison.soldiers + men)).toBeCloseTo(
      0.3,
      1,
    );
  });

  it('leaves the castle to its owner when the city falls', () => {
    const { state, me, byzantium } = testCampaign();
    calm(state);
    const castle = state.castles['bursa-castle']!;
    const inCastle = { ...castle.store };
    const cityGold = state.provinces.bursa!.store.gold;
    const treasury = me.store.gold;
    const army = mustRaise(state, 12_000, 10);
    const id = meetAt(state, army, 'bursa');
    const months = state.monthsDone;
    const goldNow = me.store.gold;
    const localNow = state.provinces.bursa!.store.gold;
    const report = settleBattle(state, id, win(state))!;
    expect(state.provinces.bursa!.ownerId).toBe(me.id);
    expect(castle.ownerId).toBe(byzantium.id);
    // Only what the city held changes hands; the castle keeps its own.
    expect(me.store.gold).toBeCloseTo(goldNow + localNow, 3);
    expect(castle.store.gold).toBeGreaterThanOrEqual(inCastle.gold);
    expect(state.provinces.bursa!.store.gold).toBe(0);
    expect(report.consequences.join(' ')).toMatch(/Bursa Castle still belongs/);
    expect(months).toBeGreaterThanOrEqual(0);
    expect(cityGold).toBeGreaterThan(0);
    expect(treasury).toBeGreaterThan(0);
  });

  it('is taken by a siege that uses real men and supplies', () => {
    const { state, me } = testCampaign();
    calm(state);
    const army = mustRaise(state, 14_000, 20);
    settleBattle(state, meetAt(state, army, 'bursa'), win(state, 0.05));
    state.decisions = [];
    const castle = state.castles['bursa-castle']!;
    castle.garrison.soldiers = 900;
    army.food = 60_000;
    army.powder = 8000;
    expect(orderSiege(state, army.id, castle.id).ok).toBe(true);
    advanceUntil(state, 20, (now) => !!now.sieges[castle.id]);
    const siege = state.sieges[castle.id]!;
    expect(Math.round(siege.engine.attackerMen)).toBe(armySoldiers(army));
    expect(siege.engine.garrisonMen).toBe(castle.garrison.soldiers);
    const powder = army.powder;
    playSiegeWeek(state, castle.id, 'BOMBARD', 'FIGHT');
    expect(castle.wall).toBeLessThan(100);
    expect(Math.round(siege.engine.attackerMen)).toBe(armySoldiers(army));
    playSiegeWeek(state, castle.id, 'HOLD', 'FIGHT');
    expect(army.powder).toBeLessThan(powder);
    for (let week = 0; week < 40 && !siege.engine.outcome; week += 1) {
      playSiegeWeek(state, castle.id, 'STORM', 'FIGHT');
    }
    const report = concludeSiege(state, castle.id);
    expect(report?.captured).toBe('CASTLE');
    expect(castle.ownerId).toBe(me.id);
    expect(concludeSiege(state, castle.id)).toBeNull();
    expect(checkState(state)).toEqual([]);
  });
});

describe('sieges and armies in the field', () => {
  it('makes besiegers beat the army that guards the castle first', () => {
    const { state, me, karaman } = testCampaign();
    calm(state);
    // A camp in the capital that has left the reserve.
    const guard = mustRaise(state, 4000, 2);
    const raid = raiseArmy(state, karaman.id, levy(6000, 4));
    if (!raid.ok) throw new Error(raid.reason);
    expect(orderSiege(state, raid.value.id, 'ankara-citadel').ok).toBe(true);
    advanceUntil(state, 60, (now) => Object.keys(now.battles).length > 0);
    const battle = Object.values(state.battles)[0]!;
    expect(battle.field).toEqual({ castleId: 'ankara-citadel', relief: false });
    const report = settleBattle(state, battle.id, {
      ...win(state),
      winner: 'B',
    })!;
    expect(report.captured).toBeNull();
    expect(state.provinces.ankara!.ownerId).toBe(me.id);
    expect(state.sieges['ankara-citadel']).toBeUndefined();
    expect(armySoldiers(guard)).toBeGreaterThan(0);
    expect(checkState(state)).toEqual([]);
  });

  it('lets an army break a siege without taking the city', () => {
    const { state, me, karaman } = testCampaign();
    calm(state);
    const raid = raiseArmy(state, karaman.id, levy(6000, 4));
    if (!raid.ok) throw new Error(raid.reason);
    raid.value.food = 60_000;
    expect(orderSiege(state, raid.value.id, 'ankara-citadel').ok).toBe(true);
    advanceUntil(state, 60, (now) => !!now.sieges['ankara-citadel']);
    state.decisions = [];
    const army = mustRaise(state, 9000, 6);
    expect(orderRelief(state, army.id, 'ankara-citadel').ok).toBe(true);
    advanceUntil(state, 10, (now) => Object.keys(now.battles).length > 0);
    const battle = Object.values(state.battles)[0]!;
    expect(battle.defenderId).toBe(karaman.id);
    settleBattle(state, battle.id, win(state));
    expect(state.sieges['ankara-citadel']).toBeUndefined();
    expect(state.castles['ankara-citadel']!.ownerId).toBe(me.id);
    expect(raid.value.status).not.toBe('SIEGE');
    expect(checkState(state)).toEqual([]);
  });
});

describe('the fall of an empire', () => {
  it('annexes stores once and integrates 15% of the last soldiers', () => {
    const { state, me, karaman } = testCampaign();
    calm(state);
    const castles = castlesOf(state, karaman.id);
    expect(castles.length).toBeGreaterThan(0);
    const army = mustRaise(state, 15_000, 20);
    settleBattle(state, meetAt(state, army, 'konya'), win(state));
    state.decisions = [];
    // The city is lost, but the empire lives on in its castle.
    expect(karaman.alive).toBe(true);
    expect(karaman.capitalId).toBeNull();

    const last = [...castles];
    for (const castle of last) {
      const final = castle === last[last.length - 1];
      expect(orderSiege(state, army.id, castle.id).ok).toBe(true);
      advanceUntil(state, 30, (now) => !!now.sieges[castle.id]);
      const { engine } = state.sieges[castle.id]!;
      const goldBefore =
        wealthOf(state, me.id).central.gold +
        (final ? wealthOf(state, karaman.id).central.gold : 0) +
        castle.store.gold;
      const reserve = me.reserve.soldiers;
      // The garrison is disarmed; everyone else is still in the field.
      const soldiersLeft =
        militaryOf(state, karaman.id).total - castle.garrison.soldiers;
      engine.outcome = 'SURRENDERED';
      const report = concludeSiege(state, castle.id)!;
      expect(report.captured).toBe('CASTLE');
      expect(me.store.gold).toBeCloseTo(goldBefore, 3);
      expect(me.reserve.soldiers).toBe(
        reserve + (final ? Math.floor(soldiersLeft * 0.15) : 0),
      );
    }
    expect(karaman.alive).toBe(false);
    expect(karaman.conqueredBy).toBe(me.id);
    expect(karaman.reserve.soldiers).toBe(0);
    expect(karaman.store).toEqual({
      gold: 0,
      food: 0,
      powder: 0,
      equipment: 0,
    });
    expect(militaryOf(state, karaman.id).total).toBe(0);
    expect(checkState(state)).toEqual([]);
  });
});

describe('no dead ends', () => {
  it('always offers a next step after Ankara, Bursa and Konya', () => {
    const { state, me, karaman } = testCampaign();
    calm(state);
    const army = mustRaise(state, 12_000, 10);
    settleBattle(state, meetAt(state, army, 'bursa'), win(state));
    state.decisions = [];
    expect(adviceFor(state).length).toBeGreaterThan(1);

    // Konya attacks and is beaten back.
    const raid = raiseArmy(state, karaman.id, levy(4000));
    if (!raid.ok) throw new Error(raid.reason);
    const id = meetAt(state, raid.value, 'ankara');
    const report = settleBattle(state, id, { ...win(state), winner: 'B' })!;
    expect(report.winnerId).toBe(me.id);
    expect(report.consequences.length).toBeGreaterThan(1);
    state.decisions = [];

    // Even with an empty treasury the months go on and choices remain.
    me.store.gold = 0;
    const day = state.day;
    expect(advanceUntil(state, 40, () => false)).toBe(40);
    expect(state.day).toBeGreaterThan(day);
    expect(me.store.gold).toBeGreaterThan(0);
    const advice = adviceFor(state);
    expect(advice.length).toBeGreaterThan(1);
    expect(advice.some((entry) => entry.tone === 'chance')).toBe(true);
    for (const entry of advice) expect(entry.text.length).toBeGreaterThan(20);
  });
});
