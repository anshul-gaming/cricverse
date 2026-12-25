import {
  ChatInputCommandInteraction,
  GuildMember,
  Message,
  PermissionFlagsBits,
  type Guild,
  type Interaction,
  type InteractionReplyOptions,
  type MessagePayload,
} from 'discord.js';
import { BOT_OWNER_ID } from '../config/constants.js';
import { prisma } from '../database/prisma.js';
import { setBoundedMapEntry } from './boundedCache.js';

export type CommandSource = ChatInputCommandInteraction | Message;

const MAX_AUCTION_HALL_CACHE = 50;
const auctionHallIdCache = new Map<string, { channelIds: Set<string>; expiresAt: number }>();

export function invalidateAuctionHallCache(guildId: string, channelId?: string | null): void {
  if (channelId) {
    const cur = auctionHallIdCache.get(guildId);
    const nextIds = new Set(cur?.channelIds || []);
    nextIds.add(channelId);
    setBoundedMapEntry(auctionHallIdCache, guildId, { channelIds: nextIds, expiresAt: Date.now() + 60_000 }, MAX_AUCTION_HALL_CACHE);
  } else {
    auctionHallIdCache.delete(guildId);
  }
}

export function isOwnerUser(guild: Guild | null | undefined, userId: string): boolean {
  if (guild && userId === guild.ownerId) return true;
  if (userId === BOT_OWNER_ID) return true;
  if (process.env.OWNER_ID?.split(',').map((s) => s.trim()).includes(userId)) return true;
  return false;
}

export async function isAuctionHallChannel(
  guildId: string | null | undefined,
  channel: { id: string; name?: string | null } | null | undefined
): Promise<boolean> {
  if (!guildId || !channel) return false;
  if (channel.name) {
    const norm = channel.name.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '');
    if (norm.includes('auction-hall') || norm.endsWith('-auction')) return true;
  }

  const now = Date.now();
  const cached = auctionHallIdCache.get(guildId);
  if (cached && cached.expiresAt > now) {
    return cached.channelIds.has(channel.id);
  }

  const [cfg, seasonChs] = await Promise.all([
    prisma.guildConfig.findUnique({ where: { guildId }, select: { auctionChannelId: true } }).catch(() => null),
    prisma.leagueSeason.findMany({ where: { guildId, auctionChannelId: { not: null } }, select: { auctionChannelId: true } }).catch(() => []),
  ]);
  const ids = new Set<string>();
  if (cfg?.auctionChannelId) ids.add(cfg.auctionChannelId);
  for (const s of seasonChs) {
    if (s.auctionChannelId) ids.add(s.auctionChannelId);
  }
  setBoundedMapEntry(auctionHallIdCache, guildId, { channelIds: ids, expiresAt: now + 60_000 }, MAX_AUCTION_HALL_CACHE);
  return ids.has(channel.id);
}

export function getSourceGuildId(src: Interaction | Message): string | null {
  return src.guildId ?? null;
}

export function getSourceUser(src: Interaction | Message) {
  return src instanceof Message ? src.author : src.user;
}

export function isStaffOrAdmin(src: Interaction | Message, staffRoleId?: string | null): boolean {
  if (!src.guild) return false;
  const user = getSourceUser(src);
  if (isOwnerUser(src.guild, user.id)) return true;

  const member = src.member as any;
  if (!member) return false;
  if (typeof member.permissions?.has === 'function') {
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
    if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  }
  if (staffRoleId) {
    if (typeof member.roles?.cache?.has === 'function' && member.roles.cache.has(staffRoleId)) return true;
    if (Array.isArray(member.roles) && member.roles.includes(staffRoleId)) return true;
  }
  return false;
}

