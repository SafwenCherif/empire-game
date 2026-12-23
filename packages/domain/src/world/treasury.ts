import { militaryOf, satisfactionOf } from './forces.js';
import { WORLD_RULES } from './rules.js';
import {
  castlesOf,
  cityTroops,
  clamp,
  done,
  provincesOf,
  refuse,
  type Budget,
  type GameState,
  type MilitaryFocus,
  type MonthLedger,
  type Outcome,
  type Province,
  type Realm,
  type Stores,
  type TaxRates,
} from './state.js';

/**
 * The monthly economy. `planMonth` works a month out without changing
 * anything, so the forecast a player sees is the very calculation that
 * `closeMonth` applies when the month ends.
 */

export interface PolicyPreview {
  budget?: Budget;
  focus?: MilitaryFocus;
  taxes?: TaxRates;
  /** Local taxes to try out, by province (null = follow the empire). */
  local?: Record<string, TaxRates | null>;
}

export interface ProvinceMonth {
  province: Province;
  taxes: TaxRates;
  citizens: number;
  market: number;
  port: number;
  production: number;
  income: number;
  food: number;
  satisfactionTarget: number;
}

interface MonthPlan {
  ledger: MonthLedger;
  provinces: ProvinceMonth[];
  /** Money for the local reserve of each province. */
  local: number[];
  unpaid: number;
  hungry: boolean;
}

/** Share of its taxes a conquered province already pays, 0.4 to 1. */
export function integrationOf(state: GameState, province: Province): number {
  if (province.conqueredDay === null) return 1;
  const months = (state.day - province.conqueredDay) / WORLD_RULES.daysPerMonth;
  return clamp(
    0.4 + (0.6 * months) / WORLD_RULES.conquest.integrationMonths,
    0.4,
    1,
  );
}

/** Castles in a province that somebody else still holds. */
export const hostileCastles = (state: GameState, province: Province) =>
  province.castleIds
    .map((id) => state.castles[id]!)
    .filter((castle) => castle.ownerId !== province.ownerId);

export function provinceMonth(
  state: GameState,
  province: Province,
  taxes: TaxRates,
): Omit<ProvinceMonth, 'satisfactionTarget'> {
  const { wealthPerCitizen } = WORLD_RULES;
  const mood = clamp(0.62 + 0.0055 * province.satisfaction, 0.62, 1.12);
  const blocked = hostileCastles(state, province).length > 0 ? 0.8 : 1;
  const owner = state.realms[province.ownerId]!;
  const size = provincesOf(state, owner.id).length;
  const order = 1 / (1 + WORLD_RULES.distanceLoss * Math.max(0, size - 1));
  const calm = integrationOf(state, province) * mood * blocked * order;
  const citizens =
    ((province.population * wealthPerCitizen * taxes.citizens) / 100) * calm;
  const market =
    ((province.market * province.marketHealth * taxes.market) / 100) * calm;
  const port =
    ((province.harbour * province.portHealth * taxes.port) / 100) * calm;
  const production =
    province.production * calm +
    (owner.capitalId === province.id ? WORLD_RULES.crownIncome * mood : 0);
  return {
    province,
    taxes,
    citizens,
    market,
    port,
    production,
    income: citizens + market + port + production,
    food: province.farmland * (0.75 + 0.25 * calm),
  };
}

