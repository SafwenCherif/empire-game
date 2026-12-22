import data from './cities.json';
import { intersect } from '@turf/intersect';
import { feature, featureCollection } from '@turf/helpers';
import {
  circlePolygon,
  haversineKm,
  economySetMetadata,
  type World,
  type Territory,
  type Empire,
  type WorldEvent,
  type Position,
  type TerritoryGeometry,
  type EmpireEconomy,
} from '@empire/domain';
import { subtractGeometry } from './features/map/land-clip.js';
import { population, type Council } from './solo-policy.js';
export const atlas = (
  data as unknown as [string, number, number, number, TerritoryGeometry][]
).map(([name, x, y, areaSqKm, geometry], i) => ({
  id: 'c1700000-0000-4000-8000-' + String(i).padStart(12, '0'),
  name,
  center: [x, y] as Position,
  geometry,
  areaSqKm,
  worldId: '',
}));
export const places = new Map(atlas.map((t) => [t.id, t]));
export type City = (typeof atlas)[number];
export function homeland(city: City) {
  if (city.areaSqKm <= 5000) return city;
  const ring = circlePolygon(city.center, 38);
  const cut = intersect(
    featureCollection([feature(city.geometry), feature(ring)]),
  );
  if (!cut) throw Error('Choisissez une autre ville.');
  const geometry = cut.geometry as TerritoryGeometry;
  function measure(r: Position[]) {
    let sum = 0;
    for (let i = 1; i < r.length; i++) {
      const [x, y] = r[i]!,
        [u, v] = r[i - 1]!;
      sum +=
        (((x - u) * Math.PI) / 180) *
        (Math.sin((y * Math.PI) / 180) + Math.sin((v * Math.PI) / 180));
    }
    return (Math.abs(sum) * 6371 ** 2) / 2;
  }
  const area = (
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  ).reduce(
    (total, poly) =>
      total + poly.reduce((n, r, i) => n + (i ? -1 : 1) * measure(r), 0),
    0,
  );
  if (area > 5000 || area <= 0) throw Error('District hors limite.');
  return { ...city, geometry, areaSqKm: Math.round(area * 100) / 100 };
}
export function realm(
  world: World,
  city: City,
  name: string,
  color: string,
  year: number,
) {
  const home = homeland(city);
  const territories: Territory[] = atlas.map((t) => ({
    ...(t.id === city.id ? home : t),
    worldId: world.id,
  }));
  const nearby = atlas
    .filter((t) => t !== city)
    .sort(
      (a, b) =>
        haversineKm(a.center, city.center) - haversineKm(b.center, city.center),
    );
  const seats = nearby.slice(0, 4);
  for (const t of atlas)
    if (
      t !== city &&
      seats.every((s) => haversineKm(s.center, t.center) > 1950)
    )
      seats.push(t);
  const domains = seats.map(() => [] as string[]);
  const small = nearby.slice(0, 3);
  for (const t of nearby) {
    let index = small.indexOf(t);
    if (index < 0) {
      index = 3;
      for (let i = 4; i < seats.length; i++)
        if (
          haversineKm(t.center, seats[i]!.center) <
          haversineKm(t.center, seats[index]!.center)
        )
          index = i;
    }
    domains[index]!.push(t.id);
  }
  if (home !== city) {
    const rest = subtractGeometry(city.geometry, home.geometry);
    if (rest) {
      const id = crypto.randomUUID();
      territories.push({
        id,
        name: 'Marches de ' + city.name,
        geometry: rest,
        worldId: world.id,
        areaSqKm: Math.max(0.01, city.areaSqKm - home.areaSqKm),
      });
      domains[0]!.push(id);
    }
  }
  const empires: Empire[] = [],
    events: WorldEvent[] = [];
  const council: Council = {
    player: '',
    founded: year,
    atlas: true,
    report:
      'Une couronne, une ville. Gagnez trois villes pour établir votre première province.',
    tax: 20,
    pending: null,
    people: {},
    relations: {},
  };
  function event(
    type: WorldEvent['type'],
    title: string,
    actorEmpireId: string | null,
    targetEmpireId: string | null,
    territoryIds: string[],
    metadata: Record<string, unknown>,
  ) {
    events.push({
      worldId: world.id,
      year,
      sequence: events.length + 1,
      type,
      title,
      description: null,
      actorEmpireId,
      targetEmpireId,
      territoryIds,
      metadata,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    });
  }
  const colors = [
    '#b96848',
    '#6579af',
    '#ad8c42',
    '#825a96',
    '#568e99',
    '#8b5259',
    '#628752',
    '#997453',
    '#447294',
    '#a1517b',
  ];
  [city, ...seats].forEach((seat, i) => {
    const id = crypto.randomUUID(),
      land = i ? domains[i - 1]! : [city.id];
    const title = i
      ? 'Couronne de ' + seat.name
      : name.trim() || 'Empire de ' + city.name;
    if (!i) council.player = id;
    const n = Math.sqrt(land.length);
    const eco: EmpireEconomy = {
      treasury: Math.round(430 + 95 * n),
      income: Math.round(95 + 22 * n),
      harvest: Math.round(42 + 20 * n),
      food: Math.round(130 + 55 * n),
      manpower: Math.round(14 + 6 * n),
      readiness: i ? 58 : 68,
      cannons: Math.round(2 + 2 * n),
    };
    empires.push({
      worldId: world.id,
      id,
      name: title,
      shortName: null,
      flagUrl: null,
      capital: seat.center,
      capitalTerritoryId: seat.id,
      color: i ? colors[(i - 1) % colors.length]! : color,
    });
    council.people[id] = population(eco);
    if (i) council.relations![id] = i === 2 ? 55 : 25 + ((i * 7) % 26);
    event('FOUNDING', title, null, id, [], economySetMetadata(eco));
    event('CONQUEST', 'Fondation · ' + seat.name, id, null, land, {
      drawnTerritory: true,
    });
  });
  event(
    'CUSTOM',
    'Le premier conseil de ' + city.name,
    council.player,
    null,
    [],
    { soloV2: council },
  );
  return {
    format: 'empire-timeline',
    version: 1,
    world,
    year,
    empires,
    territories,
    events,
  };
}
export function spoils(
  deltas: Record<string, Partial<EmpireEconomy>>,
  from: string,
  to: string,
  stock: EmpireEconomy,
) {
  const left = (deltas[from] ??= {}),
    right = (deltas[to] ??= {});
  const loot: Partial<EmpireEconomy> = {};
  for (const key of [
    'treasury',
    'food',
    'cannons',
    'manpower',
    'income',
    'harvest',
  ] as const) {
    const amount =
      Math.max(0, stock[key] + (left[key] ?? 0)) *
      (key === 'manpower' ? 0.7 : 1);
    left[key] = -stock[key];
    right[key] = (right[key] ?? 0) + amount;
    loot[key] = amount;
  }
  return loot;
}
