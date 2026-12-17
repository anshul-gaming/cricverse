import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  GuildMember,
  StringSelectMenuBuilder,
} from 'discord.js';
import { prisma } from '../database/prisma.js';
import { FRANCHISE_MAP, IPL_FRANCHISES, resolveTeamCode } from '../config/teams.js';
import {
  BOWLING_LINE_MAP,
  BOWLING_LINE_ORDER,
  FIELD_PRESET_MAP,
  FIELD_PRESET_ORDER,
} from '../config/fieldPresets.js';
import {
  AUCTION_SET_LABELS,
  DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS,
  DEFAULT_MAX_UNCAPPED_RETENTIONS,
  MAX_RETENTION_PRICE_LAKHS,
  PITCH_DESCRIPTIONS,
  classifyCoreRetentionBucket,
  computeStatBasedRetentionPriceLakhs,
} from '../config/constants.js';
import {
  computeNetRunRate,
  formatBowlingStyleLabel,
  formatLakhs,
  formatNrr,
  formatPlayerRoleTag,
  formatStatBar,
  parseCurrencyToLakhs,
} from '../utils/formatters.js';
import { renderIplPlayerStatsCard } from '../renderers/statsAndPlayerRenderer.js';
import { renderTeamInfoCard } from '../renderers/teamInfoRenderer.js';
import { mapPlayersToLineupCard, renderTeamLineupShowcaseCard } from '../renderers/lineupRenderer.js';
import { getTeamLogoAttachment } from '../utils/teamAssets.js';
import { getPlayerPhotoUrl } from '../services/playerImageService.js';
import { syncEftpServerStructure } from '../services/serverSetupService.js';
import {
  deferIfSlash,
  getSourceGuildId,
  getSourceUser,
  isStaffOrAdmin,
  replySource,
  type CommandSource,
} from '../utils/discordHelpers.js';
import { getOrCreateActiveSeason } from '../services/seasonService.js';
import { findPlayerByQuery, searchPlayers } from '../services/playerService.js';
import { resolveUserTeam, submitManagerApplication } from '../services/registrationService.js';
import {
  getEligiblePreviousSeasonPlayers,
  getSeasonRetentionSummary,
  releaseRetainedPlayer,
  retainPlayerForTeam,
} from '../services/retentionService.js';
import {
  assignTeamLeadershipRole,
  autoConfigurePlayingXi,
  buildAutoPlayingXi,
  getTeamWithSquad,
  parseJsonIdList,
  parseTeamTactics,
  resolveAuthorizedTeam,
  setPlayingXiFromNames,
} from '../services/squadService.js';

export async function cmdHelp(src: CommandSource): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle('🏏 Echoes From The Pavilion — IPL Team Manager Simulator')
    .setDescription('All commands work with **Slash (`/`)** or **Prefix (`-`)**!')
    .addFields(
      {
        name: '📝 Registration & Retentions',
        value:
          '• `/register <team> [note]` (`-register mi`)\n' +
          '• `/teams` (`-teams`) — View all 10 teams, managers & purses\n' +
          '• `/retain [player] [price]` (`-retain Virat Kohli 21cr`)\n' +
          '• `/release <player>` (`-release ...`) — Undo retention before lock\n' +
          '• `/retentions` (`-retentions`) — All-team Mega Retention Board',
      },
      {
        name: '🔍 Real Player Database & Team Info (0–100 Ratings)',
        value:
          '• `/player view <name>` (`-player Jasprit Bumrah`) — Meridian Stats Card + real photo\n' +
          '• `/player search [query] [role] [origin] [set]` (`-players ...`)\n' +
          '• `/team [code]` (`-team mi`) — Official Logo, Motto, Stadium, Purse & Star Showcase',
      },
      {
        name: '🔨 Live Mega Auction',
        value:
          '• `/auction next [player|set]` (`-auction next`) — Bring lot to gavel\n' +
          '• `/bid <amount>` (`-bid 4.5cr`), click buttons, or type `4.5cr` in `#auction`\n' +
          '• `/auction status` • `/auction sneakpeek` • `/auction pause` • `/auction sold` • `/auction unsold`',
      },
      {
        name: '🔒 Squad, Playing XI Showcase & Secret Tactics',
        value:
          '• `/squad [team]` (`-squad csk`) — Full roster & purse\n' +
          '• `/lineup view|auto|set|captain|vicecaptain|keeper` — **Private!** Generates IRL Playing XI graphic with player photos\n' +
          '• `/tactics` (`-tactics`) — **Private War Room** phase aggression, 2D Field Setup & Bowling Line',
      },
      {
        name: '🏆 Season, Fantasy 5 & Match Predictions',
        value:
          '• `/schedule generate|list|results|playoffs` (`-fixtures`, `-results`)\n' +
          '• `/match sim|friendly|scorecard` (`-sim`, `-friendly mi csk`)\n' +
          '• `/standings` (`-pt`) • `/caps` (`-caps`)\n' +
          '• `/fantasy pick|my|list|lb` (`-fantasy ...`) • `/predict` & `/odds` (`-bet`, `-odds`)',
      },
      {
        name: '⚙️ Commissioner / Admin',
        value:
          '• `/setup` • `/admin megaauction` • `/admin loadeftp` • `/admin stimulus <bonus> [threshold]`\n' +
          '• `/admin assign` • `/admin sack` • `/admin assistant` • `/admin purse` • `/admin autofillsquads`',
      }
    )
    .setFooter({ text: 'Echoes From The Pavilion — Where Legends Are Made!' });

  await replySource(src, { embeds: [embed] });
}

