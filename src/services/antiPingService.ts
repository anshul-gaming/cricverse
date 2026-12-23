import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  ChannelType,
  PermissionFlagsBits,
  type Guild,
  type GuildMember,
  type Message,
  type PartialMessage,
} from 'discord.js';
import { BOT_OWNER_ID } from '../config/constants.js';
import { prisma } from '../database/prisma.js';
import { getBoundedMapEntry, setBoundedMapEntry } from '../utils/boundedCache.js';
import { isOwnerUser } from '../utils/discordHelpers.js';
import { logger } from '../utils/logger.js';
import { invalidateGuildConfigCache } from './seasonService.js';

interface GuildAntiPingState {
  enabled: boolean;
  targetUserId: string;
  ruleId: string | null;
  howToPlayChId: string | null;
  expiresAt: number;
}

const MAX_SHIELD_CACHE = 40;
const SHIELD_CACHE_TTL_MS = 10 * 60_000;
const MAX_REPLY_REF_CACHE = 250;
const REPLY_REF_TTL_MS = 30 * 60_000;
const AUTOMOD_RULE_NAME = 'CricVerse: Owner Anti-Ping';
const HOW_TO_PLAY_REDIRECT_TEXT = 'Want to know how to play? Then go to #how-to-play and read';
const ADMIN_ROLE_NAME_RX = /\badmin\b|\bhead\s*admin\b|\bowner\b|\bcommissioner\b/i;

const shieldStateCache = new Map<string, GuildAntiPingState>();
const replyRefAuthorCache = new Map<string, { authorId: string; expiresAt: number }>();

let antiPingSchemaEnsured = false;

export async function ensureAntiPingColumns(): Promise<void> {
  if (antiPingSchemaEnsured) return;
  const ddl = [
    `ALTER TABLE "cricverse"."GuildConfig" ADD COLUMN IF NOT EXISTS "antiPingEnabled" BOOLEAN NOT NULL DEFAULT false;`,
    `ALTER TABLE "cricverse"."GuildConfig" ADD COLUMN IF NOT EXISTS "antiPingUserId" TEXT;`,
    `ALTER TABLE "cricverse"."GuildConfig" ADD COLUMN IF NOT EXISTS "antiPingRuleId" TEXT;`,
  ];
  for (const sql of ddl) {
    try {
      await prisma.$executeRawUnsafe(sql);
    } catch {
      await prisma.$executeRawUnsafe(sql.replace('"cricverse".', '')).catch(() => {});
    }
  }
  antiPingSchemaEnsured = true;
}

export function invalidateAntiPingCache(guildId: string): void {
  shieldStateCache.delete(guildId);
}

function findHowToPlayChannelId(guild: Guild): string | null {
  const ch = guild.channels.cache.find((c) => {
    if (c.type !== ChannelType.GuildText) return false;
    const norm = c.name.toLowerCase().replace(/[^a-z0-9-]+/g, '');
    return norm.includes('how-to-play') || norm.includes('beginner-guide') || norm.includes('how_to_play');
  });
  return ch?.id ?? null;
}

export async function getGuildAntiPingState(guild: Guild): Promise<GuildAntiPingState> {
  const now = Date.now();
  const cached = getBoundedMapEntry(shieldStateCache, guild.id);
  if (cached && cached.expiresAt > now) {
    return cached;
  }

  await ensureAntiPingColumns();
  const cfg = await prisma.guildConfig
    .findUnique({
      where: { guildId: guild.id },
      select: { antiPingEnabled: true, antiPingUserId: true, antiPingRuleId: true },
    })
    .catch(() => null);

  const state: GuildAntiPingState = {
    enabled: Boolean(cfg?.antiPingEnabled),
    targetUserId: cfg?.antiPingUserId || guild.ownerId || BOT_OWNER_ID,
    ruleId: cfg?.antiPingRuleId || null,
    howToPlayChId: findHowToPlayChannelId(guild),
    expiresAt: now + SHIELD_CACHE_TTL_MS,
  };
  setBoundedMapEntry(shieldStateCache, guild.id, state, MAX_SHIELD_CACHE);
  return state;
}

