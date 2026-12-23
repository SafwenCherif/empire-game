import { useEffect, useRef } from 'react';
import {
  GeoJSONSource,
  LngLatBounds,
  Map as MapLibreMap,
  NavigationControl,
  type FilterSpecification,
  type MapLayerMouseEvent,
} from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { CastleTier, Position } from '@empire/domain';
import { BASE_MAP_STYLE } from '../features/map/base-style.js';
import {
  armyIconId,
  capitalIconId,
  castleIconId,
  ensureIcon,
} from './map-icons.js';
import { DISTRICT_BY_ID, DISTRICTS, worldBorders } from './world.js';

/** What the map shows; the game and the start screen each build their own. */
export interface MapModel {
  /** Owner of a district: an id to compare borders with, and a colour. */
  owner: (provinceId: string) => { id: string; color: string };
  /** Changes when land changes hands, so borders are redrawn only then. */
  landKey: string;
  ownId: string | null;
  ports: ReadonlySet<string>;
  capitals: { provinceId: string; color: string }[];
  labels: { id: string; name: string; at: Position; size: number }[];
  castles: {
    id: string;
    name: string;
    at: Position;
    tier: CastleTier;
    color: string;
    siege: boolean;
    /** The district it stands in: its icon keeps clear of that city. */
    provinceId: string;
    /** The player's own, or one he can attack: shown from further away. */
    important: boolean;
    /** A ring around it: selected, or an enemy castle inside own land. */
    ring: 'SELECTED' | 'HOSTILE' | null;
  }[];
  /** Land held by a castle whose region belongs to somebody else. */
  zones: { color: string; ring: Position[] }[];
  armies: {
    id: string;
    at: Position;
    color: string;
    own: boolean;
    /** Enemies of the player are always shown; others only close up. */
    important: boolean;
    text: string;
    selected?: boolean;
    /** Camped in this district: drawn beside the city, not on top of it. */
    campId: string | null;
    /** Besieging this castle: drawn in front of its walls. */
    castleId: string | null;
  }[];
  routes: { points: Position[]; own: boolean }[];
  selectedId: string | null;
  /** Districts to emphasise; all others are dimmed when it is not null. */
  emphasis: ReadonlySet<string> | null;
  /** Districts that can be attacked now. */
  targets: ReadonlySet<string>;
}

export interface MapPick {
  kind: 'PROVINCE' | 'CASTLE' | 'ARMY';
  id: string;
}

interface MapCanvasProps {
  model: MapModel;
  focus: { center: [number, number]; zoom?: number; route?: Position[] } | null;
  /** What was clicked, best match first. More than one if it is unclear. */
  onPick: (picks: MapPick[], x: number, y: number) => void;
  onHover: (pick: MapPick | null, x: number, y: number) => void;
}

const FONT = ['Noto Sans Regular'];
const BOLD = ['Noto Sans Bold'];
/** From these zoom levels on, a castle is drawn and can be clicked. */
const CASTLE_ZOOM = { important: 3, CITADEL: 3.8, other: 4.4 } as const;
const ARMY_ZOOM = { important: 2.4, other: 5 } as const;
/** Size of an icon at each zoom, the same for drawing and for clicking. */
const sizeAt = (zoom: number, from: number, to: number): number =>
  from + (to - from) * Math.max(0, Math.min(1, (zoom - 3) / 4));
const CASTLE_SIZE = [0.62, 1.15] as const;

const empty = (): FeatureCollection => ({
  type: 'FeatureCollection',
  features: [],
});
const point = (at: Position, properties: Record<string, unknown>): Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Point', coordinates: at },
});
const lines = (paths: Position[][]): Feature => ({
  type: 'Feature',
  properties: {},
  geometry: { type: 'MultiLineString', coordinates: paths },
});

const landData: FeatureCollection = {
  type: 'FeatureCollection',
  features: DISTRICTS.map((district) => ({
    type: 'Feature',
    properties: { id: district.id },
    geometry: district.geometry as unknown as Geometry,
  })),
};

