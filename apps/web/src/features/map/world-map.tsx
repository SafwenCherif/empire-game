import { places } from '../../atlas.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GeoJSONSource,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  ScaleControl,
  type MapLayerMouseEvent,
} from 'maplibre-gl';
import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
} from 'geojson';
import { SIEGE_TERRITORY_PREFIX } from '@empire/domain';
import type {
  Castle,
  CastleControl,
  CastleTier,
  Empire,
  Position,
  PolygonGeometry,
  Territory,
  TerritoryGeometry,
} from '@empire/domain';
import { BASE_MAP_STYLE } from './base-style.js';
import { unionGeometries } from './land-clip.js';

const TERRITORY_SOURCE = 'world-territories';
const TERRITORY_BORDER_SOURCE = 'empire-borders';
const DRAW_SOURCE = 'territory-draft';
const FILL_LAYER = 'territory-fill';
const BORDER_LAYER = 'territory-border';

const DRAW_FILL_LAYER = 'territory-draft-fill';
const DRAW_LINE_LAYER = 'territory-draft-line';
const DRAW_POINTS_LAYER = 'territory-draft-points';
const NEUTRAL_COLOR = '#777972';
const CASTLE_SOURCE = 'world-castles';
const CASTLE_RING_LAYER = 'castle-selected-ring';
// Strongholds only appear once the player zooms in; bigger ones appear first
// so the map stays readable. (Default view is zoom 3.3.)
const CASTLE_TIER_MIN_ZOOM: Readonly<Record<CastleTier, number>> = {
  CITADEL: 4.2,
  FORTRESS: 4.9,
  CASTLE: 5.6,
};
const CASTLE_TIER_SIZE: Readonly<Record<CastleTier, number>> = {
  CITADEL: 0.62,
  FORTRESS: 0.5,
  CASTLE: 0.4,
};
const castleLayerId = (tier: CastleTier): string =>
  `castle-${tier.toLowerCase()}`;
const CASTLE_LAYER_IDS = (
  Object.keys(CASTLE_TIER_MIN_ZOOM) as CastleTier[]
).map(castleLayerId);
// Minimum screen-pixel distance between sampled freehand points. Keeps the
// traced polygon detailed enough to follow coastlines without exploding into
// thousands of vertices.
const STROKE_MIN_PIXELS = 6;

interface TerritoryProperties {
  territoryId: string;
  name: string;
  ownerEmpireId: string | null;
  fillColor: string;
  isFocused: boolean;
}

interface BorderProperties {
  ownerEmpireId: string | null;
  isFocused: boolean;
}

export interface CastleOnMap {
  castle: Castle;
  control: CastleControl;
}

interface CastleProperties {
  castleId: string;
  name: string;
  tier: CastleTier;
  color: string;
}

const CASTLE_IMAGE_PREFIX = 'castle-';

/**
 * Draws a castle in the owner's colour with a light outline baked in, so it
 * stays readable on top of that same owner's territory fill. Images are
 * created on demand per colour (see the `styleimagemissing` handler).
 */
