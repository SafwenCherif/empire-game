import { changeRelation } from './diplomacy.js';
import { satisfactionOf } from './forces.js';
import {
  ask,
  clamp,
  done,
  provincesOf,
  refuse,
  roll,
  type GameState,
  type Outcome,
  type Realm,
} from './state.js';

/**
 * Matters the council brings before the player every few months. Each choice
 * moves real gold, food, men or goodwill; ignoring a matter is always allowed.
 */

export interface CouncilChoice {
  label: string;
  effect: string;
  gold?: number;
  food?: number;
  apply: (state: GameState, realm: Realm) => void;
}
export interface CouncilMatter {
  id: string;
  title: string;
  story: (capital: string) => string;
  when: (state: GameState, realm: Realm) => boolean;
  choices: CouncilChoice[];
}

const mood = (by: number) => (state: GameState, realm: Realm) => {
  for (const province of provincesOf(state, realm.id)) {
    province.satisfaction = clamp(province.satisfaction + by, 0, 100);
  }
};
const capital = (state: GameState, realm: Realm) =>
  realm.capitalId ? state.provinces[realm.capitalId]! : null;

export const COUNCIL_MATTERS: readonly CouncilMatter[] = [
  {
    id: 'palace-gates',
    title: 'At the palace gates',
    story: (city) =>
      `In ${city} the craftsmen refuse to supply the barracks until their old bills are paid. The guards wait for an order.`,
    when: (state, realm) => satisfactionOf(state, realm.id) < 58,
    choices: [
      {
        label: 'Pay what is owed',
        effect: '3,000 gold. Satisfaction +8 everywhere.',
        gold: 3000,
        apply: mood(8),
      },
      {
        label: 'Let the soldiers clear the gates',
        effect: 'Training +2. Satisfaction −5 everywhere.',
        apply: (state, realm) => {
          realm.training = clamp(realm.training + 2, 0, 95);
          mood(-5)(state, realm);
        },
      },
    ],
  },
  {
    id: 'province-charter',
    title: 'A province without a governor',
    story: () =>
      'The notables of your latest conquest ask for a charter of their own. Your general would rather take over their workshops.',
    when: (state, realm) =>
      provincesOf(state, realm.id).some(
        (entry) =>
          entry.conqueredDay !== null && state.day - entry.conqueredDay < 720,
      ),
    choices: [
      {
        label: 'Grant the charter',
        effect:
          '2,000 gold. The newest province: satisfaction +14 and a larger market.',
        gold: 2000,
        apply: (state, realm) => {
          const newest = [...provincesOf(state, realm.id)].sort(
            (a, b) => (b.conqueredDay ?? -1) - (a.conqueredDay ?? -1),
          )[0];
          if (!newest) return;
          newest.satisfaction = clamp(newest.satisfaction + 14, 0, 100);
          newest.market *= 1.08;
        },
      },
      {
        label: 'Take the workshops',
        effect: '6 cannons. Satisfaction −4 everywhere.',
        apply: (state, realm) => {
          realm.reserve.cannons += 6;
          mood(-4)(state, realm);
        },
      },
    ],
  },
  {
    id: 'flood',
    title: 'The river is out of its banks',
    story: (city) =>
      `Below the walls of ${city} farmers beg for new dykes. The granaries stand close to the water.`,
    when: (state, realm) => capital(state, realm) !== null,
    choices: [
      {
        label: 'Build the dykes',
        effect: '2,500 gold. The capital’s harvest grows by 12% for good.',
        gold: 2500,
        apply: (state, realm) => {
          const home = capital(state, realm);
          if (home) home.farmland = Math.round(home.farmland * 1.12);
        },
      },
      {
        label: 'Move the grain uphill',
        effect: '1,500 food is lost. Satisfaction −2 everywhere.',
        food: 1500,
        apply: mood(-2),
      },
    ],
  },
  {
    id: 'smiths',
    title: 'The choice of the smiths',
    story: (city) =>
      `The master smiths of ${city} can arm your recruits or forge ploughs before the sowing.`,
    when: () => true,
    choices: [
      {
        label: 'Arm the recruits',
        effect: '1,500 gold. 2,500 sets of arms and training +2.',
        gold: 1500,
        apply: (_state, realm) => {
          realm.store.equipment += 2500;
          realm.training = clamp(realm.training + 2, 0, 95);
        },
      },
      {
        label: 'Forge ploughs',
        effect: '3,000 food now. Satisfaction +3 everywhere.',
        apply: (state, realm) => {
          realm.store.food += 3000;
          mood(3)(state, realm);
        },
      },
    ],
  },
  {
    id: 'merchants',
    title: 'A guild asks for a licence',
    story: (city) =>
      `Foreign merchants want a quarter of their own in ${city}. They would pay for it, and they would bring news and rivals with them.`,
    when: (state, realm) => (capital(state, realm)?.market ?? 0) > 3000,
    choices: [
      {
        label: 'Sell the licence',
        effect: '+4,000 gold. The capital’s market shrinks by 4%.',
        apply: (state, realm) => {
          realm.store.gold += 4000;
          const home = capital(state, realm);
          if (home) home.market *= 0.96;
        },
      },
      {
        label: 'Protect our own traders',
        effect: 'The capital’s market grows by 5%.',
        apply: (state, realm) => {
          const home = capital(state, realm);
          if (home) home.market *= 1.05;
        },
      },
    ],
  },
  {
    id: 'pilgrims',
    title: 'Pilgrims on the road',
    story: () =>
      'Thousands of foreign pilgrims cross your land. Their rulers watch how they are treated.',
    when: (state, realm) => capital(state, realm) !== null,
    choices: [
      {
        label: 'Guard and feed them',
        effect: '1,200 gold. Friendship +4 with every neighbour.',
        gold: 1200,
        apply: (state, realm) => {
          const near = new Set(
            provincesOf(state, realm.id).flatMap((entry) =>
              entry.links.map((link) => state.provinces[link.id]!.ownerId),
            ),
          );
          near.delete(realm.id);
          for (const id of near) changeRelation(state, realm.id, id, 4);
        },
      },
      {
        label: 'Charge a road toll',
        effect: '+1,800 gold.',
        apply: (_state, realm) => {
          realm.store.gold += 1800;
        },
      },
    ],
  },
];

