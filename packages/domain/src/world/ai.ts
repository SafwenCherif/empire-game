import { winChance } from '../army.js';
import {
  changeRelation,
  makePeace,
  offerPeaceToPlayer,
  relationOf,
  sendEnvoy,
  signAlliance,
  weighAlliance,
  weighPeace,
} from './diplomacy.js';
import {
  judgeArmy,
  militaryOf,
  oddsAgainst,
  reserveStrength,
  satisfactionOf,
  scoutDefence,
} from './forces.js';
import {
  canAttack,
  castleAccess,
  findRoute,
  politicalBlock,
  reachableProvinces,
  travelDays,
} from './routes.js';
import { DIFFICULTIES, WORLD_RULES } from './rules.js';
import { siegeOutlook } from './sieges.js';
import {
  activeWarsOf,
  alliesOfRealm,
  areAlliedRealms,
  armiesOf,
  armySoldiers,
  ask,
  castlesOf,
  hashText,
  livingRealms,
  provincesOf,
  roll,
  warBetween,
  type FieldArmy,
  type GameState,
  type Realm,
  type War,
} from './state.js';
import {
  declareWar,
  forecastMarch,
  orderAttack,
  orderMove,
  orderRelief,
  orderSiege,
  raiseArmy,
  sendGarrison,
  sendHome,
  suggestSupplies,
} from './war.js';

/**
 * The rulers of the other empires. They read the same state, give the same
 * orders and pay the same prices as the player; nothing here creates men,
 * money or guns.
 */

const enemyOf = (war: War, realmId: string): string =>
  war.attackerId === realmId ? war.defenderId : war.attackerId;

/** Once a month: policy, garrisons, diplomacy, war and peace. */
export function governRealm(state: GameState, realm: Realm): void {
  if (!realm.alive || realm.id === state.playerId) return;
  setPolicy(state, realm);
  keepGarrisons(state, realm);
  const wars = activeWarsOf(state, realm.id);
  if (wars.length > 0) {
    for (const war of wars) considerPeace(state, realm, war);
  } else considerWar(state, realm);
  if (roll(state) < 0.1) courtNeighbour(state, realm);
}

function setPolicy(state: GameState, realm: Realm): void {
  const mood = satisfactionOf(state, realm.id);
  const atWar = activeWarsOf(state, realm.id).length > 0;
  const force = militaryOf(state, realm.id);
  const income = realm.ledger?.income.total ?? 1;
  const wages =
    force.total * WORLD_RULES.soldierPay +
    force.cannons * WORLD_RULES.cannonUpkeep;
  const poor = wages > income * 0.42;
  const base = WORLD_RULES.taxes;
  if (mood < 42) {
    realm.budget = { military: 30, social: 50, savings: 20 };
    realm.taxes = { citizens: 14, market: 13, port: 11 };
  } else if (atWar) {
    realm.budget = { military: 60, social: 25, savings: 15 };
    realm.taxes = {
      citizens: mood > 60 ? 24 : 20,
      market: base.market + 3,
      port: base.port + 2,
    };
  } else {
    realm.budget = poor
      ? { military: 45, social: 30, savings: 25 }
      : { ...WORLD_RULES.budget };
    realm.taxes = {
      citizens: mood > 78 ? 23 : base.citizens,
      market: base.market,
      port: base.port,
    };
  }
}

/** Sends men from the reserve to cities that are nearly undefended. */
function keepGarrisons(state: GameState, realm: Realm): void {
  if (!realm.capitalId || realm.reserve.soldiers < 2500) return;
  const weak = provincesOf(state, realm.id)
    .filter((entry) => entry.id !== realm.capitalId)
    .filter(
      (entry) => entry.garrison.soldiers < 300 + entry.population * 0.0035,
    )
    .sort((a, b) => a.garrison.soldiers - b.garrison.soldiers)[0];
  if (!weak) return;
  const coming = armiesOf(state, realm.id).some(
    (army) =>
      army.mission?.kind === 'GARRISON' && army.mission.provinceId === weak.id,
  );
  if (coming) return;
  sendGarrison(
    state,
    realm.id,
    { provinceId: weak.id },
    {
      soldiers: Math.floor(
        Math.min(realm.reserve.soldiers * 0.12, weak.population * 0.006),
      ),
      cannons: 0,
    },
  );
}

