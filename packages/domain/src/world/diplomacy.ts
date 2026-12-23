import { haversineKm } from '../geo.js';
import { militaryOf, powerOf, suggestShare } from './forces.js';
import { WORLD_RULES } from './rules.js';
import {
  activeWarsOf,
  alliesOfRealm,
  areAlliedRealms,
  armySoldiers,
  ask,
  chanceOf,
  clamp,
  done,
  formatDate,
  months,
  pairKey,
  record,
  refuse,
  warBetween,
  type FieldArmy,
  type GameState,
  type Outcome,
  type PeaceTerms,
  type Realm,
  type War,
} from './state.js';
import {
  endWar,
  releaseAllies,
  sendReinforcements,
  suggestSupplies,
} from './war.js';

/**
 * Friendship between empires, from 0 to 100, and what it can be used for.
 * Every action has a price and a pause before it can be repeated.
 */

export const RELATION_LEVELS = [
  { from: 90, label: 'Strong friendship' },
  { from: 76, label: 'Close relationship' },
  { from: 61, label: 'Friendly' },
  { from: 41, label: 'Neutral' },
  { from: 21, label: 'Unfriendly' },
  { from: 0, label: 'Hostile' },
] as const;

export const relationLabel = (value: number): string =>
  RELATION_LEVELS.find((level) => Math.round(value) >= level.from)?.label ??
  'Hostile';

/** Where two empires stand when nothing has happened between them. */
export function naturalRelation(
  state: GameState,
  a: string,
  b: string,
): number {
  const one = state.realms[a]!;
  const two = state.realms[b]!;
  const spread = chanceOf(`mood|${pairKey(one.name, two.name)}`);
  return Math.round(36 + 28 * spread);
}

export const relationOf = (state: GameState, a: string, b: string): number =>
  a === b
    ? 100
    : (state.relations[pairKey(a, b)] ?? naturalRelation(state, a, b));

export function changeRelation(
  state: GameState,
  a: string,
  b: string,
  by: number,
): number {
  const value = clamp(relationOf(state, a, b) + by, 0, 100);
  state.relations[pairKey(a, b)] = value;
  return value;
}

/** Distance between two capitals, or null without one. */
export function capitalDistance(
  state: GameState,
  a: string,
  b: string,
): number | null {
  const one = state.realms[a]?.capitalId;
  const two = state.realms[b]?.capitalId;
  if (!one || !two) return null;
  return haversineKm(
    state.provinces[one]!.center,
    state.provinces[two]!.center,
  );
}

// ------------------------------------------------------- pauses and prices

export type DiplomaticAct =
  'ENVOY' | 'GIFT' | 'ALLIANCE' | 'TROOPS' | 'MONEY' | 'PEACE';

const PAUSE_MONTHS: Record<DiplomaticAct, number> = {
  ENVOY: 3,
  GIFT: 6,
  ALLIANCE: 4,
  TROOPS: 5,
  MONEY: 12,
  PEACE: 2,
};

const pauseKey = (act: DiplomaticAct, a: string, b: string): string =>
  `${act}|${a}|${b}`;

/** Days until an action may be repeated; 0 when it is possible now. */
export const pauseLeft = (
  state: GameState,
  act: DiplomaticAct,
  a: string,
  b: string,
): number =>
  Math.max(0, (state.cooldowns[pauseKey(act, a, b)] ?? 0) - state.day);

const pause = (
  state: GameState,
  act: DiplomaticAct,
  a: string,
  b: string,
): void => {
  state.cooldowns[pauseKey(act, a, b)] = state.day + months(PAUSE_MONTHS[act]);
};

function checkPause(
  state: GameState,
  act: DiplomaticAct,
  a: string,
  b: string,
): string | null {
  const left = pauseLeft(state, act, a, b);
  return left > 0
    ? `This can be done again in ${formatDate(state.day + left, true)}.`
    : null;
}

/** An embassy to a great court costs more than one to a small one. */
export const envoyCost = (state: GameState, toId: string): number =>
  Math.round(
    (400 + (state.realms[toId]?.ledger?.income.total ?? 4000) * 0.06) / 50,
  ) * 50;

