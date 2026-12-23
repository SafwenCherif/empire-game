import type {
  PolygonGeometry,
  Position,
  Territory,
  TerritoryGeometry,
} from './models.js';

export const CASTLE_TIERS = ['CITADEL', 'FORTRESS', 'CASTLE'] as const;
export type CastleTier = (typeof CASTLE_TIERS)[number];

/** Baseline defensive strength (1-10) used by siege rules in later phases. */
export const CASTLE_TIER_DEFENSE: Readonly<Record<CastleTier, number>> = {
  CITADEL: 9,
  FORTRESS: 6,
  CASTLE: 4,
};

/**
 * How far a stronghold's control reaches when it is taken: the land around
 * it that falls to the captor along with the walls.
 */
export const CASTLE_TIER_CONTROL_RADIUS_KM: Readonly<
  Record<CastleTier, number>
> = {
  CITADEL: 90,
  FORTRESS: 65,
  CASTLE: 45,
};

/** Territories created by capturing a castle are named with this prefix. */
export const SIEGE_TERRITORY_PREFIX = 'Lands of ';

export interface Castle {
  id: string;
  name: string;
  /** [longitude, latitude] */
  position: Position;
  tier: CastleTier;
  /** Year the stronghold first became a significant medieval fortification. */
  foundedYear: number;
  /** Year the stronghold stopped being a working fortification, if known. */
  abandonedYear: number | null;
  /** Historical region / cultural sphere, for display. */
  region: string;
  defense: number;
}

function slug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Authored as (name, lat, lng, ...) because that is how coordinates are
// usually quoted; stored as GeoJSON-style [lng, lat].
function castle(
  name: string,
  lat: number,
  lng: number,
  tier: CastleTier,
  foundedYear: number,
  region: string,
): Castle {
  return {
    id: slug(name),
    name,
    position: [lng, lat],
    tier,
    foundedYear,
    abandonedYear: null,
    region,
    defense: CASTLE_TIER_DEFENSE[tier],
  };
}

const C = 'CITADEL';
const F = 'FORTRESS';
const K = 'CASTLE';

/**
 * Curated medieval strongholds. Founding years are approximate: for places
 * that were already ancient fortifications the year is when they became the
 * medieval stronghold, or 1000 when they predate the 1000 AD start of the
 * default timeline.
 */
