import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

async function bootstrap(): Promise<void> {
  const app =
    await NestFactory.create<
      import('@nestjs/platform-express').NestExpressApplication
    >(AppModule);
  if (process.env.LOCAL_DEMO_MODE === 'true')
    app.useBodyParser('json', { limit: '16mb' });
  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({ origin: allowedOrigins });
  const port = Number(process.env.API_PORT ?? 3000);
  const host = process.env.API_HOST ?? '127.0.0.1';
  await app.listen(port, host);
}

void bootstrap();
