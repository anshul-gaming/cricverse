import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { AUCTION_SET_LABELS, AUCTION_SET_ORDER, DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS, ICON_AUCTION_SET, MAX_UNSOLD_NOMINATIONS_PER_TEAM, PRISMA_INTERACTIVE_TX_OPTS, classifyCoreRetentionBucket, computeMaxSafeSpendLakhs, nextBidIncrementLakhs, resolveAuctionSetKey, } from '../config/constants.js';
import { analyzeTeamAuctionState, evaluatePlayerFitForTeam, getSmartCandidatePoolPlayers, } from './auctionAiHelperService.js';
import { resolveAuthorizedTeam } from './squadService.js';
import { logSoldTrackerEvent, logUnsoldTrackerEvent, resolveAuctionTrackerChannelId, } from './auctionLogService.js';
import { formatLeagueOriginFlag, getLeagueDefinition, getLeagueForTeamCode, isPlayerOverseasForLeague, resolveTeamCode, } from '../config/teams.js';
import { getPlayerPreviousTeamCodeForLeague, isPlayerEligibleForLeague, } from '../config/leagueEligibility.js';
import { formatBowlingStyleLabel, formatLakhs, formatPlayerRoleTag, formatStatBar, parseAuctionChatBidLakhs, parseCurrencyToLakhs, } from '../utils/formatters.js';
import { logger } from '../utils/logger.js';
import { findPlayerByQuery } from './playerService.js';
import { getEffectiveBidderId, resolveAuthorizedAuctionBidder, syncAllSeasonBidders, } from './registrationService.js';
import { computeTeamRtmAvailabilityFromRoster } from './retentionService.js';
import { syncTeamRtmCardsForSeason } from './seasonService.js';
import { renderIplPlayerStatsCard } from '../renderers/statsAndPlayerRenderer.js';
import { renderNewspaperFrontPage } from '../renderers/newspaperRenderer.js';
import { loadPlayerPortraitImage } from './playerImageService.js';
import { loadTeamLogoImage } from '../utils/teamAssets.js';
import { isSeasonPickedOnlyMode, parseNominatedTeamIds } from './poolPickService.js';
const MAX_POOL_INIT_CACHE = 25;
const poolInitializedSeasons = new Set();
export function invalidateAuctionPoolBuildCache(seasonId) {
    if (seasonId)
        poolInitializedSeasons.delete(seasonId);
    else
        poolInitializedSeasons.clear();
}
export const RTM_DECIDE_WINDOW_MS = 40_000;
export const RTM_COUNTER_WINDOW_MS = 40_000;
export const RTM_FINAL_MATCH_WINDOW_MS = 40_000;
const activeTimers = new Map();
const activeSeasonLoops = new Map();
const activeRtmSessions = new Map();
const seasonMutexTails = new Map();
const pendingOpsBySeason = new Map();
const activeChannelSeasonHint = new Map();
const refreshInFlightByLot = new Map();
const refreshDirtyLots = new Set();
export function getActiveRtmSessionForChannel(channelId) {
    for (const sess of activeRtmSessions.values()) {
        if (sess.channelId === channelId)
            return sess;
    }
    return null;
}
export function getActiveRtmSessionForSeason(seasonId) {
    for (const sess of activeRtmSessions.values()) {
        if (sess.seasonId === seasonId)
            return sess;
    }
    return null;
}
function decrementPendingOp(seasonId) {
    const cur = pendingOpsBySeason.get(seasonId) ?? 0;
    if (cur <= 1)
        pendingOpsBySeason.delete(seasonId);
    else
        pendingOpsBySeason.set(seasonId, cur - 1);
}
/**
 * Returns cached seasonId for an active auction channel so incoming chat bids
 * can signal pending status before executing any database queries.
 */
export function getPendingSeasonIdForChannel(channelId) {
    const cached = activeChannelSeasonHint.get(channelId);
    if (cached)
        return cached;
    for (const [seasonId, loop] of activeSeasonLoops.entries()) {
        if (loop.channelId === channelId)
            return seasonId;
    }
    return null;
}
/**
 * Synchronously marks an arriving bid message as in-flight before async lock acquisition,
 * preventing gavel countdown settlement from overtaking a buzzer-beater bid.
 */
export function beginPendingAuctionBid(seasonId) {
    pendingOpsBySeason.set(seasonId, (pendingOpsBySeason.get(seasonId) ?? 0) + 1);
    let released = false;
    return () => {
        if (released)
            return;
        released = true;
        decrementPendingOp(seasonId);
    };
}
/**
 * Serializes all lot-mutating operations (bids, gavel settlement, lot launches, RTM actions)
 * per season in strict FIFO arrival order.
 */
