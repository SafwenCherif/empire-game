import { geometryContainsPoint } from './castles.js';
import type {
  Empire,
  Position,
  Territory,
  TerritoryGeometry,
} from './models.js';

const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

function ringCentroid(ring: readonly Position[]): {
  centroid: Position;
  area: number;
} {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x0, y0] = ring[i]!;
    const [x1, y1] = ring[i + 1]!;
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(area) < 1e-12) {
    const first = ring[0] ?? [0, 0];
    return { centroid: [first[0], first[1]], area: 0 };
  }
  return {
    centroid: [cx / (3 * area), cy / (3 * area)],
    area: Math.abs(area / 2),
  };
}

/** Centre of the largest polygon of a territory (planar approximation). */
export function geometryCentroid(geometry: TerritoryGeometry): Position | null {
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let best: { centroid: Position; area: number } | null = null;
  for (const polygon of polygons) {
    const outer = polygon[0];
    if (!outer || outer.length < 4) continue;
    const candidate = ringCentroid(outer);
    if (!best || candidate.area > best.area) best = candidate;
  }
  return best?.centroid ?? null;
}

/** Area-weighted centre of everything an empire holds, or null if nothing. */
export function empireCentroid(
  empireId: string,
  territories: readonly Territory[],
  ownership: Readonly<Record<string, string | null>>,
): Position | null {
  let totalWeight = 0;
  let lng = 0;
  let lat = 0;
  for (const territory of territories) {
    if (ownership[territory.id] !== empireId) continue;
    const centre = geometryCentroid(territory.geometry);
    if (!centre) continue;
    const weight = Math.max(territory.areaSqKm, 1);
    totalWeight += weight;
    lng += centre[0] * weight;
    lat += centre[1] * weight;
  }
  return totalWeight > 0 ? [lng / totalWeight, lat / totalWeight] : null;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * A random point that lies inside a territory (deterministic for a seed), kept
 * a little away from the edges so a capital sits within the land, not on it.
 */
export function randomPointInGeometry(
  geometry: TerritoryGeometry,
  seed: string,
): Position | null {
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const rings = polygons
    .map((polygon) => polygon[0])
    .filter((ring): ring is Position[] => !!ring && ring.length >= 4);
  if (rings.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  let state = hashString(seed) || 1;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const margin = Math.min(maxX - minX, maxY - minY) * 0.04;
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const point: Position = [
      minX + next() * (maxX - minX),
      minY + next() * (maxY - minY),
    ];
    if (!geometryContainsPoint(geometry, point)) continue;
    // Prefer points with all four neighbours also inside (away from edges).
    const inset = [
      [margin, 0],
      [-margin, 0],
      [0, margin],
      [0, -margin],
    ] as const;
    if (
      attempt < 400 &&
      !inset.every(([dx, dy]) =>
        geometryContainsPoint(geometry, [point[0] + dx, point[1] + dy]),
      )
    ) {
      continue;
    }
    return point;
  }
  return geometryCentroid(geometry);
}

/**
 * Where an empire's capital stands, if it still holds the land it is on;
 * otherwise null (the capital has fallen or was never placed).
 */
export function empireCapital(
  empire: Pick<Empire, 'id' | 'capital'>,
  territories: readonly Territory[],
  ownership: Readonly<Record<string, string | null>>,
): Position | null {
  const capital = empire.capital;
  if (!capital) return null;
  for (const territory of territories) {
    if (ownership[territory.id] !== empire.id) continue;
    if (geometryContainsPoint(territory.geometry, capital)) return capital;
  }
  return null;
}

/** The capital if it is held, else the middle of the empire's lands. */
export function empireSeat(
  empire: Pick<Empire, 'id' | 'capital'>,
  territories: readonly Territory[],
  ownership: Readonly<Record<string, string | null>>,
): Position | null {
  return (
    empireCapital(empire, territories, ownership) ??
    empireCentroid(empire.id, territories, ownership)
  );
}
