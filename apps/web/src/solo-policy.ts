import type { EmpireEconomy, WorldEvent } from '@empire/domain';
export type Society = { population: number; support: number; fatigue: number };
export type Invasion = {
  attacker: string;
  territory: string;
  group?: string[];
  ally?: string;
};
export interface Council {
  founded?: number;
  decisionYear?: number;
  atlas?: boolean;
  relations?: Record<string, number>;
  lastAid?: Record<string, number>;
  envoys?: Record<string, number>;
  player: string;
  people: Record<string, Society>;
  pending: Invasion | null;
  report: string;
  tax: number;
}
export function lastCouncil(events: readonly WorldEvent[]) {
  return events
    .filter((e) => e.metadata.soloV2)
    .sort((a, b) => b.year - a.year || b.sequence - a.sequence)[0];
}
export function population(e: EmpireEconomy): Society {
  return { population: Math.round(e.manpower * 10), support: 72, fatigue: 0 };
}
const recruitsCost = (spent: number, army: boolean) =>
  army ? Math.ceil(spent / 6) : 0;
const clamp = (n: number) => Math.min(100, Math.max(0, n));
export function budget(
  e: EmpireEconomy,
  s: Society,
  tax: number,
  policy: string,
  war: boolean,
  lands: number,
  year: number,
) {
  const upkeep = Math.round(
    e.manpower * 0.85 + e.cannons * 1.5 + s.population * 0.04,
  );
  const revenue = Math.round(
    e.income *
      (tax / 20) *
      (0.55 + s.support / 160) *
      (0.85 + 0.15 * Math.sqrt(lands)),
  );
  const grain = Math.round(
    (1 + 0.08 * Math.sqrt(Math.max(0, lands - 1))) *
      e.harvest *
      ([0.78, 1, 1.22, 1, 0.93][year % 5] ?? 1),
  );
  const consumption = Math.ceil(s.population * 0.09 + e.manpower * 0.45);
  const intensive = policy === 'arsenal';
  const investment =
    policy === 'repos'
      ? 0
      : Math.max(45, Math.round(e.income * (intensive ? 1 : 0.5)));
  const spent = investment <= e.treasury ? investment : 0;
  const aid = spent && policy === 'aide',
    farm = spent && policy === 'fermes',
    army = spent && (policy === 'armée' || intensive);
  const balance = revenue - upkeep - spent,
    food = grain - consumption - recruitsCost(spent, !!army);
  const hunger = Math.max(0, -food - e.food),
    debt = Math.max(0, -balance - e.treasury);
  const fatigue = clamp(s.fatigue + (war ? 17 : -10));
  const support = clamp(
    s.support +
      (20 - tax) * 0.7 +
      3 +
      (aid ? 10 : 0) -
      Math.ceil(fatigue / 12) -
      (hunger ? 16 : 0) -
      (debt ? 12 : 0),
  );
  const recruits = army
    ? Math.min(
        Math.floor(s.population * 0.06),
        Math.max(1, Math.floor(spent / 24)),
      )
    : 0;
  const people = {
    population: Math.max(
      1,
      Math.round(
        s.population *
          (1 +
            (support >= 60 ? 0.012 : 0) -
            (war ? 0.008 : 0) -
            (hunger ? 0.04 : 0)),
      ) - recruits,
    ),
    support,
    fatigue,
  };
  // economiesAt already credits normal income and harvest each year.
  const delta: Partial<EmpireEconomy> = {
    treasury: balance - e.income,
    food: food - e.harvest,
    harvest: farm ? Math.ceil(e.harvest * 0.12) : 0,
    manpower: recruits - (hunger || debt ? Math.ceil(e.manpower * 0.09) : 0),
    readiness:
      (army ? (intensive ? 9 : 5) : 0) +
      (support < 40 ? -12 : 0) -
      Math.ceil(fatigue / 10),
    cannons: army ? Math.max(1, Math.floor(spent / 48)) : 0,
  };
  return { people, delta, investment, spent, balance, food, hunger, debt };
}
export function strategy(
  e: EmpireEconomy,
  s: Society,
  enemy: EmpireEconomy,
  year: number,
) {
  const policy =
    s.support < 55
      ? 'aide'
      : e.food < e.harvest * 1.4
        ? 'fermes'
        : e.readiness < 75 || e.manpower < enemy.manpower
          ? 'armée'
          : 'repos';
  const tax = s.support < 60 ? 10 : e.treasury < e.income ? 30 : 20;
  const attack =
    s.fatigue < 62 &&
    s.support >= 40 &&
    e.treasury > 80 &&
    e.food > 20 &&
    e.manpower >= 5 &&
    e.readiness >= 35 &&
    (year % 3 === 0 ||
      e.manpower * e.readiness >= enemy.manpower * enemy.readiness * 0.8);
  return { policy, tax, attack };
}
