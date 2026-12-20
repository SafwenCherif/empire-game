import type { ArmySize, CastleTier, SiegeEngine } from '@empire/domain';

export const ENGINE_LABELS: Readonly<
  Record<SiegeEngine, { singular: string; plural: string; verb: string }>
> = {
  RAM: { singular: 'battering ram', plural: 'battering rams', verb: 'pound' },
  TREBUCHET: {
    singular: 'trebuchet',
    plural: 'trebuchets',
    verb: 'hurl stones at',
  },
  CANNON: { singular: 'cannon', plural: 'cannons', verb: 'bombard' },
};

export const ARMY_LABELS: Readonly<Record<ArmySize, string>> = {
  RAIDING_PARTY: 'Raiding party',
  FIELD_ARMY: 'Field army',
  GRAND_ARMY: 'Grand army',
  IMPERIAL_HOST: 'Imperial host',
};

export const TIER_LABELS: Readonly<Record<CastleTier, string>> = {
  CITADEL: 'citadel',
  FORTRESS: 'fortress',
  CASTLE: 'castle',
};