/**
 * Only Guild/Bot Owner and Server Admins (`Administrator`, `ManageGuild`, or Admin-named roles such as
 * `🛡️ Admin`, `👑 Head Admin`, `Owner`) may ping or reply to the protected Owner when Anti-Ping is ON.
 */
export function isAntiPingExemptAdmin(guild: Guild, member: GuildMember | null | undefined, userId: string): boolean {
  if (isOwnerUser(guild, userId)) return true;
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return member.roles.cache.some((role) => ADMIN_ROLE_NAME_RX.test(role.name.replace(/[^\w\s-]/g, ' ')));
}

function collectAdminExemptRoleIds(guild: Guild): string[] {
  const ids: string[] = [];
  for (const role of guild.roles.cache.values()) {
    if (role.id === guild.id || role.managed) continue;
    const cleanName = role.name.replace(/[^\w\s-]/g, ' ');
    if (
      role.permissions.has(PermissionFlagsBits.Administrator) ||
      role.permissions.has(PermissionFlagsBits.ManageGuild) ||
      ADMIN_ROLE_NAME_RX.test(cleanName)
    ) {
      ids.push(role.id);
      if (ids.length >= 50) break;
    }
  }
  return ids;
}

async function syncOwnerAntiPingAutoModRule(opts: {
  guild: Guild;
  targetUserId: string;
  enabled: boolean;
  existingRuleId?: string | null;
}): Promise<{ ruleId: string | null; autoModSynced: boolean; note: string }> {
  const { guild, targetUserId, enabled, existingRuleId } = opts;
  const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
  if (!me?.permissions.has(PermissionFlagsBits.ManageGuild)) {
    return {
      ruleId: existingRuleId || null,
      autoModSynced: false,
      note: 'Missing Manage Server perm for native AutoMod — using instant message deletion fallback',
    };
  }

  try {
    if (guild.roles.cache.size <= 1) {
      await guild.roles.fetch().catch(() => null);
    }
    const exemptRoles = collectAdminExemptRoleIds(guild);

    let rule = existingRuleId
      ? await guild.autoModerationRules.fetch(existingRuleId).catch(() => null)
      : null;

    if (!rule) {
      const allRules = await guild.autoModerationRules.fetch().catch(() => null);
      rule = allRules?.find((r) => r.name === AUTOMOD_RULE_NAME) ?? null;
    }

    const ruleConfig = {
      name: AUTOMOD_RULE_NAME,
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerMetadata: {
        regexPatterns: [`<@!?${targetUserId}>`],
      },
      actions: [
        {
          type: AutoModerationActionType.BlockMessage,
          metadata: {
            customMessage: HOW_TO_PLAY_REDIRECT_TEXT,
          },
        },
      ],
      exemptRoles,
      enabled,
      reason: `CricVerse Owner Anti-Ping ${enabled ? 'enabled' : 'disabled'}`,
    };

    if (rule) {
      const edited = await guild.autoModerationRules.edit(rule.id, ruleConfig);
      return {
        ruleId: edited.id,
        autoModSynced: true,
        note: enabled
          ? 'Discord AutoMod active (direct @mentions blocked pre-send with 0 notification!)'
          : 'Discord AutoMod rule paused (everyone can ping again)',
      };
    }

    if (!enabled) {
      return {
        ruleId: null,
        autoModSynced: true,
        note: 'Discord AutoMod rule inactive (everyone can ping freely)',
      };
    }

    const created = await guild.autoModerationRules.create({
      ...ruleConfig,
      triggerType: AutoModerationRuleTriggerType.Keyword,
    });
    return {
      ruleId: created.id,
      autoModSynced: true,
      note: 'Discord AutoMod active (direct @mentions blocked pre-send with 0 notification!)',
    };
  } catch (err: any) {
    logger.warn({ err, guildId: guild.id }, 'Failed syncing Owner Anti-Ping AutoMod rule; falling back to message shield');
    return {
      ruleId: existingRuleId || null,
      autoModSynced: false,
      note: 'Bot message & reply shield active (AutoMod rule unavailable — ensure <=5 keyword rules)',
    };
  }
}

