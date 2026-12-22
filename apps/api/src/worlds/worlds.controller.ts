import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard.js';
import { parseCreateEventRequest } from './event-request.js';
import { parseCreateConquestTerritoryRequest } from './territory-request.js';
import { WorldsService } from './worlds.service.js';

function parseYear(value: string, label: string): number {
  if (!/^-?\d+$/.test(value)) {
    throw new BadRequestException(`${label} must be an integer year.`);
  }
  const year = Number(value);
  if (!Number.isSafeInteger(year)) {
    throw new BadRequestException(`${label} must be a safe integer year.`);
  }
  return year;
}

@Controller('worlds')
@UseGuards(SupabaseAuthGuard)
export class WorldsController {
  constructor(private readonly worlds: WorldsService) {}

  @Post(':worldId/restore')
  restore(@Param('worldId') id: string, @Body() save: unknown) {
    return this.worlds.restore(id, save);
  }

  @Get(':worldId')
  getWorld(
    @Param('worldId') worldId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.worlds.getWorld(worldId, request.userId);
  }

  @Get(':worldId/state/:year')
  getState(
    @Param('worldId') worldId: string,
    @Param('year') rawYear: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.worlds.getState(
      worldId,
      parseYear(rawYear, 'year'),
      request.userId,
    );
  }

  @Get(':worldId/events')
  getEvents(
    @Param('worldId') worldId: string,
    @Query('year') rawYear: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    const year = rawYear === undefined ? undefined : parseYear(rawYear, 'year');
    return this.worlds.getEvents(worldId, year, request.userId);
  }

  @Post(':worldId/events')
  createEvent(
    @Param('worldId') worldId: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.worlds.createEvent(
      worldId,
      request.userId,
      parseCreateEventRequest(body),
    );
  }

  @Post(':worldId/territories/conquest')
  createConquestTerritory(
    @Param('worldId') worldId: string,
    @Body() body: unknown,
  ) {
    return this.worlds.createConquestTerritory(
      worldId,
      parseCreateConquestTerritoryRequest(body),
    );
  }

  @Post(':worldId/reset')
  resetWorld(@Param('worldId') worldId: string) {
    return this.worlds.resetWorld(worldId);
  }

  @Post(':worldId/advance')
  advanceYear(
    @Param('worldId') worldId: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.worlds.advanceYear(worldId, request.userId);
  }
}
