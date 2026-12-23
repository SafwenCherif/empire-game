import { describe, expect, it } from 'vitest';
import { checkState } from './audit.js';
import { advanceDay } from './clock.js';
import { testCampaign } from './fixtures.js';
import { militaryOf } from './forces.js';
import {
  chooseMainArmy,
  journeyFrom,
  mobilise,
  orderJoin,
  postKey,
  postsOf,
  redistribute,
  renameArmy,
  sendBack,
  splitArmy,
  takeCommand,
  type Call,
} from './mobilise.js';
import { orderRetreat, planRetreat, retreatOptions } from './retreat.js';
import { concludeSiege, openSiege, playSiegeWeek } from './sieges.js';
import {
  armiesOf,
  armyCannons,
  armySoldiers,
  landChanged,
  warBetween,
  type FieldArmy,
  type GameState,
} from './state.js';
import { foundryCapacity, planMonth, closeMonth } from './treasury.js';
import {
  declareWar,
  haltArmy,
  orderAttack,
  orderMove,
  raiseArmy,
  settleBattle,
  type BattleOutcome,
} from './war.js';

/** An empire of Ankara, Konya and Bursa with a quiet world around it. */
function empire() {
  const world = testCampaign();
  const { state, me } = world;
  for (const realm of Object.values(state.realms)) realm.ambition = -1e6;
  for (const id of ['konya', 'bursa']) {
    const province = state.provinces[id]!;
    const old = state.realms[province.ownerId]!;
    province.ownerId = me.id;
    province.garrison = { soldiers: 5000, cannons: 50 };
    if (old.capitalId === id) old.capitalId = null;
    for (const castleId of province.castleIds) {
      state.castles[castleId]!.ownerId = me.id;
    }
  }
  landChanged(state);
  me.reserve = { soldiers: 80_000, cannons: 800 };
  me.store = { gold: 1e6, food: 1e6, powder: 1e6, equipment: 1e6 };
  return world;
}

const raise = (
  state: GameState,
  soldiers: number,
  cannons: number,
): FieldArmy => {
  const raised = raiseArmy(state, state.playerId, {
    soldiers,
    cannons,
    food: soldiers * 2,
    powder: cannons * 40,
    equipment: soldiers,
  });
  if (!raised.ok) throw new Error(raised.reason);
  return raised.value;
};

const run = (state: GameState, days: number): void => {
  for (let day = 0; day < days; day += 1) {
    advanceDay(state);
    state.decisions = [];
  }
};

const all = (state: GameState): { soldiers: number; cannons: number } =>
  Object.keys(state.realms).reduce(
    (sum, id) => {
      const force = militaryOf(state, id);
      return {
        soldiers: sum.soldiers + force.total,
        cannons: sum.cannons + force.cannons,
      };
    },
    { soldiers: 0, cannons: 0 },
  );

const listed = (state: GameState): { soldiers: number; cannons: number } =>
  postsOf(state, state.playerId).reduce(
    (sum, info) => ({
      soldiers: sum.soldiers + info.troops.soldiers,
      cannons: sum.cannons + info.troops.cannons,
    }),
    { soldiers: 0, cannons: 0 },
  );

