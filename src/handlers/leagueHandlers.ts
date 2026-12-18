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
import { getActiveLiveConditionSnapshotForTeam } from '../services/liveMatchConsole.js';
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
  logReleaseTrackerEvent,
  logRetentionTrackerEvent,
} from '../services/auctionLogService.js';
import {
  assignTeamLeadershipRole,
  autoConfigurePlayingXi,
  buildAutoPlayingXi,
  getOverPhaseKey,
  getTeamWithSquad,
  parseJsonIdList,
  parseTeamTactics,
  resolveAuthorizedTeam,
  resolvePlannedOverTactics,
  setPlayingXiFromNames,
  type BowlingLineOption,
  type FieldSettingOption,
  type PhaseBattingAggression,
  type PhaseBowlingPlan,
  type TeamTacticsConfig,
} from '../services/squadService.js';

export async function cmdHelp(src: CommandSource): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle('🏏 CricVerse — IPL Team Manager Simulator')
    .setDescription('All commands work with **Slash (`/`)** or **Prefix (`-`)**!')
    .addFields(
      {
        name: '📝 Registration & Retentions',
        value:
          '• `/register <team> [note]` (`-register mi`)\n' +
          '• `/teams` (`-teams`) — View all 10 teams, managers & purses\n' +
          '• `/retainables [team]` (`-retainables mi`, `-eligible`) — See players you can retain & ₹ prices\n' +
          '• `/retain <player> [price]` (`-retain Rohit Sharma`) — Retain an eligible player\n' +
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
        name: '🔨 Live Mega Auction (IPL Pools & Number-Only Bidding)',
        value:
          '• `/pools [pool]` (`-pools [m1|ba1|fa1]`) — Browse all 18 IPL Auction Pools & live player counts\n' +
          '• `/auction start [pool]` / `/auction stop` / `/auction next [player|pool]`\n' +
          '• **Only `@🔨 Auction Bidder` bids:** Simply type a number (`2`, `4.5`, `50l`, `150`) in `#auction-hall` (delegate via `/auction bidder assistant|manager`)\n' +
          '• `/auction roomlock` • `/auction status` • `/auction sneakpeek` • `/auction pause` • `/auction sold` • `/auction unsold`',
      },
      {
        name: '🔒 Squad, Playing XI Showcase & Secret Tactics',
        value:
          '• `/squad [team]` (`-squad csk`) — Full roster & purse\n' +
          '• `/lineup view|auto|set|captain|vicecaptain|keeper` — **Private!** Generates IRL Playing XI graphic with player photos\n' +
          '• `/tactics` (`-tactics`) — **Private War Room** phase fields/lines, Pace/Spin & per-bowler fields, Over 1–20 planner, form & player conditions',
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
    .setFooter({ text: 'CricVerse — Where Legends Are Made!' });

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
        .setTitle('✅ CricVerse IPL Server & Role-Gated War Rooms Synced!')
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

const RETENTION_SHORT_ROLE: Record<string, string> = {
  BATTER: 'BAT',
  WICKETKEEPER: 'WK',
  ALL_ROUNDER: 'AR',
  BOWLER: 'BOWL',
};

function formatEligibleRetentionField(
  lines: string[],
  emptyText = '*None remaining*'
): string {
  if (lines.length === 0) return emptyText;
  const kept: string[] = [];
  let totalLen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nextLen = totalLen + (kept.length > 0 ? 1 : 0) + line.length;
    const remainingCount = lines.length - i;
    const reserveForMore = remainingCount > 1 ? 22 : 0;
    if (nextLen + reserveForMore > 1020) {
      kept.push(`*...+${remainingCount} more*`);
      break;
    }
    kept.push(line);
    totalLen = nextLen;
  }
  return kept.join('\n');
}

export async function cmdRetainables(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { season } = await getOrCreateActiveSeason(guildId);
  const roleIds = getSourceRoleIds(src);

  let team = null;
  if (teamArg) {
    const code = resolveTeamCode(teamArg);
    if (!code) {
      await replySource(src, `❌ Unknown IPL team \`${teamArg}\`. Use e.g. \`MI\`, \`CSK\`, \`RCB\`, \`KKR\`.`);
      return;
    }
    team = await prisma.franchiseTeam.findUnique({
      where: { seasonId_code: { seasonId: season.id, code } },
    });
  } else {
    team = await resolveUserTeam(season.id, user.id, roleIds);
  }

  if (!team) {
    await replySource(
      src,
      '❌ You do not manage a team yet. Pass a team code like `/retainables team:MI` (or `-retainables mi`) to check any franchise, or apply with `/register`!'
    );
    return;
  }

  const [retained, takenRows, eligible] = await Promise.all([
    prisma.teamRosterPlayer.findMany({
      where: { teamId: team.id, acquiredVia: 'RETENTION' },
      include: { player: true },
      orderBy: [{ retentionSlot: 'asc' }, { priceLakhs: 'desc' }],
    }),
    prisma.teamRosterPlayer.findMany({
      where: { seasonId: season.id },
      select: { playerId: true },
    }),
    getEligiblePreviousSeasonPlayers(season.id, team.code),
  ]);
  const takenIds = new Set(takenRows.map((r) => r.playerId));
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

  const buildBucketField = (bucket: 'CAPPED_IND' | 'OVERSEAS' | 'UNCAPPED_IND') => {
    const lines = eligible.players
      .filter((p) => classifyCoreRetentionBucket(p) === bucket && !takenIds.has(p.id))
      .map((p) => {
        const tag = RETENTION_SHORT_ROLE[p.primaryRole] || p.primaryRole;
        return `• **${p.name}** (${tag} • ${p.overallRating}) — **${formatLakhs(computeStatBasedRetentionPriceLakhs(p))}**`;
      });
    return formatEligibleRetentionField(lines);
  };

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🔒 Retainable Players & Slots — ${team.emoji} ${team.name}`)
    .setDescription(
      `${listText}\n\n💡 *To retain from below: \`/retain player:<name>\` or \`-retain <name>\`*`
    )
    .addFields(
      { name: 'Retained / Max', value: `**${retained.length}/${season.maxRetentions}**`, inline: true },
      { name: '🪪 Auction RTM Cards', value: `**${rtmCards}**`, inline: true },
      { name: '💰 Remaining Purse', value: `**${formatLakhs(remPurse)}** / ${formatLakhs(team.totalPurseLakhs)}`, inline: true },
      {
        name: 'IRL IPL Limits',
        value: `Capped IND: **${cappedIndCount}/${DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS}** • Foreigner: **${osCount}/${season.maxOverseasRetentions}** • Uncapped IND: **${uncappedIndCount}/${DEFAULT_MAX_UNCAPPED_RETENTIONS}**`,
      },
      {
        name: `🇮🇳 Capped Indians (${cappedIndCount}/${DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS} used • ${eligible.sourceLabel})`,
        value: buildBucketField('CAPPED_IND'),
        inline: true,
      },
      {
        name: `✈️ Foreigners (${osCount}/${season.maxOverseasRetentions} used • ${eligible.sourceLabel})`,
        value: buildBucketField('OVERSEAS'),
        inline: true,
      },
      {
        name: `🌟 Uncapped Indians (${uncappedIndCount}/${DEFAULT_MAX_UNCAPPED_RETENTIONS} used)`,
        value: buildBucketField('UNCAPPED_IND'),
      }
    )
    .setFooter({
      text: `${season.retentionLocked ? '🔒 Retentions Locked' : '🟢 Open'} • Stat-based pricing capped at ${formatLakhs(MAX_RETENTION_PRICE_LAKHS)} • Use /release <name> to undo`,
    });

  await replySource(src, { embeds: [embed] });
}

