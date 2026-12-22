import { EmbedBuilder } from 'discord.js';
import { prisma } from '../database/prisma.js';
import {
  AKASH_CHOPRA_MEGA_AUCTION_TAKE,
  DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS,
} from '../config/constants.js';
import { resolveTeamCode } from '../config/teams.js';
import { formatLakhs, parseCurrencyToLakhs } from '../utils/formatters.js';
import {
  deferIfSlash,
  getSourceGuildId,
  isStaffOrAdmin,
  replySource,
  type CommandSource,
} from '../utils/discordHelpers.js';
import {
  adjustTeamPurse,
  applyEftpSeason1Retentions,
  applyPurseStimulusBelowThreshold,
  getOrCreateActiveSeason,
  startNewSeason,
  syncTeamRtmCardsForSeason,
  updateSeasonSettings,
} from '../services/seasonService.js';
import {
  assignAssistantCoach,
  assignTeamManager,
  sackTeamManager,
  toggleGuildAdvisorRole,
} from '../services/registrationService.js';
import { logBulkRetentionTrackerEvent } from '../services/auctionLogService.js';
import { resetAuctionProgressForSeason } from '../services/auctionService.js';

async function requireAdmin(src: CommandSource) {
  const guildId = getSourceGuildId(src);
  if (!guildId) {
    await replySource(src, '❌ Run this inside a server.');
    return null;
  }
  const state = await getOrCreateActiveSeason(guildId, src.guild?.name);
  if (!isStaffOrAdmin(src, state.config.staffRoleId)) {
    await replySource(src, '❌ Administrator / Commissioner permission required.');
    return null;
  }
  return state;
}

export async function cmdAdminMegaAuction(
  src: CommandSource,
  opts: {
    purseCr?: number;
    maxRetentions?: number;
    maxOverseas?: number;
    iconPicks?: boolean;
    rtm?: boolean;
  }
): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;

  const updated = await updateSeasonSettings(state.season.id, {
    auctionType: 'MEGA',
    megaAuctionEnabled: true,
    status: 'RETENTION',
    retentionLocked: false,
    totalPurseLakhs: opts.purseCr ? opts.purseCr * 100 : state.season.totalPurseLakhs,
    maxRetentions: opts.maxRetentions ?? state.season.maxRetentions,
    maxOverseasRetentions: opts.maxOverseas ?? state.season.maxOverseasRetentions,
    iconPicksEnabled: opts.iconPicks ?? state.season.iconPicksEnabled,
    rtmEnabled: opts.rtm ?? true,
  });

  if (opts.purseCr) {
    await prisma.franchiseTeam.updateMany({
      where: { seasonId: updated.id },
      data: { totalPurseLakhs: opts.purseCr * 100 },
    });
  }

  const embed = new EmbedBuilder()
    .setColor('#22C55E')
    .setTitle('🔨 MEGA AUCTION SEASON IS HERE!')
    .setDescription(
      `✅ Successfully Enabled Mega Auction For **${updated.name}** 🎉\n\n` +
        `**📋 Season Details**\n` +
        `📅 **Season:** ${updated.seasonNumber}\n` +
        `🏷️ **Type:** Mega Auction\n` +
        `🟢 **Status:** Enabled\n` +
        `💰 **Total Purse:** ${formatLakhs(updated.totalPurseLakhs)}\n` +
        `✅ **Max Retentions:** ${updated.maxRetentions} (Max ${updated.maxOverseasRetentions} Overseas)\n` +
        `${updated.iconPicksEnabled ? '✅' : '❌'} **Icon Picks:** ${updated.iconPicksEnabled ? 'Enabled' : 'Disabled'}\n` +
        `${updated.rtmEnabled ? '✅' : '❌'} **RTM Cards:** ${updated.rtmEnabled ? 'Enabled' : 'Disabled'}\n\n` +
        `**🎙️ Akash Chopra's Take**\n${AKASH_CHOPRA_MEGA_AUCTION_TAKE}`
    )
    .setFooter({ text: `The IPL Auction • ${updated.name}` })
    .setTimestamp();

  await replySource(src, { embeds: [embed] });
}

export async function cmdAdminLoadEftp(src: CommandSource): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;

  await deferIfSlash(src, false);
  const res = await applyEftpSeason1Retentions(state.season.id);
  await replySource(
    src,
    `✅ Loaded **CricVerse Season 1 Retention List** (${res.appliedCount} players retained across 9 teams, Total Purse Used: **${formatLakhs(res.totalPurseUsedLakhs)}**)!` +
      (res.missingPlayers.length > 0 ? `\n⚠️ Missing: ${res.missingPlayers.join(', ')}` : '\nUse `/retentions` to view the full board!')
  );
  await logBulkRetentionTrackerEvent({
    client: src.client,
    guildId: state.season.guildId,
    appliedCount: res.appliedCount,
    totalPurseUsedLakhs: res.totalPurseUsedLakhs,
  });
}

