import { describe, expect, it } from 'vitest';
import { createCampaign, writeSave } from '@empire/domain';
import { getStore, loadCampaign, ui } from './store.js';
import { DISTRICTS } from './world.js';

const id = (name: string) => DISTRICTS.find((place) => place.name === name)!.id;
const home = { kind: 'PROVINCE', id: id('Tunis') } as const;
const destination = { kind: 'PROVINCE', id: id('Annaba') } as const;

describe('campaign navigation', () => {
  it('returns to the previous selection and panel without changing the campaign', () => {
    const save = writeSave(
      createCampaign(DISTRICTS, { cityId: home.id, seed: 'navigation' }),
    );
    expect(loadCampaign(save).ok).toBe(true);
    const before = writeSave(getStore().game!);
    ui.openPanel('COUNCIL');
    ui.select(destination, true);
    ui.detail(false);
    expect(getStore()).toMatchObject({
      selection: destination,
      panel: 'COUNCIL',
      detail: 'COMPACT',
    });
    ui.detail(true);
    ui.capital();
    expect(getStore().selection).toEqual(home);
    ui.back();
    expect(getStore()).toMatchObject({
      selection: destination,
      detail: 'OPEN',
    });
    ui.back();
    expect(getStore()).toMatchObject({
      selection: destination,
      detail: 'COMPACT',
    });
    ui.back();
    expect(getStore()).toMatchObject({ selection: home, panel: 'COUNCIL' });
    expect(writeSave(getStore().game!)).toEqual(before);
    expect(loadCampaign(save).ok).toBe(true);
    expect(getStore()).toMatchObject({
      panel: null,
      trail: [],
      selection: home,
      detail: 'AUTO',
    });
  });
});
