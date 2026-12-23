import { attackEstimate, lastReport } from './intelligence.js';
import { defaultExpedition, forecastMarch } from './war.js';
import {
  idleArmies,
  militaryOf,
  oddsAgainst,
  satisfactionOf,
  scoutDefence,
} from './forces.js';
import { relationOf } from './diplomacy.js';
import { castleAccess, politicalBlock, reachableProvinces } from './routes.js';
import { WORLD_RULES } from './rules.js';
import { siegeOutlook } from './sieges.js';
import {
  activeWarsOf,
  alliesOfRealm,
  areAlliedRealms,
  armiesOf,
  armySoldiers,
  castlesOf,
  formatDate,
  provincesOf,
  warBetween,
  type GameState,
} from './state.js';

/**
 * The council's answer to "what can I do now?". There is always at least one
 * entry, and an action that is not possible says why.
 */
export interface Advice {
  id: string;
  tone: 'urgent' | 'chance' | 'plan';
  title: string;
  text: string;
  /** What the button does. */
  go:
    | { kind: 'PROVINCE'; id: string }
    | { kind: 'CASTLE'; id: string }
    | { kind: 'ARMY'; id: string }
    | { kind: 'REALM'; id: string }
    /** Opens the 3D scene of a siege. */
    | { kind: 'SIEGE'; id: string }
    /** Opens the window that gathers a defence against an army. */
    | { kind: 'DEFEND'; armyId: string }
    | {
        kind: 'PANEL';
        panel: 'ECONOMY' | 'MILITARY' | 'DIPLOMACY' | 'WARS' | 'TERRITORIES';
      }
    | { kind: 'WAIT' };
  button: string;
}

const people = (value: number): string =>
  Math.round(value).toLocaleString('en');

