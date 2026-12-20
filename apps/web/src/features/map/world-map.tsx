import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GeoJSONSource,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type MapLayerMouseEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
} from 'geojson';
import type {
  Empire,
  Position,
  PolygonGeometry,
  Territory,
  TerritoryGeometry,
} from '@empire/domain';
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
// Minimum screen-pixel distance between sampled freehand points. Keeps the
// traced polygon detailed enough to follow coastlines without exploding into
// thousands of vertices.
const STROKE_MIN_PIXELS = 6;

setWorkerUrl(maplibreWorkerUrl);

const BASE_MAP_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    openstreetmap: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [
    {
      id: 'openstreetmap-basemap',
      type: 'raster',
      source: 'openstreetmap',
      paint: {
        'raster-brightness-min': 0.04,
        'raster-brightness-max': 0.3,
        'raster-saturation': -1,
        'raster-contrast': 0.12,
      },
    },
  ],
};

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

interface WorldMapProps {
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
  const labelMarkersRef = useRef<Marker[]>([]);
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

  const borderCollection = useMemo(() => {
    const ownedGroups = new Map<string, TerritoryGeometry[]>();
    const unownedFeatures: Feature<TerritoryGeometry, BorderProperties>[] = [];
    for (const territory of territories) {
      if (!hasGeometry(territory.geometry)) continue;
      const ownerEmpireId = ownership[territory.id] ?? null;
      if (!ownerEmpireId) {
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
    labelMarkersRef.current = latestPropsRef.current.data.features.map(
      (feature) => {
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
      },
    );
  };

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
      center: [16, 34],
      zoom: 3.3,
      minZoom: 1.5,
      maxZoom: 9,
    });
    mapRef.current = map;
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
      syncLabelsRef.current();
    }
    const borderSource = mapRef.current?.getSource(TERRITORY_BORDER_SOURCE);
    if (borderSource instanceof GeoJSONSource)
      borderSource.setData(borderCollection);
  }, [borderCollection, featureCollection]);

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
        const center = labelPosition(territory.geometry);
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
