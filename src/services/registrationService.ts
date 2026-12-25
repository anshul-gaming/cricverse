import { ChannelType, PermissionFlagsBits, type Guild, type GuildMember, type OverwriteResolvable } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { getLeagueForTeamCode, resolveTeamCode } from '../config/teams.js';
import { ensureSeasonTeams, getOrCreateActiveSeason, getOrCreateGuildConfig } from './seasonService.js';
import type { FranchiseTeam, ManagerApplication } from '../../generated/prisma/client/client.js';

export type CoManagerDuty = 'RETENTIONS' | 'LINEUP' | 'TACTICS' | 'AUCTION';
export type CoManagerPresetKey = 'FULL' | 'AUCTION' | 'TACTICS' | 'LINEUP';

export const ALL_CO_MANAGER_DUTIES: readonly CoManagerDuty[] = ['RETENTIONS', 'LINEUP', 'TACTICS', 'AUCTION'];
export const MAX_CO_MANAGERS_PER_TEAM = 3;

export const DUTY_META: Record<CoManagerDuty, { label: string; shortTag: string; emoji: string }> = {
  RETENTIONS: { label: 'Retentions & Releases', shortTag: 'Retain', emoji: '🔒' },
  LINEUP: { label: 'Playing XI & Captaincy', shortTag: 'Lineup', emoji: '📋' },
  TACTICS: { label: 'Tactics & Live Match', shortTag: 'Tactics', emoji: '🧠' },
  AUCTION: { label: 'Auction & RTM Bidding', shortTag: 'Auction', emoji: '🔨' },
};

export const CO_MANAGER_PRESETS: Record<
  CoManagerPresetKey,
  { label: string; shortTag: string; emoji: string; description: string; duties: CoManagerDuty[]; grantBidder?: boolean }
> = {
  FULL: {
    label: 'Full Co-Manager',
    shortTag: 'Full Ops',
    emoji: '🤝',
    description: 'Retentions, Lineup/XI & Tactics (+ optional Auction Bidder handoff)',
    duties: ['RETENTIONS', 'LINEUP', 'TACTICS', 'AUCTION'],
  },
  AUCTION: {
    label: 'Auction & Retentions Lead',
    shortTag: 'Auction Lead',
    emoji: '🔨',
    description: 'Transfers @Auction Bidder + manages Retentions & RTM',
    duties: ['AUCTION', 'RETENTIONS'],
    grantBidder: true,
  },
  TACTICS: {
    label: 'Tactics & Matchday Coach',
    shortTag: 'Tactics',
    emoji: '🧠',
    description: 'Controls /tactics plans, 2D fields, matchups & live match controls',
    duties: ['TACTICS'],
  },
  LINEUP: {
    label: 'Lineup & Squad Director',
    shortTag: 'Lineup',
    emoji: '📋',
    description: 'Controls Playing XI, batting order, C/VC/WK & Retentions',
    duties: ['LINEUP', 'RETENTIONS'],
  },
};

export interface CoManagerRecord {
  userId: string;
  preset: CoManagerPresetKey | 'CUSTOM';
  roleTitle: string;
  duties: CoManagerDuty[];
  assignedAt: string;
}

const VALID_DUTIES = new Set<string>(ALL_CO_MANAGER_DUTIES);

export function resolveCoManagerPresetKey(input?: string | null): CoManagerPresetKey | null {
  if (!input) return null;
  const k = input.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (['FULL', 'ALL', 'COMANAGER', 'CO_MANAGER', 'ASSISTANT'].includes(k)) return 'FULL';
  if (['AUCTION', 'BID', 'BIDDER', 'RETENTION', 'RETENTIONS'].includes(k)) return 'AUCTION';
  if (['TACTICS', 'TAC', 'COACH', 'MATCH', 'STRATEGY'].includes(k)) return 'TACTICS';
  if (['LINEUP', 'XI', 'SQUAD', 'SELECTOR', 'LINEUP_SELECTOR'].includes(k)) return 'LINEUP';
  return null;
}

function inferRoleTitleAndPreset(duties: CoManagerDuty[]): { preset: CoManagerPresetKey | 'CUSTOM'; roleTitle: string } {
  const set = new Set(duties);
  for (const key of ['FULL', 'AUCTION', 'TACTICS', 'LINEUP'] as CoManagerPresetKey[]) {
    const presetDuties = CO_MANAGER_PRESETS[key].duties;
    if (presetDuties.length === set.size && presetDuties.every((d) => set.has(d))) {
      return { preset: key, roleTitle: CO_MANAGER_PRESETS[key].label };
    }
  }
  if (duties.length === 0) return { preset: 'CUSTOM', roleTitle: 'War Room Advisor (View Only)' };
  return {
    preset: 'CUSTOM',
    roleTitle: duties.map((d) => DUTY_META[d].shortTag).join(' + '),
  };
}

export function parseCoManagers(team: {
  coManagersJson?: string | null;
  assistantId?: string | null;
  managerId?: string | null;
}): CoManagerRecord[] {
  const out: CoManagerRecord[] = [];
  const seen = new Set<string>();
  try {
    const parsed = team.coManagersJson ? (JSON.parse(team.coManagersJson) as unknown[]) : [];
    if (Array.isArray(parsed)) {
      for (const raw of parsed) {
        if (!raw || typeof raw !== 'object') continue;
        const rec = raw as Record<string, unknown>;
        const userId = typeof rec.userId === 'string' ? rec.userId.trim() : '';
        if (!userId || userId === team.managerId || seen.has(userId)) continue;
        const duties = Array.isArray(rec.duties)
          ? Array.from(new Set(rec.duties.filter((d): d is CoManagerDuty => typeof d === 'string' && VALID_DUTIES.has(d))))
          : [...ALL_CO_MANAGER_DUTIES];
        const inferred = inferRoleTitleAndPreset(duties);
        const roleTitle =
          typeof rec.roleTitle === 'string' && rec.roleTitle.trim().length > 0
            ? rec.roleTitle.trim()
            : inferred.roleTitle;
        const preset =
          typeof rec.preset === 'string' && (rec.preset in CO_MANAGER_PRESETS || rec.preset === 'CUSTOM')
            ? (rec.preset as CoManagerPresetKey | 'CUSTOM')
            : inferred.preset;
        seen.add(userId);
        out.push({
          userId,
          preset,
          roleTitle,
          duties,
          assignedAt: typeof rec.assignedAt === 'string' ? rec.assignedAt : new Date().toISOString(),
        });
      }
    }
  } catch {
    // ignore malformed coManagersJson and fall back to assistantId
  }

  if (team.assistantId && team.assistantId !== team.managerId && !seen.has(team.assistantId)) {
    out.unshift({
      userId: team.assistantId,
      preset: 'FULL',
      roleTitle: CO_MANAGER_PRESETS.FULL.label,
      duties: [...CO_MANAGER_PRESETS.FULL.duties],
      assignedAt: new Date().toISOString(),
    });
  }
  return out;
}

