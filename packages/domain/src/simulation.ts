import type {
  Empire,
  Territory,
  TerritoryGeometry,
  World,
  WorldEvent,
} from './models.js';

export interface EmpireStatistics {
  territoryCount: number;
  areaSqKm: number;
  conquests: number;
  losses: number;
  foundedYear: number | null;
  dissolvedYear: number | null;
}

export interface WorldState {
  worldId: string;
  year: number;
  ownership: Readonly<Record<string, string | null>>;
  activeEmpireIds: readonly string[];
  capitalTerritoryByEmpire: Readonly<Record<string, string | null>>;
  empireStatistics: Readonly<Record<string, EmpireStatistics>>;
}

export interface ReplayFrame {
  year: number;
  state: WorldState;
  events: readonly WorldEvent[];
}

export interface ReplayResult {
  startYear: number;
  endYear: number;
  frames: readonly ReplayFrame[];
  stoppedAtEventId: string | null;
}

export interface TerritoryHistoryEntry {
  year: number;
  eventId: string;
  eventType: WorldEvent['type'];
  eventTitle: string;
  ownerEmpireId: string | null;
  ownerEmpireName: string | null;
}

export interface EmpireHistoryPoint extends EmpireStatistics {
  year: number;
}

export interface WorldSimulationInput {
  world: World;
  empires: readonly Empire[];
  territories: readonly Territory[];
  events: readonly WorldEvent[];
}

export class SimulationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SimulationError';
  }
}

interface MutableState {
  year: number;
  ownership: Record<string, string | null>;
  activeEmpireIds: Set<string>;
  capitalTerritoryByEmpire: Record<string, string | null>;
  conquests: Record<string, number>;
  losses: Record<string, number>;
  foundedYears: Record<string, number | null>;
  dissolvedYears: Record<string, number | null>;
}

function geometryAreaSqKm(geometry: TerritoryGeometry): number {
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const radians = Math.PI / 180;
  let area = 0;
  for (const rings of polygons) {
    for (let ringIndex = 0; ringIndex < rings.length; ringIndex += 1) {
      const ring = rings[ringIndex]!;
      let ringArea = 0;
      for (let index = 0; index < ring.length - 1; index += 1) {
        const current = ring[index]!;
        const next = ring[index + 1]!;
        ringArea +=
          (next[0] - current[0]) *
          radians *
          (2 + Math.sin(current[1] * radians) + Math.sin(next[1] * radians));
      }
      const squareKm = Math.abs((ringArea * 6371.0088 ** 2) / 2);
      area += ringIndex === 0 ? squareKm : -squareKm;
    }
  }
  return Math.max(0, area);
}

const MAX_REPLAY_YEARS = 100_000;
const compareIds = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

export class SimulationEngine {
  private readonly world: World;
  private readonly empires: ReadonlyMap<string, Empire>;
  private readonly territories: ReadonlyMap<string, Territory>;
  private readonly events: readonly WorldEvent[];

  constructor(input: WorldSimulationInput) {
    this.world = structuredClone(input.world);
    this.empires = this.indexEntities(input.empires, 'empire');
    this.territories = this.indexEntities(input.territories, 'territory');
    this.events = this.orderAndValidateEvents(input.events);
    this.validateWorldDefinition();
    this.validateEventStream();
  }

  initializeWorld(): WorldState {
    return this.getWorldState(this.world.startYear);
  }

  getWorldState(year: number): WorldState {
    this.assertYearInWorld(year);
    const state = this.emptyState();

    for (const event of this.events) {
      if (event.year > year) break;
      this.applyEventToState(state, event);
    }

    state.year = year;
    return this.toWorldState(state);
  }

  getTerritoriesForYear(year: number): Territory[] {
    this.assertYearInWorld(year);
    const creationYearByTerritory = new Map<string, number>();
    for (const event of this.events) {
      if (event.metadata.drawnTerritory !== true) continue;
      for (const territoryId of event.territoryIds) {
        if (!creationYearByTerritory.has(territoryId)) {
          creationYearByTerritory.set(territoryId, event.year);
        }
      }
    }
    const geometryRevisions = this.territoryGeometriesAt(year);
    return [...this.territories.values()]
      .filter(
        (territory) =>
          !creationYearByTerritory.has(territory.id) ||
          creationYearByTerritory.get(territory.id)! <= year,
      )
      .map((territory) => {
        if (!geometryRevisions.has(territory.id))
          return structuredClone(territory);
        const geometry = geometryRevisions.get(territory.id)!;
        return {
          ...structuredClone(territory),
          geometry: geometry ?? { type: 'Polygon', coordinates: [] },
          areaSqKm: this.territoryAreaForGeometry(territory, geometry),
        };
      });
  }