export async function toggleOwnerAntiPing(opts: {
  guild: Guild;
  actorId: string;
  desiredState?: boolean;
}): Promise<{
  success: boolean;
  enabled: boolean;
  targetUserId: string;
  message: string;
}> {
  if (!isOwnerUser(opts.guild, opts.actorId)) {
    return {
      success: false,
      enabled: false,
      targetUserId: opts.guild.ownerId || BOT_OWNER_ID,
      message: '❌ Only the **Server / Bot Owner** can toggle the Owner Anti-Ping Shield.',
    };
  }

  await ensureAntiPingColumns();
  const cfg = await prisma.guildConfig
    .findUnique({
      where: { guildId: opts.guild.id },
      select: { antiPingEnabled: true, antiPingUserId: true, antiPingRuleId: true },
    })
    .catch(() => null);

  const nextEnabled = opts.desiredState ?? !Boolean(cfg?.antiPingEnabled);
  const targetUserId = opts.guild.ownerId || opts.actorId || cfg?.antiPingUserId || BOT_OWNER_ID;
  const howToPlayChId = findHowToPlayChannelId(opts.guild);

  const autoModRes = await syncOwnerAntiPingAutoModRule({
    guild: opts.guild,
    targetUserId,
    enabled: nextEnabled,
    existingRuleId: cfg?.antiPingRuleId,
  });

  await prisma.guildConfig.upsert({
    where: { guildId: opts.guild.id },
    update: {
      antiPingEnabled: nextEnabled,
      antiPingUserId: targetUserId,
      antiPingRuleId: autoModRes.ruleId,
    },
    create: {
      guildId: opts.guild.id,
      guildName: opts.guild.name,
      antiPingEnabled: nextEnabled,
      antiPingUserId: targetUserId,
      antiPingRuleId: autoModRes.ruleId,
    },
  });

  invalidateGuildConfigCache(opts.guild.id);
  setBoundedMapEntry(
    shieldStateCache,
    opts.guild.id,
    {
      enabled: nextEnabled,
      targetUserId,
      ruleId: autoModRes.ruleId,
      howToPlayChId,
      expiresAt: Date.now() + SHIELD_CACHE_TTL_MS,
    },
    MAX_SHIELD_CACHE
  );

  const howToRef = howToPlayChId ? `<#${howToPlayChId}>` : '`#how-to-play`';
  const adminRoleNames = Array.from(opts.guild.roles.cache.values())
    .filter(
      (r) =>
        r.id !== opts.guild.id &&
        !r.managed &&
        (r.permissions.has(PermissionFlagsBits.Administrator) || ADMIN_ROLE_NAME_RX.test(r.name.replace(/[^\w\s-]/g, ' ')))
    )
    .map((r) => `**${r.name}**`)
    .slice(0, 8);

  return {
    success: true,
    enabled: nextEnabled,
    targetUserId,
    message: nextEnabled
      ? `🛡️ **Owner Anti-Ping Shield: ON**\n` +
        `• **Protected Owner:** <@${targetUserId}>\n` +
        `• **Direct @Mentions:** ${autoModRes.note}\n` +
        `• **Old-Message Reply & Edit Shield:** **Active** *(deletes replies to any old/new message by you + edited-in pings & warns: \`Want to know how to play? Then go to\` ${howToRef} \`and read\`)*\n` +
        `• **Exempt Admins Only:** ${adminRoleNames.join(', ') || 'Administrators'}`
      : `🔓 **Owner Anti-Ping Shield: OFF**\n` +
        `• Everyone can now mention and reply to <@${targetUserId}> normally.\n` +
        `• **Native AutoMod:** ${autoModRes.note}`,
  };
}

