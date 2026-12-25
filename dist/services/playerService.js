import { prisma } from '../database/prisma.js';
import { ICON_AUCTION_SET } from '../config/constants.js';
import { isPlayerEligibleForLeague } from '../config/leagueEligibility.js';
import { isPlayerOverseasForLeague } from '../config/teams.js';
import { ALL_REAL_PLAYERS } from '../data/playersCatalog.js';
let seededOnce = false;
let cachedSeededCount = 0;
export async function ensurePlayerCatalogSeeded() {
    if (seededOnce && cachedSeededCount >= ALL_REAL_PLAYERS.length) {
        return cachedSeededCount;
    }
    // Single query checks both missing slugs and metadata deltas on boot
    const existingFull = await prisma.cricketPlayer.findMany({
        select: { slug: true, defaultTeamCode: true, auctionSet: true, basePriceLakhs: true },
    });
    const existingSlugs = new Set(existingFull.map((r) => r.slug));
    const toCreate = ALL_REAL_PLAYERS.filter((p) => !existingSlugs.has(p.slug));
    if (toCreate.length > 0) {
        await prisma.cricketPlayer.createMany({
            data: toCreate.map((p) => ({
                slug: p.slug,
                name: p.name,
                country: p.country,
                isOverseas: p.isOverseas,
                isUncapped: p.isUncapped,
                age: p.age,
                defaultTeamCode: p.defaultTeamCode,
                auctionSet: p.auctionSet,
                basePriceLakhs: p.basePriceLakhs,
                primaryRole: p.primaryRole,
                retentionCategory: p.retentionCategory,
                allRounderType: p.allRounderType,
                battingHand: p.battingHand,
                battingOrderHint: p.battingOrderHint,
                bowlingCategory: p.bowlingCategory,
                bowlingStyle: p.bowlingStyle,
                overallRating: p.overallRating,
                battingOvr: p.battingOvr,
                bowlingOvr: p.bowlingOvr,
                fieldingOvr: p.fieldingOvr,
                keepingOvr: p.keepingOvr,
                batVsPace: p.batVsPace,
                batVsSpin: p.batVsSpin,
                batPower: p.batPower,
                batTiming: p.batTiming,
                paceSpeed: p.paceSpeed,
                paceSwing: p.paceSwing,
                paceDeath: p.paceDeath,
                spinTurn: p.spinTurn,
                spinControl: p.spinControl,
                temperament: p.temperament,
                fitness: p.fitness,
            })),
            skipDuplicates: true,
        });
    }
    const catalogBySlug = new Map(ALL_REAL_PLAYERS.map((p) => [p.slug, p]));
    for (const row of existingFull) {
        const src = catalogBySlug.get(row.slug);
        if (!src)
            continue;
        const data = {};
        if (src.defaultTeamCode && row.defaultTeamCode !== src.defaultTeamCode) {
            data.defaultTeamCode = src.defaultTeamCode;
        }
        if (src.auctionSet && row.auctionSet !== src.auctionSet) {
            data.auctionSet = src.auctionSet;
        }
        if (src.basePriceLakhs !== undefined && row.basePriceLakhs !== src.basePriceLakhs) {
            data.basePriceLakhs = src.basePriceLakhs;
        }
        if (Object.keys(data).length > 0) {
            await prisma.cricketPlayer.update({
                where: { slug: row.slug },
                data,
            });
        }
    }
    const validIconSlugs = ALL_REAL_PLAYERS.filter((p) => p.auctionSet === ICON_AUCTION_SET).map((p) => p.slug);
    await prisma.cricketPlayer.deleteMany({
        where: {
            auctionSet: ICON_AUCTION_SET,
            slug: { notIn: validIconSlugs },
            rosterEntries: { none: {} },
        },
    });
    seededOnce = true;
    cachedSeededCount = await prisma.cricketPlayer.count();
    return cachedSeededCount;
}
export async function findPlayerByQuery(query) {
    const trimmed = query.trim();
    if (!trimmed)
        return null;
    const exact = await prisma.cricketPlayer.findFirst({
        where: {
            name: { equals: trimmed, mode: 'insensitive' },
        },
    });
    if (exact)
        return exact;
    const slugMatch = await prisma.cricketPlayer.findUnique({
        where: { slug: trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') },
    });
    if (slugMatch)
        return slugMatch;
    const starts = await prisma.cricketPlayer.findFirst({
        where: {
            name: { startsWith: trimmed, mode: 'insensitive' },
        },
        orderBy: { overallRating: 'desc' },
    });
    if (starts)
        return starts;
    return await prisma.cricketPlayer.findFirst({
        where: {
            name: { contains: trimmed, mode: 'insensitive' },
        },
        orderBy: { overallRating: 'desc' },
    });
}
export async function searchPlayers(opts) {
    const where = {};
    if (opts.query?.trim()) {
        where.name = { contains: opts.query.trim(), mode: 'insensitive' };
    }
    if (opts.role && opts.role !== 'ALL') {
        where.primaryRole = opts.role;
    }
    if (opts.countryType === 'INDIAN' && (!opts.leagueCode || opts.leagueCode.toUpperCase() === 'IPL')) {
        where.isOverseas = false;
    }
    else if (opts.countryType === 'OVERSEAS' && (!opts.leagueCode || opts.leagueCode.toUpperCase() === 'IPL')) {
        where.isOverseas = true;
    }
    if (opts.auctionSet && opts.auctionSet !== 'ALL') {
        where.auctionSet = opts.auctionSet;
    }
    else if (!opts.query?.trim()) {
        where.auctionSet = { not: ICON_AUCTION_SET };
    }
    if (opts.bowlingCategory && opts.bowlingCategory !== 'ALL') {
        where.bowlingCategory = opts.bowlingCategory;
    }
    const rows = await prisma.cricketPlayer.findMany({
        where,
        orderBy: [{ overallRating: 'desc' }, { name: 'asc' }],
        take: opts.leagueCode ? Math.max((opts.limit ?? 20) * 6, 120) : (opts.limit ?? 20),
    });
    if (!opts.leagueCode)
        return rows;
    const filtered = rows.filter((p) => {
        if (!opts.query?.trim() && !isPlayerEligibleForLeague(p, opts.leagueCode))
            return false;
        if (opts.query?.trim() && p.auctionSet !== ICON_AUCTION_SET && !isPlayerEligibleForLeague(p, opts.leagueCode))
            return false;
        if (opts.countryType === 'INDIAN')
            return !isPlayerOverseasForLeague(p.country, opts.leagueCode);
        if (opts.countryType === 'OVERSEAS')
            return isPlayerOverseasForLeague(p.country, opts.leagueCode);
        return true;
    });
    return filtered.slice(0, opts.limit ?? 20);
}
