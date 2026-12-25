import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, PermissionFlagsBits, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { LEAGUE_CATALOG, getLeagueDefinition, getLeagueForTeamCode, resolveLeagueCode, resolveTeamCode, } from '../config/teams.js';
import { invalidateAuctionHallCache } from '../utils/discordHelpers.js';
import { logger } from '../utils/logger.js';
import { getOrCreateActiveSeason, getOrCreateGuildConfig, startNewSeason } from './seasonService.js';
import { ensureAdvisorRole, ensureAuctionBidderRole, ensureAuctioneerRole, findServerOnboardingRoles, parseCoManagers, } from './registrationService.js';
const unlockMutexLocks = new Set();
export function getEffectiveSeasonChannels(config, season) {
    return {
        registrationChannelId: season?.registrationChannelId || config.registrationChannelId || null,
        auctionChannelId: season?.auctionChannelId || config.auctionChannelId || null,
        auctionLogChannelId: season?.auctionLogChannelId || config.auctionLogChannelId || null,
        tradeChannelId: season?.tradeChannelId || config.tradeChannelId || null,
        calendarChannelId: season?.calendarChannelId || config.calendarChannelId || null,
        matchChannelId: season?.matchChannelId || config.matchChannelId || null,
        standingsChannelId: season?.standingsChannelId || config.standingsChannelId || null,
    };
}
export async function getLeagueUnlockOverview(guildId) {
    const { config } = await getOrCreateActiveSeason(guildId);
    const allSeasons = await prisma.leagueSeason.findMany({
        where: { guildId },
        orderBy: [{ seasonNumber: 'desc' }, { createdAt: 'desc' }],
    });
    const latestByLeague = new Map();
    for (const s of allSeasons) {
        const code = (s.leagueCode || 'IPL').toUpperCase();
        if (!latestByLeague.has(code))
            latestByLeague.set(code, s);
    }
    const seasonIds = Array.from(latestByLeague.values()).map((s) => s.id);
    const allTeams = seasonIds.length > 0
        ? await prisma.franchiseTeam.findMany({
            where: { seasonId: { in: seasonIds } },
            orderBy: { code: 'asc' },
        })
        : [];
    const teamsBySeason = new Map();
    for (const t of allTeams) {
        const arr = teamsBySeason.get(t.seasonId) || [];
        arr.push(t);
        teamsBySeason.set(t.seasonId, arr);
    }
    const leagues = LEAGUE_CATALOG.map((def) => {
        const s = latestByLeague.get(def.code) || null;
        const teams = s ? teamsBySeason.get(s.id) || [] : [];
        const filledCount = teams.filter((t) => Boolean(t.managerId)).length;
        const openTeams = teams.filter((t) => !t.managerId);
        return {
            def,
            unlocked: Boolean(s),
            season: s,
            teams,
            filledCount,
            totalCount: s ? teams.length : def.teams.length,
            openTeams,
        };
    });
    const currentlyFillingLeague = leagues.find((l) => l.unlocked && l.openTeams.length > 0) || null;
    return { config, leagues, currentlyFillingLeague };
}
export async function getAllOpenTeamsAcrossUnlockedLeagues(guildId) {
    const { leagues } = await getLeagueUnlockOverview(guildId);
    const out = [];
    for (const entry of leagues) {
        if (!entry.unlocked || !entry.season)
            continue;
        for (const t of entry.openTeams) {
            out.push({ team: t, season: entry.season, league: entry.def });
        }
    }
    return out;
}
/**
 * Context-aware season resolver across all unlocked leagues:
 * 1) Explicit league code (`SA20`, `BBL`, etc.)
 * 2) Explicit team code (`SEC`, `SCO`, `MI`, etc.) -> that team's league season
 * 3) Current Discord channel (Team War Room/Stadium OR League Hub/Auction/Arena)
 * 4) Caller's managed/co-managed team when `preferUserTeam` is true
 * 5) Guild default `activeSeasonId`
 */
