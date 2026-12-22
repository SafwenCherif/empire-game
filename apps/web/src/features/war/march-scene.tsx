import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GeoJSONSource,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  ScaleControl,
} from 'maplibre-gl';
import type { FeatureCollection, LineString } from 'geojson';
import { haversineKm, marchSpeedKmPerDay, type Position } from '@empire/domain';
import { BASE_MAP_STYLE } from '../map/base-style.js';
import { isOnLand } from '../map/land-clip.js';
import type { BattleLaunch, MarchPlan } from './war-room.js';

interface MarchSceneProps {
  plan: MarchPlan;
  onDone: (launch: BattleLaunch) => void;
  onCancel: () => void;
}

type Step = 'PICK' | 'MARCH' | 'ARRIVED';

const LINES = 'march-lines';
const TRAILS = 'march-trails';
/** The whole march plays in about this many seconds. */
const MARCH_SECONDS = 11;

interface Line {
  color: string;
  from: Position;
  to: Position;
}

function lineCollection(
  lines: readonly Line[],
  progress: (index: number) => number,
): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: lines.map((line, index) => {
      const p = progress(index);
      return {
        type: 'Feature',
        properties: { color: line.color },
        geometry: {
          type: 'LineString',
          coordinates: [
            line.from,
            [
              line.from[0] + (line.to[0] - line.from[0]) * p,
              line.from[1] + (line.to[1] - line.from[1]) * p,
            ],
          ],
        },
      };
    }),
  };
}

