import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthController } from './health.controller.js';
import { WorldsModule } from './worlds/worlds.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env.local', '../../.env', '.env'],
    }),
    WorldsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
