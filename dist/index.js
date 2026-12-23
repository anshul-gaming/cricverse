import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');
import 'dotenv/config';
import http from 'node:http';
async function bootstrap() {
    const portRaw = process.env.PORT || process.env.SERVER_PORT || '3001';
    const port = Number.parseInt(portRaw, 10) || 3001;
    let clientRef = null;
    const healthState = {
        botReady: false,
        stage: 'BOOTING_IMPORTS',
        loginAttempts: 0,
        lastAttemptAt: null,
        lastReadyAt: null,
        lastLoginError: null,
        lastShardEvent: null,
        lastEventAt: null,
        restProbeStatus: null,
    };
    const server = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'healthy',
            service: 'CricVerse (IPL Sim)',
            uptime: process.uptime(),
            commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) || null,
            ...healthState,
            wsStatus: clientRef?.ws?.status ?? null,
            wsPing: clientRef?.ws?.ping ?? null,
            guildsCount: clientRef?.guilds?.cache?.size ?? 0,
        }));
    });
    await new Promise((resolve) => {
        const onErr = (err) => {
            console.warn(`[CricVerse] Health HTTP server skipped on port ${port}: ${err.code || err.message}`);
            resolve();
        };
        server.once('error', onErr);
        server.listen(port, '0.0.0.0', () => {
            server.removeListener('error', onErr);
            console.log(`[CricVerse] HTTP health server listening on 0.0.0.0:${port}`);
            resolve();
        });
    });
    const [{ logger }, { prisma }, { CricVerseClient }, { onMessageCreate }, { onInteractionCreate }, { syncSlashCommandsForGuild }, { ensurePlayerCatalogSeeded }, { resumeAuctionLoopsOnBoot }, { startKeepAliveWorker }, { findServerOnboardingRoles }, { ensureMissingSeasonChannelsOnBoot }, { startTournamentAutopilotWorker }, { ensureTournamentSchemaColumns }, { enforceOwnerAntiPingOnUpdate, ensureAntiPingColumns },] = await Promise.all([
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
        import('./services/serverSetupService.js'),
        import('./services/autopilotService.js'),
        import('./services/tournamentService.js'),
        import('./services/antiPingService.js'),
    ]);
    logger.info({ port }, 'Initializing CricVerse — IPL Team Manager & Simulator Engine...');
    startKeepAliveWorker();
    process.on('unhandledRejection', (reason) => {
        healthState.lastLoginError = `unhandledRejection: ${String(reason).slice(0, 220)}`;
        logger.error({ err: reason }, 'Unhandled Promise Rejection');
    });
    process.on('uncaughtException', (err) => {
        healthState.lastLoginError = `uncaughtException: ${err?.message?.slice(0, 220) || String(err).slice(0, 220)}`;
        logger.error({ err }, 'Uncaught Exception thrown (keeping health server alive)');
    });
    const attachAndCreateClient = () => {
        const c = new CricVerseClient();
        c.on('error', (err) => {
            healthState.lastShardEvent = `clientError: ${err.message.slice(0, 180)}`;
            logger.error({ err }, 'Discord client error');
        });
        c.on('shardReady', (id) => {
            healthState.lastShardEvent = `shardReady(${id})`;
            if (c.isReady())
                healthState.botReady = true;
        });
        c.on('shardDisconnect', (ev, id) => {
            healthState.botReady = false;
            healthState.stage = 'DISCONNECTED';
            healthState.lastShardEvent = `shardDisconnect(${id}, code=${ev.code})`;
            logger.warn({ shardId: id, code: ev.code }, 'Discord shard disconnected');
        });
        c.on('shardReconnecting', (id) => {
            healthState.lastShardEvent = `shardReconnecting(${id})`;
        });
        c.on('shardError', (err, id) => {
            healthState.lastShardEvent = `shardError(${id}): ${err.message.slice(0, 160)}`;
            logger.error({ err, shardId: id }, 'Discord shard error');
        });
        c.on('invalidated', () => {
            healthState.botReady = false;
            healthState.stage = 'INVALIDATED';
            healthState.lastShardEvent = 'invalidated';
            logger.error('Discord session invalidated');
        });
        c.on('clientReady', async () => {
            healthState.botReady = true;
            healthState.stage = 'READY';
            healthState.lastReadyAt = new Date().toISOString();
            healthState.lastLoginError = null;
            logger.info(`🏏 Bot is LIVE as ${c.user?.tag}!`);
            await ensureTournamentSchemaColumns().catch((err) => logger.warn({ err }, 'Failed ensuring tournament schema columns on boot'));
            await ensureAntiPingColumns().catch((err) => logger.warn({ err }, 'Failed ensuring anti-ping schema columns on boot'));
            const playerCount = await ensurePlayerCatalogSeeded().catch((err) => {
                logger.warn({ err }, 'Failed seeding player catalog on boot');
                return 0;
            });
            logger.info({ playerCount }, 'Real IPL/International player catalog synced');
            for (const guild of c.guilds.cache.values()) {
                await syncSlashCommandsForGuild(c, guild.id).catch((err) => logger.warn({ guildId: guild.id, err }, 'Failed syncing slash commands for guild'));
            }
            await ensureMissingSeasonChannelsOnBoot(c).catch((err) => logger.warn({ err }, 'Failed auto-provisioning missing channels on boot'));
            await resumeAuctionLoopsOnBoot(c).catch((err) => logger.warn({ err }, 'Failed resuming active auction timers on boot'));
            startTournamentAutopilotWorker(c);
        });
        c.on('guildCreate', async (guild) => {
            await syncSlashCommandsForGuild(c, guild.id).catch(() => { });
        });
        c.on('guildMemberAdd', async (member) => {
            if (member.user.bot)
                return;
            try {
                const { unverifiedRole, memberRole } = await findServerOnboardingRoles(member.guild);
                if (unverifiedRole && (!memberRole || !member.roles.cache.has(memberRole.id))) {
                    await member.roles.add(unverifiedRole, 'CricVerse onboarding: await rules verification').catch(() => { });
                }
            }
            catch {
                // ignore onboarding fallback error
            }
        });
        c.on('messageCreate', async (message) => {
            healthState.lastEventAt = new Date().toISOString();
            await onMessageCreate(message);
        });
        c.on('messageUpdate', async (oldMessage, newMessage) => {
            await enforceOwnerAntiPingOnUpdate(oldMessage, newMessage).catch(() => { });
        });
        c.on('interactionCreate', async (interaction) => {
            healthState.lastEventAt = new Date().toISOString();
            await onInteractionCreate(interaction);
        });
        return c;
    };
    const shutdown = async () => {
        healthState.botReady = false;
        healthState.stage = 'SHUTDOWN';
        await Promise.resolve(clientRef?.destroy()).catch(() => { });
        await new Promise((resolve) => server.close(() => resolve()));
        await prisma.$disconnect().catch(() => { });
        process.exit(0);
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    const probeDiscordRestGateway = async (botToken) => {
        try {
            const resp = await fetch('https://discord.com/api/v10/gateway/bot', {
                headers: { Authorization: `Bot ${botToken}` },
                signal: AbortSignal.timeout(10_000),
            });
            const retryHdr = resp.headers.get('retry-after');
            if (resp.status === 429) {
                const snippet = (await resp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 90);
                const retrySec = retryHdr ? Number.parseFloat(retryHdr) : 60;
                const explicitMs = Number.isFinite(retrySec) && retrySec > 0 ? Math.ceil(retrySec * 1000) + 15_000 : 60_000;
                const clampedMs = Math.min(1_800_000, Math.max(60_000, explicitMs));
                return { ok: false, retryWaitMs: clampedMs, detail: `HTTP 429 (retry-after=${retryHdr || '?'}) ${snippet}` };
            }
            if (!resp.ok) {
                const snippet = (await resp.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 90);
                return { ok: false, detail: `HTTP ${resp.status} ${snippet}` };
            }
            const data = (await resp.json().catch(() => null));
            const rem = data?.session_start_limit?.remaining ?? '?';
            return { ok: true, detail: `HTTP 200 (rem=${rem})` };
        }
        catch (err) {
            return { ok: false, detail: `fetchErr: ${err?.message?.slice(0, 140) || String(err)}` };
        }
    };
    const connectWithRetry = async (attempt = 1) => {
        healthState.loginAttempts = attempt;
        healthState.lastAttemptAt = new Date().toISOString();
        healthState.stage = 'LOGGING_IN';
        const botToken = (process.env.DISCORD_TOKEN || process.env.CRICVERSE_TOKEN || '').trim();
        if (!botToken) {
            healthState.stage = 'NO_TOKEN';
            healthState.lastLoginError = 'Missing DISCORD_TOKEN and CRICVERSE_TOKEN';
            logger.error('CRICVERSE_TOKEN or DISCORD_TOKEN is missing in environment variables.');
            return;
        }
        const backoffSteps = [30_000, 60_000, 180_000, 300_000, 600_000];
        const stepMs = backoffSteps[Math.min(Math.max(0, attempt - 1), backoffSteps.length - 1)] + Math.floor(Math.random() * 10_000);
        const probe = await probeDiscordRestGateway(botToken);
        healthState.restProbeStatus = probe.detail;
        if (!probe.ok) {
            const waitMs = Math.max(stepMs, probe.retryWaitMs ?? 0);
            healthState.stage = 'RETRY_WAIT';
            healthState.lastLoginError = `Gateway REST probe failed: ${probe.detail}`;
            logger.warn({ probe, attempt, waitMs }, 'Discord REST probe failed; backing off before retry');
            setTimeout(() => {
                void connectWithRetry(attempt + 1);
            }, waitMs);
            return;
        }
        const client = attachAndCreateClient();
        clientRef = client;
        try {
            await Promise.race([
                client.start(botToken),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Discord login/READY timed out after 30s')), 30_000)),
            ]);
        }
        catch (err) {
            const waitMs = stepMs;
            healthState.botReady = false;
            healthState.stage = 'RETRY_WAIT';
            healthState.lastLoginError = err?.message?.slice(0, 220) || String(err).slice(0, 220);
            logger.error({ err, attempt, waitMs }, 'Discord login failed; destroying client and retrying');
            await Promise.resolve(client.destroy()).catch(() => { });
            if (clientRef === client)
                clientRef = null;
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
