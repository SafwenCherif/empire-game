import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EVENT_TYPES,
  randomPointInGeometry,
  SimulationEngine,
  SimulationError,
  type Empire,
  type TerritoryGeometry,
  type Territory,
  type World,
  type WorldEvent,
} from '@empire/domain';
import { randomUUID } from 'node:crypto';
import type { CreateEventRequest } from './event-request.js';
import type { CreateConquestTerritoryRequest } from './territory-request.js';
import { createLocalDemoWorld } from './local-demo-world.js';

const DEFAULT_DEMO_WORLD_ID = '10000000-0000-4000-8000-000000000001';

@Injectable()
export class LocalDemoService {
  private readonly enabled: boolean;
  private world: World;
  private empires: Empire[];
  private territories: Territory[];
  private events: WorldEvent[];
  private engine: SimulationEngine;

  constructor(private readonly config: ConfigService) {
    this.enabled = config.get<string>('LOCAL_DEMO_MODE') === 'true';
    if (this.enabled && config.get<string>('NODE_ENV') === 'production') {
      throw new Error('LOCAL_DEMO_MODE cannot be enabled in production.');
    }

    const input = createLocalDemoWorld();
    this.world = input.world;
    this.empires = [...input.empires];
    this.territories = [...input.territories];
    this.events = [...input.events];
    this.engine = this.createEngine();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Wipes every empire, territory and event: the world starts blank again. */
  reset(worldId: string) {
    this.assertWorld(worldId);
    this.assertWritesEnabled();
    const input = createLocalDemoWorld();
    this.world = input.world;
    this.empires = [...input.empires];
    this.territories = [...input.territories];
    this.events = [...input.events];
    this.engine = this.createEngine();
    return this.getWorld(worldId);
  }

  restore(worldId: string, input: unknown) {
    this.assertWorld(worldId);
    this.assertWritesEnabled();
    try {
      const { format, version, world, empires, territories, events, year } =
        structuredClone(input) as {
          format: string;
          version: number;
          world: World;
          empires: Empire[];
          territories: Territory[];
          events: WorldEvent[];
          year: number;
        };
      const base = createLocalDemoWorld().world;
      const validYear = (y: number) =>
        Number.isSafeInteger(y) &&
        y >= base.startYear &&
        (base.endYear == null || y <= base.endYear);
      if (
        format !== 'empire-timeline' ||
        version !== 1 ||
        world.id !== worldId ||
        !validYear(world.currentYear) ||
        !validYear(year)
      )
        throw Error();
      for (const list of [empires, territories, events]) {
        if (
          !Array.isArray(list) ||
          new Set(list.map((x) => x.id)).size !== list.length ||
          list.some(
            (x) => x.worldId !== worldId || typeof x.id !== 'string' || !x.id,
          )
        )
          throw Error();
      }
      const position = (p: unknown) =>
        Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
      for (const e of empires)
        if (
          typeof e.name !== 'string' ||
          typeof e.color !== 'string' ||
          (e.capital != null && !position(e.capital))
        )
          throw Error();
      for (const t of territories) {
        const g = t.geometry;
        if (
          typeof t.name !== 'string' ||
          !Number.isFinite(t.areaSqKm) ||
          !['Polygon', 'MultiPolygon'].includes(g.type)
        )
          throw Error();
        const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        if (
          !Array.isArray(polygons) ||
          !polygons.length ||
          polygons.some(
            (poly) =>
              !Array.isArray(poly) ||
              !poly.length ||
              poly.some(
                (r) => !Array.isArray(r) || r.length < 4 || !r.every(position),
              ),
          )
        )
          throw Error();
      }
      for (const e of events)
        if (
          !validYear(e.year) ||
          !Number.isSafeInteger(e.sequence) ||
          !EVENT_TYPES.includes(e.type) ||
          typeof e.title !== 'string' ||
          !Array.isArray(e.territoryIds) ||
          !e.metadata ||
          typeof e.metadata !== 'object'
        )
          throw Error();
      const candidate = {
        world: { ...base, currentYear: world.currentYear },
        empires,
        territories,
        events,
      };
      const engine = new SimulationEngine(candidate);
      engine.getWorldState(year);
      const state = engine.getWorldState(world.currentYear);
      Object.assign(this, candidate, { engine });
      return { ...candidate, state };
    } catch {
      throw new BadRequestException(
        'This saved world is damaged or not compatible.',
      );
    }
  }

  getWorld(worldId: string) {
    this.assertWorld(worldId);
    return structuredClone({
      world: this.world,
      empires: this.empires,
      territories: this.territories,
      events: this.events,
      state: this.engine.getWorldState(this.world.currentYear),
    });
  }

  getState(worldId: string, year: number) {
    this.assertWorld(worldId);
    try {
      return this.engine.getWorldState(year);
    } catch (error) {
      if (error instanceof SimulationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  getEvents(worldId: string, year?: number) {
    this.assertWorld(worldId);
    try {
      return structuredClone(
        year === undefined ? this.events : this.engine.getEventsForYear(year),
      );
    } catch (error) {
      if (error instanceof SimulationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  createEvent(worldId: string, request: CreateEventRequest): WorldEvent {
    this.assertWorld(worldId);
    this.assertWritesEnabled();
    this.assertSimulationActive();

    const eventYear = request.year ?? this.world.currentYear;
    if (eventYear < this.world.startYear || eventYear > this.world.endYear) {
      throw new BadRequestException(
        'The event year must be within this world.',
      );
    }
    const yearEvents = this.events.filter((event) => event.year === eventYear);
    const sequence =
      yearEvents.reduce(
        (maximum, event) => Math.max(maximum, event.sequence),
        0,
      ) + 1;
    const event: WorldEvent = {
      id: randomUUID(),
      worldId,
      year: eventYear,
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
      // Events in the current year get the strict append checks. Events for
      // another year (e.g. the timeline year being edited) are validated when
      // the engine is rebuilt below, as drawn-territory conquests are.
      if (eventYear === this.world.currentYear) {
        this.engine.validateEventForAppend(event);
      }
      const nextEvents = [...this.events, event];
      const nextEngine = this.createEngine(nextEvents);
      this.events = nextEvents;
      this.engine = nextEngine;
      return structuredClone(event);
    } catch (error) {
      if (error instanceof SimulationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  createConquestTerritory(
    worldId: string,
    request: CreateConquestTerritoryRequest,
  ) {
    this.assertWorld(worldId);
    this.assertWritesEnabled();
    this.assertSimulationActive();

    const year = request.year ?? this.world.currentYear;
    if (year < this.world.startYear || year > this.world.endYear) {
      throw new BadRequestException(
        'The event year must be within this world.',
      );
    }

    const territoryId = randomUUID();
    const territory: Territory = {
      id: territoryId,
      worldId,
      name: request.name,
      geometry: structuredClone(request.geometry),
      areaSqKm: this.geometryAreaSqKm(request.geometry),
    };
    const newEmpire: Empire | undefined = request.newEmpire
      ? {
          id: randomUUID(),
          worldId,
          name: request.newEmpire.name,
          shortName: request.newEmpire.name,
          color: request.newEmpire.color,
          flagUrl: null,
          capitalTerritoryId: territoryId,
          // The capital stands at a random spot inside the founding lands.
          capital: randomPointInGeometry(request.geometry, territoryId),
        }
      : undefined;
    const attacker =
      newEmpire ??
      this.empires.find((empire) => empire.id === request.attackerEmpireId);
    const defender = request.defenderEmpireId
      ? this.empires.find((empire) => empire.id === request.defenderEmpireId)
      : undefined;
    if (!attacker || (request.defenderEmpireId && !defender)) {
      throw new BadRequestException(
        'The selected empires must belong to this world.',
      );
    }
    const yearState = this.engine.getWorldState(year);
    const geometryRevisions = request.geometryRevisions ?? [];
    const conqueredFromEmpireIds = new Set<string>();
    for (const revision of geometryRevisions) {
      const territory = this.territories.find(
        (candidate) => candidate.id === revision.territoryId,
      );
      const ownerId = yearState.ownership[revision.territoryId] ?? null;
      if (!territory || !ownerId || ownerId === attacker.id) {
        throw new BadRequestException(
          'Only territory currently held by another empire can be reduced by this drawing.',
        );
      }
      conqueredFromEmpireIds.add(ownerId);
    }
    if (newEmpire && defender) {
      throw new BadRequestException(
        'A newly founded empire can only claim free land.',
      );
    }

    const yearEvents = this.events.filter((event) => event.year === year);
    let nextSequence =
      yearEvents.reduce(
        (maximum, event) => Math.max(maximum, event.sequence),
        0,
      ) + 1;
    const createdAt = new Date().toISOString();
    const nextTerritories = [...this.territories, territory];
    const nextEmpires = newEmpire ? [...this.empires, newEmpire] : this.empires;
    const nextEvents: WorldEvent[] = [];

    if (newEmpire) {
      nextEvents.push({
        id: randomUUID(),
        worldId,
        year,
        sequence: nextSequence++,
        type: 'FOUNDING',
        title: `${newEmpire.name} founded`,
        description: `${newEmpire.name} is founded in ${territory.name}.`,
        actorEmpireId: null,
        targetEmpireId: newEmpire.id,
        territoryIds: [],
        metadata: { drawnTerritory: true },
        createdAt,
      });
    }

    if (defender) {
      nextEvents.push({
        id: randomUUID(),
        worldId,
        year,
        sequence: nextSequence++,
        type: 'TERRITORY_TRANSFER',
        title: `${territory.name} established under ${defender.name}`,
        description: `${territory.name} is established under ${defender.name} before the recorded conquest.`,
        actorEmpireId: null,
        targetEmpireId: defender.id,
        territoryIds: [territoryId],
        metadata: { establishesTerritory: true },
        createdAt,
      });
      nextEvents.push({
        id: randomUUID(),
        worldId,
        year,
        sequence: nextSequence++,
        type: 'CONQUEST',
        title: `${attacker.name} conquers ${territory.name}`,
        description: `${territory.name} changes hands after a decisive campaign.`,
        actorEmpireId: attacker.id,
        targetEmpireId: defender.id,
        territoryIds: [territoryId],
        metadata: { result: 'VICTORY', drawnTerritory: true },
        createdAt,
      });
    } else {
      const defeatedNames = [...conqueredFromEmpireIds]
        .map(
          (empireId) =>
            this.empires.find((empire) => empire.id === empireId)?.name,
        )
        .filter((name): name is string => Boolean(name));
      nextEvents.push({
        id: randomUUID(),
        worldId,
        year,
        sequence: nextSequence,
        type: 'CONQUEST',
        title: request.siege
          ? defeatedNames.length > 0
            ? `${attacker.name} takes ${request.siege.castleName} from ${defeatedNames.join(', ')}`
            : `${attacker.name} captures ${request.siege.castleName}`
          : defeatedNames.length > 0
            ? `${attacker.name} conquers ${territory.name} from ${defeatedNames.join(', ')}`
            : `${attacker.name} claims ${territory.name}`,
        description: request.siege
          ? defeatedNames.length > 0
            ? `${request.siege.castleName} ${request.siege.decidedInField ? 'falls after its garrison is beaten in the field' : request.siege.outcome === 'FALLEN' ? 'falls by storm' : request.siege.outcome === 'PEACE' ? 'opens its gates under a white flag' : 'surrenders'} after a siege, and the land around it changes hands from ${defeatedNames.join(', ')}.`
            : `${request.siege.castleName} ${request.siege.outcome === 'FALLEN' ? 'is taken by storm' : request.siege.outcome === 'PEACE' ? 'opens its gates under a white flag' : 'surrenders'} and the surrounding free land comes under ${attacker.name}.`
          : defeatedNames.length > 0
            ? `${territory.name} changes hands after a border campaign against ${defeatedNames.join(', ')}.`
            : `${territory.name} is claimed as free land.`,
        actorEmpireId: attacker.id,
        targetEmpireId: null,
        territoryIds: [territoryId],
        metadata: {
          result: 'VICTORY',
          drawnTerritory: true,
          freeLand: true,
          ...(request.siege
            ? {
                siege: {
                  castleId: request.siege.castleId,
                  castleName: request.siege.castleName,
                  outcome: request.siege.outcome,
                  soldiers: request.siege.soldiers,
                  cannons: request.siege.cannons,
                  weeks: request.siege.weeks,
                  reinforcements: request.siege.reinforcements,
                  seed: request.siege.seed,
                  scripted: request.siege.scripted,
                  decidedInField: request.siege.decidedInField,
                },
              }
            : {}),
          ...(request.economyDeltas
            ? {
                economyDeltas: Object.fromEntries(
                  Object.entries(request.economyDeltas).filter(([empireId]) =>
                    this.empires.some((empire) => empire.id === empireId),
                  ),
                ),
              }
            : {}),
          ...(geometryRevisions.length > 0
            ? {
                geometryRevisions: structuredClone(geometryRevisions),
                conqueredFromEmpireIds: [...conqueredFromEmpireIds],
              }
            : {}),
        },
        createdAt,
      });
    }

    const allEvents = [...this.events, ...nextEvents];
    let nextEngine: SimulationEngine;
    try {
      nextEngine = this.createEngine(allEvents, nextTerritories, nextEmpires);
    } catch (error) {
      if (error instanceof SimulationError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    this.territories.push(territory);
    if (newEmpire) this.empires.push(newEmpire);
    this.events = allEvents;
    this.engine = nextEngine;
    return structuredClone({
      territory,
      empire: newEmpire ?? null,
      events: nextEvents,
    });
  }

  advanceYear(worldId: string) {
    this.assertWorld(worldId);
    this.assertWritesEnabled();
    this.assertSimulationActive();
    if (this.world.currentYear >= this.world.endYear) {
      throw new BadRequestException('The world is already at its ending year.');
    }

    this.world.currentYear += 1;
    if (this.world.currentYear === this.world.endYear) {
      this.world.status = 'COMPLETED';
    }
    this.engine = this.createEngine();
    return {
      year: this.world.currentYear,
      state: this.engine.getWorldState(this.world.currentYear),
    };
  }

  private createEngine(
    events = this.events,
    territories: readonly Territory[] = this.territories,
    empires: readonly Empire[] = this.empires,
  ): SimulationEngine {
    return new SimulationEngine({
      world: this.world,
      empires,
      territories,
      events,
    });
  }

  private geometryAreaSqKm(geometry: TerritoryGeometry): number {
    const polygons =
      geometry.type === 'Polygon'
        ? [geometry.coordinates]
        : geometry.coordinates;
    const radians = Math.PI / 180;
    let totalArea = 0;
    for (const rings of polygons) {
      for (let ringIndex = 0; ringIndex < rings.length; ringIndex += 1) {
        const ring = rings[ringIndex]!;
        let area = 0;
        for (let index = 0; index < ring.length - 1; index += 1) {
          const current = ring[index]!;
          const next = ring[index + 1]!;
          area +=
            (next[0] - current[0]) *
            radians *
            (2 + Math.sin(current[1] * radians) + Math.sin(next[1] * radians));
        }
        totalArea +=
          Math.abs((area * 6371.0088 ** 2) / 2) * (ringIndex === 0 ? 1 : -1);
      }
    }
    return Math.max(0, totalArea);
  }

  private assertWorld(worldId: string): void {
    if (!this.enabled || worldId !== this.demoWorldId()) {
      throw new NotFoundException(`World ${worldId} was not found.`);
    }
  }

  private assertWritesEnabled(): void {
    if (
      this.config.get<string>('LOCAL_DEMO_WRITES') !== 'true' ||
      this.config.get<string>('NODE_ENV') === 'production'
    ) {
      throw new ForbiddenException(
        'Local demo writes are disabled. Set LOCAL_DEMO_WRITES=true for local development.',
      );
    }
  }

  private assertSimulationActive(): void {
    if (this.world.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Only active worlds can advance or accept new events.',
      );
    }
  }

  private demoWorldId(): string {
    return this.config.get<string>('DEMO_WORLD_ID') ?? DEFAULT_DEMO_WORLD_ID;
  }
}
