import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  GuildMember,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
} from 'discord.js';
import { prisma } from '../database/prisma.js';
import {
  FRANCHISE_MAP,
  IPL_FRANCHISES,
  LEAGUE_CATALOG,
  formatLeagueOriginFlag,
  getLeagueDefinition,
  getLeagueForTeamCode,
  isPlayerOverseasForLeague,
  resolveLeagueCode,
  resolveTeamCode,
  type PitchType,
} from '../config/teams.js';
import {
  BOWLING_LINE_MAP,
  BOWLING_LINE_ORDER,
  FIELD_PRESET_MAP,
  FIELD_PRESET_ORDER,
} from '../config/fieldPresets.js';
import {
  AUCTION_SET_LABELS,
  BOT_OWNER_ID,
  DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS,
  DEFAULT_MAX_UNCAPPED_RETENTIONS,
  MAX_RETENTION_PRICE_LAKHS,
  MAX_XI_OVERSEAS,
  PITCH_DESCRIPTIONS,
  classifyCoreRetentionBucket,
  computeStatBasedRetentionPriceLakhs,
  isNoRtmExpansionTeam,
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
import { renderPlayerFormTrendCard, renderSeasonFormBoardCard } from '../renderers/formRenderer.js';
import { getTeamLogoAttachment } from '../utils/teamAssets.js';
import { getPlayerPhotoUrl } from '../services/playerImageService.js';
import { syncEftpServerStructure } from '../services/serverSetupService.js';
import { buildGuidePanelPayload } from '../services/guideDeployService.js';
import {
  analyzeCompletedMatch,
  applyRecommendedTeamTactics,
  buildSquadAnalyzerPayload,
} from '../services/analyzerService.js';
import {
  deferIfSlash,
  getSourceGuildId,
  getSourceUser,
  isAuctioneerOrAdmin,
  isMemberAuctioneer,
  isOwnerUser,
  isStaffOrAdmin,
  replySource,
  type CommandSource,
} from '../utils/discordHelpers.js';
import { getBoundedMapEntry, setBoundedMapEntry } from '../utils/boundedCache.js';
import { getActiveLiveConditionSnapshotForTeam } from '../services/liveMatchConsole.js';
import {
  clampFormTier,
  defaultFallbackEmojiMap,
  getFormMeta,
  getSeasonFormOverview,
  parseRecentFormJson,
  resolveGuildFormEmojis,
} from '../services/formService.js';
import { getOrCreateActiveSeason, setGuildActiveSeason } from '../services/seasonService.js';
import {
  checkAndAutoUnlockNextLeague,
  getAllOpenTeamsAcrossUnlockedLeagues,
  getLeagueUnlockOverview,
  provisionLeagueDiscordSpace,
  resolveLeagueSeasonForContext,
  syncRegistrationBoardForGuild,
} from '../services/leagueUnlockService.js';
import { findPlayerByQuery, searchPlayers } from '../services/playerService.js';
import {
  CO_MANAGER_PRESETS,
  DUTY_META,
  MAX_CO_MANAGERS_PER_TEAM,
  assignOrUpdateTeamCoManager,
  formatTeamStaffInline,
  getEffectiveBidderId,
  isMemberAdvisor,
  parseCoManagers,
  removeTeamCoManager,
  resolveCoManagerPresetKey,
  resolveUserTeam,
  setTeamAdvisorAccess,
  submitManagerApplication,
  updateCoManagerDuties,
  type CoManagerPresetKey,
} from '../services/registrationService.js';
import {
  getEligiblePreviousSeasonPlayers,
  getSeasonRetentionSummary,
  releaseRetainedPlayer,
  retainPlayerForTeam,
} from '../services/retentionService.js';
import {
  buildTradeListEmbed,
  proposePlayerTrade,
  respondToPlayerTrade,
} from '../services/tradeService.js';
import {
  logIconPickTrackerEvent,
  logIconReleaseTrackerEvent,
  logReleaseTrackerEvent,
  logRetentionTrackerEvent,
} from '../services/auctionLogService.js';
import {
  buildIconBoardEmbed,
  buildIconListEmbed,
  pickFranchiseIcon,
  releaseFranchiseIcon,
} from '../services/iconService.js';
import {
  applyRosterStatBoosts,
  cancelFacilitySession,
  getAllowedDrillsForPlayer,
  getTeamFacilityState,
  HARD_MAX_PLAYER_ATTR,
  MAX_MEDICAL_BEDS_PER_TEAM,
  MAX_PLAYER_SEASON_BOOSTS,
  MAX_SINGLE_STAT_BOOST,
  MAX_TRAINING_SLOTS_PER_TEAM,
  parseStatBoostsJson,
  resolveTrainingDrillKey,
  startMedicalSession,
  startTrainingSession,
  TRAINING_DRILL_MAP,
  TRAINING_FATIGUE_BLOCK_AT,
  TRAINING_FATIGUE_GAIN,
  type TrainableStatKey,
} from '../services/facilityService.js';
import {
  assignTeamLeadershipRole,
  autoConfigurePlayingXi,
  buildAutoPlayingXi,
  getOverPhaseKey,
  getTeamWithSquad,
  loadTacticsPreset,
  parseJsonIdList,
  parseTeamTactics,
  resolveAuthorizedTeam,
  resolvePlannedOverTactics,
  resolveScenarioBaseSheet,
  resolveTeamXiAndSubs,
  saveTacticsPreset,
  setPlayingXiFromIds,
  setPlayingXiFromNames,
  TACTICS_PRESET_SLOTS,
  type BatterIntentOption,
  type BatterTempoOption,
  type BowlerPlanOption,
  type BowlingLineOption,
  type FieldSettingOption,
  type ImpactScenarioKey,
  type PhaseBattingAggression,
  type PhaseBowlingPlan,
  type SituationalImpactPlan,
  type TacticsPresetSlot,
  type TacticsPresetSlotKey,
  type TeamTacticsConfig,
} from '../services/squadService.js';

export async function cmdHelp(src: CommandSource): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle('🏏 CricVerse — IPL Team Manager Simulator')
    .setDescription('All commands work with **Slash (`/`)** or **Prefix (`-`)**!')
    .addFields(
      {
        name: '📝 Registration, Retentions & Icon Legends',
        value:
          '• `/register <team> [note]` (`-register mi`)\n' +
          '• `/teams` (`-teams`) — View all IPL franchises, managers & purses\n' +
          '• `/icon list [team]` / `/icon change <player>` / `/icon pick <player>` / `/icon release` / `/icon board` (`-icon ...`) — Draft or swap **1 calibrated 91–92 OVR Legend**! (Admins: `/icon toggle`)\n' +
          '• `/retainables [team]` (`-retainables mi`, `-eligible`) — See players you can retain & ₹ prices *(KTK & RPS pick from Unassigned Pools, 0 RTMs)*\n' +
          '• `/retain <player> [price]` (`-retain Rohit Sharma`) — Retain an eligible player\n' +
          '• `/release <player>` (`-release ...`) — Undo retention before lock\n' +
          '• `/retentions` (`-retentions`) — All-team Mega Retention Board',
      },
      {
        name: '🔍 Real Player Database, Help & Team Info (0–100 Ratings)',
        value:
          '• `/staff` (`-staff`, `-helpers`, `-advisors`) — See **Owner, Head Admins, Auctioneers, Advisors & Friendly Hosts** *(5m cooldown)*\n' +
          '• `/player view <name>` (`-player Jasprit Bumrah`) — Meridian Stats Card + real photo\n' +
          '• `/player search [query] [role] [origin] [set]` (`-players ...`)\n' +
          '• `/team [code]` (`-team mi`) — Official Logo, Motto, Stadium, Purse & Star Showcase\n' +
          '• `/guide [section]` (`-guide`) — Interactive **Beginner Manual & 60-Second Quick Start**',
      },
      {
        name: '🔨 Live Mega Auction (IPL Pools, AI Helper & Unsold Picks)',
        value:
          '• `/auction pools [pool]` (`-pools [m1|ba1|fa1]`) — Browse Auction Pools & live player counts\n' +
          '• `/auction pick [pool]` (`-pick`) & `/auction nominate` (`-nominate`) — Shortlist wanted pool/unsold players *(write fallbacks: `-nextpool`, `-reauction`, `-halt`)*\n' +
          '• `/auction helper [player]` (`-aihelper [player|targets|bargains]`) — **Smart AI Strategist:** squad gaps, ₹20L/slot reserve cap & bid verdicts!\n' +
          '• `/auction rtm` (`-rtm yes|no|hold|+1cr`) — **40s RTM Decision** via **Chat (`yes`/`no`), Buttons, or Write Command**\n' +
          '• `/auction start [pool]` / `/auction continue` / `/auction stop` / `/auction next [player|pool]` / `/auction player [name]` (`-call [name]`)\n' +
          '• **Only `@🔨 Auction Bidder` bids:** Type a number (`2`, `4.5`, `50l`, `150`) in `#auction-hall` (delegate via `/auction bidder`)\n' +
          '• Write Controls: `-sold` • `-unsold` • `-pause` • `-continue` • `-status` • `-sneakpeek`',
      },
      {
        name: '🔒 Squad, Co-Managers, Training & Tactics',
        value:
          '• `/squad [team]` (`-squad csk`) — Full roster, staff & purse\n' +
          '• `/trade propose|list|accept|reject|cancel` (`-trade ...`) — **Trade Window!** Swap players or do cash deals cleanly inside `#player-trades`\n' +
          '• `/comanager [assign|work|remove|leave]` (`-comanager`) — Appoint Co-Managers & distribute Auction, Retentions, Lineup & Tactics duties!\n' +
          '• `/lineup builder` / `/lineup order` (`-lineup edit`, `-lineup order`) — **Click-and-Pick XI Builder & Drag Batting Order** *(no typing lists!)*\n' +
          '• `/lineup view|auto` (`-lineup`) — Broadcast XI PNG graphic & Auto-Optimal XI *(max 4 Overseas + 5th Impact Sub)*\n' +
          '• `/tactics` (`-tactics`, `-tactics 1|2|3|save 1`) — **Private War Room** phase/player plans, Over 1–20 planner, **3 Saved Tactics Presets** & Impact Sub triggers *(plus Live Match `🔄 Live Impact Sub`)*\n' +
          '• `/training [player] [drill]` (`-training`) — **2h Private Drill:** +1 chosen attribute point *(1 active player, +28% fatigue, max +2/stat & +5/season)*\n' +
          '• `/medical [player]` (`-medical`) — **5h Rehab Recovery:** Resets player fatigue to **0%** *(up to 2 beds, rescues Tier 1 ⬇️ slumps)*\n' +
          '• `/analyzer squad|match|apply` (`-analyze`, `-analyze match`) — **AI Tactics Advisor & Match Analyzer!** See natural player roles, mistakes made & opponent buffs in plain English',
      },
      {
        name: '🏆 Season, Matchday Fun, Quiz & Predictions',
        value:
          '• `-fixtures [1..16]` / `-fixtures mine` (`/schedule list|mine`) — Matchdays & Stadium links\n' +
          '• `/superover <t1> <t2>` (`-so mi csk`) • `/challenge <team> [wager]` (`-challenge csk 5k`) — **Instant Thrillers & Manager Wager Duels!**\n' +
          '• `/daily` (`-daily`) • `/quiz` (`-quiz`) • `/predict place|wallet|lb` (`-bet`, `-rich`) & `/fantasy` — **Daily Coins, Trivia & League Games!**\n' +
          '• `/form [target]` (`-form`) • `/h2h <t1> <t2>` (`-h2h`) • `/records` (`-records`) • `/standings` (`-pt`) • `/caps` (`-caps`)\n' +
          '• `/match sim|friendly` — **Official matches 7:30 PM IST**; **Fast-Sim Friendlies** open to `@🤝 Friendly Host` & Admins!',
      },
      {
        name: '⚙️ Commissioner / Auctioneer / Multi-League',
        value:
          '• `/league list` (`-leagues`) — View unlocked World T20 leagues (**IPL, SA20, BBL, PSL, CPL, ILT20, The Hundred, MLC**)\n' +
          '• `/league unlock|switch|autounlock|setup` — Sequential 1-at-a-time league unlock & Discord space provisioning\n' +
          '• `/comanager advisor [enabled]` — Grant/revoke `@🎓 Advisor` permission to edit **Lineup & Tactics**\n' +
          '• `/setup` • `/admin auctioneer @user` • `/admin auctioneerrole @role` • `/admin advisorallow <team>`\n' +
          '• `/admin friendlyhost @user` • `/admin assign` • `/admin sack` • `/admin assistant` • `/admin purse`',
      }
    )
    .setFooter({ text: 'CricVerse — Where Legends Are Made!' });

  await replySource(src, { embeds: [embed] });
}