export function adviceFor(state: GameState): Advice[] {
  const realm = state.realms[state.playerId]!;
  if (!realm.alive) return [];
  const list: Advice[] = [];
  const add = (entry: Advice): void => {
    list.push(entry);
  };
  const lands = provincesOf(state, realm.id);
  const force = militaryOf(state, realm.id);
  const mood = satisfactionOf(state, realm.id);
  const armies = armiesOf(state, realm.id);
  const wars = activeWarsOf(state, realm.id);

  // Danger first.
  for (const army of Object.values(state.armies)) {
    if (army.mission?.kind !== 'ATTACK') continue;
    const target = state.provinces[army.mission.provinceId]!;
    if (target.ownerId !== realm.id) continue;
    add({
      id: `threat-${army.id}`,
      tone: 'urgent',
      title: `${state.realms[army.realmId]!.name} marches on ${target.name}`,
      text: `About ${people(armySoldiers(army))} soldiers arrive in ${Math.max(0, army.mission.arriveDay - state.day)} days. The city has ${people(scoutDefence(state, target.id).soldiers)} defenders.`,
      go: { kind: 'DEFEND', armyId: army.id },
      button: 'Defend it',
    });
  }
  for (const siege of Object.values(state.sieges)) {
    const castle = state.castles[siege.castleId]!;
    const besieger = state.armies[siege.armyId];
    if (besieger?.realmId === realm.id) {
      add({
        id: `siege-${castle.id}`,
        tone: 'chance',
        title: `Siege of ${castle.name}, week ${siege.engine.round + 1}`,
        text: `${Math.round(castle.wall)}% of the wall stands and ${people(castle.garrison.soldiers)} defenders hold it. ${siege.lastNotes[0] ?? 'Your guns are being moved into place.'}`,
        go: { kind: 'SIEGE', id: castle.id },
        button: 'Go to the siege',
      });
      continue;
    }
    if (castle.ownerId !== realm.id || !besieger) continue;
    add({
      id: `besieged-${castle.id}`,
      tone: 'urgent',
      title: `${castle.name} is under siege`,
      text: `${state.realms[besieger.realmId]!.name} surrounds it with about ${people(armySoldiers(besieger))} soldiers. ${people(castle.garrison.soldiers)} defenders hold the walls. An army can break the siege in the field.`,
      go: { kind: 'CASTLE', id: castle.id },
      button: 'Relieve it',
    });
  }
  if (!realm.capitalId) {
    const castle = [...castlesOf(state, realm.id)].sort(
      (a, b) => b.garrison.soldiers - a.garrison.soldiers,
    )[0];
    if (castle) {
      add({
        id: 'last-stand',
        tone: 'urgent',
        title: 'Take back a city',
        text: `Your last city is lost, but ${castle.name} still holds with ${people(castle.garrison.soldiers)} soldiers. Lead them out and retake the city around it.`,
        go: { kind: 'CASTLE', id: castle.id },
        button: 'Open the castle',
      });
    }
  }
  if (realm.ledger && realm.ledger.balance < 0) {
    const left = realm.store.gold / -realm.ledger.balance;
    if (left < 8) {
      add({
        id: 'broke',
        tone: 'urgent',
        title: 'The treasury is running dry',
        text: `You lose ${people(-realm.ledger.balance)} gold a month and have ${people(realm.store.gold)} left. Raise taxes, lower the military share, or conquer richer land.`,
        go: { kind: 'PANEL', panel: 'ECONOMY' },
        button: 'Open the budget',
      });
    }
  }
  if (mood < 45) {
    add({
      id: 'mood',
      tone: 'urgent',
      title: 'Your people are unhappy',
      text: `Satisfaction is ${Math.round(mood)}%. Fewer men enlist and taxes bring in less. Lower the citizen tax or spend more on social services.`,
      go: { kind: 'PANEL', panel: 'ECONOMY' },
      button: 'Open the budget',
    });
  }
  for (const army of armies) {
    const need =
      (armySoldiers(army) * WORLD_RULES.fieldRation) / WORLD_RULES.daysPerMonth;
    if (army.status !== 'BATTLE' && army.food < need * 12) {
      add({
        id: `hungry-${army.id}`,
        tone: 'urgent',
        title: `The ${army.name} is running out of food`,
        text: 'Send supplies from the capital, or bring the army home.',
        go: { kind: 'ARMY', id: army.id },
        button: 'Open the army',
      });
    }
  }

  // Chances to expand: the best target for the best force.
  const idle = idleArmies(state, realm.id);
  const { army, troops, strength } = defaultExpedition(state);
  const soldiers = troops.soldiers;
  // Places an army is already on its way to need no advice.
  const underway = new Set(
    armies.flatMap((army) => (army.mission ? [army.mission.provinceId] : [])),
  );
  const targets = reachableProvinces(state, realm.id)
    .filter((province) => !underway.has(province.id))
    .map((province) => ({
      province,
      block: politicalBlock(state, realm.id, province.ownerId),
      odds: lastReport(state, province.id)
        ? oddsAgainst(strength, lastReport(state, province.id)!.local)
        : 0,
      war: !!warBetween(state, realm.id, province.ownerId),
    }))
    .sort(
      (a, b) =>
        Number(b.war) - Number(a.war) ||
        b.odds +
          b.province.population / 1e6 -
          a.odds -
          a.province.population / 1e6,
    );
  const open = targets.filter((entry) => !entry.block);
  const chance = open.find((entry) => entry.odds >= 0.55);
  if (chance) {
    const from = army?.provinceId ?? realm.capitalId;
    const march =
      from &&
      forecastMarch(
        state,
        realm.id,
        from,
        chance.province.id,
        troops,
        army?.pace ?? 'STEADY',
      );
    const info = attackEstimate(
      state,
      chance.province.id,
      strength,
      march ? march.days : 0,
    )!;
    const pct = (n: number) =>
      n > 0.97 ? 'over 97%' : n < 0.03 ? 'under 3%' : Math.round(n * 100) + '%';
    add({
      id: `attack-${chance.province.id}`,
      tone: 'chance',
      title: `${chance.war ? 'Carry on the war: take' : 'Attack'} ${chance.province.name}`,
      text: `${people(troops.soldiers)} soldiers · ${pct(info.odds)} against the reported garrison (~${people(info.local.soldiers)}). ${formatDate(info.day, true)} · ${info.source}. ${info.relief ? 'Possible combined relief within ' + info.relief.days + ' days (+' + people(info.relief.soldiers) + ') gives ' + pct(info.relief.odds) + '.' : 'No observed help within reach. Other forces may arrive.'}`,
      go: { kind: 'PROVINCE', id: chance.province.id },
      button: 'Plan the attack',
    });
  }
  const castles = Object.values(state.castles).filter((castle) => {
    if (castle.ownerId === realm.id || state.sieges[castle.id]) return false;
    const access = castleAccess(state, realm.id, castle.id);
    return access.ok;
  });
  const inside = castles.find(
    (castle) => state.provinces[castle.provinceId]!.ownerId === realm.id,
  );
  if (inside) {
    add({
      id: `castle-${inside.id}`,
      tone: 'chance',
      title: `Besiege ${inside.name}`,
      text: `It stands inside your own territory and costs ${state.provinces[inside.provinceId]!.name} a fifth of its income. ${siegeOutlook(state, inside.id, soldiers).text}`,
      go: { kind: 'CASTLE', id: inside.id },
      button: 'Plan the siege',
    });
  }

  for (const army of idle) {
    if (army.provinceId === realm.capitalId || army.role === 'COLUMN') continue;
    add({
      id: `idle-${army.id}`,
      tone: 'plan',
      title: `The ${army.name} waits in ${state.provinces[army.provinceId]!.name}`,
      text: `${people(armySoldiers(army))} soldiers are ready to march on, rest, or go home for supplies.`,
      go: { kind: 'ARMY', id: army.id },
      button: 'Give orders',
    });
  }

  // Nothing to win right now: say why, and what helps.
  if (!chance && targets.length > 0) {
    const first = open[0];
    const truce = targets.find((entry) => entry.block);
    const monthly = realm.ledger?.recruits ?? 0;
    add({
      id: 'grow',
      tone: 'plan',
      title: first ? 'Build up your strength' : 'Use the peace to grow',
      text: first
        ? `Every neighbour is still too strong; the weakest is ${first.province.name}, where you would win about ${Math.round(first.odds * 100)}% of battles. ${monthly > 0 ? `You recruit ${people(monthly)} soldiers a month.` : 'You recruit nobody at the moment: raise the military budget.'} Allies can also lend you troops.`
        : `${truce?.block ?? ''} Until then, recruit, save and make friends.`,
      go: { kind: 'PANEL', panel: 'MILITARY' },
      button: 'Open the military',
    });
  }
  if (wars.length > 0) {
    add({
      id: 'wars',
      tone: 'plan',
      title: `You are at war with ${wars.map((war) => state.realms[war.attackerId === realm.id ? war.defenderId : war.attackerId]!.name).join(' and ')}`,
      text: 'See battles, losses and gains, ask allies for help, or offer peace.',
      go: { kind: 'PANEL', panel: 'WARS' },
      button: 'Open the war',
    });
  }
  if (alliesOfRealm(state, realm.id).length === 0) {
    const near = [...new Set(targets.map((entry) => entry.province.ownerId))]
      .filter(
        (id) =>
          !warBetween(state, realm.id, id) &&
          !areAlliedRealms(state, realm.id, id),
      )
      .sort(
        (a, b) =>
          relationOf(state, realm.id, b) - relationOf(state, realm.id, a),
      )[0];
    if (near) {
      add({
        id: 'friend',
        tone: 'plan',
        title: `Make a friend of ${state.realms[near]!.name}`,
        text: `Friendship is ${Math.round(relationOf(state, realm.id, near))}. Above ${WORLD_RULES.allianceThreshold} you can ask for an alliance, and allies send soldiers, gold and food.`,
        go: { kind: 'REALM', id: near },
        button: 'Open diplomacy',
      });
    }
  }
  if (list.length < 2 || force.total === 0) {
    add({
      id: 'wait',
      tone: 'plan',
      title: 'Let time pass',
      text: `It is ${formatDate(state.day)}. Taxes, recruits and new cannons come in at the end of every month. You rule ${lands.length} ${lands.length === 1 ? 'territory' : 'territories'}.`,
      go: { kind: 'WAIT' },
      button: 'Let a month pass',
    });
  }
  return list;
}
