import type { EmpireEconomy } from './economy.js';

/**
 * How an army fares between its capital and the battlefield. Everything is
 * derived from things a player can reason about: how many men, how many guns,
 * how many kilometres, how fast they march, what they eat and what they are
 * paid. The result is six stats (0-100) that each drive something specific in
 * battle, and every stat can be overridden by hand.
 */

export const ARMY_STAT_KEYS = [
  'training',
  'equipment',
  'nourishment',
  'stamina',
  'health',
  'morale',
] as const;
export type ArmyStatKey = (typeof ARMY_STAT_KEYS)[number];
export type ArmyStats = Record<ArmyStatKey, number>;

export type MarchPace = 'CAREFUL' | 'STEADY' | 'FORCED';
export type RationPolicy = 'HALF' | 'FULL' | 'GENEROUS';
export type PayPolicy = 'NONE' | 'HALF' | 'FULL' | 'BONUS';

export interface Mobilization {
  /** Thousands of soldiers asked for (never more than the realm's manpower). */
  soldiers: number;
  cannons: number;
  /** Distance from the capital to the battlefield. */
  distanceKm: number;
  pace?: MarchPace;
  rations?: RationPolicy;
  pay?: PayPolicy;
  /** Days of rest in camp before the fighting. */
  restDays?: number;
  /** Days of food carried for the fighting itself (longer for a siege). */
  fieldDays?: number;
  /** Defending its own land: local food, short lines, higher spirits. */
  homeSoil?: boolean;
  /** The king marches with the army. */
  king?: boolean;
  /** Stats set by hand; they replace the calculated values. */
  overrides?: Partial<ArmyStats>;
}

export type WarningLevel = 'info' | 'warn' | 'danger';

export interface MobilizationAssessment {
  /** Thousands raised, and thousands still in the ranks at the battlefield. */
  soldiers: number;
  arriving: number;
  cannons: number;
  levyShare: number;
  kmPerDay: number;
  marchDays: number;
  campaignDays: number;
  campaignMonths: number;
  gold: { arms: number; guns: number; pay: number };
  goldCost: number;
  goldPaid: number;
  goldShortfall: number;
  /** Rations the granaries must supply, after foraging and losses on the road. */
  foodNeed: number;
  foodEaten: number;
  foodShortfall: number;
  foragedShare: number;
  roadLossShare: number;
  /** Harvest left in the fields because too many farmers were levied. */
  harvestLost: number;
  fieldDays: number;
  /** What the model works out, before any override. */
  calculated: ArmyStats;
  /** What the army actually fights with. */
  stats: ArmyStats;
  /** One plain sentence per stat explaining its value. */
  reasons: Record<ArmyStatKey, string>;
  /** 0-100 summary of the six stats (a weak link drags the whole down). */
  condition: number;
  warnings: { level: WarningLevel; text: string }[];
}

export const ARMY_RULES = {
  kmPerDay: { CAREFUL: 17, STEADY: 24, FORCED: 34 },
  fatiguePerDay: { CAREFUL: 0.35, STEADY: 0.8, FORCED: 2 },
  attritionPerDay: { CAREFUL: 0.0007, STEADY: 0.0012, FORCED: 0.0028 },
  ration: { HALF: 0.5, FULL: 1, GENEROUS: 1.3 },
  payShare: { NONE: 0, HALF: 0.5, FULL: 1, BONUS: 1.5 },
  armsGoldPerThousand: 14,
  payGoldPerThousandMonth: 9,
  gunGold: 25,
  gunGoldPerKm: 0.045,
  /** Share of manpower that are professional soldiers. */
  standingShare: 0.15,
  /** Levying more than this strips the fields of farmers. */
  safeLevyShare: 0.35,
  battleFieldDays: 15,
} as const;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const percent = (share: number): string => `${Math.round(share * 100)}%`;

export function uniformStats(value: number): ArmyStats {
  return Object.fromEntries(
    ARMY_STAT_KEYS.map((key) => [key, value]),
  ) as ArmyStats;
}