function addLayers(map: MapLibreMap): void {
  const add = (id: string, data: FeatureCollection, promote = false): void => {
    map.addSource(id, {
      type: 'geojson',
      data,
      ...(promote ? { promoteId: 'id' } : {}),
    });
  };
  add('land', landData, true);
  for (const id of [
    'inner',
    'frontier',
    'own',
    'zones',
    'routes',
    'rings',
    'cities',
    'capitals',
    'castles',
    'armies',
    'labels',
  ]) {
    add(id, empty());
  }

  map.addLayer({
    id: 'land',
    type: 'fill',
    source: 'land',
    paint: {
      'fill-color': ['coalesce', ['feature-state', 'color'], '#5c6461'],
      'fill-opacity': [
        'case',
        ['boolean', ['feature-state', 'selected'], false],
        0.92,
        ['boolean', ['feature-state', 'dim'], false],
        0.34,
        ['boolean', ['feature-state', 'hover'], false],
        0.84,
        0.68,
      ],
    },
  });
  map.addLayer({
    id: 'zones',
    type: 'fill',
    source: 'zones',
    minzoom: 4,
    paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.75 },
  });
  map.addLayer({
    id: 'zones-line',
    type: 'line',
    source: 'zones',
    minzoom: 4,
    paint: { 'line-color': '#f4ecd6', 'line-width': 1.2, 'line-opacity': 0.8 },
  });
  map.addLayer({
    id: 'inner',
    type: 'line',
    source: 'inner',
    minzoom: 3,
    paint: {
      'line-color': 'rgba(12,20,22,0.55)',
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.4, 7, 1.2],
    },
  });
  map.addLayer({
    id: 'frontier',
    type: 'line',
    source: 'frontier',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#10191b',
      'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 4, 1.8, 7, 3],
    },
  });
  // What can be attacked now, and the selected district.
  map.addLayer({
    id: 'targets',
    type: 'line',
    source: 'land',
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': '#ffb454',
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.2, 7, 3],
      'line-dasharray': [2, 1.3],
      'line-opacity': [
        'case',
        ['boolean', ['feature-state', 'target'], false],
        0.95,
        0,
      ],
    },
  });
  map.addLayer({
    id: 'own-glow',
    type: 'line',
    source: 'own',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': 'rgba(244,236,214,0.35)',
      'line-width': ['interpolate', ['linear'], ['zoom'], 2, 3, 7, 8],
      'line-blur': 3,
    },
  });
  map.addLayer({
    id: 'own',
    type: 'line',
    source: 'own',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': '#f4ecd6',
      'line-width': ['interpolate', ['linear'], ['zoom'], 2, 1.2, 7, 2.6],
    },
  });
  map.addLayer({
    id: 'selected',
    type: 'line',
    source: 'land',
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': '#ffffff',
      'line-width': 3,
      'line-opacity': [
        'case',
        ['boolean', ['feature-state', 'selected'], false],
        1,
        0,
      ],
    },
  });
  map.addLayer({
    id: 'routes',
    type: 'line',
    source: 'routes',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['case', ['get', 'own'], '#f4ecd6', '#ff7d5c'],
      'line-width': 2.6,
      'line-dasharray': [1.4, 1.6],
    },
  });
  map.addLayer({
    id: 'cities',
    type: 'symbol',
    source: 'cities',
    minzoom: 3.4,
    layout: {
      'icon-image': ['get', 'icon'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 3.4, 0.6, 7, 1.2],
      'icon-allow-overlap': true,
      'text-field': ['step', ['zoom'], '', 4.3, ['get', 'name']],
      'text-font': FONT,
      'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11.5, 7, 15],
      'text-anchor': 'top',
      'text-offset': [0, 0.55],
      'text-optional': true,
    },
    paint: {
      'text-color': '#fbf6e6',
      'text-halo-color': 'rgba(10,17,19,0.88)',
      'text-halo-width': 1.6,
    },
  });
  map.addLayer({
    id: 'capitals',
    type: 'symbol',
    source: 'capitals',
    minzoom: 2.6,
    layout: {
      'icon-image': ['get', 'icon'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 2.6, 0.45, 6, 0.95],
      'icon-allow-overlap': true,
    },
  });
  map.addLayer({
    id: 'rings',
    type: 'circle',
    source: 'rings',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 13, 7, 26],
      'circle-color': [
        'case',
        ['==', ['get', 'ring'], 'SELECTED'],
        'rgba(255,255,255,0.28)',
        'rgba(255,180,84,0.24)',
      ],
      'circle-stroke-color': [
        'case',
        ['==', ['get', 'ring'], 'SELECTED'],
        '#ffffff',
        '#ffb454',
      ],
      'circle-stroke-width': 2,
    },
  });
  for (const [id, minzoom, filter] of [
    [
      'castles',
      CASTLE_ZOOM.other,
      ['all', ['!', ['get', 'important']], ['!=', ['get', 'tier'], 'CITADEL']],
    ],
    [
      'castles-large',
      CASTLE_ZOOM.CITADEL,
      ['all', ['!', ['get', 'important']], ['==', ['get', 'tier'], 'CITADEL']],
    ],
    ['castles-near', CASTLE_ZOOM.important, ['get', 'important']],
  ] as const) {
    map.addLayer({
      id,
      type: 'symbol',
      source: 'castles',
      minzoom,
      filter: filter as unknown as FilterSpecification,
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          3,
          CASTLE_SIZE[0],
          7,
          CASTLE_SIZE[1],
        ],
        'text-font': FONT,
        'text-size': 12,
        'text-anchor': 'top',
        'text-offset': [0, 1.35],
        'text-optional': true,
        'text-max-width': 9,
        'text-field': ['step', ['zoom'], '', 5.4, ['get', 'name']],
      },
      paint: {
        'text-color': '#ffe7ad',
        'text-halo-color': 'rgba(10,17,19,0.9)',
        'text-halo-width': 1.6,
      },
    });
  }
  map.addLayer({
    id: 'labels',
    type: 'symbol',
    source: 'labels',
    minzoom: 1.8,
    maxzoom: 5.4,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': BOLD,
      'text-transform': 'uppercase',
      'text-letter-spacing': 0.14,
      'text-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        2,
        ['+', 7, ['*', 1.6, ['get', 'size']]],
        5,
        ['+', 10, ['*', 4, ['get', 'size']]],
      ],
      'text-max-width': 7,
      'symbol-sort-key': ['-', 0, ['get', 'size']],
      'text-padding': 4,
    },
    paint: {
      'text-color': 'rgba(251,246,230,0.92)',
      'text-halo-color': 'rgba(10,17,19,0.75)',
      'text-halo-width': 1.4,
      'text-opacity': ['interpolate', ['linear'], ['zoom'], 4.6, 1, 5.3, 0],
    },
  });
  const armyLayout = {
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
    'icon-anchor': 'bottom-left',
    'text-size': 12.5,
    'text-anchor': 'left',
    'text-allow-overlap': true,
  } as const;
  const armyPaint = {
    'text-color': '#ffffff',
    'text-halo-color': 'rgba(10,17,19,0.95)',
    'text-halo-width': 1.8,
  } as const;
  map.addLayer({
    id: 'armies-far',
    type: 'symbol',
    source: 'armies',
    minzoom: ARMY_ZOOM.other,
    filter: ['!', ['get', 'important']],
    layout: {
      ...armyLayout,
      'icon-offset': [-10, 4],
      'text-offset': [0.3, 0.5],
      'text-field': ['get', 'text'],
      'text-font': BOLD,
      'icon-image': ['get', 'icon'],
      'icon-size': 0.65,
      'text-size': 11,
    },
    paint: armyPaint,
  });
  map.addLayer({
    id: 'armies',
    type: 'symbol',
    source: 'armies',
    minzoom: ARMY_ZOOM.important,
    filter: ['get', 'important'],
    layout: {
      ...armyLayout,
      'icon-offset': [-10, 4],
      'text-offset': [0.3, 0.5],
      'text-field': ['get', 'text'],
      'text-font': BOLD,
      'icon-image': ['get', 'icon'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 2.4, 0.6, 6, 1],
    },
    paint: armyPaint,
  });
}