export function sendEnvoy(
  state: GameState,
  fromId: string,
  toId: string,
): Outcome<number> {
  const from = state.realms[fromId]!;
  if (warBetween(state, fromId, toId)) {
    return refuse('Envoys are not received in wartime. Negotiate peace first.');
  }
  const wait = checkPause(state, 'ENVOY', fromId, toId);
  if (wait) return refuse(wait);
  const cost = envoyCost(state, toId);
  if (from.store.gold < cost) {
    return refuse(`An embassy costs ${cost.toLocaleString('en')} gold.`);
  }
  if (relationOf(state, fromId, toId) >= 100) {
    return refuse('Relations could not be better.');
  }
  from.store.gold -= cost;
  pause(state, 'ENVOY', fromId, toId);
  // The better the friendship, the harder it is to improve it further.
  const gain = Math.max(
    3,
    Math.round(11 - relationOf(state, fromId, toId) * 0.07),
  );
  return done(changeRelation(state, fromId, toId, gain));
}

/** Friendship gained by a gift: it matters how much it means to them. */
export function giftEffect(
  state: GameState,
  toId: string,
  gold: number,
): number {
  const income = Math.max(
    1500,
    state.realms[toId]?.ledger?.income.total ?? 4000,
  );
  return Math.round(clamp(16 * Math.sqrt(gold / (income * 2)), 0, 18));
}

export function sendGift(
  state: GameState,
  fromId: string,
  toId: string,
  gold: number,
): Outcome<number> {
  const from = state.realms[fromId]!;
  const to = state.realms[toId]!;
  if (warBetween(state, fromId, toId)) {
    return refuse('Gifts are not accepted in wartime. Negotiate peace first.');
  }
  const wait = checkPause(state, 'GIFT', fromId, toId);
  if (wait) return refuse(wait);
  const amount = Math.floor(gold);
  if (!(amount >= 500))
    return refuse('A gift worth sending is at least 500 gold.');
  if (from.store.gold < amount) return refuse('The treasury cannot afford it.');
  from.store.gold -= amount;
  to.store.gold += amount;
  pause(state, 'GIFT', fromId, toId);
  return done(
    changeRelation(state, fromId, toId, giftEffect(state, toId, amount)),
  );
}

// -------------------------------------------------------------- alliances

/** What a court thinks of an alliance; positive means yes. */
export function weighAlliance(
  state: GameState,
  askerId: string,
  courtId: string,
): { score: number; reasons: string[] } {
  const relation = relationOf(state, askerId, courtId);
  const reasons: string[] = [];
  let score = (relation - WORLD_RULES.allianceThreshold) * 1.4;
  const allies = alliesOfRealm(state, courtId).length;
  if (allies >= 2) {
    score -= allies * 8;
    reasons.push('It is already bound to several allies.');
  }
  const wars = activeWarsOf(state, askerId).length;
  if (wars > 0) {
    score -= 9 * wars;
    reasons.push('It does not want to be drawn into your wars.');
  }
  const own = powerOf(state, askerId).total;
  const theirs = Math.max(1, powerOf(state, courtId).total);
  if (own < theirs * 0.3) {
    score -= 14;
    reasons.push('Your empire is too weak to be of help.');
  } else if (own > theirs * 0.8) score += 6;
  const shared = activeWarsOf(state, courtId).some((war) => {
    const enemy = war.attackerId === courtId ? war.defenderId : war.attackerId;
    return (
      !!warBetween(state, askerId, enemy) ||
      relationOf(state, askerId, enemy) < 30
    );
  });
  if (shared) score += 16;
  const km = capitalDistance(state, askerId, courtId) ?? 9000;
  if (km > 3500) {
    score -= 10;
    reasons.push('The two empires are too far apart to help each other.');
  } else if (km < 1200) score += 5;
  if (
    alliesOfRealm(state, courtId).some((ally) =>
      warBetween(state, ally.id, askerId),
    )
  ) {
    score -= 60;
    reasons.unshift('You are at war with one of its allies.');
  }
  return { score, reasons };
}