export function isUserTeamStaff(
  team: { managerId?: string | null; assistantId?: string | null; coManagersJson?: string | null; roleId?: string | null },
  userId: string,
  memberRoleIds: string[] = []
): boolean {
  if (team.managerId === userId) return true;
  if (team.assistantId === userId) return true;
  if (parseCoManagers(team).some((c) => c.userId === userId)) return true;
  if (team.roleId && memberRoleIds.includes(team.roleId)) return true;
  return false;
}

export function hasTeamDuty(
  team: {
    code: string;
    name: string;
    managerId?: string | null;
    assistantId?: string | null;
    coManagersJson?: string | null;
    roleId?: string | null;
    advisorAccessAllowed?: boolean;
  },
  userId: string,
  duty?: CoManagerDuty,
  opts?: { isAdmin?: boolean; memberRoleIds?: string[]; isAdvisor?: boolean }
): { allowed: boolean; roleLabel: string; coManager: CoManagerRecord | null; error?: string } {
  if (opts?.isAdmin) {
    return { allowed: true, roleLabel: 'Commissioner / Admin', coManager: null };
  }
  if (team.managerId === userId) {
    return { allowed: true, roleLabel: 'Head Manager', coManager: null };
  }

  if (opts?.isAdvisor) {
    const allowedDuty = duty === 'LINEUP' || duty === 'TACTICS';
    if (team.advisorAccessAllowed && allowedDuty) {
      return { allowed: true, roleLabel: '🎓 League Advisor (Permitted)', coManager: null };
    }
    if (!allowedDuty && duty) {
      return {
        allowed: false,
        roleLabel: '🎓 League Advisor',
        coManager: null,
        error: `🔒 **Advisor Scope Limit (${team.code}):** Even with tactical permission enabled, Advisors can only sort out **Lineup / Batting Order / Tactics** — not Retentions or Auction Bidding.`,
      };
    }
    return {
      allowed: false,
      roleLabel: '🎓 League Advisor (View Only)',
      coManager: null,
      error:
        `🔒 **Advisor Tactical Permission is OFF for ${team.code}!**\n` +
        `Ask Head Manager${team.managerId ? ` (<@${team.managerId}>)` : ''} or the Owner to grant permission via \`/comanager advisor enabled:True\` (or click **🎓 Advisor Edit** inside \`/comanager panel\`).`,
    };
  }

  const coManagers = parseCoManagers(team);
  const cm = coManagers.find((c) => c.userId === userId) || null;
  if (cm) {
    if (!duty || cm.duties.includes(duty)) {
      return { allowed: true, roleLabel: cm.roleTitle, coManager: cm };
    }
    const assignedText = cm.duties.length > 0 ? cm.duties.map((d) => DUTY_META[d].label).join(', ') : 'View Only';
    return {
      allowed: false,
      roleLabel: cm.roleTitle,
      coManager: cm,
      error:
        `🔒 **Work Distribution Limit (${team.code}):** You are **${cm.roleTitle}** (assigned: \`${assignedText}\`).\n` +
        `Only the Head Manager${team.managerId ? ` (<@${team.managerId}>)` : ''} or a Co-Manager assigned **${DUTY_META[duty].emoji} ${DUTY_META[duty].label}** can use this action *(grant via \`/comanager panel\`)*!`,
    };
  }

  const hasTeamRole = Boolean(team.roleId && opts?.memberRoleIds?.includes(team.roleId));
  if (hasTeamRole) {
    // Allow legacy manually-roled team access only when no explicit Head Manager restriction overrides it
    if (!duty || !team.managerId) {
      return { allowed: true, roleLabel: 'Franchise Staff', coManager: null };
    }
  }

  return {
    allowed: false,
    roleLabel: 'None',
    coManager: null,
    error: `🔒 **Top Secret!** Only **${team.name}**'s Head Manager or authorized Co-Managers can perform this action.`,
  };
}

export function formatTeamStaffInline(team: {
  assistantId?: string | null;
  coManagersJson?: string | null;
  managerId?: string | null;
}): string {
  const cms = parseCoManagers(team);
  if (cms.length === 0) return '';
  return cms
    .map((c) => {
      const short = c.duties.length === ALL_CO_MANAGER_DUTIES.length
        ? 'Full'
        : c.duties.length === 0
        ? 'View'
        : c.duties.map((d) => DUTY_META[d].shortTag).join('/');
      return `<@${c.userId}> [${short}]`;
    })
    .join(', ');
}

export function getEffectiveBidderId(team: {
  activeBidderId?: string | null;
  managerId?: string | null;
  assistantId?: string | null;
  coManagersJson?: string | null;
}): string | null {
  return team.activeBidderId || team.managerId || parseCoManagers(team)[0]?.userId || team.assistantId || null;
}

/**
 * LeagueMaster-style strict 1-bidder-per-team authority lookup for auction bidding & RTM.
 */
export async function resolveAuthorizedAuctionBidder(
  seasonId: string,
  userId: string,
  guild?: Guild | null
): Promise<{
  authorized: boolean;
  team?: FranchiseTeam;
  activeBidderId?: string | null;
  error?: string;
}> {
  const seasonTeams = await prisma.franchiseTeam.findMany({ where: { seasonId } });
  const associated = seasonTeams.find(
    (t) =>
      t.activeBidderId === userId ||
      t.managerId === userId ||
      t.assistantId === userId ||
      parseCoManagers(t).some((c) => c.userId === userId)
  );

  if (!associated) {
    return {
      authorized: false,
      error: '❌ Only designated **Franchise Bidders** (`@🔨 Auction Bidder`) can bid in the auction!',
    };
  }

  if (guild && (await isUserAdvisorInGuild(guild, associated.guildId, userId))) {
    return {
      authorized: false,
      relatedTeam: associated,
      error: '❌ Users with the **🎓 Advisor** role cannot bid or hold a team!',
    } as any;
  }

  const activeBidderId = getEffectiveBidderId(associated);
  if (activeBidderId !== userId) {
    const err =
      userId === associated.managerId
        ? `❌ You delegated **${associated.code}**'s bidding authority to <@${activeBidderId}>. Run \`/comanager\` or \`/auction bidder manager\` to take it back.`
        : `❌ Only **${associated.code}**'s active bidder (<@${activeBidderId}>) holds bidding authority! Ask your Manager (<@${associated.managerId}>) to grant **Auction Bidder** in \`/comanager\`.`;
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

export async function ensureAdvisorRole(guild: Guild, guildId: string): Promise<string | null> {
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId } });
  await guild.roles.fetch().catch(() => null);
  let role = cfg?.advisorRoleId ? guild.roles.cache.get(cfg.advisorRoleId) : undefined;
  if (!role) {
    role = guild.roles.cache.find((r) => {
      const low = r.name.toLowerCase();
      return low === '🎓 advisor' || low === 'advisor' || low.includes('advisor');
    });
  }
  if (!role) {
    role =
      (await guild.roles
        .create({
          name: '🎓 Advisor',
          color: '#14B8A6',
          hoist: true,
          mentionable: true,
          reason: 'CricVerse League Advisor Role (War Room visibility to help managers, cannot claim teams)',
        })
        .catch(() => null)) ?? undefined;
  }
  if (role && cfg?.advisorRoleId !== role.id) {
    await prisma.guildConfig
      .update({
        where: { guildId },
        data: { advisorRoleId: role.id },
      })
      .catch(() => {});
  }
  return role?.id || null;
}