function courtNeighbour(state: GameState, realm: Realm): void {
  const near = reachableProvinces(state, realm.id)
    .map((entry) => entry.ownerId)
    .filter((id, index, all) => all.indexOf(id) === index);
  // Rulers make friends with one neighbour and rivals of another.
  const friend = near
    .filter(
      (id) =>
        !warBetween(state, realm.id, id) &&
        !areAlliedRealms(state, realm.id, id),
    )
    .sort(
      (a, b) => relationOf(state, realm.id, b) - relationOf(state, realm.id, a),
    )[0];
  if (!friend) return;
  if (
    relationOf(state, realm.id, friend) > WORLD_RULES.allianceThreshold &&
    weighAlliance(state, realm.id, friend).score > 0
  ) {
    if (friend === state.playerId) {
      const open = state.decisions.some(
        (entry) => entry.kind === 'ALLIANCE_OFFER',
      );
      if (!open) ask(state, { kind: 'ALLIANCE_OFFER', fromId: realm.id });
    } else signAlliance(state, realm.id, friend);
    return;
  }
  if (realm.store.gold > 6000) sendEnvoy(state, realm.id, friend);
  const rival = near.find((id) => id !== friend && roll(state) < 0.3);
  if (rival) changeRelation(state, realm.id, rival, -2);
}

function considerWar(state: GameState, realm: Realm): void {
  const difficulty = DIFFICULTIES[state.difficulty];
  if (!realm.capitalId || realm.weariness > 22) return;
  if (satisfactionOf(state, realm.id) < 48) return;
  if (armiesOf(state, realm.id).length > 0) return;
  if (roll(state) > 0.02 * realm.ambition) return;
  const force = {
    soldiers: realm.reserve.soldiers * 0.75,
    cannons: realm.reserve.cannons * 0.8,
  };
  const strength = reserveStrength(state, realm.id, force);
  let best: { id: string; score: number } | null = null;
  for (const province of reachableProvinces(state, realm.id)) {
    const owner = state.realms[province.ownerId]!;
    if (politicalBlock(state, realm.id, owner.id)) continue;
    const relation = relationOf(state, realm.id, owner.id);
    if (relation > 55) continue;
    const player = owner.id === state.playerId;
    if (player) {
      if (state.monthsDone < difficulty.graceMonths) continue;
      if (roll(state) > difficulty.aggression * 0.6) continue;
      // The player is never set upon by everyone at once.
      if (activeWarsOf(state, state.playerId).length > 0) continue;
    }
    const odds = oddsAgainst(strength, scoutDefence(state, province.id));
    if (odds < 0.72) continue;
    const worth =
      province.population / 200_000 + (province.port ? 0.3 : 0) + odds;
    const score = worth + (55 - relation) / 40 + roll(state) * 0.4;
    if (!best || score > best.score) best = { id: owner.id, score };
  }
  if (best) declareWar(state, realm.id, best.id);
}

function considerPeace(state: GameState, realm: Realm, war: War): void {
  const enemyId = enemyOf(war, realm.id);
  if (state.day - war.startDay < 90) return;
  const view = weighPeace(state, war, realm.id);
  if (view.score <= 6) return;
  if (enemyId === state.playerId) {
    if (roll(state) < 0.35) offerPeaceToPlayer(state, war, realm.id);
    return;
  }
  const other = weighPeace(state, war, enemyId);
  if (other.score > 0) makePeace(state, war, realm.id, 'WHITE');
  else if (view.score > 45 && other.score > -26) {
    makePeace(state, war, realm.id, 'OFFER_TRIBUTE');
  }
}

/** Every day: answers to armies that are already marching. */
export function respondToThreats(state: GameState): void {
  for (const army of Object.values(state.armies)) {
    const { mission } = army;
    if (mission?.kind !== 'ATTACK') continue;
    // The news needs a day; after that the decision has been made.
    if (state.day !== mission.startDay + 1) continue;
    const province = state.provinces[mission.provinceId]!;
    const owner = state.realms[province.ownerId]!;
    if (owner.id === army.realmId) continue;
    if (owner.id !== state.playerId) defend(state, owner, army);
    for (const ally of alliesOfRealm(state, owner.id)) {
      if (ally.id !== state.playerId) helpAlly(state, ally, owner, army);
    }
  }
}