describe('one military pool', () => {
  it('counts every soldier once, whatever the organisation', () => {
    const { state, me } = empire();
    const before = militaryOf(state, me.id);
    const first = raise(state, 60_000, 600);
    expect(first.name).toBe('First Imperial Army');
    expect(first.role).toBe('MAIN');
    const second = splitArmy(state, first.id, {
      soldiers: 20_000,
      cannons: 200,
    });
    expect(second.ok && second.value.name).toBe('Second Army');
    const after = militaryOf(state, me.id);
    expect(after.total).toBe(before.total);
    expect(after.cannons).toBe(before.cannons);
    expect(listed(state)).toEqual({
      soldiers: after.total,
      cannons: after.cannons,
    });
    expect(armySoldiers(first)).toBe(40_000);
    expect(armyCannons(first)).toBe(400);
    expect(checkState(state)).toEqual([]);
  });

  it('keeps the capital as one reserve without a second garrison', () => {
    const { state, me } = empire();
    expect(state.provinces.ankara!.garrison).toEqual({
      soldiers: 0,
      cannons: 0,
    });
    const keys = postsOf(state, me.id).map((info) => postKey(info.post));
    expect(keys).toContain('CAPITAL');
    expect(keys).not.toContain('CITY:ankara');
  });

  it('gathers a city, a second army and the capital into the main army', () => {
    const { state, me } = empire();
    const main = raise(state, 40_000, 400);
    expect(orderMove(state, main.id, 'bursa').ok).toBe(true);
    const second = raise(state, 30_000, 200);
    expect(orderMove(state, second.id, 'konya').ok).toBe(true);
    run(state, 90);
    const before = militaryOf(state, me.id).total;
    const calls: Call[] = [
      { from: { kind: 'ARMY', id: second.id }, soldiers: 20_000, cannons: 50 },
      { from: { kind: 'CAPITAL' }, soldiers: 5000, cannons: 0 },
      { from: { kind: 'CITY', id: 'konya' }, soldiers: 2000, cannons: 10 },
    ];
    const sent = mobilise(state, me.id, calls, { kind: 'ARMY', id: main.id });
    expect(sent.ok).toBe(true);
    // Nobody appears at once: they are on the road.
    expect(armySoldiers(main)).toBe(40_000);
    expect(
      armiesOf(state, me.id).filter((a) => a.role === 'COLUMN').length,
    ).toBe(3);
    expect(militaryOf(state, me.id).total).toBe(before);
    if (!sent.ok) return;
    expect(sent.value.lastDay).toBeGreaterThan(state.day + 5);
    run(state, sent.value.lastDay - state.day + 1);
    expect(armySoldiers(main)).toBe(67_000);
    expect(armyCannons(main)).toBe(460);
    expect(armySoldiers(second)).toBe(10_000);
    expect(armiesOf(state, me.id)).toHaveLength(2);
    expect(state.provinces.konya!.garrison.soldiers).toBe(3000);
    expect(checkState(state)).toEqual([]);

    // And after the war the borrowed garrison goes back.
    expect(sendBack(state, main.id).ok).toBe(true);
    run(state, 60);
    expect(state.provinces.konya!.garrison.soldiers).toBeGreaterThan(4900);
  });

  it('refuses the whole call when one part of it is impossible', () => {
    const { state, me } = empire();
    const main = raise(state, 10_000, 0);
    const goal = { kind: 'ARMY' as const, id: main.id };
    const day = armiesOf(state, me.id).length;
    const bad = mobilise(
      state,
      me.id,
      [
        { from: { kind: 'CAPITAL' }, soldiers: 1000, cannons: 0 },
        { from: { kind: 'CITY', id: 'konya' }, soldiers: 5001, cannons: 0 },
      ],
      goal,
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toContain('5,000');
    const guns = mobilise(
      state,
      me.id,
      [{ from: { kind: 'CITY', id: 'konya' }, soldiers: 0, cannons: 50 }],
      goal,
    );
    expect(guns.ok).toBe(false);
    if (!guns.ok) expect(guns.reason).toMatch(/guard the road/);
    expect(armiesOf(state, me.id)).toHaveLength(day);
    expect(me.reserve.soldiers).toBe(70_000);
  });

  it('forms one army where columns from several places meet', () => {
    const { state, me } = empire();
    raise(state, 1000, 0);
    const sent = mobilise(
      state,
      me.id,
      [
        { from: { kind: 'CAPITAL' }, soldiers: 10_000, cannons: 100 },
        { from: { kind: 'CITY', id: 'konya' }, soldiers: 3000, cannons: 0 },
      ],
      { kind: 'MUSTER', provinceId: 'bursa', name: 'Army of the West' },
    );
    expect(sent.ok).toBe(true);
    run(state, 90);
    const west = armiesOf(state, me.id).filter(
      (army) => army.provinceId === 'bursa',
    );
    expect(west).toHaveLength(1);
    expect(west[0]!.name).toBe('Army of the West');
    expect(armySoldiers(west[0]!)).toBe(13_000);
  });

  it('halts and redirects an army on the march without teleporting it', () => {
    const { state, me } = empire();
    const army = raise(state, 20_000, 0);
    const march = orderMove(state, army.id, 'bursa');
    if (!march.ok) throw new Error(march.reason);
    const days = march.value.arriveDay - state.day;
    run(state, Math.floor(days / 2));
    expect(haltArmy(state, army.id).ok).toBe(true);
    expect(army.status).toBe('MARCHING');
    const back = army.mission!.arriveDay - state.day;
    expect(Math.abs(back - days / 2)).toBeLessThanOrEqual(2);
    run(state, back);
    expect(army.status).toBe('CAMPED');
    expect(army.provinceId).toBe('ankara');

    orderMove(state, army.id, 'bursa');
    run(state, 5);
    // The time shown for turning round is the time it takes.
    const shown = journeyFrom(
      state,
      me.id,
      { kind: 'ARMY', id: army.id },
      { kind: 'CAPITAL' },
      { soldiers: 20_000, cannons: 0 },
    )!;
    expect(shown.days).toBe(5);
    const other = raise(state, 5000, 0);
    expect(orderJoin(state, army.id, other.id).ok).toBe(true);
    run(state, 8);
    expect(state.armies[army.id]).toBeUndefined();
    expect(armySoldiers(other)).toBe(25_000);
    expect(other.role).toBe('MAIN');
    expect(militaryOf(state, me.id).deployed).toBe(25_000);
  });

  it('has one main army and one ruler, who rides to his men', () => {
    const { state, me } = empire();
    const first = raise(state, 10_000, 0);
    const second = raise(state, 10_000, 0);
    first.king = true;
    orderMove(state, second.id, 'konya');
    run(state, 60);
    expect(renameArmy(state, second.id, '  Army of   the East ').ok).toBe(true);
    expect(second.name).toBe('Army of the East');
    expect(renameArmy(state, second.id, ' ').ok).toBe(false);
    chooseMainArmy(state, second.id);
    expect(first.role).toBeUndefined();
    const ride = takeCommand(state, me.id, second.id);
    expect(ride.ok && ride.value.days).toBeGreaterThan(2);
    expect([first.king, second.king]).toEqual([false, false]);
    run(state, 20);
    expect([first.king, second.king]).toEqual([false, true]);
  });

  it('evens out garrisons, straight from where there are too many', () => {
    const { state, me } = empire();
    const before = militaryOf(state, me.id).total;
    const order = redistribute(state, me.id, {
      'CITY:konya': { soldiers: 1000, cannons: 0 },
      'CITY:bursa': { soldiers: 9500, cannons: 100 },
    });
    expect(order.ok).toBe(true);
    run(state, 90);
    expect(state.provinces.konya!.garrison).toEqual({
      soldiers: 1000,
      cannons: 0,
    });
    expect(state.provinces.bursa!.garrison).toEqual({
      soldiers: 9500,
      cannons: 100,
    });
    expect(militaryOf(state, me.id).total).toBeGreaterThanOrEqual(before);
  });

  it('never creates or loses a man under hundreds of random orders', () => {
    const { state, me } = empire();
    // Frozen books: only the orders themselves may move soldiers.
    me.budget = { military: 0, social: 50, savings: 50 };
    let seed = 7;
    const pick = (most: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * most);
    };
    raise(state, 20_000, 200);
    const start = { ...militaryOf(state, me.id) };
    let given = 0;
    for (let turn = 0; turn < 600; turn += 1) {
      const posts = postsOf(state, me.id);
      const info = posts[pick(posts.length)]!;
      const part = info.whole || pick(3) === 0 ? 1 : pick(100) / 100;
      const call = {
        from: info.post,
        soldiers: Math.floor(info.troops.soldiers * part),
        cannons: Math.floor(info.troops.cannons * part),
      };
      const goals = [
        posts[pick(posts.length)]!.post,
        {
          kind: 'MUSTER' as const,
          provinceId: ['ankara', 'konya', 'bursa'][pick(3)]!,
        },
      ];
      if (mobilise(state, me.id, [call], goals[pick(2)]!).ok) given += 1;
      const armies = armiesOf(state, me.id);
      if (armies.length > 0 && pick(4) === 0) {
        haltArmy(state, armies[pick(armies.length)]!.id);
      }
      const now = militaryOf(state, me.id);
      expect([now.total, now.cannons]).toEqual([start.total, start.cannons]);
      if (pick(3) === 0) {
        me.store.food = 1e6;
        me.store.gold = 1e6;
        run(state, pick(9));
      }
      expect(checkState(state)).toEqual([]);
    }
    expect(given).toBeGreaterThan(200);
  });
});

