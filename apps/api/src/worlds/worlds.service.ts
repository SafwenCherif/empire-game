import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Injectable,
  Optional,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  SimulationEngine,
  SimulationError,
  type Empire,
  type Territory,
  type TerritoryGeometry,
  type World,
  type WorldEvent,
  type WorldStatus,
} from '@empire/domain';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { DatabaseService } from '../database/database.service.js';
import type { CreateEventRequest } from './event-request.js';
import { LocalDemoService } from './local-demo.service.js';
import type { CreateConquestTerritoryRequest } from './territory-request.js';

interface WorldRow extends QueryResultRow {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  start_year: number;
  current_year: number;
  end_year: number;
  status: string;
}

interface EmpireRow extends QueryResultRow {
  id: string;
  world_id: string;
  name: string;
  short_name: string | null;
  color: string;
  flag_url: string | null;
  capital_territory_id: string | null;
}

interface TerritoryRow extends QueryResultRow {
  id: string;
  world_id: string;
  name: string;
  geometry: unknown;
  area_sq_km: number | string;
}

interface EventRow extends QueryResultRow {
  id: string;
  world_id: string;
  year: number;
  sequence_no: number;
  event_type: string;
  title: string;
  description: string | null;
  actor_empire_id: string | null;
  target_empire_id: string | null;
  territory_ids: string[];
  metadata: unknown;
  created_at: Date | string;
}

interface LoadedWorld {
  world: World;
  empires: Empire[];
  territories: Territory[];
  events: WorldEvent[];
  engine: SimulationEngine;
}

type PgConnection = Pool | PoolClient;

const DEFAULT_DEMO_WORLD_ID = '10000000-0000-4000-8000-000000000001';

function toIsoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function toGeometry(value: unknown, territoryId: string): TerritoryGeometry {
  const geometry =
    typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  if (
    typeof geometry !== 'object' ||
    geometry === null ||
    !('type' in geometry) ||
    (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') ||
    !('coordinates' in geometry)
  ) {
    throw new InternalServerErrorException(
      `Territory ${territoryId} has invalid stored GeoJSON geometry.`,
    );
  }
  return geometry as TerritoryGeometry;
}

function toMetadata(value: unknown, eventId: string): Record<string, unknown> {
  const metadata =
    typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  if (
    typeof metadata !== 'object' ||
    metadata === null ||
    Array.isArray(metadata)
  ) {
    throw new InternalServerErrorException(
      `Event ${eventId} has invalid stored metadata.`,
    );
  }
  return metadata as Record<string, unknown>;
}

@Injectable()
export class WorldsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    @Optional() private readonly localDemo?: LocalDemoService,
  ) {}

  async getWorld(worldId: string, userId: string | null) {
    if (this.localDemo?.isEnabled()) return this.localDemo.getWorld(worldId);
    const loaded = await this.loadWorld(this.database.getPool(), worldId);
    this.assertCanRead(loaded.world, userId);
    return {
      world: loaded.world,
      empires: loaded.empires,
      territories: loaded.territories,
      events: loaded.events,
      state: loaded.engine.getWorldState(loaded.world.currentYear),
    };
  }

  async getState(worldId: string, year: number, userId: string | null) {
    if (this.localDemo?.isEnabled())
      return this.localDemo.getState(worldId, year);
    const loaded = await this.loadWorld(this.database.getPool(), worldId);
    this.assertCanRead(loaded.world, userId);
    try {
      return loaded.engine.getWorldState(year);
    } catch (error) {
      if (error instanceof SimulationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  async getEvents(
    worldId: string,
    year: number | undefined,
    userId: string | null,
  ) {
    if (this.localDemo?.isEnabled())
      return this.localDemo.getEvents(worldId, year);
    const loaded = await this.loadWorld(this.database.getPool(), worldId);
    this.assertCanRead(loaded.world, userId);
    if (year === undefined) return loaded.events;
    try {
      return loaded.engine.getEventsForYear(year);
    } catch (error) {
      if (error instanceof SimulationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  restore(id: string, save: unknown) {
    if (!this.localDemo?.isEnabled()) throw new ForbiddenException();
    return this.localDemo.restore(id, save);
  }

  async resetWorld(worldId: string) {
    if (this.localDemo?.isEnabled()) return this.localDemo.reset(worldId);
    throw new ForbiddenException(
      'Worlds can only be reset in local demo mode.',
    );
  }

  async createEvent(
    worldId: string,
    userId: string | null,
    request: CreateEventRequest,
  ): Promise<WorldEvent> {
    if (this.localDemo?.isEnabled())
      return this.localDemo.createEvent(worldId, request);
    const client = await this.database.getPool().connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN');
      transactionOpen = true;
      const loaded = await this.loadWorld(client, worldId, true);
      this.assertCanWrite(loaded.world, userId);
      this.assertSimulationActive(loaded.world);

      const yearEvents = loaded.events.filter(
        (event) => event.year === loaded.world.currentYear,
      );
      const sequence =
        yearEvents.reduce(
          (maximum, event) => Math.max(maximum, event.sequence),
          0,
        ) + 1;
      const event: WorldEvent = {
        id: randomUUID(),
        worldId,
        year: loaded.world.currentYear,
        sequence,
        type: request.type,
        title: request.title.trim(),
        description: request.description,
        actorEmpireId: request.actorEmpireId,
        targetEmpireId: request.targetEmpireId,
        territoryIds: [...request.territoryIds],
        metadata: structuredClone(request.metadata),
        createdAt: new Date().toISOString(),
      };

      try {
        loaded.engine.validateEventForAppend(event);
      } catch (error) {
        if (error instanceof SimulationError) {
          throw new BadRequestException(error.message);
        }
        throw error;
      }

      const inserted = await client.query<{ created_at: Date | string }>(
        `INSERT INTO events (
           id, world_id, year, sequence_no, event_type, title, description,
           actor_empire_id, target_empire_id, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
         RETURNING created_at`,
        [
          event.id,
          event.worldId,
          event.year,
          event.sequence,
          event.type,
          event.title,
          event.description,
          event.actorEmpireId,
          event.targetEmpireId,
          JSON.stringify(event.metadata),
        ],
      );
      event.createdAt = toIsoString(inserted.rows[0]!.created_at);

      for (const territoryId of event.territoryIds) {
        await client.query(
          `INSERT INTO event_territories (world_id, event_id, territory_id)
           VALUES ($1, $2, $3)`,
          [worldId, event.id, territoryId],
        );
      }

      await client.query('COMMIT');
      transactionOpen = false;
      return event;
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original event-validation or database error.
        }
      }
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof InternalServerErrorException ||
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? error.code
          : undefined;
      if (code === '23505') {
        throw new ConflictException(
          'An event with this year and sequence already exists.',
        );
      }
      if (code === '23503') {
        throw new BadRequestException(
          'An event references an empire or territory outside this world.',
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  createConquestTerritory(
    worldId: string,
    request: CreateConquestTerritoryRequest,
  ) {
    if (this.localDemo?.isEnabled()) {
      return this.localDemo.createConquestTerritory(worldId, request);
    }
    throw new ForbiddenException(
      'Drawing and conquering new territory is currently available in local demo mode only.',
    );
  }

  async advanceYear(worldId: string, userId: string | null) {
    if (this.localDemo?.isEnabled()) return this.localDemo.advanceYear(worldId);
    const client = await this.database.getPool().connect();
    let transactionOpen = false;
    try {
      await client.query('BEGIN');
      transactionOpen = true;
      const loaded = await this.loadWorld(client, worldId, true);
      this.assertCanWrite(loaded.world, userId);
      this.assertSimulationActive(loaded.world);
      if (loaded.world.currentYear >= loaded.world.endYear) {
        throw new BadRequestException(
          'The world is already at its ending year.',
        );
      }

      const nextYear = loaded.world.currentYear + 1;
      await client.query(
        `UPDATE worlds
                 SET current_year = $2,
                     status = CASE WHEN $2 = end_year THEN 'COMPLETED' ELSE status END,
                     updated_at = now()
                 WHERE id = $1`,
        [worldId, nextYear],
      );
      await client.query('COMMIT');
      transactionOpen = false;
      return {
        year: nextYear,
        state: loaded.engine.getWorldState(nextYear),
      };
    } catch (error) {
      if (transactionOpen) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve the original validation or database error.
        }
      }
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof InternalServerErrorException ||
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async loadWorld(
    connection: PgConnection,
    worldId: string,
    lock = false,
  ): Promise<LoadedWorld> {
    const worldResult = await connection.query<WorldRow>(
      `SELECT id, owner_id, name, description, start_year, current_year, end_year, status
       FROM worlds WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
      [worldId],
    );
    const row = worldResult.rows[0];
    if (!row) throw new NotFoundException(`World ${worldId} was not found.`);

    const world: World = {
      id: row.id,
      ownerId: row.owner_id,
      name: row.name,
      description: row.description,
      startYear: row.start_year,
      currentYear: row.current_year,
      endYear: row.end_year,
      status: row.status as WorldStatus,
    };

    const [empireResult, territoryResult, eventResult] = await Promise.all([
      connection.query<EmpireRow>(
        `SELECT id, world_id, name, short_name, color, flag_url, capital_territory_id
         FROM empires WHERE world_id = $1 ORDER BY id`,
        [worldId],
      ),
      connection.query<TerritoryRow>(
        `SELECT id, world_id, name, ST_AsGeoJSON(geom)::jsonb AS geometry,
                ST_Area(geom::geography) / 1000000.0 AS area_sq_km
         FROM territories WHERE world_id = $1 ORDER BY id`,
        [worldId],
      ),
      connection.query<EventRow>(
        `SELECT e.id, e.world_id, e.year, e.sequence_no, e.event_type,
                e.title, e.description, e.actor_empire_id, e.target_empire_id,
                e.metadata, e.created_at,
                COALESCE(
                  array_agg(et.territory_id::text ORDER BY et.territory_id::text)
                    FILTER (WHERE et.territory_id IS NOT NULL),
                  ARRAY[]::text[]
                ) AS territory_ids
         FROM events e
         LEFT JOIN event_territories et
           ON et.event_id = e.id AND et.world_id = e.world_id
         WHERE e.world_id = $1
         GROUP BY e.id
         ORDER BY e.year, e.sequence_no`,
        [worldId],
      ),
    ]);

    const empires: Empire[] = empireResult.rows.map((empire) => ({
      id: empire.id,
      worldId: empire.world_id,
      name: empire.name,
      shortName: empire.short_name,
      color: empire.color,
      flagUrl: empire.flag_url,
      capitalTerritoryId: empire.capital_territory_id,
    }));
    const territories: Territory[] = territoryResult.rows.map((territory) => ({
      id: territory.id,
      worldId: territory.world_id,
      name: territory.name,
      geometry: toGeometry(territory.geometry, territory.id),
      areaSqKm: Number(territory.area_sq_km),
    }));
    const events: WorldEvent[] = eventResult.rows.map((event) => ({
      id: event.id,
      worldId: event.world_id,
      year: event.year,
      sequence: event.sequence_no,
      type: event.event_type as WorldEvent['type'],
      title: event.title,
      description: event.description,
      actorEmpireId: event.actor_empire_id,
      targetEmpireId: event.target_empire_id,
      territoryIds: event.territory_ids,
      metadata: toMetadata(event.metadata, event.id),
      createdAt: toIsoString(event.created_at),
    }));

    let engine: SimulationEngine;
    try {
      engine = new SimulationEngine({ world, empires, territories, events });
    } catch (error) {
      if (error instanceof SimulationError) {
        throw new InternalServerErrorException(
          'The stored event history is invalid and cannot be reconstructed.',
        );
      }
      throw error;
    }

    return { world, empires, territories, events, engine };
  }

  private assertSimulationActive(world: World): void {
    if (world.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Only active worlds can advance or accept new events.',
      );
    }
  }

  private assertCanRead(world: World, userId: string | null): void {
    if (userId === world.ownerId || world.id === this.demoWorldId()) return;
    throw new ForbiddenException('You do not have access to this world.');
  }

  private assertCanWrite(world: World, userId: string | null): void {
    if (userId === world.ownerId) return;
    const demoWritesEnabled =
      world.id === this.demoWorldId() &&
      this.config.get<string>('ENABLE_DEMO_WRITES') === 'true' &&
      this.config.get<string>('NODE_ENV') !== 'production';
    if (demoWritesEnabled) return;
    throw new ForbiddenException(
      'Only the world owner may change its history.',
    );
  }

  private demoWorldId(): string {
    return this.config.get<string>('DEMO_WORLD_ID') ?? DEFAULT_DEMO_WORLD_ID;
  }
}