/** Big armies and heavy guns move slowly: long columns, muddy roads. */
export function marchSpeedKmPerDay(
  soldiers: number,
  cannons: number,
  pace: MarchPace = 'STEADY',
): number {
  const column = 1 / (1 + Math.max(0, soldiers) / 250);
  const drag = 1 / (1 + (Math.max(0, cannons) / Math.max(1, soldiers)) * 0.5);
  return ARMY_RULES.kmPerDay[pace] * column * drag;
}

const CONDITION_WEIGHTS: ArmyStats = {
  training: 0.2,
  equipment: 0.15,
  nourishment: 0.2,
  stamina: 0.15,
  health: 0.15,
  morale: 0.15,
};

/** Weighted geometric mean: one terrible stat cannot be hidden by the rest. */
export function overallCondition(stats: ArmyStats): number {
  const sum = ARMY_STAT_KEYS.reduce(
    (total, key) =>
      total + CONDITION_WEIGHTS[key] * Math.log(Math.max(3, stats[key])),
    0,
  );
  return Math.round(Math.exp(sum));
}

// ---------------------------------------------------- what each stat does

/** Multiplies the damage a soldier deals. 1 is a decent army (all stats 80). */
export function attackFactor(stats: ArmyStats): number {
  return (
    0.5 +
    0.6 *
      ((0.45 * stats.training +
        0.25 * stats.equipment +
        0.2 * stats.health +
        0.1 * stats.nourishment) /
        100)
  );
}

/** Multiplies the damage a soldier takes: armour and drill save lives. */
export function woundFactor(stats: ArmyStats): number {
  return 1.28 - 0.35 * ((0.6 * stats.equipment + 0.4 * stats.training) / 100);
}

/** Multiplies morale losses: drilled men do not run at the first volley. */
export function panicFactor(stats: ArmyStats): number {
  return 1.32 - 0.4 * (stats.training / 100);
}

export function startingMorale(stats: ArmyStats): number {
  return 30 + 0.7 * stats.morale;
}

/** Multiplies how fast men tire while marching and fighting. */
export function tiringFactor(stats: ArmyStats): number {
  return 1.6 - 0.75 * (stats.nourishment / 100);
}

/** Multiplies the time gun crews need to reload. */
export function reloadFactor(stats: ArmyStats): number {
  return 1.4 - 0.5 * (stats.training / 100);
}

/** Rounds of powder and shot per gun. */
export function gunRounds(stats: ArmyStats): number {
  return Math.round(8 + 22 * (stats.equipment / 100));
}

/**
 * A single comparable number: how many thousand decent soldiers this army is
 * worth, guns included. Used for forecasts, never for the fighting itself.
 */
export function fightingStrength(
  soldiers: number,
  cannons: number,
  stats: ArmyStats,
): number {
  const perMan =
    (attackFactor(stats) / woundFactor(stats)) *
    (0.72 + 0.35 * (stats.morale / 100)) *
    (0.86 + 0.175 * (stats.stamina / 100)) *
    (0.93 + 0.0875 * (stats.nourishment / 100));
  const guns =
    cannons *
    1.1 *
    (0.5 + 0.35 * (stats.training / 100) + 0.27 * (stats.equipment / 100));
  return soldiers * perMan + guns;
}

/**
 * Rough chance (0-1) that the first army wins, from the two strengths. Fitted
 * to simulated battles: a tenth more strength wins about three times in four.
 */
export function winChance(own: number, enemy: number): number {
  if (own <= 0) return 0;
  if (enemy <= 0) return 1;
  return 1 / (1 + Math.pow(enemy / own, 11));
}

// ------------------------------------------------------------ the campaign