export async function cmdAdminLockRetentions(src: CommandSource, locked: boolean): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;
  await updateSeasonSettings(state.season.id, { retentionLocked: locked });
  await syncTeamRtmCardsForSeason(state.season.id);
  await replySource(
    src,
    locked
      ? '🔒 **Retentions are now LOCKED!** Unused retention slots converted into **🪪 RTM Cards** for the Mega Auction!'
      : '🔓 **Retentions UNLOCKED!** Managers can use `/retain` again.'
  );
}

export async function cmdAdminRegistration(
  src: CommandSource,
  open: boolean,
  autoApprove?: boolean
): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;
  await prisma.guildConfig.update({
    where: { guildId: state.config.guildId },
    data: {
      registrationOpen: open,
      ...(typeof autoApprove === 'boolean' ? { autoApproveApps: autoApprove } : {}),
    },
  });
  await replySource(
    src,
    `✅ Manager registration is now **${open ? 'OPEN' : 'CLOSED'}**` +
      (typeof autoApprove === 'boolean' ? ` (Auto-approve: **${autoApprove ? 'ON' : 'OFF'}**)` : '')
  );
}

export async function cmdAdminAssign(src: CommandSource, teamArg: string, userId: string): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;
  const res = await assignTeamManager({
    seasonId: state.season.id,
    guildId: state.config.guildId,
    teamInput: teamArg,
    userId,
    guild: src.guild,
  });
  await replySource(src, res.message);
}

export async function cmdAdminSack(src: CommandSource, teamArg: string): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;
  const res = await sackTeamManager({
    seasonId: state.season.id,
    guildId: state.config.guildId,
    teamInput: teamArg,
    guild: src.guild,
  });
  await replySource(src, res.message);
}

export async function cmdAdminAssistant(src: CommandSource, teamArg: string, userId: string | null): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;
  const res = await assignAssistantCoach({
    seasonId: state.season.id,
    guildId: state.config.guildId,
    teamInput: teamArg,
    userId,
    guild: src.guild,
  });
  await replySource(src, res.message);
}

export async function cmdAdminPurse(src: CommandSource, teamArg: string, deltaArg: string): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;
  const isNegative = deltaArg.trim().startsWith('-');
  const absRaw = deltaArg.trim().replace(/^[+-]/, '');
  const parsed = parseCurrencyToLakhs(absRaw);
  if (!parsed) {
    await replySource(src, `❌ Invalid purse delta \`${deltaArg}\`. Example: \`5cr\`, \`-2cr\`, \`50l\`.`);
    return;
  }
  const res = await adjustTeamPurse(state.season.id, teamArg, isNegative ? -parsed : parsed);
  await replySource(src, res.message);
}

export async function cmdAdminStimulus(src: CommandSource, bonusArg: string, thresholdArg?: string): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;

  const bonusLakhs = parseCurrencyToLakhs(bonusArg);
  if (!bonusLakhs) {
    await replySource(src, `❌ Invalid bonus \`${bonusArg}\`. Example: \`5cr\` or \`10cr\`.`);
    return;
  }
  const thresholdLakhs = thresholdArg ? parseCurrencyToLakhs(thresholdArg) ?? 6500 : 6500;

  const res = await applyPurseStimulusBelowThreshold(state.season.id, bonusLakhs, thresholdLakhs);
  const updatedText =
    res.updatedTeams.length > 0
      ? res.updatedTeams
          .map(
            (t) =>
              `• **${t.code}**: ${formatLakhs(t.oldRemaining)} → **${formatLakhs(t.newRemaining)}**`
          )
          .join('\n')
      : '*No teams fell below threshold.*';

  const embed = new EmbedBuilder()
    .setColor('#22C55E')
    .setTitle(`💰 Purse Stimulus Applied (+${formatLakhs(bonusLakhs)})`)
    .setDescription(
      `Applied to all franchises with remaining purse ≤ **${formatLakhs(thresholdLakhs)}**:\n\n${updatedText}\n\n` +
        `**Skipped (> ${formatLakhs(thresholdLakhs)}):** ${res.skippedTeams.join(', ') || 'None'}`
    );

  await replySource(src, { embeds: [embed] });
}

