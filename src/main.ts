import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { GcpStructuredLogger } from './common/logging/gcp-structured-logger.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });
  app.useLogger(app.get(GcpStructuredLogger));
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
    }),
  );
  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  });

  // Keep Swagger enabled unless explicitly disabled via SWAGGER_ENABLED=false
  // (deployed dev runs with NODE_ENV=production and expects /api-docs-json).
  const swaggerEnabled = process.env.SWAGGER_ENABLED?.trim() !== 'false';

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Nido API')
      .setDescription(
        'Nido concert ingestion, calendar sync, Top Picks, and admin review APIs.',
      )
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api-docs', app, swaggerDocument, {
      jsonDocumentUrl: 'api-docs-json',
    });
  }

  await app.listen(process.env.PORT ?? 3001);
}
bootstrap();
