import { prisma } from '../database/prisma.js';
import { DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS, DEFAULT_MAX_UNCAPPED_RETENTIONS, DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS, ICON_AUCTION_SET, MAX_RETENTION_PRICE_LAKHS, PRISMA_INTERACTIVE_TX_OPTS, classifyCoreRetentionBucket, computeMaxSafeSpendLakhs, computeStatBasedRetentionPriceLakhs, isNoRtmExpansionTeam, } from '../config/constants.js';
import { resolveTeamCode } from '../config/teams.js';
import { getPlayerPreviousTeamCodeForLeague, isPlayerEligibleForLeague } from '../config/leagueEligibility.js';
import { formatLakhs } from '../utils/formatters.js';
import { findPlayerByQuery } from './playerService.js';
import { hasTeamDuty, resolveUserTeam } from './registrationService.js';
export async function getEligiblePreviousSeasonPlayers(seasonId, teamCode) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: seasonId } });
    const leagueCode = season?.leagueCode || 'IPL';
    if (season && season.seasonNumber > 1) {
        const prevSeason = await prisma.leagueSeason.findFirst({
            where: { guildId: season.guildId, leagueCode, seasonNumber: season.seasonNumber - 1 },
        });
        if (prevSeason) {
            const prevTeam = await prisma.franchiseTeam.findUnique({
                where: { seasonId_code: { seasonId: prevSeason.id, code: teamCode } },
            });
            if (prevTeam) {
                const prevRows = await prisma.teamRosterPlayer.findMany({
                    where: { teamId: prevTeam.id },
                    include: { player: true },
                    orderBy: { player: { overallRating: 'desc' } },
                });
                if (prevRows.length > 0) {
                    return {
                        players: prevRows.map((r) => r.player),
                        sourceLabel: `Season ${prevSeason.seasonNumber} ${teamCode} Squad`,
                    };
                }
            }
        }
    }
    const allNonIcons = await prisma.cricketPlayer.findMany({
        where: { auctionSet: { not: ICON_AUCTION_SET } },
        orderBy: [{ overallRating: 'desc' }, { name: 'asc' }],
    });
    const isExpansion = isNoRtmExpansionTeam(teamCode);
    const players = allNonIcons.filter((p) => {
        if (!isPlayerEligibleForLeague(p, leagueCode))
            return false;
        const assigned = getPlayerPreviousTeamCodeForLeague(p, leagueCode);
        return isExpansion ? assigned === null : assigned === teamCode;
    });
    return {
        players,
        sourceLabel: isExpansion
            ? 'Unassigned Auction Pool (Expansion Picks • No RTMs)'
            : `Previous ${leagueCode} ${teamCode} Squad`,
    };
}
export async function findPlayerPreviousTeamCode(seasonId, playerId, defaultTeamCode, playerSlug) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: seasonId } });
    const leagueCode = season?.leagueCode || 'IPL';
    if (season && season.seasonNumber > 1) {
        const prevSeason = await prisma.leagueSeason.findFirst({
            where: { guildId: season.guildId, leagueCode, seasonNumber: season.seasonNumber - 1 },
        });
        if (prevSeason) {
            const prevRow = await prisma.teamRosterPlayer.findUnique({
                where: { seasonId_playerId: { seasonId: prevSeason.id, playerId } },
                include: { team: { select: { code: true } } },
            });
            if (prevRow)
                return prevRow.team.code;
        }
    }
    if (playerSlug) {
        return getPlayerPreviousTeamCodeForLeague({ slug: playerSlug, defaultTeamCode }, leagueCode);
    }
    const dbPlayer = await prisma.cricketPlayer.findUnique({
        where: { id: playerId },
        select: { slug: true, defaultTeamCode: true },
    });
    return dbPlayer ? getPlayerPreviousTeamCodeForLeague(dbPlayer, leagueCode) : defaultTeamCode;
}
export async function retainPlayerForTeam(opts) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } });
    if (!season)
        return { success: false, message: '❌ Active season not found.' };
    if (season.retentionLocked && !opts.isAdmin) {
        return { success: false, message: '🔒 Retention deadline has passed and retentions are locked!' };
    }
    let team = null;
    if (opts.teamOverride && opts.isAdmin) {
        const code = resolveTeamCode(opts.teamOverride);
        if (!code)
            return { success: false, message: `❌ Unknown team \`${opts.teamOverride}\`.` };
        team = await prisma.franchiseTeam.findUnique({
            where: { seasonId_code: { seasonId: season.id, code } },
        });
    }
    else {
        team = await resolveUserTeam(season.id, opts.actorUserId, opts.memberRoleIds || []);
    }
    if (!team) {
        return {
            success: false,
            message: '❌ You are not assigned as Manager or Co-Manager of any IPL team yet. Use `/register` or ask a Manager to appoint you via `/comanager`!',
        };
    }
    const retainAuth = hasTeamDuty(team, opts.actorUserId, 'RETENTIONS', {
        isAdmin: opts.isAdmin,
        memberRoleIds: opts.memberRoleIds || [],
    });
    if (!retainAuth.allowed) {
        return { success: false, message: retainAuth.error || '❌ You are not authorized for Retentions.' };
    }
    const player = await findPlayerByQuery(opts.playerQuery);
    if (!player) {
        return {
            success: false,
            message: `❌ Could not find real player matching \`${opts.playerQuery}\`. Try \`/player search\` to inspect exact names.`,
        };
    }
    if (player.auctionSet === ICON_AUCTION_SET) {
        return {
            success: false,
            message: `👑 **${player.name}** is a Franchise Icon Legend! Draft Icon Legends using \`/icon pick player:${player.name}\` instead of \`/retain\`.`,
        };
    }
    const prevCode = await findPlayerPreviousTeamCode(season.id, player.id, player.defaultTeamCode, player.slug);
    const isExpansionTeam = isNoRtmExpansionTeam(team.code);
    const allowedByExpansionPool = isExpansionTeam && prevCode === null;
    if (prevCode !== team.code && !allowedByExpansionPool) {
        return {
            success: false,
            message: isExpansionTeam
                ? `❌ **${player.name}** belongs to **${prevCode}**'s previous-season retention list!\n` +
                    `Because ${team.emoji} **${team.name}** is an expansion franchise with no prior squad, you can pick **3 Capped IND + 1 Foreigner + 1 Uncapped IND** directly from **Unassigned Auction Pool** players (use \`/retainables\` to see every eligible pool player!).`
                : `❌ **${player.name}** did not play for ${team.emoji} **${team.name}** in the previous IPL season` +
                    `${prevCode ? ` (belongs to **${prevCode}**)` : ' (Unattached Auction Pool player)'}.\n` +
                    `Run \`/retain\` without a player name to view all eligible **${team.code}** retention candidates & stat prices!`,
        };
    }
    return await prisma.$transaction(async (tx) => {
        const existingOwner = await tx.teamRosterPlayer.findUnique({
            where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
            include: { team: true },
        });
        if (existingOwner) {
            return {
                success: false,
                message: `❌ **${player.name}** is already signed/retained by ${existingOwner.team.emoji} **${existingOwner.team.name}**.`,
            };
        }
        const currentRoster = await tx.teamRosterPlayer.findMany({
            where: { teamId: team.id },
            include: { player: true },
        });
        const retainedList = currentRoster.filter((r) => r.acquiredVia === 'RETENTION');
        if (retainedList.length >= season.maxRetentions) {
            return {
                success: false,
                message: `❌ ${team.emoji} **${team.name}** has already reached the max **${season.maxRetentions} retentions**!`,
            };
        }
        // Strict IRL retention bucket check
        const leagueCode = season.leagueCode || 'IPL';
        const bucket = classifyCoreRetentionBucket(player, leagueCode);
        let cappedIndCount = 0;
        let overseasCount = 0;
        let uncappedIndCount = 0;
        for (const r of retainedList) {
            const b = classifyCoreRetentionBucket(r.player, leagueCode);
            if (b === 'CAPPED_IND')
                cappedIndCount++;
            else if (b === 'OVERSEAS')
                overseasCount++;
            else
                uncappedIndCount++;
        }
        if (bucket === 'CAPPED_IND' && cappedIndCount >= DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS) {
            return {
                success: false,
                message: `❌ IPL Retention Cap Reached: Max **${DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS} Capped Indians** allowed! ` +
                    `(Leave unused slots open for **🪪 RTM Cards** in the Mega Auction.)`,
            };
        }
        if (bucket === 'OVERSEAS' && overseasCount >= season.maxOverseasRetentions) {
            return {
                success: false,
                message: `❌ Foreigner Cap Reached: Max **${season.maxOverseasRetentions} Overseas player** allowed on retention!`,
            };
        }
        if (bucket === 'UNCAPPED_IND' && uncappedIndCount >= DEFAULT_MAX_UNCAPPED_RETENTIONS) {
            return {
                success: false,
                message: `❌ Uncapped Cap Reached: Max **${DEFAULT_MAX_UNCAPPED_RETENTIONS} Uncapped Indian** allowed on retention!`,
            };
        }
        const slotNumber = retainedList.length + 1;
        const statPriceLakhs = computeStatBasedRetentionPriceLakhs(player);
        const customApplied = Boolean(opts.customPriceLakhs && opts.isAdmin);
        const finalPriceLakhs = Math.min(MAX_RETENTION_PRICE_LAKHS, customApplied ? opts.customPriceLakhs : statPriceLakhs);
        const freshTeam = await tx.franchiseTeam.findUniqueOrThrow({ where: { id: team.id } });
        const guard = computeMaxSafeSpendLakhs({
            totalPurseLakhs: freshTeam.totalPurseLakhs,
            spentLakhs: freshTeam.spentLakhs,
            currentSquadCount: currentRoster.length,
            minSquadSize: season.minSquadSize,
        });
        if (finalPriceLakhs > guard.maxSafeSpendLakhs) {
            return {
                success: false,
                message: `❌ Insufficient purse! Retaining **${player.name}** at **${formatLakhs(finalPriceLakhs)}** exceeds safe spend **${formatLakhs(guard.maxSafeSpendLakhs)}** ` +
                    `(Purse left: **${formatLakhs(guard.remainingPurseLakhs)}**, ₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L/slot reserve: **${formatLakhs(guard.mandatoryReserveLakhs)}**).`,
            };
        }
        await tx.teamRosterPlayer.create({
            data: {
                seasonId: season.id,
                teamId: team.id,
                playerId: player.id,
                acquiredVia: 'RETENTION',
                priceLakhs: finalPriceLakhs,
                retentionSlot: slotNumber,
            },
        });
        await tx.auctionLot.deleteMany({
            where: {
                seasonId: season.id,
                playerId: player.id,
                status: { in: ['QUEUED', 'UNSOLD'] },
            },
        });
        const newRetainedTotal = retainedList.length + 1;
        const nextRtmCards = season.rtmEnabled && !isExpansionTeam ? Math.max(0, season.maxRetentions - newRetainedTotal) : 0;
        await tx.franchiseTeam.update({
            where: { id: team.id },
            data: {
                spentLakhs: { increment: finalPriceLakhs },
                rtmCardsLeft: nextRtmCards,
            },
        });
        const newPurse = guard.remainingPurseLakhs - finalPriceLakhs;
        const tagLabel = bucket === 'UNCAPPED_IND'
            ? '🇮🇳 Uncapped Indian'
            : bucket === 'OVERSEAS'
                ? `✈️ Overseas (${player.country})`
                : '🇮🇳 Capped Indian';
        const pricingNote = opts.customPriceLakhs && !opts.isAdmin
            ? `\nℹ️ *Stat-based valuation applied automatically (**OVR ${player.overallRating}**, Max ${formatLakhs(MAX_RETENTION_PRICE_LAKHS)}).*`
            : customApplied
                ? ` *(Commissioner Override • Cap ${formatLakhs(MAX_RETENTION_PRICE_LAKHS)})*`
                : ` *(Stat Valuation • OVR ${player.overallRating})*`;
        return {
            success: true,
            message: `✅ ${team.emoji} **${team.name}** retained **${player.name}** (${tagLabel} • ${player.retentionCategory}) ` +
                `for **${formatLakhs(finalPriceLakhs)}**${pricingNote} [${newRetainedTotal}/${season.maxRetentions}]\n` +
                `🪪 **RTM Cards Left for Auction:** **${nextRtmCards}** • 💰 **Remaining Purse:** **${formatLakhs(newPurse)}**`,
            trackerPayload: {
                player,
                team: {
                    code: team.code,
                    name: team.name,
                    emoji: team.emoji,
                    colorHex: team.colorHex,
                },
                categoryLabel: tagLabel,
                priceLakhs: finalPriceLakhs,
                slotNumber: newRetainedTotal,
                maxRetentions: season.maxRetentions,
                remainingPurseLakhs: newPurse,
                rtmCardsLeft: nextRtmCards,
            },
        };
    }, PRISMA_INTERACTIVE_TX_OPTS);
}
export async function releaseRetainedPlayer(opts) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } });
    if (!season)
        return { success: false, message: '❌ Active season not found.' };
    if (season.retentionLocked && !opts.isAdmin) {
        return { success: false, message: '🔒 Retentions are locked; only admins can release a retained player.' };
    }
    let team = null;
    if (opts.teamOverride && opts.isAdmin) {
        const code = resolveTeamCode(opts.teamOverride);
        if (!code)
            return { success: false, message: `❌ Unknown team \`${opts.teamOverride}\`.` };
        team = await prisma.franchiseTeam.findUnique({
            where: { seasonId_code: { seasonId: season.id, code } },
        });
    }
    else {
        team = await resolveUserTeam(season.id, opts.actorUserId, opts.memberRoleIds || []);
    }
    if (!team)
        return { success: false, message: '❌ You do not manage an IPL team.' };
    const releaseAuth = hasTeamDuty(team, opts.actorUserId, 'RETENTIONS', {
        isAdmin: opts.isAdmin,
        memberRoleIds: opts.memberRoleIds || [],
    });
    if (!releaseAuth.allowed) {
        return { success: false, message: releaseAuth.error || '❌ You are not authorized for Retentions.' };
    }
    const player = await findPlayerByQuery(opts.playerQuery);
    if (!player)
        return { success: false, message: `❌ Player \`${opts.playerQuery}\` not found.` };
    return await prisma.$transaction(async (tx) => {
        const entry = await tx.teamRosterPlayer.findUnique({
            where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
        });
        if (!entry || entry.teamId !== team.id || entry.acquiredVia !== 'RETENTION') {
            return {
                success: false,
                message: `❌ **${player.name}** is not in ${team.emoji} **${team.name}**'s retention list.`,
            };
        }
        await tx.teamRosterPlayer.delete({ where: { id: entry.id } });
        const retainedAfter = await tx.teamRosterPlayer.count({
            where: { teamId: team.id, acquiredVia: 'RETENTION' },
        });
        const nextRtmCards = season.rtmEnabled && !isNoRtmExpansionTeam(team.code)
            ? Math.max(0, season.maxRetentions - retainedAfter)
            : 0;
        await tx.franchiseTeam.update({
            where: { id: team.id },
            data: {
                spentLakhs: { decrement: entry.priceLakhs },
                rtmCardsLeft: nextRtmCards,
            },
        });
        return {
            success: true,
            message: `🔓 Released **${player.name}** back to the auction pool. Refunded **${formatLakhs(entry.priceLakhs)}** to ${team.emoji} **${team.name}**.\n` +
                `🪪 **RTM Cards Available for Auction:** **${nextRtmCards}**`,
            trackerPayload: {
                playerName: player.name,
                team: {
                    code: team.code,
                    name: team.name,
                    emoji: team.emoji,
                },
                refundLakhs: entry.priceLakhs,
                rtmCardsLeft: nextRtmCards,
            },
        };
    }, PRISMA_INTERACTIVE_TX_OPTS);
}
export function computeTeamRtmAvailabilityFromRoster(opts) {
    const core = opts.roster.filter((r) => r.acquiredVia === 'RETENTION' || r.acquiredVia === 'RTM');
    let cappedIndUsed = 0;
    let overseasUsed = 0;
    let uncappedIndUsed = 0;
    for (const r of core) {
        const b = classifyCoreRetentionBucket(r.player, opts.leagueCode);
        if (b === 'CAPPED_IND')
            cappedIndUsed++;
        else if (b === 'OVERSEAS')
            overseasUsed++;
        else
            uncappedIndUsed++;
    }
    const rtmDisabled = !opts.rtmEnabled || isNoRtmExpansionTeam(opts.teamCode) || opts.rtmCardsLeft <= 0;
    const cappedIndLeft = rtmDisabled ? 0 : Math.max(0, DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS - cappedIndUsed);
    const overseasLeft = rtmDisabled ? 0 : Math.max(0, opts.maxOverseasRetentions - overseasUsed);
    const uncappedIndLeft = rtmDisabled ? 0 : Math.max(0, DEFAULT_MAX_UNCAPPED_RETENTIONS - uncappedIndUsed);
    const parts = [];
    if (cappedIndLeft > 0)
        parts.push(`${cappedIndLeft} Capped IND`);
    if (overseasLeft > 0)
        parts.push(`${overseasLeft} Overseas`);
    if (uncappedIndLeft > 0)
        parts.push(`${uncappedIndLeft} Uncapped IND`);
    const slotsTag = parts.length > 0 ? parts.join(' • ') : 'No slots';
    const canRtmBucket = (bucket) => {
        if (rtmDisabled)
            return false;
        if (bucket === 'CAPPED_IND')
            return cappedIndLeft > 0;
        if (bucket === 'OVERSEAS')
            return overseasLeft > 0;
        return uncappedIndLeft > 0;
    };
    const blockedReasonForBucket = (bucket) => {
        if (!opts.rtmEnabled)
            return 'RTM disabled';
        if (isNoRtmExpansionTeam(opts.teamCode))
            return `${opts.teamCode} gets 0 RTMs`;
        if (opts.rtmCardsLeft <= 0)
            return '0 RTM cards left';
        if (bucket === 'CAPPED_IND' && cappedIndLeft <= 0) {
            return `used ${cappedIndUsed}/${DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS} Capped IND slots`;
        }
        if (bucket === 'OVERSEAS' && overseasLeft <= 0) {
            return `used ${overseasUsed}/${opts.maxOverseasRetentions} Overseas slot`;
        }
        if (bucket === 'UNCAPPED_IND' && uncappedIndLeft <= 0) {
            return `used ${uncappedIndUsed}/${DEFAULT_MAX_UNCAPPED_RETENTIONS} Uncapped IND slot`;
        }
        return null;
    };
    return {
        rtmCardsLeft: rtmDisabled ? 0 : opts.rtmCardsLeft,
        cappedIndUsed,
        cappedIndLeft,
        overseasUsed,
        overseasLeft,
        uncappedIndUsed,
        uncappedIndLeft,
        slotsTag,
        canRtmBucket,
        blockedReasonForBucket,
    };
}
export async function getSeasonRetentionSummary(seasonId) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: seasonId } });
    const teams = await prisma.franchiseTeam.findMany({
        where: { seasonId },
        include: {
            roster: {
                where: { acquiredVia: { in: ['RETENTION', 'RTM'] } },
                include: { player: true },
                orderBy: [{ retentionSlot: 'asc' }, { priceLakhs: 'desc' }],
            },
        },
        orderBy: { code: 'asc' },
    });
    let totalPurseUsedLakhs = 0;
    const blocks = teams
        .filter((t) => t.roster.some((r) => r.acquiredVia === 'RETENTION') || t.rtmCardsLeft > 0)
        .map((t) => {
        const retainedOnly = t.roster.filter((r) => r.acquiredVia === 'RETENTION');
        const teamSpent = retainedOnly.reduce((sum, r) => sum + r.priceLakhs, 0);
        totalPurseUsedLakhs += teamSpent;
        const avail = computeTeamRtmAvailabilityFromRoster({
            teamCode: t.code,
            rtmCardsLeft: t.rtmCardsLeft,
            rtmEnabled: Boolean(season?.rtmEnabled),
            maxOverseasRetentions: season?.maxOverseasRetentions ?? 1,
            roster: t.roster,
        });
        const lines = retainedOnly.map((r) => {
            const b = classifyCoreRetentionBucket(r.player);
            const tag = b === 'UNCAPPED_IND' ? 'Uncapped IND' : b === 'OVERSEAS' ? 'Overseas' : 'Capped IND';
            return `• ${r.player.name} (${formatLakhs(r.priceLakhs)}) - ${tag}`;
        });
        return {
            code: t.code,
            name: t.name,
            emoji: t.emoji,
            count: retainedOnly.length,
            rtmCardsLeft: avail.rtmCardsLeft,
            rtmSlotsTag: avail.slotsTag,
            spentLakhs: teamSpent,
            remainingLakhs: t.totalPurseLakhs - t.spentLakhs,
            lines,
        };
    });
    return { blocks, totalPurseUsedLakhs, allTeams: teams };
}
