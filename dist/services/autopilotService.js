import { EmbedBuilder } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { logger } from '../utils/logger.js';
import { autoConfigurePlayingXi, parseJsonIdList } from './squadService.js';
import { cascadePendingFixtureTimestamps, generatePlayoffsForSeason, publishSeasonCalendarToChannel, resolveBroadcastStadiumChannel, runScheduledOrFriendlyMatch, } from './tournamentService.js';
const AUTOPILOT_POLL_MS = 30_000;
const PRE_MATCH_WARN_MS = 5 * 60_000;
let autopilotTimer = null;
let tickRunning = false;
const activeSeasonMatchLocks = new Set();
export async function runAutopilotTickForClient(client) {
    if (tickRunning)
        return;
    tickRunning = true;
    try {
        const enabledSeasons = await prisma.leagueSeason.findMany({
            where: { autoPilotEnabled: true, status: { not: 'COMPLETED' } },
            select: {
                id: true,
                guildId: true,
                name: true,
                autoMatchIntervalMins: true,
                autoMatchMode: true,
                autoNextMatchAt: true,
                autoPrePingedFixtureId: true,
            },
        });
        if (enabledSeasons.length === 0)
            return;
        const nowMs = Date.now();
        for (const season of enabledSeasons) {
            if (activeSeasonMatchLocks.has(season.id))
                continue;
            const nextFx = await prisma.matchFixture.findFirst({
                where: { seasonId: season.id, status: 'SCHEDULED' },
                include: {
                    homeTeam: { include: { roster: { select: { playerId: true } } } },
                    awayTeam: { include: { roster: { select: { playerId: true } } } },
                },
                orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
            });
            if (!nextFx) {
                const [playedLeague, anyPlayoff] = await Promise.all([
                    prisma.matchFixture.count({
                        where: { seasonId: season.id, status: 'COMPLETED', stage: { in: ['LEAGUE', 'LEAGUE_G1', 'LEAGUE_G2', 'LEAGUE_CROSS'] } },
                    }),
                    prisma.matchFixture.count({
                        where: { seasonId: season.id, stage: { in: ['QUALIFIER_1', 'ELIMINATOR_1', 'ELIMINATOR', 'FINAL'] } },
                    }),
                ]);
                if (playedLeague > 0 && anyPlayoff === 0) {
                    const poRes = await generatePlayoffsForSeason(season.id, season.guildId);
                    if (poRes.success) {
                        const nextPoAt = new Date(nowMs + season.autoMatchIntervalMins * 60_000);
                        await prisma.leagueSeason.update({
                            where: { id: season.id },
                            data: { autoNextMatchAt: nextPoAt },
                        });
                        await cascadePendingFixtureTimestamps(season.id, nextPoAt, season.autoMatchIntervalMins).catch(() => { });
                        await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                        const cfg = await prisma.guildConfig
                            .findUnique({ where: { guildId: season.guildId }, select: { announcementChannelId: true } })
                            .catch(() => null);
                        const annCh = cfg?.announcementChannelId
                            ? await client.channels.fetch(cfg.announcementChannelId).catch(() => null)
                            : null;
                        if (annCh && 'send' in annCh) {
                            await annCh
                                .send({
                                embeds: [
                                    new EmbedBuilder()
                                        .setColor('#A855F7')
                                        .setTitle('🤖 AUTOPILOT: 6-TEAM PLAYOFFS AUTOMATICALLY GENERATED!')
                                        .setDescription(`${poRes.message}\n\nNext playoff kickoff scheduled in **${season.autoMatchIntervalMins} minutes**.`),
                                ],
                            })
                                .catch(() => { });
                        }
                    }
                }
                else {
                    await prisma.leagueSeason.update({
                        where: { id: season.id },
                        data: { autoPilotEnabled: false, autoNextMatchAt: null },
                    });
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                }
                continue;
            }
            if (!season.autoNextMatchAt) {
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: { autoNextMatchAt: new Date(nowMs + season.autoMatchIntervalMins * 60_000) },
                });
                continue;
            }
            const dueAtMs = season.autoNextMatchAt.getTime();
            const remainingMs = dueAtMs - nowMs;
            // Send one ~5-minute warning ping inside the Stadium channel before kickoff
            if (remainingMs > 0 && remainingMs <= PRE_MATCH_WARN_MS && season.autoPrePingedFixtureId !== nextFx.id) {
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: { autoPrePingedFixtureId: nextFx.id },
                });
                const target = await resolveBroadcastStadiumChannel({
                    client,
                    seasonId: season.id,
                    guildId: season.guildId,
                    homeTeam: nextFx.homeTeam,
                    venue: nextFx.venue,
                }).catch(() => ({ channel: null, channelId: null }));
                if (target.channel) {
                    const mins = Math.max(1, Math.round(remainingMs / 60_000));
                    const mentions = [
                        nextFx.homeTeam.roleId ? `<@&${nextFx.homeTeam.roleId}>` : `**${nextFx.homeTeam.code}**`,
                        nextFx.awayTeam.roleId ? `<@&${nextFx.awayTeam.roleId}>` : `**${nextFx.awayTeam.code}**`,
                    ].join(' vs ');
                    await target.channel
                        .send({
                        content: `⏳ **Autopilot Alert:** Match **#${nextFx.matchNumber}** (${mentions}) kicks off in **~${mins} min**! Check \`/lineup builder\` & \`/tactics\`.`,
                        allowedMentions: {
                            roles: [nextFx.homeTeam.roleId, nextFx.awayTeam.roleId].filter((r) => Boolean(r)),
                        },
                    })
                        .catch(() => { });
                }
                continue;
            }
            if (remainingMs > 0)
                continue;
            // Enforce global serial match guard to respect 35% CPU / 512MB RAM on host
            if (activeSeasonMatchLocks.size > 0)
                continue;
            activeSeasonMatchLocks.add(season.id);
            try {
                if (nextFx.homeTeam.roster.length < 7 || nextFx.awayTeam.roster.length < 7) {
                    await prisma.leagueSeason.update({
                        where: { id: season.id },
                        data: { autoPilotEnabled: false },
                    });
                    logger.warn({ seasonId: season.id, matchNo: nextFx.matchNumber }, 'Autopilot paused: squad < 7 players');
                    continue;
                }
                // Auto-configure optimal XI for inactive managers who haven't saved a custom XI
                if (parseJsonIdList(nextFx.homeTeam.playingXiJson).length < 11) {
                    await autoConfigurePlayingXi(nextFx.homeTeam.id, { bypassLock: true }).catch(() => { });
                }
                if (parseJsonIdList(nextFx.awayTeam.playingXiJson).length < 11) {
                    await autoConfigurePlayingXi(nextFx.awayTeam.id, { bypassLock: true }).catch(() => { });
                }
                // Confirm Autopilot was not disabled concurrently before launching broadcast
                const freshCfg = await prisma.leagueSeason.findUnique({
                    where: { id: season.id },
                    select: { autoPilotEnabled: true, autoMatchIntervalMins: true },
                });
                if (!freshCfg?.autoPilotEnabled)
                    continue;
                // Schedule interim crash-safe slot, then reset full interval breather after match finishes
                const intervalMins = Math.max(5, freshCfg.autoMatchIntervalMins || 240);
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: {
                        autoNextMatchAt: new Date(Date.now() + intervalMins * 60_000),
                        autoPrePingedFixtureId: null,
                    },
                });
                const simRes = await runScheduledOrFriendlyMatch({
                    client,
                    seasonId: season.id,
                    fixtureId: nextFx.id,
                    liveMode: season.autoMatchMode !== 'FAST',
                    skipCalendarSync: true,
                });
                const afterCfg = await prisma.leagueSeason.findUnique({
                    where: { id: season.id },
                    select: { autoPilotEnabled: true, autoMatchIntervalMins: true },
                });
                if (afterCfg?.autoPilotEnabled && simRes.success) {
                    const postInterval = Math.max(5, afterCfg.autoMatchIntervalMins || 240);
                    const nextKickoffAt = new Date(Date.now() + postInterval * 60_000);
                    await prisma.leagueSeason
                        .update({
                        where: { id: season.id },
                        data: {
                            autoNextMatchAt: nextKickoffAt,
                        },
                    })
                        .catch(() => { });
                    await cascadePendingFixtureTimestamps(season.id, nextKickoffAt, postInterval).catch(() => { });
                }
                else {
                    await prisma.leagueSeason
                        .update({
                        where: { id: season.id },
                        data: { autoNextMatchAt: null },
                    })
                        .catch(() => { });
                }
                await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
            }
            finally {
                activeSeasonMatchLocks.delete(season.id);
            }
        }
    }
    catch (err) {
        logger.warn({ err }, 'Autopilot scheduler tick failed');
    }
    finally {
        tickRunning = false;
    }
}
export function startTournamentAutopilotWorker(client) {
    if (autopilotTimer)
        clearInterval(autopilotTimer);
    autopilotTimer = setInterval(() => {
        void runAutopilotTickForClient(client);
    }, AUTOPILOT_POLL_MS);
    autopilotTimer.unref();
}
export function stopTournamentAutopilotWorker() {
    if (autopilotTimer) {
        clearInterval(autopilotTimer);
        autopilotTimer = null;
    }
}
