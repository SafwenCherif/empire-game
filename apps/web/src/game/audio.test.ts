import { expect, it } from 'vitest';
import {
  createCampaign,
  defaultExpedition,
  raiseArmy,
  orderAttack,
  writeSave,
} from '@empire/domain';
import { DISTRICTS } from './world.js';
import { getStore } from './store.js';
import { themeFor } from './audio.js';

const city = (name: string) => DISTRICTS.find((d) => d.name === name)!.id;
const campaign = () =>
  createCampaign(DISTRICTS, { cityId: city('Tunis'), seed: 'map' });

it('tracks the player expedition without changing the campaign or reacting to hidden orders', () => {
  const game = campaign();
  const view = { ...getStore(), game };
  expect(themeFor(getStore())).toBe('title');
  expect(themeFor(view)).toBe('peace');
  expect(
    themeFor({
      ...view,
      dialog: { kind: 'ATTACK', provinceId: city('Annaba'), castleId: null },
    }),
  ).toBe('plans');
  const result = raiseArmy(game, game.playerId, defaultExpedition(game).levy);
  if (!result.ok) throw Error(result.reason);
  const army = result.value;
  expect(orderAttack(game, army.id, city('Annaba')).ok).toBe(true);
  const before = writeSave(game);
  expect(themeFor(view)).toBe('road');
  expect(writeSave(game)).toBe(before);
  army.realmId = 'foreign';
  expect(themeFor(view)).toBe('peace');
});
it('gives scenes priority and ends the victory cue after continuing', () => {
  const game = campaign();
  const view = { ...getStore(), game };
  game.decisions = [{ kind: 'ENDING', id: 'end' }];
  game.ending = 'DEFEAT';
  expect(themeFor(view)).toBe('defeat');
  game.ending = 'VICTORY';
  expect(themeFor(view)).toBe('victory');
  expect(themeFor({ ...view, scene: { kind: 'BATTLE', battleId: 'b' } })).toBe(
    'battle',
  );
  expect(themeFor({ ...view, scene: { kind: 'SIEGE', castleId: 'c' } })).toBe(
    'battle',
  );
  expect(themeFor({ ...view, scene: { kind: 'PARADE', armyId: 'a' } })).toBe(
    'road',
  );
  game.decisions = [];
  expect(themeFor(view)).toBe('peace');
});