export function planMonth(
  state: GameState,
  realm: Realm,
  preview: PolicyPreview = {},
): MonthPlan {
  const rules = WORLD_RULES;
  const budget = preview.budget ?? realm.budget;
  const focus = preview.focus ?? realm.focus;
  const taxes = preview.taxes ?? realm.taxes;
  const lands = provincesOf(state, realm.id);
  const months = lands.map((province) => {
    const local =
      preview.local && province.id in preview.local
        ? preview.local[province.id]!
        : province.taxes;
    return provinceMonth(state, province, local ?? taxes);
  });
  const sum = (pick: (entry: (typeof months)[number]) => number): number =>
    months.reduce((total, entry) => total + pick(entry), 0);
  const income = {
    citizens: sum((entry) => entry.citizens),
    market: sum((entry) => entry.market),
    port: sum((entry) => entry.port),
    production: sum((entry) => entry.production),
    total: 0,
  };
  income.total =
    income.citizens + income.market + income.port + income.production;

  const force = militaryOf(state, realm.id);
  const population = lands.reduce((all, entry) => all + entry.population, 0);
  const mood = satisfactionOf(state, realm.id);
  const notes: string[] = [];
  const allocated = {
    military: (income.total * budget.military) / 100,
    social: (income.total * budget.social) / 100,
    savings: (income.total * budget.savings) / 100,
  };

  // Paying the army comes before anything new is bought.
  // Soldiers away from home cost more: that is what a war costs every month.
  const abroad =
    (force.deployed + force.lent) * rules.soldierPay * rules.fieldPay;
  const wages =
    force.total * rules.soldierPay +
    force.cannons * rules.cannonUpkeep +
    abroad;
  const purse = Math.max(0, realm.store.gold) + income.total;
  const upkeep = Math.min(wages, purse);
  const unpaid = wages - upkeep;
  if (unpaid > 1) {
    notes.push('There is not enough gold to pay the army: soldiers desert.');
  } else if (wages > allocated.military) {
    notes.push(
      'Paying the army costs more than the whole military budget. The treasury covers the rest, and nobody new is recruited.',
    );
  }
  const social = Math.min(allocated.social, purse - upkeep);
  const free = Math.max(
    0,
    Math.min(allocated.military - upkeep, purse - upkeep - social),
  );
  const weight =
    focus.recruits +
    focus.cannons +
    focus.equipment +
    focus.food +
    focus.powder;
  // Bread before guns: a shortfall in the granaries is made good first.
  const harvest = sum((entry) => entry.food);
  const eaters = force.total - force.deployed - force.lent;
  const hunger = eaters * rules.homeRation;
  const lean = realm.store.food < force.total * rules.homeRation * 6;
  const bread = lean
    ? Math.min(
        free * 0.7,
        Math.max(0, hunger * 1.15 - harvest) * rules.foodCost,
      )
    : 0;
  const part = (key: keyof MilitaryFocus): number =>
    weight > 0 ? ((free - bread) * focus[key]) / weight : 0;

  // Recruits: limited by money, by willing men and by what the land can bear.
  const eager = clamp(0.35 + mood / 100, 0.35, 1.2);
  const limit = armsLimit(state, realm);
  const room = Math.max(0, limit - force.total);
  // The fuller the ranks already are, the fewer men are left to enlist.
  const willing =
    population *
    rules.recruitShare *
    eager *
    clamp((1.25 * room) / Math.max(1, limit), 0, 1);
  const funded = part('recruits') / rules.recruitCost;
  const recruits = Math.floor(Math.max(0, Math.min(funded, willing, room)));
  if (room < 1 && funded > 1) {
    notes.push(
      'The land cannot spare more men: no recruits until the population grows or the empire does.',
    );
  } else if (funded > willing * 1.02 && willing > 0) {
    notes.push('More men are paid for than are willing to enlist.');
  }

  const foundries = foundryCapacity(state, realm);
  const served = Math.max(
    0,
    force.total / rules.soldiersPerCannon + 10 - force.cannons,
  );
  const paidGuns = part('cannons') / rules.cannonCost;
  const cannons = Math.min(paidGuns, foundries, served);
  if (served < 1 && paidGuns > 1) {
    notes.push(
      'The army has as many cannons as it can serve. Recruit more soldiers before casting more.',
    );
  } else if (paidGuns > foundries * 1.05) {
    notes.push(
      `The foundries can cast at most ${foundries.toFixed(1)} cannons a month. Mines and workshops in new cities raise this.`,
    );
  }
  const men = Math.max(1, force.total);
  const equipment = Math.min(
    part('equipment') / rules.equipmentCost,
    Math.max(0, men * 0.6 - realm.store.equipment),
  );
  const powder = Math.min(
    part('powder') / rules.powderCost,
    Math.max(
      0,
      (force.cannons + 5) * rules.powderPerBattle * 10 - realm.store.powder,
    ),
  );

  // Food: the harvest first, then what the budget can buy.
  const spoiled = realm.store.food * rules.spoilage;
  const wanted = Math.max(0, men * rules.fieldRation * 8 - realm.store.food);
  const foodBought = Math.min((bread + part('food')) / rules.foodCost, wanted);
  const eaten = Math.min(hunger, realm.store.food + harvest + foodBought);
  const hungry = eaten < hunger - 1;
  if (hungry) notes.push('The granaries are empty: garrisons go hungry.');

  // A slice of the savings stays in the provinces as local reserves.
  const spare = Math.max(0, purse - upkeep - social - free);
  const localPot = Math.min(allocated.savings * rules.localReserveShare, spare);
  const local = months.map((entry) => {
    const castles = entry.province.castleIds
      .map((id) => state.castles[id]!)
      .filter((castle) => castle.ownerId === realm.id);
    const held =
      entry.province.store.gold +
      castles.reduce((all, castle) => all + castle.store.gold, 0);
    const wish =
      income.total > 0 ? (localPot * entry.income) / income.total : 0;
    return Math.min(
      wish,
      Math.max(0, entry.income * rules.localReserveMonths - held),
    );
  });

  const warCost = wages > 0 ? (abroad * upkeep) / wages : 0;
  const spent = {
    upkeep: upkeep - warCost,
    war: warCost,
    recruits: recruits * rules.recruitCost,
    cannons: cannons * rules.cannonCost,
    equipment: equipment * rules.equipmentCost,
    food: foodBought * rules.foodCost,
    powder: powder * rules.powderCost,
    social,
    local: local.reduce((all, entry) => all + entry, 0),
    total: 0,
  };
  spent.total =
    spent.upkeep +
    spent.war +
    spent.recruits +
    spent.cannons +
    spent.equipment +
    spent.food +
    spent.powder +
    spent.social +
    spent.local;

  // People: what each province's satisfaction is drifting towards.
  const need = (population / 1000) * rules.social.needPerThousand;
  const care = need > 0 ? clamp(social / need, 0, 1.6) : 0;
  const provinces = months.map((entry) => ({
    ...entry,
    satisfactionTarget: clamp(
      54 +
        17 * Math.min(1, care) +
        8 * Math.max(0, care - 1) +
        (rules.taxes.citizens - entry.taxes.citizens) *
          (entry.taxes.citizens > rules.taxes.citizens ? 1.25 : 0.9) +
        (rules.taxes.market - entry.taxes.market) * 0.3 +
        (rules.taxes.port - entry.taxes.port) * 0.15 -
        realm.weariness * 0.28 -
        (1 - integrationOf(state, entry.province)) * 30 -
        (hostileCastles(state, entry.province).length > 0 ? 6 : 0) -
        (hungry ? 12 : 0) -
        (unpaid > 1 ? 8 : 0) +
        Math.min(
          4,
          (cityTroops(state, entry.province).soldiers /
            Math.max(1, entry.province.population)) *
            400,
        ),
      2,
      98,
    ),
  }));
  const drift = provinces.reduce(
    (all, entry) =>
      all +
      (entry.satisfactionTarget - entry.province.satisfaction) *
        0.14 *
        entry.province.population,
    0,
  );
  const satisfactionChange = population > 0 ? drift / population : 0;
  const growth = provinces.reduce(
    (all, entry) =>
      all +
      entry.province.population *
        rules.populationGrowth *
        clamp((entry.province.satisfaction - 25) / 45, -0.6, 1.5) *
        (hungry ? -1 : 1),
    0,
  );

  const balance = income.total - spent.total;
  return {
    provinces,
    local,
    unpaid,
    hungry,
    ledger: {
      income,
      allocated,
      spent,
      balance,
      treasury: Math.max(0, realm.store.gold + balance),
      recruits,
      cannons,
      equipment,
      powder,
      foodHarvest: harvest,
      foodBought,
      foodEaten: eaten,
      foodSpoiled: spoiled,
      foodChange: harvest + foodBought - eaten - spoiled,
      populationChange: growth - recruits,
      satisfaction: mood,
      satisfactionChange,
      notes,
    },
  };
}

