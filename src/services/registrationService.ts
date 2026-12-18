import { ChannelType, PermissionFlagsBits, type Guild, type GuildMember, type OverwriteResolvable } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { resolveTeamCode } from '../config/teams.js';
import { getOrCreateActiveSeason } from './seasonService.js';
import type { FranchiseTeam, ManagerApplication } from '../../generated/prisma/client/client.js';

export function getEffectiveBidderId(team: {
  activeBidderId?: string | null;
  managerId?: string | null;
  assistantId?: string | null;
}): string | null {
  return team.activeBidderId || team.managerId || team.assistantId || null;
}

/**
 * LeagueMaster-style strict 1-bidder-per-team authority lookup for auction bidding & RTM.
 */
export async function resolveAuthorizedAuctionBidder(
  seasonId: string,
  userId: string
): Promise<{
  authorized: boolean;
  team?: FranchiseTeam;
  activeBidderId?: string | null;
  error?: string;
}> {
  const associated = await prisma.franchiseTeam.findFirst({
    where: {
      seasonId,
      OR: [{ activeBidderId: userId }, { managerId: userId }, { assistantId: userId }],
    },
  });

  if (!associated) {
    return {
      authorized: false,
      error: '❌ Only designated **Franchise Bidders** (`@🔨 Auction Bidder`) can bid in the auction!',
    };
  }

  const activeBidderId = getEffectiveBidderId(associated);
  if (activeBidderId !== userId) {
    const err =
      userId === associated.managerId
        ? `❌ You delegated **${associated.code}**'s bidding authority to <@${activeBidderId}>. Run \`/auction bidder manager\` to take it back.`
        : `❌ Only **${associated.code}**'s active bidder (<@${activeBidderId}>) holds bidding authority! Ask your Manager to run \`/auction bidder assistant\`.`;
    return { authorized: false, relatedTeam: associated, activeBidderId, error: err } as any;
  }

  return { authorized: true, team: associated, activeBidderId };
}

export async function ensureAuctionBidderRole(guild: Guild, guildId: string): Promise<string | null> {
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId } });
  await guild.roles.fetch().catch(() => null);
  let role = cfg?.bidderRoleId ? guild.roles.cache.get(cfg.bidderRoleId) : undefined;
  if (!role) {
    role = guild.roles.cache.find((r) => {
      const low = r.name.toLowerCase();
      return low === '🔨 auction bidder' || low.includes('auction bidder');
    });
  }
  if (!role) {
    role =
      (await guild.roles
        .create({
          name: '🔨 Auction Bidder',
          color: '#F59E0B',
          hoist: false,
          mentionable: true,
          reason: 'CricVerse Live Auction Bidder-Only Access Role',
        })
        .catch(() => null)) ?? undefined;
  }
  if (role && cfg?.bidderRoleId !== role.id) {
    await prisma.guildConfig.update({
      where: { guildId },
      data: { bidderRoleId: role.id },
    }).catch(() => {});
  }
  return role?.id || null;
}

export async function syncMemberBidderRole(
  guild: Guild | null,
  guildId: string,
  userId: string | null | undefined,
  add: boolean
): Promise<boolean> {
  if (!guild || !userId) return false;
  const bidderRoleId = await ensureAuctionBidderRole(guild, guildId);
  if (!bidderRoleId) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return false;
  if (add) await member.roles.add(bidderRoleId).catch(() => {});
  else await member.roles.remove(bidderRoleId).catch(() => {});
  return true;
}