/** Bursa stands with a castle of its own, held by Byzantium. */
function bursa() {
  const world = testCampaign();
  const { state, me, byzantium } = world;
  for (const realm of Object.values(state.realms)) realm.ambition = -1e6;
  const castle = state.castles[state.provinces.bursa!.castleIds[0]!]!;
  state.provinces.bursa!.garrison = { soldiers: 7000, cannons: 20 };
  castle.garrison = { soldiers: 1000, cannons: 10 };
  castle.store.food = 40_000;
  byzantium.reserve = { soldiers: 6000, cannons: 10 };
  me.reserve = { soldiers: 30_000, cannons: 100 };
  me.store = { gold: 1e5, food: 1e5, powder: 1e5, equipment: 1e5 };
  return { ...world, castle };
}

const victory = (state: GameState, fallen: number): BattleOutcome => ({
  winner: 'A',
  losses: Object.keys(state.realms).flatMap((realmId) => [
    { side: 'A' as const, realmId, fallen: 0.1, fled: 0, cannons: 0 },
    { side: 'B' as const, realmId, fallen, fled: 0, cannons: 0 },
  ]),
});

const battleOf = (state: GameState, army: FieldArmy): string => {
  for (let day = 0; day < 200; day += 1) {
    const battle = Object.values(state.battles).find(
      (entry) => entry.armyId === army.id,
    );
    if (battle) return battle.id;
    advanceDay(state);
    state.decisions = [];
  }
  throw new Error('The army never arrived.');
};