export function isMemberAdvisor(
  member: GuildMember | { roles?: any } | null | undefined,
  advisorRoleId?: string | null
): boolean {
  if (!member || !('roles' in member) || !member.roles) return false;
  const cache = 'cache' in member.roles ? member.roles.cache : null;
  if (cache) {
    if (advisorRoleId && cache.has(advisorRoleId)) return true;
    for (const r of cache.values()) {
      if (typeof r?.name === 'string' && r.name.toLowerCase().includes('advisor')) return true;
    }
    return false;
  }
  if (Array.isArray(member.roles) && advisorRoleId) {
    return member.roles.includes(advisorRoleId);
  }
  return false;
}

export async function isUserAdvisorInGuild(
  guild: Guild | null | undefined,
  guildId: string,
  userId: string
): Promise<boolean> {
  if (!guild) return false;
  const [cfg, cachedMember] = await Promise.all([
    getOrCreateGuildConfig(guildId).catch(() => null),
    Promise.resolve(guild.members?.cache?.get?.(userId)),
  ]);
  const member = cachedMember ?? (guild.members?.fetch ? await guild.members.fetch(userId).catch(() => null) : null);
  return isMemberAdvisor(member, cfg?.advisorRoleId);
}

export async function syncAdvisorChannelPermissions(
  guild: Guild,
  guildId: string,
  seasonId?: string
): Promise<{ advisorRoleId: string | null; updatedChannels: number }> {
  const advisorRoleId = await ensureAdvisorRole(guild, guildId);
  if (!advisorRoleId) return { advisorRoleId: null, updatedChannels: 0 };

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId } });
  const teams = seasonId
    ? await prisma.franchiseTeam.findMany({ where: { seasonId } })
    : [];
  const teamOfficeIds = new Set(teams.map((t) => t.officeChannelId).filter((id): id is string => Boolean(id)));

  await guild.channels.fetch().catch(() => null);
  let updatedChannels = 0;

  for (const ch of guild.channels.cache.values()) {
    if (ch.type !== ChannelType.GuildText || !('permissionOverwrites' in ch)) continue;
    const norm = ch.name.toLowerCase().replace(/[^a-z0-9-]+/g, '');
    const isWarRoom = teamOfficeIds.has(ch.id) || norm.endsWith('war-room');
    const isCoachesLounge = norm.includes('coaches-lounge');
    const isAuctionHall = (cfg?.auctionChannelId && ch.id === cfg.auctionChannelId) || norm.includes('auction-hall');

    if (isWarRoom || isCoachesLounge) {
      await ch.permissionOverwrites
        .edit(advisorRoleId, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
          EmbedLinks: true,
          AttachFiles: true,
          UseApplicationCommands: true,
        })
        .then(() => {
          updatedChannels++;
        })
        .catch(() => {});
    } else if (isAuctionHall) {
      await ch.permissionOverwrites
        .edit(advisorRoleId, {
          ViewChannel: true,
          ReadMessageHistory: true,
          SendMessages: false,
          UseApplicationCommands: false,
        })
        .then(() => {
          updatedChannels++;
        })
        .catch(() => {});
    }
  }

  return { advisorRoleId, updatedChannels };
}

export async function toggleGuildAdvisorRole(opts: {
  guild: Guild;
  guildId: string;
  seasonId: string;
  targetUserId: string;
  targetIsBot?: boolean;
  mode?: 'toggle' | 'add' | 'remove';
}): Promise<{ success: boolean; message: string }> {
  if (opts.targetIsBot) {
    return { success: false, message: '❌ Bots cannot be assigned the **🎓 Advisor** role.' };
  }

  const advisorRoleId = await ensureAdvisorRole(opts.guild, opts.guildId);
  if (!advisorRoleId) {
    return { success: false, message: '❌ Failed to create/find the **🎓 Advisor** role (check Manage Roles permission).' };
  }

  const member = await opts.guild.members.fetch(opts.targetUserId).catch(() => null);
  if (!member) {
    return { success: false, message: `❌ Could not find user <@${opts.targetUserId}> in this server.` };
  }

  const currentlyAdvisor = isMemberAdvisor(member, advisorRoleId);
  const mode = opts.mode || 'toggle';
  const shouldRemove = mode === 'remove' || (mode === 'toggle' && currentlyAdvisor);

  if (shouldRemove) {
    if (!currentlyAdvisor) {
      return { success: false, message: `ℹ️ <@${opts.targetUserId}> does not have the **🎓 Advisor** role.` };
    }
    for (const r of member.roles.cache.values()) {
      if (r.id === advisorRoleId || r.name.toLowerCase().includes('advisor')) {
        await member.roles.remove(r.id).catch(() => {});
      }
    }
    return {
      success: true,
      message: `✅ Removed **🎓 Advisor** from <@${opts.targetUserId}>. They may now apply for or join a franchise.`,
    };
  }

  const existingTeam = await resolveUserTeam(opts.seasonId, opts.targetUserId);
  if (existingTeam) {
    return {
      success: false,
      message:
        `❌ <@${opts.targetUserId}> currently holds a team role on ${existingTeam.emoji} **${existingTeam.name}**!\n` +
        `Remove them first (\`/admin sack ${existingTeam.code}\` or \`/comanager remove\`) because **🎓 Advisors** can see all War Rooms and cannot hold a team.`,
    };
  }

  await member.roles.add(advisorRoleId);
  const syncRes = await syncAdvisorChannelPermissions(opts.guild, opts.guildId, opts.seasonId);
  return {
    success: true,
    message:
      `🎓 <@${opts.targetUserId}> is now a league **<@&${advisorRoleId}>**!\n` +
      `• **Permissions Synced:** Can view & advise in **${syncRes.updatedChannels} rooms** (all War Rooms, Coaches Lounge & Auction Hall)\n` +
      `• **Team Restriction:** Blocked from taking, managing, or bidding for any franchise *(can edit Lineup/Tactics ONLY on franchises whose Manager or Owner turns Advisor Edit ON)*!`,
  };
}