/** Most soldiers an empire can keep under arms in all. */
export const armsLimit = (state: GameState, realm: Realm): number =>
  provincesOf(state, realm.id).reduce(
    (sum, entry) => sum + entry.population,
    0,
  ) *
    WORLD_RULES.armsShare +
  (realm.capitalId ? WORLD_RULES.standingArmy : 0);

/** Cannons the realm's mines and workshops can turn out in one month. */
export const foundryCapacity = (state: GameState, realm: Realm): number =>
  realm.capitalId === null
    ? 0
    : WORLD_RULES.foundry.base +
      provincesOf(state, realm.id).reduce(
        (sum, entry) => sum + entry.production,
        0,
      ) /
        WORLD_RULES.foundry.production;

/**
 * Tops up a local granary from the harvest of the realm. Nothing is created:
 * what goes into a castle's cellars leaves the central stores.
 */
function fillGranary(realm: Realm, store: Stores, cap: number): void {
  const wanted = Math.min(cap - store.food, cap / 6);
  if (wanted <= 0) return;
  const given = Math.min(wanted, realm.store.food * 0.08);
  realm.store.food -= given;
  store.food += given;
}

/** Applies one month to one empire. Called by the clock, once per month. */
export function closeMonth(state: GameState, realm: Realm): void {
  const rules = WORLD_RULES;
  const plan = planMonth(state, realm);
  const { ledger } = plan;
  const lands = plan.provinces.map((entry) => entry.province);
  const population = lands.reduce((sum, entry) => sum + entry.population, 0);

  realm.store.gold = ledger.treasury;
  realm.store.food = Math.max(0, realm.store.food + ledger.foodChange);
  realm.store.powder += ledger.powder;
  // Recruits are armed as they enlist.
  realm.store.equipment += ledger.equipment + ledger.recruits;
  realm.reserve.soldiers += ledger.recruits;
  realm.foundry += ledger.cannons;
  const cast = Math.floor(realm.foundry + 1e-9);
  realm.foundry -= cast;
  realm.reserve.cannons += cast;

  plan.provinces.forEach((entry, index) => {
    const { province } = entry;
    // Money that stays in the region: 30% in the city, 70% in its castles.
    const castles = province.castleIds
      .map((id) => state.castles[id]!)
      .filter((castle) => castle.ownerId === realm.id);
    const saved = plan.local[index]!;
    const toCastles = castles.length > 0 ? saved * (1 - rules.cityShare) : 0;
    province.store.gold += saved - toCastles;
    for (const castle of castles)
      castle.store.gold += toCastles / castles.length;

    // Trade suffers slowly under heavy taxes and recovers under light ones.
    const settle = (health: number, tax: number, fair: number): number =>
      health +
      (clamp(1.08 - Math.max(0, tax - fair) * 0.018, 0.4, 1.12) - health) *
        0.08;
    province.marketHealth = settle(
      province.marketHealth,
      entry.taxes.market,
      18,
    );
    province.portHealth = settle(province.portHealth, entry.taxes.port, 15);
    // Public works pay off over the years.
    province.market *=
      1 +
      0.0009 *
        clamp(
          ledger.spent.social /
            Math.max(1, (population / 1000) * rules.social.needPerThousand),
          0,
          1.5,
        );

    const mood = province.satisfaction;
    const growth =
      province.population *
      rules.populationGrowth *
      clamp((mood - 25) / 45, -0.6, 1.5) *
      (plan.hungry ? -1 : 1);
    const enlisted =
      population > 0 ? (ledger.recruits * province.population) / population : 0;
    province.population = Math.max(
      1000,
      Math.round(province.population + growth - enlisted),
    );
    province.satisfaction = clamp(
      mood + (entry.satisfactionTarget - mood) * 0.14,
      0,
      100,
    );
  });

  // Castles are kept stocked and their walls mended, unless besieged.
  for (const castle of castlesOf(state, realm.id)) {
    if (state.sieges[castle.id]) continue;
    fillGranary(
      realm,
      castle.store,
      Math.min(
        castle.garrison.soldiers * rules.fieldRation * 6 + 200,
        rules.castleRoom[castle.tier] *
          rules.fieldRation *
          rules.castleStoreMonths,
      ),
    );
    castle.wall = Math.min(100, castle.wall + 9);
  }
  for (const province of lands) {
    fillGranary(
      realm,
      province.store,
      province.garrison.soldiers * rules.fieldRation * 6 + 200,
    );
  }

  // Unpaid soldiers go home; well-funded ones drill.
  if (plan.unpaid > 1) {
    const share = clamp(
      (plan.unpaid /
        Math.max(1, plan.unpaid + ledger.spent.upkeep + ledger.spent.war)) *
        0.12,
      0,
      0.12,
    );
    const leaving = Math.floor(realm.reserve.soldiers * share);
    realm.reserve.soldiers -= leaving;
    if (lands[0]) lands[0].population += leaving;
    realm.training = clamp(realm.training - 1.5, 20, 95);
  } else {
    const goal = 50 + realm.budget.military * 0.42;
    realm.training = clamp(
      realm.training + clamp(goal - realm.training, -0.5, 0.7),
      20,
      95,
    );
  }
  realm.weariness = clamp(realm.weariness - 1.6, 0, 100);
  realm.emergency = { soldiers: 0, cannons: 0 };
  realm.ledger = ledger;
}