/** Redraws only what differs from the last time, so time can run smoothly. */
class Painter {
  private landKey = '';
  private colors = new Map<string, string>();
  private flags = new Map<string, string>();
  private written = new Map<string, string>();

  /** Where the icons really are on the screen's map, kept for clicking. */
  private castleSpots: { id: string; at: Position; from: number }[] = [];
  private armySpots: { id: string; at: Position; from: number }[] = [];
  private zoomStep = -1;

  constructor(private readonly map: MapLibreMap) {}

  /** The icons under a point, nearest first. */
  hits(x: number, y: number): (MapPick & { far: number })[] {
    const { map } = this;
    const zoom = map.getZoom();
    const found: (MapPick & { far: number })[] = [];
    const castle = 20 * sizeAt(zoom, ...CASTLE_SIZE) + 5;
    for (const spot of this.castleSpots) {
      if (zoom < spot.from) continue;
      const at = map.project(spot.at);
      const far = Math.hypot(at.x - x, at.y - y);
      if (far <= castle) found.push({ kind: 'CASTLE', id: spot.id, far });
    }
    for (const spot of this.armySpots) {
      if (zoom < spot.from) continue;
      const at = map.project(spot.at);
      // The flag stands above and to the right of its point.
      const far = Math.hypot(at.x + 11 - x, at.y - 14 - y);
      if (far <= 21) found.push({ kind: 'ARMY', id: spot.id, far });
    }
    return found.sort((a, b) => a.far - b.far);
  }