export async function cmdGuide(src: CommandSource, section?: string): Promise<void> {
  const key = (section || 'QUICK').trim().toUpperCase();
  const payload = buildGuidePanelPayload(key, src.guild);
  await replySource(src, payload);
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
            (res.advisorRole ? `• Advisor Role: <@&${res.advisorRole.id}> *(sees all War Rooms, cannot take a team)*\n` : '') +
            `• Private War Rooms Created/Synced: **${res.warRooms.length}/12 franchises** (strict role-locked privacy)`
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
  const { config, teams } = await getOrCreateActiveSeason(guildId);
  if (isMemberAdvisor(src.member as any, config.advisorRoleId)) {
    await replySource(src, {
      content: '🎓 Users with the **Advisor** role can see every team’s War Room to help managers and cannot take a team!',
      ephemeral: true,
    });
    return;
  }

  if (!teamArg) {
    const [openAcross, overview] = await Promise.all([
      getAllOpenTeamsAcrossUnlockedLeagues(guildId),
      getLeagueUnlockOverview(guildId),
    ]);
    if (openAcross.length === 0) {
      const nextLocked = overview.leagues.find((l) => !l.unlocked);
      await replySource(
        src,
        nextLocked
          ? `❌ All currently unlocked franchises are full! ${overview.config.autoUnlockLeagues ? `Run \`/league unlock\` or contact Staff to unlock ${nextLocked.def.emoji} **${nextLocked.def.shortName}**.` : `Run \`/league unlock\` when ready for ${nextLocked.def.emoji} **${nextLocked.def.shortName}**!`}`
          : '❌ Every world league franchise currently has a manager assigned!'
      );
      return;
    }
    const select = new StringSelectMenuBuilder()
      .setCustomId('reg:pick_team')
      .setPlaceholder('Choose an open franchise from unlocked leagues')
      .addOptions(
        openAcross.slice(0, 25).map(({ team: t, league }) => ({
          label: `[${league.shortName}] ${t.code} — ${t.name}`.slice(0, 100),
          description: `${league.homeFlag} Home: ${t.homeVenue}`.slice(0, 100),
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

export async function cmdTeams(src: CommandSource, leagueArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, false);
  const { season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: leagueArg,
    userId: getSourceUser(src).id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: !leagueArg,
  });
  const league = getLeagueDefinition(season.leagueCode);
  const teams = await prisma.franchiseTeam.findMany({
    where: { seasonId: season.id },
    orderBy: { code: 'asc' },
  });

  const rosterCounts = await prisma.teamRosterPlayer.findMany({
    where: { seasonId: season.id },
    include: { player: { select: { country: true } } },
  });

  const statsMap = new Map<string, { total: number; overseas: number }>();
  for (const r of rosterCounts) {
    const curr = statsMap.get(r.teamId) || { total: 0, overseas: 0 };
    curr.total++;
    if (isPlayerOverseasForLeague(r.player.country, league.code)) curr.overseas++;
    statsMap.set(r.teamId, curr);
  }

  const lines = teams.map((t) => {
    const s = statsMap.get(t.id) || { total: 0, overseas: 0 };
    const remaining = t.totalPurseLakhs - t.spentLakhs;
    const mgr = t.managerId ? `<@${t.managerId}>` : '*Vacant*';
    const staffInline = formatTeamStaffInline(t);
    const ast = staffInline ? ` (Co: ${staffInline})` : '';
    const advTag = t.advisorAccessAllowed ? ' • 🎓' : '';
    const rtmTag = season.rtmEnabled ? ` | 🪪 RTM: **${t.rtmCardsLeft}**` : '';
    return `${t.emoji} **${t.code}** | Mgr: ${mgr}${ast}${advTag} | Squad: **${s.total}/${season.maxSquadSize}** (✈️ ${s.overseas}/${season.maxOverseasSquad}) | Purse: **${formatLakhs(remaining)}**${rtmTag}`;
  });

  const embed = new EmbedBuilder()
    .setColor(league.colorHex)
    .setTitle(`${league.emoji} ${league.shortName} Franchises — ${season.name} (${season.status})`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Purse Cap: ${formatLakhs(season.totalPurseLakhs)} • Min Squad: ${season.minSquadSize} • Home: ${league.homeCountry}` });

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
  const roleIds = getSourceRoleIds(src);
  const { season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });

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
    if (src.channelId) {
      team = await prisma.franchiseTeam.findFirst({
        where: { seasonId: season.id, officeChannelId: src.channelId },
      });
    }
    if (!team) {
      team = await resolveUserTeam(season.id, user.id, roleIds);
    }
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
  const leagueCode = (season as any).leagueCode || 'IPL';
  const leagueDef = getLeagueDefinition(leagueCode);
  const homeLabel = leagueCode === 'IPL' ? 'Capped IND' : `Capped ${leagueDef.homeCountry}`;
  const uncappedLabel = leagueCode === 'IPL' ? 'Uncapped IND' : `Uncapped ${leagueDef.homeCountry}`;
  const takenIds = new Set(takenRows.map((r) => r.playerId));
  let osCount = 0;
  let cappedIndCount = 0;
  let uncappedIndCount = 0;
  for (const r of retained) {
    const b = classifyCoreRetentionBucket(r.player, leagueCode);
    if (b === 'CAPPED_IND') cappedIndCount++;
    else if (b === 'OVERSEAS') osCount++;
    else uncappedIndCount++;
  }
  const isExpansionTeam = isNoRtmExpansionTeam(team.code) || (leagueCode !== 'IPL' && season.seasonNumber <= 1);
  const remPurse = team.totalPurseLakhs - team.spentLakhs;
  const rtmCards = season.rtmEnabled && !isExpansionTeam ? Math.max(0, season.maxRetentions - retained.length) : 0;

  const listText =
    retained.length > 0
      ? retained
          .map((r, i) => {
            const b = classifyCoreRetentionBucket(r.player, leagueCode);
            const cat = b === 'UNCAPPED_IND' ? uncappedLabel : b === 'OVERSEAS' ? 'Foreigner' : homeLabel;
            return `${i + 1}. **${r.player.name}** (${cat} • OVR ${r.player.overallRating}) — **${formatLakhs(r.priceLakhs)}**`;
          })
          .join('\n')
      : isExpansionTeam
      ? `*No players picked yet! **${team.name}** starts fresh in **${leagueDef.shortName}** — draft your squad in the Auction!**`
      : `*No players retained yet! Retain up to **${season.maxRetentions}** (**3 ${homeLabel}**, **1 Foreigner**, **1 ${uncappedLabel}**) — unused slots stay as **🪪 RTM Cards** in the Mega Auction.*`;

  const buildBucketField = (bucket: 'CAPPED_IND' | 'OVERSEAS' | 'UNCAPPED_IND') => {
    const lines = eligible.players
      .filter((p) => classifyCoreRetentionBucket(p, leagueCode) === bucket && !takenIds.has(p.id))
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
        name: `${leagueDef.shortName} Retention Limits`,
        value: `${homeLabel}: **${cappedIndCount}/${DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS}** • Foreigner: **${osCount}/${season.maxOverseasRetentions}** • ${uncappedLabel}: **${uncappedIndCount}/${DEFAULT_MAX_UNCAPPED_RETENTIONS}**`,
      },
      {
        name: `${leagueDef.homeFlag} ${homeLabel} (${cappedIndCount}/${DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS} used • ${eligible.sourceLabel})`,
        value: buildBucketField('CAPPED_IND'),
        inline: true,
      },
      {
        name: `✈️ Foreigners (${osCount}/${season.maxOverseasRetentions} used • ${eligible.sourceLabel})`,
        value: buildBucketField('OVERSEAS'),
        inline: true,
      },
      {
        name: `🌟 ${uncappedLabel} (${uncappedIndCount}/${DEFAULT_MAX_UNCAPPED_RETENTIONS} used)`,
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
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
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
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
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

export async function cmdRetentionsList(src: CommandSource, leagueArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, false);
  const { season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: leagueArg,
    userId: getSourceUser(src).id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: !leagueArg,
  });
  const summary = await getSeasonRetentionSummary(season.id);

  if (summary.blocks.length === 0) {
    await replySource(src, '📋 No retentions have been submitted yet for this season.');
    return;
  }

  const description = summary.blocks
    .map(
      (b) =>
        `**${b.name} (${b.count}/${season.maxRetentions}${season.rtmEnabled ? ` • 🪪 ${b.rtmCardsLeft} RTM [${b.rtmSlotsTag}]` : ''}) - ${formatLakhs(b.spentLakhs)}**\n${b.lines.length > 0 ? b.lines.join('\n') : `*0 retained — full ${season.maxRetentions} RTMs in auction!*`}`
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

  const [owner, seasonStat, photoUrl, emojiMap] = await Promise.all([
    prisma.teamRosterPlayer.findUnique({
      where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
      include: { team: true },
    }),
    prisma.seasonPlayerStat.findUnique({
      where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
    }),
    getPlayerPhotoUrl(player.name).catch(() => null),
    resolveGuildFormEmojis({ guildId, guild: src.guild, client: src.client }),
  ]);

  const playerFormTier = clampFormTier(owner?.formTier ?? 3);
  const playerFormMeta = getFormMeta(playerFormTier);
  const playerFormEmoji = emojiMap[playerFormTier];
  const displayPlayer = owner ? applyRosterStatBoosts(player, owner.statBoostsJson) : player;
  const boostEntries = owner ? Object.entries(parseStatBoostsJson(owner.statBoostsJson)) : [];
  const trainingNote =
    boostEntries.length > 0
      ? ` • **Training:** ${boostEntries.map(([k, v]) => `+${v} ${k}`).join(', ')}`
      : '';

  const png = await renderIplPlayerStatsCard({
    player: displayPlayer,
    teamCode: owner?.team.code || null,
    teamName: owner?.team.name || null,
    teamLogoUrl: owner?.team.logoUrl || null,
    priceLakhs: owner?.priceLakhs || null,
    formTier: owner ? playerFormTier : null,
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
    .setTitle(`🏏 ${displayPlayer.name} — OVR ${displayPlayer.overallRating}/100`)
    .setDescription(
      `**${formatPlayerRoleTag(displayPlayer)}** • ${displayPlayer.isOverseas ? `✈️ ${displayPlayer.country}` : '🇮🇳 India'}${displayPlayer.isUncapped ? ' (Uncapped)' : ''} • Age ${displayPlayer.age}\n` +
        `**Batting:** ${displayPlayer.battingHand} (${displayPlayer.battingOrderHint.replace('_', ' ')}) • **Bowling:** ${formatBowlingStyleLabel(displayPlayer.bowlingStyle)}\n` +
        (owner ? `**Form:** ${playerFormEmoji} **${playerFormMeta.label}** (${playerFormMeta.ovrDelta >= 0 ? '+' : ''}${playerFormMeta.ovrDelta} OVR) • **Fatigue:** ${owner.fatigueLoad}%${trainingNote}\n` : '') +
        `**Status:** ${owner ? `${owner.team.emoji} **${owner.team.name}** (${formatLakhs(owner.priceLakhs)})` : `🔨 Auction Pool — Base ${formatLakhs(displayPlayer.basePriceLakhs)} • Est. Retention ${formatLakhs(computeStatBasedRetentionPriceLakhs(displayPlayer))}`}`
    )
    .addFields(
      {
        name: 'Core Ratings (0–100)',
        value:
          `\`\`\`\n` +
          `BAT ${String(displayPlayer.battingOvr).padStart(2, ' ')} ${formatStatBar(displayPlayer.battingOvr)}\n` +
          `BWL ${String(displayPlayer.bowlingOvr).padStart(2, ' ')} ${formatStatBar(displayPlayer.bowlingOvr)}\n` +
          `FLD ${String(displayPlayer.fieldingOvr).padStart(2, ' ')} ${formatStatBar(displayPlayer.fieldingOvr)}\n` +
          `WK  ${String(displayPlayer.keepingOvr).padStart(2, ' ')} ${formatStatBar(displayPlayer.keepingOvr)}\n` +
          `\`\`\``,
        inline: true,
      },
      {
        name: 'Matchup & Mental Sub-Stats',
        value:
          `• vs Pace: **${displayPlayer.batVsPace}** | vs Spin: **${displayPlayer.batVsSpin}**\n` +
          `• Power: **${displayPlayer.batPower}** | Timing: **${displayPlayer.batTiming}**\n` +
          `• Pace (Spd/Swg/Dth): **${displayPlayer.paceSpeed}/${displayPlayer.paceSwing}/${displayPlayer.paceDeath}**\n` +
          `• Spin (Turn/Ctrl): **${displayPlayer.spinTurn}/${displayPlayer.spinControl}**\n` +
          `• Temperament: **${displayPlayer.temperament}** | Fitness: **${displayPlayer.fitness}**`,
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
  const { season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });

  let code = teamArg ? resolveTeamCode(teamArg) : null;
  if (!code) {
    const owned = await resolveUserTeam(season.id, user.id, getSourceRoleIds(src));
    if (!owned) {
      await replySource(src, '❌ Specify a franchise code (e.g. `/team mi` or `/team sec`) or register as a manager first.');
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

  const overseasCount = team.roster.filter((r) => isPlayerOverseasForLeague(r.player.country, season.leagueCode)).length;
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
  const staffLine = formatTeamStaffInline(team);
  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`${team.emoji} ${team.name} — Franchise Profile`)
    .setDescription(
      `*"${def?.motto || ''}"* ${def?.titlesCount ? `• 🏆 **${def.titlesCount}× IPL Titles**` : ''}\n` +
        `**Manager:** ${team.managerId ? `<@${team.managerId}>` : '*Vacant*'} • ` +
        `**Purse Left:** **${formatLakhs(remPurse)}** • ` +
        `**Record:** **${team.won}W-${team.lost}L** (${team.points} pts • NRR \`${formatNrr(nrr)}\`)\n` +
        (staffLine ? `**Co-Managers:** ${staffLine}\n` : '') +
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
  opts: { query?: string; role?: string; origin?: 'INDIAN' | 'OVERSEAS'; set?: string; league?: string }
): Promise<void> {
  await deferIfSlash(src, false);
  const guildId = getSourceGuildId(src);
  const { season } = guildId
    ? await resolveLeagueSeasonForContext({
        guildId,
        channelId: src.channelId,
        teamOrLeagueInput: opts.league,
        userId: getSourceUser(src).id,
        memberRoleIds: getSourceRoleIds(src),
        preferUserTeam: !opts.league,
      })
    : { season: { leagueCode: 'IPL' } as any };
  const leagueCode = opts.league ? resolveLeagueCode(opts.league) || (season as any).leagueCode || 'IPL' : (season as any).leagueCode || 'IPL';
  const results = await searchPlayers({
    query: opts.query,
    role: opts.role,
    countryType: opts.origin || 'ALL',
    auctionSet: opts.set,
    leagueCode,
    limit: 18,
  });

  if (results.length === 0) {
    await replySource(src, `❌ No eligible players in **${leagueCode}** matched those filters.`);
    return;
  }

  const lines = results.map(
    (p, idx) =>
      `${idx + 1}. **${p.name}** (${formatLeagueOriginFlag(p.country, leagueCode)} ${p.country}) • **OVR ${p.overallRating}** | ` +
      `BAT ${p.battingOvr} / BWL ${p.bowlingOvr} / FLD ${p.fieldingOvr} | ${formatPlayerRoleTag(p)} | Base ${formatLakhs(p.basePriceLakhs)}`
  );

  const embed = new EmbedBuilder()
    .setColor('#38BDF8')
    .setTitle(`🔍 ${leagueCode} Real Player Scout (${results.length} matches)`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: 'Use /player view <name> to inspect detailed 0-100 ratings' });

  await replySource(src, { embeds: [embed] });
}

export async function cmdSquad(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, false);
  const user = getSourceUser(src);
  const { season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });

  let code = teamArg ? resolveTeamCode(teamArg) : null;
  if (!code && src.channelId) {
    const roomTeam = await prisma.franchiseTeam.findFirst({
      where: { seasonId: season.id, officeChannelId: src.channelId },
      select: { code: true },
    });
    if (roomTeam) code = roomTeam.code;
  }
  if (!code) {
    const owned = await resolveUserTeam(season.id, user.id, getSourceRoleIds(src));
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

  const emojiMap = await resolveGuildFormEmojis({ guildId, guild: src.guild, client: src.client });
  const byCat = {
    Batters: [] as string[],
    Wicketkeepers: [] as string[],
    'All-Rounders': [] as string[],
    Bowlers: [] as string[],
  };

  let overseasCount = 0;
  for (const r of team.roster) {
    if (isPlayerOverseasForLeague(r.player.country, season.leagueCode)) overseasCount++;
    const fTier = clampFormTier(r.formTier);
    const badges = [
      emojiMap[fTier],
      formatLeagueOriginFlag(r.player.country, season.leagueCode).split(' ')[0],
      r.player.id === team.captainPlayerId ? '**(C)**' : '',
      r.player.id === team.viceCaptainPlayerId ? '**(VC)**' : '',
      r.player.id === team.wicketkeeperPlayerId ? '**(WK)**' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const line = `• **${r.player.name}** ${badges} — OVR **${r.player.overallRating}**${r.fatigueLoad >= 60 ? ` *(😴${r.fatigueLoad}%)*` : ''} (${formatLakhs(r.priceLakhs)})`;
    const key = (r.player.retentionCategory as keyof typeof byCat) || 'Batters';
    (byCat[key] || byCat.Batters).push(line);
  }

  const remPurse = team.totalPurseLakhs - team.spentLakhs;
  const staffLine = formatTeamStaffInline(team);
  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`${team.emoji} ${team.name} — Squad (${team.roster.length}/${season.maxSquadSize})`)
    .setDescription(
      `**Manager:** ${team.managerId ? `<@${team.managerId}>` : '*Vacant*'} • ` +
        `**Overseas:** ${overseasCount}/${season.maxOverseasSquad} • ` +
        `**Purse Left:** ${formatLakhs(remPurse)} / ${formatLakhs(team.totalPurseLakhs)}` +
        (staffLine ? `\n**Co-Managers:** ${staffLine}` : '')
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
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const isAdmin = isStaffOrAdmin(src, config.staffRoleId);
  const isAdvisor = isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId);

  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isAdmin,
    teamArg,
    roleIds,
    'LINEUP',
    src.channelId,
    isAdvisor
  );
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

  const payload = await buildLineupCardPayload(team, { outsideWarRoom });
  await replySource(src, { ...payload, ephemeral: outsideWarRoom });
}

export async function buildLineupCardPayload(
  team: NonNullable<Awaited<ReturnType<typeof getTeamWithSquad>>>,
  opts: { outsideWarRoom?: boolean; emojiMap?: Record<number, string> } = {}
) {
  const { xi, subs, capId, vcId, wkId, isSavedCustom } = resolveTeamXiAndSubs(team);
  const teamLeague = getLeagueForTeamCode(team.code);
  const emojiMap =
    opts.emojiMap ||
    (await resolveGuildFormEmojis({ guildId: team.guildId }).catch(() => defaultFallbackEmojiMap()));
  const rosterByPlayerId = new Map(team.roster.map((r) => [r.playerId, r]));
  const formTierByPlayerId = new Map(team.roster.map((r) => [r.playerId, clampFormTier(r.formTier)]));

  const xiText = xi
    .map((p, i) => {
      const fEmoji = emojiMap[formTierByPlayerId.get(p.id) ?? 3] || '';
      const fat = rosterByPlayerId.get(p.id)?.fatigueLoad ?? 0;
      const tags = [
        fEmoji,
        p.id === capId ? '(C)' : '',
        p.id === vcId ? '(VC)' : '',
        p.id === wkId ? '(WK)' : '',
        isPlayerOverseasForLeague(p.country, teamLeague.code) ? '✈️' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `${String(i + 1).padStart(2, '0')}. **${p.name}** ${tags} — ${formatPlayerRoleTag(p)} (OVR ${p.overallRating}${fat >= 60 ? ` • 😴${fat}%` : ''})`;
    })
    .join('\n');

  const subsText = subs
    .map(
      (p) =>
        `• **${p.name}** ${emojiMap[formTierByPlayerId.get(p.id) ?? 3] || ''}${isPlayerOverseasForLeague(p.country, teamLeague.code) ? ' ✈️' : ''} (${formatPlayerRoleTag(p)} • OVR ${p.overallRating})`
    )
    .join('\n');

  const lineupPng = await renderTeamLineupShowcaseCard({
    code: team.code,
    name: team.name,
    colorHex: team.colorHex,
    logoUrl: team.logoUrl,
    subtitle: `${isSavedCustom ? 'CONFIDENTIAL MANAGER XI' : 'AUTO-OPTIMAL XI'} • HOME: ${team.homeVenue}`,
    badgeText: `${team.code} PLAYING XI`,
    xi: mapPlayersToLineupCard(xi, { captainId: capId, viceCaptainId: vcId, keeperId: wkId, formTierByPlayerId }),
    subs: mapPlayersToLineupCard(subs, { formTierByPlayerId }),
  }).catch(() => null);

  const xiOsCount = xi.filter((p) => isPlayerOverseasForLeague(p.country, teamLeague.code)).length;

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🔒 Playing XI Showcase — ${team.emoji} ${team.name}`)
    .setDescription(
      (isSavedCustom
        ? '*Custom Manager XI*'
        : '*Auto-Generated Optimal XI (tap **Pick 11** or **Batting Order** below to customize!)*') +
        `\n✈️ **Starting XI Overseas:** **${xiOsCount}/${teamLeague.maxXiOverseas}** *(extra Overseas allowed as Impact Player)*` +
        (opts.outsideWarRoom && team.officeChannelId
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

  const quickActions = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`lubtn:tab:XI:${team.id}`).setLabel('Pick 11 Players').setEmoji('✅').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`lubtn:tab:ORDER:${team.id}`).setLabel('Batting Order').setEmoji('↕️').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`lubtn:tab:ROLES:${team.id}`).setLabel('C/VC/WK & 5 Subs').setEmoji('👑').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`lubtn:auto:${team.id}`).setLabel('Auto Best XI').setEmoji('⚡').setStyle(ButtonStyle.Secondary)
  );

  return { embeds: [embed], files, components: [quickActions] };
}

export type LineupBuilderTab = 'XI' | 'ORDER' | 'ROLES';

export interface BuildLineupBuilderOptions {
  tab?: LineupBuilderTab;
  selectedPlayerId?: string;
  notice?: string;
}

export async function buildLineupBuilderPayload(teamId: string, opts: BuildLineupBuilderOptions = {}) {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) {
    return {
      content: '❌ Franchise not found.',
      embeds: [],
      components: [],
      files: [],
    };
  }

  const tab: LineupBuilderTab = opts.tab || 'ORDER';
  const teamLeague = getLeagueForTeamCode(team.code);
  const { xi, subs, bench, capId, vcId, wkId, isSavedCustom } = resolveTeamXiAndSubs(team);
  const xiOsCount = xi.filter((p) => isPlayerOverseasForLeague(p.country, teamLeague.code)).length;
  const subSet = new Set(subs.map((s) => s.id));
  const emojiMap = await resolveGuildFormEmojis({ guildId: team.guildId }).catch(() => defaultFallbackEmojiMap());
  const rosterByPlayerId = new Map(team.roster.map((r) => [r.playerId, r]));

  const selectedPlayer =
    (opts.selectedPlayerId && xi.find((p) => p.id === opts.selectedPlayerId)) ||
    xi[0] ||
    null;
  const selectedIdx = selectedPlayer ? xi.findIndex((p) => p.id === selectedPlayer.id) : -1;

  const xiLines = xi
    .map((p, i) => {
      const isSelected = tab === 'ORDER' && selectedPlayer?.id === p.id;
      const fEmoji = emojiMap[clampFormTier(rosterByPlayerId.get(p.id)?.formTier)] || '';
      const tags = [
        fEmoji,
        p.id === capId ? '(C)' : '',
        p.id === vcId ? '(VC)' : '',
        p.id === wkId ? '(WK)' : '',
        p.isOverseas ? '✈️' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const prefix = isSelected ? '▶ ' : '';
      const suffix = isSelected ? ' ◀ MOVING' : '';
      return `${prefix}\`${String(i + 1).padStart(2, '0')}\` **${p.name}** ${tags} — ${formatPlayerRoleTag(p)} (OVR ${p.overallRating})${suffix}`;
    })
    .join('\n');

  const benchPreview =
    bench.length > 0
      ? bench
          .slice()
          .sort((a, b) => Number(subSet.has(b.id)) - Number(subSet.has(a.id)) || b.overallRating - a.overallRating)
          .slice(0, 14)
          .map(
            (p) =>
              `${subSet.has(p.id) ? '🔄' : '•'} ${emojiMap[clampFormTier(rosterByPlayerId.get(p.id)?.formTier)] || ''} ${p.name}${p.isOverseas ? ' ✈️' : ''} (${formatPlayerRoleTag(p)} ${p.overallRating})`
          )
          .join(', ')
      : '*No extra bench players*';

  const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`lubtn:tab:XI:${team.id}`)
      .setLabel('Pick 11')
      .setEmoji('✅')
      .setStyle(tab === 'XI' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`lubtn:tab:ORDER:${team.id}`)
      .setLabel('Batting Order')
      .setEmoji('↕️')
      .setStyle(tab === 'ORDER' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`lubtn:tab:ROLES:${team.id}`)
      .setLabel('C/VC/WK & 5 Subs')
      .setEmoji('👑')
      .setStyle(tab === 'ROLES' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`lubtn:auto:${team.id}`)
      .setLabel('Auto Best XI')
      .setEmoji('⚡')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`lubtn:card:${team.id}`)
      .setLabel('View Card')
      .setEmoji('👁️')
      .setStyle(ButtonStyle.Secondary)
  );

  const tabHint =
    tab === 'ORDER'
      ? 'Pick any XI player below, then drop them straight into **Batting Slot #1–#11** or tap **⬆️ / ⬇️**!'
      : tab === 'XI'
      ? 'Check/uncheck your **11 Starting XI** below, then open **👑 C/VC/WK & 5 Subs** to choose your **5 Impact Players**!'
      : 'Pick **Captain**, **Vice-Captain**, **Wicketkeeper**, and up to **5 Impact Player Bench** options below!';

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🛠️ Lineup & Batting Order Builder — ${team.emoji} ${team.name}`)
    .setDescription(
      (opts.notice ? `${opts.notice}\n\n` : '') +
        `**Mode:** ${isSavedCustom ? 'Saved Custom XI' : 'Auto-Optimal Baseline'} • ` +
        `✈️ **Starting XI Overseas:** **${xiOsCount}/${teamLeague.maxXiOverseas}**\n` +
        `💡 *${tabHint}*`
    )
    .addFields(
      { name: `🏏 Batting Order (${xi.length}/11)`, value: xiLines || '*No players in squad yet*' },
      { name: `🔄 Impact Bench & Reserves (🔄 = Active Sub)`, value: benchPreview.slice(0, 1020) }
    );

  const components: any[] = [];

  if (tab === 'ORDER' && xi.length > 0 && selectedPlayer) {
    const rowPickSlot = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`lussel:pick:${team.id}`)
        .setPlaceholder(`1️⃣ Select XI Player to Move (Active: #${selectedIdx + 1} ${selectedPlayer.name})`.slice(0, 140))
        .addOptions(
          xi.map((p, i) => ({
            label: `#${i + 1} ${p.name}${p.isOverseas ? ' ✈️' : ''}`.slice(0, 95),
            value: p.id,
            description: `${formatPlayerRoleTag(p)} • OVR ${p.overallRating}`.slice(0, 95),
            default: p.id === selectedPlayer.id,
          }))
        )
    );

    const rowDropSlot = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`lussel:slot:${team.id}:${selectedPlayer.id}`)
        .setPlaceholder(`2️⃣ Move ${selectedPlayer.name} directly to batting #1–#${xi.length}...`.slice(0, 140))
        .addOptions(
          xi.map((occupant, i) => {
            const slotHint = i === 0 || i === 1 ? 'Opener' : i <= 3 ? 'Top Order' : i <= 6 ? 'Middle' : 'Lower';
            return {
              label: `Drop at #${i + 1} (${slotHint}) — currently ${occupant.name}`.slice(0, 95),
              value: String(i),
              description: i === selectedIdx ? 'Current slot' : `Moves ${selectedPlayer.name} into slot #${i + 1}`.slice(0, 95),
              default: i === selectedIdx,
            };
          })
        )
    );

    const rowMoveBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`lubtn:move:TOP:${team.id}:${selectedPlayer.id}`)
        .setLabel('#1 Top')
        .setEmoji('⏫')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(selectedIdx <= 0),
      new ButtonBuilder()
        .setCustomId(`lubtn:move:UP:${team.id}:${selectedPlayer.id}`)
        .setLabel('Up (-1)')
        .setEmoji('⬆️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(selectedIdx <= 0),
      new ButtonBuilder()
        .setCustomId(`lubtn:move:DOWN:${team.id}:${selectedPlayer.id}`)
        .setLabel('Down (+1)')
        .setEmoji('⬇️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(selectedIdx >= xi.length - 1),
      new ButtonBuilder()
        .setCustomId(`lubtn:move:BOTTOM:${team.id}:${selectedPlayer.id}`)
        .setLabel(`#${xi.length} Tail`)
        .setEmoji('⏬')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(selectedIdx >= xi.length - 1)
    );

    components.push(rowPickSlot, rowDropSlot, rowMoveBtns);

    if (xi.length > 1) {
      const swapCandidates = xi
        .map((p, i) => ({ p, slot: i + 1 }))
        .filter((entry) => entry.p.id !== selectedPlayer.id);
      if (swapCandidates.length > 0) {
        const rowSwap = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`lussel:swap:${team.id}:${selectedPlayer.id}`)
            .setPlaceholder(`🔁 Quick Swap #${selectedIdx + 1} ${selectedPlayer.name} ↔ another player...`.slice(0, 140))
            .addOptions(
              swapCandidates.map(({ p, slot }) => ({
                label: `Swap with #${slot} ${p.name}${p.isOverseas ? ' ✈️' : ''}`.slice(0, 95),
                value: p.id,
                description: `${formatPlayerRoleTag(p)} • OVR ${p.overallRating}`.slice(0, 95),
              }))
            )
        );
        components.push(rowSwap);
      }
    }
  } else if (tab === 'XI' && team.roster.length > 0) {
    const xiSet = new Set(xi.map((p) => p.id));
    const sortedBench = bench
      .slice()
      .sort((a, b) => Number(subSet.has(b.id)) - Number(subSet.has(a.id)) || b.overallRating - a.overallRating);
    const selectPool = [...xi, ...sortedBench].slice(0, 25);
    const pickCount = Math.min(11, selectPool.length);

    const rowPickXi = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`lussel:xi:${team.id}`)
        .setPlaceholder(`Tap to check/uncheck ${pickCount} Playing XI players (Max ${MAX_XI_OVERSEAS} ✈️ OS)`.slice(0, 140))
        .setMinValues(pickCount)
        .setMaxValues(pickCount)
        .addOptions(
          selectPool.map((p) => {
            const idx = xi.findIndex((x) => x.id === p.id);
            const tag = idx >= 0 ? `#${idx + 1} XI` : subSet.has(p.id) ? 'Sub' : 'Bench';
            return {
              label: `[${tag}] ${p.name}${p.isOverseas ? ' ✈️' : ''}`.slice(0, 95),
              value: p.id,
              description: `${formatPlayerRoleTag(p)} • BAT ${p.battingOvr} BWL ${p.bowlingOvr} • OVR ${p.overallRating}`.slice(0, 95),
              default: xiSet.has(p.id),
            };
          })
        )
    );
    components.push(rowPickXi);
  } else if (tab === 'ROLES' && xi.length > 0) {
    const rowCap = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`lussel:cap:${team.id}`)
        .setPlaceholder(`Captain (C): ${xi.find((p) => p.id === capId)?.name || 'Select Captain'}`.slice(0, 140))
        .addOptions(
          xi.map((p, i) => ({
            label: `©️ #${i + 1} ${p.name}`.slice(0, 95),
            value: p.id,
            description: `${formatPlayerRoleTag(p)} • OVR ${p.overallRating}`.slice(0, 95),
            default: p.id === capId,
          }))
        )
    );

    const rowVc = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`lussel:vc:${team.id}`)
        .setPlaceholder(`Vice-Captain (VC): ${xi.find((p) => p.id === vcId)?.name || 'Select VC'}`.slice(0, 140))
        .addOptions(
          xi.map((p, i) => ({
            label: `VC #${i + 1} ${p.name}`.slice(0, 95),
            value: p.id,
            description: `${formatPlayerRoleTag(p)} • OVR ${p.overallRating}`.slice(0, 95),
            default: p.id === vcId,
          }))
        )
    );

    const wkOrder = xi.slice().sort((a, b) => b.keepingOvr - a.keepingOvr);
    const rowWk = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`lussel:wk:${team.id}`)
        .setPlaceholder(`Wicketkeeper (WK): ${xi.find((p) => p.id === wkId)?.name || 'Select WK'}`.slice(0, 140))
        .addOptions(
          wkOrder.map((p) => ({
            label: `🧤 ${p.name} (WK ${p.keepingOvr})`.slice(0, 95),
            value: p.id,
            description: `${formatPlayerRoleTag(p)} • OVR ${p.overallRating}`.slice(0, 95),
            default: p.id === wkId,
          }))
        )
    );

    components.push(rowCap, rowVc, rowWk);

    if (bench.length > 0) {
      const benchChoices = bench
        .slice()
        .sort((a, b) => Number(subSet.has(b.id)) - Number(subSet.has(a.id)) || b.overallRating - a.overallRating)
        .slice(0, 25);
      const maxSubs = Math.min(5, benchChoices.length);
      const rowSubs = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`lussel:subs:${team.id}`)
          .setPlaceholder(`🔄 Impact Bench (Pick up to ${maxSubs} subs)`.slice(0, 140))
          .setMinValues(0)
          .setMaxValues(maxSubs)
          .addOptions(
            benchChoices.map((p) => ({
              label: `${p.name}${p.isOverseas ? ' ✈️' : ''}`.slice(0, 95),
              value: p.id,
              description: `${formatPlayerRoleTag(p)} • OVR ${p.overallRating}`.slice(0, 95),
              default: subSet.has(p.id),
            }))
          )
      );
      components.push(rowSubs);
    }
  }

  components.push(navRow);

  return {
    embeds: [embed],
    components,
    files: [] as AttachmentBuilder[],
  };
}

