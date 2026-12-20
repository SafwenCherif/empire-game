import { describe, expect, it } from 'vitest';
import {
  CASTLES,
  CASTLE_TIER_CONTROL_RADIUS_KM,
  circlePolygon,
  findCastle,
  siegeRegion,
  CASTLE_TIERS,
  castleControl,
  castlesAtYear,
  geometryContainsPoint,
} from './castles.js';
import type { Territory } from './models.js';

const square: Territory = {
  id: 't1',
  worldId: 'w',
  name: 'Square',
  areaSqKm: 1,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ],
  },
};

describe('castle dataset', () => {
  it('has unique ids and valid coordinates and tiers', () => {
    const ids = new Set(CASTLES.map((entry) => entry.id));
    expect(ids.size).toBe(CASTLES.length);
    for (const entry of CASTLES) {
      expect(entry.position[0]).toBeGreaterThanOrEqual(-180);
      expect(entry.position[0]).toBeLessThanOrEqual(180);
      expect(entry.position[1]).toBeGreaterThanOrEqual(-85);
      expect(entry.position[1]).toBeLessThanOrEqual(85);
      expect(CASTLE_TIERS).toContain(entry.tier);
    }
  });

  it('only shows castles that exist in the given year', () => {
    const ids = castlesAtYear(1000).map((entry) => entry.id);
    expect(ids).toContain('prague-castle');
    expect(ids).not.toContain('rumeli-hisari');
    expect(castlesAtYear(1500).map((entry) => entry.id)).toContain(
      'rumeli-hisari',
    );
  });
});

describe('castle control', () => {
  it('detects points inside polygons and holes', () => {
    expect(geometryContainsPoint(square.geometry, [5, 5])).toBe(true);
    expect(geometryContainsPoint(square.geometry, [15, 5])).toBe(false);
  });

  it('derives the owner from the territory containing the castle', () => {
    const castle = { ...CASTLES[0]!, position: [5, 5] as [number, number] };
    expect(castleControl(castle, [square], { t1: 'e1' })).toEqual({
      territoryId: 't1',
      empireId: 'e1',
    });
    expect(castleControl(castle, [square], { t1: null })).toEqual({
      territoryId: 't1',
      empireId: null,
    });
    const outside = { ...castle, position: [50, 50] as [number, number] };
    expect(castleControl(outside, [square], { t1: 'e1' })).toEqual({
      territoryId: null,
      empireId: null,
    });
  });
});

function haversineKm(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

describe('siege regions', () => {
  it('builds a closed circle at the requested radius', () => {
    const center: [number, number] = [28.9, 41];
    const circle = circlePolygon(center, 50);
    const ring = circle.coordinates[0]!;
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    for (const point of ring) {
      expect(haversineKm(center, point as [number, number])).toBeGreaterThan(
        48,
      );
      expect(haversineKm(center, point as [number, number])).toBeLessThan(52);
    }
    expect(geometryContainsPoint(circle, center)).toBe(true);
  });

  it('scales the region with the castle tier and contains the castle', () => {
    const citadel = findCastle('krak-des-chevaliers')!;
    const castle = findCastle('bran-castle')!;
    expect(citadel.tier).toBe('CITADEL');
    expect(CASTLE_TIER_CONTROL_RADIUS_KM[citadel.tier]).toBeGreaterThan(
      CASTLE_TIER_CONTROL_RADIUS_KM[castle.tier],
    );
    expect(geometryContainsPoint(siegeRegion(citadel), citadel.position)).toBe(
      true,
    );
  });
});