  /** Icons keep a fixed distance on screen, so zooming moves them a little. */
  rezoom(model: MapModel): void {
    const step = Math.round(this.map.getZoom() * 8);
    if (step === this.zoomStep) return;
    this.zoomStep = step;
    this.placeIcons(model);
  }

  /**
   * Draws castles and armies beside their cities. A castle, its city and an
   * army camped there are often one point on the map; each gets a place of
   * its own so that every one of them can be seen and clicked.
   */
  private placeIcons(model: MapModel): void {
    const { map } = this;
    const zoom = map.getZoom();
    const gap = Math.max(9, Math.min(34, 9 + (zoom - 3) * 8.5));
    const place = (x: number, y: number): Position => {
      const at = map.unproject([x, y]);
      return [at.lng, at.lat];
    };
    const spots = new Map<string, { x: number; y: number }>();
    const groups = new Map<string, MapModel['castles']>();
    for (const castle of model.castles) {
      const group = groups.get(castle.provinceId);
      if (group) group.push(castle);
      else groups.set(castle.provinceId, [castle]);
    }
    for (const [provinceId, castles] of groups) {
      const city = map.project(DISTRICT_BY_ID.get(provinceId)!.center);
      const points = castles.map((castle, index) => {
        const at = map.project(castle.at);
        const [dx, dy] = [at.x - city.x, at.y - city.y];
        const far = Math.hypot(dx, dy);
        if (far >= gap) return { x: at.x, y: at.y };
        // Upwards and to the right, unless it clearly lies elsewhere.
        const angle =
          far > 3 && dy < 2 ? Math.atan2(dy, dx) : -0.75 - index * 0.9;
        return {
          x: city.x + Math.cos(angle) * gap,
          y: city.y + Math.sin(angle) * gap,
        };
      });
      for (let round = 0; round < 4; round += 1) {
        for (let a = 0; a < points.length; a += 1) {
          for (let b = a + 1; b < points.length; b += 1) {
            const [p, q] = [points[a]!, points[b]!];
            const far = Math.hypot(q.x - p.x, q.y - p.y);
            if (far >= gap) continue;
            const push = (gap - far) / 2 + 0.5;
            const [ux, uy] =
              far > 0.5 ? [(q.x - p.x) / far, (q.y - p.y) / far] : [1, 0];
            p.x -= ux * push;
            p.y -= uy * push;
            q.x += ux * push;
            q.y += uy * push;
          }
        }
      }
      castles.forEach((castle, index) => spots.set(castle.id, points[index]!));
    }
    const castleKey = (extra: (entry: MapModel['castles'][number]) => string) =>
      `${this.zoomStep}|${model.castles.map((entry) => entry.id + extra(entry)).join()}`;
    this.castleSpots = [];
    const features = model.castles.map((entry) => {
      const icon = castleIconId(entry.color, entry.tier, entry.siege);
      ensureIcon(map, icon);
      const spot = spots.get(entry.id)!;
      const at = place(spot.x, spot.y);
      this.castleSpots.push({
        id: entry.id,
        at,
        from:
          entry.ring === 'SELECTED'
            ? 0
            : entry.important
              ? CASTLE_ZOOM.important
              : entry.tier === 'CITADEL'
                ? CASTLE_ZOOM.CITADEL
                : CASTLE_ZOOM.other,
      });
      return point(at, {
        id: entry.id,
        name: entry.name,
        tier: entry.tier,
        important: entry.important,
        ring: entry.ring,
        icon,
      });
    });
    this.write(
      'castles',
      features,
      castleKey((entry) => `${entry.color}${entry.siege}${entry.important}`),
    );
    const ringed = features.filter((entry) => entry.properties!.ring);
    if (
      model.selectedId &&
      !ringed.some((e) => e.properties!.ring === 'SELECTED')
    ) {
      const district = DISTRICT_BY_ID.get(model.selectedId);
      if (district)
        ringed.push(
          point(district.center, { id: model.selectedId, ring: 'SELECTED' }),
        );
    }

    const camps = new Map<string, number>();
    this.armySpots = [];
    const armies = model.armies.map((entry) => {
      const icon = armyIconId(entry.color, entry.own);
      ensureIcon(map, icon);
      let at = entry.at;
      const wall = entry.castleId ? spots.get(entry.castleId) : undefined;
      const home = wall ? entry.castleId! : entry.campId;
      if (home) {
        const nth = camps.get(home) ?? 0;
        camps.set(home, nth + 1);
        const base =
          wall ?? map.project(DISTRICT_BY_ID.get(entry.campId!)!.center);
        // Below and to the left, one beside the other.
        at = place(
          base.x - gap * 0.95 - (nth % 3) * (gap + 14),
          base.y +
            (wall ? 12 : gap * 0.7 + 12) +
            Math.floor(nth / 3) * (gap + 14),
        );
      }
      if (!home) {
        // An army on the road steps aside for a castle it passes.
        const here = map.project(at);
        for (const spot of spots.values()) {
          if (Math.hypot(spot.x - here.x, spot.y - here.y) > gap * 0.9) {
            continue;
          }
          at = place(spot.x + gap * 0.6 + 22, spot.y + 24);
          break;
        }
      }
      if (entry.selected)
        ringed.push(point(at, { id: entry.id, ring: 'SELECTED' }));
      this.armySpots.push({
        id: entry.id,
        at,
        from: entry.selected
          ? 0
          : entry.important
            ? ARMY_ZOOM.important
            : ARMY_ZOOM.other,
      });
      return point(at, {
        id: entry.id,
        text: entry.text,
        important: entry.important,
        icon,
      });
    });
    this.write('rings', ringed, JSON.stringify(ringed));
    this.write(
      'armies',
      armies,
      `${this.zoomStep}|${model.armies
        .map(
          (entry) =>
            `${entry.id}${entry.text}${entry.campId}${entry.castleId}${entry.at.join()}`,
        )
        .join('|')}`,
    );
  }

