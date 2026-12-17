import type { Guild, GuildMember } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { resolveTeamCode } from '../config/teams.js';
import { getOrCreateActiveSeason } from './seasonService.js';
import type { FranchiseTeam, ManagerApplication } from '../../generated/prisma/client/client.js';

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
        data: { managerId: opts.userId },
      }),
    ]);

    await syncMemberTeamRole(opts.guild || null, opts.userId, updatedTeam.roleId, config.coachRoleId, true);

    return {
      success: true,
      autoApproved: true,
      application: app,
      team: updatedTeam,
      message: `🎉 **Welcome to Echoes From The Pavilion!** You are now the official Manager of ${updatedTeam.emoji} **${updatedTeam.name}**!` +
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
      data: { managerId: app.userId },
    });
  });

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: app.guildId } });
  await syncMemberTeamRole(guild || null, app.userId, updatedTeam.roleId, cfg?.coachRoleId, true);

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
  }

  const updated = await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { managerId: opts.userId },
  });

  await syncMemberTeamRole(opts.guild || null, opts.userId, updated.roleId, cfg?.coachRoleId, true);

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

  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { managerId: null },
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
  }

  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { assistantId: opts.userId },
  });

  if (!opts.userId) {
    return { success: true, message: `✅ Cleared Assistant Coach for ${team.emoji} **${team.name}**.` };
  }

  await syncMemberTeamRole(opts.guild || null, opts.userId, team.roleId, cfg?.coachRoleId, true);
  return {
    success: true,
    message: `🤝 <@${opts.userId}> is now **Assistant Coach** for ${team.emoji} **${team.name}** (War Room & Role synced)!`,
  };
}