export async function resolveLeagueSeasonForContext(opts) {
    const { config, season: defaultSeason } = await getOrCreateActiveSeason(opts.guildId);
    if (opts.teamOrLeagueInput?.trim()) {
        const raw = opts.teamOrLeagueInput.trim();
        const lCode = resolveLeagueCode(raw);
        if (lCode) {
            const lSeason = await prisma.leagueSeason.findFirst({
                where: { guildId: opts.guildId, leagueCode: lCode },
                orderBy: [{ seasonNumber: 'desc' }, { createdAt: 'desc' }],
            });
            if (lSeason) {
                return {
                    config,
                    season: lSeason,
                    channels: getEffectiveSeasonChannels(config, lSeason),
                };
            }
        }
        const tCode = resolveTeamCode(raw);
        if (tCode) {
            const lDef = getLeagueForTeamCode(tCode);
            const tSeason = await prisma.leagueSeason.findFirst({
                where: { guildId: opts.guildId, leagueCode: lDef.code },
                orderBy: [{ seasonNumber: 'desc' }, { createdAt: 'desc' }],
            });
            if (tSeason) {
                return {
                    config,
                    season: tSeason,
                    channels: getEffectiveSeasonChannels(config, tSeason),
                };
            }
        }
    }
    if (opts.channelId) {
        const roomTeam = await prisma.franchiseTeam.findFirst({
            where: {
                guildId: opts.guildId,
                OR: [{ officeChannelId: opts.channelId }, { stadiumChannelId: opts.channelId }],
            },
            orderBy: { createdAt: 'desc' },
        });
        if (roomTeam) {
            const teamSeason = await prisma.leagueSeason.findUnique({ where: { id: roomTeam.seasonId } });
            if (teamSeason) {
                return {
                    config,
                    season: teamSeason,
                    channels: getEffectiveSeasonChannels(config, teamSeason),
                };
            }
        }
        const chSeason = await prisma.leagueSeason.findFirst({
            where: {
                guildId: opts.guildId,
                OR: [
                    { auctionChannelId: opts.channelId },
                    { auctionLogChannelId: opts.channelId },
                    { matchChannelId: opts.channelId },
                    { standingsChannelId: opts.channelId },
                    { calendarChannelId: opts.channelId },
                    { tradeChannelId: opts.channelId },
                    { registrationChannelId: opts.channelId },
                ],
            },
            orderBy: { createdAt: 'desc' },
        });
        if (chSeason) {
            return {
                config,
                season: chSeason,
                channels: getEffectiveSeasonChannels(config, chSeason),
            };
        }
    }
    if (opts.preferUserTeam && opts.userId) {
        // Check default active season first, then any other unlocked season this user manages
        const allTeams = await prisma.franchiseTeam.findMany({
            where: { guildId: opts.guildId },
            orderBy: [{ createdAt: 'desc' }],
        });
        const roleSet = new Set(opts.memberRoleIds || []);
        const directMatches = allTeams.filter((t) => t.managerId === opts.userId ||
            t.assistantId === opts.userId ||
            parseCoManagers(t).some((c) => c.userId === opts.userId) ||
            (t.roleId && roleSet.has(t.roleId)));
        const chosen = directMatches.find((t) => t.seasonId === defaultSeason.id) || directMatches[0] || null;
        if (chosen) {
            const chosenSeason = await prisma.leagueSeason.findUnique({ where: { id: chosen.seasonId } });
            if (chosenSeason) {
                return {
                    config,
                    season: chosenSeason,
                    channels: getEffectiveSeasonChannels(config, chosenSeason),
                };
            }
        }
    }
    return {
        config,
        season: defaultSeason,
        channels: getEffectiveSeasonChannels(config, defaultSeason),
    };
}
export async function provisionLeagueDiscordSpace(guild, client, season) {
    const league = getLeagueDefinition(season.leagueCode);
    const cfg = await getOrCreateGuildConfig(guild.id, guild.name);
    const botId = client.user?.id || guild.members.me?.id || '';
    await Promise.all([guild.roles.fetch().catch(() => null), guild.channels.fetch().catch(() => null)]);
    const [advisorRoleId, bidderRoleId, auctioneerRoleId, { unverifiedRole }] = await Promise.all([
        ensureAdvisorRole(guild, guild.id),
        ensureAuctionBidderRole(guild, guild.id),
        ensureAuctioneerRole(guild, guild.id),
        findServerOnboardingRoles(guild),
    ]);
    const slug = league.code.toLowerCase();
    const catName = `${league.emoji} ${league.shortName.toUpperCase()} • SEASON ${season.seasonNumber}`;
    let mainCat = (season.categoryId
        ? guild.channels.cache.get(season.categoryId)
        : guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory &&
            c.name.toLowerCase().includes(league.shortName.toLowerCase()) &&
            !c.name.toLowerCase().includes('war room')));
    if (!mainCat) {
        mainCat = await guild.channels.create({
            name: catName,
            type: ChannelType.GuildCategory,
            permissionOverwrites: unverifiedRole
                ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }]
                : undefined,
        });
    }
    const ensureCh = async (opts) => {
        let ch = (opts.existingId ? guild.channels.cache.get(opts.existingId) : undefined);
        if (!ch) {
            ch = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.toLowerCase().includes(opts.slugMatch));
        }
        if (!ch) {
            ch = await guild.channels.create({
                name: opts.name,
                type: ChannelType.GuildText,
                parent: opts.parentId,
                topic: opts.topic,
                permissionOverwrites: opts.overwrites,
            });
        }
        else {
            if (opts.overwrites)
                await ch.permissionOverwrites.set(opts.overwrites).catch(() => { });
        }
        return ch;
    };
    const staffRoles = guild.roles.cache.filter((r) => r.id === cfg.staffRoleId ||
        ['head admin', 'admin', 'moderator', 'tournament mod'].some((k) => r.name.toLowerCase().includes(k)));
    const hubCh = await ensureCh({
        existingId: season.standingsChannelId,
        name: `『📋』${slug}-hub`,
        slugMatch: `${slug}-hub`,
        parentId: mainCat.id,
        topic: `${league.emoji} ${league.name} Standings, Fixtures Calendar & Player Trades (/standings league:${league.code}, /trade)`,
    });
    const auctionOverwrites = [
        {
            id: guild.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
            deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.UseApplicationCommands],
        },
        ...(unverifiedRole
            ? [
                {
                    id: unverifiedRole.id,
                    deny: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.UseApplicationCommands,
                    ],
                },
            ]
            : []),
        ...(botId
            ? [
                {
                    id: botId,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ManageMessages,
                        PermissionFlagsBits.EmbedLinks,
                        PermissionFlagsBits.AttachFiles,
                    ],
                },
            ]
            : []),
        ...(bidderRoleId
            ? [
                {
                    id: bidderRoleId,
                    allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
                    deny: [PermissionFlagsBits.UseApplicationCommands],
                },
            ]
            : []),
        ...(auctioneerRoleId
            ? [
                {
                    id: auctioneerRoleId,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ReadMessageHistory,
                        PermissionFlagsBits.UseApplicationCommands,
                    ],
                },
            ]
            : []),
        ...staffRoles.map((r) => ({
            id: r.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
            deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.UseApplicationCommands],
        })),
    ];
    const auctionCh = await ensureCh({
        existingId: season.auctionChannelId,
        name: `『🔨』${slug}-auction`,
        slugMatch: `${slug}-auction`,
        parentId: mainCat.id,
        topic: `Live ${league.name} Mega Auction Hall! Type price bids cleanly (2, 4.5, 50l) — Auctioneer/Admin controls gavel.`,
        overwrites: auctionOverwrites,
    });
    const arenaCh = await ensureCh({
        existingId: season.matchChannelId,
        name: `『🏟️』${slug}-arena`,
        slugMatch: `${slug}-arena`,
        parentId: mainCat.id,
        topic: `${league.emoji} ${league.name} Live Ball-by-Ball Match Broadcasts, Scorecards & Friendlies!`,
    });
    if (unverifiedRole) {
        await Promise.all([
            hubCh.permissionOverwrites.edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false }).catch(() => { }),
            arenaCh.permissionOverwrites.edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false }).catch(() => { }),
        ]);
    }
    // War Rooms Category for this league
    const wrCatName = `🔒 ${league.shortName.toUpperCase()} WAR ROOMS`;
    let wrCat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === wrCatName.toLowerCase());
    if (!wrCat) {
        wrCat = await guild.channels.create({
            name: wrCatName,
            type: ChannelType.GuildCategory,
            permissionOverwrites: [
                { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
                ...(unverifiedRole ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel] }] : []),
                ...(botId
                    ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles] }]
                    : []),
            ],
        });
    }
    const teams = await prisma.franchiseTeam.findMany({
        where: { seasonId: season.id },
        orderBy: { code: 'asc' },
    });
    let warRoomsCount = 0;
    for (const team of teams) {
        let teamRole = team.roleId ? guild.roles.cache.get(team.roleId) : undefined;
        if (!teamRole) {
            teamRole =
                guild.roles.cache.find((r) => r.name.toLowerCase().includes(team.name.toLowerCase())) ||
                    (await guild.roles
                        .create({
                        name: `${team.emoji} ${team.name}`,
                        color: team.colorHex,
                        hoist: false,
                        mentionable: true,
                        reason: `CricVerse ${league.shortName} Franchise Role (${team.code})`,
                    })
                        .catch(() => null)) ||
                    undefined;
        }
        const wrOverwrites = [
            { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
            ...(unverifiedRole ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel] }] : []),
            ...(teamRole
                ? [
                    {
                        id: teamRole.id,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ReadMessageHistory,
                            PermissionFlagsBits.EmbedLinks,
                            PermissionFlagsBits.AttachFiles,
                            PermissionFlagsBits.UseApplicationCommands,
                        ],
                    },
                ]
                : []),
            ...(advisorRoleId
                ? [
                    {
                        id: advisorRoleId,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ReadMessageHistory,
                            PermissionFlagsBits.EmbedLinks,
                            PermissionFlagsBits.AttachFiles,
                            PermissionFlagsBits.UseApplicationCommands,
                        ],
                    },
                ]
                : []),
            ...(botId
                ? [
                    {
                        id: botId,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ManageMessages,
                            PermissionFlagsBits.EmbedLinks,
                            PermissionFlagsBits.AttachFiles,
                        ],
                    },
                ]
                : []),
        ];
        const wrSlug = `${team.code.toLowerCase()}-war-room`;
        let wrCh = (team.officeChannelId ? guild.channels.cache.get(team.officeChannelId) : undefined);
        if (!wrCh) {
            wrCh = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.toLowerCase().includes(wrSlug));
        }
        if (!wrCh) {
            wrCh = await guild.channels.create({
                name: `${team.emoji}┆${wrSlug}`,
                type: ChannelType.GuildText,
                parent: wrCat.id,
                topic: `🔒 PRIVATE ${team.name} (${league.shortName}) War Room — Confidential Lineups, Tactics & Auction Plans.`,
                permissionOverwrites: wrOverwrites,
            });
            await wrCh
                .send({
                embeds: [
                    new EmbedBuilder()
                        .setColor(team.colorHex)
                        .setTitle(`🔒 ${team.emoji} ${team.name} (${league.shortName}) — War Room`)
                        .setDescription(`Welcome to your private **${league.name}** tactical headquarters!\n` +
                        `• **Draft Squad:** \`/pools\` & <#${auctionCh.id}>\n` +
                        `• **XI & Batting Order:** \`/lineup builder\` • **Tactics:** \`/tactics\` • **AI Help:** \`/analyzer squad\`\n` +
                        `• **Rules:** Max **${league.maxXiOverseas} Overseas** in XI (+1 Impact Sub) • Local Country: ${league.homeFlag} **${league.homeCountry}**`),
                ],
            })
                .catch(() => { });
        }
        else {
            await wrCh.permissionOverwrites.set(wrOverwrites).catch(() => { });
        }
        warRoomsCount++;
        await prisma.franchiseTeam.update({
            where: { id: team.id },
            data: {
                roleId: teamRole?.id || team.roleId,
                officeChannelId: wrCh.id,
                stadiumChannelId: arenaCh.id,
            },
        });
    }
    await prisma.leagueSeason.update({
        where: { id: season.id },
        data: {
            categoryId: mainCat.id,
            registrationChannelId: cfg.registrationChannelId,
            auctionChannelId: auctionCh.id,
            auctionLogChannelId: hubCh.id,
            tradeChannelId: hubCh.id,
            calendarChannelId: hubCh.id,
            standingsChannelId: hubCh.id,
            matchChannelId: arenaCh.id,
        },
    });
    invalidateAuctionHallCache(guild.id, auctionCh.id);
    return {
        categoryId: mainCat.id,
        hubChannelId: hubCh.id,
        auctionChannelId: auctionCh.id,
        arenaChannelId: arenaCh.id,
        warRoomsCount,
    };
}
export async function syncRegistrationBoardForGuild(guild, guildId) {
    const { config, leagues } = await getLeagueUnlockOverview(guildId);
    if (!config.registrationChannelId)
        return;
    const ch = (await guild.channels.fetch(config.registrationChannelId).catch(() => null));
    if (!ch || !ch.isTextBased())
        return;
    const openList = leagues.filter((l) => l.unlocked && l.openTeams.length > 0);
    const fullUnlocked = leagues.filter((l) => l.unlocked && l.openTeams.length === 0);
    const lockedQueue = leagues.filter((l) => !l.unlocked);
    const lines = [];
    if (openList.length > 0) {
        lines.push('**🟢 CURRENTLY OPEN FOR MANAGERS (Filling Now):**');
        for (const l of openList) {
            const openTags = l.openTeams.map((t) => `${t.emoji} **${t.code}** (${t.name})`).join('\n');
            lines.push(`${l.def.emoji} **${l.def.name}** (*${l.openTeams.length}/${l.totalCount} open* • ${l.def.homeFlag} Home Country: **${l.def.homeCountry}**):\n${openTags}`);
        }
    }
    else {
        lines.push('✅ **All Unlocked Leagues Are Currently 100% Filled!**');
    }
    if (fullUnlocked.length > 0) {
        lines.push('');
        lines.push('**🏆 Active / Full Leagues:**');
        for (const l of fullUnlocked) {
            lines.push(`• ${l.def.emoji} **${l.def.shortName}**: **${l.filledCount}/${l.totalCount} Full** (\`${l.season?.status || 'ACTIVE'}\`)`);
        }
    }
    if (lockedQueue.length > 0) {
        lines.push('');
        lines.push(`**🔒 Auto-Unlock League Queue (1 unlocks as the current league fills):**\n` +
            lockedQueue.map((l, i) => `${i === 0 ? '⏭️ **NEXT:** ' : '🔒 '}${l.def.emoji} **${l.def.name}** (${l.def.teams.length} teams)`).join('\n'));
    }
    const embed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle('📢 CRICVERSE FRANCHISE REGISTRATION | MULTI-LEAGUE')
        .setDescription(lines.join('\n').slice(0, 4000))
        .setFooter({ text: 'Only 1 new league opens at a time — once filled, the next world T20 league unlocks automatically!' });
    const regRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId('reg:open_select')
        .setLabel('Apply as Team Manager')
        .setEmoji('📝')
        .setStyle(ButtonStyle.Success)
        .setDisabled(openList.length === 0));
    const botId = guild.members.me?.id || '';
    const msgs = await ch.messages.fetch({ limit: 15 }).catch(() => null);
    const existingSelf = botId && msgs ? msgs.find((m) => m.author.id === botId) : null;
    if (existingSelf) {
        await existingSelf.edit({ embeds: [embed], components: [regRow] }).catch(() => { });
    }
    else {
        await ch.send({ embeds: [embed], components: [regRow] }).catch(() => { });
    }
}
export async function checkAndAutoUnlockNextLeague(opts) {
    if (unlockMutexLocks.has(opts.guildId)) {
        return { unlocked: false, reason: 'Unlock already in progress' };
    }
    unlockMutexLocks.add(opts.guildId);
    try {
        const overview = await getLeagueUnlockOverview(opts.guildId);
        if (!opts.forceLeagueCode && !overview.config.autoUnlockLeagues) {
            return { unlocked: false, reason: 'Auto-unlock is disabled' };
        }
        if (!opts.forceLeagueCode && overview.currentlyFillingLeague) {
            return {
                unlocked: false,
                reason: `${overview.currentlyFillingLeague.def.shortName} still has ${overview.currentlyFillingLeague.openTeams.length} open slot(s)`,
            };
        }
        const nextTarget = opts.forceLeagueCode
            ? overview.leagues.find((l) => l.def.code === opts.forceLeagueCode)
            : overview.leagues.find((l) => !l.unlocked);
        if (!nextTarget || nextTarget.unlocked) {
            return { unlocked: false, reason: nextTarget ? `${nextTarget.def.shortName} is already unlocked` : 'All world leagues unlocked!' };
        }
        const { season } = await startNewSeason(opts.guildId, {
            leagueCode: nextTarget.def.code,
            auctionType: 'MEGA',
            purseLakhs: nextTarget.def.defaultPurseLakhs,
            maxRetentions: 0,
            iconPicksEnabled: false,
            rtmEnabled: false,
            setAsActive: false,
        });
        let provisionedMsg = '';
        if (opts.guild && opts.client) {
            const prov = await provisionLeagueDiscordSpace(opts.guild, opts.client, season).catch((err) => {
                logger.warn({ err, guildId: opts.guildId, league: nextTarget.def.code }, 'Failed provisioning unlocked league channels');
                return null;
            });
            await syncRegistrationBoardForGuild(opts.guild, opts.guildId).catch(() => { });
            if (prov) {
                provisionedMsg =
                    `\n• **Auction Floor:** <#${prov.auctionChannelId}> • **Hub:** <#${prov.hubChannelId}> • **Arena:** <#${prov.arenaChannelId}> (${prov.warRoomsCount} private War Rooms)`;
            }
            if (opts.announce !== false && overview.config.announcementChannelId) {
                const annCh = await opts.client.channels.fetch(overview.config.announcementChannelId).catch(() => null);
                if (annCh && 'send' in annCh) {
                    const teamList = nextTarget.def.teams.map((t) => `${t.emoji} **${t.code}** — ${t.name}`).join('\n');
                    const unlockEmbed = new EmbedBuilder()
                        .setColor(nextTarget.def.colorHex)
                        .setTitle(`🔓 NEW LEAGUE UNLOCKED: ${nextTarget.def.emoji} ${nextTarget.def.name}!`)
                        .setDescription(`The previous league is **100% full**, so **${nextTarget.def.name} (${nextTarget.def.teams.length} Teams)** just unlocked automatically!\n` +
                        `• **Home Country:** ${nextTarget.def.homeFlag} **${nextTarget.def.homeCountry}** *(Max ${nextTarget.def.maxXiOverseas} Overseas in XI + 1 Impact Sub)*` +
                        provisionedMsg +
                        `\n\n**Franchises Open Now** (claim in ${overview.config.registrationChannelId ? `<#${overview.config.registrationChannelId}>` : '`/register`'}):\n${teamList}`)
                        .setFooter({ text: 'When all teams fill, the next league unlocks automatically!' });
                    await annCh.send({ embeds: [unlockEmbed] }).catch(() => { });
                }
            }
        }
        return { unlocked: true, league: nextTarget.def, season };
    }
    finally {
        unlockMutexLocks.delete(opts.guildId);
    }
}