export async function ensureAuctioneerRole(guild: Guild, guildId: string): Promise<string | null> {
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId } });
  await guild.roles.fetch().catch(() => null);
  let role = cfg?.auctioneerRoleId ? guild.roles.cache.get(cfg.auctioneerRoleId) : undefined;
  if (!role) {
    role = guild.roles.cache.find((r) => {
      const norm = r.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      return norm === 'auctioneer' || norm.includes('auctioneer');
    });
  }
  if (!role) {
    role =
      (await guild.roles
        .create({
          name: '🔨 Auctioneer',
          color: '#EAB308',
          hoist: true,
          mentionable: true,
          reason: 'CricVerse Auctioneer Role (run live auctions & assign Managers/Co-Managers when Owner is away)',
        })
        .catch(() => null)) ?? undefined;
  }
  if (role && cfg?.auctioneerRoleId !== role.id) {
    await prisma.guildConfig
      .update({
        where: { guildId },
        data: { auctioneerRoleId: role.id },
      })
      .catch(() => {});
  }
  return role?.id || null;
}

export async function toggleGuildAuctioneerRole(opts: {
  guild: Guild;
  guildId: string;
  targetUserId: string;
  targetIsBot?: boolean;
  mode?: 'toggle' | 'add' | 'remove';
}): Promise<{ success: boolean; message: string }> {
  if (opts.targetIsBot) {
    return { success: false, message: '❌ Bots cannot be granted **🔨 Auctioneer**.' };
  }
  const auctioneerRoleId = await ensureAuctioneerRole(opts.guild, opts.guildId);
  if (!auctioneerRoleId) {
    return { success: false, message: '❌ Failed to create/find **🔨 Auctioneer** role (check Manage Roles permission).' };
  }
  const member = await opts.guild.members.fetch(opts.targetUserId).catch(() => null);
  if (!member) {
    return { success: false, message: `❌ Could not find <@${opts.targetUserId}> in this server.` };
  }

  const hasRole = member.roles.cache.has(auctioneerRoleId);
  const mode = opts.mode || 'toggle';
  const shouldRemove = mode === 'remove' || (mode === 'toggle' && hasRole);

  if (shouldRemove) {
    if (!hasRole) {
      return { success: false, message: `ℹ️ <@${opts.targetUserId}> does not have <@&${auctioneerRoleId}>.` };
    }
    await member.roles.remove(auctioneerRoleId).catch(() => {});
    return { success: true, message: `✅ Removed <@&${auctioneerRoleId}> from <@${opts.targetUserId}>.` };
  }

  await member.roles.add(auctioneerRoleId);
  await applyAuctionRoomPermissions(opts.guild, opts.guildId, 'spectate').catch(() => {});
  return {
    success: true,
    message:
      `🔨 <@${opts.targetUserId}> now holds <@&${auctioneerRoleId}>!\n` +
      `• Can run **Live Auctions** (\`/auction start|stop|pause|continue|player|sold|unsold\`, pool gates & \`-call\`)\n` +
      `• Can approve/assign **Managers & Co-Managers** (\`/admin assign|sack|assistant\`, \`/comanager\`) while you're away!`,
  };
}

export async function bindAuctioneerRole(opts: {
  guildId: string;
  roleId: string;
  roleName: string;
}): Promise<{ success: boolean; message: string }> {
  await prisma.guildConfig.upsert({
    where: { guildId: opts.guildId },
    update: { auctioneerRoleId: opts.roleId },
    create: { guildId: opts.guildId, auctioneerRoleId: opts.roleId },
  });
  return {
    success: true,
    message: `🔨 Bound <@&${opts.roleId}> (**${opts.roleName}**) as the **Auctioneer** role!`,
  };
}

export async function setTeamAdvisorAccess(opts: {
  seasonId: string;
  actorId: string;
  isAdmin: boolean;
  teamInput?: string;
  channelId?: string;
  enabled?: boolean;
}): Promise<{ success: boolean; message: string; team?: FranchiseTeam }> {
  let team: FranchiseTeam | null = null;
  if (opts.teamInput) {
    const code = resolveTeamCode(opts.teamInput);
    if (!code) return { success: false, message: `❌ Unknown franchise \`${opts.teamInput}\`.` };
    team = await prisma.franchiseTeam.findUnique({
      where: { seasonId_code: { seasonId: opts.seasonId, code } },
    });
  } else if (opts.channelId) {
    team = await prisma.franchiseTeam.findFirst({
      where: { seasonId: opts.seasonId, officeChannelId: opts.channelId },
    });
  }
  if (!team) {
    team = await prisma.franchiseTeam.findFirst({
      where: { seasonId: opts.seasonId, managerId: opts.actorId },
    });
  }
  if (!team) {
    return {
      success: false,
      message: '❌ Run this inside a franchise War Room or pass a team (`team:KTK`).',
    };
  }

  if (!opts.isAdmin && team.managerId !== opts.actorId) {
    return {
      success: false,
      message: `🔒 Only ${team.emoji} **${team.name}**'s Head Manager (${team.managerId ? `<@${team.managerId}>` : 'TBD'}) or the **Owner / Head Admin** can toggle Advisor Lineup & Tactics access!`,
    };
  }

  const nextVal = opts.enabled ?? !team.advisorAccessAllowed;
  const updated = await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { advisorAccessAllowed: nextVal },
  });

  return {
    success: true,
    team: updated,
    message: nextVal
      ? `🎓 **Advisor Editing UNLOCKED for ${updated.emoji} ${updated.name}!**\n• \`@🎓 Advisor\` members can now configure **Playing XI, Batting Order, Impact Subs, Tactics & Analyzer** inside your War Room until switched OFF.`
      : `🔒 **Advisor Editing LOCKED for ${updated.emoji} ${updated.name}!**\n• Advisors remain view-only again; only your Head Manager & authorized Co-Managers can edit XI/Tactics.`,
  };
}

export async function ensureFriendlyHostRole(guild: Guild, guildId: string): Promise<string | null> {
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId } });
  await guild.roles.fetch().catch(() => null);
  let role = cfg?.friendlyRoleId ? guild.roles.cache.get(cfg.friendlyRoleId) : undefined;
  if (!role) {
    role = guild.roles.cache.find((r) => {
      const norm = r.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      return norm === 'friendly host' || norm === 'friendlyhost' || norm.includes('friendly host');
    });
  }
  if (!role) {
    role =
      (await guild.roles
        .create({
          name: '🤝 Friendly Host',
          color: '#22C55E',
          hoist: false,
          mentionable: false,
          reason: 'CricVerse Friendly Host Role (can simulate fast friendly matches without Head Admin)',
        })
        .catch(() => null)) ?? undefined;
  }
  if (role && cfg?.friendlyRoleId !== role.id) {
    await prisma.guildConfig
      .update({
        where: { guildId },
        data: { friendlyRoleId: role.id },
      })
      .catch(() => {});
  }
  return role?.id || null;
}