export async function applyAuctionRoomPermissions(
  guild: Guild,
  guildId: string,
  mode: 'spectate' | 'private' | 'unlock' = 'spectate'
): Promise<{ ok: boolean; channelId?: string; bidderRoleId?: string | null }> {
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId } });
  const chId = cfg?.auctionChannelId;
  if (!chId) return { ok: false };

  const chan = await guild.channels.fetch(chId).catch(() => null);
  if (!chan || !('permissionOverwrites' in chan) || chan.type === ChannelType.GuildCategory) {
    return { ok: false, channelId: chId };
  }

  const bidderRoleId = await ensureAuctionBidderRole(guild, guildId);
  const botId = guild.members.me?.id;
  await guild.roles.fetch().catch(() => null);
  const unverifiedRole = guild.roles.cache.find((r) => r.name.toLowerCase() === 'unverified') || null;
  const staffRoles = guild.roles.cache.filter(
    (r) =>
      r.id === cfg?.staffRoleId ||
      ['head admin', 'admin', 'moderator', 'tournament mod'].some((k) => r.name.toLowerCase().includes(k))
  );

  try {
    if (mode === 'unlock') {
      const overwrites: OverwriteResolvable[] = [
        { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
        ...(unverifiedRole
          ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }]
          : []),
      ];
      await (chan as any).permissionOverwrites.set(overwrites);
      return { ok: true, channelId: chId, bidderRoleId };
    }

    const overwrites: OverwriteResolvable[] = [
      mode === 'private'
        ? { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }
        : {
            id: guild.roles.everyone.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
            deny: [PermissionFlagsBits.SendMessages],
          },
      ...(unverifiedRole
        ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }]
        : []),
      ...(botId
        ? [
            {
              id: botId,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ManageMessages,
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.EmbedLinks,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.AddReactions,
              ],
            },
          ]
        : []),
      ...(bidderRoleId
        ? [
            {
              id: bidderRoleId,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ReadMessageHistory,
              ],
            },
          ]
        : []),
      ...staffRoles.map((r) => ({
        id: r.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      })),
    ];

    await (chan as any).permissionOverwrites.set(overwrites);
    return { ok: true, channelId: chId, bidderRoleId };
  } catch {
    return { ok: false, channelId: chId, bidderRoleId };
  }
}

export async function syncAllSeasonBidders(guild: Guild | null, seasonId: string, guildId: string): Promise<number> {
  if (!guild) return 0;
  const bidderRoleId = await ensureAuctionBidderRole(guild, guildId);
  if (!bidderRoleId) return 0;

  const teams = await prisma.franchiseTeam.findMany({ where: { seasonId } });
  const activeIds = new Set<string>();
  const inactiveIds = new Set<string>();

  for (const t of teams) {
    const active = getEffectiveBidderId(t);
    if (active) {
      activeIds.add(active);
      if (t.activeBidderId !== active) {
        await prisma.franchiseTeam.update({ where: { id: t.id }, data: { activeBidderId: active } }).catch(() => {});
      }
    }
    if (t.managerId && t.managerId !== active) inactiveIds.add(t.managerId);
    if (t.assistantId && t.assistantId !== active) inactiveIds.add(t.assistantId);
  }

  for (const uid of inactiveIds) {
    if (activeIds.has(uid)) continue;
    const m = await guild.members.fetch(uid).catch(() => null);
    if (m && m.roles.cache.has(bidderRoleId)) {
      await m.roles.remove(bidderRoleId).catch(() => {});
    }
  }

  let count = 0;
  for (const uid of activeIds) {
    const m = await guild.members.fetch(uid).catch(() => null);
    if (m) {
      if (!m.roles.cache.has(bidderRoleId)) {
        await m.roles.add(bidderRoleId).catch(() => {});
      }
      count++;
    }
  }
  return count;
}