export function assessMobilization(
  economy: EmpireEconomy,
  mobilization: Mobilization,
): MobilizationAssessment {
  const rules = ARMY_RULES;
  const pace = mobilization.pace ?? 'STEADY';
  const rations = mobilization.rations ?? 'FULL';
  const pay = mobilization.pay ?? 'FULL';
  const restDays = Math.max(0, mobilization.restDays ?? 0);
  const fieldDays = Math.max(
    1,
    mobilization.fieldDays ?? rules.battleFieldDays,
  );
  const distanceKm = Math.max(0, mobilization.distanceKm);
  const home = mobilization.homeSoil === true;

  // Nobody can raise more men than live in the realm, or guns it never cast.
  const soldiers = clamp(
    mobilization.soldiers,
    0.5,
    Math.max(0.5, economy.manpower),
  );
  const cannons = clamp(mobilization.cannons, 0, Math.floor(economy.cannons));
  const levyShare = economy.manpower > 0 ? soldiers / economy.manpower : 1;

  // Time: there, rest, the fighting, and home again.
  const kmPerDay = marchSpeedKmPerDay(soldiers, cannons, pace);
  const marchDays = distanceKm / kmPerDay;
  const campaignDays = marchDays * 2 + restDays + fieldDays;
  const months = campaignDays / 30;

  // Food: a small army can live off the land, a huge one strips it bare. The
  // further the wagons travel, the more their own oxen and thieves consume.
  const foragedShare = (home ? 0.55 : 0.35) * (30 / (30 + soldiers));
  const roadLossShare = Math.min(0.55, (distanceKm / 100) * 0.025);
  const foodNeed =
    (soldiers * rules.ration[rations] * months * (1 - foragedShare)) /
    (1 - roadLossShare);
  const foodCoverage = foodNeed > 0 ? Math.min(1, economy.food / foodNeed) : 1;
  const fed =
    rules.ration[rations] * (foragedShare + (1 - foragedShare) * foodCoverage);

  // Gold: weapons first, then the guns, and the soldiers' pay with what is left.
  const gold = {
    arms: soldiers * rules.armsGoldPerThousand,
    guns: cannons * (rules.gunGold + distanceKm * rules.gunGoldPerKm),
    pay:
      soldiers * rules.payGoldPerThousandMonth * months * rules.payShare[pay],
  };
  const gear = gold.arms + gold.guns;
  const goldCost = gear + gold.pay;
  const goldPaid = Math.min(goldCost, economy.treasury);
  const gearCoverage = gear > 0 ? Math.min(1, economy.treasury / gear) : 1;
  const payCoverage =
    gold.pay > 0 ? clamp((economy.treasury - gear) / gold.pay, 0, 1) : 1;
  const paid = rules.payShare[pay] * payCoverage;

  // Six stats.
  const readiness = economy.readiness;
  const veterans = Math.min(
    1,
    (rules.standingShare * economy.manpower) / soldiers,
  );
  const overLevy = Math.max(0, levyShare - rules.safeLevyShare);
  const training = clamp(
    readiness * (0.72 + 0.36 * veterans) - overLevy * 45,
    4,
    100,
  );
  const equipment = clamp(
    12 + 72 * gearCoverage + readiness * 0.14 - overLevy * 20,
    4,
    100,
  );
  const nourishment = clamp(
    fed <= 1 ? 6 + 84 * fed : 90 + (fed - 1) * 33,
    4,
    100,
  );
  const hunger = 1 - Math.min(1, fed);
  const strain = rules.fatiguePerDay[pace] * marchDays * (1 + hunger * 0.8);
  const fatigue = 72 * (1 - Math.exp(-strain / 45));
  const stamina = clamp(
    98 - Math.max(0, fatigue - restDays * (2.5 + 2 * Math.min(1, fed))),
    4,
    100,
  );
  const sickness =
    (100 - readiness) * 0.22 +
    40 *
      (1 -
        Math.exp(
          -(
            (marchDays + restDays * 0.5 + fieldDays * 0.4) *
            (1 + soldiers / 160) *
            (1 + hunger * 2)
          ) / 130,
        ));
  const health = clamp(99 - sickness, 4, 100);
  const morale = clamp(
    34 +
      readiness * 0.34 +
      (paid - 1) * (paid < 1 ? 24 : 16) +
      (nourishment - 80) * 0.22 +
      (stamina - 80) * 0.16 +
      (home ? 9 : 0) +
      (mobilization.king ? 6 : 0) +
      8,
    4,
    100,
  );

  const calculated: ArmyStats = {
    training: Math.round(training),
    equipment: Math.round(equipment),
    nourishment: Math.round(nourishment),
    stamina: Math.round(stamina),
    health: Math.round(health),
    morale: Math.round(morale),
  };
  const stats: ArmyStats = { ...calculated };
  for (const key of ARMY_STAT_KEYS) {
    const manual = mobilization.overrides?.[key];
    if (manual !== undefined && Number.isFinite(manual)) {
      stats[key] = Math.round(clamp(manual, 1, 100));
    }
  }

  // Men who fall sick, desert or are left behind on the road.
  const attrition = Math.min(
    0.45,
    rules.attritionPerDay[pace] *
      marchDays *
      (1 + hunger * 3) *
      (1 + (1 - Math.min(1, paid)) * 0.8),
  );
  const arriving = soldiers * (1 - attrition);
  const harvestLost = economy.harvest * Math.min(0.6, overLevy);

  const goldShortfall = Math.max(0, goldCost - economy.treasury);
  const foodShortfall = Math.max(0, foodNeed - economy.food);

  const reasons: Record<ArmyStatKey, string> = {
    training: `${percent(veterans)} professional soldiers, the rest levied; war readiness ${Math.round(readiness)}.`,
    equipment:
      gearCoverage >= 1
        ? 'Weapons, armour and powder are fully paid for.'
        : `Only ${percent(gearCoverage)} of the arms and powder could be paid for.`,
    nourishment: `${percent(fed)} of a full ration${foodCoverage < 1 ? '; the granaries run dry' : ''} (${percent(foragedShare)} foraged).`,
    stamina:
      distanceKm < 1
        ? 'Fresh: the army did not have to march.'
        : `${Math.round(distanceKm)} km in ${Math.ceil(marchDays)} days at ${Math.round(kmPerDay)} km a day${restDays ? `, then ${restDays} days of rest` : ''}.`,
    health: `${Math.round(marchDays + restDays)} days on campaign for ${Math.round(soldiers)}k men; ${percent(attrition)} lost on the way.`,
    morale: `Pay ${percent(paid)}${home ? ', defending their homes' : ''}${mobilization.king ? ', the king is with them' : ''}.`,
  };

  const warnings: MobilizationAssessment['warnings'] = [];
  if (mobilization.soldiers > economy.manpower) {
    warnings.push({
      level: 'warn',
      text: `The realm has only ${Math.round(economy.manpower)}k men to call on.`,
    });
  }
  if (mobilization.cannons > Math.floor(economy.cannons)) {
    warnings.push({
      level: 'warn',
      text: `Only ${Math.floor(economy.cannons)} cannons exist in the arsenal.`,
    });
  }
  if (goldShortfall > 0) {
    warnings.push({
      level: gearCoverage < 1 ? 'danger' : 'warn',
      text:
        gearCoverage < 1
          ? `${Math.round(goldShortfall)} gold short: men go without arms and nobody is paid.`
          : `${Math.round(goldShortfall)} gold short: arms are bought but pay is late.`,
    });
  }
  if (foodShortfall > 0) {
    warnings.push({
      level: foodCoverage < 0.6 ? 'danger' : 'warn',
      text: `The granaries are ${Math.round(foodShortfall)} rations short for ${Math.round(campaignDays)} days.`,
    });
  }
  if (overLevy > 0) {
    warnings.push({
      level: overLevy > 0.2 ? 'danger' : 'warn',
      text: `Levying ${percent(levyShare)} of all men leaves ${Math.round(harvestLost)} rations of harvest to rot.`,
    });
  }
  if (attrition > 0.06) {
    warnings.push({
      level: attrition > 0.18 ? 'danger' : 'warn',
      text: `${(soldiers - arriving).toFixed(1)}k men are lost on the road before the battle.`,
    });
  }

  return {
    soldiers,
    arriving,
    cannons,
    levyShare,
    kmPerDay,
    marchDays,
    campaignDays,
    campaignMonths: months,
    gold: {
      arms: Math.round(gold.arms),
      guns: Math.round(gold.guns),
      pay: Math.round(gold.pay),
    },
    goldCost: Math.round(goldCost),
    goldPaid: Math.round(goldPaid),
    goldShortfall: Math.round(goldShortfall),
    foodNeed: Math.round(foodNeed),
    foodEaten: Math.round(Math.min(foodNeed, economy.food)),
    foodShortfall: Math.round(foodShortfall),
    foragedShare,
    roadLossShare,
    harvestLost: Math.round(harvestLost),
    fieldDays,
    calculated,
    stats,
    reasons,
    condition: overallCondition(stats),
    warnings,
  };
}