// ---------------------------------------------------------- player policies

const whole = (value: number): boolean =>
  Number.isFinite(value) && value >= 0 && value <= 100;

export function setBudget(realm: Realm, budget: Budget): Outcome {
  const { military, social, savings } = budget;
  if (![military, social, savings].every(whole)) {
    return refuse('Each share must be between 0% and 100%.');
  }
  if (Math.round(military + social + savings) !== 100) {
    return refuse('The three shares must add up to exactly 100%.');
  }
  realm.budget = { military, social, savings };
  return done(undefined);
}

/** Changes one share and lets the other two make room, keeping 100%. */
export function shiftBudget(
  budget: Budget,
  key: keyof Budget,
  value: number,
): Budget {
  const next = Math.round(clamp(value, 0, 100));
  const others = (['military', 'social', 'savings'] as const).filter(
    (entry) => entry !== key,
  ) as [keyof Budget, keyof Budget];
  const rest = 100 - next;
  const before = budget[others[0]] + budget[others[1]];
  const first =
    before > 0
      ? Math.round((rest * budget[others[0]]) / before)
      : Math.round(rest / 2);
  return {
    ...budget,
    [key]: next,
    [others[0]]: first,
    [others[1]]: rest - first,
  };
}

export function setFocus(realm: Realm, focus: MilitaryFocus): Outcome {
  if (!Object.values(focus).every(whole)) {
    return refuse('Each part must be between 0 and 100.');
  }
  realm.focus = { ...focus };
  return done(undefined);
}

