import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type Interaction,
} from 'discord.js';
import type { PitchType } from '../config/teams.js';
import { FIELD_PRESET_MAP, type FieldPresetKey } from '../config/fieldPresets.js';
import { prisma } from '../database/prisma.js';
import { isStaffOrAdmin } from '../utils/discordHelpers.js';
import { logger } from '../utils/logger.js';
import { getOrCreateActiveSeason } from '../services/seasonService.js';
import {
  approveApplication,
  rejectApplication,
  submitManagerApplication,
} from '../services/registrationService.js';
import {
  handleRtmButtonInteraction,
  placeAuctionBid,
  settleActiveLot,
  togglePauseAuction,
} from '../services/auctionService.js';
import { handleLiveMatchInteraction } from '../services/liveMatchConsole.js';
import { renderFieldSettingMap } from '../renderers/cricketGifRenderer.js';
import { updateTeamTactics } from '../services/squadService.js';
import {
  buildTacticsMessagePayload,
  cmdHelp,
  cmdLineupAuto,
  cmdLineupLeadership,
  cmdLineupSet,
  cmdLineupView,
  cmdPlayerSearch,
  cmdPlayerView,
  cmdRegister,
  cmdRelease,
  cmdRetain,
  cmdRetentionsList,
  cmdSetup,
  cmdSquad,
  cmdTactics,
  cmdTeamInfo,
  cmdTeams,
} from '../handlers/leagueHandlers.js';
import {
  cmdAuctionNext,
  cmdAuctionPause,
  cmdAuctionSneakPeek,
  cmdAuctionSold,
  cmdAuctionStatus,
  cmdAuctionTimer,
  cmdAuctionUnsold,
  cmdBid,
  cmdCaps,
  cmdFantasyLb,
  cmdFantasyMy,
  cmdFantasyPick,
  cmdMatchFriendly,
  cmdMatchScorecard,
  cmdMatchSim,
  cmdOdds,
  cmdPredictPlace,
  cmdPredictWallet,
  cmdScheduleGenerate,
  cmdScheduleList,
  cmdSchedulePlayoffs,
  cmdStandings,
} from '../handlers/auctionAndMatchHandlers.js';
import {
  cmdAdminAssign,
  cmdAdminAssistant,
  cmdAdminAutoFillSquads,
  cmdAdminLoadEftp,
  cmdAdminLockRetentions,
  cmdAdminMegaAuction,
  cmdAdminNewSeason,
  cmdAdminPurse,
  cmdAdminRegistration,
  cmdAdminSack,
  cmdAdminSetLogo,
  cmdAdminStimulus,
} from '../handlers/adminHandlers.js';