async function withSeasonAuctionLock(seasonId, fn) {
    pendingOpsBySeason.set(seasonId, (pendingOpsBySeason.get(seasonId) ?? 0) + 1);
    const prev = seasonMutexTails.get(seasonId) ?? Promise.resolve();
    let releaseLock;
    const current = new Promise((resolve) => {
        releaseLock = resolve;
    });
    seasonMutexTails.set(seasonId, current);
    try {
        await prev;
        return await fn();
    }
    finally {
        decrementPendingOp(seasonId);
        if (seasonMutexTails.get(seasonId) === current) {
            seasonMutexTails.delete(seasonId);
        }
        releaseLock();
    }
}
function isCountdownStillValid(seasonId, lotId, version) {
    const loop = activeSeasonLoops.get(seasonId);
    if (!loop || loop.countdownVersion !== version)
        return false;
    if (loop.activeLotId && loop.activeLotId !== lotId)
        return false;
    return true;
}
function getOrCreateLoopState(seasonId, guildId, channelId) {
    if (channelId) {
        activeChannelSeasonHint.set(channelId, seasonId);
    }
    const existing = activeSeasonLoops.get(seasonId);
    if (existing) {
        existing.guildId = guildId;
        existing.channelId = channelId;
        return existing;
    }
    const created = {
        continuous: false,
        running: false,
        countdownVersion: 0,
        channelId,
        guildId,
    };
    activeSeasonLoops.set(seasonId, created);
    return created;
}
function clearLotTimer(seasonId) {
    const t = activeTimers.get(seasonId);
    if (t) {
        clearTimeout(t);
        activeTimers.delete(seasonId);
    }
    const loop = activeSeasonLoops.get(seasonId);
    if (loop) {
        if (loop.inactivityTimer) {
            clearTimeout(loop.inactivityTimer);
            loop.inactivityTimer = undefined;
        }
        loop.countdownVersion++;
    }
}
export function stopContinuousAuction(seasonId) {
    clearLotTimer(seasonId);
    const loop = activeSeasonLoops.get(seasonId);
    if (loop) {
        if (loop.nextLotTimer) {
            clearTimeout(loop.nextLotTimer);
            loop.nextLotTimer = undefined;
        }
        const wasRunning = loop.continuous || loop.running;
        loop.continuous = false;
        loop.running = false;
        loop.countdownVersion++;
        return wasRunning;
    }
    return false;
}
function clearRtmSession(lotId) {
    const sess = activeRtmSessions.get(lotId);
    if (sess) {
        clearTimeout(sess.timer);
        activeRtmSessions.delete(lotId);
    }
}
async function resolvePreviousTeamIdMapForSeason(seasonId) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: seasonId } });
    const teams = await prisma.franchiseTeam.findMany({ where: { seasonId } });
    const teamIdByCode = new Map(teams.map((t) => [t.code, t.id]));
    const prevRosterCodeByPlayerId = new Map();
    if (season && season.seasonNumber > 1) {
        const prevSeason = await prisma.leagueSeason.findFirst({
            where: {
                guildId: season.guildId,
                leagueCode: season.leagueCode || 'IPL',
                seasonNumber: season.seasonNumber - 1,
            },
        });
        if (prevSeason) {
            const prevRows = await prisma.teamRosterPlayer.findMany({
                where: { seasonId: prevSeason.id },
                include: { team: { select: { code: true } } },
            });
            for (const r of prevRows) {
                prevRosterCodeByPlayerId.set(r.playerId, r.team.code);
            }
        }
    }
    const leagueCode = (season?.leagueCode || 'IPL');
    const allPlayers = await prisma.cricketPlayer.findMany({
        select: { id: true, slug: true, country: true, defaultTeamCode: true, auctionSet: true },
    });
    const result = new Map();
    for (const p of allPlayers) {
        if (!isPlayerEligibleForLeague(p, leagueCode))
            continue;
        const code = prevRosterCodeByPlayerId.get(p.id) || getPlayerPreviousTeamCodeForLeague(p, leagueCode);
        if (code && teamIdByCode.has(code)) {
            result.set(p.id, teamIdByCode.get(code));
        }
    }
    return result;
}
function parseBidHistory(raw) {
    try {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
    }
    catch {
        return [];
    }
}
export async function buildAuctionPoolForSeason(seasonId, includeUnsold = false) {
    if (!includeUnsold && poolInitializedSeasons.has(seasonId)) {
        return 1;
    }
    const retainedOrSold = await prisma.teamRosterPlayer.findMany({
        where: { seasonId },
        select: { playerId: true },
    });
    const ownedIds = new Set(retainedOrSold.map((r) => r.playerId));
    // Scrub any stale pre-retention/pre-icon lots so retained or drafted-icon players never appear in the auction queue
    if (ownedIds.size > 0) {
        await prisma.auctionLot.deleteMany({
            where: {
                seasonId,
                playerId: { in: Array.from(ownedIds) },
                status: { in: ['QUEUED', 'UNSOLD'] },
            },
        });
    }
    await prisma.auctionLot.deleteMany({
        where: {
            seasonId,
            auctionSet: ICON_AUCTION_SET,
            status: { in: ['QUEUED', 'UNSOLD'] },
        },
    });
    // Clear stale pick-board shortlists on any already-finished (SOLD/UNSOLD) lots
    await prisma.auctionLot.updateMany({
        where: {
            seasonId,
            status: { in: ['SOLD', 'UNSOLD'] },
            nominatedByJson: { not: '[]' },
        },
        data: { nominatedByJson: '[]' },
    });
    const [seasonMeta, prevTeamIdByPlayerId] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { leagueCode: true } }),
        resolvePreviousTeamIdMapForSeason(seasonId),
    ]);
    const leagueCode = seasonMeta?.leagueCode || 'IPL';
    const existingLots = await prisma.auctionLot.findMany({
        where: { seasonId },
        include: {
            player: { select: { id: true, slug: true, country: true, defaultTeamCode: true, auctionSet: true, basePriceLakhs: true } },
        },
    });
    // Clean out any queued/unsold lots whose player does not belong to this league (e.g. Indian players in SA20/BBL)
    const ineligibleLotIds = existingLots
        .filter((l) => (l.status === 'QUEUED' || l.status === 'UNSOLD') && !isPlayerEligibleForLeague(l.player, leagueCode))
        .map((l) => l.id);
    if (ineligibleLotIds.length > 0) {
        await prisma.auctionLot.deleteMany({
            where: { id: { in: ineligibleLotIds } },
        });
    }
    const lotByPlayer = new Map(existingLots.filter((l) => !ineligibleLotIds.includes(l.id)).map((l) => [l.playerId, l]));
    const allRawPlayers = await prisma.cricketPlayer.findMany({
        where: {
            auctionSet: { not: ICON_AUCTION_SET },
        },
        select: { id: true, slug: true, country: true, defaultTeamCode: true, auctionSet: true, basePriceLakhs: true },
    });
    const allPlayers = allRawPlayers.filter((p) => isPlayerEligibleForLeague(p, leagueCode));
    const playerById = new Map(allPlayers.map((p) => [p.id, p]));
    // Backfill previousTeamId, updated auctionSet, & basePriceLakhs on queued lots if needed
    for (const l of lotByPlayer.values()) {
        if (l.status !== 'QUEUED')
            continue;
        const pSrc = playerById.get(l.playerId);
        const desiredPrev = prevTeamIdByPlayerId.get(l.playerId) ?? null;
        const mappedPrev = desiredPrev && l.previousTeamId !== desiredPrev ? desiredPrev : undefined;
        const nextSet = pSrc && pSrc.auctionSet !== l.auctionSet ? pSrc.auctionSet : undefined;
        const nextBase = pSrc && pSrc.basePriceLakhs !== l.basePriceLakhs ? pSrc.basePriceLakhs : undefined;
        if (mappedPrev || nextSet || nextBase) {
            await prisma.auctionLot.update({
                where: { id: l.id },
                data: {
                    ...(mappedPrev ? { previousTeamId: mappedPrev } : {}),
                    ...(nextSet ? { auctionSet: nextSet } : {}),
                    ...(nextBase ? { basePriceLakhs: nextBase } : {}),
                },
            });
        }
    }
    if (includeUnsold) {
        invalidateAuctionPoolBuildCache(seasonId);
        const resetRes = await prisma.auctionLot.updateMany({
            where: { seasonId, status: 'UNSOLD' },
            data: {
                status: 'QUEUED',
                currentBidLakhs: 0,
                highestTeamId: null,
                bidCount: 0,
                endsAt: null,
                bidHistoryJson: '[]',
            },
        });
        return resetRes.count;
    }
    const toQueue = allPlayers.filter((p) => !ownedIds.has(p.id) && !lotByPlayer.has(p.id));
    if (toQueue.length > 0) {
        await prisma.auctionLot.createMany({
            data: toQueue.map((p) => ({
                seasonId,
                playerId: p.id,
                auctionSet: p.auctionSet,
                basePriceLakhs: p.basePriceLakhs,
                previousTeamId: prevTeamIdByPlayerId.get(p.id) ?? null,
                currentBidLakhs: 0,
                status: 'QUEUED',
            })),
            skipDuplicates: true,
        });
    }
    if (poolInitializedSeasons.size >= MAX_POOL_INIT_CACHE) {
        poolInitializedSeasons.clear();
    }
    poolInitializedSeasons.add(seasonId);
    return await prisma.auctionLot.count({ where: { seasonId, status: 'QUEUED' } });
}
export async function buildLiveLotEmbed(lotId, opts) {
    const lot = await prisma.auctionLot.findUnique({
        where: { id: lotId },
        include: {
            player: true,
            highestTeam: true,
            season: { include: { auctionState: true } },
        },
    });
    if (!lot)
        return null;
    const p = lot.player;
    const prevTeam = lot.previousTeamId
        ? await prisma.franchiseTeam.findUnique({
            where: { id: lot.previousTeamId },
            include: {
                roster: {
                    where: { acquiredVia: { in: ['RETENTION', 'RTM'] } },
                    include: { player: true },
                },
            },
        })
        : null;
    const setLabel = AUCTION_SET_LABELS[lot.auctionSet] || lot.auctionSet;
    const leagueCode = lot.season.leagueCode || 'IPL';
    const leagueDef = getLeagueDefinition(leagueCode);
    const originTag = isPlayerOverseasForLeague(p.country, leagueCode)
        ? `✈️ Overseas (${p.country})`
        : `${leagueDef.homeFlag} ${p.country}${p.isUncapped ? ' (Uncapped)' : ' (Capped)'}`;
    const minNextBid = lot.highestTeamId && lot.currentBidLakhs > 0
        ? lot.currentBidLakhs + nextBidIncrementLakhs(lot.currentBidLakhs)
        : lot.basePriceLakhs;
    const history = parseBidHistory(lot.bidHistoryJson).slice(-5).reverse();
    const historyText = history.length > 0
        ? history.map((h) => `${h.teamEmoji} **${h.teamCode}** — ${formatLakhs(h.amountLakhs)}`).join('\n')
        : '*No bids placed yet — open at base price!*';
    const countdownLine = lot.status === 'ACTIVE' && lot.endsAt
        ? `⏱️ Gavel closes <t:${Math.floor(lot.endsAt.getTime() / 1000)}:R>`
        : lot.status === 'RTM_WINDOW'
            ? `🪪 **RIGHT TO MATCH (RTM) DECISION LIVE**${prevTeam ? ` — Waiting on ${prevTeam.emoji} **${prevTeam.code}**` : ''}`
            : lot.status === 'SOLD'
                ? `✅ **SOLD to ${lot.highestTeam?.emoji || ''} ${lot.highestTeam?.name || 'Franchise'} for ${formatLakhs(lot.currentBidLakhs)}!**`
                : lot.status === 'UNSOLD'
                    ? '❌ **UNSOLD — Moves to Accelerated Unsold Pool**'
                    : '⏸️ **Auction Paused**';
    let prevFranchiseLine = '';
    if (prevTeam) {
        let rtmStatusText = '';
        if (lot.season.rtmEnabled) {
            const lotBucket = classifyCoreRetentionBucket(p, leagueCode);
            const avail = computeTeamRtmAvailabilityFromRoster({
                teamCode: prevTeam.code,
                rtmCardsLeft: prevTeam.rtmCardsLeft,
                rtmEnabled: lot.season.rtmEnabled,
                maxOverseasRetentions: lot.season.maxOverseasRetentions,
                leagueCode,
                roster: prevTeam.roster,
            });
            rtmStatusText = avail.canRtmBucket(lotBucket)
                ? ` *(🪪 RTM Eligible — ${avail.slotsTag})*`
                : prevTeam.rtmCardsLeft > 0
                    ? ` *(🚫 RTM Blocked — ${avail.blockedReasonForBucket(lotBucket)})*`
                    : ` *(0 RTM Left)*`;
        }
        prevFranchiseLine = `\n**Previous Team:** ${prevTeam.emoji} **${prevTeam.code}**${rtmStatusText}`;
    }
    const embed = new EmbedBuilder()
        .setColor(lot.highestTeam?.colorHex ? lot.highestTeam.colorHex : '#F59E0B')
        .setTitle(`🔨 MEGA AUCTION | ${p.name}`)
        .setDescription(`**Set:** ${setLabel} • **Origin:** ${originTag} • **Age:** ${p.age}\n` +
        `**Role:** ${formatPlayerRoleTag(p)} • **Bat:** ${p.battingHand} • **Bowl:** ${formatBowlingStyleLabel(p.bowlingStyle)}` +
        prevFranchiseLine +
        `\n> 💬 **Active Bidders (\`@🔨 Auction Bidder\`): type a bid number directly in this channel!**\n` +
        `> *Examples: \`2\` (₹2 Cr) • \`4.5\` (₹4.50 Cr) • \`50\` / \`50l\` (₹50 L) • \`150\` (₹1.50 Cr) — 1 Active Bidder per franchise*\n\n` +
        `${countdownLine}`)
        .addFields({
        name: '📊 0–100 Scouting Ratings',
        value: `\`\`\`\n` +
            `OVR ${String(p.overallRating).padStart(2, ' ')} ${formatStatBar(p.overallRating)}   BAT ${String(p.battingOvr).padStart(2, ' ')}   BWL ${String(p.bowlingOvr).padStart(2, ' ')}\n` +
            `FLD ${String(p.fieldingOvr).padStart(2, ' ')} ${formatStatBar(p.fieldingOvr)}   WK  ${String(p.keepingOvr).padStart(2, ' ')}   TMP ${String(p.temperament).padStart(2, ' ')}\n` +
            `PaceBat ${p.batVsPace} | SpinBat ${p.batVsSpin} | Power ${p.batPower} | Timing ${p.batTiming}\n` +
            (p.bowlingCategory === 'FAST'
                ? `Speed ${p.paceSpeed} | Swing ${p.paceSwing} | Death ${p.paceDeath}\n`
                : p.bowlingCategory === 'SPIN'
                    ? `Turn ${p.spinTurn} | SpinCtrl ${p.spinControl}\n`
                    : '') +
            `\`\`\``,
    }, {
        name: '💰 Base Price',
        value: `**${formatLakhs(lot.basePriceLakhs)}**`,
        inline: true,
    }, {
        name: '🏷️ Current Highest Bid',
        value: lot.highestTeamId && lot.currentBidLakhs > 0
            ? `**${formatLakhs(lot.currentBidLakhs)}**\n${lot.highestTeam?.emoji || ''} **${lot.highestTeam?.code || ''}**`
            : `**None Yet** (Opens ${formatLakhs(lot.basePriceLakhs)})`,
        inline: true,
    }, {
        name: '➡️ Min Next Bid',
        value: `**${formatLakhs(minNextBid)}**`,
        inline: true,
    }, {
        name: '📜 Recent Bid Log',
        value: historyText,
    })
        .setFooter({ text: `CricVerse Number-Only Auction • Write Fallbacks: -sold | -unsold | -pause | -continue • Lot ID: ${lot.id.slice(-8)}` })
        .setTimestamp();
    const files = [];
    const fileName = `auction_lot_${p.slug}.png`;
    if (opts?.renderCard) {
        const cardBuf = await renderIplPlayerStatsCard({
            player: p,
            priceLakhs: lot.currentBidLakhs > 0 ? lot.currentBidLakhs : lot.basePriceLakhs,
            teamCode: lot.highestTeam?.code,
            teamName: lot.highestTeam?.name,
            teamLogoUrl: lot.highestTeam?.logoUrl,
        }).catch(() => null);
        if (cardBuf) {
            files.push(new AttachmentBuilder(cardBuf, { name: fileName }));
            embed.setImage(`attachment://${fileName}`);
        }
    }
    else if (opts?.keepAttachedCard) {
        // Preserve original `attachment://` binding so Discord never detaches it outside the embed on edit
        embed.setImage(`attachment://${fileName}`);
    }
    const disabled = lot.status !== 'ACTIVE';
    const adminRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`auc:sold:${lot.id}`)
        .setLabel('Sell Player Now (Admin)')
        .setStyle(ButtonStyle.Success)
        .setEmoji('✅')
        .setDisabled(disabled), new ButtonBuilder()
        .setCustomId(`auc:unsold:${lot.id}`)
        .setLabel('Skip / Unsold (Admin)')
        .setStyle(ButtonStyle.Danger)
        .setEmoji('⏭️')
        .setDisabled(disabled), new ButtonBuilder()
        .setCustomId(`auc:pause:${lot.id}`)
        .setLabel(lot.season.auctionState?.status === 'PAUSED' ? 'Resume (Admin)' : 'Pause / Stop (Admin)')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('⏸️'));
    return { embed, files, components: lot.status === 'ACTIVE' ? [adminRow] : [], lot };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForInFlightBids(seasonId, maxWaitMs = 4500) {
    const deadline = Date.now() + maxWaitMs;
    while ((pendingOpsBySeason.get(seasonId) ?? 0) > 0 && Date.now() < deadline) {
        await wait(40);
    }
}
async function waitAbortable(seasonId, lotId, myVersion, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (!isCountdownStillValid(seasonId, lotId, myVersion))
            return false;
        await wait(Math.min(100, Math.max(20, end - Date.now())));
    }
    await waitForInFlightBids(seasonId, 4500);
    return isCountdownStillValid(seasonId, lotId, myVersion);
}
async function fetchTextChannelCached(client, channelId) {
    const cached = client.channels.cache.get(channelId);
    const ch = cached ?? (await client.channels.fetch(channelId).catch(() => null));
    if (!ch || !('send' in ch) || typeof ch.send !== 'function')
        return null;
    return ch;
}
async function runGavelCountdown(client, seasonId, lotId, myVersion) {
    if (!isCountdownStillValid(seasonId, lotId, myVersion))
        return;
    const loop = activeSeasonLoops.get(seasonId);
    if (!loop)
        return;
    const lot = await prisma.auctionLot.findUnique({
        where: { id: lotId },
        include: {
            player: true,
            highestTeam: true,
            season: { include: { auctionState: true } },
        },
    });
    if (!isCountdownStillValid(seasonId, lotId, myVersion))
        return;
    if (!lot || lot.status !== 'ACTIVE' || lot.season.auctionState?.status === 'PAUSED')
        return;
    // Guard: if a bid extended endsAt beyond the countdown start, wait until the true gavel window
    const remainingUntilEnd = lot.endsAt ? lot.endsAt.getTime() - Date.now() : 0;
    if (remainingUntilEnd > 10_000) {
        if (!isCountdownStillValid(seasonId, lotId, myVersion))
            return;
        await scheduleLotAutoClose(client, seasonId, lotId, remainingUntilEnd, loop.guildId, loop.channelId);
        return;
    }
    const ch = await fetchTextChannelCached(client, loop.channelId);
    if (!isCountdownStillValid(seasonId, lotId, myVersion))
        return;
    if (!ch) {
        // Never silently instant-sell if channel fetch blips; retry countdown shortly
        await scheduleLotAutoClose(client, seasonId, lotId, 10_000, loop.guildId, loop.channelId);
        return;
    }
    const history = parseBidHistory(lot.bidHistoryJson);
    const lastBid = history.length > 0 ? history[history.length - 1] : null;
    if (!isCountdownStillValid(seasonId, lotId, myVersion))
        return;
    if (lot.highestTeam && lot.currentBidLakhs > 0) {
        const bidderMention = lastBid?.userId ? `<@${lastBid.userId}> ` : '';
        await ch
            .send(`⏳ **Going Once... Selling **${lot.player.name}** to ${bidderMention}(${lot.highestTeam.emoji} **${lot.highestTeam.code}**) for **${formatLakhs(lot.currentBidLakhs)}**...**`)
            .catch(() => { });
    }
    else {
        await ch.send(`⏭️ **No bids received. Going Once... Passing **${lot.player.name}**...**`).catch(() => { });
    }
    if (!(await waitAbortable(seasonId, lotId, myVersion, 2800)))
        return;
    await ch.send('**3...**').catch(() => { });
    if (!(await waitAbortable(seasonId, lotId, myVersion, 1800)))
        return;
    await ch.send('**2...**').catch(() => { });
    if (!(await waitAbortable(seasonId, lotId, myVersion, 1800)))
        return;
    await ch.send('**1...**').catch(() => { });
    if (!(await waitAbortable(seasonId, lotId, myVersion, 1500)))
        return;
    await settleActiveLot(client, seasonId, lotId, 'TIMER', { expectedVersion: myVersion });
}
async function scheduleLotAutoClose(client, seasonId, lotId, delayMs, guildId, channelId) {
    const lotMeta = guildId && channelId
        ? { guildId, channelId }
        : await prisma.auctionLot.findUnique({ where: { id: lotId }, select: { season: { select: { guildId: true } }, channelId: true } }).then((x) => ({
            guildId: x?.season?.guildId || '',
            channelId: x?.channelId || '',
        }));
    const loop = getOrCreateLoopState(seasonId, lotMeta.guildId, lotMeta.channelId);
    loop.activeLotId = lotId;
    if (loop.inactivityTimer) {
        clearTimeout(loop.inactivityTimer);
        loop.inactivityTimer = undefined;
    }
    const prevT = activeTimers.get(seasonId);
    if (prevT) {
        clearTimeout(prevT);
        activeTimers.delete(seasonId);
    }
    loop.countdownVersion++;
    const version = loop.countdownVersion;
    // Trigger the Going Once -> 3 -> 2 -> 1 sequence so a lot always completes a full gavel countdown
    const safeDelayMs = Math.max(10_000, delayMs);
    const idleWaitMs = Math.max(2000, safeDelayMs - 8000);
    const timer = setTimeout(() => {
        if (!isCountdownStillValid(seasonId, lotId, version))
            return;
        runGavelCountdown(client, seasonId, lotId, version).catch((err) => logger.error({ err, seasonId, lotId }, 'Error running auction gavel countdown'));
    }, idleWaitMs);
    loop.inactivityTimer = timer;
    activeTimers.set(seasonId, timer);
}
async function postTeamPursesSummary(client, seasonId, channelId) {
    const ch = (await client.channels.fetch(channelId).catch(() => null));
    if (!ch || !('send' in ch))
        return;
    const [season, teams, counts] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.franchiseTeam.findMany({ where: { seasonId }, orderBy: { code: 'asc' } }),
        prisma.teamRosterPlayer.groupBy({ by: ['teamId'], where: { seasonId }, _count: true }),
    ]);
    if (!season)
        return;
    const cntMap = new Map(counts.map((c) => [c.teamId, c._count]));
    const lines = teams.map((t) => {
        const rem = Math.max(0, t.totalPurseLakhs - t.spentLakhs);
        const cnt = cntMap.get(t.id) ?? 0;
        const rtmPart = season.rtmEnabled ? ` | 🪪 **${t.rtmCardsLeft}**` : '';
        return `${t.emoji} **${t.code.padEnd(4)}** — **${formatLakhs(rem)}** • Squad **${cnt}/${season.maxSquadSize}**${rtmPart}`;
    });
    const purseEmbed = new EmbedBuilder()
        .setColor('#0EA5E9')
        .setTitle('💼 Current Team Purses & Squads')
        .setDescription(lines.join('\n'));
    await ch.send({ embeds: [purseEmbed] }).catch(() => { });
}
async function findNextQueuedPool(seasonId, afterSetKey, pickedOnlyOverride) {
    const pickedOnly = pickedOnlyOverride ?? (await isSeasonPickedOnlyMode(seasonId));
    const counts = await prisma.auctionLot.groupBy({
        by: ['auctionSet'],
        where: {
            seasonId,
            status: 'QUEUED',
            ...(pickedOnly ? { nominatedByJson: { not: '[]' } } : {}),
        },
        _count: { _all: true },
    });
    const countMap = new Map(counts.map((c) => [c.auctionSet, c._count._all]));
    if (countMap.size === 0)
        return null;
    const order = [...AUCTION_SET_ORDER];
    const startIdx = afterSetKey ? Math.max(0, order.indexOf(afterSetKey) + 1) : 0;
    const searchOrder = [...order.slice(startIdx), ...order.slice(0, startIdx)];
    for (const key of searchOrder) {
        const cnt = countMap.get(key) ?? 0;
        if (cnt > 0)
            return { setKey: key, count: cnt };
    }
    const firstAny = counts[0];
    return firstAny ? { setKey: firstAny.auctionSet, count: firstAny._count._all } : null;
}
async function pickRandomQueuedLotFromPool(seasonId, setKey, pickedOnlyOverride) {
    const pickedOnly = pickedOnlyOverride ?? (await isSeasonPickedOnlyMode(seasonId));
    const ownedRows = await prisma.teamRosterPlayer.findMany({
        where: { seasonId },
        select: { playerId: true },
    });
    const ownedIds = ownedRows.map((r) => r.playerId);
    if (ownedIds.length > 0) {
        await prisma.auctionLot.deleteMany({
            where: { seasonId, playerId: { in: ownedIds }, status: 'QUEUED' },
        });
    }
    const lots = await prisma.auctionLot.findMany({
        where: {
            seasonId,
            status: 'QUEUED',
            auctionSet: setKey,
            ...(pickedOnly ? { nominatedByJson: { not: '[]' } } : {}),
        },
    });
    if (lots.length === 0)
        return null;
    return lots[Math.floor(Math.random() * lots.length)];
}
export async function announceAuctionPoolStart(client, guildId, seasonId, channelId, setKey, opts) {
    const ch = (await client.channels.fetch(channelId).catch(() => null));
    if (!ch || !('send' in ch))
        return;
    const pickedOnly = !opts?.isAcceleratedUnsold && (await isSeasonPickedOnlyMode(seasonId));
    const [cfg, poolCount, trackerId] = await Promise.all([
        prisma.guildConfig.findUnique({ where: { guildId }, select: { bidderRoleId: true } }),
        prisma.auctionLot.count({
            where: {
                seasonId,
                status: 'QUEUED',
                auctionSet: setKey,
                ...(pickedOnly ? { nominatedByJson: { not: '[]' } } : {}),
            },
        }),
        resolveAuctionTrackerChannelId(client, guildId, seasonId),
    ]);
    const poolLabel = AUCTION_SET_LABELS[setKey] || setKey;
    const bidderPing = cfg?.bidderRoleId ? `<@&${cfg.bidderRoleId}> ` : '';
    const heading = opts?.isAcceleratedUnsold
        ? `♻️ ACCELERATED UNSOLD ROUND — ${poolLabel}`
        : `📣 NOW PRESENTING POOL: ${poolLabel}`;
    const embed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle(heading)
        .setDescription(`• **Players in Pool:** **${poolCount}** (${pickedOnly ? '**manager-picked** 🎯 random draw' : 'drawn **randomly** from full pot'})\n` +
        `• **Bidding:** Active \`@🔨 Auction Bidder\` managers type bid numbers directly (` +
        '`2`, `4.5`, `50l`, `150`)\n' +
        (trackerId ? `• **Live Tracker:** Sold & Unsold outcomes post in <#${trackerId}>` : ''))
        .setFooter({ text: 'First player stepping up onto the auction block momentarily...' });
    await ch
        .send({
        content: `${bidderPing}🎬 **${poolLabel} IS STARTING NOW!**`,
        embeds: [embed],
        allowedMentions: cfg?.bidderRoleId ? { roles: [cfg.bidderRoleId] } : undefined,
    })
        .catch(() => { });
    await wait(1200);
}
async function promptAuctioneerAfterPoolComplete(client, seasonId, loop, finishedPoolKey) {
    const pickedOnly = await isSeasonPickedOnlyMode(seasonId);
    const [state, nextPool, totalUnsold, soldInPool, unsoldInPool, guild] = await Promise.all([
        prisma.auctionState.findUnique({ where: { seasonId } }),
        findNextQueuedPool(seasonId, finishedPoolKey, pickedOnly),
        prisma.auctionLot.count({ where: { seasonId, status: 'UNSOLD' } }),
        prisma.auctionLot.count({ where: { seasonId, auctionSet: finishedPoolKey, status: 'SOLD' } }),
        prisma.auctionLot.count({ where: { seasonId, auctionSet: finishedPoolKey, status: 'UNSOLD' } }),
        client.guilds.fetch(loop.guildId).catch(() => null),
    ]);
    const ownerId = loop.startedByUserId || state?.startedByUserId || guild?.ownerId || '';
    const finishedLabel = AUCTION_SET_LABELS[finishedPoolKey] || finishedPoolKey;
    await prisma.auctionState
        .updateMany({
        where: { seasonId },
        data: { status: 'PAUSED', currentLotId: null },
    })
        .catch(() => { });
    const ch = (await client.channels.fetch(loop.channelId).catch(() => null));
    if (!ch || !('send' in ch))
        return;
    const nextLine = nextPool
        ? `**Up Next:** **${AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey}** (**${nextPool.count}** ${pickedOnly ? 'picked ' : ''}players)`
        : totalUnsold > 0
            ? `**All ${pickedOnly ? 'Picked ' : ''}Pools Complete!** ♻️ Teams can still pick more players via \`/auction pick\` or run **Unsold Nominations** (**${totalUnsold}** unsold)!`
            : '🏆 **All Pools Complete!** No queued or unsold players remain.';
    const embed = new EmbedBuilder()
        .setColor('#8B5CF6')
        .setTitle(`🏁 Pool Completed: ${finishedLabel}`)
        .setDescription(`• **Pool Summary:** **${soldInPool}** Sold • **${unsoldInPool}** Unsold\n` +
        `• ${nextLine}\n\n` +
        (!nextPool && totalUnsold > 0
            ? `🎟️ Managers: Click **Pick From Pools** (\`-pick\`) OR **Pick My 5 Unsold** (\`-nominate\`) for Re-Auction!\n` +
                `• Mandatory Squad Rule: **15 players min** (**₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L** per empty slot locked) • Needs? Run \`/auction helper\` (\`-aihelper\`)!\n` +
                (ownerId ? `👑 <@${ownerId}> — Click **Start Nominated Re-Auction** or type \`-reauction\` once teams submit their picks! *(Pause: \`-halt\`)*` : '')
            : ownerId
                ? `👑 <@${ownerId}> — Click **Start Next Pool** (or type \`-nextpool\` / \`-continue\`) or **Halt For Now** (\`-halt\`).\n*(Managers can also run \`-pick\` first to shortlist players!)*`
                : '👑 Auctioneer — Start the next pool (`-nextpool` / `-continue`) or halt (`-halt`).'));
    const row = new ActionRowBuilder();
    if (nextPool) {
        const shortNext = (AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey).slice(0, 40);
        row.addComponents(new ButtonBuilder()
            .setCustomId(`auc:pool_next:${seasonId}:${nextPool.setKey}:${ownerId}`)
            .setLabel(`Start ${shortNext}`)
            .setStyle(ButtonStyle.Success)
            .setEmoji('▶️'), new ButtonBuilder()
            .setCustomId(`auc:poolpick_open:${seasonId}`)
            .setLabel('Pick From Pools')
            .setStyle(ButtonStyle.Primary)
            .setEmoji('🎟️'), new ButtonBuilder()
            .setCustomId(`auc:pool_halt:${seasonId}:${ownerId}`)
            .setLabel('Halt For Now')
            .setStyle(ButtonStyle.Secondary)
            .setEmoji('⏸️'));
    }
    else {
        row.addComponents(new ButtonBuilder()
            .setCustomId(`auc:poolpick_open:${seasonId}`)
            .setLabel('Pick From Pools')
            .setStyle(ButtonStyle.Primary)
            .setEmoji('🎟️'));
        if (totalUnsold > 0) {
            row.addComponents(new ButtonBuilder()
                .setCustomId(`auc:nom_open:${seasonId}`)
                .setLabel(`Pick My ${MAX_UNSOLD_NOMINATIONS_PER_TEAM} Unsold`)
                .setStyle(ButtonStyle.Success)
                .setEmoji('🎟️'), new ButtonBuilder()
                .setCustomId(`auc:pool_unsold_nominated:${seasonId}:${ownerId}`)
                .setLabel('Start Nominated Re-Auction')
                .setStyle(ButtonStyle.Success)
                .setEmoji('♻️'), new ButtonBuilder()
                .setCustomId(`auc:pool_halt:${seasonId}:${ownerId}`)
                .setLabel('Halt For Now')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji('⏸️'));
        }
    }
    await ch
        .send({
        content: ownerId ? `<@${ownerId}>` : undefined,
        embeds: [embed],
        components: row.components.length > 0 ? [row] : [],
        allowedMentions: ownerId ? { users: [ownerId] } : undefined,
    })
        .catch(() => { });
}
async function maybeScheduleNextContinuousLot(client, seasonId) {
    const loop = activeSeasonLoops.get(seasonId);
    if (!loop || !loop.continuous || !loop.running)
        return;
    if (loop.nextLotTimer) {
        clearTimeout(loop.nextLotTimer);
        loop.nextLotTimer = undefined;
    }
    const activePool = loop.activePool || loop.setFilter;
    if (activePool) {
        const pickedOnly = !loop.isAcceleratedUnsold && (await isSeasonPickedOnlyMode(seasonId));
        const remainingInPool = await prisma.auctionLot.count({
            where: {
                seasonId,
                status: 'QUEUED',
                auctionSet: activePool,
                ...(pickedOnly ? { nominatedByJson: { not: '[]' } } : {}),
            },
        });
        if (remainingInPool === 0) {
            loop.continuous = false;
            loop.running = false;
            await promptAuctioneerAfterPoolComplete(client, seasonId, loop, activePool);
            return;
        }
    }
    const ch = (await client.channels.fetch(loop.channelId).catch(() => null));
    const poolLabel = activePool ? AUCTION_SET_LABELS[activePool] || activePool : 'Current Pool';
    if (ch && 'send' in ch) {
        await ch.send(`⏳ Next random player from **${poolLabel}** in **2 seconds...**`).catch(() => { });
    }
    loop.nextLotTimer = setTimeout(async () => {
        const latestLoop = activeSeasonLoops.get(seasonId);
        if (!latestLoop || !latestLoop.continuous || !latestLoop.running)
            return;
        const st = await prisma.auctionState.findUnique({ where: { seasonId } });
        if (st?.status === 'PAUSED' || st?.status === 'RTM_WINDOW' || st?.currentLotId)
            return;
        const poolTarget = latestLoop.activePool || latestLoop.setFilter;
        const res = await startNextQueuedLot({
            client,
            seasonId,
            guildId: latestLoop.guildId,
            channelId: latestLoop.channelId,
            setFilter: poolTarget,
            continuous: true,
            announcePool: false,
            startedByUserId: latestLoop.startedByUserId || st?.startedByUserId || undefined,
            isAcceleratedUnsold: latestLoop.isAcceleratedUnsold,
        });
        if (!res.success && ch && 'send' in ch) {
            latestLoop.continuous = false;
            latestLoop.running = false;
            await ch.send(res.message).catch(() => { });
        }
    }, 2000);
}
export async function startNextQueuedLot(opts) {
    await buildAuctionPoolForSeason(opts.seasonId, false);
    const existingLoop = activeSeasonLoops.get(opts.seasonId);
    const guildObj = opts.client.guilds.cache.get(opts.guildId) || null;
    if (guildObj && !existingLoop?.biddersSynced) {
        await syncAllSeasonBidders(guildObj, opts.seasonId, opts.guildId).catch(() => 0);
    }
    return withSeasonAuctionLock(opts.seasonId, async () => {
        const activeExisting = await prisma.auctionLot.findFirst({
            where: { seasonId: opts.seasonId, status: { in: ['ACTIVE', 'RTM_WINDOW'] } },
            include: { player: true },
        });
        if (activeExisting) {
            return {
                success: false,
                message: activeExisting.status === 'RTM_WINDOW'
                    ? `🪪 **${activeExisting.player.name}** is currently in an **RTM Window**! Resolve RTM before calling the next lot.`
                    : `⚠️ **${activeExisting.player.name}** is already live on the auction block! Settle or pass this lot first.`,
            };
        }
        let nextLot = null;
        let resolvedPoolKey;
        const pickedOnly = !opts.isAcceleratedUnsold && (await isSeasonPickedOnlyMode(opts.seasonId));
        if (opts.specificPlayerId || opts.specificPlayerQuery) {
            const p = opts.specificPlayerId
                ? await prisma.cricketPlayer.findUnique({ where: { id: opts.specificPlayerId } })
                : await findPlayerByQuery(opts.specificPlayerQuery);
            if (!p) {
                return { success: false, message: `❌ Player \`${opts.specificPlayerQuery || opts.specificPlayerId}\` not found.` };
            }
            if (p.auctionSet === ICON_AUCTION_SET) {
                return {
                    success: false,
                    message: `👑 **${p.name}** is a Franchise Icon Legend and cannot be placed in the regular player auction.`,
                };
            }
            const seasonLeagueMeta = await prisma.leagueSeason.findUnique({
                where: { id: opts.seasonId },
                select: { leagueCode: true },
            });
            const activeLgCode = seasonLeagueMeta?.leagueCode || 'IPL';
            if (!isPlayerEligibleForLeague(p, activeLgCode)) {
                const lg = getLeagueDefinition(activeLgCode);
                return {
                    success: false,
                    message: `🚫 **${p.name}** (${p.country}) does not play in **${lg.shortName}** and cannot be called in this league's auction!`,
                };
            }
            const alreadyOwned = await prisma.teamRosterPlayer.findUnique({
                where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: p.id } },
                include: { team: true },
            });
            if (alreadyOwned) {
                return {
                    success: false,
                    message: `❌ **${p.name}** is already on ${alreadyOwned.team.emoji} **${alreadyOwned.team.name}** (${alreadyOwned.acquiredVia}).`,
                };
            }
            const prevMap = await resolvePreviousTeamIdMapForSeason(opts.seasonId);
            const mappedPrevId = prevMap.get(p.id) ?? null;
            nextLot = await prisma.auctionLot.upsert({
                where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: p.id } },
                update: {
                    status: 'QUEUED',
                    currentBidLakhs: 0,
                    highestTeamId: null,
                    previousTeamId: mappedPrevId,
                    bidCount: 0,
                    endsAt: null,
                    bidHistoryJson: '[]',
                    nominatedByJson: '[]',
                },
                create: {
                    seasonId: opts.seasonId,
                    playerId: p.id,
                    auctionSet: p.auctionSet,
                    basePriceLakhs: p.basePriceLakhs,
                    previousTeamId: mappedPrevId,
                    status: 'QUEUED',
                },
            });
            resolvedPoolKey = nextLot.auctionSet;
        }
        else {
            const requestedSet = opts.setFilter ? resolveAuctionSetKey(opts.setFilter) || opts.setFilter : null;
            if (requestedSet) {
                resolvedPoolKey = requestedSet;
                nextLot = await pickRandomQueuedLotFromPool(opts.seasonId, requestedSet, pickedOnly);
            }
            else {
                const nextPool = await findNextQueuedPool(opts.seasonId, undefined, pickedOnly);
                if (nextPool) {
                    resolvedPoolKey = nextPool.setKey;
                    nextLot = await pickRandomQueuedLotFromPool(opts.seasonId, nextPool.setKey, pickedOnly);
                }
            }
        }
        if (!nextLot || !resolvedPoolKey) {
            const requestedLabel = opts.setFilter ? AUCTION_SET_LABELS[resolveAuctionSetKey(opts.setFilter) || opts.setFilter] || opts.setFilter : null;
            if (pickedOnly) {
                await prisma.auctionState.upsert({
                    where: { seasonId: opts.seasonId },
                    update: { status: 'PAUSED', currentLotId: null },
                    create: { seasonId: opts.seasonId, guildId: opts.guildId, status: 'PAUSED' },
                });
                return {
                    success: false,
                    message: requestedLabel
                        ? `🎯 No manager-picked players remain in **${requestedLabel}**! Managers can pick who they want with \`-pick ${requestedLabel}\` or \`/auction pick\` (or Admin can switch \`/auction poolmode all\`).`
                        : `🎯 No manager-picked players are in any pool yet!\nManagers: run **` + '`-pick`' + `** or **` + '`/auction pick`' + `** (or click **🎟️ Pick From Pools** in \`/pools\`) to shortlist players from each pool — or Admin can run \`/auction poolmode all\` to include every player.`,
                };
            }
            if (requestedLabel) {
                return {
                    success: false,
                    message: `ℹ️ No queued players remain in **${requestedLabel}**. Use \`/pools\` to inspect remaining pools or \`/auction unsold\` for the Unsold Round.`,
                };
            }
            await prisma.auctionState.upsert({
                where: { seasonId: opts.seasonId },
                update: { status: 'COMPLETED', currentLotId: null },
                create: { seasonId: opts.seasonId, guildId: opts.guildId, status: 'COMPLETED' },
            });
            return {
                success: false,
                message: '🏁 All queued players in the auction pool have been processed! Use `/auction unsold` to bring back unsold players.',
            };
        }
        if (opts.announcePool) {
            await announceAuctionPoolStart(opts.client, opts.guildId, opts.seasonId, opts.channelId, resolvedPoolKey, {
                isAcceleratedUnsold: opts.isAcceleratedUnsold,
            });
        }
        const state = await prisma.auctionState.upsert({
            where: { seasonId: opts.seasonId },
            update: {
                status: 'ACTIVE',
                channelId: opts.channelId,
                currentLotId: nextLot.id,
                currentSet: nextLot.auctionSet,
                ...(opts.startedByUserId ? { startedByUserId: opts.startedByUserId } : {}),
            },
            create: {
                seasonId: opts.seasonId,
                guildId: opts.guildId,
                status: 'ACTIVE',
                channelId: opts.channelId,
                currentLotId: nextLot.id,
                currentSet: nextLot.auctionSet,
                startedByUserId: opts.startedByUserId ?? null,
            },
        });
        await prisma.leagueSeason.update({
            where: { id: opts.seasonId },
            data: { status: 'AUCTION', retentionLocked: true },
        });
        // Estimate +2s for PNG card rendering & Discord upload so <t:R> aligns with actual live window
        const estimatedEndsAt = new Date(Date.now() + state.autoTimerSeconds * 1000 + 2000);
        await prisma.auctionLot.update({
            where: { id: nextLot.id },
            data: {
                status: 'ACTIVE',
                channelId: opts.channelId,
                endsAt: estimatedEndsAt,
            },
        });
        const rendered = await buildLiveLotEmbed(nextLot.id, { renderCard: true });
        if (!rendered)
            return { success: false, message: '❌ Failed to render lot.' };
        const channel = await fetchTextChannelCached(opts.client, opts.channelId);
        let sentMsgId = null;
        if (channel) {
            const sent = await channel.send({
                embeds: [rendered.embed],
                files: rendered.files,
                components: rendered.components,
            });
            sentMsgId = sent.id;
        }
        // Start the full timer strictly after the card is visible in Discord
        const realEndsAt = new Date(Date.now() + state.autoTimerSeconds * 1000);
        await prisma.auctionLot.update({
            where: { id: nextLot.id },
            data: {
                ...(sentMsgId ? { messageId: sentMsgId } : {}),
                endsAt: realEndsAt,
            },
        });
        const loop = getOrCreateLoopState(opts.seasonId, opts.guildId, opts.channelId);
        const isSingleCall = Boolean(opts.specificPlayerId || opts.specificPlayerQuery);
        loop.continuous = isSingleCall ? false : Boolean(opts.continuous);
        loop.isAcceleratedUnsold = isSingleCall ? false : Boolean(opts.isAcceleratedUnsold);
        loop.setFilter = opts.setFilter;
        loop.activePool = resolvedPoolKey;
        loop.activeLotId = nextLot.id;
        loop.biddersSynced = true;
        if (opts.startedByUserId)
            loop.startedByUserId = opts.startedByUserId;
        loop.running = true;
        await scheduleLotAutoClose(opts.client, opts.seasonId, nextLot.id, state.autoTimerSeconds * 1000, opts.guildId, opts.channelId);
        const poolTitle = AUCTION_SET_LABELS[resolvedPoolKey] || resolvedPoolKey;
        return {
            success: true,
            lotId: nextLot.id,
            message: `🔨 Brought **${rendered.lot.player.name}** from **${poolTitle}** onto the auction block!` +
                (loop.continuous ? ' *(Auto-advances through this pool; will ask you before next pool)*' : ''),
        };
    });
}
export async function placeAuctionBid(opts) {
    return withSeasonAuctionLock(opts.seasonId, async () => {
        const [season, lot] = await Promise.all([
            prisma.leagueSeason.findUnique({
                where: { id: opts.seasonId },
                include: { auctionState: true },
            }),
            opts.lotId
                ? prisma.auctionLot.findUnique({ where: { id: opts.lotId }, include: { player: true } })
                : prisma.auctionLot.findFirst({ where: { seasonId: opts.seasonId, status: 'ACTIVE' }, include: { player: true } }),
        ]);
        if (!season)
            return { success: false, message: '❌ Season not found.' };
        if (season.auctionState?.status === 'PAUSED') {
            return { success: false, message: '⏸️ Auction is currently **PAUSED**. Wait for the auctioneer to resume.' };
        }
        if (season.auctionState?.status === 'RTM_WINDOW') {
            return { success: false, message: '🪪 RTM decision window is open! Finish the RTM prompt before bidding.', noActiveLot: Boolean(opts.rawBidText && !opts.lotId) };
        }
        if (!lot || lot.status !== 'ACTIVE') {
            return { success: false, message: '❌ No active auction lot is open right now.', noActiveLot: true };
        }
        let team = null;
        if (opts.teamOverride && opts.isAdmin) {
            const code = resolveTeamCode(opts.teamOverride);
            if (!code)
                return { success: false, message: `❌ Unknown IPL team \`${opts.teamOverride}\`.` };
            team = await prisma.franchiseTeam.findUnique({
                where: { seasonId_code: { seasonId: season.id, code } },
            });
            if (!team) {
                return { success: false, message: `❌ Team \`${code}\` not found in this season.` };
            }
        }
        else {
            const bidderCheck = await resolveAuthorizedAuctionBidder(season.id, opts.userId, opts.client.guilds.cache.get(season.guildId));
            if (!bidderCheck.authorized || !bidderCheck.team) {
                return {
                    success: false,
                    message: bidderCheck.error || '❌ Only designated **Franchise Bidders** (`@🔨 Auction Bidder`) can bid!',
                };
            }
            team = bidderCheck.team;
        }
        const txResult = await prisma.$transaction(async (tx) => {
            const freshLot = await tx.auctionLot.findUnique({
                where: { id: lot.id },
                include: { player: true },
            });
            if (!freshLot || freshLot.status !== 'ACTIVE') {
                return { success: false, message: '❌ This lot has already closed!', noActiveLot: true };
            }
            const freshTeam = await tx.franchiseTeam.findUniqueOrThrow({
                where: { id: team.id },
                include: {
                    roster: {
                        select: { player: { select: { country: true, isOverseas: true } } },
                    },
                },
            });
            const roster = freshTeam.roster;
            if (freshLot.highestTeamId === freshTeam.id) {
                return { success: false, message: `⏳ ${freshTeam.emoji} **${freshTeam.name}** already holds the highest bid!` };
            }
            const refLakhs = freshLot.highestTeamId && freshLot.currentBidLakhs > 0
                ? freshLot.currentBidLakhs
                : freshLot.basePriceLakhs;
            let resolvedExplicit = opts.explicitAmountLakhs;
            if (!resolvedExplicit && opts.rawBidText) {
                const parsed = parseAuctionChatBidLakhs(opts.rawBidText, refLakhs);
                if (!parsed) {
                    return { success: false, message: '❌ Invalid bid amount.', notABid: true };
                }
                resolvedExplicit = parsed;
            }
            const minRequired = freshLot.highestTeamId && freshLot.currentBidLakhs > 0
                ? freshLot.currentBidLakhs + nextBidIncrementLakhs(freshLot.currentBidLakhs)
                : freshLot.basePriceLakhs;
            const targetBid = resolvedExplicit
                ? resolvedExplicit
                : opts.jumpIncrementLakhs
                    ? (freshLot.highestTeamId ? freshLot.currentBidLakhs : freshLot.basePriceLakhs) + opts.jumpIncrementLakhs
                    : minRequired;
            if (targetBid < minRequired) {
                return {
                    success: false,
                    message: `❌ Bid too low! Minimum valid bid right now is **${formatLakhs(minRequired)}**.`,
                };
            }
            if (roster.length >= season.maxSquadSize) {
                return {
                    success: false,
                    message: `❌ ${freshTeam.emoji} **${freshTeam.name}** has already hit the max squad limit of **${season.maxSquadSize} players**.`,
                };
            }
            const league = getLeagueForTeamCode(freshTeam.code);
            const overseasCount = roster.filter((r) => isPlayerOverseasForLeague(r.player.country, league.code)).length;
            if (isPlayerOverseasForLeague(freshLot.player.country, league.code) && overseasCount >= season.maxOverseasSquad) {
                return {
                    success: false,
                    message: `❌ Overseas cap reached (${overseasCount}/${season.maxOverseasSquad}) for ${freshTeam.emoji} **${freshTeam.name}**!`,
                };
            }
            const guard = computeMaxSafeSpendLakhs({
                totalPurseLakhs: freshTeam.totalPurseLakhs,
                spentLakhs: freshTeam.spentLakhs,
                currentSquadCount: roster.length,
                minSquadSize: season.minSquadSize,
            });
            if (targetBid > guard.maxSafeSpendLakhs) {
                return {
                    success: false,
                    message: `❌ Purse reserve guard! ${freshTeam.emoji} **${freshTeam.name}** has **${formatLakhs(guard.remainingPurseLakhs)}** left, ` +
                        `must reserve **${formatLakhs(guard.mandatoryReserveLakhs)}** for remaining squad slots (min ${season.minSquadSize}).\n` +
                        `Max safe bid: **${formatLakhs(guard.maxSafeSpendLakhs)}**.`,
                };
            }
            const nowMs = Date.now();
            const history = parseBidHistory(freshLot.bidHistoryJson);
            history.push({
                teamCode: freshTeam.code,
                teamEmoji: freshTeam.emoji,
                amountLakhs: targetBid,
                userId: opts.userId,
                bidAtMs: nowMs,
            });
            const prevRemMs = freshLot.endsAt ? freshLot.endsAt.getTime() - nowMs : 0;
            const minEndsAt = nowMs + 15_000;
            const nextEndsAt = freshLot.endsAt
                ? new Date(Math.max(freshLot.endsAt.getTime(), minEndsAt))
                : new Date(minEndsAt);
            const extendedFromCountdown = prevRemMs <= 10_000;
            // Atomic compare-and-swap ensures no settled, RTM, or stale lot state can ever be overwritten
            const updated = await tx.auctionLot.updateMany({
                where: {
                    id: freshLot.id,
                    status: 'ACTIVE',
                    bidCount: freshLot.bidCount,
                    currentBidLakhs: freshLot.currentBidLakhs,
                },
                data: {
                    currentBidLakhs: targetBid,
                    highestTeamId: freshTeam.id,
                    bidCount: { increment: 1 },
                    endsAt: nextEndsAt,
                    bidHistoryJson: JSON.stringify(history.slice(-20)),
                },
            });
            if (updated.count !== 1) {
                return { success: false, message: '⚠️ Lot state changed — please re-bid cleanly!' };
            }
            return {
                success: true,
                lotId: freshLot.id,
                endsAtMs: nextEndsAt.getTime(),
                channelId: freshLot.channelId,
                extendedFromCountdown,
                bidEcho: `✅ **Highest bid: ${formatLakhs(targetBid)}** by <@${opts.userId}> (${freshTeam.emoji} **${freshTeam.code}**)` +
                    (extendedFromCountdown ? ' • ⏱️ *Timer reset to 15s!*' : ''),
                message: `🔨 ${freshTeam.emoji} **${freshTeam.name}** bids **${formatLakhs(targetBid)}** for **${freshLot.player.name}**!`,
            };
        }, PRISMA_INTERACTIVE_TX_OPTS);
        if (!txResult.success) {
            return {
                success: false,
                message: txResult.message,
                noActiveLot: 'noActiveLot' in txResult ? txResult.noActiveLot : false,
                notABid: 'notABid' in txResult ? txResult.notABid : false,
            };
        }
        // Abort any running countdown immediately so settleActiveLot cannot fire for the superseded bid
        clearLotTimer(season.id);
        triggerAsyncLotEmbedRefresh(opts.client, lot.id);
        if (txResult.channelId && txResult.bidEcho) {
            const ch = await fetchTextChannelCached(opts.client, txResult.channelId);
            if (ch) {
                await ch.send(txResult.bidEcho).catch(() => { });
            }
        }
        await scheduleLotAutoClose(opts.client, season.id, lot.id, Math.max(2000, txResult.endsAtMs - Date.now()), season.guildId, txResult.channelId || undefined);
        return { success: true, message: txResult.message, lotId: lot.id, bidEcho: txResult.bidEcho };
    });
}
function triggerAsyncLotEmbedRefresh(client, lotId) {
    refreshDirtyLots.add(lotId);
    if (refreshInFlightByLot.has(lotId))
        return;
    const worker = (async () => {
        try {
            while (refreshDirtyLots.has(lotId)) {
                refreshDirtyLots.delete(lotId);
                await refreshLotMessage(client, lotId).catch(() => { });
            }
        }
        finally {
            refreshInFlightByLot.delete(lotId);
        }
    })();
    refreshInFlightByLot.set(lotId, worker);
}
async function flushAndRefreshLotMessage(client, lotId) {
    refreshDirtyLots.delete(lotId);
    const inflight = refreshInFlightByLot.get(lotId);
    if (inflight) {
        await inflight.catch(() => { });
    }
    await refreshLotMessage(client, lotId);
}
export async function refreshLotMessage(client, lotId) {
    const lotMeta = await prisma.auctionLot.findUnique({
        where: { id: lotId },
        select: { channelId: true, messageId: true },
    });
    if (!lotMeta || !lotMeta.channelId || !lotMeta.messageId)
        return;
    const channel = (client.channels?.cache?.get?.(lotMeta.channelId) ??
        (await client.channels?.fetch?.(lotMeta.channelId).catch(() => null)));
    if (!channel || !('messages' in channel))
        return;
    const msg = channel.messages?.cache?.get?.(lotMeta.messageId) ??
        (await channel.messages?.fetch?.(lotMeta.messageId).catch(() => null));
    if (!msg)
        return;
    const hasEmbeddedImage = Boolean(msg.embeds?.[0]?.image?.url || msg.attachments.size > 0);
    const rendered = await buildLiveLotEmbed(lotId, hasEmbeddedImage ? { keepAttachedCard: true } : { renderCard: true });
    if (!rendered)
        return;
    await msg
        .edit({
        embeds: [rendered.embed],
        components: rendered.components,
        ...(rendered.files.length > 0 ? { files: rendered.files } : {}),
    })
        .catch(() => { });
}
/**
 * Atomically transitions an ACTIVE/RTM_WINDOW lot into SOLD inside an existing transaction,
 * creating the roster row, deducting purse/RTM card, and clearing AuctionState.currentLotId.
 */
