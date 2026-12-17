import dotenv from 'dotenv';
dotenv.config();

import http from 'http';
import { CricVerseClient } from './client/CricVerseClient.js';
import { onMessageCreate } from './events/messageCreate.js';
import { onInteractionCreate } from './events/interactionCreate.js';
import { syncSlashCommandsForGuild } from './commands/slashCatalog.js';
import { ensurePlayerCatalogSeeded } from './services/playerService.js';
import { resumeAuctionLoopsOnBoot } from './services/auctionService.js';
import { startKeepAliveWorker } from './services/keepAliveService.js';
import { prisma } from './database/prisma.js';
import { logger } from './utils/logger.js';

async function bootstrap() {
  logger.info('Initializing Echoes From The Pavilion — IPL Team Manager & Simulator Engine...');

  const port = process.env.PORT || 3001;
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'healthy',
        service: 'Echoes From The Pavilion (IPL Sim)',
        uptime: process.uptime(),
      })
    );
  });
  server.listen(port, () => {
    logger.info(`Health check server listening on port ${port}`);
    startKeepAliveWorker();
  });

  const client = new CricVerseClient();

  client.on('error', (err) => {
    logger.error({ err }, 'Discord client error');
  });

  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled Promise Rejection');
  });

  client.on('clientReady', async () => {
    logger.info(`🏏 Bot is LIVE as ${client.user?.tag}!`);
    const playerCount = await ensurePlayerCatalogSeeded().catch((err) => {
      logger.warn({ err }, 'Failed seeding player catalog on boot');
      return 0;
    });
    logger.info({ playerCount }, 'Real IPL/International player catalog synced');

    for (const guild of client.guilds.cache.values()) {
      await syncSlashCommandsForGuild(client, guild.id).catch((err) =>
        logger.warn({ guildId: guild.id, err }, 'Failed syncing slash commands for guild')
      );
    }

    await resumeAuctionLoopsOnBoot(client).catch((err) =>
      logger.warn({ err }, 'Failed resuming active auction timers on boot')
    );
  });

  client.on('guildCreate', async (guild) => {
    await syncSlashCommandsForGuild(client, guild.id).catch(() => {});
  });

  client.on('messageCreate', async (message) => {
    await onMessageCreate(message);
  });

  client.on('interactionCreate', async (interaction) => {
    await onInteractionCreate(interaction);
  });

  const shutdown = async () => {
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  await client.start();
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Fatal error during CricVerse IPL Sim startup');
  process.exit(1);
});
