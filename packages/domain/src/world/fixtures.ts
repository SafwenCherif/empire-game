import type { Position } from '../models.js';
import type { District } from './geography.js';
import { createCampaign, type NewGame } from './setup.js';
import type { GameState, Realm } from './state.js';

/**
 * A small map shaped like the example in the design notes. Cells are
 * rectangles that share their corners exactly, as the real districts do.
 *
 *   Thessaloniki - Istanbul
 *                     |
 *                   Bursa  - Ankara
 *                     |        |
 *   Athens (isle)   Izmir  - Konya
 */
const cell = (
  id: string,
  name: string,
  center: Position,
  [x0, y0, x1, y1]: [number, number, number, number],
): District => ({
  id,
  name,
  center,
  areaSqKm: (x1 - x0) * (y1 - y0) * 9000,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
  },
});

export const TEST_DISTRICTS: readonly District[] = [
  cell('ankara', 'Ankara', [32.86, 39.93], [31, 39, 36, 42]),
  cell('bursa', 'Bursa', [29.07, 40.2], [26, 39, 31, 42]),
  cell('izmir', 'İzmir', [27.14, 38.42], [26, 36, 31, 39]),
  cell('konya', 'Konya', [32.47, 37.88], [31, 36, 36, 39]),
  cell('istanbul', 'Istanbul', [28.97, 42.4], [26, 42, 31, 45]),
  cell('thessaloniki', 'Thessaloniki', [22.9, 42.6], [21, 42, 26, 45]),
  cell('athens', 'Athens', [24.6, 37.4], [22.5, 36.6, 25, 38]),
];

export function testCampaign(extra: Partial<NewGame> = {}): {
  state: GameState;
  me: Realm;
  byzantium: Realm;
  karaman: Realm;
} {
  const state = createCampaign(TEST_DISTRICTS, {
    cityId: 'ankara',
    name: 'Ankara Empire',
    seed: 'test',
    ...extra,
  });
  return {
    state,
    me: state.realms[state.playerId]!,
    byzantium: state.realms[state.provinces.bursa!.ownerId]!,
    karaman: state.realms[state.provinces.konya!.ownerId]!,
  };
}