export async function toggleGuildFriendlyHostRole(opts: {
  guild: Guild;
  guildId: string;
  targetUserId: string;
  targetIsBot?: boolean;
  mode?: 'toggle' | 'add' | 'remove';
}): Promise<{ success: boolean; message: string }> {
  if (opts.targetIsBot) {
    return { success: false, message: '❌ Bots cannot be granted **🤝 Friendly Host**.' };
  }
  const friendlyRoleId = await ensureFriendlyHostRole(opts.guild, opts.guildId);
  if (!friendlyRoleId) {
    return { success: false, message: '❌ Failed to create/find **🤝 Friendly Host** role (check Manage Roles permission).' };
  }
  const member = await opts.guild.members.fetch(opts.targetUserId).catch(() => null);
  if (!member) {
    return { success: false, message: `❌ Could not find <@${opts.targetUserId}> in this server.` };
  }

  const hasRole = member.roles.cache.has(friendlyRoleId);
  const mode = opts.mode || 'toggle';
  const shouldRemove = mode === 'remove' || (mode === 'toggle' && hasRole);

  if (shouldRemove) {
    if (!hasRole) {
      return { success: false, message: `ℹ️ <@${opts.targetUserId}> does not have <@&${friendlyRoleId}>.` };
    }
    await member.roles.remove(friendlyRoleId).catch(() => {});
    return {
      success: true,
      message: `✅ Removed <@&${friendlyRoleId}> from <@${opts.targetUserId}>.`,
    };
  }

  await member.roles.add(friendlyRoleId);
  return {
    success: true,
    message:
      `🤝 <@${opts.targetUserId}> now holds <@&${friendlyRoleId}>!\n` +
      `• They can host **Fast-Sim Friendly** matches (\`-friendly <team1> <team2>\` / \`/match friendly\`) without needing Head Admin!`,
  };
}

export async function bindFriendlyHostRole(opts: {
  guildId: string;
  roleId: string;
  roleName: string;
}): Promise<{ success: boolean; message: string }> {
  await prisma.guildConfig.upsert({
    where: { guildId: opts.guildId },
    update: { friendlyRoleId: opts.roleId },
    create: { guildId: opts.guildId, friendlyRoleId: opts.roleId },
  });
  return {
    success: true,
    message: `🤝 Bound <@&${opts.roleId}> (**${opts.roleName}**) as the **Friendly Host** role! Anyone with that role can now host Fast-Sim Friendlies.`,
  };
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
  mode: 'spectate' | 'private' | 'unlock' = 'spectate',
  channelIdOverride?: string | null
): Promise<{ ok: boolean; channelId?: string; bidderRoleId?: string | null }> {
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId } });
  const chId = channelIdOverride || cfg?.auctionChannelId;
  if (!chId) return { ok: false };

  const chan = await guild.channels.fetch(chId).catch(() => null);
  if (!chan || !('permissionOverwrites' in chan) || chan.type === ChannelType.GuildCategory) {
    return { ok: false, channelId: chId };
  }

  const bidderRoleId = await ensureAuctionBidderRole(guild, guildId);
  const advisorRoleId = await ensureAdvisorRole(guild, guildId);
  const auctioneerRoleId = cfg?.auctioneerRoleId || (await ensureAuctioneerRole(guild, guildId).catch(() => null));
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
        ? {
            id: guild.roles.everyone.id,
            deny: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.UseApplicationCommands,
            ],
          }
        : {
            id: guild.roles.everyone.id,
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
              deny: [PermissionFlagsBits.UseApplicationCommands],
            },
          ]
        : []),
      ...(advisorRoleId
        ? [
            {
              id: advisorRoleId,
              allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
              deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.UseApplicationCommands],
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
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.ReadMessageHistory,
        ],
        deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.UseApplicationCommands],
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
    for (const cm of parseCoManagers(t)) {
      if (cm.userId !== active) inactiveIds.add(cm.userId);
    }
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
    team = await resolveUserTeam(opts.seasonId, opts.requesterId);
  }

  if (!team) {
    return { success: false, message: '❌ Only a Franchise Manager or Admin can manage Auction Bidder authority.' };
  }

  const coManagers = parseCoManagers(team);
  const currentBidder = getEffectiveBidderId(team);
  if (!opts.targetArg) {
    const coList = coManagers.length > 0 ? coManagers.map((c) => `<@${c.userId}> (${c.roleTitle})`).join(', ') : '`Unassigned`';
    return {
      success: true,
      message:
        `🔨 **Auction Bidder Authority — ${team.emoji} ${team.name}**\n` +
        `• **Head Manager:** ${team.managerId ? `<@${team.managerId}>` : '`Unassigned`'}\n` +
        `• **Co-Managers:** ${coList}\n` +
        `• **Active Bidder (\`@🔨 Auction Bidder\`):** ${currentBidder ? `<@${currentBidder}>` : '`None`'}\n` +
        `*Switch anytime: \`/auction bidder manager\`, \`/auction bidder assistant\`, \`/auction bidder @user\`, or \`/comanager panel\`*`,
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
  } else if (['assistant', 'asst', 'vc', 'vicecaptain', 'comanager', 'co-manager'].includes(arg)) {
    const auctionCo =
      coManagers.find((c) => c.duties.includes('AUCTION')) || coManagers[0];
    if (!auctionCo) {
      return {
        success: false,
        message: `❌ ${team.code} has no Co-Manager assigned yet! Appoint one anytime via \`/comanager assign @user\` (or \`/comanager panel\`).`,
      };
    }
    nextBidderId = auctionCo.userId;
    nextRoleLabel = auctionCo.roleTitle;
  } else {
    const cleanId = arg.replace(/[<@!>]/g, '');
    const matchedCo = coManagers.find((c) => c.userId === cleanId);
    if (cleanId && (cleanId === team.managerId || matchedCo || opts.isAdmin)) {
      nextBidderId = cleanId;
      nextRoleLabel = matchedCo ? matchedCo.roleTitle : cleanId === team.managerId ? 'Franchise Manager' : 'Designated Bidder';
    } else {
      return {
        success: false,
        message: '❌ Specify `manager`, `assistant`, or `@user` (must be one of your Co-Managers).',
      };
    }
  }

  // Ensure the targeted Co-Manager has AUCTION duty enabled in coManagersJson
  const updatedCoManagers = coManagers.map((c) => {
    if (c.userId !== nextBidderId || c.duties.includes('AUCTION')) return c;
    const nextDuties: CoManagerDuty[] = [...c.duties, 'AUCTION'];
    const inferred = inferRoleTitleAndPreset(nextDuties);
    return { ...c, duties: nextDuties, preset: inferred.preset, roleTitle: inferred.roleTitle };
  });

  if (currentBidder && currentBidder !== nextBidderId) {
    await syncMemberBidderRole(opts.guild, opts.guildId, currentBidder, false);
  }
  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      activeBidderId: nextBidderId,
      coManagersJson: JSON.stringify(updatedCoManagers),
    },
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
  const allTeams = await prisma.franchiseTeam.findMany({
    where: { seasonId },
    orderBy: { code: 'asc' },
  });
  const byDirect =
    allTeams.find(
      (t) =>
        t.managerId === userId ||
        t.assistantId === userId ||
        parseCoManagers(t).some((c) => c.userId === userId)
    ) || null;
  if (byDirect) return byDirect;

  if (memberRoleIds.length > 0) {
    return allTeams.find((t) => Boolean(t.roleId && memberRoleIds.includes(t.roleId))) || null;
  }
  return null;
}