function getSourceRoleIds(src: CommandSource): string[] {
  const member = src.member as GuildMember | null;
  if (!member || !('roles' in member) || !member.roles) return [];
  return 'cache' in member.roles ? Array.from(member.roles.cache.keys()) : [];
}

export async function cmdSetup(src: CommandSource): Promise<void> {
  const guild = src.guild;
  if (!guild) {
    await replySource(src, '❌ Run this inside a Discord server.');
    return;
  }
  const { config } = await getOrCreateActiveSeason(guild.id, guild.name);
  if (!isStaffOrAdmin(src, config.staffRoleId)) {
    await replySource(src, '❌ Administrator permission is required to run `/setup`.');
    return;
  }

  await deferIfSlash(src, false);

  const res = await syncEftpServerStructure({
    guild,
    client: src.client,
    wipeLegacy: false,
    repostInfoBoards: true,
  });

  await replySource(src, {
    embeds: [
      new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle('✅ EFTP IPL Server & Role-Gated War Rooms Synced!')
        .setDescription(
          `• Welcome & Rules: <#${res.channels.welcome.id}> • <#${res.channels.rules.id}>\n` +
            `• Registration: <#${res.channels.registration.id}>\n` +
            `• Announcements: <#${res.channels.announcements.id}>\n` +
            `• Live Auction: <#${res.channels.auction.id}> • Coaches Lounge: <#${res.channels.coachesLounge.id}>\n` +
            `• Match Arena: <#${res.channels.matchArena.id}>\n` +
            `• Points Table & Caps: <#${res.channels.standings.id}>\n` +
            (res.coachRole ? `• Coaches Role: <@&${res.coachRole.id}>\n` : '') +
            `• Private War Rooms Created/Synced: **${res.warRooms.length}/10 franchises** (strict role-locked privacy)`
        ),
    ],
  });
}

export async function cmdRegister(src: CommandSource, teamArg?: string, note?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) {
    await replySource(src, '❌ Run this inside a server.');
    return;
  }
  const user = getSourceUser(src);

  if (!teamArg) {
    const { teams } = await getOrCreateActiveSeason(guildId);
    const openTeams = teams.filter((t) => !t.managerId);
    if (openTeams.length === 0) {
      await replySource(src, '❌ All 10 IPL franchises currently have managers assigned!');
      return;
    }
    const select = new StringSelectMenuBuilder()
      .setCustomId('reg:pick_team')
      .setPlaceholder('Choose an open IPL Franchise to manage')
      .addOptions(
        openTeams.map((t) => ({
          label: `${t.code} — ${t.name}`,
          description: `Home: ${t.homeVenue}`.slice(0, 100),
          value: t.code,
          emoji: t.emoji,
        }))
      );
    await replySource(src, {
      content: '📝 Select an available franchise below to submit your Manager Application:',
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
      ephemeral: true,
    });
    return;
  }

  const res = await submitManagerApplication({
    guildId,
    userId: user.id,
    username: user.username,
    teamInput: teamArg,
    pitchNote: note,
    guild: src.guild,
  });

  if (!res.success || res.autoApproved || !res.application) {
    await replySource(src, res.message);
    return;
  }

  const appEmbed = new EmbedBuilder()
    .setColor((res.team?.colorHex as `#${string}`) || '#38BDF8')
    .setTitle(`📝 New Manager Application — ${res.team?.emoji || ''} ${res.team?.name || res.application.teamCode}`)
    .setDescription(
      `**Applicant:** <@${user.id}> (\`${user.username}\`)\n` +
        `**Franchise:** **${res.application.teamCode}**\n` +
        (note ? `**Pitch:** ${note}` : '')
    )
    .setFooter({ text: `Application ID: ${res.application.id}` })
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`reg:approve:${res.application.id}`)
      .setLabel('Approve Manager')
      .setStyle(ButtonStyle.Success)
      .setEmoji('✅'),
    new ButtonBuilder()
      .setCustomId(`reg:reject:${res.application.id}`)
      .setLabel('Reject')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('❌')
  );

  await replySource(src, { content: res.message, embeds: [appEmbed], components: [row] });
}

