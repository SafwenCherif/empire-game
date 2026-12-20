import { BadRequestException } from '@nestjs/common';
import { EVENT_TYPES, type EventType } from '@empire/domain';

export interface CreateEventRequest {
  type: EventType;
  title: string;
  description: string | null;
  actorEmpireId: string | null;
  targetEmpireId: string | null;
  territoryIds: string[];
  metadata: Record<string, unknown>;
  /** Optional year for the event; defaults to the world's current year. */
  year?: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalId(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length === 0) {
    throw new BadRequestException(`${field} must be a non-empty ID or null.`);
  }
  return value;
}

export function parseCreateEventRequest(body: unknown): CreateEventRequest {
  if (!isObject(body)) {
    throw new BadRequestException('Event body must be a JSON object.');
  }

  if (
    typeof body.type !== 'string' ||
    !EVENT_TYPES.includes(body.type as EventType)
  ) {
    throw new BadRequestException('Event type is not supported.');
  }
  if (typeof body.title !== 'string' || body.title.trim().length === 0) {
    throw new BadRequestException('Event title must not be empty.');
  }
  if (
    body.description !== undefined &&
    body.description !== null &&
    typeof body.description !== 'string'
  ) {
    throw new BadRequestException(
      'Event description must be a string or null.',
    );
  }

  const territoryIds = body.territoryIds ?? [];
  if (
    !Array.isArray(territoryIds) ||
    !territoryIds.every(
      (territoryId) =>
        typeof territoryId === 'string' && territoryId.length > 0,
    )
  ) {
    throw new BadRequestException(
      'territoryIds must be an array of non-empty IDs.',
    );
  }

  const metadata = body.metadata ?? {};
  if (!isObject(metadata)) {
    throw new BadRequestException('Event metadata must be a JSON object.');
  }

  if (
    body.year !== undefined &&
    (typeof body.year !== 'number' || !Number.isSafeInteger(body.year))
  ) {
    throw new BadRequestException('year must be a safe integer year.');
  }

  return {
    ...(typeof body.year === 'number' ? { year: body.year } : {}),
    type: body.type as EventType,
    title: body.title,
    description: typeof body.description === 'string' ? body.description : null,
    actorEmpireId: optionalId(body.actorEmpireId, 'actorEmpireId'),
    targetEmpireId: optionalId(body.targetEmpireId, 'targetEmpireId'),
    territoryIds: territoryIds as string[],
    metadata,
  };
}
