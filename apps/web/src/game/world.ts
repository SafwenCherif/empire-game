import {
  borderEdges,
  buildGeography,
  placeCastles,
  planPowers,
  type BorderEdge,
  type Castle,
  type District,
  type Position,
  type TerritoryGeometry,
  type WorldPlan,
} from '@empire/domain';
import data from './cities.json';

/**
 * The land itself: 1,205 districts around Natural Earth cities. Shapes never
 * change during a game, so they live here and not in the saved state.
 */
export const DISTRICTS: readonly District[] = (
  data as unknown as [string, number, number, number, TerritoryGeometry][]
).map(([name, lng, lat, areaSqKm, geometry], index) => ({
  id: `p${index}`,
  name: name.replace(/\s+/g, ' '),
  center: [lng, lat] as Position,
  areaSqKm,
  geometry,
}));

export const DISTRICT_BY_ID = new Map(
  DISTRICTS.map((entry) => [entry.id, entry]),
);

let edges: BorderEdge[] | null = null;
/** Every stretch of border and coast, to draw frontiers between empires. */
export const worldBorders = (): BorderEdge[] =>
  (edges ??= borderEdges(DISTRICTS));

export interface Preview {
  plan: WorldPlan;
  geography: ReturnType<typeof buildGeography>;
  castles: Map<string, Castle[]>;
  /** Which realm of the plan holds each district. */
  holder: Map<string, WorldPlan['realms'][number]>;
}
let preview: Preview | null = null;

/** The world of 1450 as it stands before the player joins it. */
export function worldPreview(): Preview {
  if (preview) return preview;
  const geography = buildGeography(DISTRICTS);
  const plan = planPowers(DISTRICTS, geography);
  const holder = new Map(
    plan.realms.flatMap((realm) =>
      realm.districtIds.map((id) => [id, realm] as const),
    ),
  );
  preview = { plan, geography, castles: placeCastles(DISTRICTS), holder };
  return preview;
}