export function requestAlliance(
  state: GameState,
  fromId: string,
  toId: string,
): Outcome {
  const other = state.realms[toId]!;
  if (areAlliedRealms(state, fromId, toId))
    return refuse('You are already allies.');
  if (warBetween(state, fromId, toId))
    return refuse('You are at war with them.');
  const relation = Math.floor(relationOf(state, fromId, toId));
  if (relation <= WORLD_RULES.allianceThreshold) {
    return refuse(
      `Friendship must be above ${WORLD_RULES.allianceThreshold}. With ${other.name} it is ${relation}.`,
    );
  }
  const wait = checkPause(state, 'ALLIANCE', fromId, toId);
  if (wait) return refuse(wait);
  pause(state, 'ALLIANCE', fromId, toId);
  const view = weighAlliance(state, fromId, toId);
  if (view.score <= 0) {
    return refuse(
      `${other.name} declines. ${view.reasons[0] ?? 'It wants to see more proof of friendship first.'}`,
    );
  }
  signAlliance(state, fromId, toId);
  return done(undefined, `${other.name} accepts the alliance.`);
}

export function signAlliance(state: GameState, a: string, b: string): void {
  state.alliances[pairKey(a, b)] = state.day;
  record(
    state,
    [a, b].includes(state.playerId) ? 'good' : 'info',
    `${state.realms[a]!.name} and ${state.realms[b]!.name} form an alliance.`,
    [a, b],
  );
}

export function breakAlliance(
  state: GameState,
  fromId: string,
  toId: string,
): Outcome {
  if (!areAlliedRealms(state, fromId, toId))
    return refuse('There is no alliance.');
  delete state.alliances[pairKey(fromId, toId)];
  changeRelation(state, fromId, toId, -40);
  // Other friends take note of a broken word.
  for (const ally of alliesOfRealm(state, fromId)) {
    changeRelation(state, fromId, ally.id, -8);
  }
  for (const army of Object.values(state.armies)) {
    const mixed = army.contingents.some((part) =>
      [fromId, toId].includes(part.realmId),
    );
    if (mixed && [fromId, toId].includes(army.realmId))
      releaseAllies(state, army);
  }
  record(
    state,
    'bad',
    `The alliance between ${state.realms[fromId]!.name} and ${state.realms[toId]!.name} is broken.`,
    [fromId, toId],
  );
  return done(undefined);
}

// ------------------------------------------------------------ help in war

export interface AidOffer {
  soldiers: number;
  cannons: number;
  food: number;
  powder: number;
  equipment: number;
  /** Why it is no more, or nothing at all. */
  reason: string;
}

/** What an ally could spare right now out of its real reserve. */
export function aidOffer(
  state: GameState,
  allyId: string,
  askerId: string,
): AidOffer {
  const ally = state.realms[allyId]!;
  const none = (reason: string): AidOffer => ({
    soldiers: 0,
    cannons: 0,
    food: 0,
    powder: 0,
    equipment: 0,
    reason,
  });
  if (!areAlliedRealms(state, allyId, askerId)) {
    return none('Only allies send soldiers.');
  }
  if (!ally.capitalId) return none(`${ally.name} has lost its capital.`);
  const wars = activeWarsOf(state, allyId).length;
  const lent = militaryOf(state, allyId).lent;
  if (lent > ally.reserve.soldiers) {
    return none(`${ally.name} already has an army abroad.`);
  }
  const relation = relationOf(state, allyId, askerId);
  const share = suggestShare(relation) * (wars > 0 ? 0.35 : 1);
  const soldiers = Math.floor((ally.reserve.soldiers * share) / 50) * 50;
  if (soldiers < 200) {
    return none(`${ally.name} needs every soldier it has at home.`);
  }
  const cannons = Math.floor(ally.reserve.cannons * share);
  return {
    soldiers,
    cannons,
    ...suggestSupplies(ally, soldiers, cannons, 2),
    reason:
      wars > 0
        ? `${ally.name} is at war itself and can spare little.`
        : `${ally.name} can spare ${Math.round(share * 100)}% of its reserve.`,
  };
}

