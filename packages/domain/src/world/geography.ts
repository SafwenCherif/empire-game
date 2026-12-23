import { geometryContainsPoint } from '../castles.js';
import { haversineKm } from '../geo.js';
import type { Position, TerritoryGeometry } from '../models.js';
import { WORLD_RULES } from './rules.js';
import type { Link, LinkKind } from './state.js';

/**
 * Works out the territorial graph from the shapes on the map. Neighbouring
 * districts share the same border points, so a land border is a stretch of
 * boundary that two districts have in common. Crossings by water are found
 * from the distance between coasts and stored as links of their own.
 */

export interface District {
  id: string;
  name: string;
  center: Position;
  areaSqKm: number;
  geometry: TerritoryGeometry;
}

/**
 * Sea lanes and crossings that mattered in the age, by city. They are added to
 * the ones measured on the map; an entry whose cities are missing is ignored.
 */
export const STRATEGIC_CROSSINGS: readonly [string, string, LinkKind][] = [
  ['Istanbul', 'Thessaloniki', 'SEA'],
  ['İzmir', 'Athens', 'SEA'],
  ['Nicosia', 'Beirut', 'SEA'],
  ['Catania', 'Catanzaro', 'STRAIT'],
  ['Palermo', 'Tunis', 'SEA'],
  ['Bari', 'Tirana', 'SEA'],
  ['Venice', 'Zagreb', 'SEA'],
  ['Barcelona', 'Cagliari', 'SEA'],
  ['Gibraltar', 'Fez', 'STRAIT'],
  ['London', 'Lille', 'STRAIT'],
  ['Dublin', 'Manchester', 'SEA'],
  ['København', 'Malmö', 'STRAIT'],
  ['Stockholm', 'Helsinki', 'SEA'],
  ['Alexandria', 'Athens', 'SEA'],
  ['Busan', 'Fukuoka', 'SEA'],
  ['Aden', 'Djibouti', 'STRAIT'],
];

export interface DistrictGeography {
  links: Link[];
  coastal: boolean;
  port: boolean;
}

/** A piece of boundary between two districts (or a district and the sea). */
export interface BorderEdge {
  from: Position;
  to: Position;
  a: string;
  b: string | null;
}

const polygonsOf = (geometry: TerritoryGeometry): Position[][][] =>
  geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

function planarArea(ring: readonly Position[]): number {
  let sum = 0;
  for (let i = 1; i < ring.length; i += 1) {
    sum += ring[i - 1]![0] * ring[i]![1] - ring[i]![0] * ring[i - 1]![1];
  }
  return Math.abs(sum / 2);
}

interface EdgeUse {
  id: string;
  /** Whether it is on the district's mainland rather than an outlying isle. */
  main: boolean;
}
interface SharedEdge {
  from: Position;
  to: Position;
  uses: EdgeUse[];
}

function collectEdges(districts: readonly District[]): SharedEdge[] {
  const edges = new Map<string, SharedEdge>();
  for (const district of districts) {
    const polygons = polygonsOf(district.geometry);
    const areas = polygons.map((polygon) => planarArea(polygon[0] ?? []));
    const largest = areas.indexOf(Math.max(...areas));
    polygons.forEach((polygon, index) => {
      for (const ring of polygon) {
        for (let i = 1; i < ring.length; i += 1) {
          const from = ring[i - 1]!;
          const to = ring[i]!;
          if (from[0] === to[0] && from[1] === to[1]) continue;
          const one = `${from[0]},${from[1]}`;
          const two = `${to[0]},${to[1]}`;
          const key = one < two ? `${one}|${two}` : `${two}|${one}`;
          const use = { id: district.id, main: index === largest };
          const known = edges.get(key);
          if (!known) edges.set(key, { from, to, uses: [use] });
          else if (!known.uses.some((entry) => entry.id === district.id)) {
            known.uses.push(use);
          }
        }
      }
    });
  }
  return [...edges.values()];
}

export function borderEdges(districts: readonly District[]): BorderEdge[] {
  return collectEdges(districts).map((edge) => ({
    from: edge.from,
    to: edge.to,
    a: edge.uses[0]!.id,
    b: edge.uses[1]?.id ?? null,
  }));
}

/** Coast points a few kilometres apart, enough to measure crossings. */
function coastPoints(edges: readonly SharedEdge[]): Map<string, Position[]> {
  const points = new Map<string, Position[]>();
  for (const edge of edges) {
    if (edge.uses.length !== 1) continue;
    const id = edge.uses[0]!.id;
    const list = points.get(id) ?? [];
    if (list.length === 0) points.set(id, list);
    const steps = Math.min(
      12,
      Math.max(1, Math.ceil(haversineKm(edge.from, edge.to) / 25)),
    );
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      const point: Position = [
        edge.from[0] + (edge.to[0] - edge.from[0]) * t,
        edge.from[1] + (edge.to[1] - edge.from[1]) * t,
      ];
      const last = list[list.length - 1];
      if (!last || haversineKm(last, point) > 8) list.push(point);
    }
  }
  return points;
}