export async function switchTeamActiveBidder(opts: {
  seasonId: string;
  guildId: string;
  guild: Guild | null;
  requesterId: string;
  isAdmin: boolean;
  targetArg?: string;
  teamArg?: string;
}): Promise<{ success: boolean; message: string }> {
  let team: FranchiseTeam | null = null;
  if (opts.teamArg && opts.isAdmin) {
    const code = resolveTeamCode(opts.teamArg);
    if (!code) return { success: false, message: `❌ Unknown IPL franchise \`${opts.teamArg}\`.` };
    team = await prisma.franchiseTeam.findUnique({
      where: { seasonId_code: { seasonId: opts.seasonId, code } },
    });
  } else {
    team = await prisma.franchiseTeam.findFirst({
      where: {
        seasonId: opts.seasonId,
        OR: [{ managerId: opts.requesterId }, { assistantId: opts.requesterId }],
      },
    });
  }

  if (!team) {
    return { success: false, message: '❌ Only a Franchise Manager or Admin can manage Auction Bidder authority.' };
  }

  const currentBidder = getEffectiveBidderId(team);
  if (!opts.targetArg) {
    return {
      success: true,
      message:
        `🔨 **Auction Bidder Authority — ${team.emoji} ${team.name}**\n` +
        `• **Manager:** ${team.managerId ? `<@${team.managerId}>` : '`Unassigned`'}\n` +
        `• **Assistant Coach:** ${team.assistantId ? `<@${team.assistantId}>` : '`Unassigned`'}\n` +
        `• **Active Bidder (\`@🔨 Auction Bidder\`):** ${currentBidder ? `<@${currentBidder}>` : '`None`'}\n` +
        `*Switch anytime: \`/auction bidder manager\` or \`/auction bidder assistant\`*`,
    };
  }

  if (!opts.isAdmin && team.managerId !== opts.requesterId) {
    return {
      success: false,
      message: `❌ Only the Franchise Manager (${team.managerId ? `<@${team.managerId}>` : 'TBD'}) can transfer bidder authority!`,
    };
  }

  const arg = opts.targetArg.toLowerCase();
  let nextBidderId: string | null = null;
  let nextRoleLabel = '';

  if (['manager', 'mgr', 'self', 'me', 'captain', 'cap'].includes(arg)) {
    if (!team.managerId) return { success: false, message: `❌ ${team.code} has no Manager assigned.` };
    nextBidderId = team.managerId;
    nextRoleLabel = 'Franchise Manager';
  } else if (['assistant', 'asst', 'vc', 'vicecaptain'].includes(arg)) {
    if (!team.assistantId) {
      return {
        success: false,
        message: `❌ ${team.code} has no Assistant Coach assigned yet! Ask an Admin to assign one via \`/admin assistant ${team.code} @user\`.`,
      };
    }
    nextBidderId = team.assistantId;
    nextRoleLabel = 'Assistant Coach';
  } else {
    const cleanId = arg.replace(/[<@!>]/g, '');
    if (cleanId && (cleanId === team.managerId || cleanId === team.assistantId || opts.isAdmin)) {
      nextBidderId = cleanId;
      nextRoleLabel = cleanId === team.assistantId ? 'Assistant Coach' : 'Designated Bidder';
    } else {
      return { success: false, message: '❌ Specify `manager` (take back authority) or `assistant` (delegate to Assistant Coach).' };
    }
  }

  if (currentBidder && currentBidder !== nextBidderId) {
    await syncMemberBidderRole(opts.guild, opts.guildId, currentBidder, false);
  }
  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { activeBidderId: nextBidderId },
  });
  await syncMemberBidderRole(opts.guild, opts.guildId, nextBidderId, true);

  return {
    success: true,
    message:
      `✅ **Auction Bidder Updated for ${team.emoji} ${team.name}!**\n` +
      `• **Active Bidder:** <@${nextBidderId}> (**${nextRoleLabel}**)\n` +
      `• Only <@${nextBidderId}> now holds the \`@🔨 Auction Bidder\` role & live auction bidding access!`,
  };
}

export async function resolveUserTeam(
  seasonId: string,
  userId: string,
  memberRoleIds: string[] = []
): Promise<FranchiseTeam | null> {
  return await prisma.franchiseTeam.findFirst({
    where: {
      seasonId,
      OR: [
        { managerId: userId },
        { assistantId: userId },
        ...(memberRoleIds.length > 0 ? [{ roleId: { in: memberRoleIds } }] : []),
      ],
    },
  });
}