export async function cmdAdminAutoFillSquads(src: CommandSource): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;
  await deferIfSlash(src, false);

  const teams = await prisma.franchiseTeam.findMany({
    where: { seasonId: state.season.id },
    include: { roster: { include: { player: true } } },
    orderBy: { code: 'asc' },
  });

  const owned = await prisma.teamRosterPlayer.findMany({
    where: { seasonId: state.season.id },
    select: { playerId: true },
  });
  const takenIds = new Set(owned.map((o) => o.playerId));

  const pool = await prisma.cricketPlayer.findMany({
    orderBy: [{ overallRating: 'desc' }],
  });
  const available = pool.filter((p) => !takenIds.has(p.id));

  let addedTotal = 0;
  for (const team of teams) {
    let currCount = team.roster.length;
    let currOs = team.roster.filter((r) => r.player.isOverseas).length;
    let remPurse = team.totalPurseLakhs - team.spentLakhs;

    while (currCount < state.season.minSquadSize) {
      const idx = available.findIndex((p) => {
        if (p.isOverseas && currOs >= state.season.maxOverseasSquad) return false;
        const price = Math.min(p.basePriceLakhs, Math.max(DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS, remPurse));
        return remPurse >= price;
      });
      if (idx < 0) break;

      const [picked] = available.splice(idx, 1);
      const price = Math.min(picked.basePriceLakhs, Math.max(DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS, remPurse));

      await prisma.teamRosterPlayer.create({
        data: {
          seasonId: state.season.id,
          teamId: team.id,
          playerId: picked.id,
          acquiredVia: 'ADMIN',
          priceLakhs: price,
        },
      });
      await prisma.franchiseTeam.update({
        where: { id: team.id },
        data: { spentLakhs: { increment: price } },
      });

      currCount++;
      if (picked.isOverseas) currOs++;
      remPurse -= price;
      addedTotal++;
    }
  }

  await replySource(
    src,
    `✅ Auto-filled **${addedTotal} squad players** so every franchise meets the **${state.season.minSquadSize}-player** minimum! You can now run \`/schedule generate\` and \`/match sim\`!`
  );
}

export async function cmdAdminNewSeason(
  src: CommandSource,
  type: 'MEGA' | 'MINI' = 'MEGA',
  carryManagers = true
): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;

  const { season } = await startNewSeason(state.config.guildId, {
    auctionType: type,
    carryOverManagers: carryManagers,
  });

  await replySource(
    src,
    `🎉 Created **${season.name}** (**${type} Auction**)! Carry over managers: **${carryManagers ? 'Yes' : 'No'}**.`
  );
}

export async function cmdAdminSetLogo(src: CommandSource, teamArg: string, logoUrl: string | null): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;

  const code = resolveTeamCode(teamArg);
  if (!code) {
    await replySource(src, `❌ Unknown IPL team \`${teamArg}\`.`);
    return;
  }

  await prisma.franchiseTeam.updateMany({
    where: { seasonId: state.season.id, code },
    data: { logoUrl: logoUrl || null },
  });

  await replySource(
    src,
    logoUrl
      ? `✅ Updated custom logo URL for **${code}**!`
      : `✅ Restored bundled official IPL logo for **${code}**!`
  );
}

export async function cmdAdminAdvisor(
  src: CommandSource,
  targetUserId: string,
  targetIsBot = false,
  mode: 'toggle' | 'add' | 'remove' = 'toggle'
): Promise<void> {
  const state = await requireAdmin(src);
  if (!state || !src.guild) return;
  const res = await toggleGuildAdvisorRole({
    guild: src.guild,
    guildId: state.config.guildId,
    seasonId: state.season.id,
    targetUserId,
    targetIsBot,
    mode,
  });
  await replySource(src, { content: res.message, ephemeral: !res.success });
}

export async function cmdAdminResetAuction(src: CommandSource): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;

  await deferIfSlash(src, false);
  const res = await resetAuctionProgressForSeason(state.season.id);
  await replySource(
    src,
    `♻️ **Live Auction Reset Complete!**\n` +
      `• Cleared & refunded **${res.refundedBuysCount}** auction/RTM buy(s) *(all Retentions & Icon Legends preserved intact)*.\n` +
      `• Restored **${res.queuedLotsCount}** players cleanly to the auction queue (` + '`MARQUEE_1`' + `).\n` +
      `• Run \`/auction start\` whenever you're ready to begin!`
  );
}

export async function cmdAdminTrades(src: CommandSource, enabled?: boolean): Promise<void> {
  const state = await requireAdmin(src);
  if (!state) return;

  const nextVal = enabled ?? !state.season.tradesEnabled;
  await prisma.leagueSeason.update({
    where: { id: state.season.id },
    data: { tradesEnabled: nextVal },
  });
  await replySource(
    src,
    nextVal
      ? '🤝 **IPL Trade Window is now OPEN!** Franchises can propose & accept trades in `#player-trades` via `/trade propose`.'
      : '🔒 **IPL Trade Window is now CLOSED!** No new trade offers or acceptances will go through until re-opened.'
  );
}