export function isMemberAuctioneer(
  member: GuildMember | { roles?: any } | null | undefined,
  auctioneerRoleId?: string | null
): boolean {
  if (!member || !('roles' in member) || !member.roles) return false;
  const isAuctioneerRoleName = (name?: string | null) => {
    const norm = (name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return norm === 'auctioneer' || norm.includes('auctioneer');
  };
  if (auctioneerRoleId) {
    if (typeof member.roles?.cache?.has === 'function' && member.roles.cache.has(auctioneerRoleId)) return true;
    if (Array.isArray(member.roles) && member.roles.includes(auctioneerRoleId)) return true;
  }
  if (typeof member.roles?.cache?.some === 'function') {
    if (member.roles.cache.some((r: { name?: string }) => isAuctioneerRoleName(r.name))) return true;
  }
  return false;
}

export function isAuctioneerOrAdmin(
  src: Interaction | Message,
  staffRoleId?: string | null,
  auctioneerRoleId?: string | null
): boolean {
  if (isStaffOrAdmin(src, staffRoleId)) return true;
  if (!src.guild) return false;
  return isMemberAuctioneer(src.member as any, auctioneerRoleId);
}

export function isHeadAdminOrOwner(src: Interaction | Message): boolean {
  if (!src.guild) return false;
  const user = getSourceUser(src);
  if (isOwnerUser(src.guild, user.id)) return true;

  const member = src.member as any;
  if (!member) return false;
  if (typeof member.permissions?.has === 'function' && member.permissions.has(PermissionFlagsBits.Administrator)) {
    return true;
  }

  const isHeadAdminRoleName = (name?: string | null) => {
    const norm = (name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return norm.includes('head admin') || norm === 'headadmin';
  };

  if (typeof member.roles?.cache?.some === 'function') {
    if (member.roles.cache.some((r: { name?: string }) => isHeadAdminRoleName(r.name))) return true;
  }
  if (Array.isArray(member.roles)) {
    for (const roleId of member.roles) {
      if (isHeadAdminRoleName(src.guild.roles.cache.get(roleId)?.name)) return true;
    }
  }
  return false;
}

export function isFriendlyHostOrAdmin(
  src: Interaction | Message,
  friendlyRoleId?: string | null
): boolean {
  if (isHeadAdminOrOwner(src)) return true;
  if (!src.guild) return false;
  const member = src.member as any;
  if (!member) return false;

  const isFriendlyRoleName = (name?: string | null) => {
    const norm = (name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return norm.includes('friendly host') || norm === 'friendlyhost' || norm.includes('friendly hoster');
  };

  if (friendlyRoleId) {
    if (typeof member.roles?.cache?.has === 'function' && member.roles.cache.has(friendlyRoleId)) return true;
    if (Array.isArray(member.roles) && member.roles.includes(friendlyRoleId)) return true;
  }
  if (typeof member.roles?.cache?.values === 'function') {
    for (const r of member.roles.cache.values()) {
      if (isFriendlyRoleName((r as { name?: string })?.name)) return true;
    }
  }
  if (Array.isArray(member.roles)) {
    for (const roleId of member.roles) {
      if (isFriendlyRoleName(src.guild.roles.cache.get(roleId)?.name)) return true;
    }
  }
  return false;
}

export async function replySource(
  src: CommandSource,
  payload: string | InteractionReplyOptions
): Promise<void> {
  if (src instanceof Message) {
    if (typeof payload === 'string') {
      await src.reply(payload);
    } else {
      const { ephemeral: _e, flags: _f, ...rest } = payload;
      await src.reply(rest as unknown as MessagePayload);
    }
    return;
  }

  if (src.deferred || src.replied) {
    if (typeof payload === 'string') {
      await src.editReply({ content: payload });
    } else {
      const { ephemeral: _e, flags: _f, ...rest } = payload;
      await src.editReply(rest as any);
    }
  } else {
    await src.reply(payload as any);
  }
}

export const GENERAL_COMMANDS_LOCKED_MSG =
  '🚫 Commands are locked in `#general`! Please use `#bot-commands` or your `#war-room`.';

export function isGeneralChannel(channel: { name?: string | null } | null | undefined): boolean {
  const raw = channel?.name;
  if (!raw) return false;
  const norm = raw.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '');
  return norm === 'general' || norm === 'general-chat' || norm === 'generalchat';
}

export function isGeneralCommandAttempt(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed) return false;
  if (!/^[-/!?.,$][a-z]{2,}/i.test(trimmed)) return false;
  if (/^\/(?:gen|hj|lh|nm|nbr|pos|neg|srs|tw|cw)$/i.test(trimmed)) return false;
  if (/^\.(?:com|net|org|gg|io|in|co|uk)\b/i.test(trimmed)) return false;
  return true;
}

export async function deferIfSlash(src: CommandSource, ephemeral = false): Promise<void> {
  if (src instanceof ChatInputCommandInteraction && !src.deferred && !src.replied) {
    await src.deferReply({ ephemeral }).catch(() => {});
  }
}