function createCastleIcon(color: string): ImageData {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const silhouette = (dx: number, dy: number): void => {
    const tower = (x: number, top: number, width: number): void => {
      ctx.fillRect(x + dx, top + dy, width, 56 - top);
      for (let mx = x; mx < x + width - 2; mx += 7) {
        ctx.fillRect(mx + dx, top - 6 + dy, 4, 6);
      }
    };
    ctx.fillRect(10 + dx, 30 + dy, 44, 26);
    tower(6, 20, 14);
    tower(44, 20, 14);
    tower(24, 10, 16);
  };
  ctx.fillStyle = '#f1ecd6';
  for (const [dx, dy] of [
    [-3, 0],
    [3, 0],
    [0, -3],
    [0, 3],
    [-2, -2],
    [2, -2],
    [-2, 2],
    [2, 2],
  ] as const) {
    silhouette(dx, dy);
  }
  ctx.fillStyle = color;
  silhouette(0, 0);
  ctx.fillStyle = '#10181a';
  ctx.fillRect(28, 40, 8, 16);
  ctx.beginPath();
  ctx.arc(32, 40, 4, Math.PI, 0);
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

/**
 * Registers an icon for every owner colour in use *before* the data reaches
 * the map. Relying on `styleimagemissing` alone can leave an icon-less label
 * until the next re-layout.
 */
function ensureCastleImages(
  map: MapLibreMap,
  data: FeatureCollection<Geometry, CastleProperties>,
): void {
  for (const feature of data.features) {
    const id = `${CASTLE_IMAGE_PREFIX}${feature.properties.color}`;
    if (/^#[0-9a-f]{6}$/i.test(feature.properties.color) && !map.hasImage(id)) {
      map.addImage(id, createCastleIcon(feature.properties.color));
    }
  }
}

export interface CapitalOnMap {
  empireId: string;
  name: string;
  color: string;
  position: Position;
}

interface WorldMapProps {
  focusCity?: Position;
  /** Increment to start the freehand drawing tool from outside the map. */
  drawRequest?: number;
  capitals: readonly CapitalOnMap[];
  castles: readonly CastleOnMap[];
  selectedCastleId: string | null;
  onSelectCastle: (castleId: string | null) => void;
  territories: readonly Territory[];
  empires: readonly Empire[];
  ownership: Readonly<Record<string, string | null>>;
  selectedTerritoryId: string | null;
  focusedEmpireId: string | null;
  canDraw: boolean;
  onSelectTerritory: (territoryId: string | null) => void;
  onDrawComplete: (geometry: PolygonGeometry) => void;
}

interface LatestMapProps {
  castleData: FeatureCollection<Geometry, CastleProperties>;
  selectedCastleId: string | null;
  onSelectCastle: (castleId: string | null) => void;
  data: FeatureCollection<TerritoryGeometry, TerritoryProperties>;
  borderData: FeatureCollection<TerritoryGeometry, BorderProperties>;
  selectedTerritoryId: string | null;
  canDraw: boolean;
  onSelectTerritory: (territoryId: string | null) => void;
  onDrawComplete: (geometry: PolygonGeometry) => void;
}

const EMPTY_COLLECTION: FeatureCollection<
  TerritoryGeometry,
  TerritoryProperties
> = {
  type: 'FeatureCollection',
  features: [],
};

function featureId(event: MapLayerMouseEvent): string | null {
  const id = event.features?.[0]?.properties?.territoryId;
  return typeof id === 'string' ? id : null;
}

function hasGeometry(geometry: TerritoryGeometry): boolean {
  if (geometry.type === 'Polygon') return geometry.coordinates[0]?.length > 3;
  return geometry.coordinates.some((polygon) => polygon[0]?.length > 3);
}

function labelPosition(geometry: TerritoryGeometry): Position {
  const polygon =
    geometry.type === 'Polygon'
      ? geometry.coordinates
      : geometry.coordinates[0]!;
  const ring = polygon[0]!;
  const vertices = ring.slice(0, -1);
  const total = vertices.reduce(
    (sum, position) => [sum[0] + position[0], sum[1] + position[1]],
    [0, 0],
  );
  return [total[0] / vertices.length, total[1] / vertices.length];
}

function drawingCollection(points: Position[]): FeatureCollection {
  const features: Feature<Geometry, GeoJsonProperties>[] = [];
  if (points.length >= 3) {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    const ring =
      first[0] === last[0] && first[1] === last[1]
        ? points
        : [...points, first];
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  } else if (points.length >= 2) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: points },
    });
  }
  for (const coordinates of points) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates },
    });
  }
  return { type: 'FeatureCollection', features };
}

