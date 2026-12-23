import { EmbedBuilder } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { logger } from '../utils/logger.js';
import { autoConfigurePlayingXi, parseJsonIdList } from './squadService.js';
import { cascadePendingFixtureTimestamps, computeNextEveningKickoff, formatFixtureStageLabel, generatePlayoffsForSeason, publishSeasonCalendarToChannel, runScheduledOrFriendlyMatch, } from './tournamentService.js';
const AUTOPILOT_POLL_MS = 30_000;
const PRE_MATCH_WARN_MS = 15 * 60_000;
const SEQUENTIAL_MATCH_BREATHER_MS = 10_000;
let autopilotTimer = null;
let tickRunning = false;
const activeSeasonMatchLocks = new Set();
async function postSeasonLifecycleNotice(client, guildId, embedOrText) {
    const cfg = await prisma.guildConfig
        .findUnique({
        where: { guildId },
        select: { announcementChannelId: true, matchChannelId: true },
    })
        .catch(() => null);
    const channelId = cfg?.announcementChannelId || cfg?.matchChannelId || null;
    if (!channelId)
        return;
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (!ch || !('send' in ch))
        return;
    await ch
        .send({
        ...(embedOrText.content ? { content: embedOrText.content } : {}),
        ...(embedOrText.embeds ? { embeds: embedOrText.embeds } : {}),
        ...(embedOrText.allowedRoles && embedOrText.allowedRoles.length > 0
            ? { allowedMentions: { roles: embedOrText.allowedRoles } }
            : {}),
    })
        .catch(() => { });
}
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
                dailyKickoffHourIst: true,
                dailyKickoffMinIst: true,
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
            const firstPending = await prisma.matchFixture.findFirst({
                where: { seasonId: season.id, status: 'SCHEDULED' },
                select: { matchday: true, scheduledAt: true },
                orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
            });
            if (!firstPending) {
                const [playedLeague, anyPlayoff] = await Promise.all([
                    prisma.matchFixture.count({
                        where: {
                            seasonId: season.id,
                            status: 'COMPLETED',
                            stage: { in: ['LEAGUE', 'LEAGUE_G1', 'LEAGUE_G2', 'LEAGUE_CROSS'] },
                        },
                    }),
                    prisma.matchFixture.count({
                        where: { seasonId: season.id, stage: { in: ['QUALIFIER_1', 'ELIMINATOR_1', 'ELIMINATOR', 'FINAL'] } },
                    }),
                ]);
                if (playedLeague > 0 && anyPlayoff === 0) {
                    const poRes = await generatePlayoffsForSeason(season.id, season.guildId);
                    if (poRes.success) {
                        const firstPo = await prisma.matchFixture.findFirst({
                            where: { seasonId: season.id, status: 'SCHEDULED' },
                            select: { scheduledAt: true },
                            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
                        });
                        const nextPoAt = firstPo?.scheduledAt ||
                            computeNextEveningKickoff(season.dailyKickoffHourIst ?? 19, season.dailyKickoffMinIst ?? 30, 120, 0);
                        await prisma.leagueSeason.update({
                            where: { id: season.id },
                            data: { autoNextMatchAt: nextPoAt, autoPrePingedFixtureId: null },
                        });
                        await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                        const poUnix = Math.floor(nextPoAt.getTime() / 1000);
                        await postSeasonLifecycleNotice(client, season.guildId, {
                            embeds: [
                                new EmbedBuilder()
                                    .setColor('#A855F7')
                                    .setTitle('🤖 AUTOPILOT: 6-TEAM PLAYOFFS SCHEDULED!')
                                    .setDescription(`${poRes.message}\n\n🗓️ **Playoff Day 1 Kickoff:** <t:${poUnix}:f> (<t:${poUnix}:R>)`),
                            ],
                        });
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
            const activeMd = firstPending.matchday;
            const mdFixtures = await prisma.matchFixture.findMany({
                where: { seasonId: season.id, matchday: activeMd, status: 'SCHEDULED' },
                include: {
                    homeTeam: { include: { roster: { select: { playerId: true } } } },
                    awayTeam: { include: { roster: { select: { playerId: true } } } },
                },
                orderBy: { matchNumber: 'asc' },
            });
            if (mdFixtures.length === 0)
                continue;
            if (!season.autoNextMatchAt) {
                const defaultKickoff = firstPending.scheduledAt ||
                    computeNextEveningKickoff(season.dailyKickoffHourIst ?? 19, season.dailyKickoffMinIst ?? 30);
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: { autoNextMatchAt: defaultKickoff },
                });
                continue;
            }
            const dueAtMs = season.autoNextMatchAt.getTime();
            const remainingMs = dueAtMs - nowMs;
            const warnTag = `MD_${activeMd}`;
            // Send one ~15-minute Pre-Matchday Lock/Prep Alert before the day's slate starts
            if (remainingMs > 0 && remainingMs <= PRE_MATCH_WARN_MS && season.autoPrePingedFixtureId !== warnTag) {
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: { autoPrePingedFixtureId: warnTag },
                });
                const kickoffUnix = Math.floor(dueAtMs / 1000);
                const slateLines = mdFixtures
                    .map((fx, idx) => `${idx + 1}. **#${fx.matchNumber}** [${formatFixtureStageLabel(fx.stage)}] ${fx.homeTeam.emoji}**${fx.homeTeam.code}** vs ${fx.awayTeam.emoji}**${fx.awayTeam.code}**`)
                    .join('\n');
                const allowedRoles = Array.from(new Set(mdFixtures
                    .flatMap((f) => [f.homeTeam.roleId, f.awayTeam.roleId])
                    .filter((r) => Boolean(r))));
                await postSeasonLifecycleNotice(client, season.guildId, {
                    content: `⏳ **${season.name} · Matchday ${activeMd} Kicks Off Soon!** (<t:${kickoffUnix}:R> · <t:${kickoffUnix}:t>)\n` +
                        `Today's **${mdFixtures.length} matches** will run **one after another** across home stadiums — lock your Playing XI (\`/lineup builder\`) & Bat/Bowl-First Impact Plan (\`/tactics\`)!\n\n` +
                        slateLines,
                    allowedRoles,
                });
                continue;
            }
            if (remainingMs > 0)
                continue;
            // Global serial matchday guard to keep WispByte well within 35% CPU / 512MB RAM
            if (activeSeasonMatchLocks.size > 0)
                continue;
            activeSeasonMatchLocks.add(season.id);
            try {
                const freshCheck = await prisma.leagueSeason.findUnique({
                    where: { id: season.id },
                    select: {
                        autoPilotEnabled: true,
                        autoMatchMode: true,
                        dailyKickoffHourIst: true,
                        dailyKickoffMinIst: true,
                        autoMatchIntervalMins: true,
                    },
                });
                if (!freshCheck?.autoPilotEnabled)
                    continue;
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: { autoPrePingedFixtureId: null },
                });
                await postSeasonLifecycleNotice(client, season.guildId, {
                    embeds: [
                        new EmbedBuilder()
                            .setColor('#22C55E')
                            .setTitle(`🏟️ MATCHDAY ${activeMd} KICKOFF — ${season.name}`)
                            .setDescription(`Playing **${mdFixtures.length} fixture(s)** sequentially **one after another** inside each home Stadium channel!\n\n` +
                            mdFixtures
                                .map((fx, idx) => `**Game ${idx + 1}** (#${fx.matchNumber}): ${fx.homeTeam.emoji} **${fx.homeTeam.code}** vs ${fx.awayTeam.emoji} **${fx.awayTeam.code}**` +
                                (fx.homeTeam.stadiumChannelId ? ` • <#${fx.homeTeam.stadiumChannelId}>` : ''))
                                .join('\n'))
                            .setTimestamp(),
                    ],
                });
                let abortedMidDay = false;
                let completedInBatch = 0;
                for (let idx = 0; idx < mdFixtures.length; idx++) {
                    const fx = mdFixtures[idx];
                    const midCheck = await prisma.leagueSeason.findUnique({
                        where: { id: season.id },
                        select: { autoPilotEnabled: true },
                    });
                    if (!midCheck?.autoPilotEnabled) {
                        abortedMidDay = true;
                        break;
                    }
                    if (fx.homeTeam.roster.length < 7 || fx.awayTeam.roster.length < 7) {
                        logger.warn({ seasonId: season.id, matchNo: fx.matchNumber }, 'Autopilot skipped fixture: squad < 7 players');
                        continue;
                    }
                    if (parseJsonIdList(fx.homeTeam.playingXiJson).length < 11) {
                        await autoConfigurePlayingXi(fx.homeTeam.id, { bypassLock: true }).catch(() => { });
                    }
                    if (parseJsonIdList(fx.awayTeam.playingXiJson).length < 11) {
                        await autoConfigurePlayingXi(fx.awayTeam.id, { bypassLock: true }).catch(() => { });
                    }
                    const simRes = await runScheduledOrFriendlyMatch({
                        client,
                        seasonId: season.id,
                        fixtureId: fx.id,
                        liveMode: freshCheck.autoMatchMode !== 'FAST',
                        skipCalendarSync: true,
                    });
                    if (!simRes.success) {
                        abortedMidDay = true;
                        break;
                    }
                    completedInBatch++;
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                    if (idx < mdFixtures.length - 1) {
                        await new Promise((r) => setTimeout(r, SEQUENTIAL_MATCH_BREATHER_MS));
                    }
                }
                const postCfg = await prisma.leagueSeason.findUnique({
                    where: { id: season.id },
                    select: {
                        autoPilotEnabled: true,
                        autoMatchMode: true,
                        dailyKickoffHourIst: true,
                        dailyKickoffMinIst: true,
                        autoMatchIntervalMins: true,
                    },
                });
                if (abortedMidDay || !postCfg?.autoPilotEnabled) {
                    await prisma.leagueSeason
                        .update({ where: { id: season.id }, data: { autoNextMatchAt: null } })
                        .catch(() => { });
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                    continue;
                }
                // Check next Matchday (or seed Playoffs if league stage just completed)
                let nextPendingAfter = await prisma.matchFixture.findFirst({
                    where: { seasonId: season.id, status: 'SCHEDULED' },
                    select: { matchday: true, scheduledAt: true },
                    orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
                });
                if (!nextPendingAfter) {
                    const [playedLeague, anyPlayoff] = await Promise.all([
                        prisma.matchFixture.count({
                            where: {
                                seasonId: season.id,
                                status: 'COMPLETED',
                                stage: { in: ['LEAGUE', 'LEAGUE_G1', 'LEAGUE_G2', 'LEAGUE_CROSS'] },
                            },
                        }),
                        prisma.matchFixture.count({
                            where: { seasonId: season.id, stage: { in: ['QUALIFIER_1', 'ELIMINATOR_1', 'ELIMINATOR', 'FINAL'] } },
                        }),
                    ]);
                    if (playedLeague > 0 && anyPlayoff === 0) {
                        const po = await generatePlayoffsForSeason(season.id, season.guildId);
                        if (po.success) {
                            await postSeasonLifecycleNotice(client, season.guildId, {
                                embeds: [
                                    new EmbedBuilder()
                                        .setColor('#A855F7')
                                        .setTitle('🏆 REGULAR SEASON COMPLETE — 6-TEAM PLAYOFFS SET!')
                                        .setDescription(po.message),
                                ],
                            });
                            nextPendingAfter = await prisma.matchFixture.findFirst({
                                where: { seasonId: season.id, status: 'SCHEDULED' },
                                select: { matchday: true, scheduledAt: true },
                                orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
                            });
                        }
                    }
                }
                if (nextPendingAfter) {
                    const hourIst = postCfg.dailyKickoffHourIst ?? 19;
                    const minIst = postCfg.dailyKickoffMinIst ?? 30;
                    const tomorrowSlot = computeNextEveningKickoff(hourIst, minIst, 120, 0);
                    const nextSlot = nextPendingAfter.scheduledAt && nextPendingAfter.scheduledAt.getTime() >= Date.now() + 120 * 60_000
                        ? nextPendingAfter.scheduledAt
                        : tomorrowSlot;
                    await prisma.leagueSeason.update({
                        where: { id: season.id },
                        data: { autoNextMatchAt: nextSlot, autoPrePingedFixtureId: null },
                    });
                    await cascadePendingFixtureTimestamps(season.id, nextSlot, postCfg.autoMatchMode === 'FAST' ? 1 : 10).catch(() => { });
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                    const nextUx = Math.floor(nextSlot.getTime() / 1000);
                    await postSeasonLifecycleNotice(client, season.guildId, {
                        content: `🏁 **Matchday ${activeMd} Complete (${completedInBatch}/${mdFixtures.length} played)!** Next: **Matchday ${nextPendingAfter.matchday}** kicks off <t:${nextUx}:f> (<t:${nextUx}:R>).`,
                    });
                }
                else {
                    await prisma.leagueSeason.update({
                        where: { id: season.id },
                        data: { autoPilotEnabled: false, autoNextMatchAt: null },
                    });
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                }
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