export async function cmdLineupBuilder(
  src: CommandSource,
  tab: LineupBuilderTab = 'XI',
  teamArg?: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const isAdmin = isStaffOrAdmin(src, config.staffRoleId);
  const isAdvisor = isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId);

  const outsideWarRoom = Boolean(
    !src.channel || !('name' in src.channel) || !src.channel.name?.toLowerCase().includes('war-room')
  );
  await deferIfSlash(src, outsideWarRoom);

  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isAdmin,
    teamArg,
    roleIds,
    'LINEUP',
    src.channelId,
    isAdvisor
  );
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

  const teamOutsideRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  if (teamOutsideRoom && !(src instanceof ChatInputCommandInteraction)) {
    await replySource(
      src,
      `🔒 Lineups are private! Use your franchise war room <#${team.officeChannelId}> or run slash \`/lineup builder\` to edit privately.`
    );
    return;
  }

  const payload = await buildLineupBuilderPayload(team.id, { tab });
  await replySource(src, { ...payload, ephemeral: teamOutsideRoom });
}

export async function cmdLineupAuto(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, !src.channel || !('name' in src.channel) || !src.channel.name?.toLowerCase().includes('war-room'));
  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    teamArg,
    roleIds,
    'LINEUP',
    src.channelId,
    isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId)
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
  await deferIfSlash(src, !src.channel || !('name' in src.channel) || !src.channel.name?.toLowerCase().includes('war-room'));
  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    teamArg,
    roleIds,
    'LINEUP',
    src.channelId,
    isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId)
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
  await deferIfSlash(src, !src.channel || !('name' in src.channel) || !src.channel.name?.toLowerCase().includes('war-room'));
  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    undefined,
    roleIds,
    'LINEUP',
    src.channelId,
    isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId)
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }
  const res = await assignTeamLeadershipRole(team.id, role, playerQuery);
  const isPrivate = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  await replySource(src, { content: res.message, ephemeral: isPrivate });
}

export type TacticsTabKey = 'MAIN' | 'PHASE' | 'BATTERS' | 'BOWLERS' | 'MATCHUPS' | 'OVERS' | 'CONDITION' | 'IMPACT' | 'PRESETS';
export type TacticsPhaseTab = 'PP' | 'MID' | 'DEATH';

export interface BuildTacticsOptions {
  tab?: TacticsTabKey;
  phase?: TacticsPhaseTab;
  batterTarget?: string;
  bowlerTarget?: string;
  matchupTarget?: string;
  overBowlerId?: string;
  impactScenario?: ImpactScenarioKey;
  impactView?: 'SUB' | 'TOSS';
  presetSlot?: TacticsPresetSlot;
}

const BATTING_TEMPO_OPTIONS: Array<{ label: string; value: PhaseBattingAggression; emoji: string; desc: string }> = [
  { label: 'Ultra Aggressive', value: 'ULTRA_AGGRESSIVE', emoji: '💥', desc: 'Max boundaries & blitz tempo' },
  { label: 'Aggressive', value: 'AGGRESSIVE', emoji: '🔥', desc: 'High intent positive strokeplay' },
  { label: 'Balanced', value: 'BALANCED', emoji: '⚖️', desc: 'Rotate strike & punish loose balls' },
  { label: 'Anchor', value: 'ANCHOR', emoji: '🛡️', desc: 'Protect wicket & consolidate' },
];

const BATTER_TEMPO_OPTIONS: Array<{ label: string; value: BatterTempoOption; emoji: string; desc: string }> = [
  { label: 'Follow Phase Tempo (Auto)', value: 'FOLLOW_PHASE', emoji: '📋', desc: 'Use Powerplay / Middle / Death team tempo automatically' },
  { label: 'Play Slow / See Off New Ball', value: 'PLAY_SLOW', emoji: '🐢', desc: 'Very cautious start (-15% run rate, -22% wicket risk)' },
  { label: 'Anchor Innings', value: 'ANCHOR', emoji: '⚓', desc: 'Protect wicket & build partnerships (-10% scoring, -18% risk)' },
  { label: 'Balanced', value: 'BALANCED', emoji: '⚖️', desc: 'Steady natural risk-reward regardless of team phase' },
  { label: 'Aggressive Strokeplay', value: 'AGGRESSIVE', emoji: '🔥', desc: 'Positive boundary hunting (+9% scoring, +12% risk)' },
  { label: 'Finisher All-Out Blitz', value: 'FINISHER_ALL_OUT', emoji: '💥', desc: 'Max boundaries every delivery (+15% scoring, +16% risk)' },
];

const BATTER_INTENT_OPTIONS: Array<{ label: string; value: BatterIntentOption; emoji: string; desc: string }> = [
  { label: 'Natural Game', value: 'NATURAL', emoji: '✨', desc: 'Let base player ratings decide shot selection' },
  { label: 'Rotate Strike (Low Risk)', value: 'ROTATE_STRIKE', emoji: '🔄', desc: 'Work gaps & singles, cut risky big shots' },
  { label: 'Target Fast Bowlers', value: 'TARGET_PACE', emoji: '⚡', desc: 'Take on pace & bounce aggressively' },
  { label: 'Attack Spinners', value: 'TARGET_SPIN', emoji: '🌀', desc: 'Use feet & sweep against spin bowlers' },
  { label: 'Hold Till Death (16-20)', value: 'FINISH_DEATH', emoji: '💀', desc: 'Conservative overs 1–15, explode overs 16–20' },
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

function formatBowlPlanShort(opt?: BowlerPlanOption): string {
  if (!opt || opt === 'FOLLOW_PHASE') return 'Follow Phase';
  return BOWL_PLAN_OPTIONS.find((x) => x.value === opt)?.label || opt;
}

function formatBatterTempoShort(opt?: BatterTempoOption): string {
  if (!opt || opt === 'FOLLOW_PHASE') return 'Follow Phase';
  return BATTER_TEMPO_OPTIONS.find((x) => x.value === opt)?.label || opt;
}

function formatBatterIntentShort(opt?: BatterIntentOption): string {
  if (!opt || opt === 'NATURAL') return 'Natural';
  return BATTER_INTENT_OPTIONS.find((x) => x.value === opt)?.label || opt;
}

function buildFieldSelectRow(
  customId: string,
  placeholder: string,
  current: FieldSettingOption,
  includePreview = false
): ActionRowBuilder<StringSelectMenuBuilder> {
  const options = [
    ...(includePreview
      ? [{ label: '🗺️ Preview Active 2D Field Map', value: '__PREVIEW__', description: 'Render current effective 2D field layout image', default: false }]
      : []),
    {
      label: '📋 Follow Phase Plan (Auto)',
      value: 'FOLLOW_PHASE',
      description: 'Inherit Powerplay / Middle / Death phase field automatically',
      default: current === 'FOLLOW_PHASE',
    },
    ...FIELD_PRESET_ORDER.map((k) => {
      const def = FIELD_PRESET_MAP[k];
      return {
        label: `${def.emoji} ${def.label}`.slice(0, 95),
        value: def.key,
        description: def.summary.slice(0, 95),
        default: current === def.key,
      };
    }),
  ];
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder.slice(0, 140)).addOptions(options.slice(0, 25))
  );
}

