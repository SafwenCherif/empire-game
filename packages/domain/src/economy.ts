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

/** Peace heals an army: drill, rest and new recruits, year after year. */
export const READINESS_RECOVERY_PER_YEAR = 7;
export const MANPOWER_RECOVERY_PER_YEAR = 0.03;

interface Reconstruction {
  economy: EmpireEconomy;
  configured: boolean;
  lastYear: number;
  /** The levels the realm returns to in peacetime (last set by the player). */
  peace: { readiness: number; manpower: number };
}

function recover(current: number, peace: number, amount: number): number {
  return current >= peace ? current : Math.min(peace, current + amount);
}

/**
 * Reconstructs every empire's economy in a given year from the event log:
 * explicit settings, spending/losses recorded by events, and yearly income,
 * harvest and the recovery of men and readiness in between.
 */
export function economiesAt(
  events: readonly WorldEvent[],
  empireIds: readonly string[],
  year: number,
): Record<string, EmpireEconomyState> {
  const states = new Map<string, Reconstruction>();
  for (const id of empireIds) {
    states.set(id, {
      economy: { ...DEFAULT_ECONOMY },
      configured: false,
      lastYear: Number.NEGATIVE_INFINITY,
      peace: {
        readiness: DEFAULT_ECONOMY.readiness,
        manpower: DEFAULT_ECONOMY.manpower,
      },
    });
  }

  const accrue = (state: Reconstruction, toYear: number): void => {
    if (state.configured && toYear > state.lastYear) {
      const years = toYear - state.lastYear;
      state.economy = sanitize({
        ...state.economy,
        treasury: state.economy.treasury + state.economy.income * years,
        food: state.economy.food + state.economy.harvest * years,
        readiness: recover(
          state.economy.readiness,
          state.peace.readiness,
          READINESS_RECOVERY_PER_YEAR * years,
        ),
        manpower: recover(
          state.economy.manpower,
          state.peace.manpower,
          state.peace.manpower * MANPOWER_RECOVERY_PER_YEAR * years,
        ),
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
      state.peace = {
        readiness: state.economy.readiness,
        manpower: state.economy.manpower,
      };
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