/** What a campaign costs an empire once the army has marched and fought. */
export function campaignDeltas(
  assessment: MobilizationAssessment,
  losses: { deadThousands: number; cannonsLost: number },
): Partial<EmpireEconomy> {
  const lostOnRoad = assessment.soldiers - assessment.arriving;
  return {
    treasury: -assessment.goldPaid,
    food: -(assessment.foodEaten + assessment.harvestLost),
    // Half of the stragglers find their way home in the end.
    manpower: -(losses.deadThousands + lostOnRoad * 0.5),
    cannons: -losses.cannonsLost,
    // Long, hungry campaigns wear the realm's warriors out; peace restores them.
    readiness: -Math.min(
      15,
      Math.round(assessment.marchDays / 14 + (100 - assessment.condition) / 14),
    ),
  };
}

/** Weeks of rations an army still carries when a siege begins. */
export function supplyWeeks(assessment: MobilizationAssessment): number {
  const covered =
    assessment.foodNeed > 0
      ? 1 - Math.min(1, assessment.foodShortfall / assessment.foodNeed)
      : 1;
  return Math.max(1, Math.round((assessment.fieldDays / 7) * covered));
}

// ------------------------------------------------------------- suggestions

export type ArmyPresetId = 'ELITE' | 'BALANCED' | 'MASS';