const validTaxes = (taxes: TaxRates): boolean =>
  [taxes.citizens, taxes.market, taxes.port].every(
    (rate) => Number.isFinite(rate) && rate >= 0 && rate <= WORLD_RULES.maxTax,
  );

export function setTaxes(realm: Realm, taxes: TaxRates): Outcome {
  if (!validTaxes(taxes)) {
    return refuse(`Taxes must be between 0% and ${WORLD_RULES.maxTax}%.`);
  }
  realm.taxes = { ...taxes };
  return done(undefined);
}

export function setLocalTaxes(
  state: GameState,
  realmId: string,
  provinceId: string,
  taxes: TaxRates | null,
): Outcome {
  const province = state.provinces[provinceId];
  if (!province || province.ownerId !== realmId) {
    return refuse('Only the owner of a province sets its taxes.');
  }
  if (taxes && !validTaxes(taxes)) {
    return refuse(`Taxes must be between 0% and ${WORLD_RULES.maxTax}%.`);
  }
  province.taxes = taxes ? { ...taxes } : null;
  return done(undefined);
}

export type Purchase = 'soldiers' | 'cannons' | 'food' | 'powder' | 'equipment';

export const purchasePrice = (kind: Purchase): number => {
  const rules = WORLD_RULES;
  const base = {
    soldiers: rules.recruitCost + rules.equipmentCost,
    cannons: rules.cannonCost,
    food: rules.foodCost,
    powder: rules.powderCost,
    equipment: rules.equipmentCost,
  }[kind];
  return base * rules.emergencyMarkup;
};

/** How much can still be bought this month outside the budget. */
export function purchaseLimit(
  state: GameState,
  realm: Realm,
  kind: Purchase,
): number {
  const affordable = Math.floor(realm.store.gold / purchasePrice(kind));
  if (!realm.capitalId) return 0;
  if (kind === 'soldiers') {
    const people = provincesOf(state, realm.id).reduce(
      (sum, entry) => sum + entry.population,
      0,
    );
    const force = militaryOf(state, realm.id).total;
    const monthly = Math.floor(people * WORLD_RULES.recruitShare * 1.5);
    return Math.max(
      0,
      Math.min(
        affordable,
        monthly - realm.emergency.soldiers,
        Math.floor(armsLimit(state, realm) - force),
      ),
    );
  }
  if (kind === 'cannons') {
    return Math.max(
      0,
      Math.min(
        affordable,
        Math.floor(foundryCapacity(state, realm)) - realm.emergency.cannons,
      ),
    );
  }
  return affordable;
}

/** Spends treasury gold on something urgent, at a higher price. */
export function buy(
  state: GameState,
  realmId: string,
  kind: Purchase,
  amount: number,
): Outcome {
  const realm = state.realms[realmId]!;
  const count = Math.floor(amount);
  if (!(count > 0)) return refuse('Choose how much to buy.');
  const limit = purchaseLimit(state, realm, kind);
  if (count > limit) {
    return refuse(
      limit <= 0
        ? 'Nothing more can be bought this month: the treasury, the workshops or the willing men are used up.'
        : `At most ${limit.toLocaleString('en')} can be bought this month.`,
    );
  }
  realm.store.gold -= count * purchasePrice(kind);
  if (kind === 'soldiers') {
    realm.reserve.soldiers += count;
    realm.store.equipment += count;
    realm.emergency.soldiers += count;
    let left = count;
    const lands = provincesOf(state, realmId);
    const people = lands.reduce((sum, entry) => sum + entry.population, 0);
    lands.forEach((entry, index) => {
      const share =
        index === lands.length - 1
          ? left
          : Math.floor((count * entry.population) / people);
      entry.population -= share;
      left -= share;
    });
  } else if (kind === 'cannons') {
    realm.reserve.cannons += count;
    realm.emergency.cannons += count;
  } else realm.store[kind] += count;
  return done(undefined);
}