  applyEvent(state: WorldState, event: WorldEvent): WorldState {
    if (state.worldId !== this.world.id) {
      throw new SimulationError('World state belongs to a different world.');
    }

    const mutable = this.fromWorldState(state);
    this.validateEventShape(event);
    this.applyEventToState(mutable, event);
    return this.toWorldState(mutable);
  }

  validateEventForAppend(event: WorldEvent): void {
    if (event.year !== this.world.currentYear) {
      throw new SimulationError(
        'New events must occur at the world current year.',
      );
    }

    if (this.events.some((existing) => existing.id === event.id)) {
      throw new SimulationError(
        `Event ${event.id} already exists in this world.`,
      );
    }

    const laterEvent = this.events.find(
      (existing) => existing.year > this.world.currentYear,
    );
    if (laterEvent) {
      throw new SimulationError(
        'Cannot append to this year while later historical events exist; rebuild history first.',
      );
    }

    const currentYearEvents = this.events.filter(
      (existing) => existing.year === this.world.currentYear,
    );
    const nextSequence =
      currentYearEvents.reduce(
        (maximum, existing) => Math.max(maximum, existing.sequence),
        0,
      ) + 1;
    if (event.sequence !== nextSequence) {
      throw new SimulationError(
        `The next event sequence for this year is ${nextSequence}.`,
      );
    }

    const state = this.getWorldState(this.world.currentYear);
    this.applyEvent(state, event);
  }

  getEventsForYear(year: number): readonly WorldEvent[] {
    this.assertYearInWorld(year);
    return structuredClone(this.events.filter((event) => event.year === year));
  }

  replay(
    startYear: number,
    endYear: number,
    untilEventId?: string,
  ): ReplayResult {
    this.assertYearInWorld(startYear);
    this.assertYearInWorld(endYear);
    if (startYear > endYear) {
      throw new SimulationError(
        'Replay start year must be earlier than or equal to its end year.',
      );
    }
    if (endYear - startYear + 1 > MAX_REPLAY_YEARS) {
      throw new SimulationError(
        `Replay ranges cannot exceed ${MAX_REPLAY_YEARS} years.`,
      );
    }

    const stopEvent = untilEventId
      ? this.events.find((event) => event.id === untilEventId)
      : undefined;
    if (untilEventId && !stopEvent) {
      throw new SimulationError(
        `Event ${untilEventId} was not found in this world.`,
      );
    }
    if (stopEvent && (stopEvent.year < startYear || stopEvent.year > endYear)) {
      throw new SimulationError(
        'The selected event is outside the replay range.',
      );
    }

    const state =
      startYear === this.world.startYear
        ? this.emptyState()
        : this.toMutableState(this.getWorldState(startYear - 1));
    const frames: ReplayFrame[] = [];
    let eventIndex = this.events.findIndex((event) => event.year >= startYear);
    if (eventIndex < 0) eventIndex = this.events.length;
    let stoppedAtEventId: string | null = null;

    for (let year = startYear; year <= endYear; year += 1) {
      const yearEvents: WorldEvent[] = [];
      while (
        eventIndex < this.events.length &&
        this.events[eventIndex]!.year === year
      ) {
        const event = this.events[eventIndex]!;
        this.applyEventToState(state, event);
        yearEvents.push(event);
        eventIndex += 1;
        if (event.id === untilEventId) {
          stoppedAtEventId = event.id;
          break;
        }
      }
      state.year = year;
      frames.push({
        year,
        state: this.toWorldState(state),
        events: structuredClone(yearEvents),
      });
      if (stoppedAtEventId) break;
    }

    return {
      startYear,
      endYear: frames.at(-1)?.year ?? startYear,
      frames,
      stoppedAtEventId,
    };
  }