export type ArmyPreset = Required<
  Pick<
    Mobilization,
    'soldiers' | 'cannons' | 'pace' | 'rations' | 'pay' | 'restDays'
  >
>;

/** Works out a sensible army for this realm and this distance. */
export function suggestArmy(
  economy: EmpireEconomy,
  distanceKm: number,
  preset: ArmyPresetId,
  extra: Partial<Mobilization> = {},
): ArmyPreset {
  const guns = Math.floor(economy.cannons);
  const manpower = Math.max(1, economy.manpower);
  const rest = distanceKm > 150 ? Math.min(8, Math.round(distanceKm / 150)) : 0;
  if (preset === 'ELITE') {
    return {
      soldiers: Math.max(1, Math.round(manpower * 0.14)),
      cannons: Math.round(guns * 0.5),
      pace: 'STEADY',
      rations: 'GENEROUS',
      pay: 'BONUS',
      restDays: rest,
    };
  }
  if (preset === 'MASS') {
    return {
      soldiers: Math.max(1, Math.round(manpower * 0.6)),
      cannons: guns,
      pace: 'STEADY',
      rations: 'FULL',
      pay: 'HALF',
      restDays: Math.min(3, rest),
    };
  }
  // Balanced: the strongest army the treasury and granaries can truly support.
  let best: ArmyPreset | null = null;
  let bestScore = -Infinity;
  for (const gunShare of [1, 0.6, 0.3, 0]) {
    for (let share = 0.05; share <= 0.451; share += 0.025) {
      const plan: ArmyPreset = {
        soldiers: Math.max(1, Math.round(manpower * share)),
        cannons: Math.round(guns * gunShare),
        pace: 'STEADY',
        rations: 'FULL',
        pay: 'FULL',
        restDays: rest,
      };
      const result = assessMobilization(economy, {
        ...extra,
        ...plan,
        distanceKm,
      });
      const affordable =
        result.goldShortfall === 0 && result.foodShortfall === 0;
      const strength = fightingStrength(
        result.arriving,
        result.cannons,
        result.stats,
      );
      const score = affordable
        ? strength
        : strength * 0.2 - result.goldShortfall / 100;
      if (score > bestScore) {
        best = plan;
        bestScore = score;
      }
    }
  }
  return best!;
}
