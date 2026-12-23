import { describe, expect, it } from 'vitest';
import { checkState } from './audit.js';
import { advanceDay } from './clock.js';
import {
  aidOffer,
  changeRelation,
  proposePeace,
  relationLabel,
  relationOf,
  requestAlliance,
  requestTroops,
  sendEnvoy,
  sendGift,
  signAlliance,
} from './diplomacy.js';
import { testCampaign } from './fixtures.js';
import { militaryOf, powerOf, rankRealms } from './forces.js';
import { readSave, writeSave } from './save.js';
import { armySoldiers, pairKey, warBetween } from './state.js';
import {
  buy,
  closeMonth,
  planMonth,
  setBudget,
  setLocalTaxes,
  setTaxes,
  shiftBudget,
} from './treasury.js';
import { declareWar, raiseArmy, sendHome } from './war.js';

const days = (state: Parameters<typeof advanceDay>[0], count: number): void => {
  for (let day = 0; day < count; day += 1) advanceDay(state);
};

describe('the economy', () => {
  it('starts every empire on 40 / 30 / 30', () => {
    const { state } = testCampaign();
    for (const realm of Object.values(state.realms)) {
      expect(realm.budget).toEqual({ military: 40, social: 30, savings: 30 });
    }
  });

  it('grows the army by itself under the default budget', () => {
    const { state, me } = testCampaign();
    const plan = planMonth(state, me).ledger;
    expect(plan.balance).toBeGreaterThan(0);
    expect(plan.recruits).toBeGreaterThan(100);
    expect(plan.cannons).toBeGreaterThan(1);
  });

  it('applies exactly the month it forecast, and counts nothing twice', () => {
    const { state, me } = testCampaign();
    const { ledger } = planMonth(state, me);
    const parts = Object.entries(ledger.spent)
      .filter(([key]) => key !== 'total')
      .reduce((sum, [, value]) => sum + value, 0);
    expect(ledger.spent.total).toBeCloseTo(parts, 6);
    expect(ledger.balance).toBeCloseTo(
      ledger.income.total - ledger.spent.total,
      6,
    );
    // Wages come out of the military share, not on top of it.
    const military =
      ledger.spent.total - ledger.spent.social - ledger.spent.local;
    expect(military).toBeLessThanOrEqual(ledger.allocated.military + 1);
    const before = { ...me.store };
    const men = me.reserve.soldiers;
    closeMonth(state, me);
    expect(me.store.gold).toBeCloseTo(before.gold + ledger.balance, 6);
    expect(me.reserve.soldiers).toBe(men + ledger.recruits);
  });

  it('closes each month once, whatever the clock does', () => {
    const { state, me } = testCampaign();
    days(state, 29);
    expect(state.monthsDone).toBe(0);
    days(state, 1);
    expect(state.monthsDone).toBe(1);
    const gold = me.store.gold;
    days(state, 29);
    expect(me.store.gold).toBe(gold);
  });

  it('keeps budgets at 100% and refuses invalid ones', () => {
    const { me } = testCampaign();
    expect(setBudget(me, { military: 70, social: 15, savings: 15 }).ok).toBe(
      true,
    );
    expect(setBudget(me, { military: 70, social: 40, savings: 15 }).ok).toBe(
      false,
    );
    expect(setBudget(me, { military: 130, social: -15, savings: -15 }).ok).toBe(
      false,
    );
    for (const value of [0, 1, 33, 50, 99, 100]) {
      const next = shiftBudget(me.budget, 'social', value);
      expect(next.military + next.social + next.savings).toBe(100);
      expect(
        Math.min(next.military, next.social, next.savings),
      ).toBeGreaterThanOrEqual(0);
    }
  });

  it('makes high taxes pay now and cost goodwill later', () => {
    const { state, me } = testCampaign();
    const normal = planMonth(state, me).ledger;
    const high = planMonth(state, me, {
      taxes: { citizens: 40, market: 15, port: 12 },
    }).ledger;
    expect(high.income.total).toBeGreaterThan(normal.income.total);
    expect(high.satisfactionChange).toBeLessThan(normal.satisfactionChange);
    expect(setTaxes(me, { citizens: 90, market: 15, port: 12 }).ok).toBe(false);
  });

  it('taxes each province by its own policy', () => {
    const { state, me, karaman } = testCampaign();
    const base = planMonth(state, me).ledger.income.citizens;
    expect(
      setLocalTaxes(state, me.id, 'ankara', {
        citizens: 10,
        market: 5,
        port: 5,
      }).ok,
    ).toBe(true);
    expect(planMonth(state, me).ledger.income.citizens).toBeCloseTo(
      base / 2,
      3,
    );
    expect(setLocalTaxes(state, karaman.id, 'ankara', null).ok).toBe(false);
  });

  it('cannot buy an endless army, however rich', () => {
    const { state, me } = testCampaign();
    me.store.gold = 1e9;
    setBudget(me, { military: 100, social: 0, savings: 0 });
    const people = state.provinces.ankara!.population;
    for (let month = 0; month < 60; month += 1) {
      buy(state, me.id, 'soldiers', 100_000);
      closeMonth(state, me);
    }
    expect(militaryOf(state, me.id).total).toBeLessThan(people * 0.1 + 11_000);
    expect(buy(state, me.id, 'soldiers', 1e6).ok).toBe(false);
  });

  it('survives bankruptcy without negative numbers', () => {
    const { state, me } = testCampaign();
    me.store.gold = 0;
    me.store.food = 0;
    me.reserve.soldiers = 200_000;
    for (let month = 0; month < 24; month += 1) closeMonth(state, me);
    expect(checkState(state)).toEqual([]);
    expect(me.reserve.soldiers).toBeLessThan(200_000);
  });
});