export async function syncMemberTeamRole(
  guild: Guild | null,
  userId: string,
  roleId: string | null | undefined,
  coachRoleId: string | null | undefined,
  add: boolean
): Promise<void> {
  if (!guild) return;
  const member: GuildMember | null = await guild.members.fetch(userId).catch(() => null);
  if (!member) return;

  if (roleId) {
    if (add) await member.roles.add(roleId).catch(() => {});
    else await member.roles.remove(roleId).catch(() => {});
  }
  if (coachRoleId) {
    if (add) await member.roles.add(coachRoleId).catch(() => {});
    else await member.roles.remove(coachRoleId).catch(() => {});
  }
}

export async function submitManagerApplication(opts: {
  guildId: string;
  userId: string;
  username: string;
  teamInput: string;
  pitchNote?: string;
  guild?: Guild | null;
}): Promise<{
  success: boolean;
  autoApproved?: boolean;
  message: string;
  application?: ManagerApplication;
  team?: FranchiseTeam;
}> {
  const teamCode = resolveTeamCode(opts.teamInput);
  if (!teamCode) {
    return {
      success: false,
      message: `❌ Unknown IPL franchise \`${opts.teamInput}\`. Choose from: **MI, CSK, RCB, KKR, SRH, DC, RR, PBKS, LSG, GT**.`,
    };
  }

  const { config, season, teams } = await getOrCreateActiveSeason(opts.guildId);
  if (!config.registrationOpen) {
    return { success: false, message: '🔒 Manager registrations are currently closed.' };
  }

  const alreadyManages = teams.find((t) => t.managerId === opts.userId);
  if (alreadyManages) {
    return {
      success: false,
      message: `❌ You already manage ${alreadyManages.emoji} **${alreadyManages.name}**!`,
    };
  }

  const targetTeam = teams.find((t) => t.code === teamCode);
  if (!targetTeam) {
    return { success: false, message: '❌ Team not initialized in this season.' };
  }

  if (targetTeam.managerId) {
    return {
      success: false,
      message: `❌ ${targetTeam.emoji} **${targetTeam.name}** already has a manager (<@${targetTeam.managerId}>). Pick another available franchise!`,
    };
  }

  const existingPending = await prisma.managerApplication.findFirst({
    where: {
      seasonId: season.id,
      userId: opts.userId,
      status: 'PENDING',
    },
  });
  if (existingPending) {
    return {
      success: false,
      message: `⏳ You already have a pending application for **${existingPending.teamCode}**. Wait for admin review.`,
    };
  }

  if (config.autoApproveApps) {
    const [app, updatedTeam] = await prisma.$transaction([
      prisma.managerApplication.create({
        data: {
          seasonId: season.id,
          guildId: opts.guildId,
          userId: opts.userId,
          username: opts.username,
          teamCode,
          pitchNote: opts.pitchNote || null,
          status: 'APPROVED',
        },
      }),
      prisma.franchiseTeam.update({
        where: { id: targetTeam.id },
        data: { managerId: opts.userId, activeBidderId: opts.userId },
      }),
    ]);

    await syncMemberTeamRole(opts.guild || null, opts.userId, updatedTeam.roleId, config.coachRoleId, true);
    await syncMemberBidderRole(opts.guild || null, opts.guildId, opts.userId, true);

    return {
      success: true,
      autoApproved: true,
      application: app,
      team: updatedTeam,
      message: `🎉 **Welcome to CricVerse!** You are now the official Manager of ${updatedTeam.emoji} **${updatedTeam.name}**!` +
        (updatedTeam.officeChannelId ? ` Your private war room <#${updatedTeam.officeChannelId}> is now unlocked!` : ''),
    };
  }

  const application = await prisma.managerApplication.create({
    data: {
      seasonId: season.id,
      guildId: opts.guildId,
      userId: opts.userId,
      username: opts.username,
      teamCode,
      pitchNote: opts.pitchNote || null,
      status: 'PENDING',
    },
  });

  return {
    success: true,
    autoApproved: false,
    application,
    team: targetTeam,
    message: `📝 Application submitted for ${targetTeam.emoji} **${targetTeam.name}**! Staff will review your registration shortly.`,
  };
}

