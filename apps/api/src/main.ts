import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { jwtAccessSecret } from './auth/secrets';

async function bootstrap() {
  // Fail fast on a missing/placeholder JWT secret (see auth/secrets.ts).
  jwtAccessSecret();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Express 5 defaults to a flat query parser: the range filters of the
  // component search (ranges[0][field]=…) need the nested one.
  app.set('query parser', 'extended');

  app.use(helmet());
  // Explicit allow-list only. The browser normally reaches the API through the
  // Next.js same-origin /api proxy, so CORS is only for direct cross-origin
  // clients; never reflect arbitrary origins with credentials.
  const origins = (process.env.WEB_ORIGIN ?? 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({ origin: origins, credentials: true });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  // API docs only when explicitly enabled (dev), never exposed by default.
  if (process.env.ENABLE_SWAGGER === 'true') {
    const config = new DocumentBuilder()
      .setTitle('PartEngine API')
      .setDescription('Enterprise WMS for electronic components')
      .setVersion(process.env.APP_VERSION ?? '1.0.2')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  }

  const port = Number(process.env.API_PORT ?? 4000);
  // HOST controls local-only (127.0.0.1) vs LAN (0.0.0.0) in the desktop build.
  const host = process.env.HOST ?? '0.0.0.0';

  // The Next.js server proxies /api here and pools keep-alive connections. Node's
  // default keepAliveTimeout (5s) makes the API close idle sockets that Next is
  // still holding; reusing a just-closed socket surfaces on Windows as ETIMEDOUT
  // (not a clean retry), which Next then returns to the browser as a 500. Keeping
  // the API's keep-alive window well above the proxy's idle reuse window removes
  // the race. headersTimeout must stay greater than keepAliveTimeout.
  const server = app.getHttpServer();
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  await app.listen(port, host);
  // eslint-disable-next-line no-console
  console.log(`PartEngine API listening on ${host}:${port}`);
}

bootstrap();
