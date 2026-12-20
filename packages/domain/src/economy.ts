import type { WorldEvent } from './models.js';

/**
 * What an empire can bring to a war. All values are set by the player (the
 * world is fictional), then drained by campaigns and refilled yearly.
 */
export interface EmpireEconomy {
  /** Gold in the treasury. */
  treasury: number;
  /** Gold gained each year. */
  income: number;
  /** Grain in store, in thousand-soldier-months of rations. */
  food: number;
  /** Grain gained each year (same unit). */
  harvest: number;
  /** Thousands of men who could be levied. */
  manpower: number;
  /** 0-100: how healthy, trained and eager the realm's warriors are. */
  readiness: number;
  /** Cannons in the arsenal. */
  cannons: number;
}

export const ECONOMY_KEYS = [
  'treasury',
  'income',
  'food',
  'harvest',
  'manpower',
  'readiness',
  'cannons',
] as const satisfies readonly (keyof EmpireEconomy)[];

export const DEFAULT_ECONOMY: Readonly<EmpireEconomy> = {
  treasury: 1500,
  income: 300,
  food: 400,
  harvest: 150,
  manpower: 120,
  readiness: 65,
  // Every realm has guns; the player can raise or cut the arsenal.
  cannons: 24,
};

export interface EmpireEconomyState extends EmpireEconomy {
  /** False until the player has set this empire's economy. */
  configured: boolean;
}

function sanitize(economy: EmpireEconomy): EmpireEconomy {
  return {
    treasury: Math.max(0, economy.treasury),
    income: Math.max(0, economy.income),
    food: Math.max(0, economy.food),
    harvest: Math.max(0, economy.harvest),
    manpower: Math.max(0, economy.manpower),
    readiness: Math.min(100, Math.max(0, economy.readiness)),
    cannons: Math.max(0, Math.round(economy.cannons)),
  };
}

function numericPartial(value: unknown): Partial<EmpireEconomy> {
  if (typeof value !== 'object' || value === null) return {};
  const result: Partial<EmpireEconomy> = {};
  for (const key of ECONOMY_KEYS) {
    const entry = (value as Record<string, unknown>)[key];
    if (typeof entry === 'number' && Number.isFinite(entry)) {
      result[key] = entry;
    }
  }
  return result;
}

/** Event metadata that sets an empire's economy (target = the empire). */
export function economySetMetadata(
  economy: EmpireEconomy,
): Record<string, unknown> {
  return { kind: 'ECONOMY_SET', economy: { ...economy } };
}

/** Event metadata that adds to / subtracts from empires' economies. */
export function economyDeltaMetadata(
  deltas: Readonly<Record<string, Partial<EmpireEconomy>>>,
): Record<string, unknown> {
  return { economyDeltas: structuredClone(deltas) };
}

/**
 * Reconstructs every empire's economy in a given year from the event log:
 * explicit settings, spending/losses recorded by events, and yearly income
 * and harvest accruing in between.
 */
export function economiesAt(
  events: readonly WorldEvent[],
  empireIds: readonly string[],
  year: number,
): Record<string, EmpireEconomyState> {
  const states = new Map<
    string,
    { economy: EmpireEconomy; configured: boolean; lastYear: number }
  >();
  for (const id of empireIds) {
    states.set(id, {
      economy: { ...DEFAULT_ECONOMY },
      configured: false,
      lastYear: Number.NEGATIVE_INFINITY,
    });
  }

  const accrue = (
    state: { economy: EmpireEconomy; configured: boolean; lastYear: number },
    toYear: number,
  ): void => {
    if (state.configured && toYear > state.lastYear) {
      const years = toYear - state.lastYear;
      state.economy = sanitize({
        ...state.economy,
        treasury: state.economy.treasury + state.economy.income * years,
        food: state.economy.food + state.economy.harvest * years,
      });
    }
    state.lastYear = Math.max(state.lastYear, toYear);
  };

  const ordered = events
    .filter((event) => event.year <= year)
    .sort((a, b) => a.year - b.year || a.sequence - b.sequence);

  for (const event of ordered) {
    if (event.metadata.kind === 'ECONOMY_SET' && event.targetEmpireId) {
      const state = states.get(event.targetEmpireId);
      if (!state) continue;
      accrue(state, event.year);
      state.economy = sanitize({
        ...state.economy,
        ...numericPartial(event.metadata.economy),
      });
      if (!state.configured) {
        state.configured = true;
        state.lastYear = event.year;
      }
    }
    const deltas = event.metadata.economyDeltas;
    if (typeof deltas === 'object' && deltas !== null) {
      for (const [empireId, delta] of Object.entries(deltas)) {
        const state = states.get(empireId);
        if (!state) continue;
        accrue(state, event.year);
        const change = numericPartial(delta);
        const next = { ...state.economy };
        for (const key of ECONOMY_KEYS) next[key] += change[key] ?? 0;
        state.economy = sanitize(next);
        if (!state.configured) {
          state.configured = true;
          state.lastYear = event.year;
        }
      }
    }
  }

  const result: Record<string, EmpireEconomyState> = {};
  for (const [id, state] of states) {
    accrue(state, year);
    result[id] = { ...state.economy, configured: state.configured };
  }
  return result;
}

// ---------------------------------------------------------------- mobilization

export const MOBILIZATION_COSTS = {
  goldPerThousandSoldiers: 40,
  goldPerCannon: 120,
  haulGoldPerThousandPer100Km: 6,
  haulGoldPerCannonPer100Km: 25,
  /** Share of the realm's manpower that can be levied without strain. */
  safeLevyShare: 0.35,
} as const;