export async function approveApplication(
  applicationId: string,
  reviewerId: string,
  guild?: Guild | null
): Promise<{ success: boolean; message: string; team?: FranchiseTeam; applicantId?: string }> {
  const app = await prisma.managerApplication.findUnique({ where: { id: applicationId } });
  if (!app || app.status !== 'PENDING') {
    return { success: false, message: '❌ Application not found or already reviewed.' };
  }

  const existingOwnership = await prisma.franchiseTeam.findFirst({
    where: { seasonId: app.seasonId, managerId: app.userId },
  });
  if (existingOwnership) {
    return {
      success: false,
      message: `❌ <@${app.userId}> already manages ${existingOwnership.emoji} **${existingOwnership.name}**.`,
    };
  }

  const team = await prisma.franchiseTeam.findUnique({
    where: { seasonId_code: { seasonId: app.seasonId, code: app.teamCode } },
  });
  if (!team) return { success: false, message: '❌ Franchise not found.' };
  if (team.managerId) {
    return { success: false, message: `❌ **${team.name}** was already claimed by <@${team.managerId}>.` };
  }

  const updatedTeam = await prisma.$transaction(async (tx) => {
    await tx.managerApplication.update({
      where: { id: applicationId },
      data: { status: 'APPROVED', reviewedById: reviewerId },
    });
    return await tx.franchiseTeam.update({
      where: { id: team.id },
      data: { managerId: app.userId, activeBidderId: app.userId },
    });
  });

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: app.guildId } });
  await syncMemberTeamRole(guild || null, app.userId, updatedTeam.roleId, cfg?.coachRoleId, true);
  await syncMemberBidderRole(guild || null, app.guildId, app.userId, true);

  return {
    success: true,
    team: updatedTeam,
    applicantId: app.userId,
    message: `✅ Approved! <@${app.userId}> is now the Manager of ${updatedTeam.emoji} **${updatedTeam.name}**.`,
  };
}

export async function rejectApplication(
  applicationId: string,
  reviewerId: string
): Promise<{ success: boolean; message: string }> {
  const app = await prisma.managerApplication.findUnique({ where: { id: applicationId } });
  if (!app || app.status !== 'PENDING') {
    return { success: false, message: '❌ Application not found or already reviewed.' };
  }
  await prisma.managerApplication.update({
    where: { id: applicationId },
    data: { status: 'REJECTED', reviewedById: reviewerId },
  });
  return {
    success: true,
    message: `❌ Application by <@${app.userId}> for **${app.teamCode}** was rejected.`,
  };
}

export async function assignTeamManager(opts: {
  seasonId: string;
  guildId: string;
  teamInput: string;
  userId: string;
  guild?: Guild | null;
}): Promise<{ success: boolean; message: string; team?: FranchiseTeam }> {
  const code = resolveTeamCode(opts.teamInput);
  if (!code) return { success: false, message: `❌ Unknown IPL team \`${opts.teamInput}\`.` };

  const team = await prisma.franchiseTeam.findUnique({
    where: { seasonId_code: { seasonId: opts.seasonId, code } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };

  const previousTeam = await prisma.franchiseTeam.findFirst({
    where: { seasonId: opts.seasonId, managerId: opts.userId },
  });
  if (previousTeam && previousTeam.id !== team.id) {
    await prisma.franchiseTeam.update({
      where: { id: previousTeam.id },
      data: { managerId: null },
    });
  }

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } });
  if (team.managerId && team.managerId !== opts.userId) {
    await syncMemberTeamRole(opts.guild || null, team.managerId, team.roleId, cfg?.coachRoleId, false);
    if (!team.activeBidderId || team.activeBidderId === team.managerId) {
      await syncMemberBidderRole(opts.guild || null, opts.guildId, team.managerId, false);
    }
  }

  const nextActive = !team.activeBidderId || team.activeBidderId === team.managerId ? opts.userId : team.activeBidderId;
  const updated = await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { managerId: opts.userId, activeBidderId: nextActive },
  });

  await syncMemberTeamRole(opts.guild || null, opts.userId, updated.roleId, cfg?.coachRoleId, true);
  if (nextActive === opts.userId) {
    await syncMemberBidderRole(opts.guild || null, opts.guildId, opts.userId, true);
  }

  return {
    success: true,
    team: updated,
    message: `✅ <@${opts.userId}> assigned as Manager of ${updated.emoji} **${updated.name}**!`,
  };
}