  replayUntilTerritoryConquest(
    territoryId: string,
    empireId?: string,
  ): ReplayResult {
    this.requireTerritory(territoryId);
    const conquest = this.events.find(
      (event) =>
        event.type === 'CONQUEST' &&
        event.territoryIds.includes(territoryId) &&
        (empireId === undefined || event.actorEmpireId === empireId),
    );
    if (!conquest) {
      throw new SimulationError(
        `No conquest event was found for territory ${territoryId}.`,
      );
    }

    return this.replay(this.world.startYear, conquest.year, conquest.id);
  }

  getTerritoryHistory(territoryId: string): readonly TerritoryHistoryEntry[] {
    this.requireTerritory(territoryId);
    const state = this.emptyState();
    const history: TerritoryHistoryEntry[] = [];

    for (const event of this.events) {
      const previousOwner = state.ownership[territoryId] ?? null;
      this.applyEventToState(state, event);
      const currentOwner = state.ownership[territoryId] ?? null;
      if (currentOwner !== previousOwner) {
        const owner = currentOwner ? this.empires.get(currentOwner) : undefined;
        history.push({
          year: event.year,
          eventId: event.id,
          eventType: event.type,
          eventTitle: event.title,
          ownerEmpireId: currentOwner,
          ownerEmpireName: owner?.name ?? null,
        });
      }
    }

    return history;
  }

  getEmpireHistory(
    empireId: string,
    startYear = this.world.startYear,
    endYear = this.world.endYear,
  ): readonly EmpireHistoryPoint[] {
    this.requireEmpire(empireId);
    this.assertYearInWorld(startYear);
    this.assertYearInWorld(endYear);
    if (startYear > endYear) {
      throw new SimulationError(
        'History start year must be earlier than or equal to its end year.',
      );
    }

    const years = new Set<number>([startYear, endYear]);
    for (const event of this.events) {
      if (event.year >= startYear && event.year <= endYear)
        years.add(event.year);
    }

    return [...years]
      .sort((left, right) => left - right)
      .map((year) => ({ year, ...this.getEmpireStatistics(empireId, year) }));
  }

  getEmpireStatistics(empireId: string, year: number): EmpireStatistics {
    this.requireEmpire(empireId);
    this.assertYearInWorld(year);
    return this.getWorldState(year).empireStatistics[empireId]!;
  }

  private indexEntities<T extends { id: string }>(
    entities: readonly T[],
    label: string,
  ): ReadonlyMap<string, T> {
    const indexed = new Map<string, T>();
    for (const entity of entities) {
      if (indexed.has(entity.id)) {
        throw new SimulationError(`Duplicate ${label} ID ${entity.id}.`);
      }
      indexed.set(entity.id, structuredClone(entity));
    }
    return indexed;
  }

  private validateWorldDefinition(): void {
    const { world } = this;
    if (
      !Number.isInteger(world.startYear) ||
      !Number.isInteger(world.currentYear) ||
      !Number.isInteger(world.endYear)
    ) {
      throw new SimulationError('World years must be integers.');
    }
    if (
      world.startYear > world.currentYear ||
      world.currentYear > world.endYear
    ) {
      throw new SimulationError(
        'World years must satisfy startYear <= currentYear <= endYear.',
      );
    }

    for (const empire of this.empires.values()) {
      if (empire.worldId !== world.id) {
        throw new SimulationError(
          `Empire ${empire.id} belongs to a different world.`,
        );
      }
      if (empire.capitalTerritoryId)
        this.requireTerritory(empire.capitalTerritoryId);
    }
    for (const territory of this.territories.values()) {
      if (territory.worldId !== world.id) {
        throw new SimulationError(
          `Territory ${territory.id} belongs to a different world.`,
        );
      }
      if (!Number.isFinite(territory.areaSqKm) || territory.areaSqKm < 0) {
        throw new SimulationError(
          `Territory ${territory.id} has an invalid area.`,
        );
      }
    }
  }

  private orderAndValidateEvents(
    events: readonly WorldEvent[],
  ): readonly WorldEvent[] {
    const ordered = events
      .map((event) => structuredClone(event))
      .sort(
        (left, right) =>
          left.year - right.year || left.sequence - right.sequence,
      );
    const eventIds = new Set<string>();
    const yearSequences = new Set<string>();

    for (const event of ordered) {
      this.validateEventShape(event);
      if (eventIds.has(event.id)) {
        throw new SimulationError(`Duplicate event ID ${event.id}.`);
      }
      eventIds.add(event.id);
      const sequenceKey = `${event.year}:${event.sequence}`;
      if (yearSequences.has(sequenceKey)) {
        throw new SimulationError(
          `Duplicate event sequence ${event.sequence} in year ${event.year}.`,
        );
      }
      yearSequences.add(sequenceKey);
    }

    return ordered;
  }

