import type { Position, Territory, TerritoryGeometry } from './models.js';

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
