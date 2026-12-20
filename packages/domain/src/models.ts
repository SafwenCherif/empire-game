export const WORLD_STATUSES = [
  'DRAFT',
  'ACTIVE',
  'COMPLETED',
  'ARCHIVED',
] as const;
export type WorldStatus = (typeof WORLD_STATUSES)[number];

export const EMPIRE_STATUSES = [
  'ACTIVE',
  'DISSOLVED',
  'EXILED',
  'ABSORBED',
] as const;
export type EmpireStatus = (typeof EMPIRE_STATUSES)[number];

export const EVENT_TYPES = [
  'FOUNDING',
  'CONQUEST',
  'LOSS',
  'WAR_DECLARED',
  'WAR_ENDED',
  'TREATY',
  'ALLIANCE',
  'REBELLION',
  'INDEPENDENCE',
  'EMPIRE_SPLIT',
  'EMPIRE_MERGER',
  'EMPIRE_DISSOLUTION',
  'TERRITORY_TRANSFER',
  'CAPITAL_MOVED',
  'CUSTOM',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface World {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  startYear: number;
  currentYear: number;
  endYear: number;
  status: WorldStatus;
}

export interface Empire {
  id: string;
  worldId: string;
  name: string;
  shortName: string | null;
  color: string;
  flagUrl: string | null;
  capitalTerritoryId: string | null;
  /** Where the capital stands (inside the empire's founding lands). */
  capital?: Position | null;
}

export type Position = [longitude: number, latitude: number];

export interface PolygonGeometry {
  type: 'Polygon';
  coordinates: Position[][];
}

export interface MultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: Position[][][];
}

export type TerritoryGeometry = PolygonGeometry | MultiPolygonGeometry;

export interface Territory {
  id: string;
  worldId: string;
  name: string;
  geometry: TerritoryGeometry;
  areaSqKm: number;
}

export interface WorldEvent {
  id: string;
  worldId: string;
  year: number;
  sequence: number;
  type: EventType;
  title: string;
  description: string | null;
  actorEmpireId: string | null;
  targetEmpireId: string | null;
  territoryIds: string[];
  metadata: Record<string, unknown>;
  createdAt: string;
}