  private validateEventShape(event: WorldEvent): void {
    if (event.worldId !== this.world.id) {
      throw new SimulationError(
        `Event ${event.id} belongs to a different world.`,
      );
    }
    if (
      !Number.isInteger(event.year) ||
      !Number.isInteger(event.sequence) ||
      event.sequence < 1
    ) {
      throw new SimulationError(
        `Event ${event.id} has an invalid year or sequence.`,
      );
    }
    this.assertYearInWorld(event.year);
    if (event.title.trim().length === 0) {
      throw new SimulationError(`Event ${event.id} must have a title.`);
    }
    if (new Set(event.territoryIds).size !== event.territoryIds.length) {
      throw new SimulationError(
        `Event ${event.id} contains duplicate territory IDs.`,
      );
    }
    for (const territoryId of event.territoryIds)
      this.requireTerritory(territoryId);
    const geometryRevisions = event.metadata.geometryRevisions;
    if (geometryRevisions !== undefined) {
      if (event.type !== 'CONQUEST' || event.targetEmpireId !== null) {
        throw new SimulationError(
          'Geometry revisions must be part of a drawn free-land conquest.',
        );
      }
      if (!Array.isArray(geometryRevisions)) {
        throw new SimulationError('geometryRevisions must be an array.');
      }
      const revisedTerritoryIds = new Set<string>();
      for (const revision of geometryRevisions) {
        if (
          typeof revision !== 'object' ||
          revision === null ||
          !('territoryId' in revision) ||
          typeof revision.territoryId !== 'string' ||
          !('geometry' in revision) ||
          (revision.geometry !== null &&
            (typeof revision.geometry !== 'object' ||
              revision.geometry === null ||
              !('type' in revision.geometry) ||
              (revision.geometry.type !== 'Polygon' &&
                revision.geometry.type !== 'MultiPolygon') ||
              !('coordinates' in revision.geometry) ||
              !Array.isArray(revision.geometry.coordinates)))
        ) {
          throw new SimulationError(
            'An event has an invalid geometry revision.',
          );
        }
        this.requireTerritory(revision.territoryId);
        if (revisedTerritoryIds.has(revision.territoryId)) {
          throw new SimulationError(
            'An event revises a territory more than once.',
          );
        }
        revisedTerritoryIds.add(revision.territoryId);
      }
    }
    if (event.actorEmpireId) this.requireEmpire(event.actorEmpireId);
    if (event.targetEmpireId) this.requireEmpire(event.targetEmpireId);
  }

  private validateEventStream(): void {
    const state = this.emptyState();
    for (const event of this.events) this.applyEventToState(state, event);
  }

  private emptyState(): MutableState {
    const ownership: Record<string, string | null> = {};
    const activeEmpireIds = new Set<string>();
    const capitalTerritoryByEmpire: Record<string, string | null> = {};
    const conquests: Record<string, number> = {};
    const losses: Record<string, number> = {};
    const foundedYears: Record<string, number | null> = {};
    const dissolvedYears: Record<string, number | null> = {};

    for (const territoryId of [...this.territories.keys()].sort())
      ownership[territoryId] = null;
    for (const empire of [...this.empires.values()].sort((a, b) =>
      compareIds(a.id, b.id),
    )) {
      capitalTerritoryByEmpire[empire.id] = empire.capitalTerritoryId;
      conquests[empire.id] = 0;
      losses[empire.id] = 0;
      foundedYears[empire.id] = null;
      dissolvedYears[empire.id] = null;
    }

    return {
      year: this.world.startYear,
      ownership,
      activeEmpireIds,
      capitalTerritoryByEmpire,
      conquests,
      losses,
      foundedYears,
      dissolvedYears,
    };
  }

