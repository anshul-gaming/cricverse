import { prisma } from '../database/prisma.js';
import { getLeagueDefinition, resolveTeamCode, } from '../config/teams.js';
import { DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS, DEFAULT_MAX_OVERSEAS_RETENTIONS, DEFAULT_MAX_RETENTIONS, DEFAULT_MAX_SQUAD_SIZE, DEFAULT_MAX_UNCAPPED_RETENTIONS, DEFAULT_MIN_SQUAD_SIZE, DEFAULT_TOTAL_PURSE_LAKHS, EFTP_SEASON1_RETENTIONS, MAX_RETENTION_PRICE_LAKHS, classifyCoreRetentionBucket, computeStatBasedRetentionPriceLakhs, isNoRtmExpansionTeam, } from '../config/constants.js';
import { ensurePlayerCatalogSeeded, findPlayerByQuery } from './playerService.js';
import { getBoundedMapEntry, setBoundedMapEntry } from '../utils/boundedCache.js';
const GUILD_CONFIG_TTL_MS = 30_000;
const MAX_GUILD_CONFIG_CACHE = 40;
const MAX_BOOTSTRAPPED_SEASONS = 25;
const guildConfigCache = new Map();
const teamsBootstrappedSeasons = new Set();
export function invalidateGuildConfigCache(guildId) {
    guildConfigCache.delete(guildId);
}
export async function getOrCreateGuildConfig(guildId, guildName) {
    const cached = getBoundedMapEntry(guildConfigCache, guildId);
    if (cached && cached.expiresAt > Date.now() && (!guildName || cached.config.guildName === guildName)) {
        return cached.config;
    }
    const existing = await prisma.guildConfig.findUnique({ where: { guildId } });
    if (existing && (!guildName || existing.guildName === guildName)) {
        setBoundedMapEntry(guildConfigCache, guildId, { config: existing, expiresAt: Date.now() + GUILD_CONFIG_TTL_MS }, MAX_GUILD_CONFIG_CACHE);
        return existing;
    }
    const upserted = await prisma.guildConfig.upsert({
        where: { guildId },
        update: guildName ? { guildName } : {},
        create: {
            guildId,
            guildName: guildName || null,
        },
    });
    setBoundedMapEntry(guildConfigCache, guildId, { config: upserted, expiresAt: Date.now() + GUILD_CONFIG_TTL_MS }, MAX_GUILD_CONFIG_CACHE);
    return upserted;
}
export async function ensureSeasonTeams(seasonId, guildId, purseLakhs, leagueCodeArg) {
    const seasonMeta = leagueCodeArg
        ? null
        : await prisma.leagueSeason.findUnique({
            where: { id: seasonId },
            select: { leagueCode: true, seasonNumber: true, totalPurseLakhs: true },
        });
    const league = getLeagueDefinition(leagueCodeArg || seasonMeta?.leagueCode || 'IPL');
    const effectivePurse = purseLakhs ?? seasonMeta?.totalPurseLakhs ?? league.defaultPurseLakhs;
    const seasonNum = seasonMeta?.seasonNumber ?? 1;
    const existing = await prisma.franchiseTeam.findMany({
        where: { seasonId },
        orderBy: { code: 'asc' },
    });
    if (teamsBootstrappedSeasons.has(seasonId) && existing.length >= league.teams.length) {
        return existing;
    }
    const existingCodes = new Set(existing.map((t) => t.code));
    const byCode = new Map(existing.map((t) => [t.code, t]));
    let mutated = false;
    for (const def of league.teams) {
        const noRtm = isNoRtmExpansionTeam(def.code) || (league.code !== 'IPL' && seasonNum <= 1);
        if (!existingCodes.has(def.code)) {
            await prisma.franchiseTeam.create({
                data: {
                    seasonId,
                    guildId,
                    code: def.code,
                    name: def.name,
                    shortName: def.shortName,
                    emoji: def.emoji,
                    colorHex: def.colorHex,
                    homeVenue: def.homeVenue,
                    homePitchType: def.homePitchType,
                    totalPurseLakhs: effectivePurse,
                    rtmCardsLeft: noRtm ? 0 : DEFAULT_MAX_RETENTIONS,
                },
            });
            mutated = true;
        }
        else if (noRtm && (byCode.get(def.code)?.rtmCardsLeft ?? 0) !== 0 && league.code === 'IPL') {
            await prisma.franchiseTeam.updateMany({
                where: { seasonId, code: def.code, rtmCardsLeft: { not: 0 } },
                data: { rtmCardsLeft: 0 },
            });
            mutated = true;
        }
    }
    if (teamsBootstrappedSeasons.size >= MAX_BOOTSTRAPPED_SEASONS) {
        teamsBootstrappedSeasons.clear();
    }
    teamsBootstrappedSeasons.add(seasonId);
    if (!mutated)
        return existing;
    return await prisma.franchiseTeam.findMany({
        where: { seasonId },
        orderBy: { code: 'asc' },
    });
}
export async function setGuildActiveSeason(guildId, seasonId) {
    const updated = await prisma.guildConfig.upsert({
        where: { guildId },
        update: { activeSeasonId: seasonId },
        create: { guildId, activeSeasonId: seasonId },
    });
    setBoundedMapEntry(guildConfigCache, guildId, { config: updated, expiresAt: Date.now() + GUILD_CONFIG_TTL_MS }, MAX_GUILD_CONFIG_CACHE);
    return updated;
}
export async function getOrCreateActiveSeason(guildId, guildName) {
    await ensurePlayerCatalogSeeded();
    const config = await getOrCreateGuildConfig(guildId, guildName);
    let season = null;
    let prefetchedTeams = null;
    if (config.activeSeasonId) {
        const [foundSeason, foundTeams] = await Promise.all([
            prisma.leagueSeason.findUnique({ where: { id: config.activeSeasonId } }),
            teamsBootstrappedSeasons.has(config.activeSeasonId)
                ? prisma.franchiseTeam.findMany({ where: { seasonId: config.activeSeasonId }, orderBy: { code: 'asc' } })
                : Promise.resolve(null),
        ]);
        season = foundSeason;
        prefetchedTeams = foundTeams;
    }
    if (!season) {
        season = await prisma.leagueSeason.findFirst({
            where: { guildId },
            orderBy: { seasonNumber: 'desc' },
        });
        prefetchedTeams = null;
    }
    if (!season) {
        season = await prisma.leagueSeason.create({
            data: {
                guildId,
                seasonNumber: 1,
                name: 'Season 1',
                auctionType: 'MEGA',
                megaAuctionEnabled: true,
                iconPicksEnabled: true,
                rtmEnabled: true,
                status: 'REGISTRATION',
                totalPurseLakhs: DEFAULT_TOTAL_PURSE_LAKHS,
                maxRetentions: DEFAULT_MAX_RETENTIONS,
                maxOverseasRetentions: DEFAULT_MAX_OVERSEAS_RETENTIONS,
                minSquadSize: DEFAULT_MIN_SQUAD_SIZE,
                maxSquadSize: DEFAULT_MAX_SQUAD_SIZE,
                maxOverseasSquad: 8,
            },
        });
        prefetchedTeams = null;
    }
    if (config.activeSeasonId !== season.id) {
        const updatedCfg = await prisma.guildConfig.update({
            where: { guildId },
            data: { activeSeasonId: season.id },
        });
        setBoundedMapEntry(guildConfigCache, guildId, { config: updatedCfg, expiresAt: Date.now() + GUILD_CONFIG_TTL_MS }, MAX_GUILD_CONFIG_CACHE);
    }
    const expectedTeamCount = getLeagueDefinition(season.leagueCode || 'IPL').teams.length;
    const teams = prefetchedTeams && prefetchedTeams.length >= expectedTeamCount
        ? prefetchedTeams
        : await ensureSeasonTeams(season.id, guildId, season.totalPurseLakhs, season.leagueCode || 'IPL');
    return { config: { ...config, activeSeasonId: season.id }, season, teams };
}
export async function startNewSeason(guildId, opts) {
    await ensurePlayerCatalogSeeded();
    const league = getLeagueDefinition(opts.leagueCode || 'IPL');
    const prev = await prisma.leagueSeason.findFirst({
        where: { guildId, leagueCode: league.code },
        orderBy: { seasonNumber: 'desc' },
        include: { teams: true },
    });
    const nextNumber = opts.seasonNumber ?? (prev ? prev.seasonNumber + 1 : 1);
    const purseLakhs = opts.purseLakhs ?? league.defaultPurseLakhs ?? DEFAULT_TOTAL_PURSE_LAKHS;
    const auctionType = opts.auctionType ?? 'MEGA';
    const hasHistory = league.code === 'IPL' || nextNumber > 1;
    const seasonName = league.code === 'IPL' ? `Season ${nextNumber}` : `${league.shortName} Season ${nextNumber}`;
    const season = await prisma.leagueSeason.create({
        data: {
            guildId,
            leagueCode: league.code,
            seasonNumber: nextNumber,
            name: seasonName,
            auctionType,
            megaAuctionEnabled: auctionType === 'MEGA',
            iconPicksEnabled: opts.iconPicksEnabled ?? (league.code === 'IPL'),
            rtmEnabled: opts.rtmEnabled ?? (auctionType === 'MEGA' && hasHistory),
            status: 'REGISTRATION',
            totalPurseLakhs: purseLakhs,
            maxRetentions: opts.maxRetentions ?? (hasHistory ? DEFAULT_MAX_RETENTIONS : 0),
            maxOverseasRetentions: opts.maxOverseasRetentions ?? DEFAULT_MAX_OVERSEAS_RETENTIONS,
            minSquadSize: DEFAULT_MIN_SQUAD_SIZE,
            maxSquadSize: DEFAULT_MAX_SQUAD_SIZE,
            maxOverseasSquad: league.maxSquadOverseas,
            ...(prev
                ? {
                    categoryId: prev.categoryId,
                    registrationChannelId: prev.registrationChannelId,
                    auctionChannelId: prev.auctionChannelId,
                    auctionLogChannelId: prev.auctionLogChannelId,
                    tradeChannelId: prev.tradeChannelId,
                    calendarChannelId: prev.calendarChannelId,
                    matchChannelId: prev.matchChannelId,
                    standingsChannelId: prev.standingsChannelId,
                }
                : {}),
        },
    });
    const teams = await ensureSeasonTeams(season.id, guildId, purseLakhs, league.code);
    if (opts.carryOverManagers && prev) {
        const prevByCode = new Map(prev.teams.map((t) => [t.code, t]));
        for (const team of teams) {
            const old = prevByCode.get(team.code);
            if (old && (old.managerId || old.assistantId || old.coManagersJson !== '[]' || old.roleId || old.officeChannelId)) {
                await prisma.franchiseTeam.update({
                    where: { id: team.id },
                    data: {
                        managerId: old.managerId,
                        assistantId: old.assistantId,
                        coManagersJson: old.coManagersJson,
                        roleId: old.roleId,
                        officeChannelId: old.officeChannelId,
                        stadiumChannelId: old.stadiumChannelId,
                    },
                });
            }
        }
    }
    if (opts.setAsActive !== false) {
        const upCfg = await prisma.guildConfig.upsert({
            where: { guildId },
            update: { activeSeasonId: season.id },
            create: { guildId, activeSeasonId: season.id },
        });
        setBoundedMapEntry(guildConfigCache, guildId, { config: upCfg, expiresAt: Date.now() + GUILD_CONFIG_TTL_MS }, MAX_GUILD_CONFIG_CACHE);
    }
    const refreshedTeams = await prisma.franchiseTeam.findMany({
        where: { seasonId: season.id },
        orderBy: { code: 'asc' },
    });
    return { season, teams: refreshedTeams };
}
export async function updateSeasonSettings(seasonId, data) {
    return await prisma.leagueSeason.update({
        where: { id: seasonId },
        data,
    });
}
export async function adjustTeamPurse(seasonId, teamInput, deltaLakhs) {
    const code = resolveTeamCode(teamInput);
    if (!code) {
        return { success: false, message: `❌ Unknown IPL team \`${teamInput}\`.` };
    }
    const team = await prisma.franchiseTeam.findUnique({
        where: { seasonId_code: { seasonId, code } },
    });
    if (!team) {
        return { success: false, message: `❌ Team **${code}** not found in active season.` };
    }
    const nextTotal = Math.max(team.spentLakhs, team.totalPurseLakhs + deltaLakhs);
    const updated = await prisma.franchiseTeam.update({
        where: { id: team.id },
        data: { totalPurseLakhs: nextTotal },
    });
    const remaining = updated.totalPurseLakhs - updated.spentLakhs;
    return {
        success: true,
        team: updated,
        message: `${updated.emoji} **${updated.name}** purse updated! Remaining Purse: **₹${(remaining / 100).toFixed(2)} Cr**`,
    };
}
/**
 * Mirrors the exact budget stimulus discussed in chat:
 * "+5 Cr / +10 Cr to everyone whose remaining balance is at or below threshold (default 65 Cr)"
 */
