// Must stay the first import.
import './instrument';
import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { SentryLogger } from './common/sentry-logger';
import { env } from './config/env';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, bufferLogs: true });
  app.useLogger(new SentryLogger());
  app.useBodyParser('json', { limit: '4mb' });
  app.set('trust proxy', 1); // behind Caddy, so rate limits see the real IP
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();
  await app.listen(env.port, '0.0.0.0');
  Logger.log(`Tariq backend on :${env.port}`, 'Bootstrap');
}
bootstrap();
