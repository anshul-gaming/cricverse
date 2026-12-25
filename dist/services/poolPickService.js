import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { AUCTION_SET_LABELS, AUCTION_SET_ORDER, ICON_AUCTION_SET, resolveAuctionSetKey, } from '../config/constants.js';
import { isPlayerEligibleForLeague } from '../config/leagueEligibility.js';
import { formatLeagueOriginFlag, getLeagueDefinition } from '../config/teams.js';
import { formatLakhs, formatPlayerRoleTag } from '../utils/formatters.js';
import { findPlayerByQuery } from './playerService.js';
export const MAX_POOL_PICK_PAGE_SIZE = 25;
export function parseNominatedTeamIds(raw) {
    if (!raw || raw === '[]')
        return [];
    try {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.length > 0) : [];
    }
    catch {
        return [];
    }
}
export async function isSeasonPickedOnlyMode(seasonId) {
    const st = await prisma.auctionState.findUnique({
        where: { seasonId },
        select: { pickedOnlyMode: true },
    });
    return st?.pickedOnlyMode ?? true;
}
export async function setSeasonPickedOnlyMode(seasonId, guildId, pickedOnlyMode) {
    const updated = await prisma.auctionState.upsert({
        where: { seasonId },
        update: { pickedOnlyMode },
        create: { seasonId, guildId, pickedOnlyMode },
    });
    return updated.pickedOnlyMode;
}
export async function pickOrTogglePlayerInPool(opts) {
    const player = opts.playerId
        ? await prisma.cricketPlayer.findUnique({ where: { id: opts.playerId } })
        : opts.playerQuery
            ? await findPlayerByQuery(opts.playerQuery)
            : null;
    if (!player) {
        return {
            success: false,
            message: `❌ Player ${opts.playerQuery ? `\`${opts.playerQuery}\`` : ''} not found.`,
        };
    }
    if (player.auctionSet === ICON_AUCTION_SET) {
        return {
            success: false,
            message: `👑 **${player.name}** is a Franchise Icon Legend and cannot be picked into regular auction pools.`,
        };
    }
    const seasonMeta = await prisma.leagueSeason.findUnique({
        where: { id: opts.seasonId },
        select: { leagueCode: true },
    });
    const leagueCode = seasonMeta?.leagueCode || 'IPL';
    if (!isPlayerEligibleForLeague(player, leagueCode)) {
        const lg = getLeagueDefinition(leagueCode);
        return {
            success: false,
            message: `🚫 **${player.name}** (${player.country}) is not part of the **${lg.shortName}** auction pool!`,
        };
    }
    const owned = await prisma.teamRosterPlayer.findUnique({
        where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: player.id } },
        include: { team: true },
    });
    if (owned) {
        return {
            success: false,
            message: `❌ **${player.name}** already belongs to ${owned.team.emoji} **${owned.team.name}** (${owned.acquiredVia}).`,
        };
    }
    const [lot, team] = await Promise.all([
        prisma.auctionLot.upsert({
            where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: player.id } },
            update: {},
            create: {
                seasonId: opts.seasonId,
                playerId: player.id,
                auctionSet: player.auctionSet,
                basePriceLakhs: player.basePriceLakhs,
                status: 'QUEUED',
            },
        }),
        prisma.franchiseTeam.findUniqueOrThrow({ where: { id: opts.teamId } }),
    ]);
    if (lot.status === 'ACTIVE' || lot.status === 'RTM_WINDOW' || lot.status === 'SOLD') {
        return {
            success: false,
            message: `❌ **${player.name}** cannot be edited right now (lot status: \`${lot.status}\`).`,
        };
    }
    const currentTeamIds = lot.status === 'UNSOLD' ? [] : parseNominatedTeamIds(lot.nominatedByJson);
    const hasMine = currentTeamIds.includes(opts.teamId);
    const actionMode = opts.mode || 'add';
    let nextIds;
    let added;
    if (actionMode === 'remove' || (actionMode === 'toggle' && hasMine)) {
        nextIds = currentTeamIds.filter((id) => id !== opts.teamId);
        added = false;
    }
    else {
        nextIds = hasMine ? currentTeamIds : [...currentTeamIds, opts.teamId];
        added = true;
    }
    const reviveUnsold = added && lot.status === 'UNSOLD';
    await prisma.auctionLot.update({
        where: { id: lot.id },
        data: {
            nominatedByJson: JSON.stringify(nextIds),
            ...(reviveUnsold
                ? {
                    status: 'QUEUED',
                    currentBidLakhs: 0,
                    highestTeamId: null,
                    bidCount: 0,
                    endsAt: null,
                    bidHistoryJson: '[]',
                }
                : {}),
        },
    });
    const poolLabel = AUCTION_SET_LABELS[lot.auctionSet] || lot.auctionSet;
    const pickedCountInPool = await prisma.auctionLot.count({
        where: { seasonId: opts.seasonId, auctionSet: lot.auctionSet, status: 'QUEUED', nominatedByJson: { not: '[]' } },
    });
    if (added) {
        return {
            success: true,
            setKey: lot.auctionSet,
            pickedCountInPool,
            message: `🎯 ${team.emoji} **${team.code}** added **${player.name}** (${formatLakhs(player.basePriceLakhs)}) to **${poolLabel}**!` +
                ` (*${pickedCountInPool} picked in pool*` +
                (reviveUnsold ? ' • *Moved back from Unsold*' : '') +
                ')',
        };
    }
    return {
        success: true,
        setKey: lot.auctionSet,
        pickedCountInPool,
        message: nextIds.length === 0
            ? `🗑️ ${team.emoji} **${team.code}** removed **${player.name}** from **${poolLabel}** (*${pickedCountInPool} picked left*).`
            : `🗑️ ${team.emoji} **${team.code}** withdrew their pick for **${player.name}** (*still shortlisted by ${nextIds.length} other team${nextIds.length === 1 ? '' : 's'}*).`,
    };
}
export async function toggleManyPlayersInPool(opts) {
    if (opts.playerIds.length === 0)
        return { addedCount: 0, removedCount: 0 };
    const lots = await prisma.auctionLot.findMany({
        where: {
            seasonId: opts.seasonId,
            playerId: { in: opts.playerIds },
            status: { in: ['QUEUED', 'UNSOLD'] },
        },
    });
    let addedCount = 0;
    let removedCount = 0;
    for (const lot of lots) {
        const isUnsoldLot = lot.status === 'UNSOLD';
        const ids = isUnsoldLot ? [] : parseNominatedTeamIds(lot.nominatedByJson);
        const hasMine = ids.includes(opts.teamId);
        const nextIds = hasMine ? ids.filter((id) => id !== opts.teamId) : [...ids, opts.teamId];
        if (hasMine)
            removedCount++;
        else
            addedCount++;
        await prisma.auctionLot.update({
            where: { id: lot.id },
            data: {
                nominatedByJson: JSON.stringify(nextIds),
                ...(isUnsoldLot
                    ? {
                        status: 'QUEUED',
                        currentBidLakhs: 0,
                        highestTeamId: null,
                        bidCount: 0,
                        endsAt: null,
                        bidHistoryJson: '[]',
                    }
                    : {}),
            },
        });
    }
    return { addedCount, removedCount };
}
export async function clearMyPoolPicks(seasonId, teamId, setKey) {
    const lots = await prisma.auctionLot.findMany({
        where: {
            seasonId,
            ...(setKey ? { auctionSet: setKey } : {}),
            nominatedByJson: { not: '[]' },
        },
        select: { id: true, nominatedByJson: true },
    });
    let updated = 0;
    for (const l of lots) {
        const ids = parseNominatedTeamIds(l.nominatedByJson);
        if (!ids.includes(teamId))
            continue;
        const nextIds = ids.filter((id) => id !== teamId);
        await prisma.auctionLot.update({
            where: { id: l.id },
            data: { nominatedByJson: JSON.stringify(nextIds) },
        });
        updated++;
    }
    return updated;
}
export async function buildPoolShortlistBoardEmbed(seasonId) {
    const [seasonMeta, rawPickedLots, pickedOnlyMode, teams] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { leagueCode: true } }),
        prisma.auctionLot.findMany({
            where: {
                seasonId,
                status: 'QUEUED',
                nominatedByJson: { not: '[]' },
            },
            include: { player: true },
            orderBy: [{ player: { overallRating: 'desc' } }, { player: { name: 'asc' } }],
        }),
        isSeasonPickedOnlyMode(seasonId),
        prisma.franchiseTeam.findMany({ where: { seasonId }, select: { id: true, code: true, emoji: true } }),
    ]);
    const leagueCode = seasonMeta?.leagueCode || 'IPL';
    const pickedLots = rawPickedLots.filter((l) => isPlayerEligibleForLeague(l.player, leagueCode));
    const teamMap = new Map(teams.map((t) => [t.id, `${t.emoji}${t.code}`]));
    const byPool = new Map();
    for (const lot of pickedLots) {
        const teamIds = parseNominatedTeamIds(lot.nominatedByJson);
        if (teamIds.length === 0)
            continue;
        const pickers = teamIds.map((id) => teamMap.get(id) || 'Team').slice(0, 3).join(',');
        const extra = teamIds.length > 3 ? `+${teamIds.length - 3}` : '';
        const flag = formatLeagueOriginFlag(lot.player.country, leagueCode);
        const line = `• **${lot.player.name}** (${flag} ${lot.player.overallRating} • ${formatLakhs(lot.basePriceLakhs)}) [${pickers}${extra}]`;
        const list = byPool.get(lot.auctionSet) || [];
        list.push(line);
        byPool.set(lot.auctionSet, list);
    }
    const embed = new EmbedBuilder()
        .setColor('#10B981')
        .setTitle(`🎯 Manager-Picked Auction Shortlist (${pickedLots.length} Players)`)
        .setDescription(`**Auction Pool Mode:** ${pickedOnlyMode ? '🎯 **Picked Players Only** *(Unwanted players skipped!)*' : '🎲 **All Unowned Players**'}\n` +
        `Pick players via \`-pick\`, \`/auction pick\`, or the buttons below!`);
    let fieldCount = 0;
    for (const setKey of AUCTION_SET_ORDER) {
        const list = byPool.get(setKey);
        if (!list || list.length === 0)
            continue;
        const label = AUCTION_SET_LABELS[setKey] || setKey;
        let body = '';
        for (const line of list) {
            if ((body + (body ? '\n' : '') + line).length > 960) {
                body += `\n…and **${list.length - body.split('\n').length}** more`;
                break;
            }
            body += (body ? '\n' : '') + line;
        }
        embed.addFields({ name: `${label} (${list.length})`, value: body || '*Empty*' });
        fieldCount++;
        if (fieldCount >= 18)
            break;
    }
    if (fieldCount === 0) {
        embed.addFields({
            name: '📭 No Players Shortlisted Yet',
            value: 'Run **`-pick`** or **`/auction pick`** to select players you want from each pool!',
        });
    }
    embed.setFooter({ text: 'Deduplicated automatically: if 2+ teams pick the same player, they still only appear once.' });
    return embed;
}
export async function buildPoolPickerPanelPayload(seasonId, teamId, opts) {
    const [seasonMeta, team, aucState, rawLots] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { leagueCode: true } }),
        prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } }),
        prisma.auctionState.findUnique({ where: { seasonId } }),
        prisma.auctionLot.findMany({
            where: { seasonId, status: { in: ['QUEUED', 'UNSOLD'] } },
            include: { player: true },
            orderBy: [{ player: { overallRating: 'desc' } }, { player: { basePriceLakhs: 'desc' } }, { player: { name: 'asc' } }],
        }),
    ]);
    const leagueCode = seasonMeta?.leagueCode || 'IPL';
    const allLots = rawLots.filter((l) => isPlayerEligibleForLeague(l.player, leagueCode));
    const bySet = new Map();
    for (const lot of allLots) {
        if (lot.auctionSet === ICON_AUCTION_SET)
            continue;
        const list = bySet.get(lot.auctionSet) || [];
        list.push(lot);
        bySet.set(lot.auctionSet, list);
    }
    const availableSets = AUCTION_SET_ORDER.filter((k) => (bySet.get(k)?.length ?? 0) > 0);
    const resolvedOpt = opts?.setKey ? resolveAuctionSetKey(opts.setKey) || opts.setKey : null;
    const activeSet = (resolvedOpt && bySet.has(resolvedOpt) ? resolvedOpt : null) ||
        (aucState?.currentSet && bySet.has(aucState.currentSet) ? aucState.currentSet : null) ||
        availableSets[0] ||
        'MARQUEE_1';
    const poolLots = bySet.get(activeSet) || [];
    const totalPages = Math.max(1, Math.ceil(poolLots.length / MAX_POOL_PICK_PAGE_SIZE));
    const page = Math.max(0, Math.min(totalPages - 1, opts?.page ?? 0));
    const pageLots = poolLots.slice(page * MAX_POOL_PICK_PAGE_SIZE, (page + 1) * MAX_POOL_PICK_PAGE_SIZE);
    const pickedInPool = poolLots.filter((l) => l.status === 'QUEUED' && parseNominatedTeamIds(l.nominatedByJson).length > 0);
    const myPickedInPool = poolLots.filter((l) => l.status === 'QUEUED' && parseNominatedTeamIds(l.nominatedByJson).includes(teamId));
    const totalPickedGlobal = allLots.filter((l) => l.status === 'QUEUED' && parseNominatedTeamIds(l.nominatedByJson).length > 0).length;
    const pickedSummary = pickedInPool.length > 0
        ? pickedInPool
            .slice(0, 15)
            .map((l) => {
            const mine = parseNominatedTeamIds(l.nominatedByJson).includes(teamId);
            return `${mine ? '✅' : '🎯'} **${l.player.name}** (${l.player.isOverseas ? '✈️' : '🇮🇳'}${l.player.overallRating} • ${formatLakhs(l.basePriceLakhs)})`;
        })
            .join('\n') + (pickedInPool.length > 15 ? `\n*…+${pickedInPool.length - 15} more picked in this pool*` : '')
        : '*No players picked in this pool yet — pick who you want below!*';
    const poolLabel = AUCTION_SET_LABELS[activeSet] || activeSet;
    const pickedOnlyMode = aucState?.pickedOnlyMode ?? true;
    const embed = new EmbedBuilder()
        .setColor(team.colorHex)
        .setTitle(`🎟️ Pool Player Picker — ${team.emoji} ${team.code}`)
        .setDescription(`**Active Pool:** **${poolLabel}** *(Page ${page + 1}/${totalPages})*\n` +
        `**Auction Filter:** ${pickedOnlyMode ? '🎯 **Picked Players Only** *(Unwanted players skipped!)*' : '🎲 **All Pool Players**'}\n` +
        `**This Pool:** **${pickedInPool.length}** picked (**${myPickedInPool.length}** by you) out of **${poolLots.length}** unowned • **Global Shortlist:** **${totalPickedGlobal}** players\n\n` +
        `**📋 Shortlisted in ${poolLabel}:**\n${pickedSummary.slice(0, 1800)}`)
        .setFooter({ text: 'Tip: Select players in Dropdown 2 to Add / Unpick them • Fast command: -pick <player name>' });
    const components = [];
    if (availableSets.length > 0) {
        components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`aucpool:set:${seasonId}:${team.id}`)
            .setPlaceholder('📂 Switch Auction Pool')
            .addOptions(availableSets.slice(0, 25).map((k) => {
            const list = bySet.get(k) || [];
            const pickedCnt = list.filter((l) => l.status === 'QUEUED' && parseNominatedTeamIds(l.nominatedByJson).length > 0).length;
            return {
                label: (AUCTION_SET_LABELS[k] || k).slice(0, 95),
                value: k,
                default: k === activeSet,
                description: `${pickedCnt} picked / ${list.length} available`.slice(0, 95),
            };
        }))));
    }
    if (pageLots.length > 0) {
        components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`aucpool:pick:${seasonId}:${team.id}:${activeSet}:${page}`)
            .setPlaceholder(`🎯 Pick / Toggle Players in ${poolLabel.split('—')[0].trim()} (Pick multiple!)`)
            .setMinValues(1)
            .setMaxValues(Math.min(25, pageLots.length))
            .addOptions(pageLots.map((l) => {
            const isUnsoldLot = l.status === 'UNSOLD';
            const ids = isUnsoldLot ? [] : parseNominatedTeamIds(l.nominatedByJson);
            const mine = ids.includes(teamId);
            const prefix = isUnsoldLot ? '♻️ ' : mine ? '✅ ' : ids.length > 0 ? '🎯 ' : '';
            return {
                label: `${prefix}${l.player.name} (${formatLakhs(l.basePriceLakhs)})`.slice(0, 95),
                value: l.playerId,
                description: `${l.player.isOverseas ? '✈️ OS' : '🇮🇳 IND'} • ${formatPlayerRoleTag(l.player)} • OVR ${l.player.overallRating}${isUnsoldLot ? ' • UNSOLD (pick to re-add)' : ids.length > 0 ? ` • ${ids.length} pick${ids.length === 1 ? '' : 's'}` : ''}`.slice(0, 95),
            };
        }))));
    }
    const btnRow = new ActionRowBuilder();
    if (totalPages > 1) {
        btnRow.addComponents(new ButtonBuilder()
            .setCustomId(`aucpool:page:${seasonId}:${team.id}:${activeSet}:${Math.max(0, page - 1)}:prev`)
            .setLabel('◀ Prev')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page <= 0), new ButtonBuilder()
            .setCustomId(`aucpool:page:${seasonId}:${team.id}:${activeSet}:${Math.min(totalPages - 1, page + 1)}:next`)
            .setLabel('Next ▶')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page >= totalPages - 1));
    }
    btnRow.addComponents(new ButtonBuilder()
        .setCustomId(`aucpool:clear:${seasonId}:${team.id}:${activeSet}:${page}`)
        .setLabel(`Clear My ${activeSet} Picks`)
        .setEmoji('🧹')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(myPickedInPool.length === 0), new ButtonBuilder()
        .setCustomId(`aucpool:board:${seasonId}`)
        .setLabel('Shortlist Board')
        .setEmoji('📋')
        .setStyle(ButtonStyle.Primary), new ButtonBuilder()
        .setCustomId(`aucpool:refresh:${seasonId}:${team.id}:${activeSet}:${page}`)
        .setLabel('Refresh')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Secondary));
    components.push(btnRow);
    return { embeds: [embed], components };
}