export default function MarchScene({
  plan,
  onDone,
  onCancel,
}: MarchSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const placeMarkerRef = useRef<Marker | null>(null);
  const armyMarkersRef = useRef<Marker[]>([]);
  const [step, setStep] = useState<Step>('PICK');
  const [place, setPlace] = useState<Position | null>(() => {
    const candidate = plan.defaultPlace;
    return candidate && isOnLand(candidate) ? candidate : null;
  });
  const [message, setMessage] = useState<string | null>(null);
  const [day, setDay] = useState(0);
  const stepRef = useRef<Step>(step);
  stepRef.current = step;

  const armies = useMemo(
    () => plan.armies.filter((army) => army.from !== null),
    [plan.armies],
  );
  const distances = useMemo(
    () =>
      armies.map((army) =>
        place && army.from ? haversineKm(army.from, place) : 0,
      ),
    [armies, place],
  );
  const lines: Line[] = useMemo(
    () =>
      place
        ? armies.map((army) => ({
            color: army.color,
            from: army.from!,
            to: place,
          }))
        : [],
    [armies, place],
  );
  // Big armies with many guns crawl; small ones arrive first and wait.
  const speeds = armies.map((army) =>
    marchSpeedKmPerDay(army.soldiers, army.cannons, army.pace),
  );
  const totalDays = Math.max(
    1,
    ...distances.map((km, index) => Math.ceil(km / speeds[index]!)),
  );

  // Map set-up --------------------------------------------------------------
  useEffect(() => {
    if (!containerRef.current) return;
    const seeds = [
      ...armies.map((army) => army.from!),
      ...(place ? [place] : []),
    ];
    const center: Position = seeds.length
      ? [
          seeds.reduce((sum, point) => sum + point[0], 0) / seeds.length,
          seeds.reduce((sum, point) => sum + point[1], 0) / seeds.length,
        ]
      : [16, 40];
    const map = new MapLibreMap({
      container: containerRef.current,
      style: BASE_MAP_STYLE,
      center,
      zoom: 4.3,
      minZoom: 2,
      maxZoom: 9,
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new ScaleControl({ maxWidth: 100, unit: 'metric' }));
    map.once('style.load', () => {
      map.addSource(LINES, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addSource(TRAILS, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'march-lines',
        type: 'line',
        source: LINES,
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2,
          'line-opacity': 0.55,
          'line-dasharray': [2, 2],
        },
      });
      map.addLayer({
        id: 'march-trails',
        type: 'line',
        source: TRAILS,
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 4,
          'line-opacity': 0.95,
        },
      });
    });
    map.on('click', (event) => {
      if (stepRef.current !== 'PICK') return;
      const point: Position = [event.lngLat.lng, event.lngLat.lat];
      if (!isOnLand(point)) {
        setMessage(
          'That is open water: choose a place on land for the battle.',
        );
        return;
      }
      setMessage(null);
      setPlace(point);
    });
    for (const army of armies) {
      const element = document.createElement('div');
      element.className = 'march-capital';
      element.style.setProperty('--capital-color', army.color);
      element.title = `${army.name}: capital`;
      element.textContent = '★';
      new Marker({ element }).setLngLat(army.from!).addTo(map);
    }
    return () => {
      for (const marker of armyMarkersRef.current) marker.remove();
      armyMarkersRef.current = [];
      placeMarkerRef.current?.remove();
      placeMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // The map is created once; the place and lines are kept in sync below.
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    placeMarkerRef.current?.remove();
    placeMarkerRef.current = null;
    if (!place) return;
    const element = document.createElement('div');
    element.className = 'march-place';
    element.innerHTML = '<span>⚔</span>';
    element.title = 'The battlefield';
    placeMarkerRef.current = new Marker({ element })
      .setLngLat(place)
      .addTo(map);
  }, [place]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = (): void => {
      const source = map.getSource(LINES);
      if (source instanceof GeoJSONSource) {
        source.setData(lineCollection(lines, () => 1));
      }
      const trails = map.getSource(TRAILS);
      if (trails instanceof GeoJSONSource) {
        trails.setData(lineCollection(lines, () => 0));
      }
    };
    if (map.isStyleLoaded() && map.getSource(LINES)) apply();
    else map.once('idle', apply);
  }, [lines]);

  // The march ---------------------------------------------------------------
  const begin = (): void => {
    const map = mapRef.current;
    if (!map || !place) return;
    setStep('MARCH');
    for (const marker of armyMarkersRef.current) marker.remove();
    armyMarkersRef.current = armies.map((army, index) => {
      const element = document.createElement('div');
      element.className = `march-army march-army-${army.side}`;
      element.style.setProperty('--army-color', army.color);
      element.innerHTML = `<b>${army.side === 'A' ? '⚔' : '⛨'}</b><span>${army.name}</span>`;
      void index;
      return new Marker({ element }).setLngLat(army.from!).addTo(map);
    });
    if (plan.naval) {
      // The fleet leaves with the first attacking army.
      const ship = document.createElement('div');
      ship.className = 'march-ship';
      ship.textContent = '⛵';
      const lead = armies.findIndex((army) => army.side === 'A');
      const from = armies[lead]?.from;
      if (from)
        armyMarkersRef.current.push(
          new Marker({ element: ship }).setLngLat(from).addTo(map),
        );
    }
    const started = performance.now();
    let raf = 0;
    const frame = (now: number): void => {
      const elapsed = Math.min(1, (now - started) / (MARCH_SECONDS * 1000));
      const eased =
        elapsed < 0.5
          ? 2 * elapsed * elapsed
          : 1 - Math.pow(-2 * elapsed + 2, 2) / 2;
      const days = eased * totalDays;
      setDay(Math.floor(days));
      const progressOf = (index: number): number =>
        Math.min(
          1,
          (days * speeds[index]!) / Math.max(1, distances[index] ?? 1),
        );
      const source = map.getSource(TRAILS);
      if (source instanceof GeoJSONSource) {
        source.setData(lineCollection(lines, progressOf));
      }
      armies.forEach((army, index) => {
        const p = progressOf(index);
        armyMarkersRef.current[index]?.setLngLat([
          army.from![0] + (place[0] - army.from![0]) * p,
          army.from![1] + (place[1] - army.from![1]) * p,
        ]);
      });
      if (plan.naval) {
        const lead = armies.findIndex((army) => army.side === 'A');
        const ship = armyMarkersRef.current[armies.length];
        const from = armies[lead]?.from;
        if (ship && from) {
          const p = progressOf(lead);
          ship.setLngLat([
            from[0] + (place[0] - from[0]) * p + 0.25,
            from[1] + (place[1] - from[1]) * p + 0.2,
          ]);
        }
      }
      if (elapsed < 1) raf = requestAnimationFrame(frame);
      else setStep('ARRIVED');
    };
    raf = requestAnimationFrame(frame);
    skipRef.current = () => {
      cancelAnimationFrame(raf);
      const source = map.getSource(TRAILS);
      if (source instanceof GeoJSONSource)
        source.setData(lineCollection(lines, () => 1));
      armies.forEach((army, index) => {
        armyMarkersRef.current[index]?.setLngLat(place);
        void army;
      });
      setDay(totalDays);
      setStep('ARRIVED');
    };
  };
  const skipRef = useRef<() => void>(() => undefined);

  return (
    <div
      className="siege-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="March to the battlefield"
    >
      <div className="siege-modal march-modal">
        <header className="siege-header">
          <div>
            <span className="panel-kicker">WAR / {plan.year} AD</span>
            <h2>
              {step === 'PICK'
                ? 'Choose the battlefield'
                : step === 'MARCH'
                  ? `The armies march: day ${day} of ${totalDays}`
                  : 'The armies meet'}
            </h2>
          </div>
          <button
            className="icon-button"
            aria-label="Cancel"
            onClick={onCancel}
          >
            ×
          </button>
        </header>
        <div className="march-body">
          <div
            ref={containerRef}
            className="march-map"
            aria-label="Map for choosing the battlefield"
          />
          <aside className="march-side">
            {step === 'PICK' ? (
              <p className="muted-copy">
                Click the map to choose where the armies will meet. Each army
                marches from its capital: big armies with many guns are slow,
                and a longer march wears the troops down before the battle.{' '}
                {plan.naval ? 'A fleet will sail with the attackers. ' : ''}
              </p>
            ) : null}
            {message ? (
              <p className="muted-copy map-hint-error" role="alert">
                {message}
              </p>
            ) : null}
            <ul className="march-list">
              {armies.map((army, index) => (
                <li key={army.empireId}>
                  <span
                    className="empire-swatch"
                    style={{ backgroundColor: army.color }}
                  />
                  <span>
                    {army.name}{' '}
                    <em>{army.side === 'A' ? 'attacks' : 'defends'}</em>
                  </span>
                  <b>
                    {place
                      ? `${Math.round(distances[index] ?? 0)} km · ${Math.ceil((distances[index] ?? 0) / speeds[index]!)} days (${Math.round(speeds[index]!)} km a day)`
                      : '—'}
                  </b>
                </li>
              ))}
            </ul>
            {plan.armies.some((army) => army.from === null) ? (
              <p className="muted-copy">
                An empire without a capital or lands cannot be shown marching.
              </p>
            ) : null}
            <div className="siege-actions march-actions">
              {step === 'PICK' ? (
                <>
                  <button className="button-secondary" onClick={onCancel}>
                    Cancel
                  </button>
                  <button
                    className="button-primary"
                    disabled={!place}
                    onClick={begin}
                  >
                    Begin the march
                  </button>
                </>
              ) : null}
              {step === 'MARCH' ? (
                <button
                  className="button-secondary"
                  onClick={() => skipRef.current()}
                >
                  Skip the march
                </button>
              ) : null}
              {step === 'ARRIVED' && place ? (
                <button
                  className="button-primary"
                  onClick={() => onDone(plan.makeLaunch(place))}
                >
                  {plan.naval
                    ? 'Continue to the sea assault'
                    : 'Begin the battle'}
                </button>
              ) : null}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