function buildLineSelectRow(
  customId: string,
  placeholder: string,
  current: BowlingLineOption
): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder.slice(0, 140))
      .addOptions([
        {
          label: '📋 Follow Phase Plan (Auto)',
          value: 'FOLLOW_PHASE',
          description: 'Inherit Powerplay / Middle / Death phase bowling line automatically',
          default: current === 'FOLLOW_PHASE',
        },
        ...BOWLING_LINE_ORDER.map((k) => {
          const def = BOWLING_LINE_MAP[k];
          return {
            label: `${def.emoji} ${def.label}`.slice(0, 95),
            value: def.key,
            description: def.summary.slice(0, 95),
            default: current === def.key,
          };
        }),
      ])
  );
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
  const storedSubIds = parseJsonIdList(team.impactSubsJson);
  const autoPick = buildAutoPlayingXi(team.roster);
  const xiIds: string[] = storedXiIds.length >= 11 ? storedXiIds.slice(0, 11) : autoPick.xi.map((p) => p.id);
  const xiSet = new Set(xiIds);
  const impactSubIds = storedSubIds.length > 0 ? storedSubIds : autoPick.impactSubs.map((p) => p.id);
  const impactSubSet = new Set(impactSubIds.filter((id) => !xiSet.has(id)));
  const tossSwapInSet = new Set(
    [t.impactBatFirstPlan.tossSwapInPlayerId, t.impactBowlFirstPlan.tossSwapInPlayerId].filter(
      (id): id is string => Boolean(id)
    )
  );
  const playerById = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const xiPlayers = xiIds.map((id) => playerById.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const impactSub = autoPick.impactSubs[0] || null;

  const bowlerCandidates = [...team.roster]
    .filter(
      (r) =>
        xiSet.has(r.playerId) || impactSubSet.has(r.playerId) || tossSwapInSet.has(r.playerId)
          ? r.player.bowlingOvr >= 44 || r.player.primaryRole === 'BOWLER' || r.player.primaryRole === 'ALL_ROUNDER'
          : r.player.bowlingOvr >= 58 || r.player.primaryRole === 'BOWLER'
    )
    .sort((a, b) => {
      const aTier = xiSet.has(a.playerId) ? 0 : impactSubSet.has(a.playerId) || tossSwapInSet.has(a.playerId) ? 1 : 2;
      const bTier = xiSet.has(b.playerId) ? 0 : impactSubSet.has(b.playerId) || tossSwapInSet.has(b.playerId) ? 1 : 2;
      return aTier - bTier || b.player.bowlingOvr - a.player.bowlingOvr;
    })
    .slice(0, 22)
    .map((r) => r.player);

  const batterCandidates = [
    ...xiPlayers,
    ...team.roster
      .filter((r) => !xiSet.has(r.playerId))
      .sort((a, b) => {
        const aSub = impactSubSet.has(a.playerId) ? 0 : 1;
        const bSub = impactSubSet.has(b.playerId) ? 0 : 1;
        return aSub - bSub || b.player.battingOvr - a.player.battingOvr;
      })
      .map((r) => r.player),
  ].slice(0, 25);

  const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`tacnav:MAIN:${team.id}`).setLabel('Overview').setEmoji('🏏').setStyle(tab === 'MAIN' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:BATTERS:${team.id}`).setLabel('Batters').setEmoji('🧍').setStyle(tab === 'BATTERS' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:BOWLERS:${team.id}`).setLabel('Bowlers').setEmoji('🎯').setStyle(tab === 'BOWLERS' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:MATCHUPS:${team.id}`).setLabel('Matchups').setEmoji('⚔️').setStyle(tab === 'MATCHUPS' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacnav:OVERS:${team.id}`).setLabel('Overs 1-20').setEmoji('📅').setStyle(tab === 'OVERS' ? ButtonStyle.Primary : ButtonStyle.Secondary)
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

  if (tab === 'BATTERS') {
    const selectedBatter =
      (opts.batterTarget ? batterCandidates.find((b) => b.id === opts.batterTarget) || playerById.get(opts.batterTarget) : null) ||
      batterCandidates[0] ||
      team.roster[0]?.player;

    if (!selectedBatter) {
      const emptyEmbed = new EmbedBuilder()
        .setColor(team.colorHex as `#${string}`)
        .setTitle(`🧍 Individual Batter Instructions — ${team.emoji} ${team.code}`)
        .setDescription('*No players drafted in squad yet.*');
      return { embeds: [emptyEmbed], components: [navRow] };
    }

    const curPlan = t.batterPlans[selectedBatter.id] || {};
    const curTempo: BatterTempoOption = curPlan.tempo || 'FOLLOW_PHASE';
    const curIntent: BatterIntentOption = curPlan.intent || 'NATURAL';

    const squadBatterLines = batterCandidates.slice(0, 14).map((p) => {
      const bp = t.batterPlans[p.id];
      const tag = xiSet.has(p.id) ? 'XI' : 'Bench';
      const hasCustom = bp && ((bp.tempo && bp.tempo !== 'FOLLOW_PHASE') || (bp.intent && bp.intent !== 'NATURAL'));
      if (hasCustom) {
        return `🧍 **${p.name}** (${tag} • BAT ${p.battingOvr}): \`${formatBatterTempoShort(bp.tempo)}\` • \`${formatBatterIntentShort(bp.intent)}\``;
      }
      return `• ${p.name} (${tag} • BAT ${p.battingOvr}): *Follow Phase Auto*`;
    });

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`🧍 Individual Batter Instructions — ${team.emoji} ${team.code}`)
      .setDescription(
        `**Currently Editing:** **${selectedBatter.name}** (\`${formatPlayerRoleTag(selectedBatter)}\` • BAT **${selectedBatter.battingOvr}** | Pace ${selectedBatter.batVsPace} | Spin ${selectedBatter.batVsSpin} | PWR ${selectedBatter.batPower})\n` +
          `• **Tempo:** \`${formatBatterTempoShort(curTempo)}\`\n` +
          `• **Shot / Matchup Intent:** \`${formatBatterIntentShort(curIntent)}\`\n` +
          `*Override phase batting tempo per individual player (e.g. tell your opener to Play Slow / Anchor while telling finishers to All-Out Blitz or Target Spin!).*\n\n` +
          `**Squad Batter Plan Board:**\n` +
          squadBatterLines.join('\n')
      );

    const rowPickBatter = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacsel:batter:${team.id}`)
        .setPlaceholder(`Select Batter (${selectedBatter.name})`)
        .addOptions(
          batterCandidates.map((p, idx) => {
            const bp = t.batterPlans[p.id];
            const tag = xiSet.has(p.id) ? `XI #${idx + 1}` : 'Bench';
            const hasCustom = bp && ((bp.tempo && bp.tempo !== 'FOLLOW_PHASE') || (bp.intent && bp.intent !== 'NATURAL'));
            const desc = hasCustom
              ? `Custom: ${formatBatterTempoShort(bp.tempo)} / ${formatBatterIntentShort(bp.intent)}`
              : `Auto (Follows Phase Tempo) • Pace ${p.batVsPace} / Spin ${p.batVsSpin}`;
            return {
              label: `${p.name} (${tag} • BAT ${p.battingOvr})`.slice(0, 95),
              value: p.id,
              description: desc.slice(0, 95),
              default: p.id === selectedBatter.id,
            };
          })
        )
    );

    const rowBatterTempo = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacbat:tempo:${team.id}:${selectedBatter.id}`)
        .setPlaceholder(`Tempo for ${selectedBatter.name}: ${formatBatterTempoShort(curTempo)}`.slice(0, 140))
        .addOptions(
          BATTER_TEMPO_OPTIONS.map((opt) => ({
            label: `${opt.emoji} ${opt.label}`.slice(0, 95),
            value: opt.value,
            description: opt.desc.slice(0, 95),
            default: curTempo === opt.value,
          }))
        )
    );

    const rowBatterIntent = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacbat:intent:${team.id}:${selectedBatter.id}`)
        .setPlaceholder(`Intent for ${selectedBatter.name}: ${formatBatterIntentShort(curIntent)}`.slice(0, 140))
        .addOptions(
          BATTER_INTENT_OPTIONS.map((opt) => ({
            label: `${opt.emoji} ${opt.label}`.slice(0, 95),
            value: opt.value,
            description: opt.desc.slice(0, 95),
            default: curIntent === opt.value,
          }))
        )
    );

    const rowBatterBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`tacbtn:clear_batter:${team.id}:${selectedBatter.id}`)
        .setLabel('Reset This Batter')
        .setEmoji('🧹')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`tacbtn:clear_all_batters:${team.id}`)
        .setLabel('Clear All Batter Plans')
        .setEmoji('♻️')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`tacbtn:squad_analyzer:${team.id}`)
        .setLabel('Squad Analyzer')
        .setEmoji('🧠')
        .setStyle(ButtonStyle.Primary)
    );

    return { embeds: [embed], components: [rowPickBatter, rowBatterTempo, rowBatterIntent, rowBatterBtns, navRow] };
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

    const currentTargetPlan: BowlerPlanOption =
      targetBowler ? t.bowlerPlans[validTarget]?.bowlPlan || 'FOLLOW_PHASE' : 'FOLLOW_PHASE';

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
      const hasCustom =
        bp &&
        ((bp.fieldSetting && bp.fieldSetting !== 'FOLLOW_PHASE') ||
          (bp.bowlingLine && bp.bowlingLine !== 'FOLLOW_PHASE') ||
          (bp.bowlPlan && bp.bowlPlan !== 'FOLLOW_PHASE'));
      if (hasCustom) {
        return `${styleIcon} **${b.name}** (${tag} • ${b.bowlingOvr}): \`${formatFieldOptionShort(bp.fieldSetting || 'FOLLOW_PHASE')}\` • \`${formatLineOptionShort(bp.bowlingLine || 'FOLLOW_PHASE')}\` • \`${formatBowlPlanShort(bp.bowlPlan)}\``;
      }
      const eff = resolvePlannedOverTactics({ tactics: t, overNumber: b.bowlingCategory === 'SPIN' ? 10 : 3, maxOversPerSide: 20, bowler: b });
      return `${styleIcon} ${b.name} (${tag} • ${b.bowlingOvr}): *Auto* → \`${FIELD_PRESET_MAP[eff.fieldSetting].shortTag}\` / \`${BOWLING_LINE_MAP[eff.bowlingLine].shortTag}\``;
    });

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`🎯 Bowler Type & Per-Bowler Instructions — ${team.emoji} ${team.code}`)
      .setDescription(
        `**Currently Editing:** **${targetTitle}**\n` +
          `Field: \`${formatFieldOptionShort(currentTargetField)}\` • Line: \`${formatLineOptionShort(currentTargetLine)}\`` +
          (targetBowler ? ` • Plan: \`${formatBowlPlanShort(currentTargetPlan)}\`` : '') +
          `\n*Priority: vs-Batsman Matchup > Per-Bowler Override > Pace/Spin Type (Ov 1–15) > Phase Plan*\n` +
          `*Tip: Choosing a Field preset automatically previews your 2D Field Map below!*\n\n` +
          `**Type Defaults:**\n` +
          `• ⚡ Pace Default: \`${formatFieldOptionShort(t.paceField)}\` / \`${formatLineOptionShort(t.paceLine)}\`\n` +
          `• 🌀 Spin Default: \`${formatFieldOptionShort(t.spinField)}\` / \`${formatLineOptionShort(t.spinLine)}\`\n\n` +
          `**Squad Bowler Plans:**\n` +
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
        const status = bp
          ? `Custom: ${formatFieldOptionShort(bp.fieldSetting || 'FOLLOW_PHASE')} / ${formatBowlPlanShort(bp.bowlPlan)}`
          : 'Auto (Follows Type/Phase)';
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
        .setPlaceholder('Select Pace, Spin, or Individual Bowler')
        .addOptions(targetOptions.slice(0, 25))
    );

    const rowTargetField = buildFieldSelectRow(
      `tacbowler:field:${team.id}:${validTarget}`,
      `Field for Target: ${formatFieldOptionShort(currentTargetField)}`,
      currentTargetField,
      Boolean(targetBowler)
    );

    const rowTargetLine = buildLineSelectRow(
      `tacbowler:line:${team.id}:${validTarget}`,
      `Line for Target: ${formatLineOptionShort(currentTargetLine)}`,
      currentTargetLine
    );

    if (targetBowler) {
      const rowTargetPlan = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`tacbowler:plan:${team.id}:${validTarget}`)
          .setPlaceholder(`Attack/Contain Plan for ${targetBowler.name}: ${formatBowlPlanShort(currentTargetPlan)}`.slice(0, 140))
          .addOptions([
            {
              label: '📋 Follow Phase Plan (Auto)',
              value: 'FOLLOW_PHASE',
              description: 'Use Powerplay / Middle / Death bowling plan automatically',
              default: currentTargetPlan === 'FOLLOW_PHASE',
            },
            ...BOWL_PLAN_OPTIONS.map((opt) => ({
              label: `${opt.emoji} ${opt.label}`.slice(0, 95),
              value: opt.value,
              description: opt.desc.slice(0, 95),
              default: currentTargetPlan === opt.value,
            })),
            {
              label: `🧹 Reset All Overrides for ${targetBowler.name}`.slice(0, 95),
              value: '__RESET__',
              description: 'Clear custom Field, Line, and Attack Plan back to Auto',
              default: false,
            },
          ])
      );

      return { embeds: [embed], components: [rowPickTarget, rowTargetField, rowTargetLine, rowTargetPlan, navRow] };
    }

    const rowTargetBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`tacbtn:preview_bowler:${team.id}:${validTarget}`).setLabel('Preview Target 2D Map').setEmoji('🗺️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`tacbtn:clear_bowler:${team.id}:${validTarget}`).setLabel('Reset Target to Auto').setEmoji('🧹').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [rowPickTarget, rowTargetField, rowTargetLine, rowTargetBtns, navRow] };
  }

  if (tab === 'MATCHUPS') {
    const ownIds = new Set(team.roster.map((r) => r.playerId));
    const configuredIds = Object.keys(t.matchupPlans);
    const nextFixture = await prisma.matchFixture.findFirst({
      where: {
        seasonId: team.seasonId,
        status: 'SCHEDULED',
        OR: [{ homeTeamId: team.id }, { awayTeamId: team.id }],
      },
      orderBy: { matchNumber: 'asc' },
    });
    const nextOppTeamId = nextFixture
      ? nextFixture.homeTeamId === team.id
        ? nextFixture.awayTeamId
        : nextFixture.homeTeamId
      : null;

    const oppRoster = nextOppTeamId
      ? await prisma.teamRosterPlayer.findMany({
          where: { teamId: nextOppTeamId },
          include: { player: true },
        })
      : [];
    const oppBatters = oppRoster
      .map((r) => r.player)
      .filter((p) => !ownIds.has(p.id))
      .sort((a, b) => b.battingOvr - a.battingOvr);

    const configuredPlayers =
      configuredIds.length > 0
        ? await prisma.cricketPlayer.findMany({
            where: { id: { in: configuredIds } },
          })
        : [];
    const starPlayers = await prisma.cricketPlayer.findMany({
      where: { battingOvr: { gte: 78 }, id: { notIn: Array.from(ownIds) } },
      orderBy: { battingOvr: 'desc' },
      take: 25,
    });

    const candidateMap = new Map<string, (typeof starPlayers)[number]>();
    if (opts.matchupTarget && opts.matchupTarget !== '__SEARCH__') {
      const explicitPlayer = await prisma.cricketPlayer.findUnique({ where: { id: opts.matchupTarget } });
      if (explicitPlayer && !ownIds.has(explicitPlayer.id)) {
        candidateMap.set(explicitPlayer.id, explicitPlayer);
      }
    }
    for (const p of configuredPlayers) {
      if (!ownIds.has(p.id) && !candidateMap.has(p.id)) candidateMap.set(p.id, p);
    }
    for (const p of oppBatters) {
      if (!candidateMap.has(p.id)) candidateMap.set(p.id, p);
    }
    for (const p of starPlayers) {
      if (!candidateMap.has(p.id)) candidateMap.set(p.id, p);
    }

    const matchupCandidates = Array.from(candidateMap.values()).slice(0, 24);
    const activeTarget =
      (opts.matchupTarget ? candidateMap.get(opts.matchupTarget) : null) ||
      matchupCandidates[0] ||
      null;

    if (!activeTarget) {
      const emptyEmbed = new EmbedBuilder()
        .setColor(team.colorHex as `#${string}`)
        .setTitle(`⚔️ Opposition Batsman Matchups — ${team.emoji} ${team.code}`)
        .setDescription('*No opposition players found in database yet.*');
      return { embeds: [emptyEmbed], components: [navRow] };
    }

    const curRule = t.matchupPlans[activeTarget.id];
    const curField: FieldSettingOption = curRule?.fieldSetting || 'FOLLOW_PHASE';
    const curLine: BowlingLineOption = curRule?.bowlingLine || 'FOLLOW_PHASE';
    const curBowlerId = curRule?.preferredBowlerId;
    const curBowlerObj = curBowlerId ? playerById.get(curBowlerId) : null;

    const activeMatchupLines = Object.entries(t.matchupPlans).map(([targetId, rule]) => {
      const label = rule.playerName || candidateMap.get(targetId)?.name || targetId;
      const bwlName = rule.preferredBowlerId ? playerById.get(rule.preferredBowlerId)?.name || 'Bowler' : 'Auto';
      return `⚔️ **vs ${label}:** Field \`${formatFieldOptionShort(rule.fieldSetting || 'FOLLOW_PHASE')}\` • Line \`${formatLineOptionShort(rule.bowlingLine || 'FOLLOW_PHASE')}\` • Bowler **${bwlName}**`;
    });

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`⚔️ Opposition Batsman Matchups — ${team.emoji} ${team.code}`)
      .setDescription(
        `**Target Batsman:** **${activeTarget.name}** (BAT **${activeTarget.battingOvr}** | Pace ${activeTarget.batVsPace} | Spin ${activeTarget.batVsSpin} | PWR ${activeTarget.batPower})\n` +
          `• **Trap Field vs ${activeTarget.name}:** \`${formatFieldOptionShort(curField)}\`\n` +
          `• **Trap Line vs ${activeTarget.name}:** \`${formatLineOptionShort(curLine)}\`\n` +
          `• **Bowl This Bowler To Him:** ${curBowlerObj ? `🎯 **${curBowlerObj.name}**` : '*Auto-Captain*'}\n` +
          `*When this batsman comes on strike, your field & line switch automatically! At the start of an over while he is batting, Auto-Captain brings on your assigned matchup bowler (respecting 4-over caps & no consecutive overs).*\n\n` +
          `**Active Matchup Traps (${activeMatchupLines.length}):**\n` +
          (activeMatchupLines.length > 0
            ? activeMatchupLines.slice(0, 12).join('\n')
            : '*No custom matchup traps configured yet — select any batsman below or search by name!*')
      );

    const oppIdSet = new Set(oppBatters.map((b) => b.id));
    const rowPickOppBatter = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacsel:matchup:${team.id}`)
        .setPlaceholder(`Target Batsman: ${activeTarget.name}`.slice(0, 140))
        .addOptions([
          {
            label: '🔍 Search Any Opposition Batsman by Name...',
            value: '__SEARCH__',
            description: 'Open popup to type any IPL player name',
            default: false,
          },
          ...matchupCandidates.map((p) => {
            const rule = t.matchupPlans[p.id];
            const tag = rule
              ? '✅ Trap Active'
              : oppIdSet.has(p.id)
              ? 'Next Opponent'
              : 'Star Batter';
            return {
              label: `${p.name} (BAT ${p.battingOvr} • ${tag})`.slice(0, 95),
              value: p.id,
              description: `Pace ${p.batVsPace} • Spin ${p.batVsSpin} • Power ${p.batPower}`.slice(0, 95),
              default: p.id === activeTarget.id,
            };
          }),
        ])
    );

    const rowMatchupField = buildFieldSelectRow(
      `tacmu:field:${team.id}:${activeTarget.id}`,
      `Field vs ${activeTarget.name}: ${formatFieldOptionShort(curField)}`,
      curField,
      true
    );

    const rowMatchupLine = buildLineSelectRow(
      `tacmu:line:${team.id}:${activeTarget.id}`,
      `Line vs ${activeTarget.name}: ${formatLineOptionShort(curLine)}`,
      curLine
    );

    const rowMatchupBowler = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacmu:bowler:${team.id}:${activeTarget.id}`)
        .setPlaceholder(`Bowl To ${activeTarget.name}: ${curBowlerObj ? curBowlerObj.name : 'Auto-Captain'}`.slice(0, 140))
        .addOptions([
          {
            label: '🤖 Auto-Captain (Any Suitable Bowler)',
            value: 'AUTO',
            description: 'Do not force a specific bowler against this batsman',
            default: !curBowlerId,
          },
          {
            label: `🧹 Clear All Rules vs ${activeTarget.name}`.slice(0, 95),
            value: '__CLEAR__',
            description: 'Delete custom field, line & bowler matchup for this batsman',
            default: false,
          },
          ...bowlerCandidates.slice(0, 23).map((b) => ({
            label: `🎯 ${b.bowlingCategory === 'SPIN' ? '🌀' : '⚡'} ${b.name} (${xiSet.has(b.id) ? 'XI' : 'Bench'} • BWL ${b.bowlingOvr})`.slice(0, 95),
            value: b.id,
            description: `Swing ${b.paceSwing} • Death ${b.paceDeath} • Spin ${b.spinTurn}`.slice(0, 95),
            default: curBowlerId === b.id,
          })),
        ])
    );

    return { embeds: [embed], components: [rowPickOppBatter, rowMatchupField, rowMatchupLine, rowMatchupBowler, navRow] };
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
      .slice(0, 10)
      .map(
        (b) =>
          `• ${b.bowlingCategory === 'SPIN' ? '🌀' : '⚡'} **${b.name}**${impactSubSet.has(b.id) ? ' *(🔄 Sub)*' : ''}: **${overCounts.get(b.id) ?? 0}/4** ov`
      )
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
          `*Any unassigned overs (or Impact Sub bowlers scheduled here) are handled seamlessly — Impact Subs scheduled for an over enter automatically!*\n\n` +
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
        description: `${xiSet.has(b.id) ? 'Active XI' : impactSubSet.has(b.id) ? '🔄 Impact Sub' : 'Bench'} • ${b.bowlingCategory}`.slice(0, 95),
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
      new ButtonBuilder().setCustomId(`tacbtn:clear_overs:${team.id}`).setLabel('Clear All Over Plans').setEmoji('🧹').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`tacbtn:squad_analyzer:${team.id}`).setLabel('Squad Analyzer').setEmoji('🧠').setStyle(ButtonStyle.Primary)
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

    const rowCondImpact = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tac:impactSubMode:${team.id}:CONDITION`)
        .setPlaceholder(`Impact Sub Rule: ${t.impactSubMode}`)
        .addOptions([
          { label: 'Impact Sub: Smart Auto', value: 'AUTO', description: 'Adapts dynamically to chase/collapse/defend', default: t.impactSubMode === 'AUTO' },
          { label: 'Impact Sub: Bat Deep', value: 'BAT_DEEP', description: 'Always prioritize extra batter sub', default: t.impactSubMode === 'BAT_DEEP' },
          { label: 'Impact Sub: Extra Bowler', value: 'EXTRA_BOWLER', description: 'Always prioritize specialist 6th bowler', default: t.impactSubMode === 'EXTRA_BOWLER' },
        ])
    );

    const rowCondBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`tacbtn:refresh_cond:${team.id}`).setLabel('Refresh Form & Live Conditions').setEmoji('🔄').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`tacnav:PHASE:${team.id}`).setLabel('Phase Fields & Bowl').setEmoji('🗺️').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`tacbtn:reset_defaults:${team.id}`).setLabel('Reset Tactics to Defaults').setEmoji('♻️').setStyle(ButtonStyle.Danger)
    );

    return { embeds: [embed], components: [rowCondImpact, rowCondBtns, navRow] };
  }

  // Default tab: MAIN (Overview & Batting/Impact)
  const formDisplay = formatTeamFormBadges(team.formJson);
  const batterPlanCount = Object.keys(t.batterPlans).length;
  const bowlerPlanCount = Object.keys(t.bowlerPlans).length;
  const matchupPlanCount = Object.keys(t.matchupPlans).length;
  const scheduledOversCount = Object.keys(t.overBowlerPlan).length;
  const savedPresetsCount = TACTICS_PRESET_SLOTS.filter((s) =>
    Boolean(t.savedPresets?.[String(s) as TacticsPresetSlotKey])
  ).length;
  const activePreset =
    t.activePresetSlot && t.savedPresets?.[String(t.activePresetSlot) as TacticsPresetSlotKey]
      ? t.savedPresets[String(t.activePresetSlot) as TacticsPresetSlotKey]!
      : null;

  const impactShortLabel =
    t.impactSubMode === 'BAT_DEEP' ? 'Bat Deep' : t.impactSubMode === 'EXTRA_BOWLER' ? 'Extra Bowler' : 'Smart Auto';

  if (tab === 'PRESETS') {
    const selectedSlot: TacticsPresetSlot = opts.presetSlot || t.activePresetSlot || 1;
    const selectedKey = String(selectedSlot) as TacticsPresetSlotKey;
    const selectedPreset = t.savedPresets?.[selectedKey];

    const slotSummaries = TACTICS_PRESET_SLOTS.map((slot) => {
      const preset = t.savedPresets?.[String(slot) as TacticsPresetSlotKey];
      const pointer = slot === selectedSlot ? '👉 ' : '';
      const activeBadge = t.activePresetSlot === slot ? ' ✅ **[ACTIVE]**' : '';
      if (!preset) {
        return `${pointer}**Slot #${slot}** — *Empty Slot*${activeBadge}\n┗ Configure your Overview / Batters / Bowlers / Overs / Impact tabs, then click **💾 Save Current to #${slot}**!`;
      }
      const s = preset.snapshot;
      const batN = Object.keys(s.batterPlans || {}).length;
      const bwlN = Object.keys(s.bowlerPlans || {}).length;
      const ovN = Object.keys(s.overBowlerPlan || {}).length;
      const muN = Object.keys(s.matchupPlans || {}).length;
      const savedDay = preset.savedAt && !preset.savedAt.startsWith('1970-') ? preset.savedAt.slice(0, 10) : 'Saved';
      return (
        `${pointer}💾 **Slot #${slot}: ${preset.name}**${activeBadge}\n` +
        `┗ Bat \`${s.powerplayBat}/${s.middleBat}/${s.deathBat}\` • Fields \`${FIELD_PRESET_MAP[s.powerplayField].shortTag}/${FIELD_PRESET_MAP[s.middleField].shortTag}/${FIELD_PRESET_MAP[s.deathField].shortTag}\` • ` +
        `**${batN}** Bat • **${bwlN}** Bwl • **${ovN}**/20 Ov • **${muN}** MU • *${savedDay}*`
      );
    });

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`💾 Saved Tactics Presets (3 Slots) — ${team.emoji} ${team.code}`)
      .setDescription(
        `Save up to **3 complete matchday blueprints** (Phases, 2D Fields, Batter Instructions, Bowler Plans, Overs 1–20, Matchups & Impact Sub) and **pick 1 in a single click** before any league game or friendly!\n` +
          `• **Current Editing Target:** **Slot #${selectedSlot}**${selectedPreset ? ` (**${selectedPreset.name}**)` : ' (*Empty*)'}\n` +
          `• **Active For Matches:** ${activePreset ? `✅ **Slot #${activePreset.slot} — ${activePreset.name}**` : '🛠️ Custom Live Plan'}\n\n` +
          `**Your 3 Tactics Slots (${savedPresetsCount}/3 Used):**\n` +
          slotSummaries.join('\n\n')
      )
      .setFooter({ text: 'Tip: Quick-switch anytime with "-tactics 1", "-tactics 2", or "-tactics 3" in your War Room!' });

    const rowSlotSelect = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacsel:preset:${team.id}`)
        .setPlaceholder(`Select Slot to Manage (Slot #${selectedSlot})`)
        .addOptions(
          TACTICS_PRESET_SLOTS.map((slot) => {
            const p = t.savedPresets?.[String(slot) as TacticsPresetSlotKey];
            const isActive = t.activePresetSlot === slot;
            const desc = p
              ? `${isActive ? 'ACTIVE • ' : ''}${Object.keys(p.snapshot.batterPlans || {}).length} bat, ${Object.keys(p.snapshot.bowlerPlans || {}).length} bwl, ${Object.keys(p.snapshot.overBowlerPlan || {}).length}/20 ov`
              : 'Empty slot — click Save Current to store your current build here';
            return {
              label: `Slot #${slot}: ${p ? p.name : 'Empty Slot'}${isActive ? ' ✅' : ''}`.slice(0, 95),
              value: String(slot),
              description: desc.slice(0, 95),
              default: slot === selectedSlot,
            };
          })
        )
    );

    const rowQuickLoad = new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...TACTICS_PRESET_SLOTS.map((slot, idx) => {
        const p = t.savedPresets?.[String(slot) as TacticsPresetSlotKey];
        const numEmoji = ['1️⃣', '2️⃣', '3️⃣'][idx];
        const isActive = t.activePresetSlot === slot;
        const labelText = p ? `${p.name}${isActive ? ' ✓' : ''}` : `Empty #${slot}`;
        return new ButtonBuilder()
          .setCustomId(`tacbtn:quick_load_preset:${team.id}:${slot}`)
          .setLabel(labelText.slice(0, 42))
          .setEmoji(numEmoji)
          .setStyle(isActive ? ButtonStyle.Success : p ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(!p);
      })
    );

    const rowPresetActions = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`tacbtn:load_preset:${team.id}:${selectedSlot}`)
        .setLabel(`Activate #${selectedSlot}`)
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!selectedPreset),
      new ButtonBuilder()
        .setCustomId(`tacbtn:save_preset:${team.id}:${selectedSlot}`)
        .setLabel(`Save Current to #${selectedSlot}`)
        .setEmoji('💾')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`tacbtn:rename_preset:${team.id}:${selectedSlot}`)
        .setLabel(`Rename #${selectedSlot}`)
        .setEmoji('✏️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!selectedPreset),
      new ButtonBuilder()
        .setCustomId(`tacbtn:delete_preset:${team.id}:${selectedSlot}`)
        .setLabel(`Clear #${selectedSlot}`)
        .setEmoji('🗑️')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!selectedPreset)
    );

    return { embeds: [embed], components: [rowSlotSelect, rowQuickLoad, rowPresetActions, navRow] };
  }

  if (tab === 'IMPACT') {
    const scenario: ImpactScenarioKey = opts.impactScenario || 'BAT_FIRST';
    const impactView: 'SUB' | 'TOSS' = opts.impactView === 'TOSS' ? 'TOSS' : 'SUB';
    const storedSubIds = parseJsonIdList(team.impactSubsJson);
    const baseBenchPlayers =
      storedSubIds.length > 0
        ? storedSubIds.map((id) => playerById.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p))
        : autoPick.impactSubs;

    const describePlan = (plan: SituationalImpactPlan) => {
      const sheet = resolveScenarioBaseSheet({
        xiPlayers,
        benchPlayers: baseBenchPlayers,
        roster: team.roster,
        plan,
        teamCode: team.code,
      });
      let tossLine = '🪙 **Toss XI:** *Base Starting XI*';
      if (sheet.tossSwapApplied && sheet.tossIn && sheet.tossOut) {
        tossLine = `🪙 **Toss XI (FREE):** 🟢 **${sheet.tossIn.name}** IN ⇄ 🪑 ${sheet.tossOut.name}`;
      } else if (plan.tossSwapInPlayerId || plan.tossSwapOutPlayerId) {
        const pickedName = playerById.get(plan.tossSwapInPlayerId || plan.tossSwapOutPlayerId || '')?.name || 'Player';
        tossLine = `⏳ **Toss XI:** *Selected ${pickedName} — pick partner in 🪙 Toss XI Flip*`;
      }

      if (!plan.enabled || (plan.triggerMode === 'AUTO' && !plan.subInPlayerId && !plan.subOutPlayerId)) {
        return `${tossLine}\n🔄 **Impact Sub:** 🤖 **Smart Auto** (\`${impactShortLabel}\`)`;
      }
      const trig =
        plan.triggerMode === 'INNINGS_2_START'
          ? '🚀 Start of 2nd Innings (Before Ball 1)'
          : plan.triggerMode === 'INNINGS_1_OVER'
          ? `🏏 Innings 1 — Over ${plan.triggerOver}${plan.triggerOver === 1 ? ' (Uses Match Sub at Ball 1!)' : ''}`
          : plan.triggerMode === 'INNINGS_2_OVER'
          ? `🎯 Innings 2 — Over ${plan.triggerOver}`
          : plan.triggerMode === 'AT_WICKETS'
          ? `🚨 Batting Collapse — At ${plan.triggerWickets}+ Wickets Down`
          : '🤖 Smart Auto Timing';
      const inName = plan.subInPlayerId
        ? playerById.get(plan.subInPlayerId)?.name || '*Bench Player*'
        : '*Best Impact Bench Fit*';
      const outName = plan.subOutPlayerId
        ? playerById.get(plan.subOutPlayerId)?.name || '*XI Player*'
        : '*Lowest Role Fit in XI*';
      const batSlotLine = plan.targetBatPos ? `\n• **Target Bat Pos:** **#${plan.targetBatPos}**` : '';
      return `${tossLine}\n🔄 **Impact Sub:** ✅ **ACTIVE**\n• **When:** ${trig}\n• **Sub:** 🟢 **${inName}** IN ⇄ 🔴 ~~${outName}~~ OUT${batSlotLine}`;
    };

    const curPlan = scenario === 'BAT_FIRST' ? t.impactBatFirstPlan : t.impactBowlFirstPlan;
    const curSheet = resolveScenarioBaseSheet({
      xiPlayers,
      benchPlayers: baseBenchPlayers,
      roster: team.roster,
      plan: curPlan,
      teamCode: team.code,
    });
    const effXiPlayers = curSheet.xi;
    const effBenchPlayers = curSheet.subs;

    const scenarioTitle = scenario === 'BAT_FIRST' ? '🏏 When Batting First' : '🎯 When Bowling First';
    const benchPreview =
      effBenchPlayers.length > 0
        ? effBenchPlayers
            .map(
              (p, i) =>
                `**${i + 1}. ${p.name}** (${p.isOverseas ? '✈️' : '🇮🇳'} ${formatPlayerRoleTag(p)} • BAT ${p.battingOvr} / BWL ${p.bowlingOvr})`
            )
            .join('\n')
        : '*No Impact Bench players selected yet — configure up to 5 subs in `/lineup`!*';

    const curTriggerToken =
      curPlan.triggerMode === 'INNINGS_1_OVER'
        ? `INNINGS_1_OVER:${curPlan.triggerOver}`
        : curPlan.triggerMode === 'INNINGS_2_OVER'
        ? `INNINGS_2_OVER:${curPlan.triggerOver}`
        : curPlan.triggerMode === 'AT_WICKETS'
        ? `AT_WICKETS:${curPlan.triggerWickets}`
        : curPlan.triggerMode;

    const tossHasSwap = Boolean(curPlan.tossSwapInPlayerId && curPlan.tossSwapOutPlayerId && curSheet.tossSwapApplied);
    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(
        `${impactView === 'TOSS' ? '🪙 Toss XI Starter Flip' : '🔄 Impact Player Planner'} — ${team.emoji} ${team.name} | ${scenarioTitle}`
      )
      .setDescription(
        (impactView === 'TOSS'
          ? `Flip **1 Starting XI player** for FREE right after the **Coin Toss** (before Ball 1, **0 Impact Subs spent!**)\n` +
            `• Example: Start **Harshal Patel** if Bowling First (` + '`🪙 Free Toss Flip`' + `), then still keep your **1 Match Impact Sub** to bring **Nicholas Pooran** in for the chase!\n` +
            `• *Rule: Post-Toss Starting XI must still keep max 4 Overseas (5th Overseas comes via your Match Impact Sub).*`
          : `1️⃣ Need a different starter for **Bat First vs Bowl First**? Tap **🪙 Toss XI Flip** (FREE at Toss — keeps your 1 Match Sub for later!).\n` +
            `2️⃣ Pick **when & who** enters as your **1 Match Impact Sub** below (or trigger **🔄 Live Impact Sub** during matches!).\n` +
            `*League Rule: Max 4 Overseas in Starting XI; a 5th Overseas is allowed via your 1 Impact Sub.*`) +
          `\n\n**🪑 ${tossHasSwap ? `Post-Toss Bench (${scenarioTitle})` : 'Your Impact Bench'} (${effBenchPlayers.length}/5):**\n${benchPreview}`
      )
      .addFields(
        { name: '🏏 Plan A — If Batting First', value: describePlan(t.impactBatFirstPlan), inline: true },
        { name: '🎯 Plan B — If Bowling First', value: describePlan(t.impactBowlFirstPlan), inline: true }
      );

    if (impactView === 'TOSS') {
      const rowTossBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`tacimpact_tab:BAT_FIRST:${team.id}:TOSS`)
          .setLabel('Bat-First Plan')
          .setEmoji('🏏')
          .setStyle(scenario === 'BAT_FIRST' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`tacimpact_tab:BOWL_FIRST:${team.id}:TOSS`)
          .setLabel('Bowl-First Plan')
          .setEmoji('🎯')
          .setStyle(scenario === 'BOWL_FIRST' ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`tacimpact_mode:SUB:${team.id}:${scenario}`)
          .setLabel('Impact Sub Setup')
          .setEmoji('🔄')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`tacbtn:cycle_impact_tab:${team.id}:${scenario}:TOSS`)
          .setLabel(`Fallback: ${impactShortLabel}`)
          .setEmoji('🔁')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`tacbtn:reset_toss_swap:${team.id}:${scenario}`)
          .setLabel('Clear Toss Flip')
          .setEmoji('🧹')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(!curPlan.tossSwapInPlayerId && !curPlan.tossSwapOutPlayerId)
      );

      const nonXiPool = [
        ...baseBenchPlayers.filter((p) => !xiSet.has(p.id)),
        ...team.roster
          .filter((r) => !xiSet.has(r.playerId) && !baseBenchPlayers.some((b) => b.id === r.playerId))
          .sort((a, b) => b.player.overallRating - a.player.overallRating)
          .map((r) => r.player),
      ].slice(0, 24);

      const curTossIn = curPlan.tossSwapInPlayerId ? playerById.get(curPlan.tossSwapInPlayerId) : undefined;
      const curTossOut = curPlan.tossSwapOutPlayerId ? playerById.get(curPlan.tossSwapOutPlayerId) : undefined;

      const rowTossIn = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`tacimpact:toss_in:${team.id}:${scenario}:TOSS`)
          .setPlaceholder(
            `🟢 Toss Starter IN (${scenario === 'BAT_FIRST' ? 'Bat 1st' : 'Bowl 1st'}): ${curTossIn ? curTossIn.name : 'None (Use Base XI)'}`
          )
          .addOptions([
            {
              label: '❌ None — Keep Base Starting XI (No Toss Flip)',
              value: '__NONE__',
              description: 'Use your Base Playing XI without swapping at the Toss',
              default: !curTossIn,
            },
            ...nonXiPool.map((p) => ({
              label: `🟢 Start: ${p.name} (${p.isOverseas ? '✈️' : '🇮🇳'} • BAT ${p.battingOvr}/BWL ${p.bowlingOvr})`.slice(0, 95),
              value: p.id,
              description: `${baseBenchPlayers.some((b) => b.id === p.id) ? 'Impact Bench' : 'Reserve Squad'} • ${p.primaryRole} • OVR ${p.overallRating}`.slice(0, 95),
              default: curTossIn?.id === p.id,
            })),
          ])
      );

      const rowTossOut = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`tacimpact:toss_out:${team.id}:${scenario}:TOSS`)
          .setPlaceholder(
            `🔴 Moves to Bench (${scenario === 'BAT_FIRST' ? 'Bat 1st' : 'Bowl 1st'}): ${curTossOut ? curTossOut.name : 'Pick XI Player'}`
          )
          .addOptions([
            {
              label: '❌ None — Clear Bench Swap',
              value: '__NONE__',
              description: 'Keep all Base XI players starting at the Toss',
              default: !curTossOut,
            },
            ...xiPlayers.slice(0, 24).map((p, i) => ({
              label: `🔴 Bench #${i + 1}: ${p.name} (${p.isOverseas ? '✈️' : '🇮🇳'} • BAT ${p.battingOvr}/BWL ${p.bowlingOvr})`.slice(0, 95),
              value: p.id,
              description: `Base XI #${i + 1} • ${p.primaryRole} • OVR ${p.overallRating}`.slice(0, 95),
              default: curTossOut?.id === p.id,
            })),
          ])
      );

      return { embeds: [embed], components: [rowTossBtns, rowTossIn, rowTossOut, navRow] };
    }

    const rowScenarioBtns = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`tacimpact_tab:BAT_FIRST:${team.id}:SUB`)
        .setLabel('Bat-First Plan')
        .setEmoji('🏏')
        .setStyle(scenario === 'BAT_FIRST' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`tacimpact_tab:BOWL_FIRST:${team.id}:SUB`)
        .setLabel('Bowl-First Plan')
        .setEmoji('🎯')
        .setStyle(scenario === 'BOWL_FIRST' ? ButtonStyle.Primary : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`tacimpact_mode:TOSS:${team.id}:${scenario}`)
        .setLabel(tossHasSwap ? 'Toss XI Flip ✅' : 'Toss XI Flip')
        .setEmoji('🪙')
        .setStyle(tossHasSwap ? ButtonStyle.Success : ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`tacbtn:impact_batpos:${team.id}:${scenario}`)
        .setLabel(curPlan.targetBatPos ? `Bat Slot: #${curPlan.targetBatPos}` : 'Bat Slot: Auto')
        .setEmoji('🔢')
        .setStyle(curPlan.targetBatPos ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`tacbtn:reset_impact:${team.id}:${scenario}`)
        .setLabel('Reset Plan')
        .setEmoji('🧹')
        .setStyle(ButtonStyle.Danger)
    );

    const triggerOptions = [
      { label: '🤖 Smart Auto (Use Fallback Rule)', value: 'AUTO', desc: 'Follow Auto / Bat Deep / Extra Bowler dynamically' },
      { label: '🚀 Start of 2nd Innings (Before Ball 1)', value: 'INNINGS_2_START', desc: 'Ideal after batting/bowling 1st innings to flip XI role!' },
      { label: '🏏 Innings 1 — Over 1 (Uses Sub at Ball 1!)', value: 'INNINGS_1_OVER:1', desc: 'WARNING: Uses your 1 sub immediately (prefer Toss XI Flip instead!)' },
      { label: '🏏 Innings 1 — Over 10 (Mid-Innings)', value: 'INNINGS_1_OVER:10', desc: 'Auto-trigger right before 1st innings Over 10' },
      { label: '🏏 Innings 1 — Over 14 (Death Push)', value: 'INNINGS_1_OVER:14', desc: 'Auto-trigger right before 1st innings Over 14' },
      { label: '🚨 Collapse Shield — At 3+ Wkts Down (Bat)', value: 'AT_WICKETS:3', desc: 'Bring Impact Batter immediately upon 3rd wicket' },
      { label: '🚨 Collapse Shield — At 4+ Wkts Down (Bat)', value: 'AT_WICKETS:4', desc: 'Bring Impact Batter immediately upon 4th wicket' },
      { label: '🎯 Innings 2 — Over 10 (Mid 2nd Innings)', value: 'INNINGS_2_OVER:10', desc: 'Auto-trigger right before 2nd innings Over 10' },
      { label: '💀 Innings 2 — Over 15 (Death Overs)', value: 'INNINGS_2_OVER:15', desc: 'Bring death specialist / finisher at Over 15 of 2nd innings' },
      { label: '💀 Innings 2 — Over 17 (Final Death)', value: 'INNINGS_2_OVER:17', desc: 'Last-3-over strike Impact Player at Over 17' },
      { label: '🔢 Custom Innings & Exact Over (1–20)...', value: '__CUSTOM_OVER__', desc: 'Type any exact Over 1-20 & Innings 1 or 2 via popup' },
    ];

    const rowTrigger = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacimpact:trigger:${team.id}:${scenario}:SUB`)
        .setPlaceholder(`⏱️ When to Trigger (${scenarioTitle})`)
        .addOptions(
          triggerOptions.map((o) => ({
            label: o.label,
            value: o.value,
            description: o.desc,
            default: o.value === curTriggerToken,
          }))
        )
    );

    const rowSubIn = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacimpact:in:${team.id}:${scenario}:SUB`)
        .setPlaceholder(`🟢 Coming IN: ${curPlan.subInPlayerId ? playerById.get(curPlan.subInPlayerId)?.name || 'Bench Player' : 'Best Fit Auto'}`)
        .addOptions([
          {
            label: '🤖 Best Fit From Impact Bench (Auto)',
            value: '__AUTO__',
            description: 'Engine picks highest-rated legal bench fit for the moment',
            default: !curPlan.subInPlayerId,
          },
          ...effBenchPlayers.slice(0, 24).map((p) => ({
            label: `🟢 IN: ${p.name} (${p.isOverseas ? '✈️' : '🇮🇳'} • BAT ${p.battingOvr}/BWL ${p.bowlingOvr})`.slice(0, 95),
            value: p.id,
            description: `${p.primaryRole} • OVR ${p.overallRating}`.slice(0, 95),
            default: curPlan.subInPlayerId === p.id,
          })),
        ])
    );

    const rowSubOut = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`tacimpact:out:${team.id}:${scenario}:SUB`)
        .setPlaceholder(`🔴 Going OUT: ${curPlan.subOutPlayerId ? playerById.get(curPlan.subOutPlayerId)?.name || 'XI Player' : 'Auto Lowest Role Fit'}`)
        .addOptions([
          {
            label: '🤖 Auto-Swap Lowest Fit Role in XI',
            value: '__AUTO__',
            description: 'Automatically replaces lowest-impact unused batter / non-bowler',
            default: !curPlan.subOutPlayerId,
          },
          ...effXiPlayers.slice(0, 24).map((p) => ({
            label: `🔴 OUT: ${p.name} (${p.isOverseas ? '✈️' : '🇮🇳'} • BAT ${p.battingOvr}/BWL ${p.bowlingOvr})`.slice(0, 95),
            value: p.id,
            description: `${p.primaryRole} • OVR ${p.overallRating}`.slice(0, 95),
            default: curPlan.subOutPlayerId === p.id,
          })),
        ])
    );

    return { embeds: [embed], components: [rowScenarioBtns, rowTrigger, rowSubIn, rowSubOut, navRow] };
  }

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🧠 Tactical Control Room — ${team.emoji} ${team.name}`)
    .setDescription(
      `Your pre-match tactics run **automatically even when you are offline** — and during live matches you can override **on-the-spot** or click **📋 Follow Pre-Plan** anytime!\n` +
        `• **Team Form:** ${formDisplay} • **Record:** ${team.won}W-${team.lost}L (${team.points} pts)\n` +
        `• **Saved Preset:** ${activePreset ? `💾 **Slot #${activePreset.slot} — ${activePreset.name}**` : '🛠️ **Custom Build**'} (${savedPresetsCount}/3 slots used)`
    )
    .addFields(
      {
        name: '🏏 Phase Batting & Plans',
        value:
          `• **PP (1–6):** Bat \`${t.powerplayBat}\` • Bowl \`${t.powerplayBowl}\`\n` +
          `• **Mid (7–15):** Bat \`${t.middleBat}\` • Bowl \`${t.middleBowl}\`\n` +
          `• **Death (16–20):** Bat \`${t.deathBat}\` • Bowl \`${t.deathBowl}\`\n` +
          `• **Impact Sub:** \`${t.impactSubMode}\`${t.impactBatFirstPlan.enabled || t.impactBowlFirstPlan.enabled ? ' (+Custom Plans ✅)' : ''}`,
        inline: true,
      },
      {
        name: '🗺️ Custom Player & Matchup Rules',
        value:
          `• **PP Field:** \`${FIELD_PRESET_MAP[t.powerplayField].shortTag}\` + \`${BOWLING_LINE_MAP[t.powerplayLine].shortTag}\`\n` +
          `• **Mid Field:** \`${FIELD_PRESET_MAP[t.middleField].shortTag}\` + \`${BOWLING_LINE_MAP[t.middleLine].shortTag}\`\n` +
          `• **Death Field:** \`${FIELD_PRESET_MAP[t.deathField].shortTag}\` + \`${BOWLING_LINE_MAP[t.deathLine].shortTag}\`\n` +
          `• **Custom:** \`${batterPlanCount} Batter(s)\` • \`${bowlerPlanCount} Bowler(s)\` • \`${matchupPlanCount} Matchup(s)\` • \`${scheduledOversCount}/20 Ov\``,
        inline: true,
      }
    );

  const rowMainActions = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`tacnav:PHASE:${team.id}`).setLabel('Phase Fields & Bowl').setEmoji('🗺️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`tacnav:IMPACT:${team.id}`).setLabel(`Impact Plans (${impactShortLabel})`).setEmoji('🔄').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`tacnav:PRESETS:${team.id}`).setLabel(`Presets (${savedPresetsCount}/3)`).setEmoji('💾').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`tacnav:CONDITION:${team.id}`).setLabel('Form & Fitness').setEmoji('🩺').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`tacbtn:reset_defaults:${team.id}`).setLabel('Smart Defaults').setEmoji('♻️').setStyle(ButtonStyle.Danger)
  );

  const rowBatPP = buildBattingTempoRow(team.id, 'powerplayBat', 'PP', t.powerplayBat);
  const rowBatMid = buildBattingTempoRow(team.id, 'middleBat', 'Mid', t.middleBat);
  const rowBatDeath = buildBattingTempoRow(team.id, 'deathBat', 'Death', t.deathBat);

  return { embeds: [embed], components: [rowMainActions, rowBatPP, rowBatMid, rowBatDeath, navRow] };
}