async function doesUserStaffOtherTeam(seasonId: string, userId: string, excludeTeamId: string): Promise<boolean> {
  const allTeams = await prisma.franchiseTeam.findMany({ where: { seasonId } });
  return allTeams.some(
    (t) =>
      t.id !== excludeTeamId &&
      (t.managerId === userId || t.assistantId === userId || parseCoManagers(t).some((c) => c.userId === userId))
  );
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
      message: `❌ Unknown franchise \`${opts.teamInput}\`. Check the currently open franchises in \`#franchise-registration\` or \`/league list\`!`,
    };
  }

  const { config } = await getOrCreateActiveSeason(opts.guildId);
  if (!config.registrationOpen) {
    return { success: false, message: '🔒 Manager registrations are currently closed.' };
  }

  const teamLeague = getLeagueForTeamCode(teamCode);
  let targetSeason = await prisma.leagueSeason.findFirst({
    where: { guildId: opts.guildId, leagueCode: teamLeague.code },
    orderBy: [{ seasonNumber: 'desc' }, { createdAt: 'desc' }],
  });
  if (!targetSeason) {
    return {
      success: false,
      message: `🔒 **${teamLeague.emoji} ${teamLeague.name}** is currently locked! Fill the active open league first and **${teamLeague.shortName}** will unlock automatically!`,
    };
  }
  const season = targetSeason;
  const teams = await ensureSeasonTeams(season.id, opts.guildId, season.totalPurseLakhs, teamLeague.code);

  if (await isUserAdvisorInGuild(opts.guild, opts.guildId, opts.userId)) {
    return {
      success: false,
      message:
        '🎓 You hold the **Advisor** role and can see every team’s private War Room to help managers — Advisors cannot apply for or take a team!',
    };
  }

  const alreadyManages = teams.find((t) => t.managerId === opts.userId);
  if (alreadyManages) {
    return {
      success: false,
      message: `❌ You already manage ${alreadyManages.emoji} **${alreadyManages.name}**!`,
    };
  }
  const alreadyCoManages = teams.find(
    (t) => t.assistantId === opts.userId || parseCoManagers(t).some((c) => c.userId === opts.userId)
  );
  if (alreadyCoManages) {
    return {
      success: false,
      message: `❌ You are already a Co-Manager for ${alreadyCoManages.emoji} **${alreadyCoManages.name}**! Run \`/comanager leave\` first before applying to manage another franchise.`,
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

    const { checkAndAutoUnlockNextLeague, syncRegistrationBoardForGuild } = await import('./leagueUnlockService.js');
    const unlocked = await checkAndAutoUnlockNextLeague({
      guildId: opts.guildId,
      guild: opts.guild || null,
      client: opts.guild?.client || null,
      announce: true,
    }).catch(() => ({ unlocked: false as const }));
    if (opts.guild && !unlocked.unlocked) {
      await syncRegistrationBoardForGuild(opts.guild, opts.guildId).catch(() => {});
    }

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

  if (await isUserAdvisorInGuild(guild, app.guildId, app.userId)) {
    return {
      success: false,
      message: `❌ <@${app.userId}> holds the **🎓 Advisor** role (full War Room access) and cannot take a franchise! Remove their Advisor role first.`,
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

  const { checkAndAutoUnlockNextLeague, syncRegistrationBoardForGuild } = await import('./leagueUnlockService.js');
  const unlocked = await checkAndAutoUnlockNextLeague({
    guildId: app.guildId,
    guild: guild || null,
    client: guild?.client || null,
    announce: true,
  }).catch(() => ({ unlocked: false as const }));
  if (guild && !unlocked.unlocked) {
    await syncRegistrationBoardForGuild(guild, app.guildId).catch(() => {});
  }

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

  if (await isUserAdvisorInGuild(opts.guild, opts.guildId, opts.userId)) {
    return {
      success: false,
      message: `❌ <@${opts.userId}> holds the **🎓 Advisor** role (full War Room access) and cannot take a team! Remove their Advisor role first via \`/admin advisor\`.`,
    };
  }

  const previousTeam = await prisma.franchiseTeam.findFirst({
    where: { seasonId: opts.seasonId, managerId: opts.userId },
  });
  if (previousTeam && previousTeam.id !== team.id) {
    await prisma.franchiseTeam.update({
      where: { id: previousTeam.id },
      data: { managerId: null },
    });
  }

  // If this user was listed in coManagers/assistantId on this or another team, clean it cleanly
  const allSeasonTeams = await prisma.franchiseTeam.findMany({ where: { seasonId: opts.seasonId } });
  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } });
  for (const st of allSeasonTeams) {
    const existingCms = parseCoManagers(st);
    if (st.assistantId === opts.userId || existingCms.some((c) => c.userId === opts.userId)) {
      const pruned = existingCms.filter((c) => c.userId !== opts.userId);
      await prisma.franchiseTeam.update({
        where: { id: st.id },
        data: {
          coManagersJson: JSON.stringify(pruned),
          assistantId: pruned[0]?.userId ?? null,
        },
      });
      if (st.id !== team.id) {
        await syncMemberTeamRole(opts.guild || null, opts.userId, st.roleId, null, false);
      }
    }
  }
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

  const { checkAndAutoUnlockNextLeague, syncRegistrationBoardForGuild } = await import('./leagueUnlockService.js');
  const unlocked = await checkAndAutoUnlockNextLeague({
    guildId: opts.guildId,
    guild: opts.guild || null,
    client: opts.guild?.client || null,
    announce: true,
  }).catch(() => ({ unlocked: false as const }));
  if (opts.guild && !unlocked.unlocked) {
    await syncRegistrationBoardForGuild(opts.guild, opts.guildId).catch(() => {});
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

  if (opts.guild) {
    const { syncRegistrationBoardForGuild } = await import('./leagueUnlockService.js');
    await syncRegistrationBoardForGuild(opts.guild, opts.guildId).catch(() => {});
  }

  return {
    success: true,
    message: `🚨 <@${sackedId}> has been relieved from managing ${team.emoji} **${team.name}**. The franchise slot is now open!`,
  };
}

async function resolveTeamForCoManagerMutation(opts: {
  seasonId: string;
  actorId: string;
  isAdmin: boolean;
  teamInput?: string;
  channelId?: string;
}): Promise<{ team: FranchiseTeam | null; error?: string }> {
  if (opts.teamInput && opts.isAdmin) {
    const code = resolveTeamCode(opts.teamInput);
    if (!code) return { team: null, error: `❌ Unknown franchise \`${opts.teamInput}\`.` };
    const t = await prisma.franchiseTeam.findUnique({
      where: { seasonId_code: { seasonId: opts.seasonId, code } },
    });
    return { team: t, error: t ? undefined : '❌ Team not found.' };
  }

  if (opts.channelId && opts.isAdmin) {
    const roomTeam = await prisma.franchiseTeam.findFirst({
      where: { seasonId: opts.seasonId, officeChannelId: opts.channelId },
    });
    if (roomTeam) return { team: roomTeam };
  }

  const managed = await prisma.franchiseTeam.findFirst({
    where: { seasonId: opts.seasonId, managerId: opts.actorId },
  });
  if (managed) return { team: managed };

  const associated = await resolveUserTeam(opts.seasonId, opts.actorId);
  if (associated) {
    return {
      team: null,
      error: `❌ Only ${associated.emoji} **${associated.name}**'s Head Manager${associated.managerId ? ` (<@${associated.managerId}>)` : ''} can appoint, edit, or remove Co-Managers!`,
    };
  }
  return {
    team: null,
    error: '❌ You must be the Head Manager of a franchise (or Admin / Auctioneer) to manage Co-Managers.',
  };
}

export async function assignOrUpdateTeamCoManager(opts: {
  seasonId: string;
  guildId: string;
  guild?: Guild | null;
  actorId: string;
  isAdmin: boolean;
  targetUserId: string;
  targetIsBot?: boolean;
  teamInput?: string;
  channelId?: string;
  preset?: CoManagerPresetKey;
  grantBidder?: boolean;
}): Promise<{ success: boolean; message: string; team?: FranchiseTeam }> {
  const { team, error } = await resolveTeamForCoManagerMutation({
    seasonId: opts.seasonId,
    actorId: opts.actorId,
    isAdmin: opts.isAdmin,
    teamInput: opts.teamInput,
    channelId: opts.channelId,
  });
  if (!team) return { success: false, message: error || '❌ Franchise not found.' };

  if (opts.targetIsBot) {
    return { success: false, message: '❌ Bots cannot be appointed as Co-Managers!' };
  }
  if (opts.targetUserId === team.managerId) {
    return {
      success: false,
      message: `❌ <@${opts.targetUserId}> is already the **Head Manager** of ${team.emoji} **${team.name}**! Pick a teammate or friend to share duties with.`,
    };
  }

  if (await isUserAdvisorInGuild(opts.guild, opts.guildId, opts.targetUserId)) {
    return {
      success: false,
      message: `❌ <@${opts.targetUserId}> holds the **🎓 Advisor** role and can see all War Rooms, so they cannot take or co-manage a team! Remove their Advisor role first.`,
    };
  }

  if (!opts.isAdmin) {
    const rival = await prisma.franchiseTeam.findMany({ where: { seasonId: opts.seasonId } });
    const other = rival.find(
      (t) =>
        t.id !== team.id &&
        (t.managerId === opts.targetUserId ||
          t.assistantId === opts.targetUserId ||
          parseCoManagers(t).some((c) => c.userId === opts.targetUserId))
    );
    if (other) {
      return {
        success: false,
        message: `❌ <@${opts.targetUserId}> already serves on ${other.emoji} **${other.name}**! One person cannot access two franchises' private War Rooms.`,
      };
    }
  }

  const currentList = parseCoManagers(team);
  const existingIdx = currentList.findIndex((c) => c.userId === opts.targetUserId);
  if (existingIdx < 0 && currentList.length >= MAX_CO_MANAGERS_PER_TEAM) {
    return {
      success: false,
      message: `❌ ${team.emoji} **${team.name}** already has the max **${MAX_CO_MANAGERS_PER_TEAM} Co-Managers**! Remove one in \`/comanager panel\` or \`/comanager remove @user\` first.`,
    };
  }

  const presetKey: CoManagerPresetKey = opts.preset || 'FULL';
  const presetDef = CO_MANAGER_PRESETS[presetKey];
  const newEntry: CoManagerRecord = {
    userId: opts.targetUserId,
    preset: presetKey,
    roleTitle: presetDef.label,
    duties: [...presetDef.duties],
    assignedAt: existingIdx >= 0 ? currentList[existingIdx].assignedAt : new Date().toISOString(),
  };

  const nextList = [...currentList];
  if (existingIdx >= 0) nextList[existingIdx] = newEntry;
  else nextList.push(newEntry);

  const prevBidder = getEffectiveBidderId(team);
  const shouldTransferBidder = Boolean(opts.grantBidder ?? presetDef.grantBidder) || (!team.managerId && !team.activeBidderId);
  const nextActiveBidder = shouldTransferBidder ? opts.targetUserId : team.activeBidderId || team.managerId || nextList[0]?.userId || null;

  const updated = await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      coManagersJson: JSON.stringify(nextList),
      assistantId: nextList[0]?.userId ?? null,
      activeBidderId: nextActiveBidder,
    },
  });

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } });
  await syncMemberTeamRole(opts.guild || null, opts.targetUserId, updated.roleId, cfg?.coachRoleId, true);
  if (shouldTransferBidder && nextActiveBidder) {
    if (prevBidder && prevBidder !== nextActiveBidder) {
      await syncMemberBidderRole(opts.guild || null, opts.guildId, prevBidder, false);
    }
    await syncMemberBidderRole(opts.guild || null, opts.guildId, nextActiveBidder, true);
  }

  const dutyTags = newEntry.duties.map((d) => `${DUTY_META[d].emoji} ${DUTY_META[d].label}`).join(' • ');
  return {
    success: true,
    team: updated,
    message:
      `${presetDef.emoji} **Co-Manager ${existingIdx >= 0 ? 'Updated' : 'Appointed'} — ${updated.emoji} ${updated.name}!**\n` +
      `• **Co-Manager:** <@${opts.targetUserId}> (**${presetDef.label}**)\n` +
      `• **Assigned Work:** ${dutyTags}\n` +
      `• **Access Granted:** ${updated.roleId ? `<@&${updated.roleId}>` : 'Franchise Role'}` +
      `${updated.officeChannelId ? ` & <#${updated.officeChannelId}>` : ''}` +
      `${nextActiveBidder === opts.targetUserId ? ` + **\`@🔨 Auction Bidder\`**` : ''}\n` +
      `*Customize duties or hand over Auction Bidding anytime in \`/comanager panel\`!*`,
  };
}