describe('retreat into a castle', () => {
  it('lets a beaten computer empire shut survivors in and march the rest away', () => {
    const { state, byzantium, castle } = bursa();
    const army = raise(state, 25_000, 100);
    orderAttack(state, army.id, 'bursa');
    const id = battleOf(state, army);
    const before = all(state).soldiers;
    const report = settleBattle(state, id, victory(state, 0.2))!;
    const dead = report.forces.reduce(
      (sum, line) => sum + line.killed + line.deserted,
      0,
    );
    expect(all(state).soldiers).toBe(before - dead);
    expect(state.provinces.bursa!.ownerId).toBe(state.playerId);
    expect(castle.ownerId).toBe(byzantium.id);
    const left = report.forces.find((line) => line.side === 'B')!.after;
    const inside = castle.garrison.soldiers - 1000;
    const away = armiesOf(state, byzantium.id).reduce(
      (sum, entry) => sum + armySoldiers(entry),
      0,
    );
    expect(inside).toBeGreaterThan(500);
    expect(away).toBeGreaterThan(0);
    expect(inside + away).toBe(left);
    expect(report.consequences.join(' ')).toMatch(
      /withdraw into .*fall back towards/,
    );
    // The siege that follows is fought against exactly those men.
    const siege = openSiege(
      state,
      army,
      castle,
      warBetween(state, state.playerId, byzantium.id)!,
    )!;
    expect(siege.engine.garrisonMen).toBe(1000 + inside);
    expect(siege.engine.attackerMen).toBe(armySoldiers(army));
    expect(state.decisions.some((entry) => entry.kind === 'SIEGE')).toBe(true);
    expect(checkState(state)).toEqual([]);
  });

  it('asks the player where his own survivors go, and obeys', () => {
    const { state, me, byzantium } = bursa();
    // Swap sides: Byzantium comes for Konya, which the player now holds.
    const konya = state.provinces.konya!;
    const karaman = state.realms[konya.ownerId]!;
    konya.ownerId = me.id;
    if (karaman.capitalId === 'konya') karaman.capitalId = null;
    const castle = state.castles[konya.castleIds[0] ?? ''];
    if (castle) castle.ownerId = me.id;
    konya.garrison = { soldiers: 5000, cannons: 10 };
    landChanged(state);
    byzantium.reserve = { soldiers: 40_000, cannons: 50 };
    byzantium.store.food = 1e5;
    // Izmir touches Konya in this small world.
    const raised = raiseArmy(state, byzantium.id, {
      soldiers: 30_000,
      cannons: 20,
      food: 60_000,
      powder: 1000,
      equipment: 1000,
    });
    if (!raised.ok) throw new Error(raised.reason);
    const order = orderAttack(state, raised.value.id, 'konya');
    if (!order.ok) throw new Error(order.reason);
    const id = battleOf(state, raised.value);
    settleBattle(state, id, victory(state, 0.2));
    const question = state.decisions.find((entry) => entry.kind === 'RETREAT');
    expect(question).toBeDefined();
    if (question?.kind !== 'RETREAT') return;
    const options = retreatOptions(state, question.armyId)!;
    expect(options.soldiers).toBeGreaterThan(3000);
    expect(options.refuges[0]!.id).toBe('ankara');
    expect(checkState(state)).toEqual([]);
    const plan = planRetreat(state, question.armyId);
    const inside = castle ? 1000 : 0;
    const total = militaryOf(state, me.id).total;
    const result = orderRetreat(state, me.id, question.armyId, {
      ...plan,
      inside: { soldiers: inside, cannons: 0 },
    });
    expect(result.ok).toBe(true);
    expect(militaryOf(state, me.id).total).toBe(total);
    expect(state.decisions.some((entry) => entry.kind === 'RETREAT')).toBe(
      false,
    );
  });

  it('does not let more men into a castle than it holds', () => {
    const { state, byzantium, castle } = bursa();
    state.provinces.bursa!.garrison.soldiers = 60_000;
    const army = raise(state, 25_000, 100);
    orderAttack(state, army.id, 'bursa');
    settleBattle(state, battleOf(state, army), victory(state, 0.1));
    expect(castle.garrison.soldiers).toBeLessThanOrEqual(18_000);
    expect(militaryOf(state, byzantium.id).total).toBeGreaterThan(40_000);
  });
});