  private write(id: string, features: Feature[], key: string): void {
    if (this.written.get(id) === key) return;
    this.written.set(id, key);
    const source = this.map.getSource(id);
    if (source instanceof GeoJSONSource) {
      source.setData({ type: 'FeatureCollection', features });
    }
  }

  paint(model: MapModel): void {
    const { map } = this;
    if (model.landKey !== this.landKey) {
      this.landKey = model.landKey;
      for (const { id } of DISTRICTS) {
        const { color } = model.owner(id);
        if (this.colors.get(id) === color) continue;
        this.colors.set(id, color);
        map.setFeatureState({ source: 'land', id }, { color });
      }
      this.drawBorders(model);
      this.write(
        'cities',
        DISTRICTS.map((district) =>
          point(district.center, {
            name: district.name,
            icon: model.ports.has(district.id) ? 'city|port' : 'city|dot',
          }),
        ),
        'all',
      );
    }
    for (const { id } of DISTRICTS) {
      const selected = model.selectedId === id;
      const dim = model.emphasis !== null && !model.emphasis.has(id);
      const target = model.targets.has(id);
      const key = `${selected}${dim}${target}`;
      if (this.flags.get(id) === key) continue;
      this.flags.set(id, key);
      map.setFeatureState({ source: 'land', id }, { selected, dim, target });
    }

    const capitals = model.capitals.map((entry) => {
      const icon = capitalIconId(entry.color);
      ensureIcon(map, icon);
      const district = DISTRICTS.find((item) => item.id === entry.provinceId)!;
      return point(district.center, { icon });
    });
    this.write(
      'capitals',
      capitals,
      model.capitals.map((entry) => entry.provinceId + entry.color).join(),
    );
    this.write(
      'labels',
      model.labels.map((entry) =>
        point(entry.at, { name: entry.name, size: entry.size }),
      ),
      model.landKey,
    );
    this.zoomStep = Math.round(map.getZoom() * 8);
    this.placeIcons(model);
    this.write(
      'zones',
      model.zones.map((zone) => ({
        type: 'Feature',
        properties: { color: zone.color },
        geometry: { type: 'Polygon', coordinates: [zone.ring] },
      })),
      model.zones.map((zone) => zone.color + String(zone.ring[0])).join(),
    );
    this.write(
      'routes',
      model.routes.map((route) => ({
        type: 'Feature',
        properties: { own: route.own },
        geometry: { type: 'LineString', coordinates: route.points },
      })),
      model.routes.map((route) => `${route.own}${route.points.join()}`).join(),
    );
  }