export async function cmdTactics(src: CommandSource, args: string[] = []): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, !src.channel || !('name' in src.channel) || !src.channel.name?.toLowerCase().includes('war-room'));
  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    undefined,
    roleIds,
    'TACTICS',
    src.channelId,
    isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId)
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

  const cleanArgs = args.map((a) => a.trim()).filter(Boolean);
  const first = cleanArgs[0]?.toLowerCase();
  if (first === 'presets' || first === 'preset' || first === 'slots') {
    const second = cleanArgs[1];
    if (second && /^[123]$/.test(second)) {
      const slot = Number(second) as TacticsPresetSlot;
      const res = await loadTacticsPreset(team.id, slot);
      const payload = await buildTacticsMessagePayload(team.id, { tab: 'PRESETS', presetSlot: slot });
      await replySource(src, { content: res.message, ...payload, ephemeral: outsideWarRoom });
      return;
    }
    const payload = await buildTacticsMessagePayload(team.id, { tab: 'PRESETS' });
    await replySource(src, { ...payload, ephemeral: outsideWarRoom });
    return;
  }
  if (first && /^[123]$/.test(first)) {
    const slot = Number(first) as TacticsPresetSlot;
    const res = await loadTacticsPreset(team.id, slot);
    const payload = await buildTacticsMessagePayload(team.id, { tab: res.success ? 'MAIN' : 'PRESETS', presetSlot: slot });
    await replySource(src, { content: res.message, ...payload, ephemeral: outsideWarRoom });
    return;
  }
  if (first === 'save' && cleanArgs[1] && /^[123]$/.test(cleanArgs[1])) {
    const slot = Number(cleanArgs[1]) as TacticsPresetSlot;
    const customName = cleanArgs.slice(2).join(' ').trim() || undefined;
    const res = await saveTacticsPreset(team.id, slot, customName);
    const payload = await buildTacticsMessagePayload(team.id, { tab: 'PRESETS', presetSlot: slot });
    await replySource(src, { content: res.message, ...payload, ephemeral: outsideWarRoom });
    return;
  }

  const payload = await buildTacticsMessagePayload(team.id);
  await replySource(src, { ...payload, ephemeral: outsideWarRoom });
}