export interface Mobilization {
  /** Thousands of soldiers raised. */
  soldiers: number;
  cannons: number;
  /** Distance from the empire's heartland to the battlefield. */
  distanceKm: number;
}

export type WarningLevel = 'info' | 'warn' | 'danger';

export interface MobilizationAssessment {
  goldCost: number;
  foodNeed: number;
  goldShortfall: number;
  foodShortfall: number;
  /** Soldiers raised as a share of the empire's manpower. */
  levyShare: number;
  campaignMonths: number;
  /** 0-100: the army's health and fighting spirit on the day of battle. */
  condition: number;
  warnings: { level: WarningLevel; text: string }[];
}

export function campaignMonths(distanceKm: number): number {
  return 3 + Math.max(0, distanceKm) / 250;
}

/**
 * Judges what raising an army does to an empire: its cost, whether the
 * treasury and granaries can bear it, and how healthy the troops will be
 * when they reach the field.
 */
export function assessMobilization(
  economy: EmpireEconomy,
  mobilization: Mobilization,
): MobilizationAssessment {
  const { soldiers, distanceKm } = mobilization;
  const cannons = Math.min(mobilization.cannons, Math.floor(economy.cannons));
  const hundreds = Math.max(0, distanceKm) / 100;
  const goldCost = Math.round(
    soldiers * MOBILIZATION_COSTS.goldPerThousandSoldiers +
      cannons * MOBILIZATION_COSTS.goldPerCannon +
      soldiers * hundreds * MOBILIZATION_COSTS.haulGoldPerThousandPer100Km +
      cannons * hundreds * MOBILIZATION_COSTS.haulGoldPerCannonPer100Km,
  );
  const months = campaignMonths(distanceKm);
  const foodNeed = Math.round(soldiers * months);
  const goldShortfall = Math.max(0, goldCost - economy.treasury);
  const foodShortfall = Math.max(0, foodNeed - economy.food);
  const levyShare = economy.manpower > 0 ? soldiers / economy.manpower : 1;

  const goldPenalty =
    goldCost > 0 ? Math.min(40, (goldShortfall / goldCost) * 60) : 0;
  const foodPenalty =
    foodNeed > 0 ? Math.min(45, (foodShortfall / foodNeed) * 70) : 0;
  const levyPenalty =
    levyShare > MOBILIZATION_COSTS.safeLevyShare
      ? Math.min(25, (levyShare - MOBILIZATION_COSTS.safeLevyShare) * 60)
      : 0;
  const marchPenalty = Math.min(10, distanceKm / 150);
  const condition = Math.round(
    Math.min(
      100,
      Math.max(
        5,
        economy.readiness -
          goldPenalty -
          foodPenalty -
          levyPenalty -
          marchPenalty,
      ),
    ),
  );

  const warnings: MobilizationAssessment['warnings'] = [];
  if (mobilization.cannons > Math.floor(economy.cannons)) {
    warnings.push({
      level: 'warn',
      text: `Only ${Math.floor(economy.cannons)} cannons exist in the arsenal.`,
    });
  }
  if (goldShortfall > 0) {
    warnings.push({
      level: goldPenalty > 20 ? 'danger' : 'warn',
      text: `The treasury is ${Math.round(goldShortfall)} gold short: pay is late and equipment is poor.`,
    });
  }
  if (foodShortfall > 0) {
    warnings.push({
      level: foodPenalty > 22 ? 'danger' : 'warn',
      text: `Granaries fall ${Math.round(foodShortfall)} short of the ${months.toFixed(1)}-month campaign: the army will go hungry.`,
    });
  }
  if (levyPenalty > 0) {
    warnings.push({
      level: levyPenalty > 12 ? 'danger' : 'warn',
      text: `Levying ${Math.round(levyShare * 100)}% of the realm's manpower empties the fields and workshops.`,
    });
  }
  if (distanceKm > 600) {
    warnings.push({
      level: 'info',
      text: `A ${Math.round(distanceKm)} km march wears the troops down before the fighting starts.`,
    });
  }
  if (economy.readiness < 40) {
    warnings.push({
      level: 'warn',
      text: 'The realm’s warriors are in poor health and spirits.',
    });
  }
  return {
    goldCost,
    foodNeed,
    goldShortfall,
    foodShortfall,
    levyShare,
    campaignMonths: months,
    condition,
    warnings,
  };
}

/** What a campaign costs an empire once the army has marched and fought. */
export function campaignDeltas(
  assessment: MobilizationAssessment,
  losses: { deadThousands: number; cannonsLost: number },
): Partial<EmpireEconomy> {
  return {
    treasury: -Math.min(assessment.goldCost, Number.MAX_SAFE_INTEGER),
    food: -assessment.foodNeed,
    manpower: -losses.deadThousands,
    cannons: -losses.cannonsLost,
    // A hard campaign leaves the realm's warriors worn.
    readiness: -Math.round((100 - assessment.condition) / 8),
  };
}

/** Weeks of rations an army carries into a siege, from its assessment. */
export function supplyWeeks(assessment: MobilizationAssessment): number {
  const covered =
    assessment.foodNeed > 0
      ? 1 - Math.min(1, assessment.foodShortfall / assessment.foodNeed)
      : 1;
  return Math.max(4, Math.round(assessment.campaignMonths * 3.5 * covered));
}
