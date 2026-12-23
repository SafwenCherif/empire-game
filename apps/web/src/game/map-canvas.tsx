import { useEffect, useRef } from 'react';
import {
  GeoJSONSource,
  Map as MapLibreMap,
  NavigationControl,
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
import { DISTRICTS, worldBorders } from './world.js';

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
  focus: { center: [number, number]; zoom?: number } | null;
  onPick: (pick: MapPick | null) => void;
  onHover: (pick: MapPick | null, x: number, y: number) => void;
}

const FONT = ['Noto Sans Regular'];
const BOLD = ['Noto Sans Bold'];
const CASTLE_LAYERS = ['castles-large', 'castles'];
const PICK_LAYERS = [...CASTLE_LAYERS, 'armies', 'armies-far', 'land'];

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
  const castleLayout = {
    'icon-image': ['get', 'icon'],
    'icon-allow-overlap': true,
    'icon-anchor': 'bottom',
    'text-size': 12,
    'text-anchor': 'top',
    'text-optional': true,
    'text-max-width': 9,
  } as const;
  const castlePaint = {
    'text-color': '#ffe7ad',
    'text-halo-color': 'rgba(10,17,19,0.9)',
    'text-halo-width': 1.6,
  } as const;
  map.addLayer({
    id: 'castles-large',
    type: 'symbol',
    source: 'castles',
    minzoom: 4,
    filter: ['==', ['get', 'tier'], 'CITADEL'],
    layout: {
      ...castleLayout,
      'icon-image': ['get', 'icon'],
      'text-offset': [0, 0.1],
      'text-font': FONT,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.55, 7, 1.15],
      'text-field': ['step', ['zoom'], '', 5.4, ['get', 'name']],
    },
    paint: castlePaint,
  });
  map.addLayer({
    id: 'castles',
    type: 'symbol',
    source: 'castles',
    minzoom: 4.7,
    filter: ['!=', ['get', 'tier'], 'CITADEL'],
    layout: {
      ...castleLayout,
      'icon-image': ['get', 'icon'],
      'text-offset': [0, 0.1],
      'text-font': FONT,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 4.7, 0.5, 7.5, 1.05],
      'text-field': ['step', ['zoom'], '', 5.8, ['get', 'name']],
    },
    paint: castlePaint,
  });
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
    minzoom: 5,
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
    minzoom: 2.4,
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

  constructor(private readonly map: MapLibreMap) {}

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
    this.write(
      'castles',
      model.castles.map((entry) => {
        const icon = castleIconId(entry.color, entry.tier, entry.siege);
        ensureIcon(map, icon);
        return point(entry.at, {
          id: entry.id,
          name: entry.name,
          tier: entry.tier,
          icon,
        });
      }),
      model.castles.map((entry) => entry.id + entry.color + entry.siege).join(),
    );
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
      'armies',
      model.armies.map((entry) => {
        const icon = armyIconId(entry.color, entry.own);
        ensureIcon(map, icon);
        return point(entry.at, {
          id: entry.id,
          text: entry.text,
          important: entry.important,
          icon,
        });
      }),
      model.armies
        .map((entry) => `${entry.id}${entry.text}${entry.at.join()}`)
        .join('|'),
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
    });
    map.on('styleimagemissing', (event) => ensureIcon(map, event.id));

    const pickAt = (event: MapLayerMouseEvent): MapPick | null => {
      if (!painter.current) return null;
      const [x, y] = [event.point.x, event.point.y];
      const hits = map.queryRenderedFeatures(
        [
          [x - 3, y - 3],
          [x + 3, y + 3],
        ],
        { layers: PICK_LAYERS },
      );
      const hit = (layers: string[]): string | null => {
        const id = hits.find((entry) => layers.includes(entry.layer.id))
          ?.properties?.id as unknown;
        return typeof id === 'string' ? id : null;
      };
      const army = hit(['armies', 'armies-far']);
      if (army) return { kind: 'ARMY', id: army };
      const castle = hit(CASTLE_LAYERS);
      if (castle) return { kind: 'CASTLE', id: castle };
      const land = hit(['land']);
      return land ? { kind: 'PROVINCE', id: land } : null;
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
      const pick = pickAt(event);
      map.getCanvas().style.cursor = pick ? 'pointer' : '';
      highlight(pick?.kind === 'PROVINCE' ? pick.id : null);
      latest.current.onHover(pick, event.point.x, event.point.y);
    });
    map.on('mouseout', () => {
      highlight(null);
      latest.current.onHover(null, 0, 0);
    });
    map.on('dragstart', () => latest.current.onHover(null, 0, 0));
    map.on('click', (event) => latest.current.onPick(pickAt(event)));
    return () => {
      painter.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    painter.current?.paint(model);
  }, [model]);

  useEffect(() => {
    if (!focus) return;
    const map = mapRef.current;
    map?.flyTo({
      center: focus.center,
      zoom: Math.max(focus.zoom ?? 5, map.getZoom()),
      duration: 900,
    });
  }, [focus]);

  return <div ref={holder} className="gm-map" />;
}