export async function updateCoManagerDuties(opts: {
  seasonId: string;
  guildId: string;
  guild?: Guild | null;
  actorId: string;
  isAdmin: boolean;
  targetUserId: string;
  teamInput?: string;
  channelId?: string;
  preset?: CoManagerPresetKey;
  toggleDuty?: CoManagerDuty;
}): Promise<{ success: boolean; message: string; team?: FranchiseTeam }> {
  const { team, error } = await resolveTeamForCoManagerMutation({
    seasonId: opts.seasonId,
    actorId: opts.actorId,
    isAdmin: opts.isAdmin,
    teamInput: opts.teamInput,
    channelId: opts.channelId,
  });
  if (!team) return { success: false, message: error || '❌ Franchise not found.' };

  const currentList = parseCoManagers(team);
  const idx = currentList.findIndex((c) => c.userId === opts.targetUserId);
  if (idx < 0) {
    return {
      success: false,
      message: `❌ <@${opts.targetUserId}> is not a Co-Manager for ${team.emoji} **${team.name}**. Assign them first via \`/comanager assign\`.`,
    };
  }

  let nextDuties = [...currentList[idx].duties];
  let preset: CoManagerPresetKey | 'CUSTOM' = currentList[idx].preset;
  let roleTitle = currentList[idx].roleTitle;
  let bidderTarget: string | null | undefined = undefined;
  const prevBidder = getEffectiveBidderId(team);

  if (opts.preset) {
    const pDef = CO_MANAGER_PRESETS[opts.preset];
    nextDuties = [...pDef.duties];
    preset = opts.preset;
    roleTitle = pDef.label;
    if (pDef.grantBidder) {
      bidderTarget = opts.targetUserId;
    } else if (prevBidder === opts.targetUserId && team.managerId) {
      // Switching to non-auction specialty cleanly returns bidder to Head Manager unless full
      if (opts.preset !== 'FULL') bidderTarget = team.managerId;
    }
  } else if (opts.toggleDuty) {
    if (opts.toggleDuty === 'AUCTION') {
      if (prevBidder === opts.targetUserId) {
        nextDuties = nextDuties.filter((d) => d !== 'AUCTION');
        bidderTarget = team.managerId || null;
      } else {
        if (!nextDuties.includes('AUCTION')) nextDuties.push('AUCTION');
        bidderTarget = opts.targetUserId;
      }
    } else if (nextDuties.includes(opts.toggleDuty)) {
      nextDuties = nextDuties.filter((d) => d !== opts.toggleDuty);
    } else {
      nextDuties.push(opts.toggleDuty);
    }
    const inferred = inferRoleTitleAndPreset(nextDuties);
    preset = inferred.preset;
    roleTitle = inferred.roleTitle;
  }

  const nextList = [...currentList];
  nextList[idx] = { ...nextList[idx], duties: nextDuties, preset, roleTitle };

  const updated = await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      coManagersJson: JSON.stringify(nextList),
      assistantId: nextList[0]?.userId ?? null,
      ...(bidderTarget !== undefined ? { activeBidderId: bidderTarget } : {}),
    },
  });

  if (bidderTarget !== undefined) {
    if (prevBidder && prevBidder !== bidderTarget) {
      await syncMemberBidderRole(opts.guild || null, opts.guildId, prevBidder, false);
    }
    if (bidderTarget) {
      await syncMemberBidderRole(opts.guild || null, opts.guildId, bidderTarget, true);
    }
  }

  return {
    success: true,
    team: updated,
    message: `✅ Updated <@${opts.targetUserId}> → **${roleTitle}**!`,
  };
}

