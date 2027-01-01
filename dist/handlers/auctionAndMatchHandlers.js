import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChatInputCommandInteraction, EmbedBuilder, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { AUCTION_SET_LABELS, MAX_UNSOLD_NOMINATIONS_PER_TEAM, resolveAuctionSetKey, } from '../config/constants.js';
import { formatLeagueOriginFlag, getLeagueDefinition, resolveTeamCode, } from '../config/teams.js';
import { formatLakhs, formatOversFromBalls, parseAuctionChatBidLakhs, parseCurrencyToLakhs, } from '../utils/formatters.js';
import { deferIfSlash, getSourceGuildId, getSourceUser, isAuctioneerOrAdmin, isFriendlyHostOrAdmin, isHeadAdminOrOwner, replySource, } from '../utils/discordHelpers.js';
import { buildPredictionLeaderboardEmbed, claimDailyCoins, createCricketQuizPayload, createFriendlyChallenge, enhanceFriendlyEmbedWithTurningPoints, simulateSuperOverDuel, } from '../services/miniGamesService.js';
import { getOrCreateActiveSeason } from '../services/seasonService.js';
import { resolveLeagueSeasonForContext } from '../services/leagueUnlockService.js';
import { applyAuctionRoomPermissions, isMemberAdvisor, resolveUserTeam, switchTeamActiveBidder, syncAllSeasonBidders, } from '../services/registrationService.js';
import { findPlayerByQuery } from '../services/playerService.js';
import { computeTeamRtmAvailabilityFromRoster } from '../services/retentionService.js';
import { getTeamWithSquad, resolveAuthorizedTeam } from '../services/squadService.js';
import { buildAuctionHelperMessagePayload, } from '../services/auctionAiHelperService.js';
import { autoNominateAiUnsoldForTeam, buildAdminPlayerCallPanelPayload, buildAuctionPoolForSeason, buildUnsoldNominationPanelPayload, buildUnsoldNominationsBoardEmbed, continueAuction, getAuctionPoolDetail, getAuctionPoolsOverview, getAuctionSetSneakPeek, handleRtmWriteCommand, launchNominatedUnsoldReauction, nominateUnsoldPlayerForTeam, placeAuctionBid, removeUnsoldNominationForTeam, settleActiveLot, startNextQueuedLot, stopAuctionMidRun, togglePauseAuction, } from '../services/auctionService.js';
import { buildPoolPickerPanelPayload, buildPoolShortlistBoardEmbed, clearMyPoolPicks, isSeasonPickedOnlyMode, pickOrTogglePlayerInPool, setSeasonPickedOnlyMode, } from '../services/poolPickService.js';
import { autoScheduleEverythingForSeason, cascadePendingFixtureTimestamps, computeNextDailySessionKickoff, computeNextEveningKickoff, formatFixtureStageLabel, generatePlayoffsForSeason, generateSeasonSchedule, getGroupedStandings, getSeasonLeaderboards, getSeasonPlayoffBracketSnapshot, parseDailySessionClocks, parseDailySessionInput, parseIstClock, postponeSeasonSchedule, publishSeasonCalendarToChannel, resolveActiveMatchday, resolveLiveSlotGapMins, runScheduledOrFriendlyMatch, setSeasonFirstMatchTime, } from '../services/tournamentService.js';
import { renderIplFixturesOrResultsCard, renderIplPlayoffBracketCard, renderIplTableCard, } from '../renderers/tableAndFixturesRenderer.js';
import { renderCapsLeaderboardCard } from '../renderers/statsAndPlayerRenderer.js';
import { getActiveFantasyMatchday, getFantasyLeaderboard, getUserFantasyEntries, pickFantasyFive, } from '../services/fantasyService.js';
import { computeMatchWinOdds, getOrCreatePredictionWallet, parseCoinStake, placeMatchPrediction, } from '../services/predictionService.js';
import { buildMatchdayDigestAndPotd, computeExpandedSeasonAwards, computeSeasonRecords, computeTeamH2H, } from '../services/tournamentReportService.js';
import { requestStopAllActiveMatches } from '../services/liveMatchConsole.js';
export async function cmdAuctionStart(src, setFilter, modeArg, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId || !src.channelId)
        return;
    const { config, season, channels } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can start the continuous auction loop.');
        return;
    }
    await deferIfSlash(src, true);
    if (modeArg) {
        const pickedOnly = modeArg.toLowerCase() !== 'all';
        await setSeasonPickedOnlyMode(season.id, guildId, pickedOnly);
    }
    const targetChannelId = channels.auctionChannelId || src.channelId;
    if (src.guild) {
        await applyAuctionRoomPermissions(src.guild, guildId, 'spectate', targetChannelId).catch(() => { });
        await syncAllSeasonBidders(src.guild, season.id, guildId).catch(() => 0);
    }
    const user = getSourceUser(src);
    const resolvedSet = setFilter ? resolveAuctionSetKey(setFilter) || setFilter : undefined;
    const res = await startNextQueuedLot({
        client: src.client,
        seasonId: season.id,
        guildId,
        channelId: targetChannelId,
        setFilter: resolvedSet,
        continuous: true,
        announcePool: true,
        startedByUserId: user.id,
    });
    await replySource(src, {
        content: res.success && targetChannelId !== src.channelId
            ? `${res.message}\n📺 Auction started in <#${targetChannelId}>!`
            : res.message,
        ephemeral: true,
    });
}
export async function cmdAuctionStop(src, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can stop the auction.');
        return;
    }
    await deferIfSlash(src, true);
    const res = await stopAuctionMidRun(src.client, season.id);
    await replySource(src, res.message);
}
export async function cmdAuctionContinue(src, setFilter, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId || !src.channelId)
        return;
    const { config, season, channels } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can continue the auction.');
        return;
    }
    await deferIfSlash(src, false);
    const targetChannelId = channels.auctionChannelId || src.channelId;
    if (src.guild) {
        await applyAuctionRoomPermissions(src.guild, guildId, 'spectate', targetChannelId).catch(() => { });
    }
    const user = getSourceUser(src);
    const res = await continueAuction({
        client: src.client,
        seasonId: season.id,
        guildId,
        channelId: targetChannelId,
        setFilter,
        actorUserId: user.id,
    });
    await replySource(src, { content: res.message, ephemeral: !res.success });
}
export async function cmdAuctionBidder(src, targetArg, teamArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: teamArg,
        userId: user.id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: true,
    });
    const res = await switchTeamActiveBidder({
        seasonId: season.id,
        guildId,
        guild: src.guild || null,
        requesterId: user.id,
        isAdmin: isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId),
        targetArg,
        teamArg,
    });
    await replySource(src, { content: res.message, ephemeral: !res.success });
}
export async function cmdAuctionRoomLock(src, mode = 'spectate', leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId || !src.guild)
        return;
    const { config, season, channels } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can change Auction Room permissions.');
        return;
    }
    if (!['spectate', 'private', 'unlock'].includes(mode)) {
        await replySource(src, '❌ Mode must be `spectate`, `private`, or `unlock`.');
        return;
    }
    const res = await applyAuctionRoomPermissions(src.guild, guildId, mode, channels.auctionChannelId || src.channelId);
    if (!res.channelId) {
        await replySource(src, '❌ Auction Hall channel is not configured yet! Run `/setup` first.');
        return;
    }
    if (!res.ok) {
        await replySource(src, '❌ Missing **Manage Channels** / **Manage Roles** permission on the Auction Hall.');
        return;
    }
    const synced = await syncAllSeasonBidders(src.guild, season.id, guildId).catch(() => 0);
    const desc = mode === 'spectate'
        ? `👀 **Auction Hall (<#${res.channelId}>) locked to Bidder-Only Chat!**\n• **Spectators & Inactive Coaches:** Read-only\n• **Active \`@🔨 Auction Bidder\` (${synced} synced):** Can type bid numbers`
        : mode === 'private'
            ? `🔒 **Auction Hall (<#${res.channelId}>) set Private!**\nOnly **\`@🔨 Auction Bidder\` (${synced} synced)** & Staff can view and bid.`
            : `🔓 **Auction Hall (<#${res.channelId}>) unlocked** to default permissions.`;
    await replySource(src, desc);
}
export async function cmdAuctionNext(src, playerQuery, setFilter, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId || !src.channelId)
        return;
    const { config, season, channels } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can advance auction lots.');
        return;
    }
    await deferIfSlash(src, true);
    if (src.guild) {
        await syncAllSeasonBidders(src.guild, season.id, guildId).catch(() => 0);
    }
    const aucState = await prisma.auctionState.findUnique({ where: { seasonId: season.id }, select: { channelId: true } });
    const targetChannelId = aucState?.channelId || channels.auctionChannelId || src.channelId;
    const res = await startNextQueuedLot({
        client: src.client,
        seasonId: season.id,
        guildId,
        channelId: targetChannelId,
        specificPlayerQuery: playerQuery,
        setFilter,
        continuous: false,
    });
    await replySource(src, {
        content: res.success && targetChannelId !== src.channelId
            ? `${res.message}\n📺 Live lot posted in <#${targetChannelId}>!`
            : res.message,
        ephemeral: true,
    });
}
export async function cmdAuctionCallPlayer(src, playerQuery, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId || !src.channelId)
        return;
    const { config, season, channels } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, { content: '❌ Only Admins / Auctioneers can auction a specific player.', ephemeral: true });
        return;
    }
    const clean = playerQuery?.trim();
    if (!clean) {
        await deferIfSlash(src, true);
        const panel = await buildAdminPlayerCallPanelPayload(season.id, { statusFilter: 'ALL', page: 0 });
        await replySource(src, { ...panel, ephemeral: true });
        return;
    }
    await deferIfSlash(src, true);
    if (src.guild) {
        await syncAllSeasonBidders(src.guild, season.id, guildId).catch(() => 0);
    }
    const aucState = await prisma.auctionState.findUnique({
        where: { seasonId: season.id },
        select: { channelId: true },
    });
    const targetChannelId = aucState?.channelId || channels.auctionChannelId || src.channelId;
    const res = await startNextQueuedLot({
        client: src.client,
        seasonId: season.id,
        guildId,
        channelId: targetChannelId,
        specificPlayerQuery: clean,
        continuous: false,
    });
    await replySource(src, {
        content: res.success && targetChannelId !== src.channelId
            ? `${res.message}\n📺 Live lot posted in <#${targetChannelId}>!`
            : res.message,
        ephemeral: true,
    });
}
export async function cmdAuctionStatus(src, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: !leagueArg,
    });
    const teams = await prisma.franchiseTeam.findMany({
        where: { seasonId: season.id },
        orderBy: { code: 'asc' },
    });
    const [state, activeLot, queuedCount, soldCount, unsoldCount, counts, rtmRosters] = await Promise.all([
        prisma.auctionState.findUnique({ where: { seasonId: season.id } }),
        prisma.auctionLot.findFirst({
            where: { seasonId: season.id, status: { in: ['ACTIVE', 'RTM_WINDOW'] } },
            include: { player: true, highestTeam: true },
        }),
        prisma.auctionLot.count({ where: { seasonId: season.id, status: 'QUEUED' } }),
        prisma.auctionLot.count({ where: { seasonId: season.id, status: 'SOLD' } }),
        prisma.auctionLot.count({ where: { seasonId: season.id, status: 'UNSOLD' } }),
        prisma.teamRosterPlayer.groupBy({ by: ['teamId'], where: { seasonId: season.id }, _count: true }),
        prisma.teamRosterPlayer.findMany({
            where: { seasonId: season.id, acquiredVia: { in: ['RETENTION', 'RTM'] } },
            include: { player: true },
        }),
    ]);
    const countMap = new Map(counts.map((c) => [c.teamId, c._count]));
    const purseLines = teams
        .map((t) => {
        const rem = t.totalPurseLakhs - t.spentLakhs;
        const cnt = countMap.get(t.id) ?? 0;
        const avail = computeTeamRtmAvailabilityFromRoster({
            teamCode: t.code,
            rtmCardsLeft: t.rtmCardsLeft,
            rtmEnabled: season.rtmEnabled,
            maxOverseasRetentions: season.maxOverseasRetentions,
            roster: rtmRosters.filter((r) => r.teamId === t.id),
        });
        const rtmPart = season.rtmEnabled
            ? ` | 🪪 **${avail.rtmCardsLeft}**${avail.rtmCardsLeft > 0 ? ` (${avail.slotsTag})` : ''}`
            : '';
        return `${t.emoji} **${t.code}** — Purse: **${formatLakhs(rem)}** | Squad: **${cnt}/${season.maxSquadSize}**${rtmPart}`;
    })
        .join('\n');
    const activeText = activeLot
        ? `**${activeLot.player.name}** • Bid: **${formatLakhs(activeLot.currentBidLakhs || activeLot.basePriceLakhs)}** ${activeLot.highestTeam ? `(${activeLot.highestTeam.emoji} ${activeLot.highestTeam.code})` : '(Open)'}`
        : '*No lot currently on the block*';
    const embed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle(`🔨 Auction Status — ${season.name}`)
        .addFields({ name: 'State', value: `**${state?.status || 'IDLE'}** • Timer: **${state?.autoTimerSeconds || 25}s**`, inline: true }, { name: 'Pool Counts', value: `Queued: **${queuedCount}** • Sold: **${soldCount}** • Unsold: **${unsoldCount}**`, inline: true }, { name: 'Active Lot', value: activeText }, { name: '💰 Team Purses', value: purseLines });
    await replySource(src, { embeds: [embed] });
}
export async function cmdAuctionRtm(src, actionArg, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const roleIds = extractMemberRoleIds(src);
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: user.id,
        memberRoleIds: roleIds,
        preferUserTeam: !leagueArg,
    });
    const admin = isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId);
    const res = await handleRtmWriteCommand({
        client: src.client,
        seasonId: season.id,
        userId: user.id,
        isAdmin: admin,
        memberRoleIds: roleIds,
        actionArg,
    });
    await replySource(src, { content: res.message, ephemeral: !res.success });
}
export async function cmdAuctionPause(src, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can pause or resume the auction.');
        return;
    }
    await deferIfSlash(src, false);
    const res = await togglePauseAuction(src.client, season.id);
    await replySource(src, res.message);
}
export async function cmdAuctionSold(src, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can force gavel sale.');
        return;
    }
    const lot = await prisma.auctionLot.findFirst({ where: { seasonId: season.id, status: 'ACTIVE' } });
    if (!lot) {
        await replySource(src, '❌ No active auction lot.');
        return;
    }
    const user = getSourceUser(src);
    const res = await settleActiveLot(src.client, season.id, lot.id, 'ADMIN_SOLD', { actorUserId: user.id });
    await replySource(src, { content: res.message, ephemeral: true });
}
function extractMemberRoleIds(src) {
    return src.member && 'roles' in src.member && src.member.roles && 'cache' in src.member.roles
        ? Array.from(src.member.roles.cache.keys())
        : [];
}
export async function cmdAuctionUnsold(src, modeArg, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { config, season, channels } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Only Admins / Auctioneers can pass lots or launch unsold re-auctions.');
        return;
    }
    const activeLot = await prisma.auctionLot.findFirst({ where: { seasonId: season.id, status: 'ACTIVE' } });
    if (activeLot) {
        const res = await settleActiveLot(src.client, season.id, activeLot.id, 'ADMIN_UNSOLD');
        await replySource(src, { content: res.message, ephemeral: true });
        return;
    }
    const mode = modeArg?.toLowerCase();
    if (mode === 'all') {
        const requeued = await buildAuctionPoolForSeason(season.id, true);
        await replySource(src, requeued > 0
            ? `♻️ Re-queued all **${requeued} unsold players** for the Accelerated Unsold Round! Use \`/auction start\` or \`/auction next\` to begin.`
            : 'ℹ️ There are currently no unsold players to re-queue.');
        return;
    }
    const res = await launchNominatedUnsoldReauction({
        client: src.client,
        seasonId: season.id,
        guildId,
        channelId: channels.auctionChannelId || src.channelId,
        actorUserId: getSourceUser(src).id,
        allowAllFallback: false,
    });
    await replySource(src, res.message);
}
export async function cmdAuctionHelper(src, playerQuery, teamArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const roleIds = extractMemberRoleIds(src);
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: teamArg,
        userId: user.id,
        memberRoleIds: roleIds,
        preferUserTeam: true,
    });
    const admin = isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId);
    const auth = await resolveAuthorizedTeam(season.id, user.id, admin, teamArg, roleIds, undefined, src.channelId);
    let team = auth.team;
    if (!team && isMemberAdvisor(src.member, config.advisorRoleId)) {
        if (teamArg) {
            const code = resolveTeamCode(teamArg);
            if (code)
                team = await getTeamWithSquad(season.id, code);
        }
        else {
            team = await prisma.franchiseTeam.findFirst({
                where: { seasonId: season.id, officeChannelId: src.channelId },
                include: { roster: { include: { player: true } } },
            });
        }
    }
    if (!team) {
        await replySource(src, {
            content: auth.error || '❌ You must manage an IPL franchise (or be an Advisor inside a War Room) to open the AI Auction Helper.',
            ephemeral: true,
        });
        return;
    }
    const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
    if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
        await replySource(src, `🔒 AI Auction Strategy is private! Open <#${team.officeChannelId}> or use \`/auction helper\` so rivals cannot see your targets & budget.`);
        return;
    }
    await deferIfSlash(src, outsideWarRoom);
    let playerFocus = null;
    let initialTab = 'OVERVIEW';
    const tabRaw = playerQuery?.trim().toLowerCase();
    if (tabRaw === 'overview' || tabRaw === 'gaps' || tabRaw === 'budget') {
        initialTab = 'OVERVIEW';
    }
    else if (tabRaw === 'targets' || tabRaw === 'target') {
        initialTab = 'TARGETS';
    }
    else if (tabRaw === 'bargains' || tabRaw === 'steals' || tabRaw === 'cheap') {
        initialTab = 'BARGAINS';
    }
    else if (tabRaw === 'active' || tabRaw === 'lot' || tabRaw === 'current') {
        initialTab = 'ACTIVE_LOT';
    }
    else if (playerQuery?.trim()) {
        playerFocus = await findPlayerByQuery(playerQuery.trim());
        if (!playerFocus) {
            await replySource(src, {
                content: `❌ Player matching \`${playerQuery.trim()}\` not found.`,
                ephemeral: outsideWarRoom,
            });
            return;
        }
        initialTab = 'ACTIVE_LOT';
    }
    const payload = await buildAuctionHelperMessagePayload(season.id, team.id, {
        tab: initialTab,
        playerFocus,
    });
    await replySource(src, { ...payload, ephemeral: outsideWarRoom });
}
export async function cmdAuctionNominate(src, playerArg, removeFlag = false, teamArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const roleIds = extractMemberRoleIds(src);
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: teamArg,
        userId: user.id,
        memberRoleIds: roleIds,
        preferUserTeam: true,
    });
    const admin = isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId);
    const cleaned = playerArg?.trim() || '';
    const low = cleaned.toLowerCase();
    if (low === 'board' || low === 'list') {
        const board = await buildUnsoldNominationsBoardEmbed(season.id);
        await replySource(src, { embeds: [board] });
        return;
    }
    const auth = await resolveAuthorizedTeam(season.id, user.id, admin, teamArg, roleIds, 'AUCTION');
    if (!auth.team) {
        await replySource(src, {
            content: auth.error || '❌ Only Franchise Managers or Auction Co-Managers can nominate Unsold players.',
            ephemeral: true,
        });
        return;
    }
    const team = auth.team;
    const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
    if (!cleaned) {
        if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
            await replySource(src, `🔒 Unsold picker is private! Run \`-nominate\` inside <#${team.officeChannelId}> or use \`/auction nominate\`.`);
            return;
        }
        const panel = await buildUnsoldNominationPanelPayload(season.id, team.id);
        await replySource(src, { ...panel, ephemeral: outsideWarRoom });
        return;
    }
    if (low === 'auto' || low === 'ai') {
        const aiRes = await autoNominateAiUnsoldForTeam(season.id, team.id);
        if (aiRes.addedNames.length === 0) {
            await replySource(src, {
                content: aiRes.totalCount >= MAX_UNSOLD_NOMINATIONS_PER_TEAM
                    ? `ℹ️ ${team.emoji} **${team.code}** already filled all **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** Unsold nomination slots.`
                    : 'ℹ️ No affordable Unsold players remain to auto-nominate right now.',
                ephemeral: true,
            });
            return;
        }
        const panel = await buildUnsoldNominationPanelPayload(season.id, team.id);
        await replySource(src, {
            content: `🤖 AI auto-picked **${aiRes.addedNames.length}** Unsold player(s) for ${team.emoji} **${team.code}** (**${aiRes.totalCount}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}**): ${aiRes.addedNames.join(', ')}`,
            ...panel,
            ephemeral: outsideWarRoom,
        });
        return;
    }
    if (low === 'clear' || low === 'reset') {
        await prisma.unsoldNomination.deleteMany({ where: { seasonId: season.id, teamId: team.id } });
        await replySource(src, {
            content: `🧹 Cleared all Unsold Re-Auction nominations for ${team.emoji} **${team.code}** (0/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}).`,
            ephemeral: outsideWarRoom,
        });
        return;
    }
    const removeMatch = cleaned.match(/^(?:remove|del|delete|rm)\s+(.+)$/i);
    if (removeFlag || removeMatch) {
        const targetQuery = removeMatch ? removeMatch[1].trim() : cleaned;
        const remRes = await removeUnsoldNominationForTeam({
            seasonId: season.id,
            teamId: team.id,
            playerQueryOrId: targetQuery,
        });
        await replySource(src, { content: remRes.message, ephemeral: outsideWarRoom || !remRes.success });
        return;
    }
    const nomRes = await nominateUnsoldPlayerForTeam({
        seasonId: season.id,
        actorUserId: user.id,
        isAdmin: admin,
        memberRoleIds: roleIds,
        playerQuery: cleaned,
        teamOverride: teamArg,
    });
    await replySource(src, { content: nomRes.message, ephemeral: outsideWarRoom || !nomRes.success });
}
export async function cmdAuctionTimer(src, seconds, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, '❌ Admin / Auctioneer permission required.');
        return;
    }
    const clamped = Math.max(10, Math.min(120, seconds));
    await prisma.auctionState.upsert({
        where: { seasonId: season.id },
        update: { autoTimerSeconds: clamped },
        create: { seasonId: season.id, guildId, autoTimerSeconds: clamped },
    });
    await replySource(src, `⏱️ Auction countdown timer set to **${clamped} seconds**.`);
}
export async function cmdBid(src, amountArg, teamArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const roleIds = extractMemberRoleIds(src);
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: teamArg,
        userId: user.id,
        memberRoleIds: roleIds,
        preferUserTeam: true,
    });
    const admin = isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId);
    let explicitAmountLakhs;
    if (amountArg) {
        const activeLot = await prisma.auctionLot.findFirst({ where: { seasonId: season.id, status: 'ACTIVE' } });
        const refLakhs = activeLot ? (activeLot.currentBidLakhs > 0 ? activeLot.currentBidLakhs : activeLot.basePriceLakhs) : 100;
        const parsed = parseAuctionChatBidLakhs(amountArg, refLakhs) ?? parseCurrencyToLakhs(amountArg);
        if (!parsed) {
            await replySource(src, `❌ Invalid bid amount \`${amountArg}\`. Examples: \`2\`, \`4.5\`, \`75l\`, \`2cr\`.`);
            return;
        }
        explicitAmountLakhs = parsed;
    }
    const res = await placeAuctionBid({
        client: src.client,
        seasonId: season.id,
        userId: user.id,
        isAdmin: admin,
        memberRoleIds: roleIds,
        teamOverride: teamArg,
        explicitAmountLakhs,
    });
    await replySource(src, { content: res.message, ephemeral: !res.success });
}
const MATCH_LOCKED_MSG = '🔒 **Match & Friendly commands are locked!** Only the **Server Owner** and **Head Admins** can run simulated matches or generate schedules.';
export async function cmdScheduleGenerate(src, format = 'GROUP_IPL', reshuffleGroups = false) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const res = await generateSeasonSchedule(season.id, guildId, format, { reshuffleGroups });
    if (res.success) {
        const cal = await publishSeasonCalendarToChannel(src.client, guildId, season.id).catch(() => ({ ok: false }));
        await replySource(src, res.message + (cal.ok && 'channelId' in cal && cal.channelId ? `\n📅 Synced full calendar to <#${cal.channelId}>!` : ''));
        return;
    }
    await replySource(src, res.message);
}
export async function cmdScheduleCalendar(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const cal = await publishSeasonCalendarToChannel(src.client, guildId, season.id);
    if (!cal.ok || !cal.channelId) {
        await replySource(src, '❌ No `#calendar` channel found yet! Run `/setup` first so CricVerse creates `#calendar` & all 12 Stadium channels.');
        return;
    }
    await replySource(src, `📅 Updated Season Calendar & Active Matchday board in <#${cal.channelId}>!`);
}
export async function cmdScheduleGroups(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const grouped = await getGroupedStandings(season.id);
    if (!grouped.hasGroups) {
        await replySource(src, 'ℹ️ This season does not have **Group 1 & Group 2** seeded yet! Head Admin/Owner can run `/schedule generate` (`GROUP_IPL`) to draw the 2 groups of 6.');
        return;
    }
    const fmtGroup = (list) => list
        .map((t, i) => {
        const badge = i === 0 ? '👑 #1 (Q1)' : i < 3 ? `✅ #${i + 1} (Elim)` : `⬜ #${i + 1}`;
        return `${badge} ${t.emoji} **${t.code}** — ${t.won}W-${t.lost}L • **${t.points} pts** (${t.nrrLabel})`;
    })
        .join('\n');
    const embed = new EmbedBuilder()
        .setColor('#38BDF8')
        .setTitle(`📊 2-Group IPL Blueprint — ${season.name}`)
        .setDescription(`Each team plays its own group **2× (10 matches)** + opposite group **1× (6 matches)** = **16 league matches/team**!\n` +
        `Top **3** from each group qualify for the **6-Team Page-Playoff Bracket** (\`/schedule bracket\`).`)
        .addFields({ name: `🔹 Group 1 (${grouped.group1.length})`, value: fmtGroup(grouped.group1), inline: true }, { name: `🔸 Group 2 (${grouped.group2.length})`, value: fmtGroup(grouped.group2), inline: true });
    await replySource(src, { embeds: [embed] });
}
export async function cmdScheduleBracket(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const snap = await getSeasonPlayoffBracketSnapshot(season.id);
    const g1 = snap.grouped.group1;
    const g2 = snap.grouped.group2;
    const toNode = (title, fx, fallbackHome, fallbackAway) => {
        if (!fx) {
            return {
                title,
                status: 'PENDING',
                home: fallbackHome,
                away: fallbackAway,
            };
        }
        const done = fx.status === 'COMPLETED';
        return {
            title,
            matchNumber: fx.matchNumber,
            status: done ? 'COMPLETED' : 'SCHEDULED',
            home: {
                code: fx.homeTeam.code,
                score: done ? `${fx.homeRuns ?? 0}/${fx.homeWickets ?? 0}` : null,
                isWinner: done && fx.winnerTeamId === fx.homeTeamId,
            },
            away: {
                code: fx.awayTeam.code,
                score: done ? `${fx.awayRuns ?? 0}/${fx.awayWickets ?? 0}` : null,
                isWinner: done && fx.winnerTeamId === fx.awayTeamId,
            },
            note: fx.winMargin,
        };
    };
    const q1Node = toNode('QUALIFIER 1', snap.q1, { code: g1[0]?.code || 'G1 #1', label: 'G1 #1' }, { code: g2[0]?.code || 'G2 #1', label: 'G2 #1' });
    const e1Node = toNode('ELIMINATOR 1', snap.elim1, { code: g1[1]?.code || 'G1 #2', label: 'G1 #2' }, { code: g2[2]?.code || 'G2 #3', label: 'G2 #3' });
    const e2Node = toNode('ELIMINATOR 2', snap.elim2, { code: g2[1]?.code || 'G2 #2', label: 'G2 #2' }, { code: g1[2]?.code || 'G1 #3', label: 'G1 #3' });
    const eSfNode = toNode('ELIM SEMI-FINAL', snap.elimSf, { code: 'W(Elim 1)' }, { code: 'W(Elim 2)' });
    const q2Node = toNode('QUALIFIER 2', snap.q2, { code: 'Loser(Q1)' }, { code: 'W(Elim SF)' });
    const finNode = toNode('GRAND FINAL', snap.final, { code: 'Winner(Q1)' }, { code: 'Winner(Q2)' });
    const champCode = snap.final?.status === 'COMPLETED' && snap.final.winnerTeamId
        ? snap.final.winnerTeamId === snap.final.homeTeamId
            ? snap.final.homeTeam.code
            : snap.final.awayTeam.code
        : null;
    const png = renderIplPlayoffBracketCard({
        seasonName: season.name,
        q1: q1Node,
        elim1: e1Node,
        elim2: e2Node,
        elimSf: eSfNode,
        q2: q2Node,
        final: finNode,
        championCode: champCode,
    });
    const fmtLine = (n) => `**${n.title}**${n.matchNumber ? ` (#${n.matchNumber})` : ''}: ` +
        `\`${n.home.code}${n.home.score ? ` ${n.home.score}` : ''}\` vs \`${n.away.code}${n.away.score ? ` ${n.away.score}` : ''}\`` +
        (n.note ? ` → **${n.note}**` : n.status === 'PENDING' ? ' *(Projected)*' : ' *(Scheduled)*');
    const embed = new EmbedBuilder()
        .setColor('#A855F7')
        .setTitle(`🏆 Playoff Bracket — ${season.name}`)
        .setDescription([
        fmtLine(q1Node),
        fmtLine(e1Node),
        fmtLine(e2Node),
        fmtLine(eSfNode),
        fmtLine(q2Node),
        fmtLine(finNode),
        champCode ? `\n👑 **Champion:** 🏆 **${champCode}**!` : '',
    ]
        .filter(Boolean)
        .join('\n'));
    const att = new AttachmentBuilder(png, { name: 'ipl_bracket.png' });
    embed.setImage('attachment://ipl_bracket.png');
    await replySource(src, { embeds: [embed], files: [att] });
}
const FIXTURE_LIST_SELECT = {
    id: true,
    matchNumber: true,
    matchday: true,
    stage: true,
    status: true,
    scheduledAt: true,
    homeTeamId: true,
    awayTeamId: true,
    winnerTeamId: true,
    winMargin: true,
    homeRuns: true,
    homeWickets: true,
    awayRuns: true,
    awayWickets: true,
    venue: true,
    homeTeam: {
        select: { id: true, code: true, name: true, emoji: true, logoUrl: true, stadiumChannelId: true },
    },
    awayTeam: {
        select: { id: true, code: true, name: true, emoji: true, logoUrl: true, stadiumChannelId: true },
    },
};
export async function buildMatchdaySchedulePayload(seasonId, requestedMd) {
    const [season, allFixtures] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.matchFixture.findMany({
            where: { seasonId },
            select: FIXTURE_LIST_SELECT,
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        }),
    ]);
    const seasonName = season?.name || 'Season 1';
    if (allFixtures.length === 0) {
        return {
            embeds: [
                new EmbedBuilder()
                    .setColor('#38BDF8')
                    .setTitle(`📅 IPL Schedule — ${seasonName}`)
                    .setDescription('*No league fixtures generated yet. Head Admin / Owner can run `/schedule generate`.*'),
            ],
            components: [],
            files: [],
        };
    }
    const mdNumbers = Array.from(new Set(allFixtures.map((f) => f.matchday))).sort((a, b) => a - b);
    const activeMd = await resolveActiveMatchday(seasonId);
    const targetMd = requestedMd && mdNumbers.includes(requestedMd)
        ? requestedMd
        : requestedMd
            ? Math.min(Math.max(1, requestedMd), mdNumbers[mdNumbers.length - 1])
            : activeMd;
    const mdIdx = mdNumbers.indexOf(targetMd);
    const prevMd = mdIdx > 0 ? mdNumbers[mdIdx - 1] : null;
    const nextMd = mdIdx >= 0 && mdIdx < mdNumbers.length - 1 ? mdNumbers[mdIdx + 1] : null;
    const list = allFixtures.filter((f) => f.matchday === targetMd);
    const lines = list.map((f) => {
        const stTag = f.homeTeam.stadiumChannelId ? `<#${f.homeTeam.stadiumChannelId}>` : `*${f.venue}*`;
        const tsPart = f.status !== 'COMPLETED' && f.scheduledAt
            ? ` · <t:${Math.floor(f.scheduledAt.getTime() / 1000)}:t> (<t:${Math.floor(f.scheduledAt.getTime() / 1000)}:R>)`
            : '';
        const statusText = f.status === 'COMPLETED'
            ? `✅ ${f.homeTeam.code} ${f.homeRuns}/${f.homeWickets} vs ${f.awayTeam.code} ${f.awayRuns}/${f.awayWickets} — *${f.winMargin}*`
            : `${f.homeTeam.emoji} **${f.homeTeam.code}** vs ${f.awayTeam.emoji} **${f.awayTeam.code}**${tsPart}`;
        return `**#${f.matchNumber}** [${formatFixtureStageLabel(f.stage)}] ${statusText} • 🏟️ ${stTag}`;
    });
    const allCompleted = list.length > 0 && list.every((f) => f.status === 'COMPLETED');
    const cardMode = allCompleted ? 'RESULTS' : 'FIXTURES';
    const png = list.length > 0
        ? await renderIplFixturesOrResultsCard(seasonName, `MATCHDAY ${targetMd} ${cardMode}`, cardMode, list.map((f) => ({
            matchNumber: f.matchNumber,
            stage: formatFixtureStageLabel(f.stage),
            status: f.status,
            homeCode: f.homeTeam.code,
            homeName: f.homeTeam.name,
            homeLogoUrl: f.homeTeam.logoUrl,
            homeRuns: f.homeRuns,
            homeWickets: f.homeWickets,
            awayCode: f.awayTeam.code,
            awayName: f.awayTeam.name,
            awayLogoUrl: f.awayTeam.logoUrl,
            awayRuns: f.awayRuns,
            awayWickets: f.awayWickets,
            venue: f.venue,
            winMargin: f.winMargin,
        }))).catch(() => null)
        : null;
    const embed = new EmbedBuilder()
        .setColor(allCompleted ? '#22C55E' : '#38BDF8')
        .setTitle(`📅 Matchday ${targetMd} of ${mdNumbers[mdNumbers.length - 1]} — ${seasonName}`)
        .setDescription(lines.join('\n').slice(0, 4000))
        .setFooter({ text: `Active Matchday: ${activeMd} • Use -fixtures <md> or -fixtures mine` });
    const navRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`schedbtn:md:${seasonId}:${prevMd ?? targetMd}`)
        .setLabel('◀ Prev MD')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(prevMd === null), new ButtonBuilder()
        .setCustomId(`schedbtn:md:${seasonId}:${nextMd ?? targetMd}`)
        .setLabel('Next MD ▶')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(nextMd === null), new ButtonBuilder()
        .setCustomId(`schedbtn:mine:${seasonId}`)
        .setLabel('My Team Schedule')
        .setEmoji('📍')
        .setStyle(ButtonStyle.Primary), new ButtonBuilder()
        .setCustomId(`schedbtn:bracket:${seasonId}`)
        .setLabel('Playoff Bracket')
        .setEmoji('🏆')
        .setStyle(ButtonStyle.Success));
    const files = [];
    if (png) {
        const fname = `ipl_md_${targetMd}.png`;
        files.push(new AttachmentBuilder(png, { name: fname }));
        embed.setImage(`attachment://${fname}`);
    }
    return { embeds: [embed], components: [navRow], files };
}
export async function buildTeamFixturesPayload(seasonId, teamId) {
    const [team, fixtures] = await Promise.all([
        prisma.franchiseTeam.findUnique({ where: { id: teamId } }),
        prisma.matchFixture.findMany({
            where: {
                seasonId,
                OR: [{ homeTeamId: teamId }, { awayTeamId: teamId }],
            },
            select: FIXTURE_LIST_SELECT,
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        }),
    ]);
    if (!team) {
        return { content: '❌ Franchise not found.', embeds: [], components: [], files: [] };
    }
    const lines = fixtures.map((f) => {
        const isHome = f.homeTeamId === team.id;
        const opp = isHome ? f.awayTeam : f.homeTeam;
        const haTag = isHome ? '🏠 HOME' : '✈️ AWAY';
        const stTag = f.homeTeam.stadiumChannelId ? `<#${f.homeTeam.stadiumChannelId}>` : f.venue.split(',')[0];
        if (f.status === 'COMPLETED') {
            const won = f.winnerTeamId === team.id;
            return `${won ? '🟢' : '🔴'} **MD ${String(f.matchday).padStart(2, '0')}** (#${f.matchNumber}) ${haTag} vs ${opp.emoji}**${opp.code}** — ${f.homeTeam.code} ${f.homeRuns}/${f.homeWickets} vs ${f.awayTeam.code} ${f.awayRuns}/${f.awayWickets} (*${f.winMargin}*)`;
        }
        const tsPart = f.scheduledAt ? ` · <t:${Math.floor(f.scheduledAt.getTime() / 1000)}:d> <t:${Math.floor(f.scheduledAt.getTime() / 1000)}:t>` : '';
        return `🗓️ **MD ${String(f.matchday).padStart(2, '0')}** (#${f.matchNumber} • ${formatFixtureStageLabel(f.stage)}) ${haTag} vs ${opp.emoji}**${opp.code}** • 🏟️ ${stTag}${tsPart}`;
    });
    const played = fixtures.filter((f) => f.status === 'COMPLETED').length;
    const homeTotal = fixtures.filter((f) => f.homeTeamId === team.id).length;
    const embed = new EmbedBuilder()
        .setColor(team.colorHex)
        .setTitle(`📍 ${team.emoji} ${team.name} — Season Schedule (${fixtures.length} Matches)`)
        .setDescription(`**Group:** ${team.leagueGroup === 'G1' ? '🔹 Group 1' : team.leagueGroup === 'G2' ? '🔸 Group 2' : 'Single League'} • ` +
        `**Home/Away:** ${homeTotal}H / ${fixtures.length - homeTotal}A • **Played:** ${played}/${fixtures.length}\n\n` +
        (lines.join('\n').slice(0, 3850) || '*No matches scheduled yet.*'))
        .setFooter({ text: 'Use -fixtures <matchday> to inspect full Matchday boards' });
    return { embeds: [embed], components: [], files: [] };
}
export async function cmdScheduleList(src, mode = 'FIXTURES', opts = {}) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const user = getSourceUser(src);
    const roleIds = extractMemberRoleIds(src);
    const isMine = Boolean(opts.filter && ['mine', 'my', 'me'].includes(opts.filter.trim().toLowerCase()));
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: isMine ? undefined : opts.filter,
        userId: user.id,
        memberRoleIds: roleIds,
        preferUserTeam: isMine,
    });
    if (opts.filter) {
        const low = opts.filter.trim().toLowerCase();
        if (low === 'mine' || low === 'my' || low === 'me') {
            const myTeam = await resolveUserTeam(season.id, user.id, roleIds);
            if (!myTeam) {
                await replySource(src, {
                    content: '❌ You are not managing or co-managing an IPL franchise in this season yet (`-fixtures <team>` e.g. `-fixtures mi`).',
                    ephemeral: true,
                });
                return;
            }
            const teamPayload = await buildTeamFixturesPayload(season.id, myTeam.id);
            await replySource(src, teamPayload);
            return;
        }
        const code = resolveTeamCode(opts.filter);
        if (code) {
            const targetTeam = await prisma.franchiseTeam.findUnique({
                where: { seasonId_code: { seasonId: season.id, code } },
            });
            if (targetTeam) {
                const teamPayload = await buildTeamFixturesPayload(season.id, targetTeam.id);
                await replySource(src, teamPayload);
                return;
            }
        }
    }
    if (mode === 'FIXTURES') {
        const mdPayload = await buildMatchdaySchedulePayload(season.id, opts.matchday);
        await replySource(src, mdPayload);
        return;
    }
    const completed = await prisma.matchFixture.findMany({
        where: { seasonId: season.id, status: 'COMPLETED', ...(opts.matchday ? { matchday: opts.matchday } : {}) },
        select: FIXTURE_LIST_SELECT,
        orderBy: [{ matchNumber: 'desc' }],
        take: 10,
    });
    const png = completed.length > 0
        ? await renderIplFixturesOrResultsCard(season.name, opts.matchday ? `MATCHDAY ${opts.matchday} RESULTS` : 'OFFICIAL MATCH RESULTS', 'RESULTS', completed.map((f) => ({
            matchNumber: f.matchNumber,
            stage: formatFixtureStageLabel(f.stage),
            status: f.status,
            homeCode: f.homeTeam.code,
            homeName: f.homeTeam.name,
            homeLogoUrl: f.homeTeam.logoUrl,
            homeRuns: f.homeRuns,
            homeWickets: f.homeWickets,
            awayCode: f.awayTeam.code,
            awayName: f.awayTeam.name,
            awayLogoUrl: f.awayTeam.logoUrl,
            awayRuns: f.awayRuns,
            awayWickets: f.awayWickets,
            venue: f.venue,
            winMargin: f.winMargin,
        }))).catch(() => null)
        : null;
    const doneText = completed.length > 0
        ? completed
            .map((f) => `**#${f.matchNumber}** (MD ${f.matchday}) ${f.homeTeam.code} ${f.homeRuns}/${f.homeWickets} vs ${f.awayTeam.code} ${f.awayRuns}/${f.awayWickets} — *${f.winMargin}*`)
            .join('\n')
        : '*No matches completed yet.*';
    const embed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle(`✅ IPL ${opts.matchday ? `Matchday ${opts.matchday} ` : ''}Results — ${season.name}`)
        .setDescription(doneText);
    if (png) {
        const att = new AttachmentBuilder(png, { name: 'ipl_results.png' });
        embed.setImage('attachment://ipl_results.png');
        await replySource(src, { embeds: [embed], files: [att] });
    }
    else {
        await replySource(src, { embeds: [embed] });
    }
}
export async function cmdSchedulePlayoffs(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const res = await generatePlayoffsForSeason(season.id, guildId);
    if (res.success) {
        await publishSeasonCalendarToChannel(src.client, guildId, season.id).catch(() => { });
    }
    await replySource(src, res.message);
}
export async function cmdMatchSim(src, opts) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    await deferIfSlash(src, false);
    let fixtureId;
    if (opts.matchNumber) {
        const f = await prisma.matchFixture.findUnique({
            where: { seasonId_matchNumber: { seasonId: season.id, matchNumber: opts.matchNumber } },
        });
        if (!f) {
            await replySource(src, `❌ Match #${opts.matchNumber} not found in this season.`);
            return;
        }
        fixtureId = f.id;
    }
    const liveMode = opts.mode !== 'FAST';
    let repliedEarly = false;
    const res = await runScheduledOrFriendlyMatch({
        client: src.client,
        seasonId: season.id,
        fixtureId,
        liveMode,
        channelId: src.channelId || undefined,
        onBroadcastStarted: liveMode
            ? async (stadiumChannelId) => {
                repliedEarly = true;
                await replySource(src, stadiumChannelId && stadiumChannelId !== src.channelId
                    ? `🎙️ **Live Ball-by-Ball Match Broadcast Starting!** Tune into <#${stadiumChannelId}> *(use \`-match stop\` to halt anytime)*.`
                    : '🎙️ **Live Ball-by-Ball Match Broadcast Starting!**').catch(() => { });
            }
            : undefined,
    });
    if (!res.success || !res.embed) {
        if (!repliedEarly)
            await replySource(src, res.message);
        return;
    }
    if (liveMode) {
        if (!repliedEarly) {
            await replySource(src, res.stadiumChannelId && res.stadiumChannelId !== src.channelId
                ? `✅ Live match broadcasted inside <#${res.stadiumChannelId}>!`
                : '✅ Live over-by-over match broadcast finished!');
        }
    }
    else {
        await replySource(src, {
            content: res.stadiumChannelId && res.stadiumChannelId !== src.channelId
                ? `🏟️ Official match result also posted in <#${res.stadiumChannelId}>`
                : undefined,
            embeds: [res.embed],
        });
    }
}
export async function cmdMatchFriendly(src, opts) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: opts.home,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isFriendlyHostOrAdmin(src, config.friendlyRoleId)) {
        await replySource(src, {
            content: '🔒 **Friendlies are locked to Friendly Hosts & Admins!** Ask the Owner/Admin to grant you **`@🤝 Friendly Host`** (`/admin friendlyhost @you`), or challenge a rival manager directly with **`/challenge`** (`-challenge <team>`)!',
            ephemeral: true,
        });
        return;
    }
    if (!opts.home.trim() || !opts.away.trim()) {
        await replySource(src, 'Usage: `-friendly <team1> <team2> [flat|pace|spin|balanced]` (e.g. `-friendly mi csk`)');
        return;
    }
    await deferIfSlash(src, false);
    // Friendlies strictly run in Fast-Sim mode to keep host CPU low between official broadcasts.
    const res = await runScheduledOrFriendlyMatch({
        client: src.client,
        seasonId: season.id,
        homeCode: opts.home,
        awayCode: opts.away,
        pitchOverride: opts.pitch,
        liveMode: false,
        channelId: src.channelId || undefined,
    });
    if (!res.success || !res.embed || !res.sim || !res.homeTeam || !res.awayTeam) {
        await replySource(src, res.message);
        return;
    }
    const upgraded = enhanceFriendlyEmbedWithTurningPoints({
        embed: res.embed,
        homeTeam: res.homeTeam,
        awayTeam: res.awayTeam,
        sim: res.sim,
        forcedFastNote: opts.mode === 'LIVE',
    });
    await replySource(src, {
        embeds: [upgraded.embed],
        components: upgraded.components,
    });
}
export async function cmdMatchScorecard(src, matchNumber) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const fixture = await prisma.matchFixture.findUnique({
        where: { seasonId_matchNumber: { seasonId: season.id, matchNumber } },
        include: { homeTeam: true, awayTeam: true },
    });
    if (!fixture || fixture.status !== 'COMPLETED' || !fixture.scorecardJson) {
        await replySource(src, `❌ Completed scorecard for Match #${matchNumber} not found.`);
        return;
    }
    const parsed = JSON.parse(fixture.scorecardJson);
    const formatInn = (inn) => {
        const batLines = inn.battingCard
            .map((b) => `${b.name.padEnd(18).slice(0, 18)} ${String(b.runs).padStart(3)}(${String(b.balls).padStart(2)}) ${b.out ? '' : '*'}`)
            .join('\n');
        const bowlLines = inn.bowlingCard
            .map((bw) => `${bw.name.padEnd(18).slice(0, 18)} ${formatOversFromBalls(bw.balls).padStart(4)}-${bw.maidens}-${String(bw.runsConceded).padStart(3)}-${bw.wickets}`)
            .join('\n');
        return `\`\`\`\n${batLines}\n---\n${bowlLines}\n\`\`\``;
    };
    const embed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle(`📊 Scorecard #${fixture.matchNumber} | ${fixture.homeTeam.code} vs ${fixture.awayTeam.code}`)
        .setDescription(`🏆 **${fixture.winMargin}**${parsed.superOverNote ? `\n${parsed.superOverNote}` : ''}`)
        .addFields({
        name: `${parsed.innings1.battingTeamCode}: ${parsed.innings1.runs}/${parsed.innings1.wickets} (${parsed.innings1.oversDisplay})`,
        value: formatInn(parsed.innings1).slice(0, 1020),
    }, {
        name: `${parsed.innings2.battingTeamCode}: ${parsed.innings2.runs}/${parsed.innings2.wickets} (${parsed.innings2.oversDisplay})`,
        value: formatInn(parsed.innings2).slice(0, 1020),
    });
    await replySource(src, { embeds: [embed] });
}
export async function cmdStandings(src, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: !leagueArg,
    });
    const league = getLeagueDefinition(season.leagueCode);
    const grouped = await getGroupedStandings(season.id);
    const rows = grouped.overall;
    const png = await renderIplTableCard(season.name, rows, grouped.hasGroups ? { group1: grouped.group1, group2: grouped.group2 } : undefined).catch(() => null);
    const formatRows = (list, topCount) => list
        .map((r, i) => {
        const pos = String(i + 1).padStart(2, ' ');
        const q = i === 0 && grouped.hasGroups ? '👑' : i < topCount ? '🟢' : '⚪';
        return `${q} \`${pos}\` ${r.emoji} **${r.code.padEnd(4)}** | P:${r.played} W:${r.won} L:${r.lost} | **${r.points} pts** | NRR: \`${r.nrrLabel}\` | ${r.formLabel}`;
    })
        .join('\n');
    const embed = new EmbedBuilder()
        .setColor(league.colorHex)
        .setTitle(`🏆 ${league.shortName} Points Table — ${season.name}`);
    if (grouped.hasGroups) {
        embed
            .addFields({ name: '🔹 Group 1 (Top 3 Qualify)', value: formatRows(grouped.group1, 3) || '*Empty*' }, { name: '🔸 Group 2 (Top 3 Qualify)', value: formatRows(grouped.group2, 3) || '*Empty*' })
            .setFooter({ text: '👑 #1 = Qualifier 1 | 🟢 #2 & #3 = Eliminator 1 & 2 | /schedule bracket to view playoff tree' });
    }
    else {
        embed
            .setDescription(formatRows(rows, 4))
            .setFooter({ text: '🟢 Top 4 qualify for IPL Playoffs (Qualifier 1 & Eliminator)' });
    }
    if (png) {
        const att = new AttachmentBuilder(png, { name: 'ipl_standings.png' });
        embed.setImage('attachment://ipl_standings.png');
        await replySource(src, { embeds: [embed], files: [att] });
    }
    else {
        await replySource(src, { embeds: [embed] });
    }
}
export async function cmdCaps(src, category = 'ORANGE', leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: !leagueArg,
    });
    const [{ orangeCap, purpleCap, mvpRace, mostSixes }, expanded] = await Promise.all([
        getSeasonLeaderboards(season.id),
        computeExpandedSeasonAwards(season.id),
    ]);
    if (category === 'AWARDS') {
        const lines = [
            expanded.orangeCap
                ? `🧡 **Orange Cap:** **${expanded.orangeCap.player.name}** (${expanded.orangeCap.team.code}) — **${expanded.orangeCap.runs} runs**`
                : '🧡 **Orange Cap:** *TBD*',
            expanded.purpleCap
                ? `💜 **Purple Cap:** **${expanded.purpleCap.player.name}** (${expanded.purpleCap.team.code}) — **${expanded.purpleCap.wickets} wkts**`
                : '💜 **Purple Cap:** *TBD*',
            expanded.seasonMvp
                ? `⭐ **Season MVP:** **${expanded.seasonMvp.player.name}** (${expanded.seasonMvp.team.code}) — **${Math.round(expanded.seasonMvp.mvpPoints)} pts**`
                : '⭐ **Season MVP:** *TBD*',
            expanded.superStriker
                ? `⚡ **Super Striker** *(min 30b)*: **${expanded.superStriker.player.name}** (${expanded.superStriker.team.code}) — **SR ${((expanded.superStriker.runs / expanded.superStriker.ballsFaced) * 100).toFixed(1)}**`
                : '⚡ **Super Striker:** *Min 30 balls faced*',
            expanded.bestEconomy
                ? `🎯 **Best Economy** *(min 6 ov)*: **${expanded.bestEconomy.player.name}** (${expanded.bestEconomy.team.code}) — **${(expanded.bestEconomy.runsConceded / (expanded.bestEconomy.ballsBowled / 6)).toFixed(2)} ER**`
                : '🎯 **Best Economy:** *Min 6 overs bowled*',
            expanded.bestFigures
                ? `🔥 **Best Bowling Figures:** **${expanded.bestFigures.player.name}** (${expanded.bestFigures.team.code}) — **${expanded.bestFigures.bestWickets}/${expanded.bestFigures.bestRuns}**`
                : '🔥 **Best Bowling Figures:** *TBD*',
            expanded.mostSixes
                ? `💥 **Maximum Sixes:** **${expanded.mostSixes.player.name}** (${expanded.mostSixes.team.code}) — **${expanded.mostSixes.sixes} sixes**`
                : '💥 **Maximum Sixes:** *TBD*',
            expanded.mostPotm
                ? `🌟 **Most POTM Awards:** **${expanded.mostPotm.player.name}** (${expanded.mostPotm.team.code}) — **${expanded.mostPotm.potmAwards}×**`
                : '🌟 **Most POTM Awards:** *TBD*',
            expanded.bestTeamNrr
                ? `👑 **Table Pace-Setter:** ${expanded.bestTeamNrr.team.emoji} **${expanded.bestTeamNrr.team.code}** (${expanded.bestTeamNrr.team.points} pts • NRR \`${expanded.bestTeamNrr.nrr >= 0 ? '+' : ''}${expanded.bestTeamNrr.nrr.toFixed(3)}\`)`
                : '👑 **Table Pace-Setter:** *TBD*',
        ];
        const awardsEmbed = new EmbedBuilder()
            .setColor('#FACC15')
            .setTitle(`🏅 Official Season Honours & Awards — ${season.name}`)
            .setDescription(lines.join('\n'))
            .setFooter({ text: 'Use /caps orange | purple | mvp | sixes for leaderboard PNG graphics' });
        await replySource(src, { embeds: [awardsEmbed] });
        return;
    }
    const orangeText = orangeCap.length > 0
        ? orangeCap
            .slice(0, 5)
            .map((s, i) => {
            const sr = s.ballsFaced > 0 ? ((s.runs / s.ballsFaced) * 100).toFixed(1) : '0.0';
            return `${i + 1}. **${s.player.name}** (${s.team.code}) — **${s.runs}** runs (SR ${sr})`;
        })
            .join('\n')
        : '*No runs recorded yet.*';
    const purpleText = purpleCap.length > 0
        ? purpleCap
            .slice(0, 5)
            .map((s, i) => {
            const econ = s.ballsBowled > 0 ? (s.runsConceded / (s.ballsBowled / 6)).toFixed(2) : '0.00';
            return `${i + 1}. **${s.player.name}** (${s.team.code}) — **${s.wickets}** wkts (Econ ${econ})`;
        })
            .join('\n')
        : '*No wickets recorded yet.*';
    const mvpText = mvpRace.length > 0
        ? mvpRace
            .slice(0, 5)
            .map((s, i) => `${i + 1}. **${s.player.name}** (${s.team.code}) — **${Math.round(s.mvpPoints)} pts**`)
            .join('\n')
        : '*No MVP points yet.*';
    const sixText = mostSixes.length > 0
        ? mostSixes
            .slice(0, 5)
            .map((s, i) => `${i + 1}. **${s.player.name}** (${s.team.code}) — **${s.sixes}** sixes`)
            .join('\n')
        : '*No sixes hit yet.*';
    const cardSpec = category === 'PURPLE'
        ? {
            title: 'PURPLE CAP RACE',
            badge: 'WICKETS',
            rows: purpleCap.map((s, i) => ({
                rank: i + 1,
                playerName: s.player.name,
                teamCode: s.team.code,
                valueLabel: `${s.wickets} WKTS`,
            })),
        }
        : category === 'MVP'
            ? {
                title: 'IPL MVP STANDINGS',
                badge: 'MVP PTS',
                rows: mvpRace.map((s, i) => ({
                    rank: i + 1,
                    playerName: s.player.name,
                    teamCode: s.team.code,
                    valueLabel: `${Math.round(s.mvpPoints)} PTS`,
                })),
            }
            : category === 'SIXES'
                ? {
                    title: 'MAXIMUM SIXES LEADERBOARD',
                    badge: 'SIXES',
                    rows: mostSixes.map((s, i) => ({
                        rank: i + 1,
                        playerName: s.player.name,
                        teamCode: s.team.code,
                        valueLabel: `${s.sixes} SIXES`,
                    })),
                }
                : {
                    title: 'ORANGE CAP RACE',
                    badge: 'RUNS',
                    rows: orangeCap.map((s, i) => ({
                        rank: i + 1,
                        playerName: s.player.name,
                        teamCode: s.team.code,
                        valueLabel: `${s.runs} RUNS`,
                    })),
                };
    const png = cardSpec.rows.length > 0
        ? await renderCapsLeaderboardCard(season.name, cardSpec.title, cardSpec.badge, cardSpec.rows).catch(() => null)
        : null;
    const embed = new EmbedBuilder()
        .setColor('#EA580C')
        .setTitle(`🧢 Season Leaders & Caps — ${season.name}`)
        .addFields({ name: '🧡 Orange Cap (Runs)', value: orangeText, inline: true }, { name: '💜 Purple Cap (Wickets)', value: purpleText, inline: true }, { name: '⭐ MVP Race', value: mvpText, inline: true }, { name: '💥 Most Sixes', value: sixText, inline: true });
    if (png) {
        const att = new AttachmentBuilder(png, { name: `caps_${category.toLowerCase()}.png` });
        embed.setImage(`attachment://caps_${category.toLowerCase()}.png`);
        await replySource(src, { embeds: [embed], files: [att] });
    }
    else {
        await replySource(src, { embeds: [embed] });
    }
}
function trimFieldLines(lines, emptyText = '*None*') {
    if (lines.length === 0)
        return emptyText;
    const kept = [];
    let len = 0;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const nextLen = len + (kept.length > 0 ? 1 : 0) + line.length;
        const rem = lines.length - i;
        if (nextLen + (rem > 1 ? 20 : 0) > 1015) {
            kept.push(`*...+${rem} more*`);
            break;
        }
        kept.push(line);
        len = nextLen;
    }
    return kept.join('\n');
}
export async function cmdAuctionPick(src, opts) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const roleIds = extractMemberRoleIds(src);
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: opts?.teamArg,
        userId: user.id,
        memberRoleIds: roleIds,
        preferUserTeam: true,
    });
    await buildAuctionPoolForSeason(season.id, false);
    const rawPlayer = opts?.playerArg?.trim() || '';
    const low = rawPlayer.toLowerCase();
    if (low === 'board' || low === 'list' || low === 'shortlist') {
        const board = await buildPoolShortlistBoardEmbed(season.id);
        await replySource(src, { embeds: [board] });
        return;
    }
    const resolvedAsPool = !opts?.poolArg && rawPlayer ? resolveAuctionSetKey(rawPlayer) : null;
    const admin = isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId);
    const auth = await resolveAuthorizedTeam(season.id, user.id, admin, opts?.teamArg, roleIds, 'AUCTION', src.channelId);
    if (!auth.team) {
        await replySource(src, {
            content: auth.error || '❌ Only Franchise Managers or Auction Co-Managers can pick players from pools.',
            ephemeral: true,
        });
        return;
    }
    const team = auth.team;
    const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
    if (low === 'clear' || low === 'reset') {
        const setKey = opts?.poolArg ? resolveAuctionSetKey(opts.poolArg) || undefined : undefined;
        const removed = await clearMyPoolPicks(season.id, team.id, setKey);
        await replySource(src, {
            content: `🧹 Cleared **${removed}** pool pick(s) for ${team.emoji} **${team.code}**${setKey ? ` in **${AUCTION_SET_LABELS[setKey] || setKey}**` : ''}.`,
            ephemeral: outsideWarRoom,
        });
        return;
    }
    if (!rawPlayer || resolvedAsPool) {
        if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
            await replySource(src, `🎟️ Use \`-pick\` inside <#${team.officeChannelId}> or run slash \`/auction pick\` (or click **🎟️ Pick From Pools** on \`/pools\`)!`);
            return;
        }
        const panel = await buildPoolPickerPanelPayload(season.id, team.id, {
            setKey: opts?.poolArg || resolvedAsPool || undefined,
        });
        await replySource(src, { ...panel, ephemeral: outsideWarRoom });
        return;
    }
    const removeMatch = rawPlayer.match(/^(?:remove|del|delete|rm|unpick)\s+(.+)$/i);
    const targetQuery = removeMatch ? removeMatch[1].trim() : rawPlayer;
    const res = await pickOrTogglePlayerInPool({
        seasonId: season.id,
        teamId: team.id,
        playerQuery: targetQuery,
        mode: opts?.removeFlag || removeMatch ? 'remove' : 'add',
    });
    await replySource(src, { content: res.message, ephemeral: outsideWarRoom || !res.success });
}
export async function cmdAuctionPoolMode(src, modeArg, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { config, season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    if (!isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId)) {
        await replySource(src, { content: '❌ Only Admins / Auctioneers can switch Pool Auction Mode.', ephemeral: true });
        return;
    }
    const low = modeArg?.trim().toLowerCase();
    const nextVal = low === 'all' || low === 'full'
        ? false
        : low === 'picked' || low === 'picks' || low === 'shortlist'
            ? true
            : !(await isSeasonPickedOnlyMode(season.id));
    await setSeasonPickedOnlyMode(season.id, guildId, nextVal);
    await replySource(src, nextVal
        ? '🎯 **Pool Mode = Picked Players Only!** When pools run, **only manager-picked players** (`-pick` / `/auction pick`) will appear in `#auction-hall`.'
        : '🎲 **Pool Mode = All Players!** All unowned players in each pool will appear in `#auction-hall`.');
}
export async function cmdAuctionPools(src, poolArg, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: !leagueArg,
    });
    if (!poolArg) {
        const { pools, aucState, pickedOnlyMode } = await getAuctionPoolsOverview(season.id);
        const lines = pools.map((p, idx) => {
            const badge = p.isLive ? ' 🔥 **LIVE**' : p.isNext ? ' ➡️ **NEXT**' : p.queued === 0 ? ' ✅' : '';
            const statusParts = [
                p.picked > 0 ? `🎯 **${p.picked} picked**` : `🎯 0 picked`,
                `**${p.queued}** avail`,
                p.sold > 0 ? `🔨 ${p.sold} sold` : null,
                p.unsold > 0 ? `❌ ${p.unsold} unsold` : null,
                p.retained > 0 ? `🔒 ${p.retained} ret` : null,
            ]
                .filter(Boolean)
                .join(' • ');
            return `**${idx + 1}. ${p.label}**${badge}\n> ${statusParts} *(Total ${p.total})*`;
        });
        const embed = new EmbedBuilder()
            .setColor('#F59E0B')
            .setTitle(`🏏 IPL Mega Auction Pools — ${season.name}`)
            .setDescription(`• **Active Filter:** ${pickedOnlyMode ? '🎯 **Picked Players Only** *(Use `-pick` or the button below so only wanted players run!)*' : '🎲 **All Unowned Players**'}\n` +
            `• When a pool ends, the Auctioneer chooses whether to start the next pool or halt.\n\n` +
            lines.join('\n'))
            .setFooter({
            text: `Use -pools m1 (or /pools pool:m1) to inspect players • -pick to pick wanted players • Status: ${aucState?.status || 'IDLE'}`,
        });
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId(`auc:poolpick_open:${season.id}`)
            .setLabel('Pick Wanted Players From Pools')
            .setEmoji('🎟️')
            .setStyle(ButtonStyle.Success), new ButtonBuilder()
            .setCustomId(`aucpool:board:${season.id}`)
            .setLabel('View Shortlist Board')
            .setEmoji('📋')
            .setStyle(ButtonStyle.Primary));
        await replySource(src, { embeds: [embed], components: [row] });
        return;
    }
    const resolvedKey = resolveAuctionSetKey(poolArg);
    if (!resolvedKey) {
        await replySource(src, `❌ Unknown auction pool \`${poolArg}\`. Use \`/pools\` to list all pools (short codes: \`M1\`, \`M2\`, \`M3\`, \`BA1\`, \`BA2\`, \`WK1\`, \`AR1\`, \`AR2\`, \`AR3\`, \`FA1\`, \`FA2\`, \`FA3\`, \`SP1\`, \`UB1\`, \`UW1\`, \`UA1\`, \`UF1\`, \`UF2\`).`);
        return;
    }
    const detail = await getAuctionPoolDetail(season.id, resolvedKey);
    const roleShort = {
        BATTER: 'BAT',
        WICKETKEEPER: 'WK',
        ALL_ROUNDER: 'AR',
        BOWLER: 'BOWL',
    };
    const queuedLines = [];
    const retainedLines = [];
    const soldLines = [];
    const unsoldLines = [];
    for (const item of detail.items) {
        const p = item.player;
        const flag = formatLeagueOriginFlag(p.country, season.leagueCode);
        const tag = `${roleShort[p.primaryRole] || p.primaryRole} • ${p.overallRating}`;
        const pickMark = item.isPicked ? ' 🎯' : '';
        if (item.roster?.acquiredVia === 'RETENTION') {
            retainedLines.push(`• ${flag} **${p.name}** (${tag}) → ${item.roster.team.emoji} **${item.roster.team.code}** (${formatLakhs(item.roster.priceLakhs)})`);
        }
        else if (item.lot?.status === 'SOLD' && item.lot.highestTeam) {
            soldLines.push(`• ${flag} **${p.name}** (${tag}) → ${item.lot.highestTeam.emoji} **${item.lot.highestTeam.code}** (${formatLakhs(item.lot.currentBidLakhs)})`);
        }
        else if (item.lot?.status === 'UNSOLD') {
            unsoldLines.push(`• ${flag} **${p.name}** (${tag}) — Base ${formatLakhs(p.basePriceLakhs)}`);
        }
        else {
            queuedLines.push(`• ${flag} **${p.name}** (${tag}) — Base **${formatLakhs(p.basePriceLakhs)}**${pickMark}`);
        }
    }
    const pickedCount = detail.items.filter((i) => !i.roster && i.lot?.status !== 'SOLD' && i.isPicked).length;
    const embed = new EmbedBuilder()
        .setColor('#3B82F6')
        .setTitle(`📋 Pool Details — ${detail.label}`)
        .setDescription(`**${detail.items.length} players** (` +
        `🎯 **${pickedCount}** Picked • 🟢 **${queuedLines.length}** Available • 🔨 **${soldLines.length}** Sold • 🔒 **${retainedLines.length}** Retained • ❌ **${unsoldLines.length}** Unsold)\n` +
        `🎟️ Use \`-pick ${detail.key}\` or click **Pick Players** below to shortlist players you want in this pool.`)
        .addFields({
        name: `🟢 Available in Pool (${queuedLines.length})`,
        value: trimFieldLines(queuedLines, '*No queued players remaining in this pool*'),
    });
    if (soldLines.length > 0) {
        embed.addFields({ name: `🔨 Sold (${soldLines.length})`, value: trimFieldLines(soldLines), inline: true });
    }
    if (retainedLines.length > 0) {
        embed.addFields({ name: `🔒 Retained (${retainedLines.length})`, value: trimFieldLines(retainedLines), inline: true });
    }
    if (unsoldLines.length > 0) {
        embed.addFields({ name: `❌ Unsold (${unsoldLines.length})`, value: trimFieldLines(unsoldLines), inline: true });
    }
    embed.setFooter({ text: `Pick in this pool: -pick ${detail.key} • Start pool: /auction start set:${detail.key}` });
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`auc:poolpick_open:${season.id}:${detail.key}`)
        .setLabel(`Pick From ${detail.key}`)
        .setEmoji('🎟️')
        .setStyle(ButtonStyle.Success));
    await replySource(src, { embeds: [embed], components: [row] });
}
export async function cmdAuctionSneakPeek(src, setFilter, leagueArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: leagueArg,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: !leagueArg,
    });
    const { totalRemaining, preview, resolvedSet } = await getAuctionSetSneakPeek(season.id, setFilter);
    if (preview.length === 0) {
        await replySource(src, 'ℹ️ No queued players remain in that auction set.');
        return;
    }
    const lines = preview.map((l) => `• **${l.player.name}** (${formatLeagueOriginFlag(l.player.country, season.leagueCode)} ${l.player.retentionCategory}) — OVR **${l.player.overallRating}** • Base **${formatLakhs(l.basePriceLakhs)}**`);
    const label = resolvedSet ? AUCTION_SET_LABELS[resolvedSet] || resolvedSet : setFilter ? AUCTION_SET_LABELS[setFilter] || setFilter : 'All Queued Sets';
    const embed = new EmbedBuilder()
        .setColor('#9B59B6')
        .setTitle(`👀 Auction Sneak Peek (${label})`)
        .setDescription(`**${totalRemaining} players** waiting in queue. Random sample coming up:\n\n${lines.join('\n')}`);
    await replySource(src, { embeds: [embed] });
}
export async function cmdFantasyPick(src, playersCsv) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const { season } = await getOrCreateActiveSeason(guildId);
    const list = playersCsv.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await pickFantasyFive({
        seasonId: season.id,
        guildId,
        userId: user.id,
        playerQueries: list,
    });
    await replySource(src, res.message);
}
export async function cmdFantasyMy(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const { season } = await getOrCreateActiveSeason(guildId);
    const [activeMd, entries] = await Promise.all([
        getActiveFantasyMatchday(season.id),
        getUserFantasyEntries(season.id, user.id),
    ]);
    if (entries.length === 0) {
        await replySource(src, `ℹ️ You haven't picked a **Fantasy 5** yet for **Matchday ${activeMd}**!\nUse \`/fantasy pick players:Virat Kohli, Jasprit Bumrah, Rashid Khan, Hardik Pandya, Rinku Singh\` (first 3 Starters with #1 as 2x Captain, last 2 Bench at 50%).`);
        return;
    }
    const playerIds = new Set();
    for (const e of entries) {
        try {
            JSON.parse(e.startersJson).forEach((id) => playerIds.add(id));
            JSON.parse(e.benchJson).forEach((id) => playerIds.add(id));
        }
        catch { }
    }
    const players = await prisma.cricketPlayer.findMany({ where: { id: { in: Array.from(playerIds) } } });
    const nameMap = new Map(players.map((p) => [p.id, p.name]));
    let grandTotal = 0;
    const fields = entries.map((e) => {
        grandTotal += e.totalPoints;
        const starters = JSON.parse(e.startersJson).map((id) => id === e.captainPlayerId ? `**${nameMap.get(id) || id} (C 2x)**` : nameMap.get(id) || id);
        const bench = JSON.parse(e.benchJson).map((id) => nameMap.get(id) || id);
        return {
            name: `Matchday ${e.matchday} — ${e.totalPoints.toFixed(1)} pts`,
            value: `⚔️ ${starters.join(', ')}\n🪑 ${bench.join(', ')}`,
        };
    });
    const embed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle(`🌟 Fantasy 5 Profile — ${user.username}`)
        .setDescription(`**Combined Season Score:** **${grandTotal.toFixed(1)} pts** • Active Matchday: **${activeMd}**`)
        .addFields(fields.slice(-5));
    await replySource(src, { embeds: [embed] });
}
export async function cmdFantasyLb(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { season } = await getOrCreateActiveSeason(guildId);
    const rows = await getFantasyLeaderboard(season.id);
    if (rows.length === 0) {
        await replySource(src, 'ℹ️ No Fantasy 5 squads entered yet this season.');
        return;
    }
    const lines = rows.map((r, i) => `${i + 1}. <@${r.userId}> — **${r.totalPoints.toFixed(1)} pts** (${r.matchdays} MD)`);
    const embed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle(`🌟 IPL Fantasy 5 Standings — ${season.name}`)
        .setDescription(lines.join('\n'));
    await replySource(src, { embeds: [embed] });
}
export async function cmdOdds(src, matchNumber) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const { season } = await getOrCreateActiveSeason(guildId);
    const fixtures = await prisma.matchFixture.findMany({
        where: {
            seasonId: season.id,
            status: 'SCHEDULED',
            ...(matchNumber ? { matchNumber } : {}),
        },
        include: {
            homeTeam: { include: { roster: { include: { player: true } } } },
            awayTeam: { include: { roster: { include: { player: true } } } },
        },
        orderBy: { matchNumber: 'asc' },
        take: 5,
    });
    if (fixtures.length === 0) {
        await replySource(src, 'ℹ️ No upcoming scheduled matches found for odds.');
        return;
    }
    const lines = fixtures.map((f) => {
        const o = computeMatchWinOdds(f.homeTeam, f.awayTeam);
        return (`**Match #${f.matchNumber}:** ${f.homeTeam.emoji} **${f.homeTeam.code}** (\`${o.homeOdds}x\` • ${o.homeWinPct}%) vs ` +
            `${f.awayTeam.emoji} **${f.awayTeam.code}** (\`${o.awayOdds}x\` • ${o.awayWinPct}%) • MVP \`${o.mvpOdds}x\``);
    });
    const embed = new EmbedBuilder()
        .setColor('#38BDF8')
        .setTitle(`📊 Pre-Match Odds & Win Probabilities — ${season.name}`)
        .setDescription(lines.join('\n'))
        .setFooter({ text: 'Predict with /predict <match#> <team|player> <coins> (or -bet)' });
    await replySource(src, { embeds: [embed] });
}
export async function cmdPredictPlace(src, matchNumber, pickInput, stakeRaw) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const stake = parseCoinStake(stakeRaw);
    if (!stake) {
        await replySource(src, `❌ Invalid coin stake \`${stakeRaw}\`. Examples: \`5k\`, \`25k\`, \`10000\`.`);
        return;
    }
    const { season } = await getOrCreateActiveSeason(guildId);
    const res = await placeMatchPrediction({
        seasonId: season.id,
        guildId,
        userId: user.id,
        matchNumber,
        pickInput,
        stakeCoins: stake,
    });
    await replySource(src, res.message);
}
export async function cmdPredictWallet(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const wallet = await getOrCreatePredictionWallet(guildId, user.id);
    const recent = await prisma.matchPrediction.findMany({
        where: { guildId, userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 6,
    });
    const slips = recent.length > 0
        ? recent
            .map((p) => `• **${p.pickLabel}** — ${Number(p.stake).toLocaleString()} @ \`${p.odds}x\` → **${p.status}**` +
            (p.status === 'WON' ? ` (+${Number(p.payout).toLocaleString()})` : ''))
            .join('\n')
        : '*No predictions placed yet.*';
    const embed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle(`🪙 Prediction Wallet — ${user.username}`)
        .setDescription(`• **Balance:** **${wallet.balance.toLocaleString()}** coins\n` +
        `• **Lifetime Won:** ${wallet.totalWon.toLocaleString()} | **Lost:** ${wallet.totalLost.toLocaleString()}\n\n` +
        `**Recent Slips:**\n${slips}`);
    await replySource(src, { embeds: [embed] });
}
export async function cmdMatchSimMatchday(src, opts) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const targetMd = opts.matchday ?? (await resolveActiveMatchday(season.id));
    const pending = await prisma.matchFixture.findMany({
        where: { seasonId: season.id, matchday: targetMd, status: 'SCHEDULED' },
        select: {
            id: true,
            matchNumber: true,
            homeTeam: { select: { code: true } },
            awayTeam: { select: { code: true } },
        },
        orderBy: { matchNumber: 'asc' },
    });
    if (pending.length === 0) {
        await replySource(src, `ℹ️ No scheduled matches remain on **Matchday ${targetMd}**.`);
        return;
    }
    const liveMode = opts.mode === 'LIVE';
    if (liveMode && pending.length > 2) {
        await replySource(src, `⚠️ **Matchday ${targetMd}** has **${pending.length} matches** remaining. To protect host CPU limits (` +
            '`<= 35% CPU`' +
            `), batch-running **>2 matches** uses \`FAST\` mode — or run individual Live games with \`/match sim mode:LIVE number:<match#>\`!`);
        return;
    }
    const summaryLines = [];
    for (const fx of pending) {
        const res = await runScheduledOrFriendlyMatch({
            client: src.client,
            seasonId: season.id,
            fixtureId: fx.id,
            liveMode,
            skipCalendarSync: true,
            channelId: src.channelId || undefined,
        });
        if (!res.success || !res.sim) {
            summaryLines.push(`❌ **#${fx.matchNumber}** (${fx.homeTeam.code} vs ${fx.awayTeam.code}): ${res.message}`);
            continue;
        }
        const chNote = res.stadiumChannelId ? ` (<#${res.stadiumChannelId}>)` : '';
        summaryLines.push(`✅ **#${fx.matchNumber}** ${fx.homeTeam.code} vs ${fx.awayTeam.code} → **${res.sim.winnerTeamCode} ${res.sim.winMargin}** • 🌟 POTM: **${res.sim.potmPlayerName}**${chNote}`);
    }
    await publishSeasonCalendarToChannel(src.client, guildId, season.id).catch(() => { });
    const mdEmbed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle(`🎬 Matchday ${targetMd} Batch Complete (${pending.length} Matches)`)
        .setDescription(summaryLines.join('\n').slice(0, 4000))
        .setFooter({ text: 'Updated #points-table-and-caps, #announcements Digest/POTD & #calendar automatically!' });
    await replySource(src, { embeds: [mdEmbed] });
}
export async function cmdH2H(src, teamAArg, teamBArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const codeA = resolveTeamCode(teamAArg);
    const codeB = resolveTeamCode(teamBArg);
    if (!codeA || !codeB || codeA === codeB) {
        await replySource(src, '❌ Specify two distinct franchises (e.g. `/h2h MI CSK` or `-h2h sec pr`).');
        return;
    }
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: codeA,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    const h2h = await computeTeamH2H(guildId, season.id, codeA, codeB);
    const emojiA = h2h.teamA?.emoji || '';
    const emojiB = h2h.teamB?.emoji || '';
    const recentText = h2h.recent.length > 0
        ? h2h.recent
            .map((m) => `• **#${m.matchNumber}** (MD ${m.matchday}): ${m.homeTeam.code} ${m.homeRuns}/${m.homeWickets} vs ${m.awayTeam.code} ${m.awayRuns}/${m.awayWickets} (*${m.winMargin}*)`)
            .join('\n')
        : '*These rivals have not met yet.*';
    const h2hEmbed = new EmbedBuilder()
        .setColor('#38BDF8')
        .setTitle(`⚔️ Club Head-to-Head — ${emojiA} ${codeA} vs ${emojiB} ${codeB}`)
        .setDescription(`**All-Time Meetings:** **${h2h.totalMatches}** *(This Season: ${h2h.seasonMatches})*\n\n` +
        `${emojiA} **${codeA} Wins:** **${h2h.winsA}**${h2h.superOverWinsA > 0 ? ` (${h2h.superOverWinsA} SO)` : ''} • Best Score: **${h2h.highestA?.score || '—'}**\n` +
        `${emojiB} **${codeB} Wins:** **${h2h.winsB}**${h2h.superOverWinsB > 0 ? ` (${h2h.superOverWinsB} SO)` : ''} • Best Score: **${h2h.highestB?.score || '—'}**\n\n` +
        `**Recent Meetings:**\n${recentText}`);
    await replySource(src, { embeds: [h2hEmbed] });
}
export async function cmdRecords(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const rec = await computeSeasonRecords(season.id);
    if (rec.matchesCompleted === 0) {
        await replySource(src, 'ℹ️ No completed matches recorded yet this season.');
        return;
    }
    const recEmbed = new EmbedBuilder()
        .setColor('#A855F7')
        .setTitle(`📜 Official Season Record Book — ${season.name}`)
        .setDescription(`**${rec.matchesCompleted} matches played** • Centuries: **${rec.milestones.totalHundreds}** • Fifties: **${rec.milestones.totalFifties}** • 5-Wicket Hauls: **${rec.milestones.totalFiveFers}** • Total Sixes: **${rec.milestones.totalSixes}**`)
        .addFields({
        name: '🏟️ Highest Team Total',
        value: rec.highestTeamTotal
            ? `**${rec.highestTeamTotal.runs}/${rec.highestTeamTotal.wkts}** by **${rec.highestTeamTotal.teamCode}** vs ${rec.highestTeamTotal.vsCode} *(M#${rec.highestTeamTotal.matchNo})*`
            : '—',
        inline: true,
    }, {
        name: '🧱 Lowest Team Total',
        value: rec.lowestAllOutOrFullTotal
            ? `**${rec.lowestAllOutOrFullTotal.runs}/${rec.lowestAllOutOrFullTotal.wkts}** by **${rec.lowestAllOutOrFullTotal.teamCode}** vs ${rec.lowestAllOutOrFullTotal.vsCode} *(M#${rec.lowestAllOutOrFullTotal.matchNo})*`
            : '—',
        inline: true,
    }, {
        name: '🔥 Highest Match Aggregate',
        value: rec.highestMatchAgg ? `**${rec.highestMatchAgg.totalRuns} runs** (${rec.highestMatchAgg.label}, M#${rec.highestMatchAgg.matchNo})` : '—',
        inline: true,
    }, {
        name: '🏏 Highest Individual Score',
        value: rec.bestBatterInnings
            ? `**${rec.bestBatterInnings.name}** (${rec.bestBatterInnings.teamCode}) — **${rec.bestBatterInnings.runs}(${rec.bestBatterInnings.balls})** *(M#${rec.bestBatterInnings.matchNo})*`
            : '—',
        inline: true,
    }, {
        name: '🎳 Best Bowling Spell',
        value: rec.bestBowlerSpell
            ? `**${rec.bestBowlerSpell.name}** (${rec.bestBowlerSpell.teamCode}) — **${rec.bestBowlerSpell.wkts}/${rec.bestBowlerSpell.runs}** *(M#${rec.bestBowlerSpell.matchNo})*`
            : '—',
        inline: true,
    }, {
        name: '💥 Most Sixes (Innings)',
        value: rec.mostSixesInnings
            ? `**${rec.mostSixesInnings.name}** (${rec.mostSixesInnings.teamCode}) — **${rec.mostSixesInnings.sixes} sixes** (${rec.mostSixesInnings.runs} runs, M#${rec.mostSixesInnings.matchNo})`
            : '—',
        inline: true,
    }, {
        name: '⚔️ Biggest Victory Margins',
        value: `• **By Runs:** ${rec.biggestRunMargin ? `**${rec.biggestRunMargin.winnerCode}** bt ${rec.biggestRunMargin.loserCode} ${rec.biggestRunMargin.text} (M#${rec.biggestRunMargin.matchNo})` : '—'}\n` +
            `• **By Wickets:** ${rec.biggestWktMargin ? `**${rec.biggestWktMargin.winnerCode}** bt ${rec.biggestWktMargin.loserCode} ${rec.biggestWktMargin.text} (M#${rec.biggestWktMargin.matchNo})` : '—'}`,
    });
    await replySource(src, { embeds: [recEmbed] });
}
export async function cmdScheduleSetGroup(src, teamArg, groupNum) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const code = resolveTeamCode(teamArg);
    const gNorm = groupNum.trim().toUpperCase().replace(/^GROUP\s*/i, '');
    const groupCode = gNorm === '1' || gNorm === 'G1' || gNorm === 'A' ? 'G1' : gNorm === '2' || gNorm === 'G2' || gNorm === 'B' ? 'G2' : null;
    if (!code || !groupCode) {
        await replySource(src, '❌ Usage: `-setgroup <team> <1|2>` (e.g. `-setgroup mi 1`).');
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: code,
    });
    const team = await prisma.franchiseTeam.findUnique({ where: { seasonId_code: { seasonId: season.id, code } } });
    if (!team) {
        await replySource(src, `❌ Team \`${code}\` not found.`);
        return;
    }
    await prisma.franchiseTeam.update({ where: { id: team.id }, data: { leagueGroup: groupCode } });
    await replySource(src, `✅ Placed ${team.emoji} **${team.name}** into **${groupCode === 'G1' ? '🔹 Group 1' : '🔸 Group 2'}**!\n` +
        '*(Tip: If fixtures have not started yet, run `/schedule generate` without reshuffle to regenerate fixtures with your custom groups.)*');
}
export async function cmdLineupLock(src, lockedArg) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const nextVal = lockedArg ?? !season.lineupsLocked;
    await prisma.leagueSeason.update({
        where: { id: season.id },
        data: { lineupsLocked: nextVal },
    });
    await replySource(src, nextVal
        ? '🔒 **All Franchise Playing XIs are now LOCKED!** Managers cannot swap XI/Order/Subs until unlocked by Head Admin / Owner.'
        : '🔓 **Franchise Lineups UNLOCKED!** Managers can update their Playing XI, Batting Order & Impact Subs via `/lineup builder`.');
}
export async function cmdMatchdayDigest(src, matchdayArg, variant) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    let targetMd = matchdayArg;
    if (!targetMd) {
        const latestDone = await prisma.matchFixture.findFirst({
            where: { seasonId: season.id, status: 'COMPLETED', stage: { not: 'FRIENDLY' } },
            orderBy: [{ matchday: 'desc' }, { matchNumber: 'desc' }],
            select: { matchday: true },
        });
        targetMd = latestDone?.matchday || 1;
    }
    const res = await buildMatchdayDigestAndPotd(season.id, targetMd, variant);
    if (!res) {
        await replySource(src, `ℹ️ No completed matches found yet for **Matchday ${targetMd}**.`);
        return;
    }
    const embeds = [res.digestEmbed];
    const files = [];
    if (res.newspaperPng)
        files.push(new AttachmentBuilder(res.newspaperPng, { name: 'matchday_gazette.png' }));
    if (res.potdEmbed)
        embeds.push(res.potdEmbed);
    if (res.potdPng)
        files.push(new AttachmentBuilder(res.potdPng, { name: 'potd_card.png' }));
    await replySource(src, { embeds, ...(files.length > 0 ? { files } : {}) });
}
export async function cmdScheduleAutopilot(src, opts = {}) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const parsedClock = opts.kickoffIst ? parseIstClock(opts.kickoffIst) : null;
    if (opts.kickoffIst && !parsedClock) {
        await replySource(src, '❌ Invalid IST clock! Use e.g. `19:30`, `20:00`, or `7:30pm`.');
        return;
    }
    const parsedSessions = opts.sessionsIstRaw !== undefined ? parseDailySessionInput(opts.sessionsIstRaw) : null;
    if (opts.sessionsIstRaw !== undefined && parsedSessions === null) {
        await replySource(src, '❌ Invalid `sessions_ist`! Use comma-separated IST times (e.g. `12:00,17:30,22:00`) or `single` to revert to 1/day.');
        return;
    }
    const hasChanges = opts.enabled !== undefined ||
        Boolean(parsedClock) ||
        parsedSessions !== null ||
        opts.intervalMins !== undefined ||
        opts.mode !== undefined ||
        opts.overGapSec !== undefined ||
        opts.ballGapSec !== undefined ||
        opts.breakSec !== undefined ||
        opts.runNow === true;
    const nextEnabled = opts.enabled ?? season.autoPilotEnabled;
    const hourIst = parsedClock?.hour ?? season.dailyKickoffHourIst ?? 19;
    const minIst = parsedClock?.min ?? season.dailyKickoffMinIst ?? 30;
    const nextSessionsJson = parsedSessions !== null ? JSON.stringify(parsedSessions) : season.dailySessionTimesJson || '[]';
    const resolvedSessions = parseDailySessionClocks(nextSessionsJson, hourIst, minIst);
    const nextInterval = opts.intervalMins !== undefined
        ? Math.max(60, Math.min(10080, Math.round(opts.intervalMins)))
        : 1440;
    const nextMode = opts.mode ?? (season.autoMatchMode === 'FAST' ? 'FAST' : 'LIVE');
    const nextOverMs = opts.overGapSec !== undefined
        ? Math.max(3, Math.min(60, opts.overGapSec)) * 1000
        : season.liveOverGapMs;
    const nextBallMs = opts.ballGapSec !== undefined
        ? Math.max(1, Math.min(30, opts.ballGapSec)) * 1000
        : season.liveBallGapMs;
    const nextBreakMs = opts.breakSec !== undefined
        ? Math.max(5, Math.min(180, opts.breakSec)) * 1000
        : season.inningsBreakMs;
    let nextMatchAt = season.autoNextMatchAt;
    if (opts.runNow) {
        nextMatchAt = new Date(Date.now() + 2_000);
    }
    else if (nextEnabled &&
        (!nextMatchAt || parsedClock || parsedSessions !== null || (opts.enabled === true && !season.autoPilotEnabled))) {
        nextMatchAt =
            resolvedSessions.length > 1
                ? computeNextDailySessionKickoff(resolvedSessions, 20)
                : computeNextEveningKickoff(hourIst, minIst, 30, 0);
    }
    else if (!nextEnabled && opts.enabled === false) {
        nextMatchAt = null;
    }
    const updated = hasChanges
        ? await prisma.leagueSeason.update({
            where: { id: season.id },
            data: {
                autoPilotEnabled: opts.runNow ? true : nextEnabled,
                autoMatchIntervalMins: nextInterval,
                dailyKickoffHourIst: hourIst,
                dailyKickoffMinIst: minIst,
                dailySessionTimesJson: nextSessionsJson,
                autoMatchMode: nextMode,
                autoNextMatchAt: nextMatchAt,
                liveOverGapMs: nextOverMs,
                liveBallGapMs: nextBallMs,
                inningsBreakMs: nextBreakMs,
                ...(opts.runNow ? { autoPrePingedFixtureId: null } : {}),
            },
        })
        : season;
    let stoppedLiveCount = 0;
    if (opts.enabled === false) {
        stoppedLiveCount = requestStopAllActiveMatches();
    }
    const activeSessions = parseDailySessionClocks(updated.dailySessionTimesJson, hourIst, minIst);
    const effectiveGapMins = resolveLiveSlotGapMins(updated.autoMatchMode, activeSessions.length);
    if (hasChanges) {
        const cascadeSlot = (parsedClock || parsedSessions !== null) && !opts.runNow
            ? nextMatchAt
            : updated.autoNextMatchAt && !opts.runNow
                ? updated.autoNextMatchAt
                : null;
        if (cascadeSlot) {
            await cascadePendingFixtureTimestamps(season.id, cascadeSlot, effectiveGapMins).catch(() => { });
        }
        await publishSeasonCalendarToChannel(src.client, guildId, season.id).catch(() => { });
    }
    const nextUnix = updated.autoNextMatchAt ? Math.floor(updated.autoNextMatchAt.getTime() / 1000) : null;
    const clockDisplay = `${String(updated.dailyKickoffHourIst ?? 19).padStart(2, '0')}:${String(updated.dailyKickoffMinIst ?? 30).padStart(2, '0')} IST`;
    const cadenceDesc = activeSessions.length > 1
        ? `**${activeSessions.length} League Matchdays / Day** (${activeSessions.map((s) => `\`${s.label}\``).join(' · ')} IST) · **Playoffs:** 1 Round/Day (\`${clockDisplay}\`)`
        : `**1 Matchday / Day** · Daily Kickoff: \`${clockDisplay}\``;
    const statusEmbed = new EmbedBuilder()
        .setColor(updated.autoPilotEnabled ? '#22C55E' : '#64748B')
        .setTitle(`🤖 Daily Matchday Autopilot — ${updated.autoPilotEnabled ? '🟢 ON' : '⚪ OFF'}`)
        .setDescription((stoppedLiveCount > 0 ? `🛑 Stopped **${stoppedLiveCount}** active live match broadcast(s).\n\n` : '') +
        `• **Cadence:** ${cadenceDesc} (*strict **+${effectiveGapMins}m** intra-MD slots*)\n` +
        (nextUnix ? `• **Next Matchday:** <t:${nextUnix}:f> (<t:${nextUnix}:R>)\n` : '') +
        `• **Broadcast Mode:** \`${updated.autoMatchMode}\` (**${(updated.liveOverGapMs / 1000).toFixed(1)}s**/ov • **${(updated.liveBallGapMs / 1000).toFixed(1)}s**/death ball • **${Math.round(updated.inningsBreakMs / 1000)}s** break)\n` +
        `• **Auto-Progression:** Pre-Matchday ping \`15m\` early → plays Matchday sequentially → Digest + POTD → updates **#calendar** cleanly!`)
        .setFooter({ text: 'Use /schedule autopilot sessions_ist:"12:00,17:30,22:00" or "single"' });
    await replySource(src, { embeds: [statusEmbed] });
}
export async function cmdMatchStop(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const stoppedLive = requestStopAllActiveMatches();
    await prisma.leagueSeason.update({
        where: { id: season.id },
        data: { autoPilotEnabled: false, autoNextMatchAt: null, autoPrePingedFixtureId: null },
    });
    await publishSeasonCalendarToChannel(src.client, guildId, season.id).catch(() => { });
    await replySource(src, `🛑 **All Auto-Matches & Live Broadcasts Stopped!**\n` +
        `• **Autopilot:** Turned **OFF** (` + '`-autopilot off`' + `).\n` +
        `• **Active Live Match Halted:** **${stoppedLive}** *(if any match was live mid-over, it stops cleanly without saving incomplete scores)*.`);
}
export async function cmdScheduleAutoSeason(src, opts = {}) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const parsedClock = opts.kickoffIst ? parseIstClock(opts.kickoffIst) : null;
    if (opts.kickoffIst && !parsedClock) {
        await replySource(src, '❌ Invalid IST kickoff time! Use e.g. `19:30`, `20:00`, or `7:30pm`.');
        return;
    }
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const res = await autoScheduleEverythingForSeason({
        client: src.client,
        guildId,
        seasonId: season.id,
        format: 'GROUP_IPL',
        kickoffHourIst: parsedClock?.hour,
        kickoffMinIst: parsedClock?.min,
        startDate: opts.startDate,
        intervalMins: opts.intervalMins,
        startInMins: opts.startInMins,
        mode: opts.mode,
        enableAutopilot: opts.enableAutopilot ?? true,
        reshuffleGroups: opts.reshuffleGroups ?? false,
        announceInChannel: true,
        reasonLabel: 'Commissioner Daily Matchday Plan (1 Matchday / Day · Sequential)',
    });
    if (!res.success) {
        await replySource(src, res.message);
        return;
    }
    const embed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle(`🗓️ Auto-Schedule Complete — ${season.name}`)
        .setDescription(res.message)
        .setFooter({ text: 'Full multi-phase calendar & stadium links updated inside #calendar!' })
        .setTimestamp();
    await replySource(src, { embeds: [embed] });
}
export async function cmdSchedulePostpone(src, shiftMins) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const res = await postponeSeasonSchedule(season.id, guildId, shiftMins);
    if (res.success) {
        await publishSeasonCalendarToChannel(src.client, guildId, season.id).catch(() => { });
    }
    await replySource(src, res.message);
}
export async function cmdScheduleSetTime(src, opts) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    if (!isHeadAdminOrOwner(src)) {
        await replySource(src, { content: MATCH_LOCKED_MSG, ephemeral: true });
        return;
    }
    const clock = parseIstClock(opts.timeIst);
    if (!clock) {
        await replySource(src, `❌ Invalid IST time \`${opts.timeIst}\`! Use e.g. \`19:30\`, \`20:00\`, or \`7:30pm\`.`);
        return;
    }
    const sessionsIst = opts.sessionsIstRaw !== undefined ? parseDailySessionInput(opts.sessionsIstRaw) : undefined;
    if (opts.sessionsIstRaw !== undefined && sessionsIst === null) {
        await replySource(src, '❌ Invalid `sessions_ist`! Use comma-separated IST times (e.g. `12:00,17:30,22:00`) or `single` to revert to 1/day.');
        return;
    }
    await deferIfSlash(src, false);
    const { season } = await resolveLeagueSeasonForContext({ guildId, channelId: src.channelId });
    const res = await setSeasonFirstMatchTime({
        client: src.client,
        guildId,
        seasonId: season.id,
        hourIst: clock.hour,
        minIst: clock.min,
        startDate: opts.startDate,
        onlyToday: opts.onlyToday,
        sessionsIst,
    });
    await replySource(src, res.message);
}
export async function cmdDaily(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const user = getSourceUser(src);
    const res = await claimDailyCoins(guildId, user.id);
    await replySource(src, { content: res.message, ephemeral: !res.success });
}
export async function cmdQuiz(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const payload = await createCricketQuizPayload();
    await replySource(src, payload);
}
export async function cmdPredictLeaderboard(src) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const embed = await buildPredictionLeaderboardEmbed(guildId);
    await replySource(src, { embeds: [embed] });
}
export async function cmdSuperOver(src, opts) {
    const guildId = getSourceGuildId(src);
    if (!guildId)
        return;
    const hCode = resolveTeamCode(opts.home);
    const aCode = resolveTeamCode(opts.away);
    if (!hCode || !aCode || hCode === aCode) {
        await replySource(src, 'Usage: `-superover <team1> <team2> [flat|pace|spin|balanced]` (pick two distinct teams!)');
        return;
    }
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: hCode,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    const [homeTeam, awayTeam] = await Promise.all([
        getTeamWithSquad(season.id, hCode),
        getTeamWithSquad(season.id, aCode),
    ]);
    if (!homeTeam || !awayTeam) {
        await replySource(src, '❌ Could not find both franchises.');
        return;
    }
    if (homeTeam.roster.length < 4 || awayTeam.roster.length < 4) {
        await replySource(src, `❌ Both teams need at least 4 players to run a Super Over! (${hCode}: ${homeTeam.roster.length}, ${aCode}: ${awayTeam.roster.length})`);
        return;
    }
    const payload = simulateSuperOverDuel(homeTeam, awayTeam, opts.pitch);
    await replySource(src, payload);
}
export async function cmdChallenge(src, opts) {
    const guildId = getSourceGuildId(src);
    if (!guildId || !src.channelId)
        return;
    if (!opts.opponent.trim()) {
        await replySource(src, 'Usage: `-challenge <opponent team> [coin wager e.g. 5k] [flat|pace|spin]`');
        return;
    }
    let wagerCoins = 0;
    if (opts.wagerRaw?.trim()) {
        const parsed = parseCoinStake(opts.wagerRaw);
        if (!parsed) {
            await replySource(src, `❌ Invalid wager \`${opts.wagerRaw}\`. Example: \`5k\`, \`10000\`.`);
            return;
        }
        wagerCoins = parsed;
    }
    const { season } = await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: opts.opponent,
        userId: getSourceUser(src).id,
        memberRoleIds: extractMemberRoleIds(src),
        preferUserTeam: false,
    });
    const user = getSourceUser(src);
    const res = await createFriendlyChallenge({
        seasonId: season.id,
        guildId,
        channelId: src.channelId,
        challengerUserId: user.id,
        opponentArg: opts.opponent,
        wagerCoins,
        pitchOverride: opts.pitch,
    });
    if (!res.success || !res.payload) {
        await replySource(src, { content: res.message || '❌ Failed to create challenge.', ephemeral: true });
        return;
    }
    await replySource(src, res.payload);
}