export const CASTLES: readonly Castle[] = [
  // Byzantium, Balkans, Black Sea
  castle('Constantinople', 41.0131, 28.9239, C, 413, 'Byzantine Empire'),
  castle('Rumeli Hisari', 41.0847, 29.0564, F, 1452, 'Ottoman Empire'),
  castle('Anadolu Hisari', 41.0832, 29.0672, K, 1393, 'Ottoman Empire'),
  castle('Yedikule Fortress', 40.995, 28.923, K, 1458, 'Ottoman Empire'),
  castle(
    'Heptapyrgion of Thessaloniki',
    40.643,
    22.956,
    F,
    1000,
    'Byzantine Empire',
  ),
  castle('Mystras', 37.073, 22.368, F, 1249, 'Despotate of the Morea'),
  castle('Monemvasia', 36.687, 23.056, F, 1000, 'Byzantine Empire'),
  castle('Acrocorinth', 37.891, 22.87, F, 1000, 'Peloponnese'),
  castle('Chlemoutsi', 37.859, 21.14, K, 1220, 'Principality of Achaea'),
  castle('Methoni Castle', 36.82, 21.704, F, 1209, 'Venetian Republic'),
  castle('Acropolis of Athens', 37.9715, 23.7257, F, 1000, 'Byzantine Empire'),
  castle('Tsarevets', 43.085, 25.654, C, 1185, 'Bulgarian Empire'),
  castle(
    "Samuel's Fortress, Ohrid",
    41.113,
    20.793,
    F,
    1000,
    'Bulgarian Empire',
  ),
  castle('Kruje Castle', 41.509, 19.793, K, 1000, 'Albania'),
  castle('Rozafa Castle', 42.05, 19.493, F, 1000, 'Albania'),
  castle('Kalemegdan (Belgrade Fortress)', 44.823, 20.45, C, 1000, 'Serbia'),
  castle('Smederevo Fortress', 44.664, 20.932, F, 1430, 'Serbian Despotate'),
  castle('Golubac Fortress', 44.654, 21.634, K, 1335, 'Danube Frontier'),
  castle('Bran Castle', 45.515, 25.367, K, 1377, 'Wallachia'),
  castle('Corvin Castle', 45.75, 22.887, F, 1446, 'Kingdom of Hungary'),
  castle('Poenari Castle', 45.36, 24.631, K, 1330, 'Wallachia'),
  castle('Suceava Fortress', 47.654, 26.268, F, 1388, 'Moldavia'),
  castle('Khotyn Fortress', 48.517, 26.495, F, 1325, 'Moldavia'),
  castle('Kamianets-Podilskyi Castle', 48.673, 26.57, F, 1374, 'Podolia'),
  castle('Akkerman Fortress', 46.19, 30.34, F, 1440, 'Moldavia'),
  castle('Sudak Fortress', 44.842, 34.974, F, 1371, 'Genoese Gazaria'),

  castle('Baba Vida, Vidin', 43.993, 22.886, F, 1000, 'Bulgarian Empire'),
  castle('Shumen Fortress', 43.262, 26.894, K, 1000, 'Bulgarian Empire'),
  castle("Asen's Fortress", 41.987, 24.873, K, 1000, 'Rhodope Mountains'),
  castle('Skopje Fortress', 42.0, 21.434, F, 1000, 'Macedonia'),
  castle('Prizren Fortress', 42.207, 20.746, F, 1300, 'Serbian Empire'),
  castle('Zvecan Fortress', 42.907, 20.849, K, 1093, 'Serbia'),
  castle('Berat Castle', 40.709, 19.946, F, 1216, 'Despotate of Epirus'),
  castle('Gjirokaster Fortress', 40.074, 20.14, K, 1336, 'Epirus'),
  castle('Ioannina Castle', 39.671, 20.861, F, 1020, 'Despotate of Epirus'),
  castle('Walls of Kotor', 42.424, 18.773, F, 1166, 'Zeta'),
  castle('Walls of Dubrovnik', 42.641, 18.107, C, 1250, 'Republic of Ragusa'),
  castle('Klis Fortress', 43.56, 16.524, F, 1000, 'Kingdom of Croatia'),
  castle('Jajce Fortress', 44.341, 17.27, F, 1396, 'Kingdom of Bosnia'),
  castle('Ljubljana Castle', 46.049, 14.508, K, 1144, 'Carniola'),

  // Anatolia and Cyprus
  castle('Ankara Citadel', 39.941, 32.865, F, 1000, 'Anatolia'),
  castle('Bursa Castle', 40.186, 29.058, F, 1000, 'Bithynia'),
  castle('Kadifekale, Izmir', 38.414, 27.145, F, 1000, 'Ionia'),
  castle('Konya Citadel', 37.874, 32.493, F, 1221, 'Seljuk Sultanate'),
  castle('Sinop Fortress', 42.025, 35.147, F, 1000, 'Black Sea Coast'),
  castle('Walls of Trebizond', 41.005, 39.72, C, 1000, 'Empire of Trebizond'),
  castle('Alanya Castle', 36.541, 31.999, F, 1226, 'Seljuk Sultanate'),
  castle('Diyarbakir Walls', 37.91, 40.237, C, 1000, 'Upper Mesopotamia'),
  castle('Bodrum Castle', 37.03, 27.43, F, 1402, 'Knights Hospitaller'),
  castle('Kyrenia Castle', 35.341, 33.32, K, 1208, 'Kingdom of Cyprus'),
  castle('Famagusta Walls', 35.1245, 33.942, F, 1300, 'Kingdom of Cyprus'),
  castle('Kolossi Castle', 34.665, 32.93, K, 1210, 'Kingdom of Cyprus'),
  castle(
    'Palace of the Grand Master, Rhodes',
    36.451,
    28.2273,
    C,
    1309,
    'Knights Hospitaller',
  ),

  // Levant and Egypt
  castle('Krak des Chevaliers', 34.7567, 36.2947, C, 1031, 'Crusader States'),
  castle('Citadel of Aleppo', 36.199, 37.1624, C, 1000, 'Syria'),
  castle('Citadel of Damascus', 33.512, 36.3, F, 1076, 'Syria'),
  castle('Citadel of Antioch', 36.2, 36.164, F, 969, 'Principality of Antioch'),
  castle('Margat (Marqab)', 35.155, 35.948, F, 1062, 'Knights Hospitaller'),
  castle(
    "Saladin's Castle (Saone)",
    35.5895,
    36.056,
    F,
    1100,
    'Crusader States',
  ),
  castle('Masyaf Castle', 35.0657, 36.34, K, 1141, 'Syria'),
  castle('Tartus Citadel', 34.889, 35.884, K, 1123, 'County of Tripoli'),
  castle('Acre', 32.9234, 35.068, C, 1104, 'Kingdom of Jerusalem'),
  castle(
    'Caesarea Maritima Fortress',
    32.5,
    34.892,
    K,
    1101,
    'Kingdom of Jerusalem',
  ),
  castle(
    'Tower of David, Jerusalem',
    31.7767,
    35.2279,
    F,
    1000,
    'Kingdom of Jerusalem',
  ),
  castle('Belvoir Castle', 32.5949, 35.53, K, 1168, 'Kingdom of Jerusalem'),
  castle('Beaufort Castle', 33.32, 35.53, K, 1139, 'Kingdom of Jerusalem'),
  castle('Montfort Castle', 33.048, 35.249, K, 1226, 'Teutonic Order'),
  castle('Sidon Sea Castle', 33.564, 35.37, K, 1228, 'Kingdom of Jerusalem'),
  castle('Ajloun Castle', 32.32, 35.727, K, 1184, 'Ayyubid Sultanate'),
  castle('Kerak Castle', 31.18, 35.701, F, 1142, 'Oultrejordain'),
  castle('Shobak (Montreal)', 30.5319, 35.5603, F, 1115, 'Oultrejordain'),
  castle('Citadel of Cairo', 30.0292, 31.2611, C, 1176, 'Ayyubid Sultanate'),
  castle('Citadel of Qaitbay', 31.214, 29.885, F, 1477, 'Mamluk Sultanate'),

  // Italy and the islands
  castle('Castel Sant’Angelo', 41.9031, 12.4663, F, 1000, 'Papal States'),
  castle('Castel del Monte', 40.949, 16.271, K, 1240, 'Kingdom of Sicily'),
  castle('Castel Nuovo', 40.8381, 14.2527, F, 1279, 'Kingdom of Naples'),
  castle('Castello Maniace', 37.007, 15.293, K, 1239, 'Kingdom of Sicily'),
  castle(
    'Norman Palace, Palermo',
    38.1108,
    13.3536,
    F,
    1072,
    'Kingdom of Sicily',
  ),
  castle('Castello Sforzesco', 45.4705, 9.1795, F, 1360, 'Duchy of Milan'),
  castle(
    'Scaliger Castle, Sirmione',
    45.4916,
    10.6082,
    K,
    1250,
    'Scaliger Verona',
  ),
  castle('Castelvecchio, Verona', 45.4393, 10.9884, K, 1354, 'Scaliger Verona'),
  castle('Castelgrande, Bellinzona', 46.1944, 9.022, K, 1000, 'Alpine Passes'),
  castle('Bellver Castle', 39.565, 2.625, K, 1311, 'Kingdom of Majorca'),

  // Iberia
  castle('Alhambra', 37.177, -3.5881, C, 1238, 'Emirate of Granada'),
  castle('Alcazaba of Malaga', 36.721, -4.415, F, 1057, 'Emirate of Granada'),
  castle('Gibralfaro Castle', 36.722, -4.41, K, 1340, 'Emirate of Granada'),
  castle('Alcazaba of Almeria', 36.842, -2.472, F, 955, 'Caliphate of Cordoba'),
  castle('Alcazaba of Badajoz', 38.88, -6.972, F, 875, 'Al-Andalus'),
  castle('Alcazar of Seville', 37.383, -5.991, F, 913, 'Al-Andalus'),
  castle('Alcazar of Segovia', 40.953, -4.132, F, 1120, 'Kingdom of Castile'),
  castle('Alcazar of Toledo', 39.858, -4.021, F, 1000, 'Kingdom of Castile'),
  castle('Coca Castle', 41.215, -4.527, K, 1450, 'Kingdom of Castile'),
  castle('Loarre Castle', 42.319, -0.607, K, 1020, 'Kingdom of Aragon'),
  castle('Almodovar del Rio', 37.716, -5.021, K, 1000, 'Al-Andalus'),
  castle(
    'Moorish Castle of Gibraltar',
    36.141,
    -5.349,
    K,
    1160,
    'Almohad Caliphate',
  ),
  castle('Castle of Sao Jorge', 38.7139, -9.1334, F, 1000, 'Portugal'),
  castle('Guimaraes Castle', 41.448, -8.29, K, 950, 'Portugal'),
  castle(
    'Convent of Christ, Tomar',
    39.602,
    -8.413,
    F,
    1160,
    'Knights Templar',
  ),
  castle('Almourol Castle', 39.465, -8.388, K, 1171, 'Knights Templar'),

  // France and the Low Countries
  castle('Carcassonne', 43.206, 2.3637, C, 1130, 'Occitania'),
  castle('Mont-Saint-Michel', 48.6361, -1.5115, F, 1023, 'Normandy'),
  castle('Chateau Gaillard', 49.2447, 1.4036, F, 1198, 'Normandy'),
  castle('Chateau de Chinon', 47.1667, 0.237, F, 1000, 'Anjou'),
  castle('Louvre Fortress', 48.8606, 2.3376, F, 1190, 'Kingdom of France'),
  castle('Chateau de Vincennes', 48.8428, 2.4354, F, 1337, 'Kingdom of France'),
  castle('Chateau de Pierrefonds', 49.347, 2.981, K, 1393, 'Kingdom of France'),
  castle(
    'Palais des Papes, Avignon',
    43.9507,
    4.8077,
    F,
    1335,
    'Papal Avignon',
  ),
  castle('Aigues-Mortes', 43.566, 4.192, F, 1240, 'Kingdom of France'),
  castle('Chateau de Foix', 42.965, 1.609, K, 1000, 'County of Foix'),
  castle('Peyrepertuse', 42.87, 2.563, K, 1070, 'Cathar Country'),
  castle('Montsegur', 42.875, 1.832, K, 1204, 'Cathar Country'),
  castle('Chateau des Baux', 43.744, 4.796, K, 1000, 'Provence'),
  castle('Chillon Castle', 46.4143, 6.9276, K, 1005, 'Savoy'),

  // British Isles
  castle('Tower of London', 51.5081, -0.0759, C, 1078, 'Kingdom of England'),
  castle('Windsor Castle', 51.4839, -0.6044, F, 1070, 'Kingdom of England'),
  castle('Dover Castle', 51.1279, 1.3216, C, 1066, 'Kingdom of England'),
  castle('Warwick Castle', 52.2793, -1.5846, K, 1068, 'Kingdom of England'),
  castle('Durham Castle', 54.7753, -1.5764, F, 1072, 'Kingdom of England'),
  castle('Bamburgh Castle', 55.6091, -1.7099, K, 1000, 'Northumbria'),
  castle('Caernarfon Castle', 53.1393, -4.277, F, 1283, 'Wales'),
  castle('Conwy Castle', 53.28, -3.825, K, 1283, 'Wales'),
  castle('Harlech Castle', 52.86, -4.109, K, 1283, 'Wales'),
  castle('Edinburgh Castle', 55.9486, -3.1999, F, 1130, 'Kingdom of Scotland'),
  castle('Trim Castle', 53.5547, -6.7907, K, 1172, 'Lordship of Ireland'),
  castle('Kilkenny Castle', 52.651, -7.249, K, 1195, 'Lordship of Ireland'),

  // Central Europe
  castle('Prague Castle', 50.0909, 14.4005, C, 880, 'Bohemia'),
  castle('Wawel Castle', 50.054, 19.9352, F, 1000, 'Kingdom of Poland'),
  castle('Buda Castle', 47.4961, 19.0396, C, 1265, 'Kingdom of Hungary'),
  castle('Spis Castle', 48.999, 20.768, F, 1120, 'Kingdom of Hungary'),
  castle('Bratislava Castle', 48.142, 17.1, K, 1000, 'Kingdom of Hungary'),
  castle('Marienburg (Malbork)', 54.0394, 19.0283, C, 1274, 'Teutonic Order'),
  castle('Wartburg', 50.9667, 10.3067, F, 1067, 'Holy Roman Empire'),
  castle('Heidelberg Castle', 49.4107, 8.7153, F, 1214, 'Holy Roman Empire'),
  castle('Hohenzollern Castle', 48.3233, 8.9675, F, 1061, 'Holy Roman Empire'),
  castle('Nuremberg Castle', 49.458, 11.076, F, 1000, 'Holy Roman Empire'),
  castle(
    'Hohensalzburg Fortress',
    47.795,
    13.047,
    F,
    1077,
    'Holy Roman Empire',
  ),
  castle('Burghausen Castle', 48.165, 12.831, F, 1255, 'Duchy of Bavaria'),

  // Baltic, Scandinavia, Rus
  castle('Moscow Kremlin', 55.752, 37.6175, C, 1156, 'Rus'),
  castle('Novgorod Detinets', 58.521, 31.274, F, 1044, 'Novgorod Republic'),
  castle('Pskov Krom', 57.819, 28.334, F, 1000, 'Pskov Republic'),
  castle('Toompea Castle, Tallinn', 59.437, 24.739, F, 1219, 'Livonian Order'),
  castle('Vyborg Castle', 60.709, 28.73, K, 1293, 'Kingdom of Sweden'),
  castle('Kalmar Castle', 56.657, 16.359, F, 1200, 'Kalmar Union'),
  castle('Akershus Fortress', 59.907, 10.736, K, 1300, 'Kingdom of Norway'),
];