export async function removeTeamCoManager(opts: {
  seasonId: string;
  guildId: string;
  guild?: Guild | null;
  actorId: string;
  isAdmin: boolean;
  targetUserId: string;
  teamInput?: string;
  channelId?: string;
  selfResign?: boolean;
}): Promise<{ success: boolean; message: string; team?: FranchiseTeam }> {
  let team: FranchiseTeam | null = null;
  if (opts.selfResign) {
    team = await resolveUserTeam(opts.seasonId, opts.actorId);
    if (!team || !parseCoManagers(team).some((c) => c.userId === opts.actorId)) {
      return { success: false, message: '❌ You are not currently serving as a Co-Manager for any team.' };
    }
  } else {
    const resolved = await resolveTeamForCoManagerMutation({
      seasonId: opts.seasonId,
      actorId: opts.actorId,
      isAdmin: opts.isAdmin,
      teamInput: opts.teamInput,
      channelId: opts.channelId,
    });
    if (!resolved.team) return { success: false, message: resolved.error || '❌ Franchise not found.' };
    team = resolved.team;
  }

  const currentList = parseCoManagers(team);
  if (!currentList.some((c) => c.userId === opts.targetUserId)) {
    return {
      success: false,
      message: `❌ <@${opts.targetUserId}> is not a Co-Manager for ${team.emoji} **${team.name}**.`,
    };
  }

  const nextList = currentList.filter((c) => c.userId !== opts.targetUserId);
  const wasBidder = team.activeBidderId === opts.targetUserId;
  const nextActiveBidder = wasBidder ? team.managerId || nextList[0]?.userId || null : team.activeBidderId;

  const updated = await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      coManagersJson: JSON.stringify(nextList),
      assistantId: nextList[0]?.userId ?? null,
      activeBidderId: nextActiveBidder,
    },
  });

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } });
  const stillStaffElsewhere = await doesUserStaffOtherTeam(opts.seasonId, opts.targetUserId, team.id);
  await syncMemberTeamRole(
    opts.guild || null,
    opts.targetUserId,
    updated.roleId,
    stillStaffElsewhere ? null : cfg?.coachRoleId,
    false
  );
  if (wasBidder) {
    await syncMemberBidderRole(opts.guild || null, opts.guildId, opts.targetUserId, false);
    if (nextActiveBidder) {
      await syncMemberBidderRole(opts.guild || null, opts.guildId, nextActiveBidder, true);
    }
  }

  return {
    success: true,
    team: updated,
    message: opts.selfResign
      ? `👋 You stepped down from Co-Manager of ${updated.emoji} **${updated.name}**.`
      : `✅ Removed <@${opts.targetUserId}> as Co-Manager from ${updated.emoji} **${updated.name}** (War Room access revoked${wasBidder && nextActiveBidder ? ` & Bidder authority returned to <@${nextActiveBidder}>` : ''}).`,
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

  if (!opts.userId) {
    const firstCo = parseCoManagers(team)[0];
    if (!firstCo) return { success: true, message: `ℹ️ ${team.emoji} **${team.name}** has no Co-Manager assigned.` };
    return await removeTeamCoManager({
      seasonId: opts.seasonId,
      guildId: opts.guildId,
      guild: opts.guild,
      actorId: team.managerId || firstCo.userId,
      isAdmin: true,
      targetUserId: firstCo.userId,
      teamInput: code,
    });
  }

  return await assignOrUpdateTeamCoManager({
    seasonId: opts.seasonId,
    guildId: opts.guildId,
    guild: opts.guild,
    actorId: team.managerId || opts.userId,
    isAdmin: true,
    targetUserId: opts.userId,
    teamInput: code,
    preset: 'FULL',
  });
}

/**
 * Resolves the server's onboarding verification roles (`Unverified` gate and `✅ Member` unlocked role).
 */
export async function findServerOnboardingRoles(guild: Guild): Promise<{
  unverifiedRole: import('discord.js').Role | null;
  memberRole: import('discord.js').Role | null;
}> {
  await guild.roles.fetch().catch(() => null);
  const unverifiedRole =
    guild.roles.cache.find((r) => r.name.trim().toLowerCase() === 'unverified') || null;
  const memberRole =
    guild.roles.cache.find((r) => {
      const n = r.name.trim().toLowerCase();
      return n === '✅ member' || n === 'member';
    }) || null;
  return { unverifiedRole, memberRole };
}