async function resolveRepliedAuthorId(message: Message): Promise<string | null> {
  const refId = message.reference?.messageId;
  if (!refId) return null;

  if (message.mentions.repliedUser?.id) {
    return message.mentions.repliedUser.id;
  }

  const cachedMsg = message.channel.messages.cache.get(refId);
  if (cachedMsg?.author?.id) {
    setBoundedMapEntry(
      replyRefAuthorCache,
      refId,
      { authorId: cachedMsg.author.id, expiresAt: Date.now() + REPLY_REF_TTL_MS },
      MAX_REPLY_REF_CACHE
    );
    return cachedMsg.author.id;
  }

  const cachedAuthor = getBoundedMapEntry(replyRefAuthorCache, refId);
  if (cachedAuthor && cachedAuthor.expiresAt > Date.now()) {
    return cachedAuthor.authorId;
  }

  const refMsg = await message.fetchReference().catch(() => null);
  if (!refMsg?.author?.id) return null;
  setBoundedMapEntry(
    replyRefAuthorCache,
    refId,
    { authorId: refMsg.author.id, expiresAt: Date.now() + REPLY_REF_TTL_MS },
    MAX_REPLY_REF_CACHE
  );
  return refMsg.author.id;
}

export async function enforceOwnerAntiPingOnMessage(
  message: Message,
  opts: { isEdit?: boolean; suppressReplyNotice?: boolean } = {}
): Promise<boolean> {
  if (message.author.bot || !message.guild) return false;

  const state = await getGuildAntiPingState(message.guild);

  // Cache Owner's fresh message IDs passively so future replies hit RAM with 0 REST fetches
  if (message.author.id === state.targetUserId) {
    setBoundedMapEntry(
      replyRefAuthorCache,
      message.id,
      { authorId: message.author.id, expiresAt: Date.now() + REPLY_REF_TTL_MS },
      MAX_REPLY_REF_CACHE
    );
    return false;
  }

  if (!state.enabled) return false;

  // Fast owner / cached admin bypass
  if (isOwnerUser(message.guild, message.author.id)) return false;
  if (message.member && isAntiPingExemptAdmin(message.guild, message.member, message.author.id)) {
    return false;
  }

  const targetId = state.targetUserId;
  const mentionRx = new RegExp(`<@!?${targetId}>`);
  const directMention = message.mentions.users.has(targetId) || mentionRx.test(message.content || '');
  const repliedAuthorId = directMention ? null : await resolveRepliedAuthorId(message);
  const replyHit = repliedAuthorId === targetId;

  if (!directMention && !replyHit) return false;

  // Verify uncached member admin status before enforcing deletion
  if (!message.member) {
    const fetchedMember = await message.guild.members.fetch(message.author.id).catch(() => null);
    if (isAntiPingExemptAdmin(message.guild, fetchedMember, message.author.id)) return false;
  }

  await message.delete().catch(() => {});

  if (!opts.isEdit && !opts.suppressReplyNotice && 'send' in message.channel) {
    const howToRef = state.howToPlayChId ? `<#${state.howToPlayChId}>` : '`#how-to-play`';
    await message.channel
      .send({
        content: `<@${message.author.id}> Want to know how to play? Then go to ${howToRef} and read`,
        allowedMentions: { users: [message.author.id] },
      })
      .then((m) => setTimeout(() => m.delete().catch(() => {}), 12_000))
      .catch(() => {});
  }

  return true;
}

export async function enforceOwnerAntiPingOnUpdate(
  _oldMessage: Message | PartialMessage,
  newMessage: Message | PartialMessage
): Promise<boolean> {
  if (!newMessage.guild || newMessage.author?.bot) return false;
  const state = await getGuildAntiPingState(newMessage.guild);
  if (!state.enabled) return false;

  const resolved = newMessage.partial ? await newMessage.fetch().catch(() => null) : newMessage;
  if (!resolved) return false;
  return enforceOwnerAntiPingOnMessage(resolved, { isEdit: true });
}