export default function WorldMap({
  focusCity,
  drawRequest = 0,
  capitals,
  castles,
  selectedCastleId,
  onSelectCastle,
  territories,
  empires,
  ownership,
  selectedTerritoryId,
  focusedEmpireId,
  canDraw,
  onSelectTerritory,
  onDrawComplete,
}: WorldMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  useEffect(() => {
    if (focusCity)
      mapRef.current?.flyTo({ center: focusCity, zoom: 6, duration: 950 });
  }, [focusCity]);
  const labelMarkersRef = useRef<Marker[]>([]);
  const capitalMarkersRef = useRef<Marker[]>([]);
  const syncLabelsRef = useRef<() => void>(() => undefined);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedTerritoryId);
  const drawingRef = useRef(false);
  const drawingActiveRef = useRef(false);
  const drawingPointsRef = useRef<Position[]>([]);
  const lastSampleRef = useRef<{ x: number; y: number } | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [pointCount, setPointCount] = useState(0);
  const latestPropsRef = useRef<LatestMapProps>({
    castleData: { type: 'FeatureCollection', features: [] },
    selectedCastleId,
    onSelectCastle,
    data: EMPTY_COLLECTION,
    borderData: { type: 'FeatureCollection', features: [] },
    selectedTerritoryId,
    canDraw,
    onSelectTerritory,
    onDrawComplete,
  });

  const featureCollection = useMemo(() => {
    const empireById = new Map(empires.map((empire) => [empire.id, empire]));
    const features: Feature<TerritoryGeometry, TerritoryProperties>[] =
      territories
        .filter((territory) => hasGeometry(territory.geometry))
        .map((territory) => {
          const ownerEmpireId = ownership[territory.id] ?? null;
          const owner = ownerEmpireId
            ? empireById.get(ownerEmpireId)
            : undefined;
          return {
            type: 'Feature',
            id: territory.id,
            properties: {
              territoryId: territory.id,
              name: territory.name,
              ownerEmpireId,
              fillColor: owner?.color ?? NEUTRAL_COLOR,
              isFocused:
                focusedEmpireId === null || ownerEmpireId === focusedEmpireId,
            },
            geometry: territory.geometry,
          };
        });
    return { type: 'FeatureCollection', features } as const;
  }, [empires, focusedEmpireId, ownership, territories]);

  const castleCollection = useMemo(() => {
    const colorByEmpire = new Map(
      empires.map((empire) => [empire.id, empire.color]),
    );
    const features: Feature<Geometry, CastleProperties>[] = castles.map(
      ({ castle, control }) => ({
        type: 'Feature',
        properties: {
          castleId: castle.id,
          name: castle.name,
          tier: castle.tier,
          color:
            (control.empireId && colorByEmpire.get(control.empireId)) ||
            '#6f6c5c',
        },
        geometry: { type: 'Point', coordinates: castle.position },
      }),
    );
    return { type: 'FeatureCollection', features } as FeatureCollection<
      Geometry,
      CastleProperties
    >;
  }, [castles, empires]);

  const borderCollection = useMemo(() => {
    const ownedGroups = new Map<string, TerritoryGeometry[]>();
    const unownedFeatures: Feature<TerritoryGeometry, BorderProperties>[] = [];
    for (const territory of territories) {
      if (!hasGeometry(territory.geometry)) continue;
      const ownerEmpireId = ownership[territory.id] ?? null;
      if (!ownerEmpireId || territories.length > 250) {
        unownedFeatures.push({
          type: 'Feature',
          properties: {
            ownerEmpireId: null,
            isFocused: focusedEmpireId === null,
          },
          geometry: territory.geometry,
        });
        continue;
      }
      const group = ownedGroups.get(ownerEmpireId) ?? [];
      group.push(territory.geometry);
      ownedGroups.set(ownerEmpireId, group);
    }

    const features = [...unownedFeatures];
    for (const [ownerEmpireId, geometries] of ownedGroups) {
      let merged: TerritoryGeometry | null = null;
      try {
        merged = unionGeometries(geometries);
      } catch {
        merged = null;
      }
      const isFocused =
        focusedEmpireId === null || ownerEmpireId === focusedEmpireId;
      if (merged) {
        features.push({
          type: 'Feature',
          properties: { ownerEmpireId, isFocused },
          geometry: merged,
        });
      } else {
        for (const geometry of geometries) {
          features.push({
            type: 'Feature',
            properties: { ownerEmpireId, isFocused },
            geometry,
          });
        }
      }
    }
    return { type: 'FeatureCollection', features } as FeatureCollection<
      TerritoryGeometry,
      BorderProperties
    >;
  }, [empires, focusedEmpireId, ownership, territories]);

  latestPropsRef.current = {
    castleData: castleCollection,
    selectedCastleId,
    onSelectCastle,
    data: featureCollection,
    borderData: borderCollection,
    selectedTerritoryId,
    canDraw,
    onSelectTerritory,
    onDrawComplete,
  };
  syncLabelsRef.current = () => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of labelMarkersRef.current) marker.remove();
    // A captured castle's land is labelled by the castle itself; a second
    // label would sit right on top of its icon.
    if (latestPropsRef.current.data.features.length > 250) {
      labelMarkersRef.current = [];
      return;
    }
    labelMarkersRef.current = latestPropsRef.current.data.features
      .filter(
        (feature) =>
          !feature.properties.name.startsWith(SIEGE_TERRITORY_PREFIX),
      )
      .map((feature) => {
        const label = document.createElement('span');
        label.className = 'territory-map-label';
        label.textContent = feature.properties.name;
        label.style.setProperty(
          '--territory-label-color',
          feature.properties.fillColor,
        );
        label.setAttribute('aria-hidden', 'true');
        return new Marker({ element: label, anchor: 'center' })
          .setLngLat(labelPosition(feature.geometry))
          .addTo(map);
      });
  };

  function syncCities() {
    const src = mapRef.current?.getSource('city-nodes');
    if (src instanceof GeoJSONSource)
      src.setData({
        type: 'FeatureCollection',
        features: latestPropsRef.current.data.features.flatMap((f) => {
          const c = places.get(f.properties.territoryId);
          return c
            ? [
                {
                  type: 'Feature' as const,
                  geometry: { type: 'Point' as const, coordinates: c.center },
                  properties: { name: c.name },
                },
              ]
            : [];
        }),
      });
  }
  const updateDrawingSource = (points: Position[]): void => {
    const source = mapRef.current?.getSource(DRAW_SOURCE);
    if (source instanceof GeoJSONSource) {
      source.setData(drawingCollection(points));
    }
  };

  const stopDrawing = (): void => {
    drawingRef.current = false;
    drawingActiveRef.current = false;
    drawingPointsRef.current = [];
    lastSampleRef.current = null;
    setIsDrawing(false);
    setPointCount(0);
    updateDrawingSource([]);
    const map = mapRef.current;
    map?.doubleClickZoom.enable();
    if (map) map.getCanvas().style.cursor = '';
  };

  const beginDrawing = (): void => {
    if (!latestPropsRef.current.canDraw) return;
    drawingRef.current = true;
    drawingActiveRef.current = false;
    drawingPointsRef.current = [];
    lastSampleRef.current = null;
    setPointCount(0);
    setIsDrawing(true);
    const map = mapRef.current;
    map?.doubleClickZoom.disable();
    if (map) map.getCanvas().style.cursor = 'crosshair';
    updateDrawingSource([]);
  };

  const undoPoint = (): void => {
    const points = drawingPointsRef.current.slice(0, -1);
    drawingPointsRef.current = points;
    setPointCount(points.length);
    updateDrawingSource(points);
  };

  const finishDrawing = (): void => {
    if (drawingPointsRef.current.length < 3) return;
    const points = drawingPointsRef.current;
    const first = points[0]!;
    const last = points[points.length - 1]!;
    const ring =
      first[0] === last[0] && first[1] === last[1]
        ? points
        : [...points, first];
    stopDrawing();
    latestPropsRef.current.onDrawComplete({
      type: 'Polygon',
      coordinates: [ring],
    });
  };

  // Freehand sampling: called on pointer move while the user is dragging.
  // Adds a point only when the pointer has moved far enough on screen so the
  // traced boundary stays smooth without accumulating redundant vertices.
  const sampleStroke = (point: { x: number; y: number }): void => {
    if (!drawingRef.current || !drawingActiveRef.current) return;
    const map = mapRef.current;
    if (!map) return;
    const previous = lastSampleRef.current;
    if (
      previous &&
      Math.hypot(point.x - previous.x, point.y - previous.y) < STROKE_MIN_PIXELS
    ) {
      return;
    }
    lastSampleRef.current = point;
    const coordinate = map.unproject([point.x, point.y]);
    if (
      coordinate.lng < -180 ||
      coordinate.lng > 180 ||
      coordinate.lat < -85 ||
      coordinate.lat > 85
    ) {
      return;
    }
    const points = [
      ...drawingPointsRef.current,
      [coordinate.lng, coordinate.lat] as Position,
    ];
    drawingPointsRef.current = points;
    setPointCount(points.length);
    updateDrawingSource(points);
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new MapLibreMap({
      container: containerRef.current,
      style: BASE_MAP_STYLE,
      center: [10, 20],
      zoom: 1.1,
      minZoom: 0.5,
      maxZoom: 9,
    });
    mapRef.current = map;
    // Dev-only handle so browser tests can drive the map camera.
    if (import.meta.env.DEV) {
      (window as unknown as { __empireMap?: MapLibreMap }).__empireMap = map;
    }
    map.addControl(
      new NavigationControl({ visualizePitch: true }),
      'top-right',
    );
    map.addControl(new ScaleControl({ maxWidth: 100, unit: 'metric' }));

    map.once('style.load', () => {
      map.addSource(TERRITORY_SOURCE, {
        type: 'geojson',
        data: latestPropsRef.current.data,
        promoteId: 'territoryId',
      });
      map.addSource(TERRITORY_BORDER_SOURCE, {
        type: 'geojson',
        data: latestPropsRef.current.borderData,
      });
      map.addSource(DRAW_SOURCE, {
        type: 'geojson',
        data: drawingCollection([]),
      });
      map.addLayer({
        id: FILL_LAYER,
        type: 'fill',
        source: TERRITORY_SOURCE,
        paint: {
          'fill-color': ['get', 'fillColor'],
          'fill-opacity': [
            'case',
            ['boolean', ['feature-state', 'selected'], false],
            0.97,
            ['boolean', ['feature-state', 'hover'], false],
            0.94,
            ['==', ['get', 'ownerEmpireId'], null],
            0,
            ['boolean', ['get', 'isFocused'], true],
            0.9,
            0.52,
          ],
        },
      });
      map.addLayer({
        id: BORDER_LAYER,
        type: 'line',
        source: TERRITORY_BORDER_SOURCE,
        paint: {
          'line-color': '#24323A',
          'line-opacity': [
            'case',
            ['boolean', ['get', 'isFocused'], true],
            0.96,
            0.62,
          ],
          'line-width': 1.25,
        },
      });
      map.addSource('city-nodes', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'city-dots',
        source: 'city-nodes',
        type: 'circle',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 1.2, 6, 4],
          'circle-color': '#fce9ae',
          'circle-stroke-width': 1,
          'circle-stroke-color': '#223433',
        },
      });
      map.addLayer({
        id: 'city-names',
        source: 'city-nodes',
        type: 'symbol',
        minzoom: 3,
        layout: {
          'text-field': ['get', 'name'],
          'text-size': 13,
          'text-offset': [0, 1.1],
          'text-font': ['Open Sans Regular'],
        },
        paint: {
          'text-color': '#fff5d8',
          'text-halo-color': '#152827',
          'text-halo-width': 1.6,
        },
      });
      syncCities();
      ensureCastleImages(map, latestPropsRef.current.castleData);
      map.addSource(CASTLE_SOURCE, {
        type: 'geojson',
        data: latestPropsRef.current.castleData,
      });
      map.on('styleimagemissing', (event) => {
        if (!event.id.startsWith(CASTLE_IMAGE_PREFIX)) return;
        const color = event.id.slice(CASTLE_IMAGE_PREFIX.length);
        if (!/^#[0-9a-f]{6}$/i.test(color) || map.hasImage(event.id)) return;
        map.addImage(event.id, createCastleIcon(color));
      });
      for (const tier of Object.keys(CASTLE_TIER_MIN_ZOOM) as CastleTier[]) {
        const minZoom = CASTLE_TIER_MIN_ZOOM[tier];
        const size = CASTLE_TIER_SIZE[tier];
        map.addLayer({
          id: castleLayerId(tier),
          type: 'symbol',
          source: CASTLE_SOURCE,
          minzoom: minZoom,
          filter: ['==', ['get', 'tier'], tier],
          layout: {
            'icon-image': ['concat', CASTLE_IMAGE_PREFIX, ['get', 'color']],
            'icon-size': [
              'interpolate',
              ['linear'],
              ['zoom'],
              minZoom,
              size * 0.8,
              minZoom + 3,
              size * 1.5,
            ],
            'icon-allow-overlap': tier === 'CITADEL',
            'text-field': [
              'step',
              ['zoom'],
              '',
              minZoom + 0.8,
              ['get', 'name'],
            ],
            'text-font': ['Open Sans Regular', 'Arial Unicode MS Regular'],
            'text-size': 11,
            'text-anchor': 'top',
            'text-offset': [0, 1.1],
            'text-optional': true,
            'text-max-width': 9,
          },
          paint: {
            'text-color': '#ece9d8',
            'text-halo-color': '#0d1517',
            'text-halo-width': 1.4,
          },
        });
      }
      map.addLayer({
        id: CASTLE_RING_LAYER,
        type: 'circle',
        source: CASTLE_SOURCE,
        filter: ['==', ['get', 'castleId'], ''],
        paint: {
          'circle-radius': 20,
          'circle-color': 'rgba(255,255,255,0.08)',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      });
      map.setFilter(CASTLE_RING_LAYER, [
        '==',
        ['get', 'castleId'],
        latestPropsRef.current.selectedCastleId ?? '',
      ]);
      map.on('mousemove', CASTLE_LAYER_IDS, () => {
        if (!drawingRef.current) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', CASTLE_LAYER_IDS, () => {
        if (!drawingRef.current) map.getCanvas().style.cursor = '';
      });
      map.addLayer({
        id: DRAW_FILL_LAYER,
        type: 'fill',
        source: DRAW_SOURCE,
        paint: {
          'fill-color': '#8CC6AC',
          'fill-opacity': 0.28,
        },
      });
      map.addLayer({
        id: DRAW_LINE_LAYER,
        type: 'line',
        source: DRAW_SOURCE,
        paint: {
          'line-color': '#B8F2D5',
          'line-width': 2.5,
          'line-dasharray': [2, 1],
        },
      });
      map.addLayer({
        id: DRAW_POINTS_LAYER,
        type: 'circle',
        source: DRAW_SOURCE,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#B8F2D5',
          'circle-stroke-color': '#12201D',
          'circle-stroke-width': 2,
        },
      });

      syncLabelsRef.current();
      const initialSelectedId = latestPropsRef.current.selectedTerritoryId;
      if (initialSelectedId) {
        map.setFeatureState(
          { source: TERRITORY_SOURCE, id: initialSelectedId },
          { selected: true },
        );
      }

      map.on('mousemove', FILL_LAYER, (event: MapLayerMouseEvent) => {
        if (drawingRef.current) return;
        const nextHoveredId = featureId(event);
        if (hoveredIdRef.current === nextHoveredId) return;
        if (hoveredIdRef.current) {
          map.setFeatureState(
            { source: TERRITORY_SOURCE, id: hoveredIdRef.current },
            { hover: false },
          );
        }
        hoveredIdRef.current = nextHoveredId;
        if (nextHoveredId) {
          map.setFeatureState(
            { source: TERRITORY_SOURCE, id: nextHoveredId },
            { hover: true },
          );
        }
        map.getCanvas().style.cursor = nextHoveredId ? 'pointer' : '';
      });

      map.on('mouseleave', FILL_LAYER, () => {
        if (hoveredIdRef.current) {
          map.setFeatureState(
            { source: TERRITORY_SOURCE, id: hoveredIdRef.current },
            { hover: false },
          );
        }
        hoveredIdRef.current = null;
        map.getCanvas().style.cursor = drawingRef.current ? 'crosshair' : '';
      });

      map.on('mousedown', (event) => {
        if (!drawingRef.current) return;
        // Begin a freehand stroke at the press location.
        drawingActiveRef.current = true;
        lastSampleRef.current = null;
        sampleStroke(event.point);
        event.preventDefault();
      });

      map.on('mousemove', (event) => {
        if (!drawingRef.current) return;
        if (drawingActiveRef.current) {
          sampleStroke(event.point);
          event.preventDefault();
        }
      });

      map.on('mouseup', (event) => {
        if (!drawingRef.current) return;
        if (drawingActiveRef.current) {
          sampleStroke(event.point);
          drawingActiveRef.current = false;
          lastSampleRef.current = null;
          event.preventDefault();
        }
      });

      map.on('click', (event) => {
        if (drawingRef.current) return;
        const castleHits = map.queryRenderedFeatures(event.point, {
          layers: CASTLE_LAYER_IDS,
        });
        const castleId = castleHits[0]?.properties?.castleId;
        if (typeof castleId === 'string') {
          latestPropsRef.current.onSelectCastle(castleId);
          return;
        }
        const features = map.queryRenderedFeatures(event.point, {
          layers: [FILL_LAYER],
        });
        const id = features[0]?.properties?.territoryId;
        latestPropsRef.current.onSelectTerritory(
          typeof id === 'string' ? id : null,
        );
      });
    });

    return () => {
      for (const marker of labelMarkersRef.current) marker.remove();
      labelMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
      hoveredIdRef.current = null;
      drawingRef.current = false;
      drawingActiveRef.current = false;
      lastSampleRef.current = null;
    };
  }, []);

  useEffect(() => {
    const source = mapRef.current?.getSource(TERRITORY_SOURCE);
    if (source instanceof GeoJSONSource) {
      source.setData(featureCollection);
      syncCities();
      syncLabelsRef.current();
    }
    const borderSource = mapRef.current?.getSource(TERRITORY_BORDER_SOURCE);
    if (borderSource instanceof GeoJSONSource)
      borderSource.setData(borderCollection);
  }, [borderCollection, featureCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const marker of capitalMarkersRef.current) marker.remove();
    capitalMarkersRef.current = capitals
      .filter(
        (c) =>
          capitals.length < 20 ||
          c === capitals[0] ||
          focusedEmpireId === c.empireId,
      )
      .map((capital) => {
        const element = document.createElement('div');
        element.className = 'capital-marker';
        element.style.setProperty('--capital-color', capital.color);
        element.title = `Capital of ${capital.name}`;
        element.setAttribute('aria-label', `Capital of ${capital.name}`);
        element.textContent = '\u2605';
        return new Marker({ element, anchor: 'center' })
          .setLngLat(capital.position)
          .addTo(map);
      });
  }, [capitals, focusedEmpireId]);

  useEffect(() => {
    const map = mapRef.current;
    const source = map?.getSource(CASTLE_SOURCE);
    if (map && source instanceof GeoJSONSource) {
      ensureCastleImages(map, castleCollection);
      source.setData(castleCollection);
    }
  }, [castleCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer(CASTLE_RING_LAYER)) return;
    map.setFilter(CASTLE_RING_LAYER, [
      '==',
      ['get', 'castleId'],
      selectedCastleId ?? '',
    ]);
    if (!selectedCastleId) return;
    const entry = castles.find((view) => view.castle.id === selectedCastleId);
    if (!entry) return;
    const minZoom = CASTLE_TIER_MIN_ZOOM[entry.castle.tier];
    if (
      map.getZoom() < minZoom ||
      !map.getBounds().contains(entry.castle.position)
    ) {
      map.flyTo({
        center: entry.castle.position,
        zoom: Math.max(map.getZoom(), minZoom + 1.8),
        duration: 500,
      });
    }
  }, [castles, selectedCastleId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource(TERRITORY_SOURCE)) return;
    const previousId = selectedIdRef.current;
    if (previousId) {
      map.setFeatureState(
        { source: TERRITORY_SOURCE, id: previousId },
        { selected: false },
      );
    }
    if (selectedTerritoryId) {
      map.setFeatureState(
        { source: TERRITORY_SOURCE, id: selectedTerritoryId },
        { selected: true },
      );
      // If the selected territory is off-screen (e.g. right after drawing and
      // claiming a new territory), fly to it so the user sees it colored.
      const territory = latestPropsRef.current.data.features.find(
        (feature) => feature.properties.territoryId === selectedTerritoryId,
      );
      if (territory) {
        const center =
          places.get(selectedTerritoryId)?.center ??
          labelPosition(territory.geometry);
        const bounds = map.getBounds();
        const visible =
          center[0] >= bounds._sw.lng &&
          center[0] <= bounds._ne.lng &&
          center[1] >= bounds._sw.lat &&
          center[1] <= bounds._ne.lat;
        if (!visible) {
          map.flyTo({
            center,
            zoom: Math.max(map.getZoom(), 4),
            duration: 500,
          });
        }
      }
    }
    selectedIdRef.current = selectedTerritoryId;
  }, [selectedTerritoryId]);

  useEffect(() => {
    if (!canDraw && drawingRef.current) stopDrawing();
  }, [canDraw]);

  useEffect(() => {
    if (drawRequest > 0 && !drawingRef.current) beginDrawing();
    // beginDrawing only touches refs and stable setters.
  }, [drawRequest]);

  return (
    <div className="map-view">
      <div
        className="world-map"
        ref={containerRef}
        aria-label="Interactive world map"
      />
      <div className="map-tools" aria-label="Territory drawing tools">
        {!isDrawing ? (
          <button
            className="map-tool-button"
            type="button"
            disabled={!canDraw}
            onClick={beginDrawing}
            title={
              canDraw
                ? 'Trace a new territory boundary freehand on the map'
                : 'Territory drawing is unavailable in this world'
            }
          >
            + Draw territory
          </button>
        ) : (
          <>
            <p className="map-tool-copy">
              Press and drag on the map to trace the boundary freehand (
              {pointCount} points so far).
            </p>
            <div className="map-tool-actions">
              <button
                className="map-tool-button"
                type="button"
                disabled={pointCount === 0}
                onClick={undoPoint}
              >
                Undo stroke
              </button>
              <button
                className="map-tool-button primary"
                type="button"
                disabled={pointCount < 3}
                onClick={finishDrawing}
              >
                Finish shape
              </button>
              <button
                className="map-tool-button quiet"
                type="button"
                onClick={stopDrawing}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