async function commitLotSaleInTx(tx, seasonId, lotId, opts) {
    const lot = await tx.auctionLot.findUnique({
        where: { id: lotId },
        include: { player: true },
    });
    if (!lot || (lot.status !== 'ACTIVE' && lot.status !== 'RTM_WINDOW')) {
        return { kind: 'CLOSED', message: '⚠️ Lot already settled.' };
    }
    if (opts.expectedBidCount !== undefined && lot.bidCount !== opts.expectedBidCount) {
        return { kind: 'CLOSED', message: '⚠️ New bid arrived right before gavel — keeping lot active!' };
    }
    const existingOwner = await tx.teamRosterPlayer.findUnique({
        where: { seasonId_playerId: { seasonId, playerId: lot.playerId } },
        include: { team: true },
    });
    if (existingOwner) {
        await tx.auctionLot.delete({ where: { id: lot.id } });
        await tx.auctionState.updateMany({
            where: { seasonId },
            data: { status: 'ACTIVE', currentLotId: null },
        });
        return {
            kind: 'ALREADY_OWNED',
            alreadyOwnedBy: `${existingOwner.team.emoji} **${existingOwner.team.name}** (${existingOwner.acquiredVia})`,
            channelId: lot.channelId,
            message: `⚠️ **${lot.player.name}** was already signed/retained by ${existingOwner.team.emoji} **${existingOwner.team.name}** — stale auction lot cleared with ₹0 charged!`,
        };
    }
    const soldGuard = await tx.auctionLot.updateMany({
        where: {
            id: lot.id,
            status: { in: ['ACTIVE', 'RTM_WINDOW'] },
            ...(opts.expectedBidCount !== undefined ? { bidCount: opts.expectedBidCount } : {}),
        },
        data: {
            status: 'SOLD',
            highestTeamId: opts.winnerTeamId,
            currentBidLakhs: opts.finalPriceLakhs,
            soldAt: new Date(),
            endsAt: null,
            nominatedByJson: '[]',
        },
    });
    if (soldGuard.count !== 1) {
        return { kind: 'CLOSED', message: '⚠️ Lot already settled.' };
    }
    const winningTeam = await tx.franchiseTeam.findUniqueOrThrow({ where: { id: opts.winnerTeamId } });
    await tx.teamRosterPlayer.create({
        data: {
            seasonId,
            teamId: winningTeam.id,
            playerId: lot.playerId,
            acquiredVia: opts.acquiredVia,
            priceLakhs: opts.finalPriceLakhs,
        },
    });
    await tx.franchiseTeam.update({
        where: { id: winningTeam.id },
        data: {
            spentLakhs: { increment: opts.finalPriceLakhs },
            ...(opts.acquiredVia === 'RTM'
                ? { rtmCardsLeft: Math.max(0, winningTeam.rtmCardsLeft - 1) }
                : {}),
        },
    });
    await tx.auctionState.updateMany({
        where: { seasonId },
        data: { status: 'ACTIVE', currentLotId: null },
    });
    const seasonRow = await tx.leagueSeason.findUniqueOrThrow({ where: { id: seasonId } });
    const squadCount = await tx.teamRosterPlayer.count({ where: { teamId: winningTeam.id } });
    const newRemaining = winningTeam.totalPurseLakhs - (winningTeam.spentLakhs + opts.finalPriceLakhs);
    const newRtmLeft = opts.acquiredVia === 'RTM' ? Math.max(0, winningTeam.rtmCardsLeft - 1) : winningTeam.rtmCardsLeft;
    const headerVerb = opts.acquiredVia === 'RTM' ? '🪪 **RTM MATCHED!**' : '🔨 **SOLD!**';
    return {
        kind: 'SOLD',
        channelId: lot.channelId,
        guildId: seasonRow.guildId,
        winningTeam,
        player: lot.player,
        finalPriceLakhs: opts.finalPriceLakhs,
        acquiredVia: opts.acquiredVia,
        remainingPurseLakhs: newRemaining,
        squadCount,
        maxSquadSize: seasonRow.maxSquadSize,
        rtmCardsLeft: newRtmLeft,
        rtmEnabled: seasonRow.rtmEnabled,
        message: `${headerVerb} **${lot.player.name}** ${opts.acquiredVia === 'RTM' ? 'retained via RTM by' : 'sold to'} ${winningTeam.emoji} **${winningTeam.name}** for **${formatLakhs(opts.finalPriceLakhs)}**!` +
            (opts.extraNote ? `\n${opts.extraNote}` : '') +
            `\n💰 ${winningTeam.code} Purse Left: **${formatLakhs(newRemaining)}**` +
            (opts.acquiredVia === 'RTM' ? ` • 🪪 RTM Cards Left: **${newRtmLeft}**` : ''),
    };
}
async function publishLotSaleOutcome(client, seasonId, lotId, outcome) {
    if (outcome.kind === 'CLOSED') {
        return { success: false, message: outcome.message };
    }
    if (outcome.kind === 'ALREADY_OWNED') {
        if (outcome.channelId) {
            const ch = await fetchTextChannelCached(client, outcome.channelId);
            if (ch)
                await ch.send(outcome.message).catch(() => { });
        }
        await maybeScheduleNextContinuousLot(client, seasonId);
        return { success: true, message: outcome.message };
    }
    await flushAndRefreshLotMessage(client, lotId);
    await logSoldTrackerEvent({
        client,
        guildId: outcome.guildId,
        seasonId,
        player: outcome.player,
        team: outcome.winningTeam,
        priceLakhs: outcome.finalPriceLakhs,
        acquiredVia: outcome.acquiredVia,
        remainingPurseLakhs: outcome.remainingPurseLakhs,
        squadCount: outcome.squadCount,
        maxSquadSize: outcome.maxSquadSize,
        rtmCardsLeft: outcome.rtmCardsLeft,
        rtmEnabled: outcome.rtmEnabled,
    });
    if (outcome.channelId) {
        const ch = await fetchTextChannelCached(client, outcome.channelId);
        if (ch) {
            const soldCard = await renderIplPlayerStatsCard({
                player: outcome.player,
                priceLakhs: outcome.finalPriceLakhs,
                teamCode: outcome.winningTeam.code,
                teamName: outcome.winningTeam.name,
                teamLogoUrl: outcome.winningTeam.logoUrl,
            }).catch(() => null);
            if (soldCard) {
                const prefix = outcome.acquiredVia === 'RTM' ? '🪪 RTM MATCHED!' : '🔨 SOLD!';
                const fileName = `sold_${outcome.player.slug}.png`;
                const att = new AttachmentBuilder(soldCard, { name: fileName });
                const soldEmbed = new EmbedBuilder()
                    .setColor(outcome.winningTeam.colorHex)
                    .setTitle(`${prefix} ${outcome.player.name} → ${outcome.winningTeam.emoji} ${outcome.winningTeam.code}`)
                    .setDescription(outcome.message)
                    .setImage(`attachment://${fileName}`);
                const embedsToSend = [soldEmbed];
                const filesToSend = [att];
                if (outcome.finalPriceLakhs >= 800) {
                    const gCfgNews = await prisma.guildConfig
                        .findUnique({ where: { guildId: outcome.guildId }, select: { newspaperEnabled: true } })
                        .catch(() => null);
                    const prevRecord = gCfgNews?.newspaperEnabled === false
                        ? null
                        : await prisma.auctionLot
                            .findFirst({
                            where: { seasonId, status: 'SOLD', id: { not: lotId } },
                            orderBy: { currentBidLakhs: 'desc' },
                            select: { currentBidLakhs: true },
                        })
                            .catch(() => null);
                    const brokeRecord = !prevRecord?.currentBidLakhs || outcome.finalPriceLakhs > prevRecord.currentBidLakhs;
                    if (gCfgNews?.newspaperEnabled !== false && (brokeRecord || outcome.finalPriceLakhs >= 1200)) {
                        const [portrait, logoImg] = await Promise.all([
                            loadPlayerPortraitImage(outcome.player.name).catch(() => null),
                            loadTeamLogoImage(outcome.winningTeam.code, outcome.winningTeam.logoUrl).catch(() => null),
                        ]);
                        const gazetteBuf = await renderNewspaperFrontPage({
                            variant: brokeRecord ? 'CLASSIC_GAZETTE' : 'TRANSFER_ARCHIVES',
                            masthead: 'THE CRICVERSE GAZETTE',
                            volumeText: 'Mega Auction Wire',
                            ribbonTitle: 'THE AUCTION ARCHIVES',
                            editionText: `${outcome.winningTeam.code} EDITION`,
                            headlineTop: brokeRecord ? 'AUCTION RECORD' : 'BLOCKBUSTER DEAL',
                            headlineMain: brokeRecord ? 'SHATTERED!' : 'SIGNED BIG!',
                            subhead: `${outcome.player.name.toUpperCase()} SOLD FOR ${formatLakhs(outcome.finalPriceLakhs).toUpperCase()}!`,
                            kicker: brokeRecord
                                ? 'A RECORD-BREAKING DEAL IN THIS MEGA AUCTION.'
                                : `FRANCHISE STATEMENT SIGNING BY ${outcome.winningTeam.code}.`,
                            bodyText: `${outcome.player.name} was acquired by ${outcome.winningTeam.name} (${outcome.acquiredVia === 'RTM' ? 'via RTM match' : 'in a fierce bidding war'}) for a staggering ${formatLakhs(outcome.finalPriceLakhs)}, leaving ${formatLakhs(outcome.remainingPurseLakhs)} in purse.`,
                            detailsTitle: 'RECORD DETAILS',
                            detailsRows: [
                                { label: 'ROLE', value: `${formatPlayerRoleTag(outcome.player)} (${outcome.player.overallRating} OVR)` },
                                { label: 'PLAYER', value: outcome.player.name },
                                { label: 'DESTINATION', value: outcome.winningTeam.name },
                                { label: 'TRANSFER FEE', value: formatLakhs(outcome.finalPriceLakhs), highlight: true },
                            ],
                            heroImage: portrait,
                            emblemImage: logoImg,
                            emblemFallback: outcome.winningTeam.code,
                            photoCaption: `${outcome.player.name} UNVEILED BY ${outcome.winningTeam.name}`,
                            leftWireTitle: 'AUCTION DESK',
                            leftWireLines: [
                                `ACQUIRED VIA: ${outcome.acquiredVia === 'RTM' ? 'RTM CARD MATCH' : 'OPEN BIDDING WAR'}`,
                                `PURSE REMAINING: ${formatLakhs(outcome.remainingPurseLakhs)}`,
                                `SQUAD DEPTH: ${outcome.squadCount}/${outcome.maxSquadSize} SIGNED`,
                            ],
                            rightWireTitle: 'PLAYER DOSSIER',
                            rightWireLines: [
                                `ORIGIN: ${outcome.player.isOverseas ? outcome.player.country.toUpperCase() : 'INDIA'}`,
                                `RATING: BAT ${outcome.player.battingOvr} / BOWL ${outcome.player.bowlingOvr}`,
                                `BASE PRICE: ${formatLakhs(outcome.player.basePriceLakhs)}`,
                            ],
                            footerImprint: 'THE CRICVERSE GAZETTE • THE AUCTION ARCHIVES',
                        }).catch(() => null);
                        if (gazetteBuf) {
                            const gName = `auction_gazette_${outcome.player.slug}.png`;
                            filesToSend.push(new AttachmentBuilder(gazetteBuf, { name: gName }));
                            embedsToSend.push(new EmbedBuilder()
                                .setColor(brokeRecord ? '#9E2A2B' : '#7A1C1C')
                                .setTitle(`📰 THE AUCTION ARCHIVES: ${outcome.player.name.toUpperCase()} → ${outcome.winningTeam.code}`)
                                .setImage(`attachment://${gName}`));
                        }
                    }
                }
                await ch.send({ embeds: embedsToSend, files: filesToSend }).catch(() => { });
            }
            else {
                await ch.send(outcome.message).catch(() => { });
            }
            await postTeamPursesSummary(client, seasonId, outcome.channelId);
        }
    }
    await maybeScheduleNextContinuousLot(client, seasonId);
    return { success: true, message: outcome.message };
}
async function finalizeLotAwardLocked(client, seasonId, lotId, opts) {
    if (opts.expectedRtmPhase) {
        const currentSess = activeRtmSessions.get(lotId);
        if (!currentSess || currentSess.phase !== opts.expectedRtmPhase) {
            return { success: false, message: '⚠️ RTM phase already transitioned.' };
        }
    }
    clearRtmSession(lotId);
    const outcome = await prisma.$transaction((tx) => commitLotSaleInTx(tx, seasonId, lotId, opts), PRISMA_INTERACTIVE_TX_OPTS);
    return await publishLotSaleOutcome(client, seasonId, lotId, outcome);
}
async function finalizeLotAward(client, seasonId, lotId, opts) {
    return withSeasonAuctionLock(seasonId, () => finalizeLotAwardLocked(client, seasonId, lotId, opts));
}
function buildRtmPromptEmbed(opts) {
    return new EmbedBuilder()
        .setColor(opts.colorHex)
        .setTitle(opts.title)
        .setDescription(opts.description)
        .setFooter({ text: opts.footer });
}
function buildRtmFinalMatchPayload(sess, newCounterBidLakhs, deadlineMs) {
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`auc:rtm_final_match:${sess.lotId}`)
        .setLabel(`Match ${formatLakhs(newCounterBidLakhs)} (${sess.prevTeamCode})`)
        .setStyle(ButtonStyle.Success)
        .setEmoji('🪪'), new ButtonBuilder()
        .setCustomId(`auc:rtm_decline:${sess.lotId}`)
        .setLabel(`Pass → ${sess.winningTeamCode} Wins`)
        .setStyle(ButtonStyle.Danger)
        .setEmoji('❌'));
    const unix = Math.floor(deadlineMs / 1000);
    const embed = buildRtmPromptEmbed({
        colorHex: sess.prevTeamColorHex,
        title: `🔥 COUNTER-BID RAISED! | ${sess.playerName}`,
        description: `${sess.winningTeamEmoji} **${sess.winningTeamName}** exercised their IPL counter right and raised the bid to **${formatLakhs(newCounterBidLakhs)}**!\n\n` +
            `${sess.prevTeamEmoji} **${sess.prevTeamName}** — do you want to match **${formatLakhs(newCounterBidLakhs)}**? Respond <t:${unix}:R>:\n` +
            `> 💬 **Type \`yes\` (match ${formatLakhs(newCounterBidLakhs)}) or \`no\` (pass) in chat**, run \`-rtm yes\` / \`-rtm no\`, or click a button below!`,
        footer: `40s Final RTM Decision for ${sess.prevTeamCode} • Both Chat & Buttons Active`,
    });
    return { embeds: [embed], components: [row] };
}
function buildRtmCounterPayload(sess, winTeam, prevTeam, maxSafeSpendLakhs, deadlineMs) {
    const base = sess.baseWinningBidLakhs;
    const counterRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:0`)
        .setLabel(`Hold ${formatLakhs(base)}`)
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('✋'), new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:50`)
        .setLabel(`+₹50 L (${formatLakhs(base + 50)})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(base + 50 > maxSafeSpendLakhs), new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:100`)
        .setLabel(`+₹1 Cr (${formatLakhs(base + 100)})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(base + 100 > maxSafeSpendLakhs), new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:200`)
        .setLabel(`+₹2 Cr (${formatLakhs(base + 200)})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(base + 200 > maxSafeSpendLakhs));
    const unix = Math.floor(deadlineMs / 1000);
    const counterEmbed = buildRtmPromptEmbed({
        colorHex: winTeam.colorHex,
        title: `🪪 RTM INVOKED! Counter Opportunity for ${winTeam.emoji} ${winTeam.code}`,
        description: `${prevTeam.emoji} **${prevTeam.name}** exercised their RTM on **${sess.playerName}** at **${formatLakhs(base)}**!\n\n` +
            `🔥 **IPL Counter-Bid Rule:** ${winTeam.emoji} **${winTeam.name}** can make **ONE final raise** <t:${unix}:R> *(Max Safe: ${formatLakhs(maxSafeSpendLakhs)})* or Hold:\n` +
            `> 💬 **Type \`hold\`, \`+50l\`, \`+1cr\`, \`+2cr\` (or any higher price) in chat**, run \`-rtm hold|+1cr\`, or click a button below!`,
        footer: `40s Counter-Raise Window for ${winTeam.code} • Both Chat & Buttons Active`,
    });
    return { embeds: [counterEmbed], components: [counterRow] };
}
function armRtmSessionTimeout(client, sess, timeoutMs) {
    clearTimeout(sess.timer);
    sess.deadlineMs = Date.now() + timeoutMs;
    const expectedPhase = sess.phase;
    sess.timer = setTimeout(() => {
        void (async () => {
            try {
                if (expectedPhase === 'DECIDE_RTM') {
                    await finalizeLotAward(client, sess.seasonId, sess.lotId, {
                        winnerTeamId: sess.winningTeamId,
                        finalPriceLakhs: sess.baseWinningBidLakhs,
                        acquiredVia: 'AUCTION',
                        extraNote: `${sess.prevTeamEmoji} **${sess.prevTeamCode}** declined / timed out on RTM.`,
                        expectedRtmPhase: 'DECIDE_RTM',
                    });
                }
                else if (expectedPhase === 'COUNTER_RAISE') {
                    await finalizeLotAward(client, sess.seasonId, sess.lotId, {
                        winnerTeamId: sess.prevTeamId,
                        finalPriceLakhs: sess.baseWinningBidLakhs,
                        acquiredVia: 'RTM',
                        extraNote: `${sess.winningTeamCode} held their bid (no counter-raise).`,
                        expectedRtmPhase: 'COUNTER_RAISE',
                    });
                }
                else {
                    await finalizeLotAward(client, sess.seasonId, sess.lotId, {
                        winnerTeamId: sess.winningTeamId,
                        finalPriceLakhs: sess.counterBidLakhs,
                        acquiredVia: 'AUCTION',
                        extraNote: `${sess.prevTeamEmoji} **${sess.prevTeamCode}** timed out on matching counter-bid.`,
                        expectedRtmPhase: 'FINAL_MATCH',
                    });
                }
            }
            catch (err) {
                logger.error({ err, lotId: sess.lotId, expectedPhase }, 'Error auto-closing RTM timeout');
            }
        })();
    }, timeoutMs);
}
async function createAndRegisterDecideRtmSession(client, params) {
    clearRtmSession(params.lotId);
    const sess = {
        lotId: params.lotId,
        seasonId: params.seasonId,
        channelId: params.channelId,
        messageId: params.messageId,
        prevTeamId: params.prevTeam.id,
        prevTeamCode: params.prevTeam.code,
        prevTeamName: params.prevTeam.name,
        prevTeamEmoji: params.prevTeam.emoji,
        prevTeamColorHex: params.prevTeam.colorHex,
        prevTeamRoleId: params.prevTeam.roleId,
        winningTeamId: params.winTeam.id,
        winningTeamCode: params.winTeam.code,
        winningTeamName: params.winTeam.name,
        winningTeamEmoji: params.winTeam.emoji,
        winningTeamColorHex: params.winTeam.colorHex,
        winningTeamRoleId: params.winTeam.roleId,
        playerName: params.playerName,
        baseWinningBidLakhs: params.bidLakhs,
        counterBidLakhs: params.bidLakhs,
        phase: 'DECIDE_RTM',
        deadlineMs: params.deadlineMs,
        timer: setTimeout(() => { }, 60_000),
    };
    activeRtmSessions.set(params.lotId, sess);
    armRtmSessionTimeout(client, sess, Math.max(5000, params.deadlineMs - Date.now()));
    return sess;
}
export async function settleActiveLot(client, seasonId, lotId, reason, settleOpts) {
    // Synchronously cancel active countdown immediately when an admin clicks Sell/Skip
    if (reason !== 'TIMER') {
        const loop = activeSeasonLoops.get(seasonId);
        if (loop && loop.activeLotId === lotId && !activeRtmSessions.has(lotId)) {
            clearLotTimer(seasonId);
        }
    }
    return withSeasonAuctionLock(seasonId, async () => {
        if (reason === 'TIMER' && settleOpts?.expectedVersion !== undefined) {
            if (!isCountdownStillValid(seasonId, lotId, settleOpts.expectedVersion)) {
                return { success: false, message: '⏱️ Bid received right before gavel — timer extended!' };
            }
        }
        const preCheckLot = await prisma.auctionLot.findUnique({
            where: { id: lotId },
            include: { player: true },
        });
        if (preCheckLot?.status === 'RTM_WINDOW') {
            if (reason === 'TIMER') {
                return { success: false, message: '🪪 RTM decision window is active.' };
            }
            clearRtmSession(lotId);
            if (reason === 'ADMIN_SOLD' && preCheckLot.highestTeamId && preCheckLot.currentBidLakhs > 0) {
                return await finalizeLotAwardLocked(client, seasonId, lotId, {
                    winnerTeamId: preCheckLot.highestTeamId,
                    finalPriceLakhs: preCheckLot.currentBidLakhs,
                    acquiredVia: 'AUCTION',
                    extraNote: `⚖️ Settled early during RTM window${settleOpts?.actorUserId ? ` by <@${settleOpts.actorUserId}>` : ''}.`,
                });
            }
            await prisma.$transaction(async (tx) => {
                await tx.auctionLot.updateMany({
                    where: { id: lotId, status: 'RTM_WINDOW' },
                    data: { status: 'UNSOLD', endsAt: null, nominatedByJson: '[]' },
                });
                await tx.auctionState.updateMany({
                    where: { seasonId },
                    data: { status: 'ACTIVE', currentLotId: null },
                });
            }, PRISMA_INTERACTIVE_TX_OPTS);
            clearLotTimer(seasonId);
            await flushAndRefreshLotMessage(client, lotId);
            return {
                success: true,
                message: `♻️ Cleared stuck RTM window and marked **${preCheckLot.player.name}** UNSOLD.`,
            };
        }
        const check = await prisma.$transaction(async (tx) => {
            const season = await tx.leagueSeason.findUniqueOrThrow({ where: { id: seasonId } });
            const lot = await tx.auctionLot.findUnique({
                where: { id: lotId },
                include: { player: true, highestTeam: true },
            });
            if (!lot || lot.status !== 'ACTIVE') {
                return { kind: 'CLOSED', message: '⚠️ Lot already settled.' };
            }
            if (reason === 'ADMIN_SOLD' && settleOpts?.expectedBidCount !== undefined && lot.bidCount !== settleOpts.expectedBidCount) {
                return {
                    kind: 'CLOSED',
                    message: '⏳ A new bid just arrived after your confirmation opened! Instant-sell cancelled so the bid stands.',
                };
            }
            const remainingMs = lot.endsAt ? lot.endsAt.getTime() - Date.now() : 0;
            if (reason === 'TIMER' && remainingMs > 1800) {
                return {
                    kind: 'RESCHEDULE',
                    remainingMs,
                    guildId: season.guildId,
                    channelId: lot.channelId,
                };
            }
            const existingOwner = await tx.teamRosterPlayer.findUnique({
                where: { seasonId_playerId: { seasonId, playerId: lot.playerId } },
                include: { team: true },
            });
            if (existingOwner) {
                await tx.auctionLot.delete({ where: { id: lot.id } });
                await tx.auctionState.updateMany({
                    where: { seasonId },
                    data: { status: 'ACTIVE', currentLotId: null },
                });
                return {
                    kind: 'ALREADY_OWNED',
                    channelId: lot.channelId,
                    message: `⚠️ **${lot.player.name}** was already retained/signed by ${existingOwner.team.emoji} **${existingOwner.team.name}**! Stale lot removed.`,
                };
            }
            if (reason === 'ADMIN_SOLD') {
                if (!lot.highestTeamId || lot.currentBidLakhs <= 0) {
                    return {
                        kind: 'NO_BIDS_BLOCKED',
                        message: '❌ Cannot sell a player with no bids yet! Use **Skip / Unsold** instead.',
                    };
                }
            }
            const forceUnsold = reason === 'ADMIN_UNSOLD' || !lot.highestTeamId || lot.currentBidLakhs <= 0;
            if (forceUnsold) {
                const unsoldUpd = await tx.auctionLot.updateMany({
                    where: { id: lot.id, status: 'ACTIVE', bidCount: lot.bidCount },
                    data: { status: 'UNSOLD', endsAt: null, nominatedByJson: '[]' },
                });
                if (unsoldUpd.count !== 1) {
                    return { kind: 'CLOSED', message: '⚠️ Lot state changed — retry.' };
                }
                await tx.auctionState.updateMany({
                    where: { seasonId },
                    data: { status: 'ACTIVE', currentLotId: null },
                });
                return {
                    kind: 'UNSOLD',
                    channelId: lot.channelId,
                    guildId: season.guildId,
                    player: lot.player,
                    message: `❌ **UNSOLD!** **${lot.player.name}** goes into the Unsold Pool.`,
                };
            }
            // Check IRL IPL RTM eligibility (strict slot lock: 3 Capped IND + 1 Foreigner + 1 Uncapped IND)
            let rtmBlockedNote;
            if (season.rtmEnabled && lot.previousTeamId && lot.previousTeamId !== lot.highestTeamId) {
                const prevTeam = await tx.franchiseTeam.findUnique({ where: { id: lot.previousTeamId } });
                if (prevTeam && prevTeam.rtmCardsLeft > 0) {
                    const prevRoster = await tx.teamRosterPlayer.findMany({
                        where: { teamId: prevTeam.id },
                        include: { player: true },
                    });
                    const league = getLeagueForTeamCode(prevTeam.code);
                    const leagueCode = season.leagueCode || league.code;
                    const prevOs = prevRoster.filter((r) => isPlayerOverseasForLeague(r.player.country, leagueCode)).length;
                    const lotBucket = classifyCoreRetentionBucket(lot.player, leagueCode);
                    const avail = computeTeamRtmAvailabilityFromRoster({
                        teamCode: prevTeam.code,
                        rtmCardsLeft: prevTeam.rtmCardsLeft,
                        rtmEnabled: season.rtmEnabled,
                        maxOverseasRetentions: season.maxOverseasRetentions,
                        leagueCode,
                        roster: prevRoster,
                    });
                    const guard = computeMaxSafeSpendLakhs({
                        totalPurseLakhs: prevTeam.totalPurseLakhs,
                        spentLakhs: prevTeam.spentLakhs,
                        currentSquadCount: prevRoster.length,
                        minSquadSize: season.minSquadSize,
                    });
                    const underSquad = prevRoster.length < season.maxSquadSize;
                    const underOs = !isPlayerOverseasForLeague(lot.player.country, leagueCode) || prevOs < season.maxOverseasSquad;
                    const underCategory = avail.canRtmBucket(lotBucket);
                    if (!underCategory) {
                        rtmBlockedNote = `🪪 *${prevTeam.code} could not use RTM (${avail.blockedReasonForBucket(lotBucket)}; remaining RTM: ${avail.slotsTag}).*`;
                    }
                    else if (!underSquad || !underOs || guard.maxSafeSpendLakhs < lot.currentBidLakhs) {
                        const reasonStr = !underSquad
                            ? 'squad full'
                            : !underOs
                                ? 'overseas cap reached'
                                : `max safe purse ${formatLakhs(guard.maxSafeSpendLakhs)}`;
                        rtmBlockedNote = `🪪 *${prevTeam.code} could not use RTM (${reasonStr}).*`;
                    }
                    else {
                        const rtmWindowMs = RTM_DECIDE_WINDOW_MS;
                        const rtmDeadline = new Date(Date.now() + rtmWindowMs);
                        const rtmUpd = await tx.auctionLot.updateMany({
                            where: { id: lot.id, status: 'ACTIVE', bidCount: lot.bidCount },
                            data: { status: 'RTM_WINDOW', endsAt: rtmDeadline },
                        });
                        if (rtmUpd.count !== 1) {
                            return { kind: 'CLOSED', message: '⚠️ Lot state changed.' };
                        }
                        await tx.auctionState.updateMany({
                            where: { seasonId },
                            data: { status: 'RTM_WINDOW' },
                        });
                        return {
                            kind: 'RTM',
                            lot,
                            prevTeam,
                            winningTeam: lot.highestTeam,
                            prevMaxSafeLakhs: guard.maxSafeSpendLakhs,
                            rtmDeadlineMs: rtmDeadline.getTime(),
                        };
                    }
                }
            }
            // Single-transaction atomic direct sale eliminates any gap between settle check and award write
            const adminNote = reason === 'ADMIN_SOLD'
                ? `⚖️ *Gavel closed by Auctioneer${settleOpts?.actorUserId ? ` (<@${settleOpts.actorUserId}>)` : ''}.*`
                : undefined;
            const combinedNote = [rtmBlockedNote, adminNote].filter(Boolean).join('\n') || undefined;
            const directOutcome = await commitLotSaleInTx(tx, seasonId, lot.id, {
                winnerTeamId: lot.highestTeamId,
                finalPriceLakhs: lot.currentBidLakhs,
                acquiredVia: 'AUCTION',
                extraNote: combinedNote,
                expectedBidCount: lot.bidCount,
            });
            return {
                kind: 'DIRECT_SOLD_COMMITTED',
                outcome: directOutcome,
            };
        }, PRISMA_INTERACTIVE_TX_OPTS);
        if (check.kind === 'NO_BIDS_BLOCKED')
            return { success: false, message: check.message };
        if (check.kind === 'RESCHEDULE') {
            await scheduleLotAutoClose(client, seasonId, lotId, check.remainingMs, check.guildId, check.channelId || undefined);
            return { success: false, message: '⏱️ Bid received right before gavel — timer extended!' };
        }
        clearLotTimer(seasonId);
        if (check.kind === 'CLOSED')
            return { success: false, message: check.message };
        if (check.kind === 'ALREADY_OWNED') {
            if (check.channelId) {
                const ch = await fetchTextChannelCached(client, check.channelId);
                if (ch)
                    await ch.send(check.message).catch(() => { });
            }
            await maybeScheduleNextContinuousLot(client, seasonId);
            return { success: true, message: check.message };
        }
        if (check.kind === 'UNSOLD') {
            await flushAndRefreshLotMessage(client, lotId);
            if (check.channelId) {
                const ch = await fetchTextChannelCached(client, check.channelId);
                if (ch)
                    await ch.send(check.message).catch(() => { });
            }
            await logUnsoldTrackerEvent({
                client,
                guildId: check.guildId,
                seasonId,
                player: check.player,
            });
            await maybeScheduleNextContinuousLot(client, seasonId);
            return { success: true, message: check.message };
        }
        if (check.kind === 'DIRECT_SOLD_COMMITTED') {
            return await publishLotSaleOutcome(client, seasonId, lotId, check.outcome);
        }
        // Enter live 40s RTM decision window (supports both Chat Yes/No & Buttons)
        await flushAndRefreshLotMessage(client, lotId);
        const { lot, prevTeam, winningTeam, prevMaxSafeLakhs, rtmDeadlineMs } = check;
        const chId = lot.channelId;
        if (!chId) {
            return await finalizeLotAwardLocked(client, seasonId, lotId, {
                winnerTeamId: winningTeam.id,
                finalPriceLakhs: lot.currentBidLakhs,
                acquiredVia: 'AUCTION',
            });
        }
        const ch = await fetchTextChannelCached(client, chId);
        const prevBidderId = getEffectiveBidderId(prevTeam);
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId(`auc:rtm_use:${lot.id}`)
            .setLabel(`Yes — Use RTM (${formatLakhs(lot.currentBidLakhs)})`)
            .setStyle(ButtonStyle.Primary)
            .setEmoji('🪪'), new ButtonBuilder()
            .setCustomId(`auc:rtm_decline:${lot.id}`)
            .setLabel('No — Decline RTM')
            .setStyle(ButtonStyle.Danger)
            .setEmoji('❌'));
        const unix = Math.floor(rtmDeadlineMs / 1000);
        const rtmEmbed = buildRtmPromptEmbed({
            colorHex: prevTeam.colorHex,
            title: `🪪 DO YOU WANT TO USE RTM? | ${lot.player.name}`,
            description: `${winningTeam.emoji} **${winningTeam.name}** holds the winning hammer at **${formatLakhs(lot.currentBidLakhs)}**!\n\n` +
                `${prevTeam.emoji} **${prevTeam.name}** (**${prevTeam.rtmCardsLeft} RTM Card${prevTeam.rtmCardsLeft === 1 ? '' : 's'} Left** • Max Safe: **${formatLakhs(prevMaxSafeLakhs)}**):\n` +
                `⏱️ **40s Decision Ends:** <t:${unix}:R>\n\n` +
                `> 💬 **${prevTeam.code} Bidder:** Type **\`yes\`** (Use RTM) or **\`no\`** (Decline) right here in chat, run \`-rtm yes\` / \`-rtm no\`, or click the buttons below!`,
            footer: '40s RTM Window • Both Chat & Buttons Active • Winning bidder gets 1 IPL counter-raise if invoked',
        });
        let promptMsgId = null;
        if (ch) {
            const sent = await ch
                .send({
                content: prevBidderId ? `<@${prevBidderId}> (${prevTeam.emoji} **${prevTeam.code}**) — Do you want to use **RTM** on **${lot.player.name}**? (**40s** — say \`yes\`/\`no\` or click button)` : undefined,
                embeds: [rtmEmbed],
                components: [row],
                allowedMentions: prevBidderId ? { users: [prevBidderId] } : undefined,
            })
                .catch(() => null);
            promptMsgId = sent?.id ?? null;
        }
        await createAndRegisterDecideRtmSession(client, {
            lotId: lot.id,
            seasonId,
            channelId: chId,
            messageId: promptMsgId,
            playerName: lot.player.name,
            bidLakhs: lot.currentBidLakhs,
            deadlineMs: rtmDeadlineMs,
            prevTeam,
            winTeam: winningTeam,
        });
        return {
            success: true,
            message: `🪪 Entered **40s RTM Window**! ${prevTeam.emoji} **${prevTeam.code}** can reply **yes/no** in chat or click buttons for **${lot.player.name}** at **${formatLakhs(lot.currentBidLakhs)}**.`,
        };
    });
}
export async function handleRtmButtonInteraction(opts) {
    const cachedSess = activeRtmSessions.get(opts.lotId);
    const seasonId = cachedSess?.seasonId ??
        (await prisma.auctionLot.findUnique({ where: { id: opts.lotId }, select: { seasonId: true } }))?.seasonId;
    if (!seasonId) {
        return { success: false, message: '⚠️ This RTM decision window has already closed.' };
    }
    return withSeasonAuctionLock(seasonId, async () => {
        let sess = activeRtmSessions.get(opts.lotId);
        if (!sess) {
            // Recovery fallback when Render restarted or DB remained in RTM_WINDOW after in-memory session cleared
            const dbLot = await prisma.auctionLot.findUnique({
                where: { id: opts.lotId },
                include: { player: true },
            });
            if (dbLot?.status === 'RTM_WINDOW') {
                const owner = await prisma.teamRosterPlayer.findUnique({
                    where: { seasonId_playerId: { seasonId: dbLot.seasonId, playerId: dbLot.playerId } },
                    include: { team: true },
                });
                if (owner) {
                    await prisma.auctionLot.delete({ where: { id: dbLot.id } });
                    await prisma.auctionState.updateMany({
                        where: { seasonId: dbLot.seasonId },
                        data: { status: 'ACTIVE', currentLotId: null },
                    });
                    return {
                        success: true,
                        message: `⚠️ **${dbLot.player.name}** was already retained/signed by ${owner.team.emoji} **${owner.team.name}** — stuck RTM cleared!`,
                        updatePayload: {
                            embeds: [
                                buildRtmPromptEmbed({
                                    colorHex: owner.team.colorHex,
                                    title: `⚠️ STALE LOT CLEARED — ${dbLot.player.name}`,
                                    description: `**${dbLot.player.name}** already belongs to ${owner.team.emoji} **${owner.team.name}**. Auction unblocked!`,
                                    footer: 'Run /auction next or /auction start to continue',
                                }),
                            ],
                            components: [],
                        },
                    };
                }
                // Rehydrate DECIDE_RTM session if bot restarted while the RTM window is still open
                if (dbLot.previousTeamId &&
                    dbLot.highestTeamId &&
                    dbLot.currentBidLakhs > 0 &&
                    dbLot.endsAt &&
                    dbLot.endsAt.getTime() > Date.now() &&
                    (opts.action === 'rtm_use' || opts.action === 'rtm_decline')) {
                    const [pTeam, wTeam] = await Promise.all([
                        prisma.franchiseTeam.findUnique({ where: { id: dbLot.previousTeamId } }),
                        prisma.franchiseTeam.findUnique({ where: { id: dbLot.highestTeamId } }),
                    ]);
                    if (pTeam && wTeam && dbLot.channelId) {
                        sess = await createAndRegisterDecideRtmSession(opts.client, {
                            lotId: dbLot.id,
                            seasonId: dbLot.seasonId,
                            channelId: dbLot.channelId,
                            messageId: null,
                            playerName: dbLot.player.name,
                            bidLakhs: dbLot.currentBidLakhs,
                            deadlineMs: dbLot.endsAt.getTime(),
                            prevTeam: pTeam,
                            winTeam: wTeam,
                        });
                    }
                }
                if (!sess && dbLot.highestTeamId && dbLot.currentBidLakhs > 0) {
                    const res = await finalizeLotAwardLocked(opts.client, dbLot.seasonId, dbLot.id, {
                        winnerTeamId: dbLot.highestTeamId,
                        finalPriceLakhs: dbLot.currentBidLakhs,
                        acquiredVia: 'AUCTION',
                        extraNote: 'Recovered expired RTM session cleanly.',
                    });
                    return {
                        success: res.success,
                        message: res.message,
                        updatePayload: {
                            embeds: [
                                buildRtmPromptEmbed({
                                    colorHex: '#22C55E',
                                    title: `✅ RTM WINDOW RESOLVED — ${dbLot.player.name}`,
                                    description: res.message,
                                    footer: 'Auction Lot Settled',
                                }),
                            ],
                            components: [],
                        },
                    };
                }
            }
            if (!sess) {
                return { success: false, message: '⚠️ This RTM decision window has already closed.' };
            }
        }
        // Freeze timeout while processing inside lock; restore with safe grace if rejected
        clearTimeout(sess.timer);
        const activeSess = sess;
        const restoreTimerIfRejected = () => {
            if (activeRtmSessions.get(activeSess.lotId) === activeSess) {
                armRtmSessionTimeout(opts.client, activeSess, Math.max(4000, activeSess.deadlineMs - Date.now()));
            }
        };
        const [season, prevTeam, winTeam] = await Promise.all([
            prisma.leagueSeason.findUnique({ where: { id: activeSess.seasonId } }),
            prisma.franchiseTeam.findUnique({ where: { id: activeSess.prevTeamId } }),
            prisma.franchiseTeam.findUnique({ where: { id: activeSess.winningTeamId } }),
        ]);
        if (!season || !prevTeam || !winTeam) {
            restoreTimerIfRejected();
            return { success: false, message: '❌ RTM franchise records not found.' };
        }
        const isTeamAuthorized = (team) => opts.isAdmin || getEffectiveBidderId(team) === opts.userId;
        const denyBidderMsg = (team, actionDesc) => {
            const authId = getEffectiveBidderId(team);
            return `❌ Only **${team.code}**'s Active Bidder (${authId ? `<@${authId}>` : 'Manager'}) or Admin can ${actionDesc}!`;
        };
        if (opts.action === 'rtm_decline') {
            if (!isTeamAuthorized(prevTeam)) {
                restoreTimerIfRejected();
                return {
                    success: false,
                    message: denyBidderMsg(prevTeam, 'respond to this RTM'),
                };
            }
            const price = activeSess.counterBidLakhs;
            const res = await finalizeLotAwardLocked(opts.client, activeSess.seasonId, activeSess.lotId, {
                winnerTeamId: winTeam.id,
                finalPriceLakhs: price,
                acquiredVia: 'AUCTION',
                extraNote: `${prevTeam.emoji} **${prevTeam.code}** passed on RTM.`,
            });
            return {
                success: res.success,
                message: res.message,
                updatePayload: {
                    embeds: [
                        buildRtmPromptEmbed({
                            colorHex: winTeam.colorHex,
                            title: `❌ RTM DECLINED — ${winTeam.emoji} ${winTeam.code} Wins!`,
                            description: res.message,
                            footer: 'Auction Lot Settled',
                        }),
                    ],
                    components: [],
                },
            };
        }
        if (opts.action === 'rtm_use' || opts.action === 'rtm_final_match') {
            const [lotRow, prevRosterRows] = await Promise.all([
                prisma.auctionLot.findUnique({ where: { id: activeSess.lotId }, include: { player: true } }),
                prisma.teamRosterPlayer.findMany({
                    where: { teamId: prevTeam.id },
                    include: { player: true },
                }),
            ]);
            if (lotRow) {
                const leagueCode = season.leagueCode || getLeagueForTeamCode(prevTeam.code).code;
                const bucket = classifyCoreRetentionBucket(lotRow.player, leagueCode);
                const avail = computeTeamRtmAvailabilityFromRoster({
                    teamCode: prevTeam.code,
                    rtmCardsLeft: prevTeam.rtmCardsLeft,
                    rtmEnabled: season.rtmEnabled,
                    maxOverseasRetentions: season.maxOverseasRetentions,
                    leagueCode,
                    roster: prevRosterRows,
                });
                if (!avail.canRtmBucket(bucket)) {
                    restoreTimerIfRejected();
                    return {
                        success: false,
                        message: `❌ **${prevTeam.code}** cannot use RTM on **${lotRow.player.name}** (${avail.blockedReasonForBucket(bucket)}; usable RTM slots left: **${avail.slotsTag}**).`,
                    };
                }
            }
        }
        if (opts.action === 'rtm_use') {
            if (activeSess.phase !== 'DECIDE_RTM') {
                restoreTimerIfRejected();
                return { success: false, message: '⚠️ RTM invocation already recorded.' };
            }
            if (!isTeamAuthorized(prevTeam)) {
                restoreTimerIfRejected();
                return { success: false, message: denyBidderMsg(prevTeam, 'invoke RTM') };
            }
            const [winRosterCount, prevRosterCount] = await Promise.all([
                prisma.teamRosterPlayer.count({ where: { teamId: winTeam.id } }),
                prisma.teamRosterPlayer.count({ where: { teamId: prevTeam.id } }),
            ]);
            const prevGuard = computeMaxSafeSpendLakhs({
                totalPurseLakhs: prevTeam.totalPurseLakhs,
                spentLakhs: prevTeam.spentLakhs,
                currentSquadCount: prevRosterCount,
                minSquadSize: season.minSquadSize,
            });
            if (prevGuard.maxSafeSpendLakhs < activeSess.baseWinningBidLakhs) {
                restoreTimerIfRejected();
                return {
                    success: false,
                    message: `❌ **${prevTeam.code}** lacks safe purse headroom (**${formatLakhs(prevGuard.maxSafeSpendLakhs)}**) to match **${formatLakhs(activeSess.baseWinningBidLakhs)}**.`,
                };
            }
            const winGuard = computeMaxSafeSpendLakhs({
                totalPurseLakhs: winTeam.totalPurseLakhs,
                spentLakhs: winTeam.spentLakhs,
                currentSquadCount: winRosterCount,
                minSquadSize: season.minSquadSize,
            });
            // If highest bidder cannot even raise by ₹50 L, immediately award via RTM!
            if (winGuard.maxSafeSpendLakhs < activeSess.baseWinningBidLakhs + 50) {
                const res = await finalizeLotAwardLocked(opts.client, activeSess.seasonId, activeSess.lotId, {
                    winnerTeamId: prevTeam.id,
                    finalPriceLakhs: activeSess.baseWinningBidLakhs,
                    acquiredVia: 'RTM',
                    extraNote: `${winTeam.code} had no purse headroom for a counter-raise.`,
                });
                return {
                    success: res.success,
                    message: res.message,
                    updatePayload: {
                        embeds: [
                            buildRtmPromptEmbed({
                                colorHex: prevTeam.colorHex,
                                title: `🪪 RTM MATCHED BY ${prevTeam.code}!`,
                                description: res.message,
                                footer: 'Auction Lot Settled',
                            }),
                        ],
                        components: [],
                    },
                };
            }
            activeSess.phase = 'COUNTER_RAISE';
            const counterTimeoutMs = RTM_COUNTER_WINDOW_MS;
            armRtmSessionTimeout(opts.client, activeSess, counterTimeoutMs);
            const ch = await fetchTextChannelCached(opts.client, activeSess.channelId);
            if (ch) {
                await ch
                    .send(`🪪 ${prevTeam.emoji} **${prevTeam.code}** invoked **RTM** at **${formatLakhs(activeSess.baseWinningBidLakhs)}**! Waiting on ${winTeam.emoji} **${winTeam.code}**'s counter-raise (**40s** — type \`hold\` / \`+50l\` / \`+1cr\` / \`+2cr\` or click button)...`)
                    .catch(() => { });
            }
            return {
                success: true,
                message: `🪪 ${prevTeam.code} invoked RTM — waiting on ${winTeam.code}'s counter-raise!`,
                updatePayload: buildRtmCounterPayload(activeSess, winTeam, prevTeam, winGuard.maxSafeSpendLakhs, activeSess.deadlineMs),
            };
        }
        if (opts.action === 'rtm_counter') {
            if (activeSess.phase !== 'COUNTER_RAISE') {
                restoreTimerIfRejected();
                return { success: false, message: '⚠️ Counter window already resolved.' };
            }
            if (!isTeamAuthorized(winTeam)) {
                restoreTimerIfRejected();
                return { success: false, message: denyBidderMsg(winTeam, 'make the counter-raise') };
            }
            const jump = Math.max(0, opts.jumpLakhs ?? 0);
            if (jump === 0) {
                const res = await finalizeLotAwardLocked(opts.client, activeSess.seasonId, activeSess.lotId, {
                    winnerTeamId: prevTeam.id,
                    finalPriceLakhs: activeSess.baseWinningBidLakhs,
                    acquiredVia: 'RTM',
                    extraNote: `${winTeam.emoji} **${winTeam.code}** held at ${formatLakhs(activeSess.baseWinningBidLakhs)}.`,
                });
                return {
                    success: res.success,
                    message: res.message,
                    updatePayload: {
                        embeds: [
                            buildRtmPromptEmbed({
                                colorHex: prevTeam.colorHex,
                                title: `🪪 RTM MATCHED BY ${prevTeam.code}!`,
                                description: res.message,
                                footer: 'Auction Lot Settled',
                            }),
                        ],
                        components: [],
                    },
                };
            }
            const newPrice = activeSess.baseWinningBidLakhs + jump;
            const [winRosterCount, prevRosterCount] = await Promise.all([
                prisma.teamRosterPlayer.count({ where: { teamId: winTeam.id } }),
                prisma.teamRosterPlayer.count({ where: { teamId: prevTeam.id } }),
            ]);
            const winGuard = computeMaxSafeSpendLakhs({
                totalPurseLakhs: winTeam.totalPurseLakhs,
                spentLakhs: winTeam.spentLakhs,
                currentSquadCount: winRosterCount,
                minSquadSize: season.minSquadSize,
            });
            if (newPrice > winGuard.maxSafeSpendLakhs) {
                restoreTimerIfRejected();
                return { success: false, message: `❌ Counter-bid exceeds **${winTeam.code}**'s safe purse (**${formatLakhs(winGuard.maxSafeSpendLakhs)}**)!` };
            }
            const prevGuard = computeMaxSafeSpendLakhs({
                totalPurseLakhs: prevTeam.totalPurseLakhs,
                spentLakhs: prevTeam.spentLakhs,
                currentSquadCount: prevRosterCount,
                minSquadSize: season.minSquadSize,
            });
            if (newPrice > prevGuard.maxSafeSpendLakhs) {
                const res = await finalizeLotAwardLocked(opts.client, activeSess.seasonId, activeSess.lotId, {
                    winnerTeamId: winTeam.id,
                    finalPriceLakhs: newPrice,
                    acquiredVia: 'AUCTION',
                    extraNote: `${prevTeam.emoji} **${prevTeam.code}** cannot afford to match **${formatLakhs(newPrice)}** (Max Safe: ${formatLakhs(prevGuard.maxSafeSpendLakhs)}).`,
                });
                return {
                    success: res.success,
                    message: res.message,
                    updatePayload: {
                        embeds: [
                            buildRtmPromptEmbed({
                                colorHex: winTeam.colorHex,
                                title: `🔨 COUNTER-BID WINS FOR ${winTeam.code}!`,
                                description: res.message,
                                footer: 'Auction Lot Settled',
                            }),
                        ],
                        components: [],
                    },
                };
            }
            activeSess.phase = 'FINAL_MATCH';
            activeSess.counterBidLakhs = newPrice;
            armRtmSessionTimeout(opts.client, activeSess, RTM_FINAL_MATCH_WINDOW_MS);
            const ch = await fetchTextChannelCached(opts.client, activeSess.channelId);
            if (ch) {
                await ch
                    .send(`🔥 ${winTeam.emoji} **${winTeam.code}** raised counter-bid to **${formatLakhs(newPrice)}**! Waiting on ${prevTeam.emoji} **${prevTeam.code}** (**40s** — type \`yes\` / \`no\` or click button)...`)
                    .catch(() => { });
            }
            return {
                success: true,
                message: `🔥 ${winTeam.code} raised counter-bid to **${formatLakhs(newPrice)}**! Waiting on ${prevTeam.code}.`,
                updatePayload: buildRtmFinalMatchPayload(activeSess, newPrice, activeSess.deadlineMs),
            };
        }
        // rtm_final_match
        if (activeSess.phase !== 'FINAL_MATCH') {
            restoreTimerIfRejected();
            return { success: false, message: '⚠️ Final RTM match window is not active.' };
        }
        if (!isTeamAuthorized(prevTeam)) {
            restoreTimerIfRejected();
            return { success: false, message: denyBidderMsg(prevTeam, 'match the final RTM bid') };
        }
        const finalPrice = activeSess.counterBidLakhs;
        const res = await finalizeLotAwardLocked(opts.client, activeSess.seasonId, activeSess.lotId, {
            winnerTeamId: prevTeam.id,
            finalPriceLakhs: finalPrice,
            acquiredVia: 'RTM',
            extraNote: `${prevTeam.emoji} **${prevTeam.code}** matched ${winTeam.code}'s counter-raise of **${formatLakhs(finalPrice)}**!`,
        });
        return {
            success: res.success,
            message: res.message,
            updatePayload: {
                embeds: [
                    buildRtmPromptEmbed({
                        colorHex: prevTeam.colorHex,
                        title: `🪪 FINAL RTM MATCHED BY ${prevTeam.code}!`,
                        description: res.message,
                        footer: 'Auction Lot Settled',
                    }),
                ],
                components: [],
            },
        };
    });
}
function parseRtmCounterJumpFromText(rawText, baseWinningBidLakhs) {
    const clean = rawText.trim().toLowerCase();
    if (/^(?:hold|0|keep|stay|same|no|n|pass|decline)$/.test(clean))
        return 0;
    if (clean.startsWith('+')) {
        const body = clean.slice(1).trim();
        const numOnly = body.match(/^(\d+(?:\.\d+)?)$/);
        if (numOnly) {
            const n = Number(numOnly[1]);
            // Treat +50 as ₹50L; +1 / +1.5 / +2 as ₹Cr
            return n >= 25 ? Math.round(n) : Math.round(n * 100);
        }
        const parsedInc = parseCurrencyToLakhs(body) ?? parseAuctionChatBidLakhs(body, baseWinningBidLakhs);
        return parsedInc && parsedInc > 0 ? parsedInc : null;
    }
    const lakhExplicit = clean.match(/^(\d+(?:\.\d+)?)\s*(?:l|lakhs?)$/);
    if (lakhExplicit) {
        const v = Math.round(Number(lakhExplicit[1]));
        if (v <= baseWinningBidLakhs)
            return v; // e.g. "50l" counter jump
        return v - baseWinningBidLakhs;
    }
    const crExplicit = clean.match(/^(\d+(?:\.\d+)?)\s*(?:cr|crores?)$/);
    if (crExplicit) {
        const v = Math.round(Number(crExplicit[1]) * 100);
        if (v > baseWinningBidLakhs)
            return v - baseWinningBidLakhs;
        if (v > 0 && v <= 500)
            return v; // e.g. "1cr" / "2cr" counter raise
    }
    const parsedAbs = parseAuctionChatBidLakhs(clean, baseWinningBidLakhs) ?? parseCurrencyToLakhs(clean);
    if (parsedAbs && parsedAbs > baseWinningBidLakhs) {
        return parsedAbs - baseWinningBidLakhs;
    }
    return null;
}
async function syncPromptMessageAfterTextRtm(client, channelId, prevPromptMsgId, lotId, updatePayload) {
    if (!updatePayload)
        return;
    const ch = await fetchTextChannelCached(client, channelId);
    if (!ch)
        return;
    const isTerminal = !updatePayload.components || updatePayload.components.length === 0;
    if (prevPromptMsgId && 'messages' in ch) {
        const oldMsg = await ch.messages.fetch(prevPromptMsgId).catch(() => null);
        if (oldMsg) {
            if (isTerminal) {
                await oldMsg.edit(updatePayload).catch(() => { });
                return;
            }
            await oldMsg.edit({ components: [] }).catch(() => { });
        }
    }
    const sent = await ch.send(updatePayload).catch(() => null);
    const currentSess = activeRtmSessions.get(lotId);
    if (sent && currentSess) {
        currentSess.messageId = sent.id;
    }
}
export async function handleRtmTextResponse(opts) {
    let sess = opts.seasonId ? getActiveRtmSessionForSeason(opts.seasonId) : getActiveRtmSessionForChannel(opts.channelId);
    if (!sess) {
        const dbLot = await prisma.auctionLot.findFirst({
            where: opts.seasonId
                ? { seasonId: opts.seasonId, status: 'RTM_WINDOW' }
                : { channelId: opts.channelId, status: 'RTM_WINDOW' },
            include: { player: true },
        });
        if (!dbLot)
            return 'NOT_RTM';
        // Rehydrate DECIDE_RTM session cleanly so text commands work even after restart
        if (dbLot.previousTeamId && dbLot.highestTeamId && dbLot.channelId) {
            const [pTeam, wTeam] = await Promise.all([
                prisma.franchiseTeam.findUnique({ where: { id: dbLot.previousTeamId } }),
                prisma.franchiseTeam.findUnique({ where: { id: dbLot.highestTeamId } }),
            ]);
            if (pTeam && wTeam) {
                sess = await createAndRegisterDecideRtmSession(opts.client, {
                    lotId: dbLot.id,
                    seasonId: dbLot.seasonId,
                    channelId: dbLot.channelId,
                    messageId: null,
                    playerName: dbLot.player.name,
                    bidLakhs: dbLot.currentBidLakhs,
                    deadlineMs: Math.max(dbLot.endsAt?.getTime() ?? 0, Date.now() + 20_000),
                    prevTeam: pTeam,
                    winTeam: wTeam,
                });
            }
        }
        if (!sess)
            return 'NOT_RTM';
    }
    const raw = opts.text.trim().toLowerCase();
    const isYes = /^(?:yes|y|rtm|use|match|ok|confirm|haan|ha)$/.test(raw);
    const isNo = /^(?:no|n|pass|decline|skip|nope|drop|nah|nahi)$/.test(raw);
    const prevPromptMsgId = sess.messageId;
    let res = null;
    if (sess.phase === 'DECIDE_RTM') {
        if (!isYes && !isNo)
            return 'NOT_RTM';
        res = await handleRtmButtonInteraction({
            client: opts.client,
            action: isYes ? 'rtm_use' : 'rtm_decline',
            lotId: sess.lotId,
            userId: opts.userId,
            isAdmin: opts.isAdmin,
            memberRoleIds: opts.memberRoleIds,
        });
    }
    else if (sess.phase === 'COUNTER_RAISE') {
        const jumpLakhs = parseRtmCounterJumpFromText(opts.text, sess.baseWinningBidLakhs);
        if (jumpLakhs === null)
            return 'NOT_RTM';
        res = await handleRtmButtonInteraction({
            client: opts.client,
            action: 'rtm_counter',
            lotId: sess.lotId,
            userId: opts.userId,
            isAdmin: opts.isAdmin,
            memberRoleIds: opts.memberRoleIds,
            jumpLakhs,
        });
    }
    else if (sess.phase === 'FINAL_MATCH') {
        if (!isYes && !isNo)
            return 'NOT_RTM';
        res = await handleRtmButtonInteraction({
            client: opts.client,
            action: isYes ? 'rtm_final_match' : 'rtm_decline',
            lotId: sess.lotId,
            userId: opts.userId,
            isAdmin: opts.isAdmin,
            memberRoleIds: opts.memberRoleIds,
        });
    }
    if (!res)
        return 'NOT_RTM';
    if (res.success && res.updatePayload) {
        await syncPromptMessageAfterTextRtm(opts.client, sess.channelId, prevPromptMsgId, sess.lotId, res.updatePayload);
    }
    else if (!res.success) {
        const ch = await fetchTextChannelCached(opts.client, opts.channelId);
        if (ch) {
            await ch
                .send({ content: `<@${opts.userId}> ${res.message}`, allowedMentions: { users: [opts.userId] } })
                .then((m) => setTimeout(() => m.delete().catch(() => { }), 5000))
                .catch(() => { });
        }
        return 'REJECTED';
    }
    return 'ACCEPTED';
}
export async function handleRtmWriteCommand(opts) {
    let sess = getActiveRtmSessionForSeason(opts.seasonId);
    if (!sess) {
        const dbLot = await prisma.auctionLot.findFirst({
            where: { seasonId: opts.seasonId, status: 'RTM_WINDOW' },
            include: { player: true },
        });
        if (dbLot?.previousTeamId && dbLot.highestTeamId && dbLot.channelId) {
            const [pTeam, wTeam] = await Promise.all([
                prisma.franchiseTeam.findUnique({ where: { id: dbLot.previousTeamId } }),
                prisma.franchiseTeam.findUnique({ where: { id: dbLot.highestTeamId } }),
            ]);
            if (pTeam && wTeam) {
                sess = await createAndRegisterDecideRtmSession(opts.client, {
                    lotId: dbLot.id,
                    seasonId: dbLot.seasonId,
                    channelId: dbLot.channelId,
                    messageId: null,
                    playerName: dbLot.player.name,
                    bidLakhs: dbLot.currentBidLakhs,
                    deadlineMs: Math.max(dbLot.endsAt?.getTime() ?? 0, Date.now() + 20_000),
                    prevTeam: pTeam,
                    winTeam: wTeam,
                });
            }
        }
    }
    if (!sess) {
        return { success: false, message: 'ℹ️ No active RTM decision window right now.' };
    }
    const raw = (opts.actionArg || '').trim().toLowerCase();
    if (!raw) {
        if (sess.phase === 'DECIDE_RTM') {
            return {
                success: false,
                message: `🪪 **RTM Active (${sess.prevTeamCode}):** Reply \`yes\` / \`-rtm yes\` to match **${formatLakhs(sess.baseWinningBidLakhs)}** or \`no\` / \`-rtm no\` to pass.`,
            };
        }
        if (sess.phase === 'COUNTER_RAISE') {
            return {
                success: false,
                message: `🔥 **Counter Window (${sess.winningTeamCode}):** Reply \`hold\` or \`+50l\` / \`+1cr\` / \`+2cr\` (e.g. \`-rtm +1cr\`).`,
            };
        }
        return {
            success: false,
            message: `🔥 **Final Match (${sess.prevTeamCode}):** Reply \`yes\` / \`-rtm yes\` to match **${formatLakhs(sess.counterBidLakhs)}** or \`no\` / \`-rtm no\` to pass.`,
        };
    }
    const prevPromptMsgId = sess.messageId;
    const isYes = /^(?:yes|y|rtm|use|match|ok|confirm)$/.test(raw);
    const isNo = /^(?:no|n|pass|decline|skip)$/.test(raw);
    let res;
    if (sess.phase === 'DECIDE_RTM') {
        if (!isYes && !isNo) {
            return { success: false, message: '❌ Invalid RTM choice! Use `yes` (match) or `no` (decline).' };
        }
        res = await handleRtmButtonInteraction({
            client: opts.client,
            action: isYes ? 'rtm_use' : 'rtm_decline',
            lotId: sess.lotId,
            userId: opts.userId,
            isAdmin: opts.isAdmin,
            memberRoleIds: opts.memberRoleIds,
        });
    }
    else if (sess.phase === 'COUNTER_RAISE') {
        const jumpLakhs = parseRtmCounterJumpFromText(raw, sess.baseWinningBidLakhs);
        if (jumpLakhs === null) {
            return { success: false, message: '❌ Invalid counter raise! Use `hold`, `+50l`, `+1cr`, `+2cr`, or a higher amount.' };
        }
        res = await handleRtmButtonInteraction({
            client: opts.client,
            action: 'rtm_counter',
            lotId: sess.lotId,
            userId: opts.userId,
            isAdmin: opts.isAdmin,
            memberRoleIds: opts.memberRoleIds,
            jumpLakhs,
        });
    }
    else {
        if (!isYes && !isNo) {
            return { success: false, message: '❌ Invalid Final RTM choice! Use `yes` (match) or `no` (pass).' };
        }
        res = await handleRtmButtonInteraction({
            client: opts.client,
            action: isYes ? 'rtm_final_match' : 'rtm_decline',
            lotId: sess.lotId,
            userId: opts.userId,
            isAdmin: opts.isAdmin,
            memberRoleIds: opts.memberRoleIds,
        });
    }
    if (res.success && res.updatePayload) {
        await syncPromptMessageAfterTextRtm(opts.client, sess.channelId, prevPromptMsgId, sess.lotId, res.updatePayload);
    }
    return { success: res.success, message: res.message };
}
function freezeActiveAuctionStateLocked(seasonId, clearContinuousPreference) {
    const loop = activeSeasonLoops.get(seasonId);
    if (loop) {
        loop.wasContinuous = clearContinuousPreference ? false : loop.continuous || loop.wasContinuous;
    }
    stopContinuousAuction(seasonId);
    for (const sess of activeRtmSessions.values()) {
        if (sess.seasonId === seasonId) {
            clearTimeout(sess.timer);
            sess.pausedRemainingMs = Math.max(8_000, sess.deadlineMs - Date.now());
        }
    }
}
async function resumeCurrentLotLocked(client, seasonId, state, opts) {
    if (!state.currentLotId) {
        return { resumed: false, message: 'No lot on block.' };
    }
    const activeLot = await prisma.auctionLot.findUnique({
        where: { id: state.currentLotId },
        include: { player: true },
    });
    if (!activeLot || (activeLot.status !== 'ACTIVE' && activeLot.status !== 'RTM_WINDOW')) {
        await prisma.auctionState.updateMany({ where: { seasonId }, data: { currentLotId: null } });
        return { resumed: false, message: 'Previous lot already closed.' };
    }
    const chId = state.channelId || activeLot.channelId || opts?.fallbackChannelId || '';
    const loop = getOrCreateLoopState(seasonId, state.guildId, chId);
    loop.running = true;
    loop.activeLotId = activeLot.id;
    if (opts?.setFilter) {
        loop.setFilter = opts.setFilter;
        loop.activePool = opts.setFilter;
    }
    else if (!loop.activePool && state.currentSet) {
        loop.activePool = state.currentSet;
    }
    if (opts?.startedByUserId)
        loop.startedByUserId = opts.startedByUserId;
    loop.continuous = opts?.forceContinuous ? true : Boolean(loop.wasContinuous);
    const sess = activeRtmSessions.get(activeLot.id);
    if (activeLot.status === 'RTM_WINDOW') {
        await prisma.auctionState.update({
            where: { seasonId },
            data: { status: 'RTM_WINDOW' },
        });
        if (sess) {
            const remMs = Math.max(15_000, sess.pausedRemainingMs ?? 20_000);
            sess.pausedRemainingMs = undefined;
            armRtmSessionTimeout(client, sess, remMs);
        }
        return {
            resumed: true,
            inRtm: true,
            playerName: activeLot.player.name,
            message: `▶️ **Auction ${opts?.forceContinuous ? 'Continued' : 'Resumed'}!** RTM decision window for **${activeLot.player.name}** is live again${loop.continuous ? ' (Auto-advance ON)' : ''}!`,
        };
    }
    const endsAt = new Date(Date.now() + state.autoTimerSeconds * 1000);
    await prisma.auctionState.update({
        where: { seasonId },
        data: { status: 'ACTIVE' },
    });
    await prisma.auctionLot.updateMany({
        where: { id: activeLot.id, status: 'ACTIVE' },
        data: { endsAt },
    });
    await flushAndRefreshLotMessage(client, activeLot.id);
    await scheduleLotAutoClose(client, seasonId, activeLot.id, state.autoTimerSeconds * 1000, state.guildId, chId || undefined);
    return {
        resumed: true,
        playerName: activeLot.player.name,
        message: `▶️ **Auction ${opts?.forceContinuous ? 'Continued' : 'Resumed'}!** **${activeLot.player.name}** is live again (**${state.autoTimerSeconds}s** timer${loop.continuous ? ', Auto-advance ON' : ''}).`,
    };
}
export async function togglePauseAuction(client, seasonId) {
    return withSeasonAuctionLock(seasonId, async () => {
        const state = await prisma.auctionState.findUnique({ where: { seasonId } });
        if (!state)
            return { success: false, paused: false, message: '❌ No auction state found.' };
        if (state.status === 'PAUSED') {
            if (state.currentLotId) {
                const res = await resumeCurrentLotLocked(client, seasonId, state);
                if (res.resumed) {
                    return { success: true, paused: false, message: res.message };
                }
            }
            await prisma.auctionState.update({
                where: { seasonId },
                data: { status: 'ACTIVE' },
            });
            return {
                success: true,
                paused: false,
                message: '▶️ **Auction Unpaused!** Run `-auction continue` or `/auction next` to bring up the next player.',
            };
        }
        freezeActiveAuctionStateLocked(seasonId, false);
        await prisma.auctionState.update({
            where: { seasonId },
            data: { status: 'PAUSED' },
        });
        if (state.currentLotId) {
            await flushAndRefreshLotMessage(client, state.currentLotId);
        }
        return {
            success: true,
            paused: true,
            message: '⏸️ **Auction Paused!** Active timer frozen safely in PostgreSQL. Run `-auction pause` or `-auction continue` to resume.',
        };
    });
}
export async function stopAuctionMidRun(client, seasonId) {
    return withSeasonAuctionLock(seasonId, async () => {
        const state = await prisma.auctionState.findUnique({ where: { seasonId } });
        const wasContinuous = Boolean(activeSeasonLoops.get(seasonId)?.continuous);
        freezeActiveAuctionStateLocked(seasonId, true);
        if (state && (state.status === 'ACTIVE' || state.status === 'RTM_WINDOW')) {
            await prisma.auctionState.update({
                where: { seasonId },
                data: { status: 'PAUSED' },
            });
        }
        if (state?.currentLotId) {
            await flushAndRefreshLotMessage(client, state.currentLotId);
        }
        return {
            success: true,
            message: state?.currentLotId
                ? '🛑 **Auction Stopped!** Auto-advance halted and current player paused safely in DB. Run `-auction continue` (or `/auction continue`) anytime to resume!'
                : wasContinuous
                    ? '🛑 **Auction Stopped!** Continuous auto-advance halted cleanly. Use `-auction continue` or `/auction start` to resume.'
                    : '🛑 **Auction Stopped & Paused!** Use `-auction continue` or `/auction start` to resume.',
        };
    });
}
export async function continueAuction(opts) {
    const guildObj = opts.client.guilds.cache.get(opts.guildId) || null;
    if (guildObj) {
        await syncAllSeasonBidders(guildObj, opts.seasonId, opts.guildId).catch(() => 0);
    }
    const resolvedSet = opts.setFilter ? resolveAuctionSetKey(opts.setFilter) || opts.setFilter : undefined;
    const lockResult = await withSeasonAuctionLock(opts.seasonId, async () => {
        const state = await prisma.auctionState.findUnique({ where: { seasonId: opts.seasonId } });
        const openLot = await prisma.auctionLot.findFirst({
            where: { seasonId: opts.seasonId, status: { in: ['ACTIVE', 'RTM_WINDOW'] } },
            select: { id: true },
        });
        const targetLotId = openLot?.id || state?.currentLotId || null;
        if (state && targetLotId) {
            if (state.currentLotId !== targetLotId) {
                await prisma.auctionState.update({
                    where: { seasonId: opts.seasonId },
                    data: { currentLotId: targetLotId },
                });
            }
            const resumed = await resumeCurrentLotLocked(opts.client, opts.seasonId, { ...state, currentLotId: targetLotId }, {
                forceContinuous: true,
                setFilter: resolvedSet,
                startedByUserId: opts.actorUserId,
                fallbackChannelId: opts.channelId,
            });
            if (resumed.resumed) {
                return { kind: 'RESUMED_LOT', message: resumed.message };
            }
        }
        // No lot currently on block — pick the current/next pool and announce only if it's fresh
        const pickedOnly = await isSeasonPickedOnlyMode(opts.seasonId);
        const poolToCheck = resolvedSet || activeSeasonLoops.get(opts.seasonId)?.activePool || state?.currentSet || undefined;
        let shouldAnnounce = Boolean(resolvedSet);
        let targetSet = resolvedSet;
        if (poolToCheck) {
            const remainingInSet = await prisma.auctionLot.count({
                where: {
                    seasonId: opts.seasonId,
                    status: 'QUEUED',
                    auctionSet: poolToCheck,
                    ...(pickedOnly ? { nominatedByJson: { not: '[]' } } : {}),
                },
            });
            if (remainingInSet > 0) {
                targetSet = poolToCheck;
                const alreadyProcessed = await prisma.auctionLot.count({
                    where: { seasonId: opts.seasonId, auctionSet: poolToCheck, status: { in: ['SOLD', 'UNSOLD'] } },
                });
                if (alreadyProcessed === 0)
                    shouldAnnounce = true;
            }
            else {
                const nextPool = await findNextQueuedPool(opts.seasonId, poolToCheck, pickedOnly);
                if (nextPool) {
                    targetSet = nextPool.setKey;
                    shouldAnnounce = true;
                }
            }
        }
        else {
            const firstPool = await findNextQueuedPool(opts.seasonId, undefined, pickedOnly);
            if (firstPool) {
                targetSet = firstPool.setKey;
                shouldAnnounce = true;
            }
        }
        return {
            kind: 'LAUNCH_NEXT',
            targetSet,
            shouldAnnounce,
        };
    });
    if (lockResult.kind === 'RESUMED_LOT') {
        return { success: true, message: lockResult.message };
    }
    return await startNextQueuedLot({
        client: opts.client,
        seasonId: opts.seasonId,
        guildId: opts.guildId,
        channelId: opts.channelId,
        setFilter: lockResult.targetSet,
        continuous: true,
        announcePool: lockResult.shouldAnnounce,
        startedByUserId: opts.actorUserId,
    });
}
/**
 * Crash-safe recovery: if hosting restarted mid-auction, resume any ACTIVE lot timer automatically!
 */