interface Crossing {
  a: string;
  b: string;
  km: number;
  from: Position;
  to: Position;
}

/** The narrowest water between every two coasts closer than `maxKm`. */
function nearestCrossings(
  coasts: ReadonlyMap<string, Position[]>,
  maxKm: number,
): Map<string, Crossing> {
  const cell = 3;
  const grid = new Map<string, { id: string; point: Position }[]>();
  const keyOf = (x: number, y: number): string => `${x}:${y}`;
  for (const [id, points] of coasts) {
    for (const point of points) {
      const key = keyOf(
        Math.floor(point[0] / cell),
        Math.floor(point[1] / cell),
      );
      const bucket = grid.get(key);
      if (bucket) bucket.push({ id, point });
      else grid.set(key, [{ id, point }]);
    }
  }
  const best = new Map<string, Crossing>();
  for (const [id, points] of coasts) {
    for (const point of points) {
      const cx = Math.floor(point[0] / cell);
      const cy = Math.floor(point[1] / cell);
      // Degrees of longitude shrink towards the poles.
      const reach = Math.min(
        6,
        Math.ceil(
          maxKm /
            (111 * cell * Math.max(0.2, Math.cos((point[1] * Math.PI) / 180))),
        ),
      );
      for (let dx = -reach; dx <= reach; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (const other of grid.get(keyOf(cx + dx, cy + dy)) ?? []) {
            if (other.id <= id) continue;
            // A cheap test first: most pairs are far apart.
            if (Math.abs(other.point[1] - point[1]) * 111 > maxKm) continue;
            const km = haversineKm(point, other.point);
            if (km > maxKm) continue;
            const key = `${id}|${other.id}`;
            const known = best.get(key);
            if (!known || km < known.km) {
              best.set(key, {
                a: id,
                b: other.id,
                km,
                from: point,
                to: other.point,
              });
            }
          }
        }
      }
    }
  }
  return best;
}

/** Whether a straight crossing would run over somebody else's land. */
function crossesLand(
  crossing: Crossing,
  districts: readonly { district: District; box: number[] }[],
): boolean {
  for (const t of [0.25, 0.5, 0.75]) {
    const point: Position = [
      crossing.from[0] + (crossing.to[0] - crossing.from[0]) * t,
      crossing.from[1] + (crossing.to[1] - crossing.from[1]) * t,
    ];
    for (const { district, box } of districts) {
      if (
        point[0] < box[0]! ||
        point[1] < box[1]! ||
        point[0] > box[2]! ||
        point[1] > box[3]!
      )
        continue;
      if (geometryContainsPoint(district.geometry, point)) return true;
    }
  }
  return false;
}