export async function cmdRetain(
  src: CommandSource,
  playerQuery?: string,
  priceArg?: string,
  teamArg?: string
): Promise<void> {
  if (!playerQuery) {
    await cmdRetainables(src, teamArg);
    return;
  }

  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await getOrCreateActiveSeason(guildId);
  const admin = isStaffOrAdmin(src, config.staffRoleId);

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
  if (res.success && res.trackerPayload) {
    await logRetentionTrackerEvent({
      client: src.client,
      guildId,
      ...res.trackerPayload,
    });
  }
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
  if (res.success && res.trackerPayload) {
    await logReleaseTrackerEvent({
      client: src.client,
      guildId,
      ...res.trackerPayload,
    });
  }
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
        `**${b.name} (${b.count}/${season.maxRetentions}${season.rtmEnabled ? ` • 🪪 ${b.rtmCardsLeft} RTM` : ''}) - ${formatLakhs(b.spentLakhs)}**\n${b.lines.length > 0 ? b.lines.join('\n') : `*0 retained — full ${season.maxRetentions} RTMs in auction!*`}`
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
    motto: def?.motto || 'CricVerse',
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

export type TacticsTabKey = 'MAIN' | 'PHASE' | 'BOWLERS' | 'OVERS' | 'CONDITION';
export type TacticsPhaseTab = 'PP' | 'MID' | 'DEATH';

export interface BuildTacticsOptions {
  tab?: TacticsTabKey;
  phase?: TacticsPhaseTab;
  bowlerTarget?: string;
  overBowlerId?: string;
}

const BATTING_TEMPO_OPTIONS: Array<{ label: string; value: PhaseBattingAggression; emoji: string; desc: string }> = [
  { label: 'Ultra Aggressive', value: 'ULTRA_AGGRESSIVE', emoji: '💥', desc: 'Max boundaries & blitz tempo' },
  { label: 'Aggressive', value: 'AGGRESSIVE', emoji: '🔥', desc: 'High intent positive strokeplay' },
  { label: 'Balanced', value: 'BALANCED', emoji: '⚖️', desc: 'Rotate strike & punish loose balls' },
  { label: 'Anchor', value: 'ANCHOR', emoji: '🛡️', desc: 'Protect wicket & consolidate' },
];

const BOWL_PLAN_OPTIONS: Array<{ label: string; value: PhaseBowlingPlan; emoji: string; desc: string }> = [
  { label: 'Wicket Hunt', value: 'WICKET_HUNT', emoji: '💥', desc: 'Attacking lines chasing breakthroughs' },
  { label: 'Balanced', value: 'BALANCED', emoji: '⚖️', desc: 'Standard wicket & economy mix' },
  { label: 'Contain', value: 'CONTAIN', emoji: '🛡️', desc: 'Defensive fields to choke boundary runs' },
  { label: 'Spin Choke', value: 'SPIN_CHOKE', emoji: '🌀', desc: 'Strangle middle overs with dot-ball pressure' },
  { label: 'Yorker Death', value: 'YORKER_DEATH', emoji: '🎯', desc: 'Yorkers, slower balls & boundary protection' },
];

function buildBattingTempoRow(
  teamId: string,
  fieldKey: 'powerplayBat' | 'middleBat' | 'deathBat',
  phaseLabel: string,
  current: PhaseBattingAggression
): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`tac:${fieldKey}:${teamId}`)
      .setPlaceholder(`${phaseLabel} Batting: ${current}`)
      .addOptions(
        BATTING_TEMPO_OPTIONS.map((opt) => ({
          label: `${opt.emoji} ${phaseLabel}: ${opt.label}`,
          value: opt.value,
          description: opt.desc,
          default: current === opt.value,
        }))
      )
  );
}