export async function onInteractionCreate(interaction: Interaction): Promise<void> {
  try {
    if (interaction.isChatInputCommand()) {
      const cmd = interaction.commandName;

      switch (cmd) {
        case 'help':
          await cmdHelp(interaction);
          return;
        case 'setup':
          await cmdSetup(interaction);
          return;
        case 'register':
          await cmdRegister(
            interaction,
            interaction.options.getString('team', true),
            interaction.options.getString('note') || undefined
          );
          return;
        case 'teams':
          await cmdTeams(interaction);
          return;
        case 'team':
          await cmdTeamInfo(interaction, interaction.options.getString('team') || undefined);
          return;
        case 'retain':
          await cmdRetain(
            interaction,
            interaction.options.getString('player') || undefined,
            interaction.options.getString('price') || undefined,
            interaction.options.getString('team') || undefined
          );
          return;
        case 'release':
          await cmdRelease(
            interaction,
            interaction.options.getString('player', true),
            interaction.options.getString('team') || undefined
          );
          return;
        case 'retentions':
          await cmdRetentionsList(interaction);
          return;
        case 'player': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'view') {
            await cmdPlayerView(interaction, interaction.options.getString('name', true));
          } else {
            await cmdPlayerSearch(interaction, {
              query: interaction.options.getString('query') || undefined,
              role: interaction.options.getString('role') || undefined,
              origin: (interaction.options.getString('origin') as 'INDIAN' | 'OVERSEAS' | null) || undefined,
              set: interaction.options.getString('set') || undefined,
            });
          }
          return;
        }
        case 'auction': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'next') {
            await cmdAuctionNext(
              interaction,
              interaction.options.getString('player') || undefined,
              interaction.options.getString('set') || undefined
            );
          } else if (sub === 'status') {
            await cmdAuctionStatus(interaction);
          } else if (sub === 'pause') {
            await cmdAuctionPause(interaction);
          } else if (sub === 'sold') {
            await cmdAuctionSold(interaction);
          } else if (sub === 'unsold') {
            await cmdAuctionUnsold(interaction);
          } else if (sub === 'timer') {
            await cmdAuctionTimer(interaction, interaction.options.getInteger('seconds', true));
          } else if (sub === 'sneakpeek') {
            await cmdAuctionSneakPeek(interaction, interaction.options.getString('set') || undefined);
          }
          return;
        }
        case 'bid':
          await cmdBid(
            interaction,
            interaction.options.getString('amount') || undefined,
            interaction.options.getString('team') || undefined
          );
          return;
        case 'squad':
          await cmdSquad(interaction, interaction.options.getString('team') || undefined);
          return;
        case 'lineup': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'view') {
            await cmdLineupView(interaction, interaction.options.getString('team') || undefined);
          } else if (sub === 'auto') {
            await cmdLineupAuto(interaction, interaction.options.getString('team') || undefined);
          } else if (sub === 'set') {
            await cmdLineupSet(
              interaction,
              interaction.options.getString('players', true),
              interaction.options.getString('team') || undefined
            );
          } else if (sub === 'captain') {
            await cmdLineupLeadership(interaction, 'CAPTAIN', interaction.options.getString('player', true));
          } else if (sub === 'vicecaptain') {
            await cmdLineupLeadership(interaction, 'VICE_CAPTAIN', interaction.options.getString('player', true));
          } else if (sub === 'keeper') {
            await cmdLineupLeadership(interaction, 'WICKETKEEPER', interaction.options.getString('player', true));
          }
          return;
        }
        case 'tactics':
          await cmdTactics(interaction);
          return;
        case 'schedule': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'generate') {
            const fmt = (interaction.options.getString('format') as 'SINGLE' | 'DOUBLE' | null) || 'SINGLE';
            await cmdScheduleGenerate(interaction, fmt);
          } else if (sub === 'list') {
            await cmdScheduleList(interaction, 'FIXTURES');
          } else if (sub === 'results') {
            await cmdScheduleList(interaction, 'RESULTS');
          } else if (sub === 'playoffs') {
            await cmdSchedulePlayoffs(interaction);
          }
          return;
        }
        case 'match': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'sim') {
            await cmdMatchSim(interaction, {
              mode: (interaction.options.getString('mode') as 'FAST' | 'LIVE' | null) || 'FAST',
              matchNumber: interaction.options.getInteger('number') || undefined,
            });
          } else if (sub === 'friendly') {
            await cmdMatchFriendly(interaction, {
              home: interaction.options.getString('home', true),
              away: interaction.options.getString('away', true),
              pitch: (interaction.options.getString('pitch') as PitchType | null) || undefined,
              mode: (interaction.options.getString('mode') as 'FAST' | 'LIVE' | null) || 'FAST',
            });
          } else if (sub === 'scorecard') {
            await cmdMatchScorecard(interaction, interaction.options.getInteger('number', true));
          }
          return;
        }
        case 'standings':
          await cmdStandings(interaction);
          return;
        case 'caps':
          await cmdCaps(
            interaction,
            (interaction.options.getString('category') as 'ORANGE' | 'PURPLE' | 'MVP' | 'SIXES' | null) || 'ORANGE'
          );
          return;
        case 'fantasy': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'pick') {
            await cmdFantasyPick(interaction, interaction.options.getString('players', true));
          } else if (sub === 'my') {
            await cmdFantasyMy(interaction);
          } else if (sub === 'lb') {
            await cmdFantasyLb(interaction);
          }
          return;
        }
        case 'odds':
          await cmdOdds(interaction, interaction.options.getInteger('match') || undefined);
          return;
        case 'predict': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'place') {
            await cmdPredictPlace(
              interaction,
              interaction.options.getInteger('match', true),
              interaction.options.getString('pick', true),
              interaction.options.getString('stake', true)
            );
          } else if (sub === 'wallet') {
            await cmdPredictWallet(interaction);
          }
          return;
        }
        case 'admin': {
          const sub = interaction.options.getSubcommand();
          if (sub === 'megaauction') {
            await cmdAdminMegaAuction(interaction, {
              purseCr: interaction.options.getInteger('purse_cr') || undefined,
              maxRetentions: interaction.options.getInteger('max_retentions') || undefined,
              maxOverseas: interaction.options.getInteger('max_overseas') || undefined,
              iconPicks: interaction.options.getBoolean('icon_picks') ?? undefined,
              rtm: interaction.options.getBoolean('rtm') ?? undefined,
            });
          } else if (sub === 'loadeftp') {
            await cmdAdminLoadEftp(interaction);
          } else if (sub === 'lockretentions') {
            await cmdAdminLockRetentions(interaction, interaction.options.getBoolean('locked', true));
          } else if (sub === 'registration') {
            await cmdAdminRegistration(
              interaction,
              interaction.options.getBoolean('open', true),
              interaction.options.getBoolean('auto_approve') ?? undefined
            );
          } else if (sub === 'assign') {
            await cmdAdminAssign(
              interaction,
              interaction.options.getString('team', true),
              interaction.options.getUser('user', true).id
            );
          } else if (sub === 'sack') {
            await cmdAdminSack(interaction, interaction.options.getString('team', true));
          } else if (sub === 'assistant') {
            await cmdAdminAssistant(
              interaction,
              interaction.options.getString('team', true),
              interaction.options.getUser('user')?.id ?? null
            );
          } else if (sub === 'purse') {
            await cmdAdminPurse(
              interaction,
              interaction.options.getString('team', true),
              interaction.options.getString('delta', true)
            );
          } else if (sub === 'stimulus') {
            await cmdAdminStimulus(
              interaction,
              interaction.options.getString('bonus', true),
              interaction.options.getString('threshold') || undefined
            );
          } else if (sub === 'autofillsquads') {
            await cmdAdminAutoFillSquads(interaction);
          } else if (sub === 'newseason') {
            await cmdAdminNewSeason(
              interaction,
              (interaction.options.getString('type') as 'MEGA' | 'MINI' | null) || 'MEGA',
              interaction.options.getBoolean('carry_managers') ?? true
            );
          } else if (sub === 'setlogo') {
            await cmdAdminSetLogo(
              interaction,
              interaction.options.getString('team', true),
              interaction.options.getString('url') || null
            );
          }
          return;
        }
      }
      return;
    }

    // ================= BUTTON INTERACTIONS =================
    if (interaction.isButton()) {
      const parts = interaction.customId.split(':');
      const scope = parts[0];

      if (scope === 'reg') {
        if (!interaction.guildId) return;
        const { config, teams } = await getOrCreateActiveSeason(interaction.guildId);

        if (parts[1] === 'open_select') {
          const openTeams = teams.filter((t) => !t.managerId);
          if (openTeams.length === 0) {
            await interaction.reply({ content: '❌ All 10 IPL teams already have managers!', ephemeral: true });
            return;
          }
          const select = new StringSelectMenuBuilder()
            .setCustomId('reg:pick_team')
            .setPlaceholder('Choose your IPL Franchise')
            .addOptions(
              openTeams.map((t) => ({
                label: `${t.code} — ${t.name}`,
                description: t.homeVenue.slice(0, 100),
                value: t.code,
                emoji: t.emoji,
              }))
            );
          await interaction.reply({
            content: '📝 Select a franchise to apply:',
            components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
            ephemeral: true,
          });
          return;
        }

        if (parts[1] === 'approve' || parts[1] === 'reject') {
          if (!isStaffOrAdmin(interaction as any, config.staffRoleId)) {
            await interaction.reply({ content: '❌ Only Staff/Admins can review applications.', ephemeral: true });
            return;
          }
          const appId = parts[2];
          if (parts[1] === 'approve') {
            const res = await approveApplication(appId, interaction.user.id, interaction.guild);
            await interaction.update({
              content: res.message,
              components: [],
            });
          } else {
            const res = await rejectApplication(appId, interaction.user.id);
            await interaction.update({
              content: res.message,
              components: [],
            });
          }
          return;
        }
      }

      if (interaction.customId.startsWith('lmt:')) {
        await handleLiveMatchInteraction(interaction);
        return;
      }
      if (parts[0] === 'auc') {
        if (!interaction.guildId) return;
        const { config, season } = await getOrCreateActiveSeason(interaction.guildId);
        const admin = isStaffOrAdmin(interaction as any, config.staffRoleId);
        const action = parts[1];
        const lotId = parts[2];

        if (action === 'bid') {
          const mode = parts[3];
          const jump = mode === 'min' ? undefined : Number(mode);
          const memberRoleIds =
            interaction.member && 'roles' in interaction.member && interaction.member.roles && 'cache' in interaction.member.roles
              ? Array.from(interaction.member.roles.cache.keys())
              : [];
          const res = await placeAuctionBid({
            client: interaction.client,
            seasonId: season.id,
            lotId,
            userId: interaction.user.id,
            isAdmin: admin,
            memberRoleIds,
            jumpIncrementLakhs: jump,
          });
          await interaction.reply({ content: res.message, ephemeral: true });
          return;
        }

        if (action === 'rtm_use' || action === 'rtm_decline' || action === 'rtm_counter' || action === 'rtm_final_match') {
          const memberRoleIds =
            interaction.member && 'roles' in interaction.member && interaction.member.roles && 'cache' in interaction.member.roles
              ? Array.from(interaction.member.roles.cache.keys())
              : [];
          const jumpLakhs = parts[3] ? Number(parts[3]) : undefined;
          const res = await handleRtmButtonInteraction({
            client: interaction.client,
            action,
            lotId,
            userId: interaction.user.id,
            isAdmin: admin,
            memberRoleIds,
            jumpLakhs,
          });
          if (res.updatePayload) {
            await interaction.update(res.updatePayload).catch(async () => {
              await interaction.reply({ content: res.message, ephemeral: true }).catch(() => {});
            });
          } else {
            await interaction.reply({ content: res.message, ephemeral: !res.success });
          }
          return;
        }

        if (!admin) {
          await interaction.reply({ content: '❌ Only Auctioneers / Admins can use gavel controls.', ephemeral: true });
          return;
        }

        if (action === 'sold') {
          const res = await settleActiveLot(interaction.client, season.id, lotId, 'ADMIN_SOLD');
          await interaction.reply({ content: res.message, ephemeral: true });
          return;
        }
        if (action === 'unsold') {
          const res = await settleActiveLot(interaction.client, season.id, lotId, 'ADMIN_UNSOLD');
          await interaction.reply({ content: res.message, ephemeral: true });
          return;
        }
        if (action === 'pause') {
          const res = await togglePauseAuction(interaction.client, season.id);
          await interaction.reply({ content: res.message, ephemeral: true });
          return;
        }
      }
    }

    // ================= SELECT MENU INTERACTIONS =================
    if (interaction.isStringSelectMenu()) {
      if (interaction.customId.startsWith('lmt:')) {
        await handleLiveMatchInteraction(interaction);
        return;
      }
      const parts = interaction.customId.split(':');
      if (parts[0] === 'reg' && parts[1] === 'pick_team' && interaction.guildId) {
        const teamCode = interaction.values[0];
        const res = await submitManagerApplication({
          guildId: interaction.guildId,
          userId: interaction.user.id,
          username: interaction.user.username,
          teamInput: teamCode,
          guild: interaction.guild,
        });
        await interaction.update({ content: res.message, components: [] });
        if (res.success && !res.autoApproved && res.application) {
          const appEmbed = new EmbedBuilder()
            .setColor((res.team?.colorHex as `#${string}`) || '#38BDF8')
            .setTitle(`📝 Manager Application — ${res.team?.emoji || ''} ${res.team?.name || teamCode}`)
            .setDescription(`**Applicant:** <@${interaction.user.id}> • **Team:** **${teamCode}**`)
            .setFooter({ text: `Application ID: ${res.application.id}` });
          const reviewRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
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
          const approvalsCh = interaction.guild?.channels.cache.find(
            (c) => c.isTextBased() && c.name.toLowerCase().includes('app-approvals')
          );
          const targetCh = approvalsCh && 'send' in approvalsCh ? approvalsCh : interaction.channel;
          if (targetCh && 'send' in targetCh) {
            await (targetCh as any).send({ embeds: [appEmbed], components: [reviewRow] }).catch(() => {});
          }
        }
        return;
      }

      if (parts[0] === 'tac' && interaction.guildId) {
        const field = parts[1];
        const teamId = parts[2];
        const value = interaction.values[0];
        const { config } = await getOrCreateActiveSeason(interaction.guildId);
        const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
        if (!team) {
          await interaction.reply({ content: '❌ Team not found.', ephemeral: true });
          return;
        }
        const admin = isStaffOrAdmin(interaction as any, config.staffRoleId);
        const memberRoles = (interaction.member as any)?.roles?.cache;
        const hasTeamRole = Boolean(team.roleId && memberRoles?.has?.(team.roleId));
        if (!admin && team.managerId !== interaction.user.id && team.assistantId !== interaction.user.id && !hasTeamRole) {
          await interaction.reply({ content: '❌ Only this franchise Manager or Assistant Coach can change tactics!', ephemeral: true });
          return;
        }

        await updateTeamTactics(teamId, { [field]: value } as any);
        const refreshed = await buildTacticsMessagePayload(teamId);
        await interaction.update(refreshed);
        if (field === 'fieldSetting') {
          const mapPng = await renderFieldSettingMap({
            teamCode: team.code,
            teamName: team.name,
            teamColorHex: team.colorHex,
            preset: value as FieldPresetKey,
          }).catch(() => null);
          if (mapPng) {
            const fileName = `field_${team.code.toLowerCase()}.png`;
            const att = new AttachmentBuilder(mapPng, { name: fileName });
            const mapEmbed = new EmbedBuilder()
              .setColor(team.colorHex as `#${string}`)
              .setTitle(`🗺️ ${team.code} 2D Field Map Updated`)
              .setDescription(`Active preset: **${FIELD_PRESET_MAP[value as FieldPresetKey]?.label || value}**`)
              .setImage(`attachment://${fileName}`);
            await interaction.followUp({ embeds: [mapEmbed], files: [att], ephemeral: true }).catch(() => {});
          }
        }
        return;
      }
    }
  } catch (err) {
    logger.error({ err }, 'Unhandled error in interactionCreate');
    if (interaction.isRepliable()) {
      const replyFn = interaction.deferred || interaction.replied ? interaction.editReply.bind(interaction) : interaction.reply.bind(interaction);
      await replyFn({ content: '❌ Something went wrong while processing that action.' } as any).catch(() => {});
    }
  }
}
