import { EmbedBuilder, type Client, type Guild, type TextBasedChannel } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { AUCTION_SET_LABELS } from '../config/constants.js';
import { formatLakhs, formatPlayerRoleTag } from '../utils/formatters.js';

export function normalizeTrackerChannelName(name: string): string {
  return name.replace(/[^a-zA-Z0-9-]+/g, '').toLowerCase();
}

export async function resolveAuctionTrackerChannelId(
  client: Client,
  guildId: string,
  seasonId?: string
): Promise<string | null> {
  if (seasonId) {
    const season = await prisma.leagueSeason.findUnique({
      where: { id: seasonId },
      select: { auctionLogChannelId: true },
    });
    if (season?.auctionLogChannelId) return season.auctionLogChannelId;
  }

  const cfg = await prisma.guildConfig.findUnique({
    where: { guildId },
    select: { auctionLogChannelId: true },
  });
  if (cfg?.auctionLogChannelId) return cfg.auctionLogChannelId;

  const guild: Guild | undefined = client.guilds.cache.get(guildId);
  if (!guild) return null;
  const found = guild.channels.cache.find(
    (c) =>
      c.isTextBased() &&
      ['auctiontracker', 'auction-tracker', 'auctionresults', 'auction-results'].includes(
        normalizeTrackerChannelName(c.name)
      )
  );
  if (found) {
    await prisma.guildConfig
      .update({ where: { guildId }, data: { auctionLogChannelId: found.id } })
      .catch(() => {});
    return found.id;
  }
  return null;
}

async function postToTracker(client: Client, guildId: string, embed: EmbedBuilder, seasonId?: string): Promise<void> {
  try {
    const chId = await resolveAuctionTrackerChannelId(client, guildId, seasonId);
    if (!chId) return;
    const ch = (await client.channels.fetch(chId).catch(() => null)) as TextBasedChannel | null;
    if (ch && 'send' in ch) {
      await ch.send({ embeds: [embed] }).catch(() => {});
    }
  } catch {
    // Do not interrupt live auction / retention flows on log errors
  }
}

export async function logSoldTrackerEvent(opts: {
  client: Client;
  guildId: string;
  seasonId?: string;
  player: {
    name: string;
    auctionSet: string;
    basePriceLakhs: number;
    overallRating: number;
    primaryRole: string;
    allRounderType: string;
    bowlingCategory: string;
    bowlingStyle: string;
  };
  team: {
    code: string;
    name: string;
    emoji: string;
    colorHex: string;
  };
  priceLakhs: number;
  acquiredVia: 'AUCTION' | 'RTM';
  remainingPurseLakhs: number;
  squadCount: number;
  maxSquadSize: number;
  rtmCardsLeft: number;
  rtmEnabled: boolean;
}): Promise<void> {
  const setLabel = AUCTION_SET_LABELS[opts.player.auctionSet] || opts.player.auctionSet;
  const isRtm = opts.acquiredVia === 'RTM';
  const embed = new EmbedBuilder()
    .setColor(opts.team.colorHex as `#${string}`)
    .setTitle(`${isRtm ? '🪪 RTM MATCHED' : '🔨 SOLD'} — ${opts.player.name} → ${opts.team.emoji} ${opts.team.code}`)
    .setDescription(
      `**Franchise:** ${opts.team.emoji} **${opts.team.name}**\n` +
        `**Price:** **${formatLakhs(opts.priceLakhs)}** *(Base: ${formatLakhs(opts.player.basePriceLakhs)})* • **Mode:** ${isRtm ? 'Right To Match' : 'Auction Hammer'}\n` +
        `**Pool:** ${setLabel} • **Role:** ${formatPlayerRoleTag(opts.player)} • **OVR:** **${opts.player.overallRating}**\n` +
        `**Purse Left:** **${formatLakhs(opts.remainingPurseLakhs)}** • **Squad:** **${opts.squadCount}/${opts.maxSquadSize}**` +
        (opts.rtmEnabled ? ` • **🪪 RTM Left:** **${opts.rtmCardsLeft}**` : '')
    )
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed, opts.seasonId);
}