export async function buildCoManagerPanelPayload(teamId: string, selectedUserId?: string) {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const coManagers = parseCoManagers(team);
  const activeTarget =
    (selectedUserId ? coManagers.find((c) => c.userId === selectedUserId) : null) || coManagers[0] || null;
  const activeBidderId = getEffectiveBidderId(team);

  const staffLines =
    coManagers.length > 0
      ? coManagers.map((cm, idx) => {
          const isTarget = activeTarget?.userId === cm.userId;
          const isBidder = activeBidderId === cm.userId;
          const badges = [
            cm.duties.includes('RETENTIONS') ? '🔒 Retain' : null,
            cm.duties.includes('LINEUP') ? '📋 Lineup' : null,
            cm.duties.includes('TACTICS') ? '🧠 Tactics & Live' : null,
            isBidder ? '🔨 **Active Bidder**' : cm.duties.includes('AUCTION') ? '🔨 Auction Ready' : null,
          ]
            .filter(Boolean)
            .join(' • ');
          return `${isTarget ? '👉 ' : ''}**#${idx + 1}** <@${cm.userId}> — **${cm.roleTitle}**\n┗ ${badges || '*View Only*'}`;
        })
      : ['*No Co-Managers appointed yet — pick any server member below or run `/comanager assign @user`!*'];

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🤝 Franchise Co-Managers & Work Distribution — ${team.emoji} ${team.name}`)
    .setDescription(
      `Distribute franchise work freely between your **Head Manager** and up to **${MAX_CO_MANAGERS_PER_TEAM} Co-Managers**. Every Co-Manager gets your private ${team.roleId ? `<@&${team.roleId}>` : 'Franchise Role'} & ${team.officeChannelId ? `<#${team.officeChannelId}>` : 'War Room'} access automatically!\n\n` +
        `👑 **Head Manager:** ${team.managerId ? `<@${team.managerId}>` : '*Vacant*'} *(Full Authority)*\n` +
        `🔨 **Active Auction Bidder (\`@🔨 Auction Bidder\`):** ${activeBidderId ? `<@${activeBidderId}>` : '*None*'} *(1 per team)*\n` +
        `🎓 **Advisor Tactical Edit:** ${team.advisorAccessAllowed ? '✅ **ALLOWED** *(Lineup & Tactics unlocked)*' : '🔒 **View-Only** *(Tap button below or run `/comanager advisor enabled:True`)*'}\n\n` +
        `**📋 Assigned Co-Managers (${coManagers.length}/${MAX_CO_MANAGERS_PER_TEAM}):**\n` +
        staffLines.join('\n')
    )
    .addFields({
      name: '🧩 Work Domains You Can Split',
      value:
        '• 🔒 **Retentions & Releases** (`/retain`, `/release`)\n' +
        '• 📋 **Lineup & Leadership** (`/lineup set/auto`, `C/VC/WK`)\n' +
        '• 🧠 **Tactics & Live Match** (`/tactics`, 2D Fields, DRS, Timeouts)\n' +
        '• 🔨 **Auction & RTM** (Transfers `@🔨 Auction Bidder` in 1 click)',
    });

  const rows: any[] = [];

  if (coManagers.length > 0 && activeTarget) {
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`cmsel:target:${team.id}`)
          .setPlaceholder(`Editing Co-Manager #${coManagers.findIndex((c) => c.userId === activeTarget.userId) + 1}`)
          .addOptions(
            coManagers.map((cm, i) => ({
              label: `Co-Manager #${i + 1} (${cm.roleTitle})`.slice(0, 95),
              value: cm.userId,
              description: `Duties: ${cm.duties.map((d) => DUTY_META[d].shortTag).join(', ') || 'View Only'}`.slice(0, 95),
              default: cm.userId === activeTarget.userId,
            }))
          )
      )
    );

    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`cmset:preset:${team.id}:${activeTarget.userId}`)
          .setPlaceholder(`Role Preset: ${activeTarget.roleTitle}`.slice(0, 140))
          .addOptions(
            (['FULL', 'AUCTION', 'TACTICS', 'LINEUP'] as CoManagerPresetKey[]).map((key) => {
              const def = CO_MANAGER_PRESETS[key];
              return {
                label: `${def.emoji} ${def.label}`.slice(0, 95),
                value: key,
                description: def.description.slice(0, 95),
                default: activeTarget.preset === key,
              };
            })
          )
      )
    );

    const hasRetain = activeTarget.duties.includes('RETENTIONS');
    const hasLineup = activeTarget.duties.includes('LINEUP');
    const hasTactics = activeTarget.duties.includes('TACTICS');
    const isBidder = activeBidderId === activeTarget.userId;

    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`cmtog:RETENTIONS:${team.id}:${activeTarget.userId}`)
          .setLabel('Retentions')
          .setEmoji('🔒')
          .setStyle(hasRetain ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`cmtog:LINEUP:${team.id}:${activeTarget.userId}`)
          .setLabel('Lineup & XI')
          .setEmoji('📋')
          .setStyle(hasLineup ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`cmtog:TACTICS:${team.id}:${activeTarget.userId}`)
          .setLabel('Tactics & Live')
          .setEmoji('🧠')
          .setStyle(hasTactics ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`cmtog:AUCTION:${team.id}:${activeTarget.userId}`)
          .setLabel(isBidder ? 'Bidder: ACTIVE' : 'Give Bidder')
          .setEmoji('🔨')
          .setStyle(isBidder ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`cmbtn:remove:${team.id}:${activeTarget.userId}`)
          .setLabel('Remove')
          .setEmoji('🗑️')
          .setStyle(ButtonStyle.Danger)
      )
    );
  }

  if (coManagers.length < MAX_CO_MANAGERS_PER_TEAM) {
    rows.push(
      new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`cmsel:adduser:${team.id}`)
          .setPlaceholder(`➕ Appoint Co-Manager (${coManagers.length}/${MAX_CO_MANAGERS_PER_TEAM} slots used)`)
          .setMinValues(1)
          .setMaxValues(1)
      )
    );
  }

  const utilBtns = [
    new ButtonBuilder()
      .setCustomId(`cmbtn:refresh:${team.id}`)
      .setLabel('Refresh')
      .setEmoji('🔄')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`cmbtn:advisor:${team.id}`)
      .setLabel(team.advisorAccessAllowed ? 'Advisor Edit: ON' : 'Advisor Edit: OFF')
      .setEmoji('🎓')
      .setStyle(team.advisorAccessAllowed ? ButtonStyle.Success : ButtonStyle.Secondary),
  ];
  if (team.managerId && activeBidderId !== team.managerId) {
    utilBtns.push(
      new ButtonBuilder()
        .setCustomId(`cmbtn:claimbidder:${team.id}`)
        .setLabel('Reclaim Bidder (Manager)')
        .setEmoji('🔨')
        .setStyle(ButtonStyle.Primary)
    );
  }
  if (coManagers.length > 0) {
    utilBtns.push(
      new ButtonBuilder()
        .setCustomId(`cmbtn:leave:${team.id}`)
        .setLabel('Step Down (Co-Mgr)')
        .setEmoji('🚪')
        .setStyle(ButtonStyle.Secondary)
    );
  }
  rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(utilBtns));

  return { embeds: [embed], components: rows };
}

export async function cmdCoManagerPanel(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId),
    teamArg,
    getSourceRoleIds(src),
    undefined,
    src.channelId
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }
  const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  const payload = await buildCoManagerPanelPayload(team.id);
  await replySource(src, { ...payload, ephemeral: outsideWarRoom });
}

export async function cmdCoManagerAssign(
  src: CommandSource,
  targetUserId: string,
  targetIsBot = false,
  roleArg?: string,
  teamArg?: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const preset = roleArg ? resolveCoManagerPresetKey(roleArg) || 'FULL' : 'FULL';
  const res = await assignOrUpdateTeamCoManager({
    seasonId: season.id,
    guildId,
    guild: src.guild || null,
    actorId: user.id,
    isAdmin: isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId),
    targetUserId,
    targetIsBot,
    channelId: src.channelId,
    teamInput: teamArg,
    preset,
  });
  const isPrivate = Boolean(res.team?.officeChannelId && src.channelId !== res.team.officeChannelId);
  await replySource(src, { content: res.message, ephemeral: !res.success || isPrivate });
}

export async function cmdCoManagerWork(
  src: CommandSource,
  targetUserId: string,
  roleArg: string,
  teamArg?: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const preset = resolveCoManagerPresetKey(roleArg);
  if (!preset) {
    await replySource(src, {
      content: '❌ Unknown work role! Use `FULL`, `AUCTION`, `TACTICS`, or `LINEUP` (or toggle individual tasks in `/comanager panel`).',
      ephemeral: true,
    });
    return;
  }
  const res = await updateCoManagerDuties({
    seasonId: season.id,
    guildId,
    guild: src.guild || null,
    actorId: user.id,
    isAdmin: isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId),
    targetUserId,
    channelId: src.channelId,
    teamInput: teamArg,
    preset,
  });
  await replySource(src, { content: res.message, ephemeral: !res.success });
}

export async function cmdCoManagerRemove(src: CommandSource, targetUserId: string, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const res = await removeTeamCoManager({
    seasonId: season.id,
    guildId,
    guild: src.guild || null,
    actorId: user.id,
    isAdmin: isAuctioneerOrAdmin(src, config.staffRoleId, config.auctioneerRoleId),
    targetUserId,
    channelId: src.channelId,
    teamInput: teamArg,
  });
  await replySource(src, { content: res.message, ephemeral: !res.success });
}

export async function cmdCoManagerAdvisor(
  src: CommandSource,
  enabled?: boolean,
  teamArg?: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const res = await setTeamAdvisorAccess({
    seasonId: season.id,
    actorId: user.id,
    isAdmin: isStaffOrAdmin(src, config.staffRoleId),
    teamInput: teamArg,
    channelId: src.channelId,
    enabled,
  });
  await replySource(src, { content: res.message, ephemeral: !res.success });
}

export async function cmdCoManagerLeave(src: CommandSource): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { season } = await getOrCreateActiveSeason(guildId);
  const res = await removeTeamCoManager({
    seasonId: season.id,
    guildId,
    guild: src.guild || null,
    actorId: user.id,
    isAdmin: false,
    targetUserId: user.id,
    selfResign: true,
  });
  await replySource(src, { content: res.message, ephemeral: !res.success });
}

export async function cmdIconList(src: CommandSource, teamInput?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamInput,
    userId: getSourceUser(src).id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const embed = await buildIconListEmbed(season.id, teamInput);
  await replySource(src, { embeds: [embed] });
}

export async function cmdIconPick(
  src: CommandSource,
  playerQuery?: string,
  teamOverride?: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  if (!playerQuery?.trim()) {
    await cmdIconList(src, teamOverride);
    return;
  }
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamOverride,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const res = await pickFranchiseIcon({
    seasonId: season.id,
    actorUserId: user.id,
    isAdmin: isStaffOrAdmin(src, config.staffRoleId),
    memberRoleIds: getSourceRoleIds(src),
    playerQuery: playerQuery.trim(),
    teamOverride,
    channelId: src.channelId,
  });
  await replySource(src, { content: res.message, ephemeral: !res.success });
  if (res.success && res.trackerPayload) {
    await logIconPickTrackerEvent({
      client: src.client,
      guildId,
      ...res.trackerPayload,
    });
  }
}

export async function cmdIconRelease(src: CommandSource, teamOverride?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamOverride,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });
  const res = await releaseFranchiseIcon({
    seasonId: season.id,
    actorUserId: user.id,
    isAdmin: isStaffOrAdmin(src, config.staffRoleId),
    memberRoleIds: getSourceRoleIds(src),
    teamOverride,
    channelId: src.channelId,
  });
  await replySource(src, { content: res.message, ephemeral: !res.success });
  if (res.success && res.teamCode && res.playerName) {
    await logIconReleaseTrackerEvent({
      client: src.client,
      guildId,
      playerName: res.playerName,
      teamCode: res.teamCode,
    });
  }
}

export async function cmdIconBoard(src: CommandSource): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { season } = await getOrCreateActiveSeason(guildId);
  const embed = await buildIconBoardEmbed(season.id);
  await replySource(src, { embeds: [embed] });
}

export async function cmdIconToggle(src: CommandSource, enabled?: boolean): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { config, season } = await getOrCreateActiveSeason(guildId);
  if (!isStaffOrAdmin(src, config.staffRoleId)) {
    await replySource(src, { content: '❌ Only Admins / Commissioners can enable or pause Icon Picks.', ephemeral: true });
    return;
  }
  const nextVal = enabled ?? !season.iconPicksEnabled;
  await prisma.leagueSeason.update({
    where: { id: season.id },
    data: { iconPicksEnabled: nextVal },
  });
  await replySource(
    src,
    nextVal
      ? '👑🔓 **Franchise Icon Picks & Changes UNLOCKED (ON)!**\nEvery franchise can now pick, release, or swap their 1 Icon Legend (`91–92 OVR`) via `/icon change <player>` / `-icon change <player>` (or `/icon pick`).\nRun `/icon toggle enabled:False` (`-icon toggle off`) when ready to lock!'
      : '🔒 **Franchise Icon Picks & Changes LOCKED (OFF)!**\nAll existing Icon picks are preserved and managers can no longer pick, swap, or release Icons until toggled ON again.'
  );
}

export async function cmdTradePropose(
  src: CommandSource,
  opts: {
    targetTeam: string;
    give?: string;
    get?: string;
    cash?: string;
    note?: string;
  }
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: opts.targetTeam,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });

  await deferIfSlash(src, true);
  const res = await proposePlayerTrade({
    client: src.client,
    guildId,
    seasonId: season.id,
    actorUserId: user.id,
    isAdmin: isStaffOrAdmin(src, config.staffRoleId),
    memberRoleIds: getSourceRoleIds(src),
    targetTeamCode: opts.targetTeam,
    giveRaw: opts.give,
    getRaw: opts.get,
    cashRaw: opts.cash,
    note: opts.note,
    fallbackChannelId: src.channelId,
  });

  await replySource(src, { content: res.message, ephemeral: true });
}

export async function cmdTradeList(src: CommandSource, teamArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: teamArg,
    userId: getSourceUser(src).id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: !teamArg,
  });
  const embed = await buildTradeListEmbed(season.id, teamArg);
  await replySource(src, { embeds: [embed] });
}

export async function cmdTradeRespond(
  src: CommandSource,
  tradeId: string,
  action: 'ACCEPT' | 'REJECT' | 'CANCEL'
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    userId: user.id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: true,
  });

  await deferIfSlash(src, action !== 'ACCEPT');
  const res = await respondToPlayerTrade({
    client: src.client,
    guildId,
    seasonId: season.id,
    tradeId: tradeId.trim(),
    action,
    actorUserId: user.id,
    isAdmin: isStaffOrAdmin(src, config.staffRoleId),
    memberRoleIds: getSourceRoleIds(src),
  });
  await replySource(src, { content: res.message, ephemeral: !res.success || action !== 'ACCEPT' });
}

export async function cmdForm(src: CommandSource, targetArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, false);

  const [{ season }, emojis] = await Promise.all([
    getOrCreateActiveSeason(guildId),
    resolveGuildFormEmojis({ guildId, guild: src.guild, client: src.client }),
  ]);

  const query = targetArg?.trim();
  const teamCode = query ? resolveTeamCode(query) : null;

  // 1) Franchise-wide form tracker (e.g. `-form mi` or `-form mine`)
  if (teamCode || (query && ['mine', 'my'].includes(query.toLowerCase()))) {
    const code =
      teamCode ||
      (await resolveUserTeam(season.id, getSourceUser(src).id, getSourceRoleIds(src)))?.code;
    if (!code) {
      await replySource(src, '❌ Specify a team code (e.g. `-form mi`) or player name (e.g. `-form Kohli`).');
      return;
    }
    const team = await getTeamWithSquad(season.id, code);
    if (!team) {
      await replySource(src, `❌ Franchise \`${code}\` not found.`);
      return;
    }

    const sortedRoster = [...team.roster].sort(
      (a, b) => b.formTier - a.formTier || b.formScore - a.formScore || b.player.overallRating - a.player.overallRating
    );
    const lines = sortedRoster.map((r) => {
      const fTier = clampFormTier(r.formTier);
      const meta = getFormMeta(fTier);
      const recent = parseRecentFormJson(r.recentFormJson);
      const trend = recent.length > 0 ? recent.map((m) => emojis[m.tier]).join(' ') : '*No matches yet*';
      const fatTag = r.fatigueLoad >= 60 ? ` • 😴 ${r.fatigueLoad}%` : '';
      return `${emojis[fTier]} **${r.player.name}** — ${meta.label} (\`${meta.ovrDelta >= 0 ? '+' : ''}${meta.ovrDelta} OVR\`) • Recent: ${trend}${fatTag}`;
    });

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(`📈 ${team.emoji} ${team.name} — Squad Form & Fatigue Tracker`)
      .setDescription(
        `**5-Tier Legend:** ${emojis[5]} Peak (+5) • ${emojis[4]} Good (+3) • ${emojis[3]} Steady (0) • ${emojis[2]} Cold (-3) • ${emojis[1]} Slump (-6)\n\n` +
          (lines.join('\n').slice(0, 3850) || '*Empty squad*')
      )
      .setFooter({ text: 'Use /form <player name> for a 5-match Form Graph PNG!' });
    await replySource(src, { embeds: [embed] });
    return;
  }

  // 2) Single-player 5-match Form Trend Graph PNG
  if (query && !['hot', 'cold', 'all', 'league', 'leaders'].includes(query.toLowerCase())) {
    const player = await findPlayerByQuery(query);
    if (player) {
      const rosterRow = await prisma.teamRosterPlayer.findUnique({
        where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
        include: { team: true },
      });
      const fTier = clampFormTier(rosterRow?.formTier ?? 3);
      const fMeta = getFormMeta(fTier);
      const recent = parseRecentFormJson(rosterRow?.recentFormJson);
      const png = await renderPlayerFormTrendCard({
        playerName: player.name,
        teamCode: rosterRow?.team.code || null,
        teamName: rosterRow?.team.name || null,
        teamLogoUrl: rosterRow?.team.logoUrl || null,
        baseOvr: player.overallRating,
        formTier: fTier,
        formScore: rosterRow?.formScore ?? 0,
        fatigueLoad: rosterRow?.fatigueLoad ?? 0,
        recentMatches: recent,
      }).catch(() => null);

      const recentLines =
        recent.length > 0
          ? recent.map((m) => `${emojis[m.tier]} **MD ${m.md} (#${m.matchNo}):** **${m.rating.toFixed(1)}/10** — ${m.summary}`).join('\n')
          : '*No completed matches yet this season.*';

      const embed = new EmbedBuilder()
        .setColor(fMeta.colorHex as `#${string}`)
        .setTitle(`${emojis[fTier]} ${player.name} — Match Form Profile`)
        .setDescription(
          `**Current Form:** ${emojis[fTier]} **${fMeta.label}** (\`${fMeta.ovrDelta >= 0 ? '+' : ''}${fMeta.ovrDelta} OVR\` • Momentum \`${(rosterRow?.formScore ?? 0).toFixed(1)}\`)\n` +
            `**Workload Fatigue:** **${rosterRow?.fatigueLoad ?? 0}%**\n\n` +
            `**Last 5 Matches:**\n${recentLines}`
        );

      if (png) {
        const att = new AttachmentBuilder(png, { name: `form_${player.slug}.png` });
        embed.setImage(`attachment://form_${player.slug}.png`);
        await replySource(src, { embeds: [embed], files: [att] });
      } else {
        await replySource(src, { embeds: [embed] });
      }
      return;
    }
  }

  // 3) League-wide Hot Form vs Slump Leaderboard + Visual Form Board PNG
  const overview = await getSeasonFormOverview(season.id);
  const fmtEntry = (e: (typeof overview.hotPlayers)[number]) => {
    const t = clampFormTier(e.formTier);
    const meta = getFormMeta(t);
    const last = parseRecentFormJson(e.recentFormJson).slice(-1)[0];
    return `${emojis[t]} **${e.player.name}** (${e.team.code}) — ${meta.ovrDelta >= 0 ? '+' : ''}${meta.ovrDelta} OVR • Score \`${e.formScore >= 0 ? '+' : ''}${e.formScore.toFixed(1)}\`${last ? ` *(${last.summary})*` : ''}`;
  };

  const hotList = (overview.hotPlayers.length > 0 ? overview.hotPlayers : overview.allEntries).slice(0, 6);
  const coldList = (overview.coldPlayers.length > 0 ? overview.coldPlayers : overview.allEntries.slice().reverse()).slice(0, 6);

  const toBoardRows = (list: typeof hotList) =>
    list.map((e) => {
      const last = parseRecentFormJson(e.recentFormJson).slice(-1)[0];
      return {
        playerName: e.player.name,
        teamCode: e.team.code,
        teamLogoUrl: e.team.logoUrl,
        formTier: clampFormTier(e.formTier),
        formScore: e.formScore,
        baseOvr: e.player.overallRating,
        fatigueLoad: e.fatigueLoad,
        lastSummary: last?.summary || 'Ready',
      };
    });

  const png = await renderSeasonFormBoardCard(season.name, toBoardRows(hotList), toBoardRows(coldList)).catch(() => null);
  const fatigueLines =
    overview.highFatigue.length > 0
      ? overview.highFatigue.map((f) => `😴 **${f.player.name}** (${f.team.code}) — **${f.fatigueLoad}%** strain`).join('\n')
      : '*All squads well rested.*';

  const embed = new EmbedBuilder()
    .setColor('#00E59B')
    .setTitle(`📈 ${season.name} — League Form & Workload Tracker`)
    .setDescription(
      `**Form Arrow Legend:** ${emojis[5]} Peak (+5) • ${emojis[4]} Good (+3) • ${emojis[3]} Steady (0) • ${emojis[2]} Cold (-3) • ${emojis[1]} Slump (-6)\n` +
        `Use \`/form <team>\` for squad arrows or \`/form <player>\` for a 5-Match Trend PNG!`
    )
    .addFields(
      { name: `${emojis[5]} Hottest Form`, value: hotList.map(fmtEntry).join('\n').slice(0, 1020) || '*Play matches to build form!*' },
      { name: `${emojis[1]} Cold & Slump Watch`, value: coldList.map(fmtEntry).join('\n').slice(0, 1020) || '*None yet.*' },
      { name: '🔋 High Workload / Rest Watch', value: fatigueLines.slice(0, 1020) }
    );

  if (png) {
    const att = new AttachmentBuilder(png, { name: 'league_form_board.png' });
    embed.setImage('attachment://league_form_board.png');
    await replySource(src, { embeds: [embed], files: [att] });
  } else {
    await replySource(src, { embeds: [embed] });
  }
}

function parsePitchKeyword(raw?: string): PitchType | undefined {
  if (!raw) return undefined;
  const k = raw.trim().toLowerCase();
  if (k === 'flat' || k === 'flat_highway' || k === 'batting' || k === 'highway') return 'FLAT_HIGHWAY';
  if (k === 'pace' || k === 'pace_bounce' || k === 'fast' || k === 'bounce') return 'PACE_BOUNCE';
  if (k === 'spin' || k === 'spin_turner' || k === 'turner') return 'SPIN_TURNER';
  if (k === 'balanced' || k === 'bal') return 'BALANCED';
  return undefined;
}