export function buildGeography(
  districts: readonly District[],
): Record<string, DistrictGeography> {
  const byId = new Map(districts.map((entry) => [entry.id, entry]));
  const edges = collectEdges(districts);
  const perimeter = new Map<string, number>();
  const shared = new Map<string, { main: number; isle: number }>();
  for (const edge of edges) {
    const km = haversineKm(edge.from, edge.to);
    for (const use of edge.uses) {
      perimeter.set(use.id, (perimeter.get(use.id) ?? 0) + km);
    }
    for (const one of edge.uses) {
      for (const two of edge.uses) {
        if (one.id >= two.id) continue;
        const key = `${one.id}|${two.id}`;
        const length = shared.get(key) ?? { main: 0, isle: 0 };
        if (one.main || two.main) length.main += km;
        else length.isle += km;
        shared.set(key, length);
      }
    }
  }

  const links = new Map<string, Link[]>(
    districts.map((entry) => [entry.id, []]),
  );
  const linked = new Set<string>();
  const connect = (a: string, b: string, kind: LinkKind): void => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (linked.has(key)) return;
    linked.add(key);
    const km = Math.round(
      Math.max(10, haversineKm(byId.get(a)!.center, byId.get(b)!.center)),
    );
    links.get(a)!.push({ id: b, kind, km });
    links.get(b)!.push({ id: a, kind, km });
  };

  // Two districts that only touch at a corner are not neighbours; very small
  // districts may have a short border because all their borders are short.
  for (const [key, length] of shared) {
    const [a, b] = key.split('|') as [string, string];
    const least = Math.min(
      WORLD_RULES.minBorderKm,
      0.12 * Math.min(perimeter.get(a)!, perimeter.get(b)!),
    );
    if (length.main >= least) connect(a, b, 'LAND');
    else if (length.isle >= least) connect(a, b, 'STRAIT');
  }
  // An inland district is never cut off: keep at least its longest border.
  const coasts = coastPoints(edges);
  for (const district of districts) {
    if (links.get(district.id)!.length > 0 || coasts.has(district.id)) continue;
    const longest = [...shared.entries()]
      .filter(([key]) => key.split('|').includes(district.id))
      .sort((x, y) => y[1].main + y[1].isle - (x[1].main + x[1].isle))[0];
    if (longest) {
      const [a, b] = longest[0].split('|') as [string, string];
      connect(a, b, 'LAND');
    }
  }

  const byName = new Map<string, string>();
  for (const district of districts) {
    if (!byName.has(district.name)) byName.set(district.name, district.id);
  }
  for (const [one, two, kind] of STRATEGIC_CROSSINGS) {
    const a = byName.get(one);
    const b = byName.get(two);
    if (a && b && coasts.has(a) && coasts.has(b)) connect(a, b, kind);
  }
  // Two coasts either side of a third district's short shore are not a
  // crossing: the way between them is by land.
  const neighbours = (id: string): Set<string> =>
    new Set(
      links
        .get(id)!
        .filter((link) => link.kind === 'LAND')
        .map((link) => link.id),
    );
  const sameShore = (a: string, b: string): boolean => {
    const near = neighbours(a);
    return [...neighbours(b)].some((id) => near.has(id));
  };

  // Water: straits first, then the shortest sea lanes of every coast.
  const boxes = districts.map((district) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const polygon of polygonsOf(district.geometry)) {
      for (const [x, y] of polygon[0] ?? []) {
        box[0] = Math.min(box[0]!, x);
        box[1] = Math.min(box[1]!, y);
        box[2] = Math.max(box[2]!, x);
        box[3] = Math.max(box[3]!, y);
      }
    }
    return { district, box };
  });
  const crossings = [
    ...nearestCrossings(coasts, WORLD_RULES.seaKm).values(),
  ].sort((one, two) => one.km - two.km);
  const lanes = new Map<string, number>();
  for (const crossing of crossings) {
    const key = `${crossing.a}|${crossing.b}`;
    if (linked.has(key) || shared.has(key)) continue;
    if (sameShore(crossing.a, crossing.b)) continue;
    const used = Math.max(
      lanes.get(crossing.a) ?? 0,
      lanes.get(crossing.b) ?? 0,
    );
    if (used >= WORLD_RULES.seaLinksPerProvince) continue;
    if (crossing.km > 12 && crossesLand(crossing, boxes)) continue;
    connect(
      crossing.a,
      crossing.b,
      crossing.km <= WORLD_RULES.straitKm ? 'STRAIT' : 'SEA',
    );
    lanes.set(crossing.a, (lanes.get(crossing.a) ?? 0) + 1);
    lanes.set(crossing.b, (lanes.get(crossing.b) ?? 0) + 1);
  }

  // Remote islands and continents: an ocean route to the nearest coast, so
  // that every place in the world can be reached somehow.
  const group = new Map<string, string>();
  const rootOf = (id: string): string => {
    let root = id;
    while (group.get(root) !== undefined && group.get(root) !== root) {
      root = group.get(root)!;
    }
    return root;
  };
  for (const district of districts) group.set(district.id, district.id);
  for (const key of linked) {
    const [a, b] = key.split('|') as [string, string];
    group.set(rootOf(a), rootOf(b));
  }
  const members = new Map<string, District[]>();
  for (const district of districts) {
    const root = rootOf(district.id);
    members.set(root, [...(members.get(root) ?? []), district]);
  }
  const islands = [...members.values()].sort((x, y) => y.length - x.length);
  const mainland = islands.shift() ?? [];
  while (islands.length > 0) {
    let best: { index: number; a: string; b: string; km: number } | null = null;
    islands.forEach((island, index) => {
      for (const a of island) {
        if (!coasts.has(a.id)) continue;
        for (const b of mainland) {
          if (!coasts.has(b.id)) continue;
          const km = haversineKm(a.center, b.center);
          if (!best || km < best.km) best = { index, a: a.id, b: b.id, km };
        }
      }
    });
    if (!best) break;
    const { index, a, b } = best as { index: number; a: string; b: string };
    connect(a, b, 'SEA');
    mainland.push(...islands.splice(index, 1)[0]!);
  }

  const result: Record<string, DistrictGeography> = {};
  for (const district of districts) {
    const coast = coasts.get(district.id) ?? [];
    const own = links.get(district.id)!;
    const byWater = own.some((link) => link.kind !== 'LAND');
    const coastal =
      byWater ||
      coast.length * 8 >= Math.min(40, perimeter.get(district.id)! / 8);
    result[district.id] = {
      links: own.sort((one, two) => one.km - two.km),
      coastal,
      port:
        coastal &&
        (byWater && !own.some((link) => link.kind === 'LAND')
          ? true
          : coast.some(
              (point) =>
                haversineKm(point, district.center) <= WORLD_RULES.portKm,
            )),
    };
  }
  return result;
}