/** Asks an ally to send troops to one of your armies. */
export function requestTroops(
  state: GameState,
  askerId: string,
  allyId: string,
  armyId: string,
): Outcome<{ soldiers: number; days: number }> {
  const army = state.armies[armyId];
  if (!army || army.realmId !== askerId)
    return refuse('Choose one of your armies.');
  const wait = checkPause(state, 'TROOPS', askerId, allyId);
  if (wait) return refuse(wait);
  const offer = aidOffer(state, allyId, askerId);
  if (offer.soldiers <= 0) return refuse(offer.reason);
  const enemy = army.warId ? state.wars[army.warId] : undefined;
  const enemyId = enemy
    ? enemy.attackerId === askerId
      ? enemy.defenderId
      : enemy.attackerId
    : null;
  if (enemyId && areAlliedRealms(state, allyId, enemyId)) {
    return refuse(
      `${state.realms[allyId]!.name} is also allied with ${state.realms[enemyId]!.name} and stays out of this war.`,
    );
  }
  const sent = sendReinforcements(state, allyId, armyId, offer);
  if (!sent.ok) return sent;
  pause(state, 'TROOPS', askerId, allyId);
  changeRelation(state, askerId, allyId, -5);
  if (enemyId) changeRelation(state, allyId, enemyId, -12);
  record(
    state,
    'good',
    `${state.realms[allyId]!.name} sends ${offer.soldiers.toLocaleString('en')} soldiers to ${state.realms[askerId]!.name}.`,
    [askerId, allyId],
  );
  return done({
    soldiers: offer.soldiers,
    days: sent.value.arriveDay - state.day,
  });
}

export type Support = 'gold' | 'food' | 'powder';

export function supportOffer(
  state: GameState,
  allyId: string,
  askerId: string,
  kind: Support,
): number {
  const ally = state.realms[allyId]!;
  if (!areAlliedRealms(state, allyId, askerId)) return 0;
  const share =
    0.12 + 0.1 * clamp((relationOf(state, allyId, askerId) - 60) / 40, 0, 1);
  return Math.floor((ally.store[kind] * share) / 10) * 10;
}

/** Asks an ally for gold, food or powder from its own stores. */
export function requestSupport(
  state: GameState,
  askerId: string,
  allyId: string,
  kind: Support,
): Outcome<number> {
  if (!areAlliedRealms(state, askerId, allyId)) {
    return refuse('Only allies give support.');
  }
  const wait = checkPause(state, 'MONEY', askerId, allyId);
  if (wait) return refuse(wait);
  const amount = supportOffer(state, allyId, askerId, kind);
  if (amount < 100) {
    return refuse(`${state.realms[allyId]!.name} has too little to share.`);
  }
  state.realms[allyId]!.store[kind] -= amount;
  state.realms[askerId]!.store[kind] += amount;
  pause(state, 'MONEY', askerId, allyId);
  changeRelation(state, askerId, allyId, -9);
  return done(amount);
}

// ------------------------------------------------------------------ peace

export const PEACE_TEXT: Record<PeaceTerms, { label: string; hint: string }> = {
  WHITE: {
    label: 'White peace',
    hint: 'The fighting stops and everyone keeps what they hold now.',
  },
  DEMAND_TRIBUTE: {
    label: 'Demand tribute',
    hint: 'They pay you gold and everyone keeps what they hold now.',
  },
  OFFER_TRIBUTE: {
    label: 'Offer tribute',
    hint: 'You pay them gold and everyone keeps what they hold now.',
  },
};

export const tributeOf = (realm: Realm): number =>
  Math.floor(
    Math.min(
      realm.store.gold * 0.35,
      (realm.ledger?.income.total ?? 3000) * 5,
    ) / 50,
  ) * 50;

const opponentIn = (war: War, realmId: string): string =>
  war.attackerId === realmId ? war.defenderId : war.attackerId;