export async function resumeAuctionLoopsOnBoot(client) {
    // Finalize any expired/interrupted RTM_WINDOW lots cleanly (rehydrate still-live DECIDE_RTM windows)
    const rtmInterrupted = await prisma.auctionLot.findMany({
        where: { status: 'RTM_WINDOW' },
        include: { player: true },
    });
    for (const rLot of rtmInterrupted) {
        if (rLot.endsAt &&
            rLot.endsAt.getTime() > Date.now() &&
            rLot.previousTeamId &&
            rLot.highestTeamId &&
            rLot.channelId) {
            const [pTeam, wTeam] = await Promise.all([
                prisma.franchiseTeam.findUnique({ where: { id: rLot.previousTeamId } }),
                prisma.franchiseTeam.findUnique({ where: { id: rLot.highestTeamId } }),
            ]);
            if (pTeam && wTeam) {
                activeChannelSeasonHint.set(rLot.channelId, rLot.seasonId);
                await createAndRegisterDecideRtmSession(client, {
                    lotId: rLot.id,
                    seasonId: rLot.seasonId,
                    channelId: rLot.channelId,
                    messageId: null,
                    playerName: rLot.player.name,
                    bidLakhs: rLot.currentBidLakhs,
                    deadlineMs: Math.max(rLot.endsAt.getTime(), Date.now() + 15_000),
                    prevTeam: pTeam,
                    winTeam: wTeam,
                });
                logger.info({ seasonId: rLot.seasonId, lotId: rLot.id }, 'Rehydrated live RTM_WINDOW lot across restart');
                continue;
            }
        }
        if (rLot.highestTeamId && rLot.currentBidLakhs > 0) {
            await finalizeLotAward(client, rLot.seasonId, rLot.id, {
                winnerTeamId: rLot.highestTeamId,
                finalPriceLakhs: rLot.currentBidLakhs,
                acquiredVia: 'AUCTION',
                extraNote: 'Recovered after server restart.',
            }).catch(() => { });
        }
    }
    const activeStates = await prisma.auctionState.findMany({
        where: { status: 'ACTIVE', currentLotId: { not: null } },
    });
    for (const st of activeStates) {
        if (!st.currentLotId)
            continue;
        const lot = await prisma.auctionLot.findUnique({ where: { id: st.currentLotId } });
        if (!lot || lot.status !== 'ACTIVE')
            continue;
        // Give managers 15s grace period after bot comes back online
        const nextEnds = new Date(Date.now() + 15_000);
        await prisma.auctionLot.updateMany({
            where: { id: lot.id, status: 'ACTIVE' },
            data: { endsAt: nextEnds },
        });
        const loop = getOrCreateLoopState(st.seasonId, st.guildId, st.channelId || lot.channelId || '');
        loop.activeLotId = lot.id;
        await flushAndRefreshLotMessage(client, lot.id).catch(() => { });
        await scheduleLotAutoClose(client, st.seasonId, lot.id, 15_000, st.guildId, st.channelId || lot.channelId || undefined);
        logger.info({ seasonId: st.seasonId, lotId: lot.id }, 'Resumed active auction lot after boot');
    }
}
export async function getAuctionSetSneakPeek(seasonId, setFilter) {
    await buildAuctionPoolForSeason(seasonId, false);
    const pickedOnly = await isSeasonPickedOnlyMode(seasonId);
    const resolved = setFilter ? resolveAuctionSetKey(setFilter) || setFilter : undefined;
    const where = {
        seasonId,
        status: 'QUEUED',
        ...(pickedOnly ? { nominatedByJson: { not: '[]' } } : {}),
    };
    if (resolved)
        where.auctionSet = resolved;
    const queued = await prisma.auctionLot.findMany({
        where,
        include: { player: true },
        orderBy: [{ player: { overallRating: 'desc' } }],
        take: 25,
    });
    const shuffled = [...queued].sort(() => 0.5 - Math.random()).slice(0, 5);
    return { totalRemaining: queued.length, preview: shuffled, resolvedSet: resolved };
}
export async function getAuctionPoolsOverview(seasonId) {
    await buildAuctionPoolForSeason(seasonId, false);
    const [lotGroups, pickedGroups, retainedRows, aucState] = await Promise.all([
        prisma.auctionLot.groupBy({
            by: ['auctionSet', 'status'],
            where: { seasonId },
            _count: { _all: true },
        }),
        prisma.auctionLot.groupBy({
            by: ['auctionSet'],
            where: { seasonId, status: 'QUEUED', nominatedByJson: { not: '[]' } },
            _count: { _all: true },
        }),
        prisma.teamRosterPlayer.findMany({
            where: { seasonId, acquiredVia: 'RETENTION' },
            include: { player: { select: { auctionSet: true } } },
        }),
        prisma.auctionState.findUnique({ where: { seasonId } }),
    ]);
    const statsMap = new Map();
    const ensure = (k) => {
        let row = statsMap.get(k);
        if (!row) {
            row = { queued: 0, picked: 0, active: 0, sold: 0, unsold: 0, retained: 0 };
            statsMap.set(k, row);
        }
        return row;
    };
    for (const g of lotGroups) {
        const r = ensure(g.auctionSet);
        if (g.status === 'QUEUED')
            r.queued += g._count._all;
        else if (g.status === 'ACTIVE' || g.status === 'RTM_WINDOW')
            r.active += g._count._all;
        else if (g.status === 'SOLD')
            r.sold += g._count._all;
        else if (g.status === 'UNSOLD')
            r.unsold += g._count._all;
    }
    for (const pg of pickedGroups) {
        ensure(pg.auctionSet).picked = pg._count._all;
    }
    for (const ret of retainedRows) {
        ensure(ret.player.auctionSet).retained++;
    }
    const pickedOnly = aucState?.pickedOnlyMode ?? true;
    const nextPool = await findNextQueuedPool(seasonId, undefined, pickedOnly);
    const pools = AUCTION_SET_ORDER.map((key) => {
        const s = statsMap.get(key) || { queued: 0, picked: 0, active: 0, sold: 0, unsold: 0, retained: 0 };
        return {
            key,
            label: AUCTION_SET_LABELS[key] || key,
            ...s,
            total: s.queued + s.active + s.sold + s.unsold + s.retained,
            isLive: aucState?.currentSet === key && aucState?.status === 'ACTIVE',
            isNext: nextPool?.setKey === key,
        };
    });
    return { pools, aucState, nextPoolKey: nextPool?.setKey ?? null, pickedOnlyMode: pickedOnly };
}
export async function getAuctionPoolDetail(seasonId, setKey) {
    await buildAuctionPoolForSeason(seasonId, false);
    const [seasonMeta, rawPlayers, lots, roster] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { leagueCode: true } }),
        prisma.cricketPlayer.findMany({
            where: { auctionSet: setKey },
            orderBy: [{ overallRating: 'desc' }, { basePriceLakhs: 'desc' }, { name: 'asc' }],
        }),
        prisma.auctionLot.findMany({
            where: { seasonId, auctionSet: setKey },
            include: { highestTeam: true },
        }),
        prisma.teamRosterPlayer.findMany({
            where: { seasonId, player: { auctionSet: setKey } },
            include: { team: true },
        }),
    ]);
    const leagueCode = seasonMeta?.leagueCode || 'IPL';
    const players = rawPlayers.filter((p) => isPlayerEligibleForLeague(p, leagueCode));
    const lotByPlayer = new Map(lots.map((l) => [l.playerId, l]));
    const rosterByPlayer = new Map(roster.map((r) => [r.playerId, r]));
    return {
        key: setKey,
        label: AUCTION_SET_LABELS[setKey] || setKey,
        items: players.map((p) => {
            const lot = lotByPlayer.get(p.id) || null;
            const pickedCount = lot ? parseNominatedTeamIds(lot.nominatedByJson).length : 0;
            return {
                player: p,
                lot,
                roster: rosterByPlayer.get(p.id) || null,
                isPicked: pickedCount > 0,
                pickedCount,
            };
        }),
    };
}
export async function nominateUnsoldPlayerForTeam(opts) {
    const { team, error } = await resolveAuthorizedTeam(opts.seasonId, opts.actorUserId, opts.isAdmin, opts.teamOverride, opts.memberRoleIds || [], 'AUCTION');
    if (!team) {
        return { success: false, message: error || '❌ Only Franchise Managers or Auction Co-Managers can nominate Unsold players.' };
    }
    const player = await findPlayerByQuery(opts.playerQuery);
    if (!player) {
        return { success: false, message: `❌ Player matching \`${opts.playerQuery}\` not found.` };
    }
    const unsoldLot = await prisma.auctionLot.findUnique({
        where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: player.id } },
    });
    if (!unsoldLot || unsoldLot.status !== 'UNSOLD') {
        return {
            success: false,
            message: `❌ **${player.name}** is not currently in the **UNSOLD** pool (status: \`${unsoldLot?.status || 'NOT_IN_AUCTION'}\`).`,
        };
    }
    const currentCount = await prisma.unsoldNomination.count({
        where: { seasonId: opts.seasonId, teamId: team.id },
    });
    const alreadyMine = await prisma.unsoldNomination.findUnique({
        where: { seasonId_teamId_playerId: { seasonId: opts.seasonId, teamId: team.id, playerId: player.id } },
    });
    if (alreadyMine) {
        return {
            success: false,
            teamId: team.id,
            message: `ℹ️ ${team.emoji} **${team.code}** already nominated **${player.name}** (${currentCount}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}).`,
        };
    }
    if (currentCount >= MAX_UNSOLD_NOMINATIONS_PER_TEAM) {
        return {
            success: false,
            teamId: team.id,
            message: `❌ ${team.emoji} **${team.code}** already nominated the max **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** Unsold players! Remove one first in \`/auction nominate\`.`,
        };
    }
    await prisma.unsoldNomination.create({
        data: { seasonId: opts.seasonId, teamId: team.id, playerId: player.id },
    });
    const newCount = currentCount + 1;
    return {
        success: true,
        teamId: team.id,
        message: `🎟️ ${team.emoji} **${team.code}** nominated **${player.name}** (${formatLakhs(player.basePriceLakhs)} base) for Re-Auction! [**${newCount}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}**]`,
    };
}
export async function removeUnsoldNominationForTeam(opts) {
    const existing = await prisma.unsoldNomination.findMany({
        where: { seasonId: opts.seasonId, teamId: opts.teamId },
        include: { player: true },
    });
    const low = opts.playerQueryOrId.trim().toLowerCase();
    const hit = existing.find((x) => x.playerId === opts.playerQueryOrId || x.player.name.toLowerCase().includes(low));
    if (!hit) {
        return { success: false, message: `❌ \`${opts.playerQueryOrId}\` is not in your Unsold nominations.` };
    }
    await prisma.unsoldNomination.delete({ where: { id: hit.id } });
    return {
        success: true,
        message: `🗑️ Removed **${hit.player.name}** from your Re-Auction nominations (${existing.length - 1}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}).`,
    };
}
export async function autoNominateAiUnsoldForTeam(seasonId, teamId) {
    const analysis = await analyzeTeamAuctionState(seasonId, teamId);
    const existing = await prisma.unsoldNomination.findMany({
        where: { seasonId, teamId },
    });
    const existingIds = new Set(existing.map((e) => e.playerId));
    const slotsFree = Math.max(0, MAX_UNSOLD_NOMINATIONS_PER_TEAM - existing.length);
    if (slotsFree === 0) {
        return { success: true, addedNames: [], totalCount: existing.length };
    }
    const { items } = await getSmartCandidatePoolPlayers(seasonId, analysis.team.code, { onlyUnsold: true });
    const ranked = items
        .filter((i) => !existingIds.has(i.player.id))
        .map((i) => ({ player: i.player, eval: evaluatePlayerFitForTeam(analysis, i.player) }))
        .filter((x) => x.eval.safeCapLakhs >= x.player.basePriceLakhs && x.eval.fitScore > 0)
        .sort((a, b) => b.eval.fitScore - a.eval.fitScore || b.player.overallRating - a.player.overallRating)
        .slice(0, slotsFree);
    for (const r of ranked) {
        await prisma.unsoldNomination
            .create({ data: { seasonId, teamId, playerId: r.player.id } })
            .catch(() => { });
    }
    return {
        success: true,
        addedNames: ranked.map((r) => `${r.player.name} (Fit ${r.eval.fitScore})`),
        totalCount: existing.length + ranked.length,
    };
}
export async function buildUnsoldNominationsBoardEmbed(seasonId) {
    const [teams, noms, totalUnsold] = await Promise.all([
        prisma.franchiseTeam.findMany({ where: { seasonId }, orderBy: { code: 'asc' } }),
        prisma.unsoldNomination.findMany({
            where: { seasonId },
            include: { player: true },
            orderBy: { createdAt: 'asc' },
        }),
        prisma.auctionLot.count({ where: { seasonId, status: 'UNSOLD' } }),
    ]);
    const byTeam = new Map();
    const uniquePlayers = new Set();
    for (const n of noms) {
        uniquePlayers.add(n.playerId);
        const list = byTeam.get(n.teamId) || [];
        list.push(`${n.player.name} (${formatLakhs(n.player.basePriceLakhs)})`);
        byTeam.set(n.teamId, list);
    }
    const lines = teams.map((t) => {
        const picks = byTeam.get(t.id) || [];
        return `${t.emoji} **${t.code} (${picks.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}):** ${picks.length > 0 ? picks.join(', ') : '*None yet*'}`;
    });
    return new EmbedBuilder()
        .setColor('#38BDF8')
        .setTitle(`♻️ Unsold Re-Auction Nominations Board (${uniquePlayers.size} Unique Players)`)
        .setDescription(`**Total Unsold Pool:** ${totalUnsold} players • **Max Picks Per Team:** ${MAX_UNSOLD_NOMINATIONS_PER_TEAM}\n\n` +
        lines.join('\n'))
        .setFooter({ text: 'Every team can nominate up to 5 players via /auction nominate or the Pick button!' });
}
export async function buildUnsoldNominationPanelPayload(seasonId, teamId) {
    const [analysis, myNoms, cand] = await Promise.all([
        analyzeTeamAuctionState(seasonId, teamId),
        prisma.unsoldNomination.findMany({
            where: { seasonId, teamId },
            include: { player: true },
            orderBy: { createdAt: 'asc' },
        }),
        prisma.auctionLot.findMany({
            where: { seasonId, status: 'UNSOLD' },
            include: { player: true },
        }),
    ]);
    const { team, season } = analysis;
    const myIds = new Set(myNoms.map((n) => n.playerId));
    const rankedAvailable = cand
        .filter((l) => !myIds.has(l.playerId))
        .map((l) => ({ lot: l, eval: evaluatePlayerFitForTeam(analysis, l.player) }))
        .sort((a, b) => b.eval.fitScore - a.eval.fitScore || b.lot.player.overallRating - a.lot.player.overallRating)
        .slice(0, 25);
    const nomText = myNoms.length > 0
        ? myNoms
            .map((n, i) => `**${i + 1}. ${n.player.name}** (${formatPlayerRoleTag(n.player)} • OVR **${n.player.overallRating}** • Base **${formatLakhs(n.player.basePriceLakhs)}**)`)
            .join('\n')
        : `*No Unsold players nominated yet (${myNoms.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}).*`;
    const embed = new EmbedBuilder()
        .setColor(team.colorHex)
        .setTitle(`🎟️ Unsold Re-Auction Picks (${myNoms.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}) — ${team.emoji} ${team.name}`)
        .setDescription(`Every team can pick up to **${MAX_UNSOLD_NOMINATIONS_PER_TEAM} Unsold players** to bring back for Re-Auction!\n` +
        `• **Squad:** **${analysis.squadCount}/${season.minSquadSize}** min • **Purse Left:** **${formatLakhs(analysis.remainingPurseLakhs)}** (Max Bid **${formatLakhs(analysis.maxSingleBidLakhs)}** keeping ₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L/slot)\n\n` +
        `**📋 Your Selected Re-Auction Picks:**\n${nomText}`);
    const rows = [];
    if (myNoms.length < MAX_UNSOLD_NOMINATIONS_PER_TEAM && rankedAvailable.length > 0) {
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`aucnom:add:${seasonId}:${team.id}`)
            .setPlaceholder(`➕ Add Unsold Player Ranked by AI Fit (${myNoms.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM})`)
            .addOptions(rankedAvailable.map((r) => ({
            label: `${r.lot.player.name} (Fit ${r.eval.fitScore} • Base ${formatLakhs(r.lot.player.basePriceLakhs)})`.slice(0, 95),
            value: r.lot.player.id,
            description: `${formatPlayerRoleTag(r.lot.player)} • ${r.eval.fillsGaps[0] || 'Backup'} • Cap ${formatLakhs(r.eval.fairMaxBidLakhs)}`.slice(0, 95),
        })))));
    }
    if (myNoms.length > 0) {
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`aucnom:del:${seasonId}:${team.id}`)
            .setPlaceholder('🗑️ Remove a Nominated Player')
            .addOptions(myNoms.map((n) => ({
            label: `Remove: ${n.player.name} (${formatLakhs(n.player.basePriceLakhs)})`.slice(0, 95),
            value: n.playerId,
        })))));
    }
    rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`aucnom:ai:${seasonId}:${team.id}`)
        .setLabel('AI Pick Remaining Gaps')
        .setEmoji('🤖')
        .setStyle(ButtonStyle.Success), new ButtonBuilder()
        .setCustomId(`aucnom:clear:${seasonId}:${team.id}`)
        .setLabel('Clear My Picks')
        .setEmoji('🧹')
        .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`aucnom:refresh:${seasonId}:${team.id}`)
        .setLabel('Refresh')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Secondary)));
    return { embeds: [embed], components: rows };
}
export async function launchNominatedUnsoldReauction(opts) {
    const noms = await prisma.unsoldNomination.findMany({
        where: { seasonId: opts.seasonId },
        select: { playerId: true },
    });
    const nominatedIds = Array.from(new Set(noms.map((n) => n.playerId)));
    let requeued = 0;
    let nominatedMode = false;
    if (nominatedIds.length > 0) {
        nominatedMode = true;
        const res = await prisma.auctionLot.updateMany({
            where: { seasonId: opts.seasonId, status: 'UNSOLD', playerId: { in: nominatedIds } },
            data: {
                status: 'QUEUED',
                currentBidLakhs: 0,
                highestTeamId: null,
                bidCount: 0,
                endsAt: null,
                bidHistoryJson: '[]',
            },
        });
        requeued = res.count;
        await prisma.unsoldNomination.deleteMany({ where: { seasonId: opts.seasonId } });
    }
    else if (opts.allowAllFallback) {
        requeued = await buildAuctionPoolForSeason(opts.seasonId, true);
    }
    else {
        return {
            ok: false,
            requeuedCount: 0,
            nominatedMode: false,
            message: `ℹ️ No teams have nominated any Unsold players yet! Teams can pick up to **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** players via **Pick My 5 Unsold** or \`/auction nominate <player>\` (or Admin can run \`/auction unsold mode:all\`).`,
        };
    }
    if (requeued === 0) {
        return {
            ok: false,
            requeuedCount: 0,
            nominatedMode,
            message: 'ℹ️ No eligible Unsold lots remain to re-queue.',
        };
    }
    const nextPool = await findNextQueuedPool(opts.seasonId, undefined, false);
    if (!nextPool) {
        return { ok: false, requeuedCount: 0, nominatedMode, message: 'ℹ️ No queued pools ready.' };
    }
    void startNextQueuedLot({
        client: opts.client,
        seasonId: opts.seasonId,
        guildId: opts.guildId,
        channelId: opts.channelId,
        setFilter: nextPool.setKey,
        continuous: true,
        announcePool: true,
        startedByUserId: opts.actorUserId,
        isAcceleratedUnsold: true,
    });
    return {
        ok: true,
        requeuedCount: requeued,
        nominatedMode,
        message: nominatedMode
            ? `♻️ <@${opts.actorUserId}> launched the **Nominated Unsold Re-Auction** (**${requeued}** manager-nominated players queued, starting with **${AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey}**)!`
            : `♻️ <@${opts.actorUserId}> launched the **Accelerated Unsold Round** (**${requeued}** unsold players queued, starting with **${AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey}**)!`,
    };
}
export async function handlePoolGateButtonInteraction(opts) {
    const isOwnerOrAuctioneer = opts.actorUserId === opts.allowedUserId ||
        (opts.guildOwnerId && opts.actorUserId === opts.guildOwnerId);
    if (!isOwnerOrAuctioneer) {
        return {
            allowed: false,
            updateContent: opts.allowedUserId
                ? `❌ Only <@${opts.allowedUserId}> can choose whether to start the next pool or halt.`
                : '❌ Only the Server Owner / Auctioneer can use pool controls.',
        };
    }
    if (opts.action === 'pool_halt') {
        stopContinuousAuction(opts.seasonId);
        await prisma.auctionState
            .updateMany({
            where: { seasonId: opts.seasonId },
            data: { status: 'PAUSED', currentLotId: null },
        })
            .catch(() => { });
        return {
            allowed: true,
            updateContent: `⏸️ **Auction Halted** by <@${opts.actorUserId}>. Run \`/auction start\` anytime to pick up with the next pool!`,
        };
    }
    if (opts.action === 'pool_unsold' || opts.action === 'pool_unsold_nominated') {
        const res = await launchNominatedUnsoldReauction({
            client: opts.client,
            seasonId: opts.seasonId,
            guildId: opts.guildId,
            channelId: opts.channelId,
            actorUserId: opts.actorUserId,
            allowAllFallback: opts.action === 'pool_unsold',
        });
        if (!res.ok) {
            return { allowed: false, updateContent: res.message };
        }
        return { allowed: true, updateContent: res.message };
    }
    // pool_next
    const targetPool = opts.nextPoolKey;
    if (!targetPool) {
        return { allowed: true, updateContent: '🏁 No next pool specified.' };
    }
    const label = AUCTION_SET_LABELS[targetPool] || targetPool;
    void startNextQueuedLot({
        client: opts.client,
        seasonId: opts.seasonId,
        guildId: opts.guildId,
        channelId: opts.channelId,
        setFilter: targetPool,
        continuous: true,
        announcePool: true,
        startedByUserId: opts.actorUserId,
    });
    return {
        allowed: true,
        updateContent: `▶️ <@${opts.actorUserId}> started **${label}**!`,
    };
}
/**
 * Resets live auction progress (AUCTION/RTM buys & lots back to QUEUED) while preserving all RETENTION & ICON picks.
 */