describe('diplomacy', () => {
  it('names the levels of friendship', () => {
    expect([0, 20, 21, 41, 61, 75, 76, 90].map(relationLabel)).toEqual([
      'Hostile',
      'Hostile',
      'Unfriendly',
      'Neutral',
      'Friendly',
      'Friendly',
      'Close relationship',
      'Strong friendship',
    ]);
  });

  it('needs more than 75 for an alliance, and may still be refused', () => {
    const { state, me, karaman } = testCampaign();
    const key = pairKey(me.id, karaman.id);
    state.relations[key] = 75;
    const refused = requestAlliance(state, me.id, karaman.id);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toContain('above 75');
    state.relations[key] = 76;
    const weak = requestAlliance(state, me.id, karaman.id);
    state.cooldowns = {};
    state.relations[key] = 92;
    expect(requestAlliance(state, me.id, karaman.id).ok || weak.ok).toBe(true);
  });

  it('cannot be hurried with a stream of envoys or gifts', () => {
    const { state, me, karaman } = testCampaign();
    const start = relationOf(state, me.id, karaman.id);
    expect(sendEnvoy(state, me.id, karaman.id).ok).toBe(true);
    expect(sendGift(state, me.id, karaman.id, 5000).ok).toBe(true);
    const after = relationOf(state, me.id, karaman.id);
    for (let i = 0; i < 20; i += 1) {
      expect(sendEnvoy(state, me.id, karaman.id).ok).toBe(false);
      expect(sendGift(state, me.id, karaman.id, 5000).ok).toBe(false);
    }
    expect(relationOf(state, me.id, karaman.id)).toBe(after);
    expect(after - start).toBeLessThan(32);
  });

  it('lends real soldiers and gets the survivors back', () => {
    const { state, me, karaman, byzantium } = testCampaign();
    for (const realm of Object.values(state.realms)) realm.ambition = -1e6;
    signAlliance(state, me.id, karaman.id);
    changeRelation(state, me.id, karaman.id, 60);
    const raised = raiseArmy(state, me.id, {
      soldiers: 4000,
      cannons: 0,
      food: 6000,
      powder: 0,
      equipment: 4000,
    });
    if (!raised.ok) throw new Error(raised.reason);
    const army = raised.value;
    const offer = aidOffer(state, karaman.id, me.id);
    expect(offer.soldiers).toBeGreaterThan(200);
    const total = militaryOf(state, karaman.id).total;
    const reserve = karaman.reserve.soldiers;
    expect(requestTroops(state, me.id, karaman.id, army.id).ok).toBe(true);
    expect(karaman.reserve.soldiers).toBe(reserve - offer.soldiers);
    expect(militaryOf(state, karaman.id).total).toBe(total);
    // The same men cannot be promised twice.
    expect(requestTroops(state, me.id, karaman.id, army.id).ok).toBe(false);

    for (let day = 0; day < 60 && army.contingents.length < 2; day += 1) {
      advanceDay(state);
    }
    expect(army.contingents).toHaveLength(2);
    expect(armySoldiers(army)).toBe(4000 + offer.soldiers);
    // They still belong to their own empire.
    expect(militaryOf(state, me.id).deployed).toBe(4000);
    expect(militaryOf(state, karaman.id).lent).toBe(offer.soldiers);

    sendHome(state, army);
    days(state, 60);
    expect(militaryOf(state, karaman.id).lent).toBe(0);
    expect(militaryOf(state, karaman.id).deployed).toBe(0);
    expect(byzantium.alive).toBe(true);
    expect(checkState(state)).toEqual([]);
  });

  it('ends a war with a truce and leaves conquests where they are', () => {
    const { state, me, karaman } = testCampaign();
    const war = declareWar(state, me.id, karaman.id);
    expect(war.ok).toBe(true);
    karaman.weariness = 100;
    expect(proposePeace(state, me.id, karaman.id, 'OFFER_TRIBUTE').ok).toBe(
      true,
    );
    expect(warBetween(state, me.id, karaman.id)).toBeUndefined();
    const again = declareWar(state, me.id, karaman.id);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toMatch(/truce/i);
  });

  it('does not allow war on an empire that cannot be reached', () => {
    const { state, me } = testCampaign();
    const athens = state.provinces.athens!.ownerId;
    const refused = declareWar(state, me.id, athens);
    expect(refused.ok).toBe(false);
  });
});

