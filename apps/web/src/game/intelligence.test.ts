import { describe, it, expect } from 'vitest';
import {
  createCampaign,
  defaultExpedition,
  attackEstimate,
  adviceFor,
  lastReport,
  raiseArmy,
  orderAttack,
  advanceDay,
  advanceUntil,
  armyVisible,
  armySoldiers,
  sendScouts,
  patrolCost,
  haltArmy,
  slowAdvance,
  mobilise,
  sidesOf,
  coverIn,
  strengthOfPools,
  winChance,
  readSave,
  writeSave,
  answer,
  type GameState,
  type Outcome,
} from '@empire/domain';
import { DISTRICTS } from './world.js';

const id = (name: string) => DISTRICTS.find((d) => d.name === name)!.id;
const annaba = id('Annaba');
const start = () =>
  createCampaign(DISTRICTS, { cityId: id('Tunis'), seed: 'map' });
function unwrap<T>(result: Outcome<T>) {
  if (!result.ok) throw Error(result.reason);
  return result.value;
}
function depart(s: GameState) {
  const { levy, strength } = defaultExpedition(s);
  const army = unwrap(raiseArmy(s, s.playerId, levy));
  const mission = unwrap(orderAttack(s, army.id, annaba));
  expect(mission.briefing).toMatchObject(
    attackEstimate(s, annaba, strength, mission.arriveDay - s.day)!,
  );
  return army;
}
function arrival(s: GameState) {
  const sightings = [];
  while (advanceUntil(s, 45) < 45) {
    const d = s.decisions[0]!;
    if (d.kind === 'BATTLE') {
      const battle = s.battles[d.battleId]!;
      const sides = sidesOf(s, battle)!;
      return {
        sightings,
        day: s.day,
        brief: battle.briefing,
        defenders: sides.defenders.reduce((n, p) => n + p.troops.soldiers, 0),
        odds: winChance(
          strengthOfPools(sides.attackers),
          strengthOfPools(sides.defenders) * coverIn(s, battle),
        ),
        fatigue: sides.army.fatigue,
        health: sides.army.health,
      };
    }
    if (d.kind === 'COLUMN') sightings.push(d.soldiers);
    answer(s, d.id);
  }
  throw Error('No battle');
}
describe('Tunis to Annaba', () => {
  it('keeps the estimate independent of orders and persists both sightings and departure', () => {
    const s = start();
    const advice = adviceFor(s).find((a) => a.id === 'attack-' + annaba)!;
    expect(advice.text).toContain('39%');
    const army = depart(s);
    const m = army.mission!;
    expect(m.arriveDay).toBe(17);
    expect(m.briefing!.relief!.soldiers).toBe(15825);
    advanceDay(s);
    const columns = Object.values(s.armies).filter(
      (a) => a !== army && a.mission?.provinceId === annaba,
    );
    expect(columns).toHaveLength(2);
    expect(columns.every((a) => !armyVisible(s, a))).toBe(true);
    const strength = defaultExpedition(s).strength;
    const before = attackEstimate(s, annaba, strength, 17);
    const quiet = structuredClone(s);
    for (const col of columns) unwrap(haltArmy(quiet, col.id));
    expect(attackEstimate(quiet, annaba, strength, 17)).toEqual(before);
    const alone = arrival(quiet);
    expect(alone.sightings).toEqual([]);
    expect(alone.defenders).toBe(3286);
    expect(alone.odds).toBeGreaterThan(0.97);
    advanceUntil(s, 17);
    expect(s.day).toBe(5);
    expect(s.decisions[0]).toMatchObject({ kind: 'COLUMN', soldiers: 2600 });
    const loaded = unwrap(readSave(writeSave(s)));
    const real = arrival(s);
    const replay = arrival(loaded);
    expect(real.sightings).toEqual([2600, 14000]);
    expect(replay.sightings).toEqual(real.sightings);
    expect(replay.odds).toBeCloseTo(real.odds, 6);
    expect(replay.brief!.relief!.odds).toBeCloseTo(real.brief!.relief!.odds, 3);
    expect(real.defenders).toBe(19873);
    expect(real.odds).toBeCloseTo(0.22155, 4);
    expect(real.health).toBeCloseTo(89.58);
    expect(real.fatigue).toBeCloseTo(22.1);
    expect(real.brief).toEqual(m.briefing);
  });
  it('ages an observation, charges for a patrol and restores pending reconnaissance', () => {
    const s = start();
    advanceUntil(s, 15);
    expect(
      adviceFor(s).find((a) => a.id === 'attack-' + annaba)?.text,
    ).toContain('stale');
    const stale = structuredClone(s);
    depart(stale);
    expect(arrival(stale).brief?.source).toContain('stale');
    const me = s.realms[s.playerId]!;
    const food = me.store.food;
    expect(unwrap(sendScouts(s, annaba))).toBe(17);
    expect(sendScouts(s, annaba).ok).toBe(false);
    expect(me.store.food).toBeCloseTo(food - patrolCost.food);
    advanceDay(s);
    const loaded = unwrap(readSave(writeSave(s)));
    expect(lastReport(loaded, annaba)?.day).toBe(0);
    advanceDay(loaded);
    expect(lastReport(loaded, annaba)?.day).toBe(17);
    expect(lastReport(loaded, annaba)?.local.soldiers).toBe(3200);
    expect(attackEstimate(loaded, annaba, 10, 17)?.source).toContain('high');
    expect(attackEstimate(loaded, annaba, 10, 1)?.relief).toBeNull();
    me.store.food = 0;
    advanceDay(s);
    expect(sendScouts(s, annaba).ok).toBe(false);
  });
  it('allows a slower march, actual support or an orderly withdrawal', () => {
    const s = start();
    const army = depart(s);
    advanceUntil(s, 17);
    const slow = structuredClone(s),
      back = structuredClone(s);
    expect(unwrap(slowAdvance(slow, army.id))).toBe(23);
    expect(slow.armies[army.id]!.pace).toBe('CAREFUL');
    expect(slow.armies[army.id]!.mission!.startDay).toBe(0);
    expect(arrival(unwrap(readSave(writeSave(slow)))).day).toBe(23);
    unwrap(haltArmy(back, army.id));
    expect(back.armies[army.id]!.mission?.kind).not.toBe('ATTACK');
    unwrap(
      mobilise(
        s,
        s.playerId,
        [{ from: { kind: 'CAPITAL' }, soldiers: 500, cannons: 0 }],
        { kind: 'ARMY', id: army.id },
      ),
    );
    arrival(s);
    expect(armySoldiers(army)).toBe(16500);
  });
  it('migrates a campaign saved in transit without inventing departure data', () => {
    const s = start();
    const army = depart(s);
    delete s.intelligence;
    delete army.mission!.briefing;
    const loaded = unwrap(readSave(writeSave(s)));
    expect(lastReport(loaded, annaba)?.day).toBe(s.day);
    expect(loaded.armies[army.id]!.mission?.briefing).toBeUndefined();
    expect(arrival(loaded)).toMatchObject({
      day: 17,
      sightings: [2600, 14000],
    });
    const invalid = start();
    lastReport(invalid, annaba)!.day = 100;
    expect(readSave(writeSave(invalid)).ok).toBe(false);
  });
});