export const findMatter = (id: string): CouncilMatter | undefined =>
  COUNCIL_MATTERS.find((entry) => entry.id === id);

/** About twice a year something needs the ruler's word. */
export function raiseMatters(state: GameState): void {
  const realm = state.realms[state.playerId];
  if (!realm?.alive || state.monthsDone < 3) return;
  if (state.decisions.length > 0 || roll(state) > 0.16) return;
  const fresh = COUNCIL_MATTERS.filter(
    (entry) =>
      (state.cooldowns[`MATTER|${entry.id}`] ?? 0) <= state.day &&
      entry.when(state, realm),
  );
  const matter = fresh[Math.floor(roll(state) * fresh.length)];
  if (!matter) return;
  state.cooldowns[`MATTER|${matter.id}`] = state.day + 720;
  ask(state, { kind: 'COUNCIL', matter: matter.id });
}

export function decideMatter(
  state: GameState,
  matterId: string,
  choiceIndex: number,
): Outcome {
  const realm = state.realms[state.playerId]!;
  const choice = findMatter(matterId)?.choices[choiceIndex];
  if (!choice) return refuse('That matter is closed.');
  if (choice.gold && realm.store.gold < choice.gold) {
    return refuse('The treasury cannot afford this.');
  }
  if (choice.food && realm.store.food < choice.food) {
    return refuse('The granaries do not hold that much.');
  }
  realm.store.gold -= choice.gold ?? 0;
  realm.store.food -= choice.food ?? 0;
  choice.apply(state, realm);
  return done(undefined);
}
