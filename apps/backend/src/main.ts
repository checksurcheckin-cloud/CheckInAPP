import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { corsOrigin } from './security/cors';
import { assertJwtSecrets } from './security/jwt-secrets';

// Railway ignore railway.json (Config as Code abandonné pour ce service) et
// donc son Pre-deploy : une migration n'y a jamais été appliquée et toute
// lecture de `users` plantait en 500. Les migrations passent donc ici, au
// démarrage, avant d'ouvrir le serveur — sur Railway uniquement (variables
// posées par la plateforme), jamais en local où `prisma migrate dev` reste
// la règle. Un échec arrête le démarrage plutôt que de servir un schéma
// incomplet.
function isOnRailway() {
  return Boolean(
    process.env.RAILWAY_ENVIRONMENT_ID ?? process.env.RAILWAY_ENVIRONMENT_NAME ?? process.env.RAILWAY_ENVIRONMENT,
  );
}

function applyMigrationsOnRailway() {
  if (!isOnRailway()) return;
  execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    cwd: join(__dirname, '..'), // apps/backend, où se trouve prisma/schema.prisma
    stdio: 'inherit',
  });
}

async function bootstrap() {
  assertJwtSecrets();
  applyMigrationsOnRailway();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Derrière le proxy de Railway, l'adresse du client est dans
  // X-Forwarded-For : sans ce réglage, toutes les requêtes sembleraient venir
  // du proxy et les limites par IP (security/rate-limit.guard.ts)
  // bloqueraient tout le monde d'un coup. Nombre de proxys à croire : 1 sur
  // Railway (TRUST_PROXY_HOPS pour un autre hébergement), aucun en local.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? (isOnRailway() ? 1 : 0)));

  // Valide automatiquement les DTOs sur toutes les routes
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Seuls les domaines des apps web peuvent appeler l'API depuis un
  // navigateur (security/cors.ts) ; les apps mobiles ne sont pas concernées.
  app.enableCors({ origin: corsOrigin });

  // Doc API auto-générée, servie sur /api-docs — c'est le contrat partagé
  // avec le mobile. Jamais en production (elle décrit toute l'API à qui la
  // demande) sauf API_DOCS=true.
  const docsEnabled =
    process.env.API_DOCS === 'true' || (!isOnRailway() && process.env.NODE_ENV !== 'production');
  if (docsEnabled) setupApiDocs(app);

  await app.listen(process.env.PORT ?? 3000);
}

function setupApiDocs(app: NestExpressApplication) {
  const config = new DocumentBuilder()
    .setTitle('Horaires API')
    .setDescription('API de gestion des horaires, pointage et shifts')
    .setVersion('0.1')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api-docs', app, document);
}
bootstrap();
