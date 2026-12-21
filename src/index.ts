import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import 'dotenv/config';
import http from 'node:http';

async function bootstrap() {
  const portRaw = process.env.PORT || '3001';
  const port = Number.parseInt(portRaw, 10) || 3001;
  let botReady = false;

  // Bind 0.0.0.0:$PORT immediately before loading heavy Discord/Prisma/Canvas modules
  // so Render's port scanner and health checks succeed instantaneously.
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'healthy',
        service: 'CricVerse (IPL Sim)',
        uptime: process.uptime(),
        botReady,
      })
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      console.log(`[CricVerse] HTTP health server listening on 0.0.0.0:${port}`);
      resolve();
    });
  });

  const [
    { logger },
    { prisma },
    { CricVerseClient },
    { onMessageCreate },
    { onInteractionCreate },
    { syncSlashCommandsForGuild },
    { ensurePlayerCatalogSeeded },
    { resumeAuctionLoopsOnBoot },
    { startKeepAliveWorker },
    { findServerOnboardingRoles },
  ] = await Promise.all([
    import('./utils/logger.js'),
    import('./database/prisma.js'),
    import('./client/CricVerseClient.js'),
    import('./events/messageCreate.js'),
    import('./events/interactionCreate.js'),
    import('./commands/slashCatalog.js'),
    import('./services/playerService.js'),
    import('./services/auctionService.js'),
    import('./services/keepAliveService.js'),
    import('./services/registrationService.js'),
  ]);

  logger.info({ port }, 'Initializing CricVerse — IPL Team Manager & Simulator Engine...');
  startKeepAliveWorker();

  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled Promise Rejection');
  });

  process.on('uncaughtException', (err) => {
    logger.error({ err }, 'Uncaught Exception thrown (keeping health server alive)');
  });

  const client = new CricVerseClient();

  client.on('error', (err) => {
    logger.error({ err }, 'Discord client error');
  });

  client.on('clientReady', async () => {
    botReady = true;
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

  client.on('guildMemberAdd', async (member) => {
    if (member.user.bot) return;
    try {
      const { unverifiedRole, memberRole } = await findServerOnboardingRoles(member.guild);
      if (unverifiedRole && (!memberRole || !member.roles.cache.has(memberRole.id))) {
        await member.roles.add(unverifiedRole, 'CricVerse onboarding: await rules verification').catch(() => {});
      }
    } catch {
      // ignore onboarding fallback error
    }
  });

  client.on('messageCreate', async (message) => {
    await onMessageCreate(message);
  });

  client.on('interactionCreate', async (interaction) => {
    await onInteractionCreate(interaction);
  });

  const shutdown = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  const connectWithRetry = async (attempt = 1): Promise<void> => {
    try {
      await client.start();
    } catch (err) {
      const waitMs = Math.min(30_000, attempt * 10_000);
      logger.error({ err, attempt, waitMs }, 'Discord login failed; retrying without dropping HTTP health server');
      setTimeout(() => {
        void connectWithRetry(attempt + 1);
      }, waitMs);
    }
  };

  void connectWithRetry();
}

bootstrap().catch((err) => {
  console.error('Fatal error during CricVerse IPL Sim startup:', err);
  process.exit(1);
});