export function castlesAtYear(
  year: number,
  castles: readonly Castle[] = CASTLES,
): Castle[] {
  return castles.filter(
    (entry) =>
      entry.foundedYear <= year &&
      (entry.abandonedYear === null || year < entry.abandonedYear),
  );
}

function pointInRing(point: Position, ring: readonly Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (
      yi > point[1] !== yj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPolygon(
  point: Position,
  polygon: readonly (readonly Position[])[],
): boolean {
  const [outer, ...holes] = polygon;
  if (!outer || !pointInRing(point, outer)) return false;
  return !holes.some((hole) => pointInRing(point, hole));
}

export function geometryContainsPoint(
  geometry: TerritoryGeometry,
  point: Position,
): boolean {
  if (geometry.type === 'Polygon')
    return pointInPolygon(point, geometry.coordinates);
  return geometry.coordinates.some((polygon) => pointInPolygon(point, polygon));
}

export interface CastleControl {
  /** Territory whose land the castle stands on, if any is mapped. */
  territoryId: string | null;
  /** Empire owning that territory in the supplied state, if any. */
  empireId: string | null;
}

/**
 * A castle belongs to whichever empire owns the mapped territory it stands
 * in. Control is derived from the event-sourced ownership map, so scrubbing
 * the timeline moves castles between empires without extra storage.
 */
export function castleControl(
  entry: Castle,
  territories: readonly Territory[],
  ownership: Readonly<Record<string, string | null>>,
): CastleControl {
  let fallbackTerritoryId: string | null = null;
  for (const territory of territories) {
    if (!geometryContainsPoint(territory.geometry, entry.position)) continue;
    const empireId = ownership[territory.id] ?? null;
    if (empireId) return { territoryId: territory.id, empireId };
    fallbackTerritoryId ??= territory.id;
  }
  return { territoryId: fallbackTerritoryId, empireId: null };
}

const EARTH_RADIUS_KM = 6371.0088;

/** A geodesic-ish circle (as a closed ring) around a point. */
export function circlePolygon(
  center: Position,
  radiusKm: number,
  steps = 48,
): PolygonGeometry {
  const [lng, lat] = center;
  const latRadians = (lat * Math.PI) / 180;
  const dLat = (radiusKm / EARTH_RADIUS_KM) * (180 / Math.PI);
  // Longitude degrees shrink with latitude; clamp to avoid blow-up near poles.
  const dLng = dLat / Math.max(Math.cos(latRadians), 0.05);
  const ring: Position[] = [];
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * 2 * Math.PI;
    ring.push([
      Math.max(-180, Math.min(180, lng + dLng * Math.cos(angle))),
      Math.max(-85, Math.min(85, lat + dLat * Math.sin(angle))),
    ]);
  }
  ring.push(ring[0]!);
  return { type: 'Polygon', coordinates: [ring] };
}

/** The land that comes under an empire's control when it takes this castle. */
export function siegeRegion(entry: Castle): PolygonGeometry {
  return circlePolygon(
    entry.position,
    CASTLE_TIER_CONTROL_RADIUS_KM[entry.tier],
  );
}

export function findCastle(castleId: string): Castle | undefined {
  return CASTLES.find((entry) => entry.id === castleId);
}