describe('sieges and supplies', () => {
  const besiege = (inside: number) => {
    const world = bursa();
    const { state, me, byzantium, castle } = world;
    state.provinces.bursa!.ownerId = me.id;
    landChanged(state);
    castle.garrison.soldiers = inside;
    castle.store.food = 20_000;
    const war = declareWar(state, me.id, byzantium.id);
    if (!war.ok) throw new Error(war.reason);
    const army = raise(state, 20_000, 60);
    army.provinceId = 'bursa';
    openSiege(state, army, castle, war.value);
    return { ...world, army };
  };

  it('feeds a crowded castle for fewer weeks than a small garrison', () => {
    const small = besiege(1000);
    const large = besiege(5000);
    const weeks = (w: typeof small) => w.state.sieges[w.castle.id]!.engine;
    expect(weeks(large).garrisonFood).toBeCloseTo(
      weeks(small).garrisonFood / 5,
      1,
    );
    expect(weeks(large).garrisonWater).toBeLessThan(weeks(small).garrisonWater);
    const eaten = [small, large].map((world) => {
      const before = world.castle.store.food;
      playSiegeWeek(world.state, world.castle.id, 'HOLD', 'FIGHT');
      return before - world.castle.store.food;
    });
    expect(eaten[1]!).toBeGreaterThan(eaten[0]! * 4);
  });

  it('burns powder on the walls and hurts the besiegers with it', () => {
    const { state, castle, army } = besiege(3000);
    castle.garrison.cannons = 40;
    castle.store.powder = 500;
    const before = armySoldiers(army);
    playSiegeWeek(state, castle.id, 'BOMBARD', 'FIGHT');
    expect(castle.store.powder).toBe(260);
    expect(armySoldiers(army)).toBeLessThan(before);
  });

  it('frees a garrison that surrenders under a white flag', () => {
    const { state, byzantium, castle } = besiege(3000);
    const before = militaryOf(state, byzantium.id).total;
    playSiegeWeek(state, castle.id, 'ACCEPT_PEACE', 'WHITE_FLAG');
    concludeSiege(state, castle.id);
    expect(castle.ownerId).toBe(state.playerId);
    expect(militaryOf(state, byzantium.id).total).toBe(before);
  });
});

describe('the economy behind the army', () => {
  it('casts more cannons where more is mined and more is paid', () => {
    const { state, me, byzantium } = testCampaign();
    const poor = foundryCapacity(state, me);
    for (const entry of Object.values(state.provinces)) {
      if (entry.ownerId === byzantium.id) entry.production *= 4;
    }
    expect(foundryCapacity(state, byzantium)).toBeGreaterThan(poor);
    const low = planMonth(state, me, {
      budget: { military: 20, social: 40, savings: 40 },
    }).ledger;
    const high = planMonth(state, me, {
      budget: { military: 60, social: 20, savings: 20 },
    }).ledger;
    expect(high.recruits).toBeGreaterThan(low.recruits);
    expect(high.cannons).toBeGreaterThan(low.cannons);
  });

  it('pays more for soldiers at war and recruits fewer for it', () => {
    const { state, me } = testCampaign();
    const peace = planMonth(state, me).ledger;
    raise(state, 15_000, 5);
    const war = planMonth(state, me).ledger;
    expect(peace.spent.war).toBe(0);
    expect(war.spent.war).toBeGreaterThan(200);
    expect(war.recruits).toBeLessThanOrEqual(peace.recruits);
  });

  it('gathers recruits in the capital, not in new armies', () => {
    const { state, me } = testCampaign();
    raise(state, 10_000, 0);
    const reserve = me.reserve.soldiers;
    closeMonth(state, me);
    expect(me.reserve.soldiers).toBeGreaterThan(reserve);
    expect(armiesOf(state, me.id)).toHaveLength(1);
  });

  it('stocks castles from the granaries of the realm, not from nothing', () => {
    const { state, me } = empire();
    const castle = Object.values(state.castles).find(
      (entry) => entry.ownerId === me.id,
    )!;
    castle.garrison.soldiers = 3000;
    castle.store.food = 0;
    me.store.food = 0;
    for (const entry of Object.values(state.provinces)) entry.farmland = 0;
    me.focus = { ...me.focus, food: 0 };
    me.budget = { military: 0, social: 50, savings: 50 };
    closeMonth(state, me);
    expect(castle.store.food).toBe(0);
  });
});