export async function applyPurseStimulusBelowThreshold(seasonId, bonusLakhs, maxRemainingThresholdLakhs = 6500) {
    const teams = await prisma.franchiseTeam.findMany({
        where: { seasonId },
        orderBy: { code: 'asc' },
    });
    const updatedTeams = [];
    const skippedTeams = [];
    for (const team of teams) {
        const remaining = team.totalPurseLakhs - team.spentLakhs;
        if (remaining <= maxRemainingThresholdLakhs) {
            await prisma.franchiseTeam.update({
                where: { id: team.id },
                data: { totalPurseLakhs: team.totalPurseLakhs + bonusLakhs },
            });
            updatedTeams.push({
                code: team.code,
                name: team.name,
                oldRemaining: remaining,
                newRemaining: remaining + bonusLakhs,
            });
        }
        else {
            skippedTeams.push(team.code);
        }
    }
    return { updatedTeams, skippedTeams };
}
/**
 * Loads the exact EFTP Season 1 Retention List from the Discord chat into the active season.
 * Clears previous RETENTION entries for those players first so it is idempotent.
 */
export async function applyEftpSeason1Retentions(seasonId) {
    await ensurePlayerCatalogSeeded();
    await prisma.$transaction(async (tx) => {
        await tx.teamRosterPlayer.deleteMany({
            where: { seasonId, acquiredVia: 'RETENTION' },
        });
        const teams = await tx.franchiseTeam.findMany({ where: { seasonId } });
        for (const team of teams) {
            const nonRetentionSpent = await tx.teamRosterPlayer.aggregate({
                where: { teamId: team.id },
                _sum: { priceLakhs: true },
            });
            await tx.franchiseTeam.update({
                where: { id: team.id },
                data: { spentLakhs: nonRetentionSpent._sum.priceLakhs ?? 0 },
            });
        }
    });
    let appliedCount = 0;
    let totalPurseUsedLakhs = 0;
    const missingPlayers = [];
    for (const entry of EFTP_SEASON1_RETENTIONS) {
        const team = await prisma.franchiseTeam.findUnique({
            where: { seasonId_code: { seasonId, code: entry.teamCode } },
        });
        if (!team)
            continue;
        let teamAddedLakhs = 0;
        let slot = 1;
        let cappedInd = 0;
        let overseas = 0;
        let uncappedInd = 0;
        for (const p of entry.players) {
            if (slot > DEFAULT_MAX_RETENTIONS)
                break;
            const dbPlayer = await findPlayerByQuery(p.name);
            if (!dbPlayer) {
                missingPlayers.push(`${entry.teamCode}:${p.name}`);
                continue;
            }
            const bucket = classifyCoreRetentionBucket(dbPlayer);
            if (bucket === 'CAPPED_IND' && cappedInd >= DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS)
                continue;
            if (bucket === 'OVERSEAS' && overseas >= DEFAULT_MAX_OVERSEAS_RETENTIONS)
                continue;
            if (bucket === 'UNCAPPED_IND' && uncappedInd >= DEFAULT_MAX_UNCAPPED_RETENTIONS)
                continue;
            if (bucket === 'CAPPED_IND')
                cappedInd++;
            else if (bucket === 'OVERSEAS')
                overseas++;
            else
                uncappedInd++;
            const priceLakhs = Math.min(MAX_RETENTION_PRICE_LAKHS, computeStatBasedRetentionPriceLakhs(dbPlayer));
            await prisma.teamRosterPlayer.upsert({
                where: { seasonId_playerId: { seasonId, playerId: dbPlayer.id } },
                update: {
                    teamId: team.id,
                    acquiredVia: 'RETENTION',
                    priceLakhs,
                    retentionSlot: slot++,
                },
                create: {
                    seasonId,
                    teamId: team.id,
                    playerId: dbPlayer.id,
                    acquiredVia: 'RETENTION',
                    priceLakhs,
                    retentionSlot: slot++,
                },
            });
            teamAddedLakhs += priceLakhs;
            appliedCount++;
            totalPurseUsedLakhs += priceLakhs;
            await prisma.auctionLot
                .deleteMany({
                where: { seasonId, playerId: dbPlayer.id, status: { in: ['QUEUED', 'UNSOLD'] } },
            })
                .catch(() => { });
        }
        await prisma.franchiseTeam.update({
            where: { id: team.id },
            data: { spentLakhs: { increment: teamAddedLakhs } },
        });
    }
    await prisma.leagueSeason.update({
        where: { id: seasonId },
        data: { status: 'RETENTION', retentionLocked: false, rtmEnabled: true },
    });
    await syncTeamRtmCardsForSeason(seasonId);
    return { appliedCount, totalPurseUsedLakhs, missingPlayers };
}
/**
 * Recomputes every team's available RTM cards cleanly:
 * IPL Rule: Max 5 core picks combined (3 Capped IND + 1 Foreigner + 1 Uncapped IND). Unused retention slots become RTM cards!
 */
export async function syncTeamRtmCardsForSeason(seasonId) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: seasonId } });
    if (!season)
        return;
    const teams = await prisma.franchiseTeam.findMany({ where: { seasonId } });
    const rosterCounts = await prisma.teamRosterPlayer.groupBy({
        by: ['teamId', 'acquiredVia'],
        where: {
            seasonId,
            acquiredVia: { in: ['RETENTION', 'RTM'] },
        },
        _count: true,
    });
    const usedByTeam = new Map();
    for (const row of rosterCounts) {
        usedByTeam.set(row.teamId, (usedByTeam.get(row.teamId) ?? 0) + row._count);
    }
    for (const team of teams) {
        const used = usedByTeam.get(team.id) ?? 0;
        const expectedRtmLeft = season.rtmEnabled && !isNoRtmExpansionTeam(team.code)
            ? Math.max(0, season.maxRetentions - used)
            : 0;
        if (team.rtmCardsLeft !== expectedRtmLeft) {
            await prisma.franchiseTeam.update({
                where: { id: team.id },
                data: { rtmCardsLeft: expectedRtmLeft },
            });
        }
    }
}