export async function cmdTeams(src: CommandSource): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { season, teams } = await getOrCreateActiveSeason(guildId);

  const rosterCounts = await prisma.teamRosterPlayer.findMany({
    where: { seasonId: season.id },
    include: { player: { select: { isOverseas: true } } },
  });

  const statsMap = new Map<string, { total: number; overseas: number }>();
  for (const r of rosterCounts) {
    const curr = statsMap.get(r.teamId) || { total: 0, overseas: 0 };
    curr.total++;
    if (r.player.isOverseas) curr.overseas++;
    statsMap.set(r.teamId, curr);
  }

  const lines = teams.map((t) => {
    const s = statsMap.get(t.id) || { total: 0, overseas: 0 };
    const remaining = t.totalPurseLakhs - t.spentLakhs;
    const mgr = t.managerId ? `<@${t.managerId}>` : '*Vacant*';
    const ast = t.assistantId ? ` (Asst: <@${t.assistantId}>)` : '';
    const rtmTag = season.rtmEnabled ? ` | 🪪 RTM: **${t.rtmCardsLeft}**` : '';
    return `${t.emoji} **${t.code}** | Mgr: ${mgr}${ast} | Squad: **${s.total}/${season.maxSquadSize}** (✈️ ${s.overseas}/${season.maxOverseasSquad}) | Purse: **${formatLakhs(remaining)}**${rtmTag}`;
  });

  const embed = new EmbedBuilder()
    .setColor('#0EA5E9')
    .setTitle(`🏏 IPL Franchises — ${season.name} (${season.status})`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Purse Cap: ${formatLakhs(season.totalPurseLakhs)} • Min Squad: ${season.minSquadSize}` });

  await replySource(src, { embeds: [embed] });
}

export async function cmdRetain(
  src: CommandSource,
  playerQuery?: string,
  priceArg?: string,
  teamArg?: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const admin = isStaffOrAdmin(src, config.staffRoleId);

  if (!playerQuery) {
    const roleIds = getSourceRoleIds(src);
    const team = teamArg && admin
      ? await prisma.franchiseTeam.findUnique({ where: { seasonId_code: { seasonId: season.id, code: resolveTeamCode(teamArg) || '' } } })
      : await resolveUserTeam(season.id, user.id, roleIds);

    if (!team) {
      await replySource(src, '❌ You do not manage a team yet. Pass a player name after claiming a franchise with `/register`.');
      return;
    }

    const [retained, eligible] = await Promise.all([
      prisma.teamRosterPlayer.findMany({
        where: { teamId: team.id, acquiredVia: 'RETENTION' },
        include: { player: true },
        orderBy: [{ retentionSlot: 'asc' }, { priceLakhs: 'desc' }],
      }),
      getEligiblePreviousSeasonPlayers(season.id, team.code),
    ]);
    const retainedIds = new Set(retained.map((r) => r.playerId));
    let osCount = 0;
    let cappedIndCount = 0;
    let uncappedIndCount = 0;
    for (const r of retained) {
      const b = classifyCoreRetentionBucket(r.player);
      if (b === 'CAPPED_IND') cappedIndCount++;
      else if (b === 'OVERSEAS') osCount++;
      else uncappedIndCount++;
    }
    const remPurse = team.totalPurseLakhs - team.spentLakhs;
    const rtmCards = season.rtmEnabled ? Math.max(0, season.maxRetentions - retained.length) : 0;

    const listText =
      retained.length > 0
        ? retained
            .map((r, i) => {
              const b = classifyCoreRetentionBucket(r.player);
              const cat = b === 'UNCAPPED_IND' ? 'Uncapped IND' : b === 'OVERSEAS' ? 'Foreigner' : 'Capped IND';
              return `${i + 1}. **${r.player.name}** (${cat} • OVR ${r.player.overallRating}) — **${formatLakhs(r.priceLakhs)}**`;
            })
            .join('\n')
        : `*No players retained yet! Retain up to **${season.maxRetentions}** (**3 Capped IND**, **1 Foreigner**, **1 Uncapped IND**) — unused slots stay as **🪪 RTM Cards** in the Mega Auction.*`;

    const fmtEligible = (bucket: 'CAPPED_IND' | 'OVERSEAS' | 'UNCAPPED_IND') => {
      const rows = eligible.players
        .filter((p) => classifyCoreRetentionBucket(p) === bucket && !retainedIds.has(p.id))
        .map((p) => `• **${p.name}** (OVR ${p.overallRating}) — **${formatLakhs(computeStatBasedRetentionPriceLakhs(p))}**`);
      return (rows.length > 0 ? rows.join('\n') : '*None remaining*').slice(0, 1020);
    };

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`🔒 Retentions & RTM — ${team.emoji} ${team.name}`)
      .setDescription(listText)
      .addFields(
        { name: 'Retained / Max', value: `**${retained.length}/${season.maxRetentions}**`, inline: true },
        { name: '🪪 Auction RTM Cards', value: `**${rtmCards}**`, inline: true },
        { name: '💰 Remaining Purse', value: `**${formatLakhs(remPurse)}** / ${formatLakhs(team.totalPurseLakhs)}`, inline: true },
        {
          name: 'IRL IPL Limits',
          value: `Capped IND: **${cappedIndCount}/${DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS}** • Foreigner: **${osCount}/${season.maxOverseasRetentions}** • Uncapped IND: **${uncappedIndCount}/${DEFAULT_MAX_UNCAPPED_RETENTIONS}**`,
        },
        {
          name: `🇮🇳 Eligible Capped Indians (${eligible.sourceLabel})`,
          value: fmtEligible('CAPPED_IND'),
          inline: true,
        },
        {
          name: `✈️ Eligible Foreigners (${eligible.sourceLabel})`,
          value: fmtEligible('OVERSEAS'),
          inline: true,
        },
        {
          name: `🌟 Eligible Uncapped Indians`,
          value: fmtEligible('UNCAPPED_IND'),
        }
      )
      .setFooter({
        text: `${season.retentionLocked ? '🔒 Retentions Locked' : '🟢 Open'} • Stat-based pricing capped at ${formatLakhs(MAX_RETENTION_PRICE_LAKHS)} • Previous-season squad only`,
      });

    await replySource(src, { embeds: [embed] });
    return;
  }

  let customPriceLakhs: number | undefined;
  if (priceArg) {
    const parsed = parseCurrencyToLakhs(priceArg);
    if (!parsed) {
      await replySource(src, `❌ Invalid price format \`${priceArg}\`. Examples: \`18cr\`, \`75l\`, \`16.35cr\`.`);
      return;
    }
    customPriceLakhs = parsed;
  }

  const res = await retainPlayerForTeam({
    seasonId: season.id,
    actorUserId: user.id,
    isAdmin: admin,
    playerQuery,
    teamOverride: teamArg,
    customPriceLakhs,
    memberRoleIds: getSourceRoleIds(src),
  });

  await replySource(src, res.message);
}