export async function sackTeamManager(opts: {
  seasonId: string;
  guildId: string;
  teamInput: string;
  guild?: Guild | null;
}): Promise<{ success: boolean; message: string }> {
  const code = resolveTeamCode(opts.teamInput);
  if (!code) return { success: false, message: `❌ Unknown IPL team \`${opts.teamInput}\`.` };

  const team = await prisma.franchiseTeam.findUnique({
    where: { seasonId_code: { seasonId: opts.seasonId, code } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  if (!team.managerId) {
    return { success: false, message: `⚠️ ${team.emoji} **${team.name}** currently has no manager.` };
  }

  const sackedId = team.managerId;
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } });
  await syncMemberTeamRole(opts.guild || null, sackedId, team.roleId, cfg?.coachRoleId, false);
  if (team.activeBidderId === sackedId || !team.activeBidderId) {
    await syncMemberBidderRole(opts.guild || null, opts.guildId, sackedId, false);
  }

  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      managerId: null,
      ...(team.activeBidderId === sackedId ? { activeBidderId: team.assistantId || null } : {}),
    },
  });

  return {
    success: true,
    message: `🚨 <@${sackedId}> has been relieved from managing ${team.emoji} **${team.name}**. The franchise slot is now open!`,
  };
}

export async function assignAssistantCoach(opts: {
  seasonId: string;
  guildId: string;
  teamInput: string;
  userId: string | null;
  guild?: Guild | null;
}): Promise<{ success: boolean; message: string }> {
  const code = resolveTeamCode(opts.teamInput);
  if (!code) return { success: false, message: `❌ Unknown IPL team \`${opts.teamInput}\`.` };

  const team = await prisma.franchiseTeam.findUnique({
    where: { seasonId_code: { seasonId: opts.seasonId, code } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } });
  if (team.assistantId && team.assistantId !== opts.userId && team.assistantId !== team.managerId) {
    await syncMemberTeamRole(opts.guild || null, team.assistantId, team.roleId, cfg?.coachRoleId, false);
    if (team.activeBidderId === team.assistantId) {
      await syncMemberBidderRole(opts.guild || null, opts.guildId, team.assistantId, false);
    }
  }

  const nextActive =
    !opts.userId && team.activeBidderId === team.assistantId
      ? team.managerId || null
      : !team.managerId && !team.activeBidderId && opts.userId
      ? opts.userId
      : team.activeBidderId;

  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { assistantId: opts.userId, activeBidderId: nextActive },
  });

  if (!opts.userId) {
    if (nextActive && nextActive === team.managerId) {
      await syncMemberBidderRole(opts.guild || null, opts.guildId, nextActive, true);
    }
    return { success: true, message: `✅ Cleared Assistant Coach for ${team.emoji} **${team.name}**.` };
  }

  await syncMemberTeamRole(opts.guild || null, opts.userId, team.roleId, cfg?.coachRoleId, true);
  if (nextActive === opts.userId) {
    await syncMemberBidderRole(opts.guild || null, opts.guildId, opts.userId, true);
  }
  return {
    success: true,
    message:
      `🤝 <@${opts.userId}> is now **Assistant Coach** for ${team.emoji} **${team.name}** (War Room & Role synced)!` +
      (team.managerId
        ? `\n*Bidding authority stays with <@${getEffectiveBidderId({ ...team, activeBidderId: nextActive })}> unless switched via \`/auction bidder assistant\`.*`
        : `\n*No Manager assigned yet — <@${opts.userId}> holds active bidding authority.*`),
  };
}
