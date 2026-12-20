import { setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(maplibreWorkerUrl);

/** The dark, desaturated OpenStreetMap basemap shared by every map in the app. */
export const BASE_MAP_STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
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