export async function cmdRelease(src: CommandSource, playerQuery: string, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const res = await releaseRetainedPlayer({
    seasonId: season.id,
    actorUserId: user.id,
    isAdmin: isStaffOrAdmin(src, config.staffRoleId),
    playerQuery,
    teamOverride: teamArg,
    memberRoleIds: getSourceRoleIds(src),
  });
  await replySource(src, res.message);
}

export async function cmdRetentionsList(src: CommandSource): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { season } = await getOrCreateActiveSeason(guildId);
  const summary = await getSeasonRetentionSummary(season.id);

  if (summary.blocks.length === 0) {
    await replySource(src, '📋 No retentions have been submitted yet for this season.');
    return;
  }

  const description = summary.blocks
    .map(
      (b) =>
        `**${b.name} (${b.count}/${season.maxRetentions}${season.rtmEnabled ? ` • 🪪 ${b.rtmCardsLeft} RTM` : ''}) - ${formatLakhs(b.spentLakhs)}**\n${b.lines.length > 0 ? b.lines.join('\n') : '*0 retained — full 6 RTMs in auction!*'}`
    )
    .join('\n\n');

  const embed = new EmbedBuilder()
    .setColor('#3B82F6')
    .setTitle('📋 Retention List - All Teams (Mega Retention)')
    .setDescription(description.slice(0, 4050))
    .setFooter({
      text: `The IPL Auction • Mega Retention • Total Purse Used: ${formatLakhs(summary.totalPurseUsedLakhs)}`,
    })
    .setTimestamp();

  await replySource(src, { embeds: [embed] });
}