function formatTeamFormBadges(formJson: string | null | undefined): string {
  try {
    const arr = formJson ? (JSON.parse(formJson) as string[]) : [];
    if (!Array.isArray(arr) || arr.length === 0) return '🆕 Season Opener *(No recent matches)*';
    return arr
      .slice(-5)
      .map((r) => (r === 'W' ? '🟢W' : r === 'L' ? '🔴L' : '🟡T'))
      .join(' ');
  } catch {
    return '🆕 Season Opener';
  }
}

function formatFieldOptionShort(opt: FieldSettingOption): string {
  if (opt === 'FOLLOW_PHASE') return 'Follow Phase';
  return FIELD_PRESET_MAP[opt]?.shortTag || opt;
}

function formatLineOptionShort(opt: BowlingLineOption): string {
  if (opt === 'FOLLOW_PHASE') return 'Follow Phase';
  return BOWLING_LINE_MAP[opt]?.shortTag || opt;
}

/**
 * Generates a balanced 20-over pre-match bowling blueprint across top squad bowlers
 * obeying 4-over caps, non-consecutive overs, and phase Pace/Spin specialization.
 */
export function computeBalancedOverBowlerPlan(
  candidates: Array<{
    id: string;
    bowlingCategory: string;
    bowlingOvr: number;
    paceSwing: number;
    paceDeath: number;
    spinTurn: number;
  }>
): Record<string, string> {
  const pool = candidates.slice(0, 6);
  if (pool.length === 0) return {};
  const maxQuota = pool.length >= 5 ? 4 : Math.ceil(20 / pool.length);
  const counts = new Map<string, number>();
  const out: Record<string, string> = {};
  let prevId: string | null = null;

  for (let ov = 1; ov <= 20; ov++) {
    const phase = getOverPhaseKey(ov, 20);
    const eligible = pool.filter((b) => (counts.get(b.id) ?? 0) < maxQuota && b.id !== prevId);
    const fallbackEligible = eligible.length > 0 ? eligible : pool.filter((b) => (counts.get(b.id) ?? 0) < maxQuota);
    if (fallbackEligible.length === 0) break;

    const maxSafeRemAfter = Math.ceil((20 - ov) / 2);
    const urgent = pool.filter((b) => b.id !== prevId && maxQuota - (counts.get(b.id) ?? 0) > maxSafeRemAfter);
    const consider = urgent.length > 0 ? urgent : fallbackEligible;

    consider.sort((a, b) => {
      const score = (x: typeof a) => {
        const rem = maxQuota - (counts.get(x.id) ?? 0);
        const isSpin = x.bowlingCategory === 'SPIN';
        let phaseBonus = 0;
        if (phase === 'PP') phaseBonus = isSpin ? -10 : 18 + x.paceSwing * 0.25;
        else if (phase === 'MID') phaseBonus = isSpin ? 22 + x.spinTurn * 0.25 : 2;
        else phaseBonus = isSpin ? -14 : 20 + x.paceDeath * 0.3;
        return x.bowlingOvr + phaseBonus + rem * 4;
      };
      return score(b) - score(a);
    });

    const chosen = consider[0];
    out[String(ov)] = chosen.id;
    counts.set(chosen.id, (counts.get(chosen.id) ?? 0) + 1);
    prevId = chosen.id;
  }

  return out;
}