export async function logUnsoldTrackerEvent(opts: {
  client: Client;
  guildId: string;
  seasonId?: string;
  player: {
    name: string;
    auctionSet: string;
    basePriceLakhs: number;
    overallRating: number;
    primaryRole: string;
    allRounderType: string;
    bowlingCategory: string;
    bowlingStyle: string;
    isOverseas: boolean;
    country: string;
  };
}): Promise<void> {
  const setLabel = AUCTION_SET_LABELS[opts.player.auctionSet] || opts.player.auctionSet;
  const embed = new EmbedBuilder()
    .setColor('#EF4444')
    .setTitle(`❌ UNSOLD — ${opts.player.name}`)
    .setDescription(
      `**Pool:** ${setLabel} • **Role:** ${formatPlayerRoleTag(opts.player)} • **OVR:** **${opts.player.overallRating}**\n` +
        `**Origin:** ${opts.player.isOverseas ? `✈️ ${opts.player.country}` : '🇮🇳 India'} • **Base Price:** **${formatLakhs(opts.player.basePriceLakhs)}**\n` +
        `→ Moved to **Unsold Pool**`
    )
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed, opts.seasonId);
}

export async function logRetentionTrackerEvent(opts: {
  client: Client;
  guildId: string;
  seasonId?: string;
  player: {
    name: string;
    overallRating: number;
    primaryRole: string;
    allRounderType: string;
    bowlingCategory: string;
    bowlingStyle: string;
  };
  team: {
    code: string;
    name: string;
    emoji: string;
    colorHex: string;
  };
  categoryLabel: string;
  priceLakhs: number;
  slotNumber: number;
  maxRetentions: number;
  remainingPurseLakhs: number;
  rtmCardsLeft: number;
}): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor(opts.team.colorHex as `#${string}`)
    .setTitle(`🔒 RETAINED — ${opts.player.name} → ${opts.team.emoji} ${opts.team.code}`)
    .setDescription(
      `**Franchise:** ${opts.team.emoji} **${opts.team.name}**\n` +
        `**Retention Price:** **${formatLakhs(opts.priceLakhs)}** *(Slot ${opts.slotNumber}/${opts.maxRetentions})*\n` +
        `**Category:** ${opts.categoryLabel} • **Role:** ${formatPlayerRoleTag(opts.player)} • **OVR:** **${opts.player.overallRating}**\n` +
        `**Purse Left:** **${formatLakhs(opts.remainingPurseLakhs)}** • **🪪 RTM Left:** **${opts.rtmCardsLeft}**`
    )
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed);
}

export async function logReleaseTrackerEvent(opts: {
  client: Client;
  guildId: string;
  playerName: string;
  team: {
    code: string;
    name: string;
    emoji: string;
  };
  refundLakhs: number;
  rtmCardsLeft: number;
}): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor('#64748B')
    .setTitle(`🔓 RELEASED — ${opts.playerName} ← ${opts.team.emoji} ${opts.team.code}`)
    .setDescription(
      `**Franchise:** ${opts.team.emoji} **${opts.team.name}**\n` +
        `**Refunded:** **${formatLakhs(opts.refundLakhs)}** → Returned to Auction Pool\n` +
        `**🪪 RTM Cards Left:** **${opts.rtmCardsLeft}**`
    )
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed);
}

export async function logBulkRetentionTrackerEvent(opts: {
  client: Client;
  guildId: string;
  appliedCount: number;
  totalPurseUsedLakhs: number;
}): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle(`📋 Mega Retentions Loaded — ${opts.appliedCount} Players`)
    .setDescription(
      `Preset **Season 1 Retentions** loaded across franchises (Total Purse Used: **${formatLakhs(opts.totalPurseUsedLakhs)}**). Run \`/retentions\` for the full breakdown.`
    )
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed);
}

