import { BadRequestException } from '@nestjs/common';
import {
  ECONOMY_KEYS,
  MAX_SIEGE_CANNONS,
  MAX_SIEGE_SOLDIERS,
  findCastle,
  type EmpireEconomy,
} from '@empire/domain';
import type { Position, TerritoryGeometry } from '@empire/domain';

export interface CreateConquestTerritoryRequest {
  name: string;
  geometry: TerritoryGeometry;
  /** The client has normalized this geometry after Turf boolean operations. */
  geometryProcessed?: boolean;
  geometryRevisions?: {
    territoryId: string;
    geometry: TerritoryGeometry | null;
  }[];
  year?: number;
  /** The empire currently holding the drawn land, or null for free land. */
  defenderEmpireId: string | null;
  attackerEmpireId: string | null;
  newEmpire?: { name: string; color: string } | null;
  /** Set when the land was taken by capturing this castle. */
  siege?: {
    castleId: string;
    castleName: string;
    outcome: 'FALLEN' | 'SURRENDERED' | 'PEACE';
    soldiers: number | null;
    cannons: number | null;
    weeks: number | null;
    reinforcements: number | null;
    seed: string | null;
    scripted: boolean;
    decidedInField: boolean;
  } | null;
  /** What the campaign cost each empire (recorded on the event). */
  economyDeltas?: Record<string, Partial<EmpireEconomy>>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function orientation(a: Position, b: Position, c: Position): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsIntersect(
  a: Position,
  b: Position,
  c: Position,
  d: Position,
): boolean {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  return abC * abD < 0 && cdA * cdB < 0;
}

function isSelfIntersecting(ring: Position[]): boolean {
  const edgeCount = ring.length - 1;
  for (let first = 0; first < edgeCount; first += 1) {
    for (let second = first + 1; second < edgeCount; second += 1) {
      if (second === first + 1 || (first === 0 && second === edgeCount - 1)) {
        continue;
      }
      if (
        segmentsIntersect(
          ring[first]!,
          ring[first + 1]!,
          ring[second]!,
          ring[second + 1]!,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

function pointInRing(point: Position, ring: Position[]): boolean {
  let inside = false;
  for (
    let current = 0, previous = ring.length - 2;
    current < ring.length - 1;
    previous = current, current += 1
  ) {
    const [x, y] = ring[current]!;
    const [previousX, previousY] = ring[previous]!;
    const crosses =
      y > point[1] !== previousY > point[1] &&
      point[0] < ((previousX - x) * (point[1] - y)) / (previousY - y) + x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function ringAreaSqKm(ring: Position[]): number {
  const radians = Math.PI / 180;
  let area = 0;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const current = ring[index]!;
    const next = ring[index + 1]!;
    area +=
      (next[0] - current[0]) *
      radians *
      (2 + Math.sin(current[1] * radians) + Math.sin(next[1] * radians));
  }
  return Math.abs((area * 6371.0088 ** 2) / 2);
}

function geometryAreaSqKm(geometry: TerritoryGeometry): number {
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.reduce(
    (total, rings) =>
      total +
      rings.reduce(
        (polygonArea, ring, index) =>
          polygonArea + ringAreaSqKm(ring) * (index === 0 ? 1 : -1),
        0,
      ),
    0,
  );
}

function parsePolygonCoordinates(
  value: unknown,
  validateIntersections: boolean,
): Position[][] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new BadRequestException(
      'geometry must contain an outer ring and optional interior rings.',
    );
  }
  const rings = value.map((rawRing): Position[] => {
    if (
      !Array.isArray(rawRing) ||
      rawRing.length < 4 ||
      !rawRing.every(
        (position) =>
          Array.isArray(position) &&
          position.length === 2 &&
          typeof position[0] === 'number' &&
          Number.isFinite(position[0]) &&
          position[0] >= -180 &&
          position[0] <= 180 &&
          typeof position[1] === 'number' &&
          Number.isFinite(position[1]) &&
          position[1] >= -85 &&
          position[1] <= 85,
      )
    ) {
      throw new BadRequestException(
        'Every territory ring must contain valid longitude/latitude points.',
      );
    }
    const ring = rawRing as Position[];
    const first = ring[0]!;
    const last = ring[ring.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) {
      throw new BadRequestException('Every territory ring must be closed.');
    }
    if (validateIntersections && isSelfIntersecting(ring)) {
      throw new BadRequestException(
        'The territory polygon edges must not cross each other.',
      );
    }
    return ring;
  });
  const outerRing = rings[0]!;
  for (const hole of rings.slice(1)) {
    if (!pointInRing(hole[0]!, outerRing)) {
      throw new BadRequestException(
        'Interior territory rings must be enclosed by the outer boundary.',
      );
    }
  }
  return rings;
}

function parseGeometry(
  value: unknown,
  requireMinimumArea = true,
  validateIntersections = true,
): TerritoryGeometry {
  if (!isObject(value) || !Array.isArray(value.coordinates)) {
    throw new BadRequestException(
      'geometry must be a Polygon or MultiPolygon with valid closed rings.',
    );
  }
  let geometry: TerritoryGeometry;
  if (value.type === 'Polygon') {
    geometry = {
      type: 'Polygon',
      coordinates: parsePolygonCoordinates(
        value.coordinates,
        validateIntersections,
      ),
    };
  } else if (value.type === 'MultiPolygon' && value.coordinates.length > 0) {
    geometry = {
      type: 'MultiPolygon',
      coordinates: value.coordinates.map((coordinates) =>
        parsePolygonCoordinates(coordinates, validateIntersections),
      ),
    };
  } else {
    throw new BadRequestException(
      'geometry must be a Polygon or MultiPolygon with valid closed rings.',
    );
  }
  if (requireMinimumArea && geometryAreaSqKm(geometry) < 0.01) {
    throw new BadRequestException(
      'The territory polygon is too small or has no area.',
    );
  }
  return geometry;
}

export function parseCreateConquestTerritoryRequest(
  body: unknown,
): CreateConquestTerritoryRequest {
  if (!isObject(body)) {
    throw new BadRequestException('Territory body must be a JSON object.');
  }
  if (
    typeof body.name !== 'string' ||
    body.name.trim().length === 0 ||
    body.name.trim().length > 100
  ) {
    throw new BadRequestException(
      'Territory name must contain between 1 and 100 characters.',
    );
  }
  const year = body.year;
  if (
    year !== undefined &&
    (!Number.isSafeInteger(year) || typeof year !== 'number')
  ) {
    throw new BadRequestException('year must be a safe integer year.');
  }
  const rawNewEmpire = body.newEmpire;
  let newEmpire: CreateConquestTerritoryRequest['newEmpire'] = null;
  if (rawNewEmpire !== undefined && rawNewEmpire !== null) {
    if (
      !isObject(rawNewEmpire) ||
      typeof rawNewEmpire.name !== 'string' ||
      rawNewEmpire.name.trim().length === 0 ||
      rawNewEmpire.name.trim().length > 100 ||
      typeof rawNewEmpire.color !== 'string' ||
      !/^#[0-9a-fA-F]{6}$/.test(rawNewEmpire.color)
    ) {
      throw new BadRequestException(
        'A new empire requires a name and a six-digit hex color.',
      );
    }
    newEmpire = { name: rawNewEmpire.name.trim(), color: rawNewEmpire.color };
  }
  const attackerEmpireId =
    body.attackerEmpireId === undefined ||
    body.attackerEmpireId === null ||
    body.attackerEmpireId === ''
      ? null
      : body.attackerEmpireId;
  if (
    (attackerEmpireId !== null &&
      (typeof attackerEmpireId !== 'string' ||
        attackerEmpireId.length === 0)) ||
    (attackerEmpireId === null && !newEmpire) ||
    (attackerEmpireId !== null && newEmpire)
  ) {
    throw new BadRequestException(
      'Choose an existing empire or provide details for a new empire.',
    );
  }
  const defenderEmpireId =
    body.defenderEmpireId === undefined ||
    body.defenderEmpireId === null ||
    body.defenderEmpireId === ''
      ? null
      : body.defenderEmpireId;
  if (
    defenderEmpireId !== null &&
    (typeof defenderEmpireId !== 'string' ||
      defenderEmpireId.length === 0 ||
      defenderEmpireId === attackerEmpireId ||
      newEmpire !== null)
  ) {
    throw new BadRequestException(
      'The defender must be a different empire from the attacker, or free land.',
    );
  }

  if (
    body.geometryProcessed !== undefined &&
    typeof body.geometryProcessed !== 'boolean'
  ) {
    throw new BadRequestException('geometryProcessed must be a boolean.');
  }
  const geometryProcessed = body.geometryProcessed === true;

  let geometryRevisions: CreateConquestTerritoryRequest['geometryRevisions'];
  if (body.geometryRevisions !== undefined) {
    if (
      !Array.isArray(body.geometryRevisions) ||
      !body.geometryRevisions.every(
        (revision) =>
          isObject(revision) &&
          typeof revision.territoryId === 'string' &&
          revision.territoryId.length > 0 &&
          (revision.geometry === null ||
            (isObject(revision.geometry) &&
              (revision.geometry.type === 'Polygon' ||
                revision.geometry.type === 'MultiPolygon'))),
      )
    ) {
      throw new BadRequestException(
        'geometryRevisions must contain valid territory geometry updates.',
      );
    }
    const seenTerritories = new Set<string>();
    geometryRevisions = body.geometryRevisions.map((revision) => {
      const territoryId = (revision as Record<string, unknown>)
        .territoryId as string;
      if (seenTerritories.has(territoryId)) {
        throw new BadRequestException(
          'A territory can only have one geometry revision per event.',
        );
      }
      seenTerritories.add(territoryId);
      const rawGeometry = (revision as Record<string, unknown>).geometry;
      return {
        territoryId,
        geometry:
          rawGeometry === null
            ? null
            : parseGeometry(rawGeometry, false, !geometryProcessed),
      };
    });
  }

  let siege: CreateConquestTerritoryRequest['siege'] = null;
  if (body.siege !== undefined && body.siege !== null) {
    const castle =
      isObject(body.siege) && typeof body.siege.castleId === 'string'
        ? findCastle(body.siege.castleId)
        : undefined;
    if (!castle) {
      throw new BadRequestException('siege must reference a known castle.');
    }
    const raw = body.siege as Record<string, unknown>;
    const outcome = raw.outcome ?? 'FALLEN';
    if (
      outcome !== 'FALLEN' &&
      outcome !== 'SURRENDERED' &&
      outcome !== 'PEACE'
    ) {
      throw new BadRequestException(
        'A siege that takes land must end in FALLEN, SURRENDERED or PEACE.',
      );
    }
    const bounded = (
      value: unknown,
      field: string,
      max: number,
    ): number | null => {
      if (value === undefined || value === null) return null;
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > max
      ) {
        throw new BadRequestException(`siege.${field} is out of range.`);
      }
      return value;
    };
    const seed = raw.seed === undefined || raw.seed === null ? null : raw.seed;
    if (seed !== null && (typeof seed !== 'string' || seed.length > 64)) {
      throw new BadRequestException('siege.seed must be a short string.');
    }
    siege = {
      castleId: castle.id,
      castleName: castle.name,
      outcome,
      soldiers: bounded(raw.soldiers, 'soldiers', MAX_SIEGE_SOLDIERS * 4),
      cannons: bounded(raw.cannons, 'cannons', MAX_SIEGE_CANNONS * 4),
      weeks: bounded(raw.weeks, 'weeks', 200),
      reinforcements: bounded(raw.reinforcements, 'reinforcements', 50),
      seed,
      scripted: raw.scripted === true,
      decidedInField: raw.decidedInField === true,
    };
  }

  let economyDeltas: CreateConquestTerritoryRequest['economyDeltas'];
  if (body.economyDeltas !== undefined && body.economyDeltas !== null) {
    if (!isObject(body.economyDeltas)) {
      throw new BadRequestException('economyDeltas must be an object.');
    }
    economyDeltas = {};
    for (const [empireId, delta] of Object.entries(body.economyDeltas)) {
      if (!isObject(delta)) {
        throw new BadRequestException(
          'economyDeltas must map empires to numbers.',
        );
      }
      const clean: Partial<EmpireEconomy> = {};
      for (const key of ECONOMY_KEYS) {
        const value = delta[key];
        if (value === undefined) continue;
        if (
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          Math.abs(value) > 1e7
        ) {
          throw new BadRequestException(
            'economyDeltas values must be finite numbers.',
          );
        }
        clean[key] = value;
      }
      economyDeltas[empireId] = clean;
    }
  }

  return {
    name: body.name.trim(),
    ...(economyDeltas ? { economyDeltas } : {}),
    geometry: parseGeometry(body.geometry, true, !geometryProcessed),
    ...(siege ? { siege } : {}),
    geometryProcessed,
    ...(geometryRevisions ? { geometryRevisions } : {}),
    ...(typeof year === 'number' ? { year } : {}),
    defenderEmpireId,
    attackerEmpireId,
    newEmpire,
  };
}
