import { EVENT_TYPES } from '@empire/domain';
import type {
  Empire,
  EmpireEconomy,
  EventType,
  Territory,
  TerritoryGeometry,
  World,
  WorldEvent,
} from '@empire/domain';
import type { WorldState } from '@empire/domain';

export interface WorldSnapshot {
  world: World;
  empires: Empire[];
  territories: Territory[];
  events: WorldEvent[];
  state: WorldState;
}

export type CreateWorldEventInput = Pick<
  WorldEvent,
  | 'type'
  | 'title'
  | 'description'
  | 'actorEmpireId'
  | 'targetEmpireId'
  | 'territoryIds'
  | 'metadata'
> & { year?: number };

export interface CreateConquestTerritoryInput {
  name: string;
  geometry: TerritoryGeometry;
  geometryProcessed: boolean;
  geometryRevisions?: {
    territoryId: string;
    geometry: TerritoryGeometry | null;
  }[];
  year: number;
  /** The empire currently holding the drawn land, or null for free land. */
  defenderEmpireId: string | null;
  attackerEmpireId: string | null;
  newEmpire?: { name: string; color: string };
  /** Set when the land is taken by capturing a castle. */
  siege?: {
    castleId: string;
    outcome: 'FALLEN' | 'SURRENDERED' | 'PEACE';
    soldiers: number;
    cannons: number;
    weeks: number;
    reinforcements: number;
    seed: string;
    scripted: boolean;
    decidedInField?: boolean;
  };
  /** What the campaign cost each empire (applied to their economies). */
  economyDeltas?: Record<string, Partial<EmpireEconomy>>;
}

export interface CreateConquestTerritoryResult {
  territory: Territory;
  empire: Empire | null;
  events: WorldEvent[];
}

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:3000'
).replace(/\/$/, '');

export const DEMO_WORLD_ID =
  import.meta.env.VITE_DEMO_WORLD_ID ?? '10000000-0000-4000-8000-000000000001';

/** Local demo worlds start blank on every page load unless this is 'false'. */
export const FRESH_START = import.meta.env.VITE_FRESH_START !== 'false';

export const IS_LOCAL_DEMO_MODE =
  import.meta.env.VITE_LOCAL_DEMO_MODE === 'true';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWorldSnapshot(value: unknown): value is WorldSnapshot {
  if (!isObject(value) || !isObject(value.world) || !isObject(value.state)) {
    return false;
  }
  return (
    typeof value.world.id === 'string' &&
    typeof value.world.name === 'string' &&
    Number.isInteger(value.world.currentYear) &&
    value.state.worldId === value.world.id &&
    Array.isArray(value.empires) &&
    Array.isArray(value.territories) &&
    Array.isArray(value.events)
  );
}

function isWorldEvent(value: unknown): value is WorldEvent {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.worldId === 'string' &&
    typeof value.year === 'number' &&
    Number.isSafeInteger(value.year) &&
    typeof value.sequence === 'number' &&
    Number.isSafeInteger(value.sequence) &&
    typeof value.type === 'string' &&
    EVENT_TYPES.includes(value.type as EventType) &&
    typeof value.title === 'string' &&
    (value.description === null || typeof value.description === 'string') &&
    (value.actorEmpireId === null || typeof value.actorEmpireId === 'string') &&
    (value.targetEmpireId === null ||
      typeof value.targetEmpireId === 'string') &&
    Array.isArray(value.territoryIds) &&
    value.territoryIds.every((id) => typeof id === 'string') &&
    isObject(value.metadata) &&
    typeof value.createdAt === 'string'
  );
}

function responseMessage(value: unknown): string | null {
  if (!isObject(value) || typeof value.message !== 'string') return null;
  return value.message;
}

export async function appendWorldEvent(
  worldId: string,
  event: CreateWorldEventInput,
): Promise<WorldEvent> {
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/worlds/${encodeURIComponent(worldId)}/events`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(event),
      },
    );
  } catch {
    throw new Error(
      `Could not reach the API at ${API_BASE_URL}. Check that the API is running and its CORS configuration allows this web origin.`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(
      `The API returned an unreadable response (${response.status}).`,
    );
  }

  if (!response.ok) {
    throw new Error(
      responseMessage(body) ??
        `The event could not be recorded (${response.status}).`,
    );
  }
  if (!isWorldEvent(body) || body.worldId !== worldId) {
    throw new Error('The API returned an event with an unexpected shape.');
  }
  return body;
}

export async function createConquestTerritory(
  worldId: string,
  input: CreateConquestTerritoryInput,
): Promise<CreateConquestTerritoryResult> {
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/worlds/${encodeURIComponent(worldId)}/territories/conquest`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      },
    );
  } catch {
    throw new Error(
      `Could not reach the API at ${API_BASE_URL}. Check that the API is running and its CORS configuration allows this web origin.`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(
      `The API returned an unreadable response (${response.status}).`,
    );
  }

  if (!response.ok) {
    throw new Error(
      responseMessage(body) ??
        `The territory could not be created (${response.status}).`,
    );
  }
  if (
    !isObject(body) ||
    !isObject(body.territory) ||
    typeof body.territory.id !== 'string' ||
    !(body.empire === null || isObject(body.empire)) ||
    !Array.isArray(body.events) ||
    !body.events.every(isWorldEvent)
  ) {
    throw new Error('The API returned a territory with an unexpected shape.');
  }

  return body as unknown as CreateConquestTerritoryResult;
}

export async function fetchWorldSnapshot(
  worldId: string,
  signal?: AbortSignal,
): Promise<WorldSnapshot> {
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/worlds/${encodeURIComponent(worldId)}`,
      {
        signal,
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      },
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError')
      throw error;
    throw new Error(
      `Could not reach the API at ${API_BASE_URL}. Check that the API is running and its CORS configuration allows this web origin.`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(
      `The API returned an unreadable response (${response.status}).`,
    );
  }

  if (!response.ok) {
    throw new Error(
      responseMessage(body) ??
        `The API request failed with status ${response.status}.`,
    );
  }
  if (!isWorldSnapshot(body)) {
    throw new Error(
      'The API returned a world payload with an unexpected shape.',
    );
  }
  return body;
}

/** Wipes the local demo world: no empires, territories or events remain. */
export async function resetWorld(worldId: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/worlds/${encodeURIComponent(worldId)}/reset`,
      { method: 'POST', headers: { Accept: 'application/json' } },
    );
  } catch {
    throw new Error(
      `Could not reach the API at ${API_BASE_URL}. Check that the API is running.`,
    );
  }
  if (!response.ok) {
    throw new Error(`The world could not be reset (${response.status}).`);
  }
}

/** Replaces the local demo world with a saved one. */
export async function restoreWorld(
  worldId: string,
  saved: string,
): Promise<WorldSnapshot> {
  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}/worlds/${encodeURIComponent(worldId)}/restore`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: saved,
      },
    );
  } catch {
    throw new Error(
      `Could not reach the API at ${API_BASE_URL}. Check that the API is running.`,
    );
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !isWorldSnapshot(body)) {
    throw new Error(
      responseMessage(body) ?? 'The saved world was rejected by the API.',
    );
  }
  return body;
}
