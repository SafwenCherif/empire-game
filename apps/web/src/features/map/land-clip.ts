import { difference } from '@turf/difference';
import { featureCollection, multiPolygon, polygon } from '@turf/helpers';
import { intersect } from '@turf/intersect';
import { union } from '@turf/union';
import unkinkPolygon from '@turf/unkink-polygon';
import { feature as topoFeature } from 'topojson-client';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import worldAtlas from 'world-atlas/land-50m.json';
import type { Topology } from 'topojson-specification';
import type {
  MultiPolygonGeometry,
  PolygonGeometry,
  Position,
  TerritoryGeometry,
} from '@empire/domain';

function asFeature(
  geometry: TerritoryGeometry,
): Feature<Polygon | MultiPolygon> {
  return {
    type: 'Feature',
    properties: {},
    geometry: geometry as unknown as Polygon | MultiPolygon,
  };
}

function cleanPolygonRings(rings: Position[][]): Position[][] {
  const seen = new Set<string>();
  const cleaned: Position[][] = [];
  for (let ringIndex = 0; ringIndex < rings.length; ringIndex += 1) {
    const ring = rings[ringIndex]!;
    const first = ring[0];
    const last = ring.at(-1);
    const closed =
      first !== undefined &&
      last !== undefined &&
      first[0] === last[0] &&
      first[1] === last[1];
    const vertices = closed ? ring.slice(0, -1) : ring;
    const unique: Position[] = [];
    for (const position of vertices) {
      const key = `${position[0]},${position[1]}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(position);
      }
    }
    if (unique.length < 3) {
      if (ringIndex === 0) return [];
      continue;
    }
    cleaned.push([...unique, unique[0]!]);
  }
  return cleaned;
}

function normalizeGeometry(
  geometry: Polygon | MultiPolygon,
): TerritoryGeometry | null {
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const validPolygons = polygons.flatMap((coordinates) => {
    const rings = cleanPolygonRings(coordinates as Position[][]);
    if (rings.length === 0) return [];
    // Un-kinking treats every ring as its own polygon, which turns holes into
    // separate islands. Polygons with holes come from boolean operations and
    // are already valid, so only single-ring shapes need the repair.
    if (rings.length > 1) return [rings];
    const result = unkinkPolygon({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: rings },
    });
    return result.features.map((feature) => feature.geometry.coordinates);
  });
  if (validPolygons.length === 0) return null;
  if (validPolygons.length === 1) {
    return {
      type: 'Polygon',
      coordinates:
        validPolygons[0] as unknown as PolygonGeometry['coordinates'],
    };
  }
  return {
    type: 'MultiPolygon',
    coordinates:
      validPolygons as unknown as MultiPolygonGeometry['coordinates'],
  };
}

function fromFeature(
  feature: Feature<Polygon | MultiPolygon> | null,
): TerritoryGeometry | null {
  return feature ? normalizeGeometry(feature.geometry) : null;
}

function cleanDrawnRing(ring: Position[]): Position[] {
  const [cleaned] = cleanPolygonRings([ring]);
  if (!cleaned) {
    throw new Error('Draw a boundary with at least three distinct points.');
  }
  return cleaned;
}

export function intersectGeometries(
  left: TerritoryGeometry,
  right: TerritoryGeometry,
): TerritoryGeometry | null {
  return fromFeature(
    intersect(featureCollection([asFeature(left), asFeature(right)])),
  );
}

export function subtractGeometry(
  subject: TerritoryGeometry,
  mask: TerritoryGeometry,
): TerritoryGeometry | null {
  return fromFeature(
    difference(featureCollection([asFeature(subject), asFeature(mask)])),
  );
}

export function unionGeometries(
  geometries: readonly TerritoryGeometry[],
): TerritoryGeometry | null {
  let result: TerritoryGeometry | null = null;
  for (const geometry of geometries) {
    result = result
      ? fromFeature(
          union(featureCollection([asFeature(result), asFeature(geometry)])),
        )
      : geometry;
  }
  return result;
}

/** Clips a freehand-drawn polygon to global land, retaining every land component. */
export function clipDrawnToLand(
  drawn: PolygonGeometry,
): TerritoryGeometry | null {
  const drawnFeature = polygon([
    cleanDrawnRing(drawn.coordinates[0] as Position[]),
  ]);
  const splitDrawnFeatures = unkinkPolygon(drawnFeature);
  const landFeature = multiPolygon(
    globalLandGeometry().coordinates as unknown as Position[][][],
  );
  const clippedPieces = splitDrawnFeatures.features.flatMap((piece) => {
    const features: Feature<Polygon | MultiPolygon>[] = [
      piece as Feature<Polygon>,
      landFeature as Feature<MultiPolygon>,
    ];
    const clipped = intersect(featureCollection(features));
    const geometry = fromFeature(clipped);
    return geometry ? [geometry] : [];
  });
  return unionGeometries(clippedPieces);
}

let cachedGlobalLand: MultiPolygonGeometry | null = null;

function globalLandGeometry(): MultiPolygonGeometry {
  if (cachedGlobalLand) return cachedGlobalLand;
  const topology = worldAtlas as unknown as Topology;
  const landObject = topology.objects.land;
  if (!landObject || landObject.type !== 'GeometryCollection') {
    throw new Error('The bundled global land dataset is unavailable.');
  }
  const landFeatureCollection = topoFeature(topology, landObject);
  if (!('features' in landFeatureCollection)) {
    throw new Error('The bundled global land dataset has an invalid shape.');
  }
  const geometry = landFeatureCollection.features[0]?.geometry;
  if (!geometry || geometry.type !== 'MultiPolygon') {
    throw new Error('The bundled global land dataset is not a MultiPolygon.');
  }
  cachedGlobalLand = {
    type: 'MultiPolygon',
    coordinates:
      geometry.coordinates as unknown as MultiPolygonGeometry['coordinates'],
  };
  return cachedGlobalLand;
}