export async function cmdPlayerView(src: CommandSource, query: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, false);

  const { season } = await getOrCreateActiveSeason(guildId);
  const player = await findPlayerByQuery(query);
  if (!player) {
    await replySource(src, `❌ Player matching \`${query}\` not found in the real player database.`);
    return;
  }

  const [owner, seasonStat, photoUrl] = await Promise.all([
    prisma.teamRosterPlayer.findUnique({
      where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
      include: { team: true },
    }),
    prisma.seasonPlayerStat.findUnique({
      where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
    }),
    getPlayerPhotoUrl(player.name).catch(() => null),
  ]);

  const png = await renderIplPlayerStatsCard({
    player,
    teamCode: owner?.team.code || null,
    teamName: owner?.team.name || null,
    teamLogoUrl: owner?.team.logoUrl || null,
    priceLakhs: owner?.priceLakhs || null,
    seasonStats: seasonStat
      ? {
          runs: seasonStat.runs,
          ballsFaced: seasonStat.ballsFaced,
          fifties: seasonStat.fifties,
          hundreds: seasonStat.hundreds,
          wickets: seasonStat.wickets,
          ballsBowled: seasonStat.ballsBowled,
          runsConceded: seasonStat.runsConceded,
          catches: seasonStat.catches,
          mvpPoints: seasonStat.mvpPoints,
        }
      : null,
  }).catch(() => null);

  const embed = new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle(`🏏 ${player.name} — OVR ${player.overallRating}/100`)
    .setDescription(
      `**${formatPlayerRoleTag(player)}** • ${player.isOverseas ? `✈️ ${player.country}` : '🇮🇳 India'}${player.isUncapped ? ' (Uncapped)' : ''} • Age ${player.age}\n` +
        `**Batting:** ${player.battingHand} (${player.battingOrderHint.replace('_', ' ')}) • **Bowling:** ${formatBowlingStyleLabel(player.bowlingStyle)}\n` +
        `**Status:** ${owner ? `${owner.team.emoji} **${owner.team.name}** (${formatLakhs(owner.priceLakhs)})` : `🔨 Auction Pool — Base ${formatLakhs(player.basePriceLakhs)} • Est. Retention ${formatLakhs(computeStatBasedRetentionPriceLakhs(player))}`}`
    )
    .addFields(
      {
        name: 'Core Ratings (0–100)',
        value:
          `\`\`\`\n` +
          `BAT ${String(player.battingOvr).padStart(2, ' ')} ${formatStatBar(player.battingOvr)}\n` +
          `BWL ${String(player.bowlingOvr).padStart(2, ' ')} ${formatStatBar(player.bowlingOvr)}\n` +
          `FLD ${String(player.fieldingOvr).padStart(2, ' ')} ${formatStatBar(player.fieldingOvr)}\n` +
          `WK  ${String(player.keepingOvr).padStart(2, ' ')} ${formatStatBar(player.keepingOvr)}\n` +
          `\`\`\``,
        inline: true,
      },
      {
        name: 'Matchup & Mental Sub-Stats',
        value:
          `• vs Pace: **${player.batVsPace}** | vs Spin: **${player.batVsSpin}**\n` +
          `• Power: **${player.batPower}** | Timing: **${player.batTiming}**\n` +
          `• Pace (Spd/Swg/Dth): **${player.paceSpeed}/${player.paceSwing}/${player.paceDeath}**\n` +
          `• Spin (Turn/Ctrl): **${player.spinTurn}/${player.spinControl}**\n` +
          `• Temperament: **${player.temperament}** | Fitness: **${player.fitness}**`,
        inline: true,
      }
    );

  if (photoUrl) embed.setThumbnail(photoUrl);

  if (png) {
    const file = new AttachmentBuilder(png, { name: `${player.slug}.png` });
    embed.setImage(`attachment://${player.slug}.png`);
    await replySource(src, { embeds: [embed], files: [file] });
  } else {
    await replySource(src, { embeds: [embed] });
  }
}

export async function cmdTeamInfo(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, false);

  const user = getSourceUser(src);
  const { season } = await getOrCreateActiveSeason(guildId);

  let code = teamArg ? resolveTeamCode(teamArg) : null;
  if (!code) {
    const owned = await resolveUserTeam(season.id, user.id);
    if (!owned) {
      await replySource(src, '❌ Specify an IPL franchise code (e.g. `/team mi`) or register as a manager first.');
      return;
    }
    code = owned.code;
  }

  const team = await getTeamWithSquad(season.id, code);
  if (!team) {
    await replySource(src, `❌ Team \`${code}\` not found.`);
    return;
  }

  const def = FRANCHISE_MAP.get(team.code);
  const byId = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const cap = team.captainPlayerId ? byId.get(team.captainPlayerId) : null;
  const vc = team.viceCaptainPlayerId ? byId.get(team.viceCaptainPlayerId) : null;
  const wk = team.wicketkeeperPlayerId ? byId.get(team.wicketkeeperPlayerId) : null;

  let mgrTag = 'Vacant';
  if (team.managerId && src.guild) {
    const m = await src.guild.members.fetch(team.managerId).catch(() => null);
    mgrTag = m ? m.user.username : `User ${team.managerId.slice(-4)}`;
  }

  const overseasCount = team.roster.filter((r) => r.player.isOverseas).length;
  const remPurse = team.totalPurseLakhs - team.spentLakhs;
  const nrr = computeNetRunRate(team.runsScored, team.ballsFaced, team.runsConceded, team.ballsBowled);
  const topStars = [...team.roster]
    .sort((a, b) => b.player.overallRating - a.player.overallRating || b.priceLakhs - a.priceLakhs)
    .slice(0, 4)
    .map((r) => ({ player: r.player, priceLakhs: r.priceLakhs }));

  const cardBuf = await renderTeamInfoCard({
    code: team.code,
    name: team.name,
    motto: def?.motto || 'Echoes From The Pavilion',
    titlesCount: def?.titlesCount ?? 0,
    homeVenue: team.homeVenue,
    venueCapacity: def?.venueCapacity ?? 40000,
    pitchLabel: PITCH_DESCRIPTIONS[team.homePitchType]?.label || team.homePitchType,
    colorHex: team.colorHex,
    logoUrl: team.logoUrl,
    managerTag: mgrTag,
    captainName: cap?.name || 'TBD',
    viceCaptainName: vc?.name || 'TBD',
    keeperName: wk?.name || 'TBD',
    squadCount: team.roster.length,
    maxSquadSize: season.maxSquadSize,
    overseasCount,
    maxOverseasSquad: season.maxOverseasSquad,
    purseLeftLakhs: remPurse,
    totalPurseLakhs: team.totalPurseLakhs,
    played: team.played,
    won: team.won,
    lost: team.lost,
    points: team.points,
    nrr,
    topStars,
  }).catch(() => null);

  const logoAtt = getTeamLogoAttachment(team.code);
  const files: AttachmentBuilder[] = [];
  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`${team.emoji} ${team.name} — Franchise Profile`)
    .setDescription(
      `*"${def?.motto || ''}"* ${def?.titlesCount ? `• 🏆 **${def.titlesCount}× IPL Titles**` : ''}\n` +
        `**Manager:** ${team.managerId ? `<@${team.managerId}>` : '*Vacant*'} • ` +
        `**Purse Left:** **${formatLakhs(remPurse)}** • ` +
        `**Record:** **${team.won}W-${team.lost}L** (${team.points} pts • NRR \`${formatNrr(nrr)}\`)\n` +
        `**Home Ground:** ${team.homeVenue}`
    );

  if (logoAtt && !team.logoUrl) {
    files.push(logoAtt.attachment);
    embed.setThumbnail(logoAtt.attachmentUrl);
  } else if (team.logoUrl) {
    embed.setThumbnail(team.logoUrl);
  }

  if (cardBuf) {
    const cardFile = new AttachmentBuilder(cardBuf, { name: `team_${team.code.toLowerCase()}.png` });
    files.push(cardFile);
    embed.setImage(`attachment://team_${team.code.toLowerCase()}.png`);
  }

  await replySource(src, { embeds: [embed], files });
}

