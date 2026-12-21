import {
  ChatInputCommandInteraction,
  GuildMember,
  Message,
  PermissionFlagsBits,
  type Interaction,
  type InteractionReplyOptions,
  type MessagePayload,
} from 'discord.js';

export type CommandSource = ChatInputCommandInteraction | Message;

export function getSourceGuildId(src: Interaction | Message): string | null {
  return src.guildId ?? null;
}

export function getSourceUser(src: Interaction | Message) {
  return src instanceof Message ? src.author : src.user;
}

export function isStaffOrAdmin(src: Interaction | Message, staffRoleId?: string | null): boolean {
  if (!src.guild) return false;
  const user = getSourceUser(src);
  if (user.id === src.guild.ownerId) return true;
  if (process.env.OWNER_ID?.split(',').map((s) => s.trim()).includes(user.id)) return true;

  const member = src.member as GuildMember | null;
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  if (staffRoleId && member.roles.cache.has(staffRoleId)) return true;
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

export async function deferIfSlash(src: CommandSource, ephemeral = false): Promise<void> {
  if (src instanceof ChatInputCommandInteraction && !src.deferred && !src.replied) {
    await src.deferReply({ ephemeral }).catch(() => {});
  }
}