function defend(state: GameState, realm: Realm, threat: FieldArmy): void {
  const goal = state.provinces[threat.mission!.provinceId]!;
  if (!realm.capitalId || realm.capitalId === goal.id) return;
  const danger = judgeArmy(state, threat).strength;
  const there = scoutDefence(state, goal.id).strength;
  if (there > danger * 1.25) return;
  const route = findRoute(state, realm.id, realm.capitalId, goal.id);
  if (!route) return;
  // March with enough to win, or stay home and hold the capital.
  for (const share of [0.45, 0.6, 0.75]) {
    const troops = {
      soldiers: Math.floor(realm.reserve.soldiers * share),
      cannons: Math.floor(realm.reserve.cannons * share),
    };
    if (troops.soldiers < 400) return;
    const days = travelDays(route, troops.soldiers, troops.cannons, 'FORCED');
    if (state.day + days > threat.mission!.arriveDay) continue;
    const together = reserveStrength(state, realm.id, troops) * 0.94 + there;
    if (together < danger * (share === 0.75 ? 0.85 : 1.1)) continue;
    const raised = raiseArmy(state, realm.id, {
      ...troops,
      ...suggestSupplies(realm, troops.soldiers, troops.cannons, 2),
      pace: 'FORCED',
      king: share > 0.6,
    });
    if (raised.ok) {
      raised.value.warId = threat.warId;
      orderMove(state, raised.value.id, goal.id);
    }
    return;
  }
}

/** An ally of the victim sends a contingent to stand in the threatened city. */
function helpAlly(
  state: GameState,
  ally: Realm,
  victim: Realm,
  threat: FieldArmy,
): void {
  if (!ally.capitalId || activeWarsOf(state, ally.id).length > 0) return;
  if (areAlliedRealms(state, ally.id, threat.realmId)) return;
  if (militaryOf(state, ally.id).lent > 0) return;
  if (armiesOf(state, ally.id).length > 0) return;
  if (relationOf(state, ally.id, victim.id) < 70 || roll(state) > 0.6) return;
  const goal = threat.mission!.provinceId;
  const route = findRoute(state, ally.id, ally.capitalId, goal);
  if (!route || route.km > 1500) return;
  const soldiers = Math.floor(ally.reserve.soldiers * 0.3);
  if (soldiers < 500) return;
  const cannons = Math.floor(ally.reserve.cannons * 0.25);
  const raised = raiseArmy(state, ally.id, {
    soldiers,
    cannons,
    ...suggestSupplies(ally, soldiers, cannons, 3),
  });
  if (!raised.ok) return;
  raised.value.warId = threat.warId;
  if (orderMove(state, raised.value.id, goal).ok) {
    changeRelation(state, ally.id, threat.realmId, -10);
  } else sendHome(state, raised.value);
}

/** Every few days: what the armies of a realm at war do next. */
export function leadArmies(state: GameState): void {
  for (const realm of livingRealms(state)) {
    if (realm.id === state.playerId) continue;
    if ((state.day + (hashText(realm.id) % 5)) % 5 !== 0) continue;
    const armies = armiesOf(state, realm.id);
    const wars = activeWarsOf(state, realm.id);
    if (armies.length === 0 && wars.length === 0) continue;
    for (const army of armies) {
      if (army.status === 'CAMPED') command(state, realm, army, wars);
    }
    if (wars.length > 0 && !armiesOf(state, realm.id).some((a) => a.warId)) {
      campaign(state, realm, wars);
    }
  }
}

interface Goal {
  kind: 'CITY' | 'CASTLE' | 'RELIEF';
  id: string;
  score: number;
}

function bestGoal(
  state: GameState,
  realm: Realm,
  wars: readonly War[],
  strength: number,
  soldiers: number,
  food: number,
): Goal | null {
  let best: Goal | null = null;
  const offer = (goal: Goal): void => {
    if (!best || goal.score > best.score) best = goal;
  };
  for (const siege of Object.values(state.sieges)) {
    const besieger = state.armies[siege.armyId];
    if (state.castles[siege.castleId]!.ownerId !== realm.id || !besieger)
      continue;
    if (!warBetween(state, realm.id, besieger.realmId)) continue;
    const odds = winChance(strength, judgeArmy(state, besieger).strength);
    if (odds >= 0.62) {
      offer({ kind: 'RELIEF', id: siege.castleId, score: odds + 1 });
    }
  }
  for (const war of wars) {
    const enemyId = enemyOf(war, realm.id);
    // The attacker presses on; the defender mostly wants his own land back.
    const eager = war.attackerId === realm.id ? 0 : -0.15;
    for (const province of provincesOf(state, enemyId)) {
      if (!canAttack(state, realm.id, province.id).ok) continue;
      const odds = oddsAgainst(strength, scoutDefence(state, province.id));
      let needed: number =
        enemyId === state.playerId
          ? DIFFICULTIES[state.difficulty].boldness
          : 0.65;
      // A ruler who was attacked first wants his own land back. He marches on
      // the enemy's homeland only later, and only when he is sure of it.
      if (war.defenderId === realm.id && province.homeId !== realm.id) {
        if (state.day - war.startDay < 180) continue;
        needed = Math.max(needed, 0.85);
      }
      if (odds < needed) continue;
      offer({
        kind: 'CITY',
        id: province.id,
        score:
          odds +
          province.population / 400_000 +
          eager +
          (province.homeId === realm.id ? 0.6 : 0),
      });
    }
    // A siege without two months of bread is lost before it begins.
    if (food < soldiers * WORLD_RULES.fieldRation * 2) continue;
    for (const castle of castlesOf(state, enemyId)) {
      if (state.sieges[castle.id]) continue;
      if (!castleAccess(state, realm.id, castle.id).ok) continue;
      const outlook = siegeOutlook(state, castle.id, soldiers);
      if (outlook.ratio < 0.7) continue;
      const inside =
        state.provinces[castle.provinceId]!.ownerId === realm.id ? 0.5 : -0.4;
      offer({
        kind: 'CASTLE',
        id: castle.id,
        score: Math.min(1, outlook.ratio * 0.6) + inside,
      });
    }
  }
  return best;
}

