import { EmbedBuilder } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { ICON_AUCTION_SET, ICON_PICK_FEE_LAKHS, PRISMA_INTERACTIVE_TX_OPTS, computeMaxSafeSpendLakhs } from '../config/constants.js';
import { IPL_FRANCHISES, resolveTeamCode } from '../config/teams.js';
import { ICON_DEFINITION_BY_SLUG, ICON_LIST_BY_TEAM, } from '../data/playersIcons.js';
import { formatLakhs, formatPlayerRoleTag } from '../utils/formatters.js';
import { ensurePlayerCatalogSeeded } from './playerService.js';
import { resolveAuthorizedTeam } from './squadService.js';
export function getTeamIconOptions(teamCode) {
    const norm = resolveTeamCode(teamCode) || teamCode.trim().toUpperCase();
    return ICON_LIST_BY_TEAM.get(norm) || [];
}
export async function pickFranchiseIcon(opts) {
    await ensurePlayerCatalogSeeded();
    const season = await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } });
    if (!season)
        return { success: false, message: '❌ Active season not found.' };
    if (!season.iconPicksEnabled) {
        return {
            success: false,
            message: '❌ Franchise Icon Picks are currently disabled! Commissioner can enable them with `/icon toggle enabled:true`.',
        };
    }
    if (season.retentionLocked && !opts.isAdmin) {
        return { success: false, message: '🔒 Icon & Retention window is already locked for this season!' };
    }
    const { team, error } = await resolveAuthorizedTeam(opts.seasonId, opts.actorUserId, opts.isAdmin, opts.teamOverride, opts.memberRoleIds || [], 'RETENTIONS');
    if (!team) {
        return { success: false, message: error || '❌ You must manage a franchise to pick an Icon Legend.' };
    }
    const options = getTeamIconOptions(team.code);
    if (options.length === 0) {
        return { success: false, message: `❌ No Icon Legend list configured for **${team.code}**.` };
    }
    const q = opts.playerQuery.trim().toLowerCase();
    const matched = options.find((d) => d.player.name.toLowerCase() === q) ||
        options.find((d) => d.player.name.toLowerCase().includes(q));
    if (!matched) {
        const validNames = options.map((d) => `**${d.player.name}**`).join(', ');
        return {
            success: false,
            message: `❌ \`${opts.playerQuery}\` is not on ${team.emoji} **${team.name}**'s curated Icon Legend list!\n` +
                `Eligible ${team.code} Legends (91–92 OVR): ${validNames}\n` +
                `Use \`/icon list team:${team.code}\` to inspect their full stats.`,
        };
    }
    const dbPlayer = await prisma.cricketPlayer.findUnique({
        where: { slug: matched.player.slug },
    });
    if (!dbPlayer || dbPlayer.auctionSet !== ICON_AUCTION_SET) {
        return { success: false, message: `❌ Icon player **${matched.player.name}** is missing from player catalog.` };
    }
    return await prisma.$transaction(async (tx) => {
        const currentRoster = await tx.teamRosterPlayer.findMany({
            where: { teamId: team.id },
            include: { player: true },
        });
        const existingIcon = currentRoster.find((r) => r.acquiredVia === 'ICON');
        if (existingIcon) {
            return {
                success: false,
                message: `❌ ${team.emoji} **${team.name}** already drafted Icon Legend **${existingIcon.player.name}** (OVR ${existingIcon.player.overallRating})!\n` +
                    `Use \`/icon release\` first if you want to swap before the lock deadline.`,
            };
        }
        const ownedElsewhere = await tx.teamRosterPlayer.findUnique({
            where: { seasonId_playerId: { seasonId: season.id, playerId: dbPlayer.id } },
            include: { team: true },
        });
        if (ownedElsewhere) {
            return {
                success: false,
                message: `❌ **${dbPlayer.name}** is already claimed by ${ownedElsewhere.team.emoji} **${ownedElsewhere.team.code}**.`,
            };
        }
        if (currentRoster.length >= season.maxSquadSize) {
            return { success: false, message: `❌ ${team.code} squad is already at max size (${season.maxSquadSize}).` };
        }
        const overseasNow = currentRoster.filter((r) => r.player.isOverseas).length;
        if (dbPlayer.isOverseas && overseasNow >= season.maxOverseasSquad) {
            return {
                success: false,
                message: `❌ Overseas limit reached (**${overseasNow}/${season.maxOverseasSquad}**). Pick an Indian Icon Legend instead!`,
            };
        }
        const freshTeam = await tx.franchiseTeam.findUniqueOrThrow({ where: { id: team.id } });
        const guard = computeMaxSafeSpendLakhs({
            totalPurseLakhs: freshTeam.totalPurseLakhs,
            spentLakhs: freshTeam.spentLakhs,
            currentSquadCount: currentRoster.length,
            minSquadSize: season.minSquadSize,
        });
        if (ICON_PICK_FEE_LAKHS > guard.maxSafeSpendLakhs) {
            return {
                success: false,
                message: `❌ Insufficient purse for Icon fee (**${formatLakhs(ICON_PICK_FEE_LAKHS)}**). Safe spend: **${formatLakhs(guard.maxSafeSpendLakhs)}**.`,
            };
        }
        await tx.teamRosterPlayer.create({
            data: {
                seasonId: season.id,
                teamId: team.id,
                playerId: dbPlayer.id,
                acquiredVia: 'ICON',
                priceLakhs: ICON_PICK_FEE_LAKHS,
            },
        });
        await tx.auctionLot.deleteMany({
            where: {
                seasonId: season.id,
                playerId: dbPlayer.id,
                status: { in: ['QUEUED', 'UNSOLD'] },
            },
        });
        if (ICON_PICK_FEE_LAKHS > 0) {
            await tx.franchiseTeam.update({
                where: { id: team.id },
                data: { spentLakhs: { increment: ICON_PICK_FEE_LAKHS } },
            });
        }
        const remainingPurseLakhs = freshTeam.totalPurseLakhs - (freshTeam.spentLakhs + ICON_PICK_FEE_LAKHS);
        return {
            success: true,
            message: `👑 ${team.emoji} **${team.name}** drafted Franchise Icon **${dbPlayer.name}** ` +
                `(${dbPlayer.isOverseas ? `✈️ ${dbPlayer.country}` : '🇮🇳 India'} • ${formatPlayerRoleTag(dbPlayer)} • OVR **${dbPlayer.overallRating}/100**)!` +
                `\n📜 *${matched.eraNote}* • 💰 **Fee:** ${ICON_PICK_FEE_LAKHS === 0 ? 'Free Franchise Icon (₹0)' : formatLakhs(ICON_PICK_FEE_LAKHS)} • **Purse Left:** **${formatLakhs(remainingPurseLakhs)}**`,
            trackerPayload: {
                player: dbPlayer,
                team: {
                    code: team.code,
                    name: team.name,
                    emoji: team.emoji,
                    colorHex: team.colorHex,
                },
                priceLakhs: ICON_PICK_FEE_LAKHS,
                eraNote: matched.eraNote,
                remainingPurseLakhs,
            },
        };
    }, PRISMA_INTERACTIVE_TX_OPTS);
}
export async function releaseFranchiseIcon(opts) {
    const season = await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } });
    if (!season)
        return { success: false, message: '❌ Active season not found.' };
    if (season.retentionLocked && !opts.isAdmin) {
        return { success: false, message: '🔒 Icon & Retention window is locked!' };
    }
    const { team, error } = await resolveAuthorizedTeam(opts.seasonId, opts.actorUserId, opts.isAdmin, opts.teamOverride, opts.memberRoleIds || [], 'RETENTIONS');
    if (!team) {
        return { success: false, message: error || '❌ You must manage a franchise to release your Icon Legend.' };
    }
    const existingIcon = team.roster.find((r) => r.acquiredVia === 'ICON');
    if (!existingIcon) {
        return {
            success: false,
            message: `ℹ️ ${team.emoji} **${team.name}** has not drafted a Franchise Icon yet. Use \`/icon list team:${team.code}\`.`,
        };
    }
    await prisma.$transaction(async (tx) => {
        await tx.teamRosterPlayer.delete({ where: { id: existingIcon.id } });
        if (existingIcon.priceLakhs > 0) {
            await tx.franchiseTeam.update({
                where: { id: team.id },
                data: { spentLakhs: { decrement: existingIcon.priceLakhs } },
            });
        }
    }, PRISMA_INTERACTIVE_TX_OPTS);
    return {
        success: true,
        teamCode: team.code,
        playerName: existingIcon.player.name,
        message: `🗑️ Released **${existingIcon.player.name}** from ${team.emoji} **${team.name}**'s Icon slot. You can now pick another Icon via \`/icon pick\`.`,
    };
}
export async function buildIconListEmbed(seasonId, teamCodeInput) {
    await ensurePlayerCatalogSeeded();
    const [season, iconRows] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.teamRosterPlayer.findMany({
            where: { seasonId, acquiredVia: 'ICON' },
            include: { player: true, team: true },
        }),
    ]);
    const pickedByTeamCode = new Map(iconRows.map((r) => [r.team.code, r.player]));
    const statusTag = season?.iconPicksEnabled ? '🟢 OPEN (1 Icon per Franchise • Equal 91–92 OVR)' : '🔴 PAUSED (/icon toggle)';
    if (teamCodeInput) {
        const code = resolveTeamCode(teamCodeInput) || teamCodeInput.trim().toUpperCase();
        const franchise = IPL_FRANCHISES.find((f) => f.code === code);
        const list = getTeamIconOptions(code);
        if (!franchise || list.length === 0) {
            return new EmbedBuilder()
                .setColor('#EF4444')
                .setTitle('❌ Franchise Not Found')
                .setDescription(`Unknown IPL team \`${teamCodeInput}\`.`);
        }
        const picked = pickedByTeamCode.get(code);
        const blocks = list.map((def, i) => {
            const p = def.player;
            const isPicked = picked?.slug === p.slug;
            const coreStats = p.primaryRole === 'WICKETKEEPER'
                ? `BAT **${p.battingOvr}** | WK **${p.keepingOvr}** | FLD **${p.fieldingOvr}** | TMP **${p.temperament}**`
                : p.primaryRole === 'BOWLER'
                    ? `BWL **${p.bowlingOvr}** (${p.bowlingCategory === 'SPIN' ? `Turn ${p.spinTurn}/Ctrl ${p.spinControl}` : `Spd ${p.paceSpeed}/Dth ${p.paceDeath}`}) | FLD **${p.fieldingOvr}** | TMP **${p.temperament}**`
                    : p.primaryRole === 'ALL_ROUNDER'
                        ? `BAT **${p.battingOvr}** | BWL **${p.bowlingOvr}** | FLD **${p.fieldingOvr}** | TMP **${p.temperament}**`
                        : `BAT **${p.battingOvr}** (Pace ${p.batVsPace}/Spin ${p.batVsSpin}/Pwr ${p.batPower}) | FLD **${p.fieldingOvr}** | TMP **${p.temperament}**`;
            return (`**${i + 1}. ${p.name}** ${isPicked ? '✅ **[PICKED]**' : ''} (${p.isOverseas ? `✈️ ${p.country}` : '🇮🇳 India'} • ${formatPlayerRoleTag(p)})\n` +
                `┗ **OVR ${p.overallRating}/100** • ${coreStats}\n` +
                `┗ *${def.eraNote}${def.exclusiveNote ? ` • ${def.exclusiveNote}` : ''}*`);
        });
        return new EmbedBuilder()
            .setColor(franchise.colorHex)
            .setTitle(`👑 ${franchise.emoji} ${franchise.name} — Icon Legend List`)
            .setDescription(`**Icon Window:** ${statusTag}\n` +
            `**Fee:** ${ICON_PICK_FEE_LAKHS === 0 ? '₹0 Free Franchise Icon (does NOT use 5 retention slots!)' : formatLakhs(ICON_PICK_FEE_LAKHS)}\n` +
            `**Draft Status:** ${picked ? `✅ Drafted **${picked.name}** (OVR ${picked.overallRating})` : '⏳ Not picked yet'}\n\n` +
            blocks.join('\n\n'))
            .setFooter({ text: `Draft one with /icon pick player:<name> • Inspect card with /player view <name>` });
    }
    const embed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle(`👑 CricVerse Franchise Icon Lists (${IPL_FRANCHISES.length} Franchises • 91–92 OVR)`)
        .setDescription(`**Status:** ${statusTag}\n` +
        `Every franchise can draft **1 Legend** from its career history (*all 48 Icons excluded from regular auction pools*).\n` +
        `Run \`/icon list team:<code>\` for detailed 0–100 ratings or \`/icon pick player:<name>\` to lock yours in!`);
    for (const f of IPL_FRANCHISES) {
        const defs = getTeamIconOptions(f.code);
        const picked = pickedByTeamCode.get(f.code);
        const val = defs
            .map((d) => {
            const p = d.player;
            const flag = p.isOverseas ? '✈️' : '🇮🇳';
            const mark = picked?.slug === p.slug ? ' ✅' : '';
            return `${flag} **${p.name}**${mark} (${p.overallRating})`;
        })
            .join('\n');
        embed.addFields({
            name: `${f.emoji} ${f.code}${picked ? ` → 👑 ${picked.name}` : ''}`,
            value: val || '*None*',
            inline: true,
        });
    }
    embed.setFooter({ text: 'All 48 Franchise Icons balanced between 91–92 OVR • View board: /icon board' });
    return embed;
}
export async function buildIconBoardEmbed(seasonId) {
    const [season, teams, iconRows] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.franchiseTeam.findMany({ where: { seasonId }, orderBy: { code: 'asc' } }),
        prisma.teamRosterPlayer.findMany({
            where: { seasonId, acquiredVia: 'ICON' },
            include: { player: true },
        }),
    ]);
    const byTeamId = new Map(iconRows.map((r) => [r.teamId, r]));
    const lines = teams.map((t) => {
        const picked = byTeamId.get(t.id);
        if (!picked) {
            return `${t.emoji} **${t.code}:** *Not drafted yet* (\`/icon list team:${t.code}\`)`;
        }
        const def = ICON_DEFINITION_BY_SLUG.get(picked.player.slug);
        return (`${t.emoji} **${t.code}:** 👑 **${picked.player.name}** ` +
            `(${picked.player.isOverseas ? '✈️' : '🇮🇳'} ${formatPlayerRoleTag(picked.player)} • OVR **${picked.player.overallRating}**)` +
            (def ? ` — *${def.eraNote}*` : ''));
    });
    return new EmbedBuilder()
        .setColor('#A855F7')
        .setTitle(`👑 Franchise Icon Draft Board (${iconRows.length}/${teams.length} Claimed)`)
        .setDescription(`**Season:** ${season?.name || 'Season 1'} • **Icon Window:** ${season?.iconPicksEnabled ? '🟢 Enabled' : '🔴 Disabled'}\n\n` +
        lines.join('\n'))
        .setFooter({ text: 'Use /icon pick <player> to draft or /icon release to swap before lock.' });
}