  private drawBorders(model: MapModel): void {
    const inner: Position[][] = [];
    const frontier: Position[][] = [];
    const own: Position[][] = [];
    for (const edge of worldBorders()) {
      const a = model.owner(edge.a).id;
      const b = edge.b === null ? null : model.owner(edge.b).id;
      const line: Position[] = [edge.from, edge.to];
      if (a === b) inner.push(line);
      else if (a === model.ownId || b === model.ownId) own.push(line);
      else frontier.push(line);
    }
    this.write('inner', [lines(inner)], model.landKey);
    this.write('frontier', [lines(frontier)], model.landKey);
    this.write('own', [lines(own)], model.landKey);
  }
}

export default function MapCanvas({
  model,
  focus,
  onPick,
  onHover,
}: MapCanvasProps) {
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const painter = useRef<Painter | null>(null);
  const manual = useRef<number | null>(null);
  const autoRoute = useRef(false);
  function frame(
    map: MapLibreMap,
    target: NonNullable<MapCanvasProps['focus']>,
  ) {
    const { center, route } = target;
    if (route && route.length > 1) {
      const bounds = new LngLatBounds();
      for (const [lng, lat] of route) bounds.extend([lng, lat]);
      const camera = map.cameraForBounds(bounds, {
        padding: Math.min(
          78,
          Math.floor(
            Math.min(
              map.getContainer().clientWidth,
              map.getContainer().clientHeight,
            ) / 5,
          ),
        ),
        maxZoom: manual.current ?? 7,
      });
      if (camera) {
        map.jumpTo(camera);
        return;
      }
    }
    map.jumpTo({
      center,
      zoom: manual.current ?? target.zoom ?? map.getZoom(),
    });
  }
  const latest = useRef({ model, onPick, onHover, focus });
  latest.current = { model, onPick, onHover, focus };

  useEffect(() => {
    const map = new MapLibreMap({
      container: holder.current!,
      style: BASE_MAP_STYLE,
      center: latest.current.focus?.center ?? [28, 40],
      zoom: latest.current.focus?.zoom ?? 3.6,
      minZoom: 1.2,
      maxZoom: 8.5,
      dragRotate: false,
      pitchWithRotate: false,
      renderWorldCopies: false,
    });
    mapRef.current = map;
    const observer = new ResizeObserver(() => {
      map.resize();
      const target = latest.current.focus;
      if (autoRoute.current && target?.route?.length) frame(map, target);
      else if (target?.route) {
        const { x, y } = map.project(target.center);
        if (
          x < 55 ||
          y < 55 ||
          x > map.getContainer().clientWidth - 55 ||
          y > map.getContainer().clientHeight - 55
        )
          map.jumpTo({ center: target.center });
      }
    });
    observer.observe(holder.current!);
    map.on('zoomend', (e) => {
      if (e.originalEvent) {
        manual.current = map.getZoom();
        autoRoute.current = false;
      }
    });
    map.on('dragstart', () => {
      autoRoute.current = false;
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(
      new NavigationControl({ showCompass: false }),
      'bottom-right',
    );
    map.on('load', () => {
      ensureIcon(map, 'city|dot');
      ensureIcon(map, 'city|port');
      addLayers(map);
      painter.current = new Painter(map);
      painter.current.paint(latest.current.model);
      if (import.meta.env.DEV) {
        // For checks in a development build only.
        Object.assign(window, { __empireMap: { map, painter } });
      }
    });
    map.on('styleimagemissing', (event) => ensureIcon(map, event.id));

    map.on('zoom', () => painter.current?.rezoom(latest.current.model));

    /** Castles and armies come before the land they stand on. */
    const picksAt = (event: MapLayerMouseEvent): MapPick[] => {
      if (!painter.current) return [];
      const icons = painter.current.hits(event.point.x, event.point.y);
      const best = icons[0]?.far ?? 0;
      // Only what is about as close as the nearest is in doubt.
      const near = icons.filter((entry) => entry.far - best < 7);
      // Coastal city centres may lie outside the simplified land polygons.
      const selected = latest.current.model.selectedId;
      const city = selected && DISTRICT_BY_ID.get(selected);
      if (
        city &&
        near.length === 0 &&
        map.project(city.center).dist(event.point) <= 15
      )
        return [{ kind: 'PROVINCE', id: city.id }];
      const land = map.queryRenderedFeatures(event.point, {
        layers: ['land'],
      })[0]?.properties?.id as unknown;
      return [
        ...near.map(({ kind, id }) => ({ kind, id })),
        ...(typeof land === 'string'
          ? [{ kind: 'PROVINCE' as const, id: land }]
          : []),
      ];
    };
    let hovered: string | null = null;
    const highlight = (id: string | null): void => {
      if (hovered === id) return;
      if (hovered) {
        map.setFeatureState({ source: 'land', id: hovered }, { hover: false });
      }
      hovered = id;
      if (id) map.setFeatureState({ source: 'land', id }, { hover: true });
    };
    map.on('mousemove', (event) => {
      const pick = picksAt(event)[0] ?? null;
      map.getCanvas().style.cursor = pick ? 'pointer' : '';
      highlight(pick?.kind === 'PROVINCE' ? pick.id : null);
      latest.current.onHover(pick, event.point.x, event.point.y);
    });
    map.on('mouseout', () => {
      highlight(null);
      latest.current.onHover(null, 0, 0);
    });
    map.on('dragstart', () => latest.current.onHover(null, 0, 0));
    map.on('click', (event) =>
      latest.current.onPick(picksAt(event), event.point.x, event.point.y),
    );
    return () => {
      painter.current = null;
      mapRef.current = null;
      observer.disconnect();
      map.remove();
    };
  }, []);

  useEffect(() => {
    painter.current?.paint(model);
  }, [model]);

  useEffect(() => {
    autoRoute.current = !!focus?.route?.length;
    if (!focus) return;
    const map = mapRef.current;
    if (map && focus.route) {
      map.resize();
      frame(map, focus);
      return;
    }
    map?.flyTo({
      center: focus.center,
      zoom: Math.max(focus.zoom ?? 5, map.getZoom()),
      duration: 900,
    });
  }, [focus]);

  return <div ref={holder} className="gm-map" />;
}
