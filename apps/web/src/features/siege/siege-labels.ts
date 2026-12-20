import type { CastleTier } from '@empire/domain';

export const TIER_LABELS: Readonly<Record<CastleTier, string>> = {
  CITADEL: 'citadel',
  FORTRESS: 'fortress',
  CASTLE: 'castle',
};
