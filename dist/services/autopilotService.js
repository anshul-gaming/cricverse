import { EmbedBuilder } from 'discord.js';
import { LEAGUE_CATALOG } from '../config/teams.js';
import { prisma } from '../database/prisma.js';
import { logger } from '../utils/logger.js';
import { autoConfigurePlayingXi, parseJsonIdList } from './squadService.js';
import { flushCompletedFacilityNotifications } from './facilityService.js';
import { hasActiveLiveBroadcast } from './liveMatchConsole.js';
import { cascadePendingFixtureTimestamps, computeNextCalendarDayEveningKickoff, computeNextDailySessionKickoff, computeNextEveningKickoff, formatFixtureStageLabel, generatePlayoffsForSeason, parseDailySessionClocks, publishSeasonCalendarToChannel, resolveLiveSlotGapMins, runScheduledOrFriendlyMatch, } from './tournamentService.js';
const AUTOPILOT_POLL_MS = 15_000;
const PRE_MATCH_WARN_MS = 15 * 60_000;
const SEQUENTIAL_MATCH_BREATHER_MS = 5_000;
const GUILD_LIVE_COOLDOWN_MS = 25_000;
const LEAGUE_QUEUE_PRIORITY = new Map(LEAGUE_CATALOG.map((l, idx) => [l.code, idx]));
let autopilotTimer = null;
let tickRunning = false;
const activeSeasonMatchLocks = new Set();
const lastGuildLiveEndedAtMs = new Map();
function getLeagueOrderRank(leagueCode) {
    const key = (leagueCode || 'IPL').toUpperCase();
    return LEAGUE_QUEUE_PRIORITY.get(key) ?? 99;
}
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
        await flushCompletedFacilityNotifications(client).catch(() => { });
        const enabledSeasonsRaw = await prisma.leagueSeason.findMany({
            where: { autoPilotEnabled: true, status: { not: 'COMPLETED' } },
            select: {
                id: true,
                guildId: true,
                leagueCode: true,
                seasonNumber: true,
                name: true,
                autoMatchIntervalMins: true,
                autoMatchMode: true,
                dailyKickoffHourIst: true,
                dailyKickoffMinIst: true,
                dailySessionTimesJson: true,
                autoNextMatchAt: true,
                autoPrePingedFixtureId: true,
                calendarChannelId: true,
                matchChannelId: true,
            },
        });
        if (enabledSeasonsRaw.length === 0)
            return;
        // Group per guild and sort strictly in sequential league order: IPL -> SA20 -> BBL -> PSL -> CPL -> ILT20 -> HUNDRED -> MLC
        const byGuild = new Map();
        for (const s of enabledSeasonsRaw) {
            const arr = byGuild.get(s.guildId) || [];
            arr.push(s);
            byGuild.set(s.guildId, arr);
        }
        const enabledSeasons = [];
        for (const arr of byGuild.values()) {
            arr.sort((a, b) => getLeagueOrderRank(a.leagueCode) - getLeagueOrderRank(b.leagueCode) ||
                a.seasonNumber - b.seasonNumber);
            enabledSeasons.push(...arr);
        }
        const nowMs = Date.now();
        const guildOccupiedByHigherLeague = new Set();
        const guildMatchStartedThisTick = new Set();
        for (const season of enabledSeasons) {
            if (activeSeasonMatchLocks.has(season.id)) {
                guildOccupiedByHigherLeague.add(season.guildId);
                continue;
            }
            const firstPending = await prisma.matchFixture.findFirst({
                where: { seasonId: season.id, status: 'SCHEDULED' },
                include: {
                    homeTeam: { include: { roster: { select: { playerId: true } } } },
                    awayTeam: { include: { roster: { select: { playerId: true } } } },
                },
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
            const [mdFixtures, completedInMd] = await Promise.all([
                prisma.matchFixture.findMany({
                    where: { seasonId: season.id, matchday: activeMd, status: 'SCHEDULED' },
                    include: {
                        homeTeam: { select: { code: true, emoji: true, stadiumChannelId: true, roleId: true } },
                        awayTeam: { select: { code: true, emoji: true, stadiumChannelId: true, roleId: true } },
                    },
                    orderBy: { matchNumber: 'asc' },
                }),
                prisma.matchFixture.count({
                    where: { seasonId: season.id, matchday: activeMd, status: 'COMPLETED' },
                }),
            ]);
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
            // Send one ~15-minute Pre-Matchday Lock/Prep Alert before Game 1 of the Matchday
            if (completedInMd === 0 &&
                remainingMs > 0 &&
                remainingMs <= PRE_MATCH_WARN_MS &&
                season.autoPrePingedFixtureId !== warnTag) {
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: { autoPrePingedFixtureId: warnTag },
                });
                const kickoffUnix = Math.floor(dueAtMs / 1000);
                const slateLines = mdFixtures
                    .map((fx) => {
                    const fxTs = fx.scheduledAt ? Math.floor(fx.scheduledAt.getTime() / 1000) : kickoffUnix;
                    return `• **#${fx.matchNumber}** [${formatFixtureStageLabel(fx.stage)}] ${fx.homeTeam.emoji}**${fx.homeTeam.code}** vs ${fx.awayTeam.emoji}**${fx.awayTeam.code}** (<t:${fxTs}:t>)`;
                })
                    .join('\n');
                const allowedRoles = Array.from(new Set(mdFixtures
                    .flatMap((f) => [f.homeTeam.roleId, f.awayTeam.roleId])
                    .filter((r) => Boolean(r))));
                await postSeasonLifecycleNotice(client, season.guildId, {
                    content: `⏳ **${season.name} · Matchday ${activeMd} Kicks Off Soon!** (<t:${kickoffUnix}:R> · <t:${kickoffUnix}:t>)\n` +
                        `Today's **${mdFixtures.length} matches** start strictly on their scheduled **+${season.autoMatchMode === 'FAST' ? '2m' : '15m'} clock slots** — lock your Playing XI (\`/lineup builder\`) & Bat/Bowl-First Impact Plan (\`/tactics\`)!\n\n` +
                        slateLines,
                    allowedRoles,
                });
                continue;
            }
            if (remainingMs > 0) {
                // Earlier-priority league with an active Matchday or imminent kickoff reserves the guild live queue
                if (completedInMd > 0 || remainingMs <= 20 * 60_000) {
                    guildOccupiedByHigherLeague.add(season.guildId);
                }
                continue;
            }
            // Enforce strict sequential order across leagues in the guild (IPL -> SA20 -> BBL -> ...).
            // Never start two live/autopilot matches or overlap another league's active Matchday on WispByte!
            const lastEndedMs = lastGuildLiveEndedAtMs.get(season.guildId) ?? 0;
            const inCpuCooldown = nowMs - lastEndedMs < GUILD_LIVE_COOLDOWN_MS;
            if (guildMatchStartedThisTick.has(season.guildId) ||
                guildOccupiedByHigherLeague.has(season.guildId) ||
                inCpuCooldown ||
                activeSeasonMatchLocks.size > 0 ||
                hasActiveLiveBroadcast().active) {
                // Politely yield by delaying overdue secondary leagues in DB until earlier league finishes its Matchday
                if (guildOccupiedByHigherLeague.has(season.guildId) && remainingMs <= 0) {
                    const deferredTo = new Date(nowMs + 5 * 60_000);
                    await prisma.leagueSeason
                        .update({ where: { id: season.id }, data: { autoNextMatchAt: deferredTo } })
                        .catch(() => { });
                }
                guildOccupiedByHigherLeague.add(season.guildId);
                continue;
            }
            guildOccupiedByHigherLeague.add(season.guildId);
            guildMatchStartedThisTick.add(season.guildId);
            activeSeasonMatchLocks.add(season.id);
            try {
                const freshCheck = await prisma.leagueSeason.findUnique({
                    where: { id: season.id },
                    select: {
                        autoPilotEnabled: true,
                        autoMatchMode: true,
                        dailyKickoffHourIst: true,
                        dailyKickoffMinIst: true,
                        dailySessionTimesJson: true,
                        autoMatchIntervalMins: true,
                    },
                });
                if (!freshCheck?.autoPilotEnabled)
                    continue;
                await prisma.leagueSeason.update({
                    where: { id: season.id },
                    data: { autoPrePingedFixtureId: null },
                });
                if (completedInMd === 0) {
                    await postSeasonLifecycleNotice(client, season.guildId, {
                        embeds: [
                            new EmbedBuilder()
                                .setColor('#22C55E')
                                .setTitle(`🏟️ MATCHDAY ${activeMd} KICKOFF — ${season.name}`)
                                .setDescription(`Playing **${mdFixtures.length} fixture(s)** strictly at each scheduled **+${freshCheck.autoMatchMode === 'FAST' ? '2m' : '15m'}** kickoff slot inside each home Stadium!\n\n` +
                                mdFixtures
                                    .map((fx, idx) => {
                                    const slotUnix = fx.scheduledAt ? Math.floor(fx.scheduledAt.getTime() / 1000) : null;
                                    return (`**Game ${idx + 1}** (#${fx.matchNumber}): ${fx.homeTeam.emoji} **${fx.homeTeam.code}** vs ${fx.awayTeam.emoji} **${fx.awayTeam.code}**` +
                                        (slotUnix ? ` · <t:${slotUnix}:t>` : '') +
                                        (fx.homeTeam.stadiumChannelId ? ` • <#${fx.homeTeam.stadiumChannelId}>` : ''));
                                })
                                    .join('\n'))
                                .setTimestamp(),
                        ],
                    });
                }
                if (firstPending.homeTeam.roster.length < 7 || firstPending.awayTeam.roster.length < 7) {
                    logger.warn({ seasonId: season.id, matchNo: firstPending.matchNumber }, 'Autopilot paused 5m: squad < 7 players');
                    await prisma.leagueSeason
                        .update({ where: { id: season.id }, data: { autoNextMatchAt: new Date(Date.now() + 5 * 60_000) } })
                        .catch(() => { });
                    continue;
                }
                if (parseJsonIdList(firstPending.homeTeam.playingXiJson).length < 11) {
                    await autoConfigurePlayingXi(firstPending.homeTeam.id, { bypassLock: true }).catch(() => { });
                }
                if (parseJsonIdList(firstPending.awayTeam.playingXiJson).length < 11) {
                    await autoConfigurePlayingXi(firstPending.awayTeam.id, { bypassLock: true }).catch(() => { });
                }
                let simRes;
                try {
                    simRes = await runScheduledOrFriendlyMatch({
                        client,
                        seasonId: season.id,
                        fixtureId: firstPending.id,
                        liveMode: freshCheck.autoMatchMode !== 'FAST',
                        skipCalendarSync: true,
                    });
                }
                catch (runErr) {
                    logger.error({ err: runErr, seasonId: season.id, matchNo: firstPending.matchNumber }, 'Autopilot match execution threw unexpectedly');
                    const refreshedFixture = await prisma.matchFixture
                        .findUnique({ where: { id: firstPending.id }, select: { status: true } })
                        .catch(() => null);
                    if (refreshedFixture?.status !== 'COMPLETED') {
                        // Delay 60s before retry so transient DB/Discord errors don't spin a tight 15s loop
                        await prisma.leagueSeason
                            .update({ where: { id: season.id }, data: { autoNextMatchAt: new Date(Date.now() + 60_000) } })
                            .catch(() => { });
                        continue;
                    }
                    simRes = { success: true, message: 'Recovered post-persist error' };
                }
                if (freshCheck.autoMatchMode !== 'FAST') {
                    lastGuildLiveEndedAtMs.set(season.guildId, Date.now());
                }
                const postCfg = await prisma.leagueSeason.findUnique({
                    where: { id: season.id },
                    select: {
                        autoPilotEnabled: true,
                        autoMatchMode: true,
                        dailyKickoffHourIst: true,
                        dailyKickoffMinIst: true,
                        dailySessionTimesJson: true,
                        autoMatchIntervalMins: true,
                    },
                });
                if (!simRes.success || !postCfg?.autoPilotEnabled) {
                    if (!postCfg?.autoPilotEnabled) {
                        await prisma.leagueSeason
                            .update({ where: { id: season.id }, data: { autoNextMatchAt: null } })
                            .catch(() => { });
                    }
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                    continue;
                }
                // Check next pending match (either later slot TODAY or tomorrow's Matchday)
                let nextPendingAfter = await prisma.matchFixture.findFirst({
                    where: { seasonId: season.id, status: 'SCHEDULED' },
                    select: { id: true, matchday: true, matchNumber: true, stage: true, scheduledAt: true },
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
                                select: { id: true, matchday: true, matchNumber: true, stage: true, scheduledAt: true },
                                orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
                            });
                        }
                    }
                }
                if (nextPendingAfter && nextPendingAfter.matchday === activeMd) {
                    // Wait strictly for the next scheduled clock slot on this Matchday
                    const sessions = parseDailySessionClocks(postCfg.dailySessionTimesJson, postCfg.dailyKickoffHourIst ?? 19, postCfg.dailyKickoffMinIst ?? 30);
                    const slotMs = (!nextPendingAfter.stage.startsWith('LEAGUE')
                        ? postCfg.autoMatchMode === 'FAST'
                            ? 2
                            : 15
                        : resolveLiveSlotGapMins(postCfg.autoMatchMode, sessions.length)) * 60_000;
                    const targetSlotMs = nextPendingAfter.scheduledAt
                        ? nextPendingAfter.scheduledAt.getTime()
                        : Date.now() + slotMs;
                    const nextSlot = new Date(Math.max(targetSlotMs, Date.now() + SEQUENTIAL_MATCH_BREATHER_MS));
                    await prisma.leagueSeason.update({
                        where: { id: season.id },
                        data: { autoNextMatchAt: nextSlot, autoPrePingedFixtureId: null },
                    });
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                }
                else if (nextPendingAfter) {
                    const hourIst = postCfg.dailyKickoffHourIst ?? 19;
                    const minIst = postCfg.dailyKickoffMinIst ?? 30;
                    const sessions = parseDailySessionClocks(postCfg.dailySessionTimesJson, hourIst, minIst);
                    const isPlayoffNext = !nextPendingAfter.stage.startsWith('LEAGUE');
                    const hasValidFutureSlot = Boolean(nextPendingAfter.scheduledAt && nextPendingAfter.scheduledAt.getTime() >= Date.now() + 20 * 60_000);
                    const nextSlot = hasValidFutureSlot
                        ? nextPendingAfter.scheduledAt
                        : isPlayoffNext
                            ? computeNextCalendarDayEveningKickoff(hourIst, minIst)
                            : computeNextDailySessionKickoff(sessions, 20);
                    const totalDoneMd = await prisma.matchFixture.count({
                        where: { seasonId: season.id, matchday: activeMd, status: 'COMPLETED' },
                    });
                    await prisma.leagueSeason.update({
                        where: { id: season.id },
                        data: { autoNextMatchAt: nextSlot, autoPrePingedFixtureId: null },
                    });
                    if (!hasValidFutureSlot) {
                        await cascadePendingFixtureTimestamps(season.id, nextSlot, resolveLiveSlotGapMins(postCfg.autoMatchMode, sessions.length)).catch(() => { });
                    }
                    await publishSeasonCalendarToChannel(client, season.guildId, season.id).catch(() => { });
                    const nextUx = Math.floor(nextSlot.getTime() / 1000);
                    await postSeasonLifecycleNotice(client, season.guildId, {
                        content: `🏁 **Matchday ${activeMd} Complete (${totalDoneMd} played)!** Next: **Matchday ${nextPendingAfter.matchday}** kicks off <t:${nextUx}:f> (<t:${nextUx}:R>).`,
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