/** How much a realm wants the war to stop. Above zero it takes white peace. */
export function weighPeace(
  state: GameState,
  war: War,
  realmId: string,
): { score: number; reason: string } {
  const enemyId = opponentIn(war, realmId);
  const own = militaryOf(state, realmId).total;
  const enemy = Math.max(1, militaryOf(state, enemyId).total);
  const realm = state.realms[realmId]!;
  const lasted = (state.day - war.startDay) / 30;
  const quiet = (state.day - war.lastActionDay) / 30;
  const taken = war.gains[realmId]?.length ?? 0;
  const lost = war.gains[enemyId]?.length ?? 0;
  const score =
    (enemy / Math.max(1, own) - 1) * 22 +
    realm.weariness * 0.7 +
    lasted * 1.1 +
    quiet * 5 +
    (lost - taken) * 7 -
    24 -
    realm.ambition * 8;
  return {
    score,
    reason:
      own > enemy * 1.25
        ? `${realm.name} believes it is winning.`
        : lost > 0
          ? `${realm.name} wants its lost land back first.`
          : `${realm.name} is not tired of this war yet.`,
  };
}

export function proposePeace(
  state: GameState,
  fromId: string,
  toId: string,
  terms: PeaceTerms,
): Outcome {
  const war = warBetween(state, fromId, toId);
  if (!war) return refuse('You are not at war with them.');
  const wait = checkPause(state, 'PEACE', fromId, toId);
  if (wait) return refuse(wait);
  const other = state.realms[toId]!;
  const view = weighPeace(state, war, toId);
  const score =
    view.score +
    (terms === 'OFFER_TRIBUTE' ? 26 : terms === 'DEMAND_TRIBUTE' ? -30 : 0);
  pause(state, 'PEACE', fromId, toId);
  if (score <= 0) return refuse(`${other.name} refuses. ${view.reason}`);
  makePeace(state, war, fromId, terms);
  return done(undefined, `${other.name} accepts. The war is over.`);
}

/** Terms are always seen from the side that proposed them. */
export function makePeace(
  state: GameState,
  war: War,
  proposerId: string,
  terms: PeaceTerms,
): void {
  const otherId = opponentIn(war, proposerId);
  let extra = '';
  if (terms !== 'WHITE') {
    const payer =
      state.realms[terms === 'OFFER_TRIBUTE' ? proposerId : otherId]!;
    const taker =
      state.realms[terms === 'OFFER_TRIBUTE' ? otherId : proposerId]!;
    const gold = tributeOf(payer);
    payer.store.gold -= gold;
    taker.store.gold += gold;
    extra = ` ${payer.name} pays ${gold.toLocaleString('en')} gold.`;
  }
  const text = `${state.realms[proposerId]!.name} and ${state.realms[otherId]!.name} make peace.${extra}`;
  endWar(state, war, 'PEACE', text);
  record(state, 'info', text, [proposerId, otherId]);
}

/** The computer asks the player for peace; the player answers when he likes. */
export function offerPeaceToPlayer(
  state: GameState,
  war: War,
  fromId: string,
): void {
  const open = state.decisions.some(
    (entry) => entry.kind === 'PEACE_OFFER' && entry.warId === war.id,
  );
  if (open || pauseLeft(state, 'PEACE', fromId, state.playerId) > 0) return;
  pause(state, 'PEACE', fromId, state.playerId);
  const view = weighPeace(state, war, fromId);
  const terms: PeaceTerms = view.score > 34 ? 'OFFER_TRIBUTE' : 'WHITE';
  ask(state, {
    kind: 'PEACE_OFFER',
    warId: war.id,
    fromId,
    terms,
    gold: terms === 'OFFER_TRIBUTE' ? tributeOf(state.realms[fromId]!) : 0,
  });
}

/** Friendships slowly drift back to normal; alliances keep them warm. */
export function driftRelations(state: GameState): void {
  for (const [key, value] of Object.entries(state.relations)) {
    const [a, b] = key.split('|') as [string, string];
    if (!state.realms[a]?.alive || !state.realms[b]?.alive) {
      delete state.relations[key];
      continue;
    }
    if (warBetween(state, a, b)) {
      state.relations[key] = Math.max(0, value - 0.5);
      continue;
    }
    const goal = areAlliedRealms(state, a, b)
      ? 84
      : naturalRelation(state, a, b);
    state.relations[key] = value + clamp((goal - value) * 0.012, -0.35, 0.35);
  }
}

export const alliedSoldiers = (army: FieldArmy): number =>
  armySoldiers(army) -
  (army.contingents.find((part) => part.realmId === army.realmId)?.soldiers ??
    0);
