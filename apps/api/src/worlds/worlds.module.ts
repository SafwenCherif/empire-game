import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard.js';
import { WorldsController } from './worlds.controller.js';
import { WorldsService } from './worlds.service.js';
import { LocalDemoService } from './local-demo.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [WorldsController],
  providers: [WorldsService, LocalDemoService, SupabaseAuthGuard],
})
export class WorldsModule {}