export function parseAnalyzerPrefixArgs(args: string[]): {
  mode: 'SQUAD' | 'MATCH' | 'APPLY';
  teamCode?: string;
  matchNumber?: number;
  pitch?: PitchType;
} {
  const clean = args.map((a) => a.trim()).filter(Boolean);
  let mode: 'SQUAD' | 'MATCH' | 'APPLY' = 'SQUAD';
  let teamCode: string | undefined;
  let matchNumber: number | undefined;
  let pitch: PitchType | undefined;

  for (const tok of clean) {
    const lower = tok.toLowerCase();
    if (lower === 'match' || lower === 'game' || lower === 'debrief' || lower === 'last') {
      mode = 'MATCH';
      continue;
    }
    if (lower === 'apply' || lower === 'auto' || lower === 'autofix' || lower === 'fix') {
      mode = 'APPLY';
      continue;
    }
    if (lower === 'squad' || lower === 'team' || lower === 'players' || lower === 'tactics') {
      mode = 'SQUAD';
      continue;
    }
    if (/^\d+$/.test(tok)) {
      matchNumber = Number(tok);
      mode = 'MATCH';
      continue;
    }
    const pMatch = parsePitchKeyword(tok);
    if (pMatch) {
      pitch = pMatch;
      continue;
    }
    const tCode = resolveTeamCode(tok);
    if (tCode) teamCode = tCode;
  }

  return { mode, teamCode, matchNumber, pitch };
}

export async function cmdAnalyzer(
  src: CommandSource,
  opts: {
    mode?: 'SQUAD' | 'MATCH' | 'APPLY';
    teamCode?: string;
    matchNumber?: number;
    pitch?: PitchType;
  } = {}
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: opts.teamCode,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const admin = isStaffOrAdmin(src, config.staffRoleId);
  const isAdvisor = isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId);
  const mode = opts.mode || (opts.matchNumber ? 'MATCH' : 'SQUAD');

  if (mode === 'MATCH') {
    await deferIfSlash(src, false);
    const managed = await resolveUserTeam(season.id, user.id, roleIds);
    const targetCode = opts.teamCode ? resolveTeamCode(opts.teamCode) || undefined : undefined;
    const res = await analyzeCompletedMatch({
      seasonId: season.id,
      matchNumber: opts.matchNumber,
      userTeamId: managed?.id || null,
      targetTeamCode: targetCode,
    });
    if (!res.success || !res.embeds) {
      await replySource(src, { content: res.message || '❌ No completed match found to analyze.', ephemeral: true });
      return;
    }
    await replySource(src, { embeds: res.embeds, components: res.components || [] });
    return;
  }

  if (mode === 'APPLY') {
    const auth = await resolveAuthorizedTeam(
      season.id,
      user.id,
      admin,
      opts.teamCode,
      roleIds,
      'TACTICS',
      src.channelId,
      isAdvisor
    );
    if (!auth.team) {
      await replySource(src, { content: auth.error || '❌ Unauthorized.', ephemeral: true });
      return;
    }
    const outsideWarRoom = Boolean(auth.team.officeChannelId && src.channelId !== auth.team.officeChannelId);
    if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
      await replySource(
        src,
        `🔒 Use <#${auth.team.officeChannelId}> or slash \`/analyzer apply\` so your tactics stay private!`
      );
      return;
    }
    await deferIfSlash(src, outsideWarRoom);
    const applied = await applyRecommendedTeamTactics(auth.team.id, opts.pitch);
    const refreshed = await getTeamWithSquad(season.id, applied.team.code);
    if (!refreshed) return;
    const payload = buildSquadAnalyzerPayload(refreshed, {
      pitch: opts.pitch,
      canApply: true,
      notice: `✅ **Recommended Tactics Applied for ${refreshed.code}!**\n` + applied.summaryLines.join('\n'),
    });
    await replySource(src, { ...payload, ephemeral: outsideWarRoom });
    return;
  }

  // SQUAD mode
  const requestedCode = opts.teamCode ? resolveTeamCode(opts.teamCode) : null;
  if (opts.teamCode && !requestedCode) {
    await replySource(src, { content: `❌ Unknown franchise \`${opts.teamCode}\`.`, ephemeral: true });
    return;
  }

  let targetTeam = requestedCode ? await getTeamWithSquad(season.id, requestedCode) : null;
  let canApply = false;
  if (!targetTeam) {
    const auth = await resolveAuthorizedTeam(
      season.id,
      user.id,
      admin,
      undefined,
      roleIds,
      'TACTICS',
      src.channelId,
      isAdvisor
    );
    if (auth.team) {
      targetTeam = auth.team;
      canApply = true;
    } else {
      const anyTeam = await resolveUserTeam(season.id, user.id, roleIds);
      if (anyTeam) {
        targetTeam = await getTeamWithSquad(season.id, anyTeam.code);
      }
    }
  } else {
    const authCheck = await resolveAuthorizedTeam(
      season.id,
      user.id,
      admin,
      targetTeam.code,
      roleIds,
      'TACTICS',
      src.channelId,
      isAdvisor
    );
    canApply = Boolean(authCheck.team);
  }

  if (!targetTeam) {
    await replySource(src, {
      content: '❌ Specify a team (`/analyzer squad team:MI`) or join/manage a franchise first!',
      ephemeral: true,
    });
    return;
  }

  const outsideOwnWarRoom = Boolean(targetTeam.officeChannelId && src.channelId !== targetTeam.officeChannelId);
  await deferIfSlash(src, canApply && outsideOwnWarRoom);
  const payload = buildSquadAnalyzerPayload(targetTeam, { pitch: opts.pitch, canApply });
  await replySource(src, { ...payload, ephemeral: canApply && outsideOwnWarRoom });
}

// ---------------------------------------------------------------------------
// World Leagues Hub (`/league list|unlock|switch|autounlock|setup`)
// ---------------------------------------------------------------------------

export async function cmdLeagueList(src: CommandSource): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  await deferIfSlash(src, false);

  const overview = await getLeagueUnlockOverview(guildId);
  const lines = overview.leagues.map((entry, idx) => {
    const d = entry.def;
    if (!entry.unlocked || !entry.season) {
      return `🔒 **#${idx + 1} ${d.emoji} ${d.shortName}** — *Locked* (${d.teams.length} teams • Unlocks automatically when prior league fills!)`;
    }
    const isFilling = entry.openTeams.length > 0;
    const isDefault = overview.config.activeSeasonId === entry.season.id;
    const badge = isFilling ? `🟢 **OPEN FOR REGISTRATION (${entry.openTeams.length} left)**` : `✅ **FULL (${entry.filledCount}/${entry.totalCount})**`;
    const roomLinks = [
      entry.season.auctionChannelId ? `<#${entry.season.auctionChannelId}>` : null,
      entry.season.calendarChannelId ? `<#${entry.season.calendarChannelId}>` : null,
    ]
      .filter(Boolean)
      .join(' • ');
    return (
      `${d.emoji} **#${idx + 1} ${d.name}** ${isDefault ? '⭐' : ''}\n` +
      `┗ ${badge} • Phase: \`${entry.season.status}\`${roomLinks ? ` • ${roomLinks}` : ''}`
    );
  });

  const embed = new EmbedBuilder()
    .setColor('#38BDF8')
    .setTitle('🌍 CricVerse World T20 Leagues — Sequential Progression')
    .setDescription(
      `Only **1 league opens for registration at a time** — as soon as every team is claimed, the next league unlocks automatically with real squad catalogs!\n` +
        `**Auto-Unlock Queue:** ${overview.config.autoUnlockLeagues ? '🟢 **ON**' : '🔒 **OFF**'} • ` +
        `**Currently Filling:** ${overview.currentlyFillingLeague ? `${overview.currentlyFillingLeague.def.emoji} **${overview.currentlyFillingLeague.def.shortName}** (${overview.currentlyFillingLeague.openTeams.length} open)` : '✅ All unlocked leagues full!'}\n\n` +
        lines.join('\n\n')
    )
    .setFooter({ text: 'Claim an open franchise in #franchise-registration or via /register • Owner/Admin: /league unlock' });

  await replySource(src, { embeds: [embed] });
}

export async function cmdLeagueUnlock(src: CommandSource, leagueArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { config } = await getOrCreateActiveSeason(guildId);
  if (!isStaffOrAdmin(src, config.staffRoleId)) {
    await replySource(src, { content: '❌ Only Owner / Head Admin can manually unlock leagues.', ephemeral: true });
    return;
  }

  let forceLeagueCode: ReturnType<typeof resolveLeagueCode> | undefined;
  if (leagueArg?.trim()) {
    forceLeagueCode = resolveLeagueCode(leagueArg);
    if (!forceLeagueCode) {
      await replySource(src, {
        content: `❌ Unknown league \`${leagueArg}\`. Available: \`${LEAGUE_CATALOG.map((l) => l.code).join(', ')}\``,
        ephemeral: true,
      });
      return;
    }
  }

  await deferIfSlash(src, false);
  const res = await checkAndAutoUnlockNextLeague({
    guildId,
    guild: src.guild,
    client: src.client,
    forceLeagueCode: forceLeagueCode || undefined,
    announce: true,
  });

  if (!res.unlocked || !res.league || !res.season) {
    await replySource(src, `ℹ️ No league unlocked: ${res.reason || 'Unknown reason.'}`);
    return;
  }

  await replySource(
    src,
    `🔓 **${res.league.emoji} ${res.league.name} (${res.league.teams.length} teams)** unlocked cleanly!\n` +
      `• Purse: **${formatLakhs(res.league.defaultPurseLakhs)}** • Overseas XI Cap: **${res.league.maxXiOverseas}**\n` +
      `• ${res.season.auctionChannelId ? `Auction: <#${res.season.auctionChannelId}>` : 'Channels provisioned'} • \`#franchise-registration\` updated!`
  );
}

export async function cmdLeagueSwitch(src: CommandSource, leagueArg: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { config } = await getOrCreateActiveSeason(guildId);
  if (!isStaffOrAdmin(src, config.staffRoleId)) {
    await replySource(src, { content: '❌ Only Owner / Head Admin can switch the default league focus.', ephemeral: true });
    return;
  }
  const lCode = resolveLeagueCode(leagueArg);
  if (!lCode) {
    await replySource(src, {
      content: `❌ Unknown league \`${leagueArg}\`. Valid: \`${LEAGUE_CATALOG.map((l) => l.code).join(', ')}\``,
      ephemeral: true,
    });
    return;
  }

  const season = await prisma.leagueSeason.findFirst({
    where: { guildId, leagueCode: lCode },
    orderBy: [{ seasonNumber: 'desc' }, { createdAt: 'desc' }],
  });
  if (!season) {
    await replySource(src, `🔒 **${getLeagueDefinition(lCode).name}** is not unlocked yet! Run \`/league unlock league:${lCode}\` first.`);
    return;
  }

  await setGuildActiveSeason(guildId, season.id);
  const def = getLeagueDefinition(lCode);
  await replySource(
    src,
    `⭐ Default guild league focus switched to **${def.emoji} ${def.name}** (\`${season.name}\`). *(Note: commands run inside any league's War Room, Hub, or Auction Hall always auto-scope to that league automatically!)*`
  );
}

export async function cmdLeagueAutoUnlock(src: CommandSource, enabled?: boolean): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const { config } = await getOrCreateActiveSeason(guildId);
  if (!isStaffOrAdmin(src, config.staffRoleId)) {
    await replySource(src, { content: '❌ Only Owner / Head Admin can toggle sequential league auto-unlock.', ephemeral: true });
    return;
  }
  const nextVal = enabled ?? !config.autoUnlockLeagues;
  await prisma.guildConfig.update({
    where: { guildId },
    data: { autoUnlockLeagues: nextVal },
  });

  if (nextVal) {
    const triggered = await checkAndAutoUnlockNextLeague({
      guildId,
      guild: src.guild,
      client: src.client,
      announce: true,
    });
    if (triggered.unlocked && triggered.league) {
      await replySource(
        src,
        `🟢 **Auto-Unlock Leagues: ON** — All previous franchises were already full, so **${triggered.league.emoji} ${triggered.league.name}** unlocked automatically!`
      );
      return;
    }
  }
  await replySource(
    src,
    nextVal
      ? '🟢 **Auto-Unlock Leagues: ON** — As soon as the current open league hits 100% filled managers, the next league unlocks automatically!'
      : '🔒 **Auto-Unlock Leagues: OFF** — Next league will remain locked until an Admin runs `/league unlock`.'
  );
}

export async function cmdLeagueSetup(src: CommandSource, leagueArg?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId || !src.guild) return;
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    teamOrLeagueInput: leagueArg,
    userId: getSourceUser(src).id,
    memberRoleIds: getSourceRoleIds(src),
    preferUserTeam: false,
  });
  if (!isStaffOrAdmin(src, config.staffRoleId)) {
    await replySource(src, { content: '❌ Only Owner / Head Admin can provision league channels.', ephemeral: true });
    return;
  }
  await deferIfSlash(src, false);
  const prov = await provisionLeagueDiscordSpace(src.guild, src.client, season);
  await syncRegistrationBoardForGuild(src.guild, guildId).catch(() => {});
  const def = getLeagueDefinition(season.leagueCode);
  await replySource(
    src,
    `✅ Provisioned **${def.emoji} ${def.name}** Discord workspace!\n` +
      `• Auction: <#${prov.auctionChannelId}> • Hub: <#${prov.hubChannelId}> • Arena: <#${prov.arenaChannelId}>\n` +
      `• War Rooms Checked/Created: **${prov.warRoomsCount}**`
  );
}

// ---------------------------------------------------------------------------
// Help Directory (`/staff`, `-staff` — 5-Minute Member Cooldown)
// ---------------------------------------------------------------------------

const STAFF_CMD_COOLDOWN_MS = 5 * 60_000;
const STAFF_SNAPSHOT_TTL_MS = 3 * 60_000;
const STAFF_FETCH_COOLDOWN_MS = 5 * 60_000;
const MAX_STAFF_COOLDOWN_USERS = 100;
const MAX_STAFF_SNAPSHOT_GUILDS = 15;

interface StaffDirectorySnapshot {
  fetchedAtMs: number;
  headAdminRoleId: string | null;
  staffRoleId: string | null;
  auctioneerRoleId: string | null;
  advisorRoleId: string | null;
  friendlyRoleId: string | null;
  owners: string[];
  headAdmins: string[];
  staffMods: string[];
  auctioneers: string[];
  advisors: string[];
  friendlyHosts: string[];
}

const staffDirectoryCooldownByUser = new Map<string, number>();
const staffDirectorySnapshotCache = new Map<string, StaffDirectorySnapshot>();
const staffDirectoryLastMemberFetch = new Map<string, number>();

export function invalidateStaffDirectoryCache(guildId: string): void {
  staffDirectorySnapshotCache.delete(guildId);
}

function formatStaffMentionList(userIds: string[], emptyLabel: string, limit = 15): string {
  if (userIds.length === 0) return emptyLabel;
  const shown = userIds.slice(0, limit).map((id) => `<@${id}>`);
  const extra = userIds.length > limit ? ` *+${userIds.length - limit} more*` : '';
  return shown.join(' · ') + extra;
}

export async function cmdStaffDirectory(src: CommandSource): Promise<void> {
  const guild = src.guild;
  const guildId = getSourceGuildId(src);
  if (!guild || !guildId) {
    await replySource(src, { content: '❌ Run this command inside a Discord server.', ephemeral: true });
    return;
  }

  const user = getSourceUser(src);
  const nowMs = Date.now();
  const isOwnerActor = isOwnerUser(guild, user.id);
  const cdKey = `${guildId}:${user.id}`;
  const lastUsedMs = getBoundedMapEntry(staffDirectoryCooldownByUser, cdKey);
  if (!isOwnerActor && lastUsedMs && nowMs - lastUsedMs < STAFF_CMD_COOLDOWN_MS) {
    const retryUnix = Math.ceil((lastUsedMs + STAFF_CMD_COOLDOWN_MS) / 1000);
    await replySource(src, {
      content: `⏳ **5-Minute Cooldown:** You already checked the Staff & Help Directory recently. You can run \`/staff\` again <t:${retryUnix}:R>.`,
      ephemeral: true,
    });
    return;
  }

  if (!isOwnerActor) {
    setBoundedMapEntry(staffDirectoryCooldownByUser, cdKey, nowMs, MAX_STAFF_COOLDOWN_USERS);
  }
  await deferIfSlash(src, false);

  let snap = getBoundedMapEntry(staffDirectorySnapshotCache, guildId);
  if (!snap || nowMs - snap.fetchedAtMs > STAFF_SNAPSHOT_TTL_MS) {
    const cfg = await prisma.guildConfig
      .findUnique({
        where: { guildId },
        select: {
          staffRoleId: true,
          auctioneerRoleId: true,
          advisorRoleId: true,
          friendlyRoleId: true,
        },
      })
      .catch(() => null);

    if (guild.roles.cache.size <= 1) {
      await guild.roles.fetch().catch(() => null);
    }

    const lastMemberFetchMs = getBoundedMapEntry(staffDirectoryLastMemberFetch, guildId) ?? 0;
    const shouldFetchMembers =
      guild.memberCount <= 2500 &&
      guild.members.cache.size < Math.min(guild.memberCount || 0, 500) &&
      nowMs - lastMemberFetchMs >= STAFF_FETCH_COOLDOWN_MS;
    if (shouldFetchMembers) {
      setBoundedMapEntry(staffDirectoryLastMemberFetch, guildId, nowMs, MAX_STAFF_SNAPSHOT_GUILDS);
      await guild.members.fetch({ time: 8_000 }).catch(() => null);
    }

    const normRoleName = (name?: string | null) =>
      (name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const isHeadAdminRoleName = (n?: string | null) => {
      const k = normRoleName(n);
      return k.includes('head admin') || k === 'headadmin' || k.includes('commissioner');
    };
    const isStaffModRoleName = (n?: string | null) => {
      const k = normRoleName(n);
      return k.includes('staff') || k.includes('moderator') || k === 'mod' || k.includes('tournament mod');
    };
    const isFriendlyRoleName = (n?: string | null) => {
      const k = normRoleName(n);
      return k.includes('friendly host') || k === 'friendlyhost' || k.includes('friendly hoster');
    };
    const isAdvisorRoleName = (n?: string | null) => {
      const k = normRoleName(n);
      return k === 'advisor' || k.includes('advisor') || k.includes('mentor');
    };
    const isAuctioneerRoleName = (n?: string | null) => {
      const k = normRoleName(n);
      return k === 'auctioneer' || k.includes('auctioneer');
    };

    const headAdminRole = guild.roles.cache.find((r) => isHeadAdminRoleName(r.name)) || null;
    const resolvedStaffRole =
      (cfg?.staffRoleId ? guild.roles.cache.get(cfg.staffRoleId) : null) ||
      guild.roles.cache.find((r) => isStaffModRoleName(r.name)) ||
      null;
    const resolvedAuctioneerRole =
      (cfg?.auctioneerRoleId ? guild.roles.cache.get(cfg.auctioneerRoleId) : null) ||
      guild.roles.cache.find((r) => isAuctioneerRoleName(r.name)) ||
      null;
    const resolvedAdvisorRole =
      (cfg?.advisorRoleId ? guild.roles.cache.get(cfg.advisorRoleId) : null) ||
      guild.roles.cache.find((r) => isAdvisorRoleName(r.name)) ||
      null;
    const resolvedFriendlyRole =
      (cfg?.friendlyRoleId ? guild.roles.cache.get(cfg.friendlyRoleId) : null) ||
      guild.roles.cache.find((r) => isFriendlyRoleName(r.name)) ||
      null;

    const ownerSet = new Set<string>();
    if (guild.ownerId) ownerSet.add(guild.ownerId);
    const headAdminSet = new Set<string>();
    const staffModSet = new Set<string>();
    const auctioneerSet = new Set<string>();
    const advisorSet = new Set<string>();
    const friendlySet = new Set<string>();

    const extraOwnerIds = new Set<string>([
      BOT_OWNER_ID,
      ...(process.env.OWNER_ID?.split(',').map((s) => s.trim()).filter(Boolean) || []),
    ]);

    for (const member of guild.members.cache.values()) {
      if (member.user.bot) continue;
      if (member.id === guild.ownerId || extraOwnerIds.has(member.id)) {
        ownerSet.add(member.id);
      }

      const isAdminPerm = member.permissions.has(PermissionFlagsBits.Administrator);
      const hasHeadRole = member.roles.cache.some((r) => isHeadAdminRoleName(r.name));
      const hasStaffRole = Boolean(cfg?.staffRoleId && member.roles.cache.has(cfg.staffRoleId));
      const hasModRole = member.roles.cache.some((r) => isStaffModRoleName(r.name));

      if (!ownerSet.has(member.id) && (hasHeadRole || isAdminPerm)) {
        headAdminSet.add(member.id);
      } else if (!ownerSet.has(member.id) && (hasStaffRole || hasModRole)) {
        staffModSet.add(member.id);
      }

      if (isMemberAuctioneer(member, cfg?.auctioneerRoleId)) {
        auctioneerSet.add(member.id);
      }
      if (isMemberAdvisor(member, cfg?.advisorRoleId)) {
        advisorSet.add(member.id);
      }
      if (
        (cfg?.friendlyRoleId && member.roles.cache.has(cfg.friendlyRoleId)) ||
        member.roles.cache.some((r) => isFriendlyRoleName(r.name))
      ) {
        friendlySet.add(member.id);
      }
    }

    const sortIds = (ids: Set<string>) =>
      Array.from(ids).sort((a, b) => {
        const na = guild.members.cache.get(a)?.displayName || a;
        const nb = guild.members.cache.get(b)?.displayName || b;
        return na.localeCompare(nb);
      });

    snap = {
      fetchedAtMs: nowMs,
      headAdminRoleId: headAdminRole?.id || null,
      staffRoleId: resolvedStaffRole?.id || null,
      auctioneerRoleId: resolvedAuctioneerRole?.id || null,
      advisorRoleId: resolvedAdvisorRole?.id || null,
      friendlyRoleId: resolvedFriendlyRole?.id || null,
      owners: sortIds(ownerSet),
      headAdmins: sortIds(headAdminSet),
      staffMods: sortIds(staffModSet),
      auctioneers: sortIds(auctioneerSet),
      advisors: sortIds(advisorSet),
      friendlyHosts: sortIds(friendlySet),
    };
    setBoundedMapEntry(staffDirectorySnapshotCache, guildId, snap, MAX_STAFF_SNAPSHOT_GUILDS);
  }

  const embed = new EmbedBuilder()
    .setColor('#38BDF8')
    .setTitle(`🛟 ${guild.name} — Help, Advisors & League Staff Directory`)
    .setDescription(
      `Need help with **rules, auctions, Playing XI, or tactics**? Reach out to the right team below!\n` +
        `💡 *Read \`/guide\` or \`#how-to-play\` first — this list sends **zero ping notifications**.*`
    )
    .addFields(
      {
        name: '👑 Server Owner',
        value:
          `${formatStaffMentionList(snap.owners, '*Not cached*')}\n` +
          `┗ *Server settings, role grants & final escalations*`,
      },
      {
        name: `🛡️ Head Admins${snap.headAdminRoleId ? ` (<@&${snap.headAdminRoleId}>)` : ''}`,
        value:
          `${formatStaffMentionList(snap.headAdmins, '*None currently cached*')}\n` +
          `┗ *Official matches, schedules, playoffs, rule disputes & admin overrides*`,
      },
      ...(snap.staffMods.length > 0
        ? [
            {
              name: `🧰 Staff & Moderators${snap.staffRoleId ? ` (<@&${snap.staffRoleId}>)` : ''}`,
              value:
                `${formatStaffMentionList(snap.staffMods, '*None*')}\n` +
                `┗ *Registrations, ticket support & league moderation*`,
            },
          ]
        : []),
      {
        name: `🔨 Auctioneers${snap.auctioneerRoleId ? ` (<@&${snap.auctioneerRoleId}>)` : ''}`,
        value:
          `${formatStaffMentionList(snap.auctioneers, '*None assigned yet — Owner can grant via `/admin auctioneer`*')}\n` +
          `┗ *Run live auctions, call players & assign/remove Franchise Managers or Co-Managers*`,
      },
      {
        name: `🎓 League Advisors${snap.advisorRoleId ? ` (<@&${snap.advisorRoleId}>)` : ''}`,
        value:
          `${formatStaffMentionList(snap.advisors, '*None assigned yet — Owner can grant via `/admin advisor`*')}\n` +
          `┗ *Ask for auction/lineup advice — unlock War Room editing with \`/comanager advisor\`*`,
      },
      {
        name: `🤝 Friendly Hosts${snap.friendlyRoleId ? ` (<@&${snap.friendlyRoleId}>)` : ''}`,
        value:
          `${formatStaffMentionList(snap.friendlyHosts, '*None assigned yet — Owner can grant via `/admin friendlyhost`*')}\n` +
          `┗ *Host Fast-Sim Friendly exhibition matches (\`/match friendly\`)*`,
      }
    )
    .setFooter({ text: '5-minute cooldown per member • Check /guide anytime before pinging Staff!' })
    .setTimestamp(snap.fetchedAtMs);

  await replySource(src, {
    embeds: [embed],
    allowedMentions: { parse: [] },
  });
}

function findPlayerInRosterQuery<T extends { playerId: string; player: { name: string; slug: string } }>(
  roster: T[],
  query: string
): T | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const exact = roster.find((r) => r.player.name.toLowerCase() === q || r.player.slug.toLowerCase() === q);
  if (exact) return exact;
  const prefix = roster.find((r) => r.player.name.toLowerCase().startsWith(q));
  if (prefix) return prefix;
  const words = roster.find((r) =>
    r.player.name
      .toLowerCase()
      .split(/\s+/)
      .some((part) => part === q || part.startsWith(q))
  );
  if (words) return words;
  return roster.find((r) => r.player.name.toLowerCase().includes(q)) || null;
}