const carryOut = (state: GameState, army: FieldArmy, goal: Goal): boolean =>
  (goal.kind === 'CITY'
    ? orderAttack(state, army.id, goal.id)
    : goal.kind === 'CASTLE'
      ? orderSiege(state, army.id, goal.id)
      : orderRelief(state, army.id, goal.id)
  ).ok;

function command(
  state: GameState,
  realm: Realm,
  army: FieldArmy,
  wars: readonly War[],
): void {
  const soldiers = armySoldiers(army);
  if (wars.length === 0 && army.warId === null) {
    sendHome(state, army);
    return;
  }
  // Allied help stays with the ally until that war is over.
  const war = army.warId ? state.wars[army.warId] : undefined;
  const guest =
    war && war.attackerId !== realm.id && war.defenderId !== realm.id;
  if (guest) {
    if (war.endDay !== null) sendHome(state, army);
    return;
  }
  const worn =
    soldiers < army.startSoldiers * 0.5 || army.food < soldiers * 0.12;
  // Even a victorious army needs to rest before it marches on.
  if ((army.fatigue > 14 || army.morale < 45) && !worn) return;
  const goal = worn
    ? null
    : bestGoal(
        state,
        realm,
        wars,
        judgeArmy(state, army).strength,
        soldiers,
        army.food,
      );
  if (goal) {
    army.pace = 'STEADY';
    if (carryOut(state, army, goal)) return;
  }
  // Guard a threatened city, otherwise go home for fresh men.
  const threatened = Object.values(state.armies).some(
    (other) =>
      other.mission?.kind === 'ATTACK' &&
      other.mission.provinceId === army.provinceId,
  );
  if (!threatened) sendHome(state, army);
}

function campaign(state: GameState, realm: Realm, wars: readonly War[]): void {
  if (!realm.capitalId || realm.reserve.soldiers < 1200) return;
  const ready = wars.filter(
    (war) =>
      state.day - war.startDay >=
      WORLD_RULES.mobilizationDays + (hashText(`${war.id}|${realm.id}`) % 20),
  );
  if (ready.length === 0) return;
  if (realm.store.food < realm.reserve.soldiers * 0.3) return;
  const troops = {
    soldiers: Math.floor(realm.reserve.soldiers * 0.72),
    cannons: Math.floor(realm.reserve.cannons * 0.8),
  };
  const goal = bestGoal(
    state,
    realm,
    ready,
    reserveStrength(state, realm.id, troops) * 0.93,
    troops.soldiers,
    realm.store.food * 0.9,
  );
  if (!goal) return;
  const provinceId =
    goal.kind === 'CITY' ? goal.id : state.castles[goal.id]!.provinceId;
  const own = state.provinces[provinceId]!.ownerId === realm.id;
  if (
    !own &&
    goal.kind !== 'RELIEF' &&
    !forecastMarch(
      state,
      realm.id,
      realm.capitalId,
      provinceId,
      troops,
      'STEADY',
    )
  )
    return;
  const raised = raiseArmy(state, realm.id, {
    ...troops,
    ...suggestSupplies(realm, troops.soldiers, troops.cannons, 3),
    king: roll(state) < 0.4,
  });
  if (!raised.ok) return;
  if (!carryOut(state, raised.value, goal)) sendHome(state, raised.value);
}