describe('the world', () => {
  it('is identical for the same seed and stays consistent for years', () => {
    const one = testCampaign({ seed: 'same' }).state;
    const two = testCampaign({ seed: 'same' }).state;
    for (let month = 0; month < 48; month += 1) {
      days(one, 30);
      days(two, 30);
      // An absent player: only real battles wait for him.
      for (const state of [one, two]) {
        state.decisions = state.decisions.filter((e) => e.kind === 'BATTLE');
      }
      expect(checkState(one)).toEqual([]);
    }
    expect(writeSave(one)).toBe(writeSave(two));
    expect(rankRealms(one)[0]!.total).toBeGreaterThan(0);
    expect(powerOf(one, one.playerId).total).toBeGreaterThan(0);
  });

  it('saves and loads without changing anything, and rejects damaged files', () => {
    const { state } = testCampaign();
    days(state, 45);
    const text = writeSave(state);
    const loaded = readSave(text);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(writeSave(loaded.value)).toBe(text);
    // The loaded world lives on like the one that was saved.
    days(loaded.value, 60);
    expect(checkState(loaded.value)).toEqual([]);
    expect(loaded.value.monthsDone).toBe(3);

    const broken = JSON.parse(text);
    broken.realms[broken.playerId].reserve.soldiers = -50;
    for (const file of [
      'not json',
      '{}',
      'null',
      JSON.stringify({ ...JSON.parse(text), version: 9 }),
      JSON.stringify(broken),
      JSON.stringify({ format: 'empire-campaign', version: 1 }),
    ]) {
      expect(readSave(file).ok).toBe(false);
    }
  });
});