  private applyEventToState(state: MutableState, event: WorldEvent): void {
    this.validateEventShape(event);
    if (event.year < state.year) {
      throw new SimulationError(
        `Event ${event.id} is earlier than the current reconstructed state.`,
      );
    }

    const actorId = event.actorEmpireId;
    const targetId = event.targetEmpireId;
    const requireActive = (empireId: string, role: string): void => {
      if (!state.activeEmpireIds.has(empireId)) {
        throw new SimulationError(
          `${role} empire ${empireId} is not active in year ${event.year}.`,
        );
      }
    };
    const requireTerritories = (): void => {
      if (event.territoryIds.length === 0) {
        throw new SimulationError(
          `${event.type} event ${event.id} must affect at least one territory.`,
        );
      }
    };
    const requireOwnedBy = (territoryId: string, empireId: string): void => {
      const ownerId = state.ownership[territoryId] ?? null;
      if (ownerId !== empireId) {
        const territory = this.territories.get(territoryId)!;
        const ownerName = ownerId
          ? this.empires.get(ownerId)!.name
          : 'no empire';
        throw new SimulationError(
          `Territory ${territory.name} is controlled by ${ownerName}, not ${this.empires.get(empireId)!.name}.`,
        );
      }
    };

    switch (event.type) {
      case 'FOUNDING': {
        if (!targetId)
          throw new SimulationError(
            'A founding event must identify the founded empire as its target.',
          );
        if (
          state.activeEmpireIds.has(targetId) ||
          state.foundedYears[targetId] !== null
        ) {
          throw new SimulationError(
            `Empire ${this.empires.get(targetId)!.name} has already been founded.`,
          );
        }
        state.activeEmpireIds.add(targetId);
        state.foundedYears[targetId] = event.year;
        break;
      }
      case 'CONQUEST': {
        if (!actorId) {
          throw new SimulationError(
            'A conquest must identify the conquering empire.',
          );
        }
        requireActive(actorId, 'Attacker');
        requireTerritories();
        if (targetId) {
          // Conquest of an empire-held territory: attacker takes it from the
          // defender, who must currently control it.
          if (actorId === targetId) {
            throw new SimulationError(
              'A conquest requires distinct attacker and defender empires.',
            );
          }
          requireActive(targetId, 'Defender');
          for (const territoryId of event.territoryIds)
            requireOwnedBy(territoryId, targetId);
          state.losses[targetId] = state.losses[targetId]! + 1;
        } else {
          // The newly drawn territory is new land. Any partial enemy holdings
          // it overlaps are reduced by the geometry revisions on this event.
          for (const territoryId of event.territoryIds) {
            if ((state.ownership[territoryId] ?? null) !== null) {
              throw new SimulationError(
                `Territory ${this.territories.get(territoryId)!.name} already has an owner; a free-land conquest must target unowned territory.`,
              );
            }
          }
          const conqueredFrom = event.metadata.conqueredFromEmpireIds;
          if (
            event.metadata.geometryRevisions !== undefined &&
            conqueredFrom === undefined
          ) {
            throw new SimulationError(
              'A drawn border takeover must name the empires that lost land.',
            );
          }
          if (conqueredFrom !== undefined) {
            if (
              !Array.isArray(conqueredFrom) ||
              !conqueredFrom.every((id) => typeof id === 'string')
            ) {
              throw new SimulationError(
                'conqueredFromEmpireIds must be an array of empire IDs.',
              );
            }
            const defenders = new Set(conqueredFrom);
            for (const defenderId of defenders) {
              if (defenderId === actorId) {
                throw new SimulationError(
                  'An empire cannot conquer land from itself.',
                );
              }
              requireActive(defenderId, 'Defender');
              state.losses[defenderId] = state.losses[defenderId]! + 1;
            }
            const revisions = event.metadata.geometryRevisions;
            if (Array.isArray(revisions)) {
              for (const revision of revisions) {
                if (
                  typeof revision !== 'object' ||
                  revision === null ||
                  !('territoryId' in revision) ||
                  typeof revision.territoryId !== 'string'
                ) {
                  continue;
                }
                const ownerId = state.ownership[revision.territoryId] ?? null;
                if (
                  !ownerId ||
                  ownerId === actorId ||
                  !defenders.has(ownerId)
                ) {
                  throw new SimulationError(
                    `Geometry revision for ${revision.territoryId} must reduce land currently held by a named defender.`,
                  );
                }
                if ('geometry' in revision && revision.geometry === null) {
                  state.ownership[revision.territoryId] = null;
                }
              }
            } else if (revisions !== undefined) {
              throw new SimulationError('geometryRevisions must be an array.');
            }
          }
        }
        for (const territoryId of event.territoryIds)
          state.ownership[territoryId] = actorId;
        state.conquests[actorId] = state.conquests[actorId]! + 1;
        break;
      }
      case 'LOSS':
      case 'INDEPENDENCE': {
        if (!actorId || !targetId || actorId === targetId) {
          throw new SimulationError(
            `${event.type} requires distinct source and destination empires.`,
          );
        }
        requireActive(actorId, 'Source');
        requireActive(targetId, 'Destination');
        requireTerritories();
        for (const territoryId of event.territoryIds)
          requireOwnedBy(territoryId, actorId);
        for (const territoryId of event.territoryIds)
          state.ownership[territoryId] = targetId;
        state.losses[actorId] = state.losses[actorId]! + 1;
        break;
      }
      case 'TERRITORY_TRANSFER': {
        const initial = event.metadata.initial === true;
        if (initial) {
          if (
            event.year !== this.world.startYear ||
            actorId !== null ||
            !targetId
          ) {
            throw new SimulationError(
              'Initial ownership must assign a territory to an empire at the world start year.',
            );
          }
          requireActive(targetId, 'Initial owner');
          requireTerritories();
          for (const territoryId of event.territoryIds) {
            if ((state.ownership[territoryId] ?? null) !== null) {
              throw new SimulationError(
                `Territory ${this.territories.get(territoryId)!.name} already has an owner.`,
              );
            }
          }
        } else if (event.metadata.establishesTerritory === true) {
          if (actorId !== null || !targetId) {
            throw new SimulationError(
              'Establishing territory ownership requires a new owner and no source empire.',
            );
          }
          requireActive(targetId, 'Initial owner');
          requireTerritories();
          for (const territoryId of event.territoryIds) {
            if ((state.ownership[territoryId] ?? null) !== null) {
              throw new SimulationError(
                `Territory ${this.territories.get(territoryId)!.name} already has an owner.`,
              );
            }
          }
        } else {
          if (!actorId)
            throw new SimulationError(
              'A territory transfer must identify its current owner.',
            );
          requireActive(actorId, 'Source');
          if (targetId === actorId) {
            throw new SimulationError(
              'Territory already belongs to the destination empire.',
            );
          }
          if (targetId) requireActive(targetId, 'Destination');
          requireTerritories();
          for (const territoryId of event.territoryIds)
            requireOwnedBy(territoryId, actorId);
        }
        for (const territoryId of event.territoryIds)
          state.ownership[territoryId] = targetId;
        break;
      }
      case 'EMPIRE_DISSOLUTION': {
        if (!targetId)
          throw new SimulationError(
            'A dissolution event must identify the empire being dissolved.',
          );
        requireActive(targetId, 'Dissolved');
        state.activeEmpireIds.delete(targetId);
        state.dissolvedYears[targetId] = event.year;
        for (const territoryId of Object.keys(state.ownership)) {
          if (state.ownership[territoryId] === targetId)
            state.ownership[territoryId] = null;
        }
        break;
      }
      case 'EMPIRE_SPLIT':
      case 'EMPIRE_MERGER':
        throw new SimulationError(
          `${event.type} events are not supported by the current simulation engine.`,
        );
      case 'CAPITAL_MOVED': {
        if (!targetId)
          throw new SimulationError(
            'A capital movement must identify its empire.',
          );
        requireActive(targetId, 'Capital');
        const territoryId = event.metadata.territoryId;
        if (typeof territoryId !== 'string') {
          throw new SimulationError(
            'A capital movement must include metadata.territoryId.',
          );
        }
        this.requireTerritory(territoryId);
        requireOwnedBy(territoryId, targetId);
        state.capitalTerritoryByEmpire[targetId] = territoryId;
        break;
      }
      default:
        if (actorId) requireActive(actorId, 'Actor');
        if (targetId) requireActive(targetId, 'Target');
        break;
    }

    state.year = event.year;
  }