export async function resetAuctionProgressForSeason(seasonId) {
    stopContinuousAuction(seasonId);
    for (const [lotId, sess] of activeRtmSessions.entries()) {
        if (sess.seasonId === seasonId)
            clearRtmSession(lotId);
    }
    const auctionRows = await prisma.teamRosterPlayer.findMany({
        where: { seasonId, acquiredVia: { in: ['AUCTION', 'RTM'] } },
        select: { id: true, teamId: true, priceLakhs: true },
    });
    await prisma.$transaction(async (tx) => {
        const refundByTeam = new Map();
        for (const r of auctionRows) {
            refundByTeam.set(r.teamId, (refundByTeam.get(r.teamId) ?? 0) + r.priceLakhs);
        }
        if (auctionRows.length > 0) {
            await tx.teamRosterPlayer.deleteMany({
                where: { id: { in: auctionRows.map((r) => r.id) } },
            });
        }
        for (const [teamId, refundLakhs] of refundByTeam.entries()) {
            await tx.franchiseTeam.update({
                where: { id: teamId },
                data: { spentLakhs: { decrement: refundLakhs } },
            });
        }
        await tx.unsoldNomination.deleteMany({ where: { seasonId } });
        await tx.auctionLot.updateMany({
            where: { seasonId },
            data: {
                status: 'QUEUED',
                currentBidLakhs: 0,
                highestTeamId: null,
                bidCount: 0,
                endsAt: null,
                soldAt: null,
                bidHistoryJson: '[]',
                nominatedByJson: '[]',
            },
        });
        await tx.auctionState.updateMany({
            where: { seasonId },
            data: {
                status: 'PAUSED',
                currentLotId: null,
                currentSet: 'MARQUEE_1',
            },
        });
    }, PRISMA_INTERACTIVE_TX_OPTS);
    invalidateAuctionPoolBuildCache(seasonId);
    await syncTeamRtmCardsForSeason(seasonId);
    await buildAuctionPoolForSeason(seasonId, false);
    const queuedLotsCount = await prisma.auctionLot.count({
        where: { seasonId, status: 'QUEUED' },
    });
    return {
        refundedBuysCount: auctionRows.length,
        queuedLotsCount,
    };
}
export async function autocompleteUnownedAuctionPlayers(seasonId, rawQuery) {
    const q = rawQuery.trim();
    const [seasonMeta, lots, owned] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { leagueCode: true } }),
        prisma.auctionLot.findMany({
            where: {
                seasonId,
                status: { in: ['QUEUED', 'UNSOLD'] },
                auctionSet: { not: ICON_AUCTION_SET },
                ...(q ? { player: { name: { contains: q, mode: 'insensitive' } } } : {}),
            },
            include: { player: true },
            orderBy: [{ player: { overallRating: 'desc' } }, { player: { name: 'asc' } }],
            take: 60,
        }),
        prisma.teamRosterPlayer.findMany({
            where: { seasonId },
            select: { playerId: true },
        }),
    ]);
    const leagueCode = seasonMeta?.leagueCode || 'IPL';
    const ownedSet = new Set(owned.map((r) => r.playerId));
    return lots
        .filter((l) => !ownedSet.has(l.playerId) && isPlayerEligibleForLeague(l.player, leagueCode))
        .slice(0, 25)
        .map((l) => {
        const p = l.player;
        const flag = formatLeagueOriginFlag(p.country, leagueCode);
        const st = l.status === 'UNSOLD' ? 'UNSOLD' : 'QUEUED';
        return {
            name: `${p.name} (${flag} OVR ${p.overallRating} • ${formatLakhs(p.basePriceLakhs)} • ${st})`.slice(0, 100),
            value: p.name.slice(0, 100),
        };
    });
}
export async function buildAdminPlayerCallPanelPayload(seasonId, opts) {
    await buildAuctionPoolForSeason(seasonId, false);
    const statusFilter = opts?.statusFilter || 'ALL';
    const searchQuery = opts?.searchQuery?.trim() || '';
    const [seasonMeta, allUnownedLots, owned] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { leagueCode: true } }),
        prisma.auctionLot.findMany({
            where: {
                seasonId,
                status: { in: ['QUEUED', 'UNSOLD'] },
                auctionSet: { not: ICON_AUCTION_SET },
                ...(searchQuery ? { player: { name: { contains: searchQuery, mode: 'insensitive' } } } : {}),
            },
            include: { player: true },
            orderBy: [{ player: { overallRating: 'desc' } }, { player: { basePriceLakhs: 'desc' } }, { player: { name: 'asc' } }],
        }),
        prisma.teamRosterPlayer.findMany({
            where: { seasonId },
            select: { playerId: true },
        }),
    ]);
    const leagueCode = seasonMeta?.leagueCode || 'IPL';
    const ownedSet = new Set(owned.map((r) => r.playerId));
    const cleanAll = allUnownedLots.filter((l) => !ownedSet.has(l.playerId) && isPlayerEligibleForLeague(l.player, leagueCode));
    const queuedCount = cleanAll.filter((l) => l.status === 'QUEUED').length;
    const unsoldCount = cleanAll.filter((l) => l.status === 'UNSOLD').length;
    const filtered = cleanAll.filter((l) => statusFilter === 'ALL' || l.status === statusFilter);
    const pageSize = 25;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = Math.max(0, Math.min(totalPages - 1, opts?.page ?? 0));
    const pageItems = filtered.slice(page * pageSize, (page + 1) * pageSize);
    const previewLines = pageItems.length > 0
        ? pageItems
            .slice(0, 12)
            .map((l, idx) => {
            const p = l.player;
            const flag = formatLeagueOriginFlag(p.country, leagueCode);
            const badge = l.status === 'UNSOLD' ? '♻️ `UNSOLD`' : '🟢 `QUEUED`';
            return `**${page * pageSize + idx + 1}.** ${flag} **${p.name}** (${formatPlayerRoleTag(p)} • OVR **${p.overallRating}** • Base **${formatLakhs(p.basePriceLakhs)}**) — ${badge}`;
        })
            .join('\n')
        : `*No unowned players matched${searchQuery ? ` \`${searchQuery}\`` : ''}.*`;
    const embed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle('📣 Call Specific Player to Auction Block (Admin)')
        .setDescription(`Pick any **Queued** or **Unsold** player below to put them straight on the live auction block inside \`#auction-hall\`!\n` +
        `• **Filter:** \`${statusFilter}\`${searchQuery ? ` • **Search:** \`${searchQuery}\`` : ''}\n` +
        `• **Available Unowned:** 🟢 **${queuedCount}** Queued • ♻️ **${unsoldCount}** Unsold • Page **${page + 1}/${totalPages}**\n\n` +
        previewLines)
        .setFooter({ text: 'Tip: Quick command — /auction player name:<player> (with live autocomplete!) or -call <player>' });
    const components = [];
    if (pageItems.length > 0) {
        components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`auccall:launch:${seasonId}:${statusFilter}:${page}`)
            .setPlaceholder('🎯 Pick Player to Send Live to Auction Block Now...')
            .addOptions(pageItems.map((l) => {
            const p = l.player;
            const flag = formatLeagueOriginFlag(p.country, leagueCode);
            const tag = l.status === 'UNSOLD' ? '♻️ UNSOLD' : '🟢 QUEUED';
            return {
                label: `${flag} ${p.name} (${formatLakhs(p.basePriceLakhs)})`.slice(0, 95),
                value: p.id,
                description: `${tag} • ${formatPlayerRoleTag(p)} • OVR ${p.overallRating} • ${(AUCTION_SET_LABELS[l.auctionSet] || l.auctionSet).split('—')[0].trim()}`.slice(0, 95),
            };
        }))));
    }
    components.push(new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`auccall:filter:${seasonId}:ALL:0`)
        .setLabel(`All (${cleanAll.length})`)
        .setStyle(statusFilter === 'ALL' ? ButtonStyle.Primary : ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`auccall:filter:${seasonId}:UNSOLD:0`)
        .setLabel(`Unsold (${unsoldCount})`)
        .setEmoji('♻️')
        .setStyle(statusFilter === 'UNSOLD' ? ButtonStyle.Primary : ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`auccall:filter:${seasonId}:QUEUED:0`)
        .setLabel(`Queued (${queuedCount})`)
        .setEmoji('🟢')
        .setStyle(statusFilter === 'QUEUED' ? ButtonStyle.Primary : ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`auccall:search:${seasonId}:${statusFilter}`)
        .setLabel('Search Name')
        .setEmoji('🔍')
        .setStyle(ButtonStyle.Success)));
    if (totalPages > 1) {
        components.push(new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId(`auccall:page:${seasonId}:${statusFilter}:${Math.max(0, page - 1)}:prev`)
            .setLabel('◀ Prev')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page <= 0), new ButtonBuilder()
            .setCustomId(`auccall:page:${seasonId}:${statusFilter}:${Math.min(totalPages - 1, page + 1)}:next`)
            .setLabel('Next ▶')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page >= totalPages - 1)));
    }
    return { embeds: [embed], components };
}
