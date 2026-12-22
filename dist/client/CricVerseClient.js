import { Client, GatewayIntentBits, Options, Partials, Status } from 'discord.js';
import { logger } from '../utils/logger.js';
const GATEWAY_STALL_RESTART_MS = 180_000;
export class CricVerseClient extends Client {
    watchdogTimer = null;
    rateLimitBackoffUntilMs = 0;
    constructor(options) {
        super(options || {
            intents: [
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildMessages,
                GatewayIntentBits.MessageContent,
                GatewayIntentBits.GuildMembers,
            ],
            partials: [Partials.Message, Partials.Channel, Partials.Reaction],
            rest: {
                timeout: 15_000,
                retries: 1,
            },
            makeCache: Options.cacheWithLimits({
                ...Options.DefaultMakeCacheSettings,
                MessageManager: 25,
                DMMessageManager: 5,
                ReactionManager: 5,
                ReactionUserManager: 5,
                PresenceManager: 0,
                VoiceStateManager: 0,
                StageInstanceManager: 0,
                GuildScheduledEventManager: 0,
                AutoModerationRuleManager: 0,
                GuildBanManager: 0,
                GuildStickerManager: 0,
                GuildTextThreadManager: 10,
                GuildForumThreadManager: 5,
            }),
            sweepers: {
                ...Options.DefaultSweeperSettings,
                messages: { interval: 600, lifetime: 900 },
                threads: { interval: 1800, lifetime: 3600 },
            },
        });
        this.registerResourceAndGatewayGuards();
    }
    registerResourceAndGatewayGuards() {
        this.rest.on('rateLimited', (info) => {
            if (info.global || info.retryAfter >= 5000) {
                const untilMs = Date.now() + info.retryAfter + 15_000;
                this.rateLimitBackoffUntilMs = Math.max(this.rateLimitBackoffUntilMs, untilMs);
                logger.warn({ global: info.global, route: info.route, retryAfterMs: info.retryAfter, limit: info.limit }, 'Discord REST rate limit encountered');
            }
        });
        let nonReadySinceMs = null;
        this.watchdogTimer = setInterval(() => {
            const ok = this.isReady() && this.ws.status === Status.Ready;
            if (ok) {
                nonReadySinceMs = null;
                this.rateLimitBackoffUntilMs = 0;
                return;
            }
            if (Date.now() < this.rateLimitBackoffUntilMs) {
                nonReadySinceMs = Date.now();
                return;
            }
            if (nonReadySinceMs === null) {
                nonReadySinceMs = Date.now();
                return;
            }
            if (Date.now() - nonReadySinceMs >= GATEWAY_STALL_RESTART_MS) {
                logger.fatal({ wsStatus: this.ws.status, stalledMs: Date.now() - nonReadySinceMs }, 'Discord Gateway stalled >3m — exiting so host restarts clean session');
                process.exit(1);
            }
        }, 30_000);
        this.watchdogTimer.unref();
    }
    async start(token) {
        const botToken = token || process.env.DISCORD_TOKEN || process.env.CRICVERSE_TOKEN;
        if (!botToken) {
            logger.error('CRICVERSE_TOKEN or DISCORD_TOKEN is missing in environment variables.');
            return;
        }
        await this.login(botToken);
        logger.info('CricVerse IPL Sim logged in successfully.');
    }
    async destroy() {
        if (this.watchdogTimer) {
            clearInterval(this.watchdogTimer);
            this.watchdogTimer = null;
        }
        await super.destroy();
    }
}