  private toWorldState(state: MutableState): WorldState {
    const territoryCount: Record<string, number> = {};
    const areaSqKm: Record<string, number> = {};
    for (const empireId of this.empires.keys()) {
      territoryCount[empireId] = 0;
      areaSqKm[empireId] = 0;
    }
    const geometryRevisions = this.territoryGeometriesAt(state.year);
    for (const [territoryId, ownerId] of Object.entries(state.ownership)) {
      if (!ownerId) continue;
      territoryCount[ownerId] = territoryCount[ownerId]! + 1;
      const territory = this.territories.get(territoryId)!;
      const revisedGeometry = geometryRevisions.get(territoryId);
      areaSqKm[ownerId] =
        areaSqKm[ownerId]! +
        (geometryRevisions.has(territoryId)
          ? this.territoryAreaForGeometry(territory, revisedGeometry!)
          : territory.areaSqKm);
    }

    const empireStatistics: Record<string, EmpireStatistics> = {};
    for (const empire of [...this.empires.values()].sort((a, b) =>
      compareIds(a.id, b.id),
    )) {
      empireStatistics[empire.id] = {
        territoryCount: territoryCount[empire.id]!,
        areaSqKm: areaSqKm[empire.id]!,
        conquests: state.conquests[empire.id]!,
        losses: state.losses[empire.id]!,
        foundedYear: state.foundedYears[empire.id]!,
        dissolvedYear: state.dissolvedYears[empire.id]!,
      };
    }

    return {
      worldId: this.world.id,
      year: state.year,
      ownership: { ...state.ownership },
      activeEmpireIds: [...state.activeEmpireIds].sort(),
      capitalTerritoryByEmpire: { ...state.capitalTerritoryByEmpire },
      empireStatistics,
    };
  }