export async function cmdPlayerSearch(
  src: CommandSource,
  opts: { query?: string; role?: string; origin?: 'INDIAN' | 'OVERSEAS'; set?: string }
): Promise<void> {
  await getOrCreateActiveSeason(getSourceGuildId(src) || 'global');
  const results = await searchPlayers({
    query: opts.query,
    role: opts.role,
    countryType: opts.origin || 'ALL',
    auctionSet: opts.set,
    limit: 18,
  });

  if (results.length === 0) {
    await replySource(src, '❌ No real players matched those filters.');
    return;
  }

  const lines = results.map(
    (p, idx) =>
      `${idx + 1}. **${p.name}** (${p.isOverseas ? '✈️' : '🇮🇳'} ${p.country}) • **OVR ${p.overallRating}** | ` +
      `BAT ${p.battingOvr} / BWL ${p.bowlingOvr} / FLD ${p.fieldingOvr} | ${formatPlayerRoleTag(p)} | Base ${formatLakhs(p.basePriceLakhs)}`
  );

  const embed = new EmbedBuilder()
    .setColor('#38BDF8')
    .setTitle(`🔍 Real Player Scout (${results.length} matches)`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Use /player view <name> to inspect detailed 0-100 ratings' });

  await replySource(src, { embeds: [embed] });
}

export async function cmdSquad(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { season } = await getOrCreateActiveSeason(guildId);

  let code = teamArg ? resolveTeamCode(teamArg) : null;
  if (!code) {
    const owned = await resolveUserTeam(season.id, user.id);
    if (!owned) {
      await replySource(src, '❌ Specify a team code (e.g. `/squad csk`) or register as a manager first.');
      return;
    }
    code = owned.code;
  }

  const team = await getTeamWithSquad(season.id, code);
  if (!team) {
    await replySource(src, `❌ Team \`${code}\` not found.`);
    return;
  }

  const byCat = {
    Batters: [] as string[],
    Wicketkeepers: [] as string[],
    'All-Rounders': [] as string[],
    Bowlers: [] as string[],
  };

  let overseasCount = 0;
  for (const r of team.roster) {
    if (r.player.isOverseas) overseasCount++;
    const badges = [
      r.player.isOverseas ? '✈️' : '🇮🇳',
      r.player.id === team.captainPlayerId ? '**(C)**' : '',
      r.player.id === team.viceCaptainPlayerId ? '**(VC)**' : '',
      r.player.id === team.wicketkeeperPlayerId ? '**(WK)**' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const line = `• **${r.player.name}** ${badges} — OVR **${r.player.overallRating}** (${formatLakhs(r.priceLakhs)})`;
    const key = (r.player.retentionCategory as keyof typeof byCat) || 'Batters';
    (byCat[key] || byCat.Batters).push(line);
  }

  const remPurse = team.totalPurseLakhs - team.spentLakhs;
  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`${team.emoji} ${team.name} — Squad (${team.roster.length}/${season.maxSquadSize})`)
    .setDescription(
      `**Manager:** ${team.managerId ? `<@${team.managerId}>` : '*Vacant*'} • ` +
        `**Overseas:** ${overseasCount}/${season.maxOverseasSquad} • ` +
        `**Purse Left:** ${formatLakhs(remPurse)} / ${formatLakhs(team.totalPurseLakhs)}`
    )
    .addFields(
      { name: `🏏 Batters (${byCat.Batters.length})`, value: byCat.Batters.join('\n') || '*None*' },
      { name: `🧤 Wicketkeepers (${byCat.Wicketkeepers.length})`, value: byCat.Wicketkeepers.join('\n') || '*None*' },
      { name: `⚡ All-Rounders (${byCat['All-Rounders'].length})`, value: byCat['All-Rounders'].join('\n') || '*None*' },
      { name: `🎯 Bowlers (${byCat.Bowlers.length})`, value: byCat.Bowlers.join('\n') || '*None*' }
    )
    .setFooter({ text: `Home Venue: ${team.homeVenue} • Pitch: ${PITCH_DESCRIPTIONS[team.homePitchType]?.label || team.homePitchType}` });

  await replySource(src, { embeds: [embed] });
}

export async function cmdLineupView(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const isAdmin = isStaffOrAdmin(src, config.staffRoleId);

  const { team, error } = await resolveAuthorizedTeam(season.id, user.id, isAdmin, teamArg, roleIds);
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }
  if (team.roster.length === 0) {
    await replySource(src, {
      content: `❌ **${team.code}** has no players in its squad yet.`,
      ephemeral: true,
    });
    return;
  }

  const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
    await replySource(
      src,
      `🔒 Lineups are private! Use your franchise war room <#${team.officeChannelId}> or run slash \`/lineup view\` to inspect secretly.`
    );
    return;
  }

  await deferIfSlash(src, outsideWarRoom);

  const byId = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const savedXi = parseJsonIdList(team.playingXiJson)
    .map((id) => byId.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const savedSubs = parseJsonIdList(team.impactSubsJson)
    .map((id) => byId.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const fallback = buildAutoPlayingXi(team.roster);

  const xi = savedXi.length > 0 ? savedXi : fallback.xi;
  const subs = savedSubs.length > 0 ? savedSubs : fallback.impactSubs;
  const capId = team.captainPlayerId || fallback.captainId;
  const vcId = team.viceCaptainPlayerId || fallback.viceCaptainId;
  const wkId = team.wicketkeeperPlayerId || fallback.wicketkeeperId;

  const xiText = xi
    .map((p, i) => {
      const tags = [
        p.id === capId ? '(C)' : '',
        p.id === vcId ? '(VC)' : '',
        p.id === wkId ? '(WK)' : '',
        p.isOverseas ? '✈️' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `${String(i + 1).padStart(2, '0')}. **${p.name}** ${tags} — ${formatPlayerRoleTag(p)} (OVR ${p.overallRating})`;
    })
    .join('\n');

  const subsText = subs
    .map((p) => `• **${p.name}** ${p.isOverseas ? '✈️' : ''} (${formatPlayerRoleTag(p)} • OVR ${p.overallRating})`)
    .join('\n');

  const lineupPng = await renderTeamLineupShowcaseCard({
    code: team.code,
    name: team.name,
    colorHex: team.colorHex,
    logoUrl: team.logoUrl,
    subtitle: `${savedXi.length > 0 ? 'CONFIDENTIAL MANAGER XI' : 'AUTO-OPTIMAL XI'} • HOME: ${team.homeVenue}`,
    badgeText: `${team.code} PLAYING XI`,
    xi: mapPlayersToLineupCard(xi, { captainId: capId, viceCaptainId: vcId, keeperId: wkId }),
    subs: mapPlayersToLineupCard(subs, {}),
  }).catch(() => null);

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🔒 Playing XI Showcase — ${team.emoji} ${team.name}`)
    .setDescription(
      (savedXi.length > 0
        ? '*Custom Manager XI*'
        : '*Auto-Generated Optimal XI (save with `/lineup auto` or `/lineup set`)*') +
        (outsideWarRoom && team.officeChannelId
          ? `\n📌 *Private tip: Manage your lineup inside <#${team.officeChannelId}>.*`
          : '')
    )
    .addFields(
      { name: '🏏 Batting Order & XI', value: xiText || '*Empty*' },
      { name: '🔄 Impact Player Bench', value: subsText || '*None*' }
    );

  const files: AttachmentBuilder[] = [];
  if (lineupPng) {
    const fileName = `lineup_${team.code.toLowerCase()}.png`;
    files.push(new AttachmentBuilder(lineupPng, { name: fileName }));
    embed.setImage(`attachment://${fileName}`);
  }

  await replySource(src, { embeds: [embed], files, ephemeral: outsideWarRoom });
}