export function parseTrainingPrefixArgs(args: string[]): {
  playerQuery?: string;
  statKey?: TrainableStatKey;
} {
  const clean = args.map((a) => a.trim()).filter(Boolean);
  if (clean.length === 0) return {};

  if (clean.length >= 3) {
    const tailTwo = resolveTrainingDrillKey(clean.slice(-2).join(' '));
    if (tailTwo) {
      return {
        playerQuery: clean.slice(0, -2).join(' '),
        statKey: tailTwo,
      };
    }
  }
  if (clean.length >= 2) {
    const tailOne = resolveTrainingDrillKey(clean[clean.length - 1]);
    if (tailOne) {
      return {
        playerQuery: clean.slice(0, -1).join(' '),
        statKey: tailOne,
      };
    }
  }
  return { playerQuery: clean.join(' ') };
}

export async function buildTrainingRoomPayload(
  teamId: string,
  opts?: { notice?: string; selectedPlayerId?: string }
): Promise<{
  content?: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[];
}> {
  const state = await getTeamFacilityState(teamId);
  if (!state) {
    return {
      embeds: [new EmbedBuilder().setColor('#EF4444').setTitle('❌ Franchise Not Found')],
      components: [],
    };
  }

  const { team, training, medical, activePlayerIds } = state;
  const trainedPlayers = team.roster
    .filter((r) => (r.trainingTotalBoosts ?? 0) > 0)
    .sort((a, b) => (b.trainingTotalBoosts ?? 0) - (a.trainingTotalBoosts ?? 0));

  const activeLine = training
    ? (() => {
        const drill = TRAINING_DRILL_MAP.get(training.targetStat as TrainableStatKey);
        const endsUnix = Math.floor(training.completesAt.getTime() / 1000);
        return (
          `🟢 **Active Drill (${MAX_TRAINING_SLOTS_PER_TEAM}/${MAX_TRAINING_SLOTS_PER_TEAM} Slot Used):**\n` +
          `• **${training.player.name}** — ${drill?.emoji || '📈'} **${drill?.label || training.targetStat}** (\`+1 ${training.targetStat}\`)\n` +
          `• Completes **<t:${endsUnix}:R>** (<t:${endsUnix}:t>) • *(+28% fatigue on finish)*`
        );
      })()
    : `⚪ **Slot Open (0/${MAX_TRAINING_SLOTS_PER_TEAM} Used):** Pick any squad player (< ${TRAINING_FATIGUE_BLOCK_AT}% fatigue) & a 2-hour attribute drill below!`;

  const medLine =
    medical.length > 0
      ? medical
          .map((m) => {
            const endsUnix = Math.floor(m.completesAt.getTime() / 1000);
            return `🏥 **${m.player.name}** — Recovery <t:${endsUnix}:R>`;
          })
          .join('\n')
      : `All Medical Beds open (0/${MAX_MEDICAL_BEDS_PER_TEAM})`;

  const upgradedText =
    trainedPlayers.length > 0
      ? trainedPlayers
          .slice(0, 8)
          .map((r) => {
            const map = parseStatBoostsJson(r.statBoostsJson);
            const parts = Object.entries(map).map(([k, v]) => `+${v} ${k}`);
            return `• **${r.player.name}** (${r.trainingTotalBoosts}/${MAX_PLAYER_SEASON_BOOSTS}): ${parts.join(', ')}`;
          })
          .join('\n')
      : '_No completed drills for your squad this season yet._';

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🏋️ ${team.emoji} ${team.name} — Training Room`)
    .setDescription(
      `${activeLine}\n\n` +
        `**Season Rules & Guardrails:**\n` +
        `• **Duration:** 2 hours • **Gain:** \`+1\` chosen stat *(applies to your franchise only)*\n` +
        `• **Fatigue Cost:** \`+${TRAINING_FATIGUE_GAIN}%\` • **Fatigue Block:** \`>= ${TRAINING_FATIGUE_BLOCK_AT}%\`\n` +
        `• **Caps:** Max \`+${MAX_SINGLE_STAT_BOOST}\` per stat • Max \`+${MAX_PLAYER_SEASON_BOOSTS}\` per player/season • Hard Max \`${HARD_MAX_PLAYER_ATTR}\`\n` +
        `• **Match Rule:** Selecting a player in an **official match XI** cancels any incomplete session *(Friendlies won't)*`
    )
    .addFields(
      { name: '📈 Season Upgrades Applied', value: upgradedText, inline: false },
      { name: `🏥 Medical Room (${medical.length}/${MAX_MEDICAL_BEDS_PER_TEAM} Beds)`, value: medLine, inline: false }
    )
    .setFooter({ text: 'Private to War Room • Zero partial gain if cancelled early' })
    .setTimestamp();

  const components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  const btnRow = new ActionRowBuilder<ButtonBuilder>();
  if (training) {
    btnRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`facbtn:cancel:${teamId}:${training.id}:TRAIN`)
        .setLabel(`🛑 Cancel ${training.player.name.slice(0, 18)}`)
        .setStyle(ButtonStyle.Danger)
    );
  }
  btnRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`facbtn:open_medical:${teamId}`)
      .setLabel(`🏥 Medical Room (${medical.length}/${MAX_MEDICAL_BEDS_PER_TEAM})`)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`facbtn:refresh_train:${teamId}`)
      .setLabel('🔄 Refresh')
      .setStyle(ButtonStyle.Secondary)
  );
  components.push(btnRow);

  const eligiblePlayers = team.roster
    .filter(
      (r) =>
        !activePlayerIds.has(r.playerId) &&
        r.fatigueLoad < TRAINING_FATIGUE_BLOCK_AT &&
        (r.trainingTotalBoosts ?? 0) < MAX_PLAYER_SEASON_BOOSTS
    )
    .sort((a, b) => b.player.overallRating - a.player.overallRating)
    .slice(0, 25);

  const selectedPlayer = opts?.selectedPlayerId
    ? eligiblePlayers.find((r) => r.playerId === opts.selectedPlayerId) || null
    : null;

  if (!training && eligiblePlayers.length > 0) {
    const playerSelect = new StringSelectMenuBuilder()
      .setCustomId(`facsel:train_player:${teamId}`)
      .setPlaceholder(
        selectedPlayer
          ? `Selected: ${selectedPlayer.player.name} — Pick another or choose drill below`
          : '1️⃣ Pick a player to start a 2-hour Training Drill...'
      )
      .addOptions(
        eligiblePlayers.map((r) => ({
          label: `${r.player.name.slice(0, 42)} (OVR ${r.player.overallRating})`,
          description: `Fatigue ${r.fatigueLoad}% • Boosts ${r.trainingTotalBoosts}/${MAX_PLAYER_SEASON_BOOSTS} • ${r.player.primaryRole}`,
          value: r.playerId,
          default: selectedPlayer?.playerId === r.playerId,
        }))
      );
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(playerSelect));
  }

  if (!training && selectedPlayer) {
    const boosts = parseStatBoostsJson(selectedPlayer.statBoostsJson);
    const allowedDrills = getAllowedDrillsForPlayer(selectedPlayer.player).filter((d) => {
      const curBonus = boosts[d.key] ?? 0;
      const curVal = Number((selectedPlayer.player as Record<string, unknown>)[d.key] ?? 0);
      return curBonus < MAX_SINGLE_STAT_BOOST && curVal < HARD_MAX_PLAYER_ATTR;
    });

    if (allowedDrills.length > 0) {
      const drillSelect = new StringSelectMenuBuilder()
        .setCustomId(`facsel:train_drill:${teamId}:${selectedPlayer.playerId}`)
        .setPlaceholder(`2️⃣ Start 2h drill for ${selectedPlayer.player.name.slice(0, 35)}...`)
        .addOptions(
          allowedDrills.slice(0, 25).map((d) => {
            const curVal = Number((selectedPlayer.player as Record<string, unknown>)[d.key] ?? 0);
            const curBonus = boosts[d.key] ?? 0;
            return {
              label: `${d.emoji} ${d.label} (${curVal} → ${curVal + 1})`,
              description: `${d.key}: +${curBonus}/${MAX_SINGLE_STAT_BOOST} used • ${d.description.slice(0, 60)}`,
              value: d.key,
            };
          })
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(drillSelect));
    }
  }

  return {
    ...(opts?.notice ? { content: opts.notice } : {}),
    embeds: [embed],
    components,
  };
}

export async function buildMedicalRoomPayload(
  teamId: string,
  opts?: { notice?: string }
): Promise<{
  content?: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[];
}> {
  const state = await getTeamFacilityState(teamId);
  if (!state) {
    return {
      embeds: [new EmbedBuilder().setColor('#EF4444').setTitle('❌ Franchise Not Found')],
      components: [],
    };
  }

  const { team, training, medical, activePlayerIds } = state;
  const activeBedsText =
    medical.length > 0
      ? medical
          .map((m, idx) => {
            const endsUnix = Math.floor(m.completesAt.getTime() / 1000);
            const r = team.roster.find((x) => x.playerId === m.playerId);
            return `• **Bed #${idx + 1}:** **${m.player.name}** *(Fatigue ${r?.fatigueLoad ?? 0}%)* — Cleared **<t:${endsUnix}:R>** (<t:${endsUnix}:t>)`;
          })
          .join('\n')
      : `_No players inside Medical Rehab (0/${MAX_MEDICAL_BEDS_PER_TEAM} beds occupied)._`;

  const tiredList = team.roster
    .filter((r) => r.fatigueLoad > 0 || clampFormTier(r.formTier) === 1)
    .sort((a, b) => b.fatigueLoad - a.fatigueLoad)
    .slice(0, 10);

  const fatigueText =
    tiredList.length > 0
      ? tiredList
          .map((r) => {
            const badge =
              r.fatigueLoad >= 75
                ? '🔴 Exhausted (-2 OVR)'
                : r.fatigueLoad >= 55
                  ? '🟠 Heavy (-1 OVR)'
                  : r.fatigueLoad >= 30
                    ? '🟡 Sore'
                    : '🟢 Fresh';
            const statusTag = activePlayerIds.has(r.playerId) ? ' `[IN FACILITY]`' : '';
            return `• **${r.player.name}** — **${r.fatigueLoad}%** ${badge}${statusTag}`;
          })
          .join('\n')
      : '_All squad players are at **0% fatigue**!_';

  const embed = new EmbedBuilder()
    .setColor('#10B981')
    .setTitle(`🏥 ${team.emoji} ${team.name} — Medical & Rehab Room`)
    .setDescription(
      `**Duration:** 5 hours • **Capacity:** Max **${MAX_MEDICAL_BEDS_PER_TEAM} beds** per franchise\n` +
        `• **Effect:** Resets **Fatigue → 0%** cleanly before matchday\n` +
        `• **Bonus Rehab:** Players in deep **Tier 1 ⬇️ Slump** gently recover to **Tier 2 ↘️**\n` +
        `• **Match Rule:** Picking a player in an **official match XI** cancels incomplete rehab *(0% reset)*`
    )
    .addFields(
      { name: `🛏️ Active Medical Beds (${medical.length}/${MAX_MEDICAL_BEDS_PER_TEAM})`, value: activeBedsText, inline: false },
      { name: '🩺 Squad Fatigue Monitor (Highest First)', value: fatigueText, inline: false },
      ...(training
        ? [
            {
              name: '🏋️ Training Room',
              value: `Active: **${training.player.name}** (<t:${Math.floor(training.completesAt.getTime() / 1000)}:R>)`,
              inline: false,
            },
          ]
        : [])
    )
    .setFooter({ text: 'Private to War Room • Zero polling overhead' })
    .setTimestamp();

  const components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  const btnRow = new ActionRowBuilder<ButtonBuilder>();
  for (const m of medical.slice(0, MAX_MEDICAL_BEDS_PER_TEAM)) {
    btnRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`facbtn:cancel:${teamId}:${m.id}:MED`)
        .setLabel(`🛑 Cancel ${m.player.name.slice(0, 16)}`)
        .setStyle(ButtonStyle.Danger)
    );
  }
  btnRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`facbtn:open_train:${teamId}`)
      .setLabel(`🏋️ Training Room (${training ? 1 : 0}/${MAX_TRAINING_SLOTS_PER_TEAM})`)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`facbtn:refresh_med:${teamId}`)
      .setLabel('🔄 Refresh')
      .setStyle(ButtonStyle.Secondary)
  );
  components.push(btnRow);

  if (medical.length < MAX_MEDICAL_BEDS_PER_TEAM) {
    const candidates = team.roster
      .filter((r) => !activePlayerIds.has(r.playerId) && (r.fatigueLoad > 0 || clampFormTier(r.formTier) === 1))
      .sort((a, b) => b.fatigueLoad - a.fatigueLoad)
      .slice(0, 25);

    if (candidates.length > 0) {
      const select = new StringSelectMenuBuilder()
        .setCustomId(`facsel:med_send:${teamId}`)
        .setPlaceholder('🛏️ Send a tired or fatigued player to 5h Medical Rehab...')
        .addOptions(
          candidates.map((r) => ({
            label: `${r.player.name.slice(0, 42)} (${r.fatigueLoad}% fatigue)`,
            description: `OVR ${r.player.overallRating} • Form Tier ${clampFormTier(r.formTier)} • 5h → 0% fatigue`,
            value: r.playerId,
          }))
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
    }
  }

  return {
    ...(opts?.notice ? { content: opts.notice } : {}),
    embeds: [embed],
    components,
  };
}

export async function cmdTrainingRoom(
  src: CommandSource,
  playerQuery?: string,
  statInput?: string
): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const inWarRoomName = Boolean(
    src.channel && 'name' in src.channel && typeof src.channel.name === 'string' && src.channel.name.toLowerCase().includes('war-room')
  );
  await deferIfSlash(src, !inWarRoomName);

  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    undefined,
    roleIds,
    'TACTICS',
    src.channelId,
    isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId)
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }

  const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
    await replySource(
      src,
      `🔒 Training Room is private! Open <#${team.officeChannelId}> or use slash \`/training\` to manage drills discreetly.`
    );
    return;
  }

  const state = await getTeamFacilityState(team.id);
  if (!state) {
    await replySource(src, { content: '❌ Franchise not found.', ephemeral: true });
    return;
  }

  let selectedPlayerId: string | undefined;
  let notice: string | undefined;

  if (playerQuery?.trim()) {
    const match = findPlayerInRosterQuery(state.team.roster, playerQuery);
    if (!match) {
      notice = `❌ No player matching \`${playerQuery.trim()}\` found on ${team.emoji} **${team.code}**'s roster. Pick one below!`;
    } else if (statInput?.trim()) {
      const statKey = resolveTrainingDrillKey(statInput);
      if (!statKey) {
        selectedPlayerId = match.playerId;
        notice = `⚠️ Unknown drill \`${statInput.trim()}\` — choose a valid drill for **${match.player.name}** below!`;
      } else {
        const res = await startTrainingSession({ teamId: team.id, playerId: match.playerId, statKey });
        notice = res.message;
        if (!res.success) selectedPlayerId = match.playerId;
      }
    } else {
      selectedPlayerId = match.playerId;
    }
  }

  const payload = await buildTrainingRoomPayload(team.id, { notice, selectedPlayerId });
  await replySource(src, { ...payload, ephemeral: outsideWarRoom });
}

export async function cmdMedicalRoom(src: CommandSource, playerQuery?: string): Promise<void> {
  const guildId = getSourceGuildId(src);
  if (!guildId) return;
  const inWarRoomName = Boolean(
    src.channel && 'name' in src.channel && typeof src.channel.name === 'string' && src.channel.name.toLowerCase().includes('war-room')
  );
  await deferIfSlash(src, !inWarRoomName);

  const user = getSourceUser(src);
  const roleIds = getSourceRoleIds(src);
  const { config, season } = await resolveLeagueSeasonForContext({
    guildId,
    channelId: src.channelId,
    userId: user.id,
    memberRoleIds: roleIds,
    preferUserTeam: true,
  });
  const { team, error } = await resolveAuthorizedTeam(
    season.id,
    user.id,
    isStaffOrAdmin(src, config.staffRoleId),
    undefined,
    roleIds,
    'TACTICS',
    src.channelId,
    isMemberAdvisor(src.member as GuildMember | null, config.advisorRoleId)
  );
  if (!team) {
    await replySource(src, { content: error || '❌ Unauthorized.', ephemeral: true });
    return;
  }

  const outsideWarRoom = Boolean(team.officeChannelId && src.channelId !== team.officeChannelId);
  if (outsideWarRoom && !(src instanceof ChatInputCommandInteraction)) {
    await replySource(
      src,
      `🔒 Medical Room is private! Open <#${team.officeChannelId}> or use slash \`/medical\` to check recovery beds discreetly.`
    );
    return;
  }

  const state = await getTeamFacilityState(team.id);
  if (!state) {
    await replySource(src, { content: '❌ Franchise not found.', ephemeral: true });
    return;
  }

  let notice: string | undefined;
  if (playerQuery?.trim()) {
    const match = findPlayerInRosterQuery(state.team.roster, playerQuery);
    if (!match) {
      notice = `❌ No player matching \`${playerQuery.trim()}\` found on ${team.emoji} **${team.code}**'s roster.`;
    } else {
      const res = await startMedicalSession({ teamId: team.id, playerId: match.playerId });
      notice = res.message;
    }
  }

  const payload = await buildMedicalRoomPayload(team.id, { notice });
  await replySource(src, { ...payload, ephemeral: outsideWarRoom });
}