  private fromWorldState(state: WorldState): MutableState {
    const conquests: Record<string, number> = {};
    const losses: Record<string, number> = {};
    const foundedYears: Record<string, number | null> = {};
    const dissolvedYears: Record<string, number | null> = {};
    for (const [empireId, statistics] of Object.entries(
      state.empireStatistics,
    )) {
      conquests[empireId] = statistics.conquests;
      losses[empireId] = statistics.losses;
      foundedYears[empireId] = statistics.foundedYear;
      dissolvedYears[empireId] = statistics.dissolvedYear;
    }
    return {
      year: state.year,
      ownership: { ...state.ownership },
      activeEmpireIds: new Set(state.activeEmpireIds),
      capitalTerritoryByEmpire: { ...state.capitalTerritoryByEmpire },
      conquests,
      losses,
      foundedYears,
      dissolvedYears,
    };
  }

  private toMutableState(state: WorldState): MutableState {
    return this.fromWorldState(state);
  }

  private territoryAreaForGeometry(
    territory: Territory,
    geometry: TerritoryGeometry | null,
  ): number {
    if (!geometry) return 0;
    const originalArea = geometryAreaSqKm(territory.geometry);
    if (originalArea <= 0) return geometryAreaSqKm(geometry);
    return territory.areaSqKm * (geometryAreaSqKm(geometry) / originalArea);
  }

  private territoryGeometriesAt(
    year: number,
  ): Map<string, TerritoryGeometry | null> {
    const geometries = new Map<string, TerritoryGeometry | null>();
    for (const event of this.events) {
      if (event.year > year) break;
      const revisions = event.metadata.geometryRevisions;
      if (!Array.isArray(revisions)) continue;
      for (const revision of revisions) {
        if (
          typeof revision !== 'object' ||
          revision === null ||
          !('territoryId' in revision) ||
          typeof revision.territoryId !== 'string' ||
          !('geometry' in revision)
        ) {
          continue;
        }
        const candidate = revision.geometry;
        if (candidate === null) {
          geometries.set(revision.territoryId, null);
        } else if (
          typeof candidate === 'object' &&
          candidate !== null &&
          'type' in candidate &&
          (candidate.type === 'Polygon' || candidate.type === 'MultiPolygon') &&
          'coordinates' in candidate &&
          Array.isArray(candidate.coordinates)
        ) {
          geometries.set(revision.territoryId, candidate as TerritoryGeometry);
        }
      }
    }
    return geometries;
  }

  private requireEmpire(empireId: string): Empire {
    const empire = this.empires.get(empireId);
    if (!empire)
      throw new SimulationError(
        `Empire ${empireId} was not found in this world.`,
      );
    return empire;
  }

  private requireTerritory(territoryId: string): Territory {
    const territory = this.territories.get(territoryId);
    if (!territory)
      throw new SimulationError(
        `Territory ${territoryId} was not found in this world.`,
      );
    return territory;
  }

  private assertYearInWorld(year: number): void {
    if (
      !Number.isInteger(year) ||
      year < this.world.startYear ||
      year > this.world.endYear
    ) {
      throw new SimulationError(
        `Year ${year} is outside the world range ${this.world.startYear}–${this.world.endYear}.`,
      );
    }
  }
}
