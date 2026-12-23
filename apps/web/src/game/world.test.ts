import { describe, expect, it } from 'vitest';
import {
  createCampaign,
  POWERS,
  reach,
  reachableProvinces,
  readSave,
  STRATEGIC_CROSSINGS,
  writeSave,
} from '@empire/domain';
import { DISTRICTS, worldPreview } from './world.js';

const idOf = (name: string): string =>
  DISTRICTS.find((entry) => entry.name === name)!.id;
const ankara = () =>
  createCampaign(DISTRICTS, { cityId: idOf('Ankara'), seed: 'map' });

describe('the real world map', () => {
  it('names only cities that exist', () => {
    const names = new Set(DISTRICTS.map((entry) => entry.name));
    const missing = [
      ...POWERS.flatMap((power) =>
        power.cities.map((city) => city.replace(/\s+/g, ' ')),
      ),
      ...STRATEGIC_CROSSINGS.flatMap(([a, b]) => [a, b]),
    ].filter((name) => !names.has(name));
    expect(missing).toEqual([]);
  });

  it('connects every district, both ways, to one world', () => {
    const { geography } = worldPreview();
    const seen = new Set(['p0']);
    const queue = ['p0'];
    for (let at = 0; at < queue.length; at += 1) {
      for (const link of geography[queue[at]!]!.links) {
        const back = geography[link.id]!.links.some(
          (entry) => entry.id === queue[at],
        );
        expect(back).toBe(true);
        if (!seen.has(link.id)) {
          seen.add(link.id);
          queue.push(link.id);
        }
      }
    }
    expect(seen.size).toBe(DISTRICTS.length);
  });

  it('starts every power in control of all of its land', () => {
    const { plan, holder } = worldPreview();
    expect(holder.size).toBe(DISTRICTS.length);
    const byzantium = plan.realms.find(
      (realm) => realm.name === 'Byzantine Empire',
    )!;
    expect(byzantium.districtIds).toEqual(
      ['Istanbul', 'Thessaloniki', 'Bursa', 'İzmir'].map(idOf),
    );
  });

  it('opens Bursa first, then İzmir and Istanbul, then Thessaloniki', () => {
    const state = ankara();
    const me = state.playerId;
    const open = (name: string): boolean => reach(state, me, idOf(name)).ok;
    expect(open('Bursa')).toBe(true);
    expect(open('Istanbul')).toBe(false);
    expect(open('İzmir')).toBe(false);
    expect(open('Thessaloniki')).toBe(false);
    expect(reach(state, me, idOf('Thessaloniki')).reason).toMatch(/Bursa/);
    expect(
      reachableProvinces(state, me)
        .map((entry) => entry.name)
        .sort(),
    ).toEqual(['Adana', 'Bursa', 'Konya', 'Samsun']);
  });

  it('puts castles across Europe and the Balkans', () => {
    const { castles } = worldPreview();
    const names = [...castles.values()].flat().map((entry) => entry.name);
    expect(names.length).toBeGreaterThan(110);
    for (const name of [
      'Constantinople',
      'Bursa Castle',
      'Kalemegdan (Belgrade Fortress)',
      'Berat Castle',
      'Prague Castle',
      'Tower of London',
    ]) {
      expect(names).toContain(name);
    }
    // Nothing that was built after the campaign begins.
    expect(names).not.toContain('Yedikule Fortress');
  });

  it('fits into the storage of a browser', () => {
    const text = writeSave(ankara());
    expect(text.length).toBeLessThan(1_300_000);
    expect(readSave(text).ok).toBe(true);
  });
});