export async function buildTacticsMessagePayload(teamId: string, opts: BuildTacticsOptions = {}) {
  const tab: TacticsTabKey = opts.tab || 'MAIN';
  const activePhase: TacticsPhaseTab = opts.phase || 'PP';

  const team = await prisma.franchiseTeam.findUniqueOrThrow({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  const t: TeamTacticsConfig = parseTeamTactics(team.tacticsJson);

  const storedXiIds = parseJsonIdList(team.playingXiJson);
  const autoPick = buildAutoPlayingXi(team.roster);
  const xiIds: string[] = storedXiIds.length >= 11 ? storedXiIds.slice(0, 11) : autoPick.xi.map((p) => p.id);
  const xiSet = new Set(xiIds);
  const playerById = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const xiPlayers = xiIds.map((id) => playerById.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const impactSub = autoPick.impactSubs[0] || null;

  const bowlerCandidates = [...team.roster]
    .filter(
      (r) =>
        xiSet.has(r.playerId)
          ? r.player.bowlingOvr >= 48 || r.player.primaryRole === 'BOWLER' || r.player.primaryRole === 'ALL_ROUNDER'
          : r.player.bowlingOvr >= 60 || r.player.primaryRole === 'BOWLER'
    )
    .sort((a, b) => {
      const aXi = xiSet.has(a.playerId) ? 0 : 1;
      const bXi = xiSet.has(b.playerId) ? 0 : 1;
      return aXi - bXi || b.player.bowlingOvr - a.player.bowlingOvr;
    })
    .slice(0, 15)
    .map((r) => r.player);

  const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`tacnav:MAIN:${team.id}`).setLabel('Overview').setEmoji('🏏').setStyle(tab === 'MAIN' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:PHASE:${team.id}`).setLabel('Phase Tactics').setEmoji('🗺️').setStyle(tab === 'PHASE' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:BOWLERS:${team.id}`).setLabel('Pace/Spin & Bowler').setEmoji('🎯').setStyle(tab === 'BOWLERS' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:OVERS:${team.id}`).setLabel('Over 1-20 Plan').setEmoji('📅').setStyle(tab === 'OVERS' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:CONDITION:${team.id}`).setLabel('Form & Fitness').setEmoji('🩺').setStyle(tab === 'CONDITION' ? ButtonStyle.Primary : ButtonStyle.Secondary)
  );

  if (tab === 'PHASE') {
    const phaseName = activePhase === 'PP' ? 'Powerplay (Overs 1–6)' : activePhase === 'MID' ? 'Middle (Overs 7–15)' : 'Death (Overs 16–20)';
    const phaseFieldKey = activePhase === 'PP' ? 'powerplayField' : activePhase === 'MID' ? 'middleField' : 'deathField';
    const phaseLineKey = activePhase === 'PP' ? 'powerplayLine' : activePhase === 'MID' ? 'middleLine' : 'deathLine';
    const phaseBowlKey = activePhase === 'PP' ? 'powerplayBowl' : activePhase === 'MID' ? 'middleBowl' : 'deathBowl';
    const curField = t[phaseFieldKey];
    const curLine = t[phaseLineKey];
    const curBowl = t[phaseBowlKey];

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`🗺️ Phase Tactics — ${team.emoji} ${team.name} | Editing: ${phaseName}`)
      .setDescription(
        `Configure automatic **2D Field Presets, Bowling Lines & Plans** per phase. If you're offline during a match, your team shifts tactics automatically every phase!\n` +
          `*Default smart tactics already work automatically for casual play.*`
      )
      .addFields(
        {
          name: '🔥 Powerplay (1–6)',
          value: `Field: **${FIELD_PRESET_MAP[t.powerplayField].shortTag}**\nLine: **${BOWLING_LINE_MAP[t.powerplayLine].shortTag}**\nPlan: **${t.powerplayBowl}**`,
          inline: true,
        },
        {
          name: '🧠 Middle (7–15)',
          value: `Field: **${FIELD_PRESET_MAP[t.middleField].shortTag}**\nLine: **${BOWLING_LINE_MAP[t.middleLine].shortTag}**\nPlan: **${t.middleBowl}**`,
          inline: true,
        },
        {
          name: '💀 Death (16–20)',
          value: `Field: **${FIELD_PRESET_MAP[t.deathField].shortTag}**\nLine: **${BOWLING_LINE_MAP[t.deathLine].shortTag}**\nPlan: **${t.deathBowl}**`,
          inline: true,
        }
      );

    const rowPhaseBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`tacphase:PP:${team.id}`).setLabel('Powerplay (1-6)').setEmoji('🔥').setStyle(activePhase === 'PP' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`tacphase:MID:${team.id}`).setLabel('Middle (7-15)').setEmoji('🧠').setStyle(activePhase === 'MID' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`tacphase:DEATH:${team.id}`).setLabel('Death (16-20)').setEmoji('💀').setStyle(activePhase === 'DEATH' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`tacbtn:preview_phase:${team.id}:${activePhase}`).setLabel('2D Field Preview').setEmoji('🗺️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`tacbtn:reset_defaults:${team.id}`).setLabel('Smart Defaults').setEmoji('♻️').setStyle(ButtonStyle.Danger)
    );

    const rowField = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tac:${phaseFieldKey}:${team.id}:${activePhase}`)
        .setPlaceholder(`${activePhase} Field: ${FIELD_PRESET_MAP[curField].label}`)
        .addOptions(
          FIELD_PRESET_ORDER.map((k) => {
            const def = FIELD_PRESET_MAP[k];
            return {
              label: `${def.emoji} ${activePhase} Field: ${def.label}`.slice(0, 95),
              value: def.key,
              description: def.summary.slice(0, 95),
              default: curField === def.key,
            };
          })
        )
    );

    const rowLine = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tac:${phaseLineKey}:${team.id}:${activePhase}`)
        .setPlaceholder(`${activePhase} Line: ${BOWLING_LINE_MAP[curLine].label}`)
        .addOptions(
          BOWLING_LINE_ORDER.map((k) => {
            const def = BOWLING_LINE_MAP[k];
            return {
              label: `${def.emoji} ${activePhase} Line: ${def.label}`.slice(0, 95),
              value: def.key,
              description: def.summary.slice(0, 95),
              default: curLine === def.key,
            };
          })
        )
    );

    const rowBowl = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tac:${phaseBowlKey}:${team.id}:${activePhase}`)
        .setPlaceholder(`${activePhase} Plan: ${curBowl}`)
        .addOptions(
          BOWL_PLAN_OPTIONS.map((opt) => ({
            label: `${opt.emoji} ${activePhase} Plan: ${opt.label}`,
            value: opt.value,
            description: opt.desc,
            default: curBowl === opt.value,
          }))
        )
    );

    return { embeds: [embed], components: [rowPhaseBtns, rowField, rowLine, rowBowl, navRow] };
  }

  if (tab === 'BOWLERS') {
    const validTarget =
      opts.bowlerTarget &&
      (opts.bowlerTarget === 'PACE' ||
        opts.bowlerTarget === 'SPIN' ||
        bowlerCandidates.some((b) => b.id === opts.bowlerTarget))
        ? opts.bowlerTarget
        : 'PACE';

    const targetBowler =
      validTarget !== 'PACE' && validTarget !== 'SPIN' ? bowlerCandidates.find((b) => b.id === validTarget) || null : null;

    const currentTargetField: FieldSettingOption =
      validTarget === 'PACE'
        ? t.paceField
        : validTarget === 'SPIN'
        ? t.spinField
        : t.bowlerPlans[validTarget]?.fieldSetting || 'FOLLOW_PHASE';

    const currentTargetLine: BowlingLineOption =
      validTarget === 'PACE'
        ? t.paceLine
        : validTarget === 'SPIN'
        ? t.spinLine
        : t.bowlerPlans[validTarget]?.bowlingLine || 'FOLLOW_PHASE';

    const targetTitle =
      validTarget === 'PACE'
        ? '⚡ Pace Bowlers Default (Overs 1–15)'
        : validTarget === 'SPIN'
        ? '🌀 Spin Bowlers Default (Overs 1–15)'
        : `🎯 ${targetBowler?.name || 'Bowler'} (${targetBowler?.bowlingCategory || 'BOWL'})`;

    const customListLines = bowlerCandidates.slice(0, 12).map((b) => {
      const bp = t.bowlerPlans[b.id];
      const tag = xiSet.has(b.id) ? 'XI' : 'Bench';
      const styleIcon = b.bowlingCategory === 'SPIN' ? '🌀' : '⚡';
      if (bp && (bp.fieldSetting !== 'FOLLOW_PHASE' || bp.bowlingLine !== 'FOLLOW_PHASE')) {
        return `${styleIcon} **${b.name}** (${tag} • ${b.bowlingOvr}): \`${formatFieldOptionShort(bp.fieldSetting || 'FOLLOW_PHASE')}\` • \`${formatLineOptionShort(bp.bowlingLine || 'FOLLOW_PHASE')}\``;
      }
      const eff = resolvePlannedOverTactics({ tactics: t, overNumber: b.bowlingCategory === 'SPIN' ? 10 : 3, maxOversPerSide: 20, bowler: b });
      return `${styleIcon} ${b.name} (${tag} • ${b.bowlingOvr}): *Auto* → \`${FIELD_PRESET_MAP[eff.fieldSetting].shortTag}\` / \`${BOWLING_LINE_MAP[eff.bowlingLine].shortTag}\``;
    });

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`🎯 Bowler Type & Per-Bowler Field Tactics — ${team.emoji} ${team.code}`)
      .setDescription(
        `**Currently Editing:** **${targetTitle}**\n` +
          `Field: \`${formatFieldOptionShort(currentTargetField)}\` • Line: \`${formatLineOptionShort(currentTargetLine)}\`\n` +
          `*Priority: Per-Bowler Override > Pace/Spin Type (Overs 1–15) > Phase Plan*\n\n` +
          `**Type Defaults:**\n` +
          `• ⚡ Pace Default: \`${formatFieldOptionShort(t.paceField)}\` / \`${formatLineOptionShort(t.paceLine)}\`\n` +
          `• 🌀 Spin Default: \`${formatFieldOptionShort(t.spinField)}\` / \`${formatLineOptionShort(t.spinLine)}\`\n\n` +
          `**Squad Bowler Field Plans:**\n` +
          (customListLines.length > 0 ? customListLines.join('\n') : '*No squad bowlers drafted yet.*')
      );

    const targetOptions = [
      {
        label: '⚡ PACE DEFAULT (All Fast Bowlers • Overs 1–15)',
        value: 'PACE',
        description: `Current: ${formatFieldOptionShort(t.paceField)} / ${formatLineOptionShort(t.paceLine)}`.slice(0, 95),
        default: validTarget === 'PACE',
      },
      {
        label: '🌀 SPIN DEFAULT (All Spinners • Overs 1–15)',
        value: 'SPIN',
        description: `Current: ${formatFieldOptionShort(t.spinField)} / ${formatLineOptionShort(t.spinLine)}`.slice(0, 95),
        default: validTarget === 'SPIN',
      },
      ...bowlerCandidates.map((b) => {
        const bp = t.bowlerPlans[b.id];
        const status = bp ? `Custom: ${formatFieldOptionShort(bp.fieldSetting || 'FOLLOW_PHASE')}` : 'Auto (Follows Type/Phase)';
        return {
          label: `${b.bowlingCategory === 'SPIN' ? '🌀' : '⚡'} ${b.name} (${xiSet.has(b.id) ? 'XI' : 'Bench'} • BWL ${b.bowlingOvr})`.slice(0, 95),
          value: b.id,
          description: status.slice(0, 95),
          default: validTarget === b.id,
        };
      }),
    ];

    const rowPickTarget = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacsel:bowler:${team.id}`)
        .setPlaceholder(`Select Pace, Spin, or Individual Bowler`)
        .addOptions(targetOptions.slice(0, 25))
    );

    const rowTargetField = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacbowler:field:${team.id}:${validTarget}`)
        .setPlaceholder(`Field for Target: ${formatFieldOptionShort(currentTargetField)}`)
        .addOptions([
          {
            label: '📋 Follow Phase Plan (Auto)',
            value: 'FOLLOW_PHASE',
            description: 'Inherit Powerplay / Middle / Death phase field automatically',
            default: currentTargetField === 'FOLLOW_PHASE',
          },
          ...FIELD_PRESET_ORDER.map((k) => {
            const def = FIELD_PRESET_MAP[k];
            return {
              label: `${def.emoji} ${def.label}`.slice(0, 95),
              value: def.key,
              description: def.summary.slice(0, 95),
              default: currentTargetField === def.key,
            };
          }),
        ])
    );

    const rowTargetLine = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacbowler:line:${team.id}:${validTarget}`)
        .setPlaceholder(`Line for Target: ${formatLineOptionShort(currentTargetLine)}`)
        .addOptions([
          {
            label: '📋 Follow Phase Plan (Auto)',
            value: 'FOLLOW_PHASE',
            description: 'Inherit Powerplay / Middle / Death phase bowling line automatically',
            default: currentTargetLine === 'FOLLOW_PHASE',
          },
          ...BOWLING_LINE_ORDER.map((k) => {
            const def = BOWLING_LINE_MAP[k];
            return {
              label: `${def.emoji} ${def.label}`.slice(0, 95),
              value: def.key,
              description: def.summary.slice(0, 95),
              default: currentTargetLine === def.key,
            };
          }),
        ])
    );

    const rowTargetBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`tacbtn:preview_bowler:${team.id}:${validTarget}`).setLabel('Preview Target 2D Map').setEmoji('🗺️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`tacbtn:clear_bowler:${team.id}:${validTarget}`).setLabel('Reset Target to Auto').setEmoji('🧹').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [rowPickTarget, rowTargetField, rowTargetLine, rowTargetBtns, navRow] };
  }

  if (tab === 'OVERS') {
    const activeOverBowler =
      opts.overBowlerId === 'AUTO' || (opts.overBowlerId && bowlerCandidates.some((b) => b.id === opts.overBowlerId))
        ? opts.overBowlerId
        : bowlerCandidates[0]?.id || 'AUTO';

    const overCounts = new Map<string, number>();
    const consecutiveWarnings: string[] = [];
    for (let ov = 1; ov <= 20; ov++) {
      const pid = t.overBowlerPlan[String(ov)];
      if (!pid) continue;
      overCounts.set(pid, (overCounts.get(pid) ?? 0) + 1);
      if (ov > 1 && t.overBowlerPlan[String(ov - 1)] === pid) {
        const nm = playerById.get(pid)?.name || 'Bowler';
        consecutiveWarnings.push(`Ov ${ov - 1}-${ov} (${nm})`);
      }
    }
    const overQuotaWarnings = Array.from(overCounts.entries())
      .filter(([, cnt]) => cnt > 4)
      .map(([pid, cnt]) => `${playerById.get(pid)?.name || 'Bowler'} (${cnt}/4 ov)`);

    const formatPhaseBlock = (start: number, end: number) => {
      const items: string[] = [];
      for (let ov = start; ov <= end; ov++) {
        const pid = t.overBowlerPlan[String(ov)];
        const b = pid ? playerById.get(pid) : null;
        items.push(`\`Ov${String(ov).padStart(2, '0')}\`: ${b ? `**${b.name.split(' ').slice(-1)[0]}**` : '*Auto*'}`);
      }
      return items.join(' • ');
    };

    const quotaSummary = bowlerCandidates
      .slice(0, 7)
      .map((b) => `• ${b.bowlingCategory === 'SPIN' ? '🌀' : '⚡'} **${b.name}**: **${overCounts.get(b.id) ?? 0}/4** ov`)
      .join('\n');

    const warningsText = [
      overQuotaWarnings.length > 0 ? `⚠️ **Quota Exceeded (>4 ov):** ${overQuotaWarnings.join(', ')}` : null,
      consecutiveWarnings.length > 0 ? `⚠️ **Back-to-Back Overs:** ${consecutiveWarnings.join(', ')}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    const selectedBowlerObj = activeOverBowler === 'AUTO' ? null : playerById.get(activeOverBowler) || null;
    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`📅 Over 1–20 Bowler Planner — ${team.emoji} ${team.code}`)
      .setDescription(
        `**Currently Assigning:** ${selectedBowlerObj ? `🎯 **${selectedBowlerObj.name}** *(pick up to 4 overs below)*` : '🤖 **Auto-Captain (Unassign Selected Overs)**'}\n` +
          `*Any unassigned overs (or unavailable bowlers due to quota/back-to-back) are filled smartly by Auto-Captain.*\n\n` +
          `🔥 **Powerplay (1–6):**\n${formatPhaseBlock(1, 6)}\n\n` +
          `🧠 **Middle (7–15):**\n${formatPhaseBlock(7, 15)}\n\n` +
          `💀 **Death (16–20):**\n${formatPhaseBlock(16, 20)}` +
          (warningsText ? `\n\n${warningsText}` : '')
      )
      .addFields({
        name: '📊 Bowler Over Allocation',
        value: quotaSummary || 'No bowlers in squad yet.',
      });

    const bowlerPickerOptions = [
      {
        label: '🤖 Auto-Captain (Clear / Unassign Overs)',
        value: 'AUTO',
        description: 'Return chosen overs back to dynamic AI rotation',
        default: activeOverBowler === 'AUTO',
      },
      ...bowlerCandidates.map((b) => ({
        label: `${b.bowlingCategory === 'SPIN' ? '🌀' : '⚡'} ${b.name} (BWL ${b.bowlingOvr}) — ${overCounts.get(b.id) ?? 0}/4 ov`.slice(0, 95),
        value: b.id,
        description: `${xiSet.has(b.id) ? 'Active XI' : 'Bench'} • ${b.bowlingCategory}`.slice(0, 95),
        default: activeOverBowler === b.id,
      })),
    ];

    const rowPickBowler = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacsel:overbowler:${team.id}`)
        .setPlaceholder(selectedBowlerObj ? `Assigning: ${selectedBowlerObj.name}` : 'Assigning: Auto-Captain Clear')
        .addOptions(bowlerPickerOptions.slice(0, 25))
    );

    const overOptions = Array.from({ length: 20 }, (_, i) => {
      const ov = i + 1;
      const phase = getOverPhaseKey(ov, 20);
      const pid = t.overBowlerPlan[String(ov)];
      const curName = pid ? playerById.get(pid)?.name || 'Assigned' : 'Auto-Captain';
      return {
        label: `Over ${ov} (${phase}) — ${curName}`.slice(0, 95),
        value: String(ov),
        description: pid ? `Currently assigned to ${curName}` : 'Unassigned (Auto-Captain selects dynamically)',
      };
    });

    const rowAssignOvers = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacovers:assign:${team.id}:${activeOverBowler}`)
        .setPlaceholder(
          selectedBowlerObj
            ? `Pick 1–4 Overs to give to ${selectedBowlerObj.name}`
            : 'Pick Overs to reset back to Auto-Captain'
        )
        .setMinValues(1)
        .setMaxValues(activeOverBowler === 'AUTO' ? 20 : 4)
        .addOptions(overOptions)
    );

    const rowOverBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`tacbtn:autofill_overs:${team.id}`).setLabel('Auto-Fill Smart 20 Overs').setEmoji('⚡').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`tacbtn:clear_overs:${team.id}`).setLabel('Clear All Over Plans').setEmoji('🧹').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [rowPickBowler, rowAssignOvers, rowOverBtns, navRow] };
  }

  if (tab === 'CONDITION') {
    const liveCondSnapshot = getActiveLiveConditionSnapshotForTeam(team.id);
    const formDisplay = formatTeamFormBadges(team.formJson);

    const xiLines = xiPlayers.map((p, idx) => {
      const isBowler = p.bowlingOvr >= 50 || p.primaryRole === 'BOWLER' || p.primaryRole === 'ALL_ROUNDER';
      const liveCond = liveCondSnapshot?.conditionsByPlayerId.get(p.id);
      const effOvr = p.overallRating + (liveCond?.ovrDelta ?? 0);
      const condBadge = liveCond
        ? `${liveCond.emoji} **${liveCond.label}** (${liveCond.ovrDelta >= 0 ? `+${liveCond.ovrDelta}` : liveCond.ovrDelta}) → Eff **${effOvr}**`
        : `Temp **${p.temperament}** • Range \`${Math.max(40, p.overallRating - 6)}–${Math.min(99, p.overallRating + 5)}\``;

      let planHint = '';
      if (isBowler) {
        const eff = resolvePlannedOverTactics({ tactics: t, overNumber: p.bowlingCategory === 'SPIN' ? 10 : 3, maxOversPerSide: 20, bowler: p });
        const ovs = Object.entries(t.overBowlerPlan)
          .filter(([, pid]) => pid === p.id)
          .map(([k]) => `Ov${k}`)
          .join(',');
        planHint = ` | ${p.bowlingCategory === 'SPIN' ? '🌀' : '⚡'} \`${FIELD_PRESET_MAP[eff.fieldSetting].shortTag}\`${ovs ? ` (${ovs})` : ''}`;
      }
      return `**${idx + 1}. ${p.name}** (${formatPlayerRoleTag(p)} • OVR ${p.overallRating})\n┗ ${condBadge}${planHint}`;
    });

    const avgXiOvr =
      xiPlayers.length > 0 ? (xiPlayers.reduce((s, p) => s + p.overallRating, 0) / xiPlayers.length).toFixed(1) : 'N/A';

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`🩺 Team Form & Player Conditions — ${team.emoji} ${team.name}`)
      .setDescription(
        `• **Recent Form (Last 5):** ${formDisplay}\n` +
          `• **Season Record:** **${team.won}W - ${team.lost}L** (${team.points} pts) • **Home Pitch:** \`${team.homePitchType}\` • **XI Avg OVR:** \`${avgXiOvr}\`\n` +
          `• **5-Tier Matchday Condition Scale:** \`🟢 Very Good (+5)\` • \`🟩 Good (+3)\` • \`🟡 Medium (0)\` • \`🟠 Bad (-3)\` • \`🔴 Very Bad (-6)\`\n` +
          (liveCondSnapshot
            ? `🔴 **LIVE MATCH ACTIVE** (\`${liveCondSnapshot.matchRunId}\`) — Showing real-time matchday condition rolls!\n\n`
            : `📋 *Matchday conditions roll automatically before Ball 1 weighted by Temperament & Role.*\n\n`) +
          (xiLines.length > 0 ? xiLines.join('\n') : '*No Playing XI configured yet — use `/lineup auto`.*').slice(0, 3200)
      );
    const benchLines = team.roster
      .filter((r) => !xiSet.has(r.playerId) && r.playerId !== impactSub?.id)
      .slice(0, 8)
      .map((r) => {
        const p = r.player;
        const liveCond = liveCondSnapshot?.conditionsByPlayerId.get(p.id);
        const effOvr = p.overallRating + (liveCond?.ovrDelta ?? 0);
        const badge = liveCond ? `${liveCond.emoji} Eff ${effOvr}` : `Temp ${p.temperament}`;
        return `• **${p.name}** (${formatPlayerRoleTag(p)} • OVR ${p.overallRating} • ${badge})`;
      });
    if (impactSub) {
      embed.addFields({
        name: '⚡ Impact Sub Standby',
        value: `**${impactSub.name}** (${formatPlayerRoleTag(impactSub)} • OVR ${impactSub.overallRating} • BAT ${impactSub.battingOvr} / BWL ${impactSub.bowlingOvr})`,
      });
    }
    if (benchLines.length > 0) {
      embed.addFields({
        name: '🪑 Bench & Reserves Condition Snapshot',
        value: benchLines.join('\n').slice(0, 1020),
      });
    }

    const rowCondBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`tacbtn:refresh_cond:${team.id}`).setLabel('Refresh Form & Live Conditions').setEmoji('🔄').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`tacbtn:reset_defaults:${team.id}`).setLabel('Reset Tactics to Defaults').setEmoji('♻️').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [rowCondBtns, navRow] };
  }

  // Default tab: MAIN (Overview & Batting/Impact)
  const formDisplay = formatTeamFormBadges(team.formJson);
  const bowlerPlanCount = Object.keys(t.bowlerPlans).length;
  const scheduledOversCount = Object.keys(t.overBowlerPlan).length;

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🧠 Tactical Control Room — ${team.emoji} ${team.name}`)
    .setDescription(
      `Your pre-match tactics run **automatically even when you are offline** — and during live matches you can override **on-the-spot** or click **📋 Follow Pre-Plan** anytime!\n` +
        `• **Team Form:** ${formDisplay} • **Record:** ${team.won}W-${team.lost}L (${team.points} pts)`
    )
    .addFields(
      {
        name: '🏏 Phase Batting & Plans',
        value:
          `• **PP (1–6):** Bat \`${t.powerplayBat}\` • Bowl \`${t.powerplayBowl}\`\n` +
          `• **Mid (7–15):** Bat \`${t.middleBat}\` • Bowl \`${t.middleBowl}\`\n` +
          `• **Death (16–20):** Bat \`${t.deathBat}\` • Bowl \`${t.deathBowl}\`\n` +
          `• **Impact Sub:** \`${t.impactSubMode}\``,
        inline: true,
      },
      {
        name: '🗺️ Auto Fields, Lines & Schedule',
        value:
          `• **PP Field:** \`${FIELD_PRESET_MAP[t.powerplayField].shortTag}\` + \`${BOWLING_LINE_MAP[t.powerplayLine].shortTag}\`\n` +
          `• **Mid Field:** \`${FIELD_PRESET_MAP[t.middleField].shortTag}\` + \`${BOWLING_LINE_MAP[t.middleLine].shortTag}\`\n` +
          `• **Death Field:** \`${FIELD_PRESET_MAP[t.deathField].shortTag}\` + \`${BOWLING_LINE_MAP[t.deathLine].shortTag}\`\n` +
          `• **Pace / Spin:** \`${formatFieldOptionShort(t.paceField)}\` / \`${formatFieldOptionShort(t.spinField)}\`\n` +
          `• **Custom:** \`${bowlerPlanCount} Bowler(s)\` • \`${scheduledOversCount}/20 Overs\``,
        inline: true,
      }
    );

  const rowBatPP = buildBattingTempoRow(team.id, 'powerplayBat', 'PP', t.powerplayBat);
  const rowBatMid = buildBattingTempoRow(team.id, 'middleBat', 'Mid', t.middleBat);
  const rowBatDeath = buildBattingTempoRow(team.id, 'deathBat', 'Death', t.deathBat);

  const rowImpact = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`tac:impactSubMode:${team.id}`)
      .setPlaceholder(`Impact Sub Rule: ${t.impactSubMode}`)
      .addOptions([
        { label: 'Impact Sub: Smart Auto', value: 'AUTO', description: 'Adapts dynamically to chase/collapse/defend', default: t.impactSubMode === 'AUTO' },
        { label: 'Impact Sub: Bat Deep', value: 'BAT_DEEP', description: 'Always prioritize extra batter sub', default: t.impactSubMode === 'BAT_DEEP' },
        { label: 'Impact Sub: Extra Bowler', value: 'EXTRA_BOWLER', description: 'Always prioritize specialist 6th bowler', default: t.impactSubMode === 'EXTRA_BOWLER' },
      ])
  );

  return { embeds: [embed], components: [rowBatPP, rowBatMid, rowBatDeath, rowImpact, navRow] };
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
