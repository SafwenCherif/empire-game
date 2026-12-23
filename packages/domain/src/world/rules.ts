/**
 * Every balance number of the campaign in one place. The player's empire and
 * all computer-controlled empires are simulated with exactly these rules.
 */
export const WORLD_RULES = {
  startYear: 1450,
  daysPerMonth: 30,
  monthsPerYear: 12,

  /** Real milliseconds per in-game day for each clock speed. */
  speeds: { NORMAL: 700, FAST: 250, VERY_FAST: 80 },

  /** Share of a fortified region's stored resources held by the city. */
  cityShare: 0.3,
  /** Share of a conquered empire's soldiers who join the conqueror. */
  integrationShare: 0.15,

  budget: { military: 40, social: 30, savings: 30 },
  /** How the military budget is divided once the army has been paid. */
  militaryFocus: {
    recruits: 45,
    cannons: 20,
    equipment: 10,
    food: 15,
    powder: 10,
  },
  taxes: { citizens: 20, market: 15, port: 12 },
  maxTax: 60,

  /** Taxable wealth of one citizen per month, in gold. */
  wealthPerCitizen: 0.04,
  /** Crown lands, court trade and tolls that a capital brings in by itself. */
  crownIncome: 3600,
  /** Every further province makes the whole empire a little harder to run. */
  distanceLoss: 0.018,
  /** Part of the savings that stays in the provinces as local reserves. */
  localReserveShare: 0.2,
  /** Local reserves stop growing at this many months of local income. */
  localReserveMonths: 8,

  soldierPay: 0.055,
  cannonUpkeep: 0.8,
  recruitCost: 1.6,
  equipmentCost: 0.55,
  cannonCost: 85,
  foodCost: 0.16,
  powderCost: 0.3,
  /** Buying outside the monthly budget, from the treasury, costs more. */
  emergencyMarkup: 1.8,

  /** Largest share of the population that can be recruited in one month. */
  recruitShare: 0.0038,
  /** Largest share of the population that can be under arms. */
  armsShare: 0.1,
  /** Soldiers a capital can keep on top of that. */
  standingArmy: 10_000,
  cannonWorkshops: { base: 3, perCity: 0.3 },

  /** Food eaten by one soldier in a month. */
  homeRation: 0.2,
  fieldRation: 0.5,
  spoilage: 0.01,

  /** Powder used by one cannon in a battle, and to fill a siege battery. */
  powderPerBattle: 14,
  powderPerSiegeLoad: 24,

  /**
   * Real cannons per "gun" of the battle engine, which was tuned for small
   * artillery parks. Keeps guns decisive without wiping out whole armies.
   */
  gunScale: 0.25,

  social: { needPerThousand: 6 },
  populationGrowth: 0.0011,

  conquest: {
    /** Months until a conquered province pays its full taxes. */
    integrationMonths: 12,
    startSatisfaction: 38,
    populationLoss: 0.02,
    /** Share of the winning army left behind as a garrison. */
    garrisonShare: 0.1,
    minGarrison: 400,
  },

  /** Days a ruler needs to gather an army after war is declared. */
  mobilizationDays: 25,
  /** Extra strength of men who defend their own city, from walls and streets. */
  cityDefence: 1.12,
  capitalDefence: 1.25,

  truceMonths: 12,
  allianceThreshold: 75,

  /** The narrowest land border an army can march across. */
  minBorderKm: 40,
  straitKm: 60,
  seaKm: 260,
  seaLinksPerProvince: 4,
  portKm: 90,
  shipKmPerDay: 110,
  embarkDays: 3,
} as const;

export const DIFFICULTIES = {
  EASY: {
    label: 'Easy',
    hint: 'You start stronger, and neighbours wait longer before they attack.',
    start: 1.3,
    aggression: 0.6,
    graceMonths: 18,
    boldness: 0.82,
  },
  NORMAL: {
    label: 'Normal',
    hint: 'A fair start among rulers who take their chances.',
    start: 1,
    aggression: 1,
    graceMonths: 10,
    boldness: 0.72,
  },
  HARD: {
    label: 'Hard',
    hint: 'A smaller army, and neighbours who attack early and often.',
    start: 0.8,
    aggression: 1.5,
    graceMonths: 4,
    boldness: 0.62,
  },
} as const;
export type Difficulty = keyof typeof DIFFICULTIES;