export async function cmdLineupAuto(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    teamArg,
    getSourceRoleIds(src)
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }
  const res = await autoConfigurePlayingXi(team.id);
  const isPrivate = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  await replySource(src, { content: res.message, ephemeral: isPrivate });
}

export async function cmdLineupSet(src: CommandSource, playersCsv: string, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    teamArg,
    getSourceRoleIds(src)
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }
  const list = playersCsv.split(',').map((s) => s.trim()).filter(Boolean);
  const res = await setPlayingXiFromNames(team.id, list);
  const isPrivate = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  await replySource(src, { content: res.message, ephemeral: isPrivate });
}

export async function cmdLineupLeadership(
  src: CommandSource,
  role: 'CAPTAIN' | 'VICE_CAPTAIN' | 'WICKETKEEPER',
  playerQuery: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    undefined,
    getSourceRoleIds(src)
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }
  const res = await assignTeamLeadershipRole(team.id, role, playerQuery);
  const isPrivate = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  await replySource(src, { content: res.message, ephemeral: isPrivate });
}

export async function buildTacticsMessagePayload(teamId: string) {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const t = parseTeamTactics(team.tacticsJson);

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🧠 Tactical Control Room — ${team.emoji} ${team.name}`)
    .setDescription('Adjust phase aggression, bowling plans, and Impact Player strategy. Changes apply immediately to your next match!')
    .addFields(
      {
        name: '🏏 Batting Strategy',
        value:
          `• Powerplay (1–6): **${t.powerplayBat}**\n` +
          `• Middle Overs (7–15): **${t.middleBat}**\n` +
          `• Death Overs (16–20): **${t.deathBat}**`,
        inline: true,
      },
      {
        name: '🎯 Bowling & Impact Plan',
        value:
          `• Powerplay: **${t.powerplayBowl}**\n` +
          `• Middle Overs: **${t.middleBowl}**\n` +
          `• Death Overs: **${t.deathBowl}**\n` +
          `• Bowling Line: **${BOWLING_LINE_MAP[t.bowlingLine]?.label || t.bowlingLine}**\n` +
          `• 2D Field Setup: **${FIELD_PRESET_MAP[t.fieldSetting]?.label || t.fieldSetting}**\n` +
          `• Impact Sub: **${t.impactSubMode}**`,
        inline: true,
      }
    );

  const rowBatPP = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`tac:powerplayBat:${team.id}`)
      .setPlaceholder(`Powerplay Batting: ${t.powerplayBat}`)
      .addOptions([
        { label: 'PP Batting: Ultra Aggressive', value: 'ULTRA_AGGRESSIVE' },
        { label: 'PP Batting: Aggressive', value: 'AGGRESSIVE' },
        { label: 'PP Batting: Balanced', value: 'BALANCED' },
        { label: 'PP Batting: Anchor', value: 'ANCHOR' },
      ])
  );

  const rowBatDeath = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`tac:deathBat:${team.id}`)
      .setPlaceholder(`Death Batting: ${t.deathBat}`)
      .addOptions([
        { label: 'Death Batting: Ultra Aggressive', value: 'ULTRA_AGGRESSIVE' },
        { label: 'Death Batting: Aggressive', value: 'AGGRESSIVE' },
        { label: 'Death Batting: Balanced', value: 'BALANCED' },
        { label: 'Death Batting: Anchor', value: 'ANCHOR' },
      ])
  );

  const rowImpact = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`tac:impactSubMode:${team.id}`)
      .setPlaceholder(`Impact Sub Rule: ${t.impactSubMode}`)
      .addOptions([
        { label: 'Impact Sub: Smart Auto', value: 'AUTO', description: 'Adapts dynamically to chase/collapse/defend' },
        { label: 'Impact Sub: Bat Deep', value: 'BAT_DEEP', description: 'Always prioritize extra batter sub' },
        { label: 'Impact Sub: Extra Bowler', value: 'EXTRA_BOWLER', description: 'Always prioritize specialist 6th bowler' },
      ])
  );

  const rowBowlLine = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`tac:bowlingLine:${team.id}`)
      .setPlaceholder(`Bowling Line: ${BOWLING_LINE_MAP[t.bowlingLine]?.label || t.bowlingLine}`)
      .addOptions(
        BOWLING_LINE_ORDER.map((k) => {
          const def = BOWLING_LINE_MAP[k];
          return { label: `${def.emoji} ${def.label}`, value: def.key, description: def.summary.slice(0, 95) };
        })
      )
  );

  const rowField = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`tac:fieldSetting:${team.id}`)
      .setPlaceholder(`2D Field Setup: ${FIELD_PRESET_MAP[t.fieldSetting]?.label || t.fieldSetting}`)
      .addOptions(
        FIELD_PRESET_ORDER.map((k) => {
          const def = FIELD_PRESET_MAP[k];
          return { label: `${def.emoji} ${def.label}`, value: def.key, description: def.summary.slice(0, 95) };
        })
      )
  );

  return { embeds: [embed], components: [rowBatPP, rowBatDeath, rowBowlLine, rowField, rowImpact] };
}

export async function cmdTactics(src: CommandSource): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    undefined,
    getSourceRoleIds(src)
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }

  const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
    await replySource(
      src,
      `🔒 Tactics are private! Please open <#${team.officeChannelId}> or use slash \`/tactics\` to keep your plans hidden from rivals.`
    );
    return;
  }

  const payload = await buildTacticsMessagePayload(team.id);
  await replySource(src, { ...payload, ephemeral: outsideWarRoom });
}