export async function logIconPickTrackerEvent(opts: {
  client: Client;
  guildId: string;
  player: {
    name: string;
    overallRating: number;
    primaryRole: string;
    allRounderType: string;
    bowlingCategory: string;
    bowlingStyle: string;
    isOverseas: boolean;
    country: string;
  };
  team: { code: string; name: string; emoji: string; colorHex: string };
  priceLakhs: number;
  eraNote: string;
  remainingPurseLakhs: number;
  replacedPlayerName?: string;
}): Promise<void> {
  const isSwap = Boolean(opts.replacedPlayerName);
  const embed = new EmbedBuilder()
    .setColor(opts.team.colorHex as `#${string}`)
    .setTitle(
      isSwap
        ? `👑🔄 ICON SWAPPED — ${opts.replacedPlayerName} → ${opts.player.name} (${opts.team.emoji} ${opts.team.code})`
        : `👑 ICON DRAFTED — ${opts.player.name} → ${opts.team.emoji} ${opts.team.code}`
    )
    .setDescription(
      `**Franchise:** ${opts.team.emoji} **${opts.team.name}**\n` +
        (isSwap ? `**Previous Icon:** ~~${opts.replacedPlayerName}~~\n` : '') +
        `**Legend:** **${opts.player.name}** (${opts.player.isOverseas ? `✈️ ${opts.player.country}` : '🇮🇳 India'} • ${formatPlayerRoleTag(opts.player)} • **OVR ${opts.player.overallRating}**)\n` +
        `**Era:** *${opts.eraNote}* • **Fee:** ${opts.priceLakhs === 0 ? '₹0 (Franchise Icon)' : formatLakhs(opts.priceLakhs)}\n` +
        `**Purse Left:** **${formatLakhs(opts.remainingPurseLakhs)}**`
    )
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed);
}

export async function logIconReleaseTrackerEvent(opts: {
  client: Client;
  guildId: string;
  playerName: string;
  teamCode: string;
}): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor('#64748B')
    .setTitle(`👑🔓 ICON RELEASED — ${opts.playerName} (${opts.teamCode})`)
    .setDescription(`**${opts.teamCode}** released Franchise Icon **${opts.playerName}** before lock.`)
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed);
}

export async function logTradeTrackerEvent(opts: {
  client: Client;
  guildId: string;
  seasonId?: string;
  tradeId: string;
  proposer: { code: string; name: string; emoji: string; colorHex: string };
  target: { code: string; name: string; emoji: string; colorHex: string };
  giveNames: string[];
  getNames: string[];
  cashDeltaLakhs: number;
  proposerSpendDelta: number;
  proposerRemLakhs: number;
  targetRemLakhs: number;
}): Promise<void> {
  const cashNote =
    opts.cashDeltaLakhs > 0
      ? `\n💰 **Extra Cash:** ${opts.proposer.code} pays **${formatLakhs(opts.cashDeltaLakhs)}** → ${opts.target.code}`
      : opts.cashDeltaLakhs < 0
      ? `\n💰 **Extra Cash:** ${opts.target.code} pays **${formatLakhs(Math.abs(opts.cashDeltaLakhs))}** → ${opts.proposer.code}`
      : '';

  const embed = new EmbedBuilder()
    .setColor('#22C55E')
    .setTitle(`🤝 TRADE COMPLETED — ${opts.proposer.emoji} ${opts.proposer.code} ⇄ ${opts.target.emoji} ${opts.target.code}`)
    .setDescription(
      `**${opts.proposer.emoji} ${opts.proposer.code} Sends:** ${opts.giveNames.length ? opts.giveNames.join(', ') : '*All-Cash*'}\n` +
        `**${opts.target.emoji} ${opts.target.code} Sends:** ${opts.getNames.length ? opts.getNames.join(', ') : '*All-Cash*'}` +
        cashNote +
        `\n**Purse Left:** ${opts.proposer.code} **${formatLakhs(opts.proposerRemLakhs)}** • ${opts.target.code} **${formatLakhs(opts.targetRemLakhs)}**`
    )
    .setFooter({ text: `Trade ID: ${opts.tradeId}` })
    .setTimestamp();

  await postToTracker(opts.client, opts.guildId, embed, opts.seasonId);
}
