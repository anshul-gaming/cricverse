import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  type Client,
  type Guild,
  type TextBasedChannel,
  type TextChannel,
} from 'discord.js';
import { prisma } from '../database/prisma.js';
import {
  DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS,
  PRISMA_INTERACTIVE_TX_OPTS,
} from '../config/constants.js';
import { resolveTeamCode } from '../config/teams.js';
import { formatLakhs, formatPlayerRoleTag } from '../utils/formatters.js';
import { getEffectiveBidderId } from './registrationService.js';
import { resolveAuthorizedTeam, parseJsonIdList, parseTeamTactics } from './squadService.js';
import { logTradeTrackerEvent, normalizeTrackerChannelName } from './auctionLogService.js';
import type { CricketPlayer, FranchiseTeam, TeamRosterPlayer } from '../../generated/prisma/client/client.js';

type RosterWithPlayer = TeamRosterPlayer & { player: CricketPlayer };

export function parseSignedCurrencyDeltaLakhs(raw?: string | null): { ok: true; value: number } | { ok: false; error: string } {
  if (!raw || !raw.trim()) return { ok: true, value: 0 };
  const trimmed = raw.trim().toLowerCase().replace(/₹|,|\s+/g, '');
  if (trimmed === '0' || trimmed === 'none' || trimmed === '0cr' || trimmed === '0l') {
    return { ok: true, value: 0 };
  }

  let sign = 1;
  let body = trimmed;
  if (body.startsWith('+')) {
    body = body.slice(1);
  } else if (body.startsWith('-')) {
    sign = -1;
    body = body.slice(1);
  }

  const crMatch = body.match(/^(\d+(?:\.\d+)?)cr(?:ores?)?$/);
  if (crMatch) {
    const val = Math.round(parseFloat(crMatch[1]) * 100) * sign;
    return Number.isFinite(val) ? { ok: true, value: val } : { ok: false, error: '❌ Invalid cash amount.' };
  }

  const lMatch = body.match(/^(\d+(?:\.\d+)?)l(?:akhs?)?$/);
  if (lMatch) {
    const val = Math.round(parseFloat(lMatch[1])) * sign;
    return Number.isFinite(val) ? { ok: true, value: val } : { ok: false, error: '❌ Invalid cash amount.' };
  }

  const num = Number(body);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, error: '❌ Invalid cash format! Use e.g. `2cr`, `-1.5cr`, `50l`, or `-75l`.' };
  }
  const baseLakhs = body.includes('.') || num <= 45 ? Math.round(num * 100) : Math.round(num);
  return { ok: true, value: baseLakhs * sign };
}

function parseTradePlayerNames(raw?: string | null): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed || ['none', 'nil', '-', 'cash'].includes(trimmed.toLowerCase())) return [];
  return trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveRosterPlayersByQueries(
  teamCode: string,
  roster: RosterWithPlayer[],
  queries: string[]
): { ok: true; matched: RosterWithPlayer[] } | { ok: false; error: string } {
  if (queries.length > 3) {
    return { ok: false, error: `❌ Max **3 players** per side in a single trade (got **${queries.length}** for **${teamCode}**).` };
  }

  const matched: RosterWithPlayer[] = [];
  const seenIds = new Set<string>();

  for (const q of queries) {
    const norm = q.trim().toLowerCase();
    const exact = roster.filter((r) => r.player.name.toLowerCase() === norm || r.player.slug === norm);
    const hits =
      exact.length > 0
        ? exact
        : roster.filter((r) => r.player.name.toLowerCase().includes(norm));

    if (hits.length === 0) {
      return { ok: false, error: `❌ **${q}** is not currently on **${teamCode}**'s roster.` };
    }
    if (hits.length > 1) {
      return {
        ok: false,
        error: `❌ **"${q}"** matched multiple players on **${teamCode}**: ${hits.map((h) => `**${h.player.name}**`).join(', ')}. Be more specific!`,
      };
    }

    const row = hits[0];
    if (row.acquiredVia === 'ICON') {
      return {
        ok: false,
        error: `❌ **${row.player.name}** is **${teamCode}**'s **👑 Franchise Icon Legend** and cannot be traded.`,
      };
    }
    if (seenIds.has(row.playerId)) {
      return { ok: false, error: `❌ Duplicate player **${row.player.name}** in the trade list.` };
    }
    seenIds.add(row.playerId);
    matched.push(row);
  }

  return { ok: true, matched };
}

function validatePostTradeConstraints(opts: {
  season: {
    status: string;
    totalPurseLakhs: number;
    minSquadSize: number;
    maxSquadSize: number;
    maxOverseasSquad: number;
    retentionLocked: boolean;
  };
  proposer: FranchiseTeam & { roster: RosterWithPlayer[] };
  target: FranchiseTeam & { roster: RosterWithPlayer[] };
  giveRows: RosterWithPlayer[];
  getRows: RosterWithPlayer[];
  cashDeltaLakhs: number;
}): {
  ok: true;
  proposerSpendDelta: number;
  targetSpendDelta: number;
  proposerNewSpent: number;
  targetNewSpent: number;
} | { ok: false; error: string } {
  const { season, proposer, target, giveRows, getRows, cashDeltaLakhs } = opts;

  if (!season.retentionLocked && season.status === 'REGISTRATION') {
    return { ok: false, error: '❌ Trades open once team retentions are locked / auction rosters exist.' };
  }

  if (giveRows.length === 0 && getRows.length === 0) {
    return { ok: false, error: '❌ Include at least **1 player** on one side of the trade (pure cash-only transfers are not allowed).' };
  }

  const giveIds = new Set(giveRows.map((r) => r.playerId));
  const getIds = new Set(getRows.map((r) => r.playerId));
  for (const id of giveIds) {
    if (getIds.has(id)) {
      return { ok: false, error: '❌ The same player cannot be on both sides of a trade.' };
    }
  }

  const propAfterCount = proposer.roster.length - giveRows.length + getRows.length;
  const targAfterCount = target.roster.length - getRows.length + giveRows.length;

  if (propAfterCount > season.maxSquadSize) {
    return { ok: false, error: `❌ **${proposer.code}** would exceed the **${season.maxSquadSize}-player** squad cap (${propAfterCount}/${season.maxSquadSize}).` };
  }
  if (targAfterCount > season.maxSquadSize) {
    return { ok: false, error: `❌ **${target.code}** would exceed the **${season.maxSquadSize}-player** squad cap (${targAfterCount}/${season.maxSquadSize}).` };
  }

  if (proposer.roster.length >= season.minSquadSize && propAfterCount < season.minSquadSize) {
    return {
      ok: false,
      error: `❌ **${proposer.code}** cannot drop below the **${season.minSquadSize}-player** minimum squad (${propAfterCount}/${season.minSquadSize}).`,
    };
  }
  if (target.roster.length >= season.minSquadSize && targAfterCount < season.minSquadSize) {
    return {
      ok: false,
      error: `❌ **${target.code}** cannot drop below the **${season.minSquadSize}-player** minimum squad (${targAfterCount}/${season.minSquadSize}).`,
    };
  }

  const propOsAfter =
    proposer.roster.filter((r) => r.player.isOverseas && !giveIds.has(r.playerId)).length +
    getRows.filter((r) => r.player.isOverseas).length;
  const targOsAfter =
    target.roster.filter((r) => r.player.isOverseas && !getIds.has(r.playerId)).length +
    giveRows.filter((r) => r.player.isOverseas).length;

  if (propOsAfter > season.maxOverseasSquad) {
    return {
      ok: false,
      error: `❌ **${proposer.code}** would exceed the **${season.maxOverseasSquad} Overseas** limit (${propOsAfter}/${season.maxOverseasSquad}).`,
    };
  }
  if (targOsAfter > season.maxOverseasSquad) {
    return {
      ok: false,
      error: `❌ **${target.code}** would exceed the **${season.maxOverseasSquad} Overseas** limit (${targOsAfter}/${season.maxOverseasSquad}).`,
    };
  }

  const giveValLakhs = giveRows.reduce((s, r) => s + r.priceLakhs, 0);
  const getValLakhs = getRows.reduce((s, r) => s + r.priceLakhs, 0);
  const proposerSpendDelta = getValLakhs - giveValLakhs + cashDeltaLakhs;
  const targetSpendDelta = -proposerSpendDelta;

  const proposerNewSpent = proposer.spentLakhs + proposerSpendDelta;
  const targetNewSpent = target.spentLakhs + targetSpendDelta;

  const propRemAfter = season.totalPurseLakhs - proposerNewSpent;
  const targRemAfter = season.totalPurseLakhs - targetNewSpent;

  if (proposerNewSpent < 0) {
    return {
      ok: false,
      error: `❌ Trade would push **${proposer.code}**'s remaining purse over the **${formatLakhs(season.totalPurseLakhs)}** salary cap.`,
    };
  }
  if (targetNewSpent < 0) {
    return {
      ok: false,
      error: `❌ Trade would push **${target.code}**'s remaining purse over the **${formatLakhs(season.totalPurseLakhs)}** salary cap.`,
    };
  }

  const propMinReserve = Math.max(0, season.minSquadSize - propAfterCount) * DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS;
  const targMinReserve = Math.max(0, season.minSquadSize - targAfterCount) * DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS;

  if (proposerNewSpent > season.totalPurseLakhs || (proposerSpendDelta > 0 && propRemAfter < propMinReserve)) {
    return {
      ok: false,
      error:
        `❌ **${proposer.code}** lacks purse for this trade! Remaining after trade would be **${formatLakhs(Math.max(0, propRemAfter))}**` +
        (propMinReserve > 0 ? ` (needs **${formatLakhs(propMinReserve)}** locked for min ${season.minSquadSize} squad slots).` : '.'),
    };
  }
  if (targetNewSpent > season.totalPurseLakhs || (targetSpendDelta > 0 && targRemAfter < targMinReserve)) {
    return {
      ok: false,
      error:
        `❌ **${target.code}** lacks purse for this trade! Remaining after trade would be **${formatLakhs(Math.max(0, targRemAfter))}**` +
        (targMinReserve > 0 ? ` (needs **${formatLakhs(targMinReserve)}** locked for min ${season.minSquadSize} squad slots).` : '.'),
    };
  }

  return {
    ok: true,
    proposerSpendDelta,
    targetSpendDelta,
    proposerNewSpent,
    targetNewSpent,
  };
}

export async function resolveTradeChannelId(client: Client, guildId: string): Promise<string | null> {
  const cfg = await prisma.guildConfig.findUnique({
    where: { guildId },
    select: { tradeChannelId: true },
  });
  if (cfg?.tradeChannelId) return cfg.tradeChannelId;

  const guild: Guild | undefined = client.guilds.cache.get(guildId);
  if (!guild) return null;
  const found = guild.channels.cache.find(
    (c) =>
      c.isTextBased() &&
      ['player-trades', 'playertrades', 'trades', 'trade-hub', 'transfers'].includes(
        normalizeTrackerChannelName(c.name)
      )
  ) as TextChannel | undefined;

  if (found) {
    await prisma.guildConfig
      .update({ where: { guildId }, data: { tradeChannelId: found.id } })
      .catch(() => {});
    return found.id;
  }
  return null;
}

function formatTradeSideLines(rows: RosterWithPlayer[]): string {
  if (rows.length === 0) return '*None (All-Cash)*';
  return rows
    .map(
      (r) =>
        `• **${r.player.name}** (${r.player.isOverseas ? `✈️ ${r.player.country}` : '🇮🇳 IND'} • ${formatPlayerRoleTag(r.player)} • OVR **${r.player.overallRating}** • Contract **${formatLakhs(r.priceLakhs)}**)`
    )
    .join('\n');
}

function formatCashImpactLine(
  proposerCode: string,
  targetCode: string,
  proposerSpendDelta: number,
  cashDeltaLakhs: number
): string {
  const parts: string[] = [];
  if (cashDeltaLakhs > 0) {
    parts.push(`Extra Fee: **${proposerCode}** pays **+${formatLakhs(cashDeltaLakhs)}** to **${targetCode}**`);
  } else if (cashDeltaLakhs < 0) {
    parts.push(`Extra Fee: **${targetCode}** pays **+${formatLakhs(Math.abs(cashDeltaLakhs))}** to **${proposerCode}**`);
  }

  if (proposerSpendDelta > 0) {
    parts.push(`Net Purse: **${proposerCode} -${formatLakhs(proposerSpendDelta)}** | **${targetCode} +${formatLakhs(proposerSpendDelta)}**`);
  } else if (proposerSpendDelta < 0) {
    parts.push(`Net Purse: **${proposerCode} +${formatLakhs(Math.abs(proposerSpendDelta))}** | **${targetCode} -${formatLakhs(Math.abs(proposerSpendDelta))}**`);
  } else {
    parts.push(`Net Purse Change: **₹0** *(Even swap)*`);
  }
  return parts.join('\n');
}

export function buildTradeOfferEmbedAndButtons(opts: {
  tradeId: string;
  status: 'PENDING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';
  proposer: Pick<FranchiseTeam, 'code' | 'name' | 'emoji' | 'colorHex'>;
  target: Pick<FranchiseTeam, 'code' | 'name' | 'emoji' | 'colorHex'>;
  giveRows: RosterWithPlayer[];
  getRows: RosterWithPlayer[];
  cashDeltaLakhs: number;
  proposerSpendDelta: number;
  note?: string | null;
  proposerUserId: string;
  respondedByUserId?: string | null;
}): {
  embed: EmbedBuilder;
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const color =
    opts.status === 'COMPLETED'
      ? '#22C55E'
      : opts.status === 'REJECTED'
      ? '#EF4444'
      : opts.status === 'CANCELLED' || opts.status === 'EXPIRED'
      ? '#64748B'
      : '#F59E0B';

  const statusTag =
    opts.status === 'COMPLETED'
      ? '✅ TRADE COMPLETED'
      : opts.status === 'REJECTED'
      ? '❌ TRADE REJECTED'
      : opts.status === 'CANCELLED'
      ? '🗑️ TRADE WITHDRAWN'
      : opts.status === 'EXPIRED'
      ? '⌛ TRADE EXPIRED'
      : '🤝 PENDING TRADE OFFER';

  const embed = new EmbedBuilder()
    .setColor(color as `#${string}`)
    .setTitle(`${statusTag} — ${opts.proposer.emoji} ${opts.proposer.code} ⇄ ${opts.target.emoji} ${opts.target.code}`)
    .addFields(
      {
        name: `${opts.proposer.emoji} ${opts.proposer.code} Sends → ${opts.target.code}`,
        value: formatTradeSideLines(opts.giveRows),
      },
      {
        name: `${opts.target.emoji} ${opts.target.code} Sends → ${opts.proposer.code}`,
        value: formatTradeSideLines(opts.getRows),
      },
      {
        name: '💰 Cap & Cash Breakdown',
        value: formatCashImpactLine(opts.proposer.code, opts.target.code, opts.proposerSpendDelta, opts.cashDeltaLakhs),
      }
    )
    .setFooter({ text: `Trade ID: ${opts.tradeId}` })
    .setTimestamp();

  if (opts.note) {
    embed.addFields({ name: '📝 Pitch Note', value: opts.note.slice(0, 300) });
  }
  if (opts.respondedByUserId && opts.status !== 'PENDING') {
    embed.addFields({ name: '⚖️ Resolved By', value: `<@${opts.respondedByUserId}>` });
  }

  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (opts.status === 'PENDING') {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`trade:accept:${opts.tradeId}`)
          .setLabel(`Accept (${opts.target.code})`)
          .setEmoji('✅')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`trade:reject:${opts.tradeId}`)
          .setLabel(`Reject (${opts.target.code})`)
          .setEmoji('❌')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`trade:cancel:${opts.tradeId}`)
          .setLabel(`Withdraw (${opts.proposer.code})`)
          .setEmoji('🗑️')
          .setStyle(ButtonStyle.Secondary)
      )
    );
  }

  return { embed, components };
}

function stripPlayersFromTeamPlanning(team: FranchiseTeam, leavingIds: Set<string>) {
  const xi = parseJsonIdList(team.playingXiJson).filter((id) => !leavingIds.has(id));
  const subs = parseJsonIdList(team.impactSubsJson).filter((id) => !leavingIds.has(id));
  const tactics = parseTeamTactics(team.tacticsJson);

  for (const pid of leavingIds) {
    delete tactics.bowlerPlans[pid];
    delete tactics.batterPlans[pid];
  }
  for (const [overKey, bowlerId] of Object.entries(tactics.overBowlerPlan)) {
    if (leavingIds.has(bowlerId)) {
      delete tactics.overBowlerPlan[overKey];
    }
  }
  for (const mPlan of Object.values(tactics.matchupPlans)) {
    if (mPlan.preferredBowlerId && leavingIds.has(mPlan.preferredBowlerId)) {
      delete mPlan.preferredBowlerId;
    }
  }

  return {
    captainPlayerId: team.captainPlayerId && leavingIds.has(team.captainPlayerId) ? null : team.captainPlayerId,
    viceCaptainPlayerId:
      team.viceCaptainPlayerId && leavingIds.has(team.viceCaptainPlayerId) ? null : team.viceCaptainPlayerId,
    wicketkeeperPlayerId:
      team.wicketkeeperPlayerId && leavingIds.has(team.wicketkeeperPlayerId) ? null : team.wicketkeeperPlayerId,
    playingXiJson: JSON.stringify(xi),
    impactSubsJson: JSON.stringify(subs),
    tacticsJson: JSON.stringify(tactics),
  };
}

export async function proposePlayerTrade(opts: {
  client: Client;
  guildId: string;
  seasonId: string;
  actorUserId: string;
  isAdmin: boolean;
  memberRoleIds?: string[];
  targetTeamCode: string;
  giveRaw?: string | null;
  getRaw?: string | null;
  cashRaw?: string | null;
  note?: string | null;
  fallbackChannelId?: string | null;
}): Promise<{ success: boolean; message: string; tradeId?: string; tradeChannelId?: string | null }> {
  const season = await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } });
  if (!season) return { success: false, message: '❌ Active season not found.' };
  if (!season.tradesEnabled) {
    return { success: false, message: '🔒 The **Trade Window** is currently closed by the Commissioner.' };
  }

  const auth = await resolveAuthorizedTeam(
    opts.seasonId,
    opts.actorUserId,
    opts.isAdmin,
    undefined,
    opts.memberRoleIds,
    'AUCTION'
  );
  if (!auth.team) {
    return { success: false, message: auth.error || '❌ Only Franchise Managers or Auction Co-Managers can propose trades.' };
  }

  const targetCode = resolveTeamCode(opts.targetTeamCode);
  if (!targetCode) {
    return { success: false, message: `❌ Unknown target IPL team \`${opts.targetTeamCode}\`.` };
  }
  if (targetCode === auth.team.code) {
    return { success: false, message: '❌ You cannot trade with your own franchise!' };
  }

  const [proposer, target] = await Promise.all([
    prisma.franchiseTeam.findUnique({
      where: { id: auth.team.id },
      include: { roster: { include: { player: true } } },
    }),
    prisma.franchiseTeam.findUnique({
      where: { seasonId_code: { seasonId: opts.seasonId, code: targetCode } },
      include: { roster: { include: { player: true } } },
    }),
  ]);
  if (!proposer || !target) return { success: false, message: '❌ Could not load both franchises.' };

  const cashParsed = parseSignedCurrencyDeltaLakhs(opts.cashRaw);
  if (!cashParsed.ok) return { success: false, message: cashParsed.error };

  const giveQueries = parseTradePlayerNames(opts.giveRaw);
  const getQueries = parseTradePlayerNames(opts.getRaw);

  const giveRes = resolveRosterPlayersByQueries(proposer.code, proposer.roster, giveQueries);
  if (!giveRes.ok) return { success: false, message: giveRes.error };

  const getRes = resolveRosterPlayersByQueries(target.code, target.roster, getQueries);
  if (!getRes.ok) return { success: false, message: getRes.error };

  const check = validatePostTradeConstraints({
    season,
    proposer,
    target,
    giveRows: giveRes.matched,
    getRows: getRes.matched,
    cashDeltaLakhs: cashParsed.value,
  });
  if (!check.ok) return { success: false, message: check.error };

  // Prevent overlapping PENDING offers on the exact same players so funds & rosters stay clean
  const involvedIds = new Set([
    ...giveRes.matched.map((r) => r.playerId),
    ...getRes.matched.map((r) => r.playerId),
  ]);
  const pendingExisting = await prisma.playerTrade.findMany({
    where: {
      seasonId: opts.seasonId,
      status: 'PENDING',
      OR: [
        { proposerTeamId: { in: [proposer.id, target.id] } },
        { targetTeamId: { in: [proposer.id, target.id] } },
      ],
    },
  });
  for (const p of pendingExisting) {
    const pIds = new Set([...parseJsonIdList(p.offeredPlayerIdsJson), ...parseJsonIdList(p.requestedPlayerIdsJson)]);
    for (const id of involvedIds) {
      if (pIds.has(id)) {
        const clashName =
          giveRes.matched.find((r) => r.playerId === id)?.player.name ||
          getRes.matched.find((r) => r.playerId === id)?.player.name ||
          'That player';
        return {
          success: false,
          message: `❌ **${clashName}** is already in an active \`PENDING\` trade (\`${p.id}\`). Resolve or withdraw it first.`,
        };
      }
    }
  }

  const tradeChannelId = (await resolveTradeChannelId(opts.client, opts.guildId)) || opts.fallbackChannelId || null;

  const trade = await prisma.playerTrade.create({
    data: {
      seasonId: opts.seasonId,
      guildId: opts.guildId,
      proposerTeamId: proposer.id,
      targetTeamId: target.id,
      proposerUserId: opts.actorUserId,
      offeredPlayerIdsJson: JSON.stringify(giveRes.matched.map((r) => r.playerId)),
      requestedPlayerIdsJson: JSON.stringify(getRes.matched.map((r) => r.playerId)),
      cashDeltaLakhs: cashParsed.value,
      note: opts.note?.trim().slice(0, 300) || null,
      status: 'PENDING',
      channelId: tradeChannelId,
    },
  });

  const payload = buildTradeOfferEmbedAndButtons({
    tradeId: trade.id,
    status: 'PENDING',
    proposer,
    target,
    giveRows: giveRes.matched,
    getRows: getRes.matched,
    cashDeltaLakhs: cashParsed.value,
    proposerSpendDelta: check.proposerSpendDelta,
    note: trade.note,
    proposerUserId: opts.actorUserId,
  });

  const targetOwnerId = getEffectiveBidderId(target) || target.managerId;
  const pingLine = targetOwnerId
    ? `🤝 <@${targetOwnerId}> (${target.emoji} **${target.name}**) — New trade proposal from ${proposer.emoji} **${proposer.code}**!`
    : `🤝 ${target.emoji} **${target.name}** — New trade proposal from ${proposer.emoji} **${proposer.code}**!`;

  if (tradeChannelId) {
    const ch = (await opts.client.channels.fetch(tradeChannelId).catch(() => null)) as TextBasedChannel | null;
    if (ch && 'send' in ch) {
      const sent = await ch
        .send({
          content: pingLine,
          embeds: [payload.embed],
          components: payload.components,
          allowedMentions: targetOwnerId ? { users: [targetOwnerId] } : undefined,
        })
        .catch(() => null);
      if (sent) {
        await prisma.playerTrade.update({ where: { id: trade.id }, data: { messageId: sent.id } }).catch(() => {});
      }
    }
  }

  return {
    success: true,
    tradeId: trade.id,
    tradeChannelId,
    message:
      `🤝 **Trade Proposal \`${trade.id}\` Sent!**\n` +
      `• **Deal:** ${proposer.emoji} **${proposer.code}** ⇄ ${target.emoji} **${target.code}**\n` +
      (tradeChannelId ? `• **Posted in:** <#${tradeChannelId}>\n` : '') +
      `• Target manager can click **✅ Accept** or run \`/trade accept id:${trade.id}\`.`,
  };
}

export async function respondToPlayerTrade(opts: {
  client: Client;
  guildId: string;
  seasonId: string;
  tradeId: string;
  action: 'ACCEPT' | 'REJECT' | 'CANCEL';
  actorUserId: string;
  isAdmin: boolean;
  memberRoleIds?: string[];
}): Promise<{
  success: boolean;
  message: string;
  updatePayload?: {
    content?: string;
    embeds: EmbedBuilder[];
    components: ActionRowBuilder<ButtonBuilder>[];
  };
}> {
  const trade = await prisma.playerTrade.findUnique({
    where: { id: opts.tradeId },
    include: {
      season: true,
      proposerTeam: true,
      targetTeam: true,
    },
  });
  if (!trade || trade.seasonId !== opts.seasonId) {
    return { success: false, message: `❌ Trade \`${opts.tradeId}\` not found in the active season.` };
  }
  if (trade.status !== 'PENDING') {
    return { success: false, message: `ℹ️ Trade \`${trade.id}\` is already **${trade.status}**.` };
  }

  const requiredTeam = opts.action === 'CANCEL' ? trade.proposerTeam : trade.targetTeam;
  const auth = await resolveAuthorizedTeam(
    opts.seasonId,
    opts.actorUserId,
    opts.isAdmin,
    requiredTeam.code,
    opts.memberRoleIds,
    'AUCTION'
  );
  if (!auth.team || auth.team.id !== requiredTeam.id) {
    const verb = opts.action === 'CANCEL' ? 'withdraw' : opts.action === 'ACCEPT' ? 'accept' : 'reject';
    return {
      success: false,
      message: `❌ Only ${requiredTeam.emoji} **${requiredTeam.name}**'s Manager / Auction Co-Manager (or Commissioner) can ${verb} this trade.`,
    };
  }

  const offeredIds = parseJsonIdList(trade.offeredPlayerIdsJson);
  const requestedIds = parseJsonIdList(trade.requestedPlayerIdsJson);

  const [proposerFull, targetFull] = await Promise.all([
    prisma.franchiseTeam.findUniqueOrThrow({
      where: { id: trade.proposerTeamId },
      include: { roster: { include: { player: true } } },
    }),
    prisma.franchiseTeam.findUniqueOrThrow({
      where: { id: trade.targetTeamId },
      include: { roster: { include: { player: true } } },
    }),
  ]);

  const giveRows = offeredIds
    .map((pid) => proposerFull.roster.find((r) => r.playerId === pid))
    .filter((r): r is RosterWithPlayer => Boolean(r));
  const getRows = requestedIds
    .map((pid) => targetFull.roster.find((r) => r.playerId === pid))
    .filter((r): r is RosterWithPlayer => Boolean(r));

  if (opts.action === 'REJECT' || opts.action === 'CANCEL') {
    const newStatus = opts.action === 'REJECT' ? 'REJECTED' : 'CANCELLED';
    await prisma.playerTrade.update({
      where: { id: trade.id },
      data: { status: newStatus, respondedByUserId: opts.actorUserId, resolvedAt: new Date() },
    });

    const giveVal = giveRows.reduce((s, r) => s + r.priceLakhs, 0);
    const getVal = getRows.reduce((s, r) => s + r.priceLakhs, 0);
    const payload = buildTradeOfferEmbedAndButtons({
      tradeId: trade.id,
      status: newStatus,
      proposer: proposerFull,
      target: targetFull,
      giveRows,
      getRows,
      cashDeltaLakhs: trade.cashDeltaLakhs,
      proposerSpendDelta: getVal - giveVal + trade.cashDeltaLakhs,
      note: trade.note,
      proposerUserId: trade.proposerUserId,
      respondedByUserId: opts.actorUserId,
    });

    await syncTradeMessageInChannel(opts.client, trade.channelId, trade.messageId, payload);
    return {
      success: true,
      message: `${newStatus === 'REJECTED' ? '❌' : '🗑️'} Trade \`${trade.id}\` marked **${newStatus}**.`,
      updatePayload: {
        content: undefined,
        embeds: [payload.embed],
        components: payload.components,
      },
    };
  }

  // ACCEPT -> Execute atomically inside interactive transaction
  if (!trade.season.tradesEnabled) {
    return { success: false, message: '🔒 The **Trade Window** is currently closed by the Commissioner.' };
  }

  const txResult = await prisma.$transaction(async (tx) => {
    const freshTrade = await tx.playerTrade.findUnique({ where: { id: trade.id } });
    if (!freshTrade || freshTrade.status !== 'PENDING') {
      return { ok: false as const, message: 'ℹ️ This trade was already resolved.' };
    }

    const [freshProp, freshTarg] = await Promise.all([
      tx.franchiseTeam.findUniqueOrThrow({
        where: { id: trade.proposerTeamId },
        include: { roster: { include: { player: true } } },
      }),
      tx.franchiseTeam.findUniqueOrThrow({
        where: { id: trade.targetTeamId },
        include: { roster: { include: { player: true } } },
      }),
    ]);

    const txGiveRows: RosterWithPlayer[] = [];
    for (const pid of offeredIds) {
      const row = freshProp.roster.find((r) => r.playerId === pid);
      if (!row) {
        return { ok: false as const, message: `❌ One of **${freshProp.code}**'s offered players is no longer on their roster.` };
      }
      if (row.acquiredVia === 'ICON') {
        return { ok: false as const, message: `❌ Icon legend **${row.player.name}** cannot be traded.` };
      }
      txGiveRows.push(row);
    }

    const txGetRows: RosterWithPlayer[] = [];
    for (const pid of requestedIds) {
      const row = freshTarg.roster.find((r) => r.playerId === pid);
      if (!row) {
        return { ok: false as const, message: `❌ One of **${freshTarg.code}**'s requested players is no longer on their roster.` };
      }
      if (row.acquiredVia === 'ICON') {
        return { ok: false as const, message: `❌ Icon legend **${row.player.name}** cannot be traded.` };
      }
      txGetRows.push(row);
    }

    const check = validatePostTradeConstraints({
      season: trade.season,
      proposer: freshProp,
      target: freshTarg,
      giveRows: txGiveRows,
      getRows: txGetRows,
      cashDeltaLakhs: trade.cashDeltaLakhs,
    });
    if (!check.ok) {
      return { ok: false as const, message: check.error };
    }

    // Move offered players: proposer -> target
    for (const r of txGiveRows) {
      await tx.teamRosterPlayer.update({
        where: { id: r.id },
        data: {
          teamId: freshTarg.id,
          acquiredVia: 'TRADE',
          retentionSlot: null,
        },
      });
    }

    // Move requested players: target -> proposer
    for (const r of txGetRows) {
      await tx.teamRosterPlayer.update({
        where: { id: r.id },
        data: {
          teamId: freshProp.id,
          acquiredVia: 'TRADE',
          retentionSlot: null,
        },
      });
    }

    const propLeaving = new Set(txGiveRows.map((r) => r.playerId));
    const targLeaving = new Set(txGetRows.map((r) => r.playerId));

    const updatedProp = await tx.franchiseTeam.update({
      where: { id: freshProp.id },
      data: {
        spentLakhs: check.proposerNewSpent,
        ...stripPlayersFromTeamPlanning(freshProp, propLeaving),
      },
    });
    const updatedTarg = await tx.franchiseTeam.update({
      where: { id: freshTarg.id },
      data: {
        spentLakhs: check.targetNewSpent,
        ...stripPlayersFromTeamPlanning(freshTarg, targLeaving),
      },
    });

    await tx.playerTrade.update({
      where: { id: trade.id },
      data: {
        status: 'COMPLETED',
        respondedByUserId: opts.actorUserId,
        resolvedAt: new Date(),
      },
    });

    // Auto-expire any other PENDING trade touching the players just moved
    const movedPlayerIds = [...propLeaving, ...targLeaving];
    if (movedPlayerIds.length > 0) {
      const otherPending = await tx.playerTrade.findMany({
        where: {
          seasonId: trade.seasonId,
          status: 'PENDING',
          id: { not: trade.id },
        },
      });
      for (const other of otherPending) {
        const ids = new Set([
          ...parseJsonIdList(other.offeredPlayerIdsJson),
          ...parseJsonIdList(other.requestedPlayerIdsJson),
        ]);
        if (movedPlayerIds.some((pid) => ids.has(pid))) {
          await tx.playerTrade.update({
            where: { id: other.id },
            data: { status: 'EXPIRED', resolvedAt: new Date() },
          });
        }
      }
    }

    return {
      ok: true as const,
      giveRows: txGiveRows,
      getRows: txGetRows,
      proposerSpendDelta: check.proposerSpendDelta,
      proposerRemLakhs: trade.season.totalPurseLakhs - updatedProp.spentLakhs,
      targetRemLakhs: trade.season.totalPurseLakhs - updatedTarg.spentLakhs,
    };
  }, PRISMA_INTERACTIVE_TX_OPTS);

  if (!txResult.ok) {
    return { success: false, message: txResult.message };
  }

  const payload = buildTradeOfferEmbedAndButtons({
    tradeId: trade.id,
    status: 'COMPLETED',
    proposer: proposerFull,
    target: targetFull,
    giveRows: txResult.giveRows,
    getRows: txResult.getRows,
    cashDeltaLakhs: trade.cashDeltaLakhs,
    proposerSpendDelta: txResult.proposerSpendDelta,
    note: trade.note,
    proposerUserId: trade.proposerUserId,
    respondedByUserId: opts.actorUserId,
  });

  await syncTradeMessageInChannel(opts.client, trade.channelId, trade.messageId, payload);

  await logTradeTrackerEvent({
    client: opts.client,
    guildId: opts.guildId,
    tradeId: trade.id,
    proposer: proposerFull,
    target: targetFull,
    giveNames: txResult.giveRows.map((r) => `${r.player.name} (${formatLakhs(r.priceLakhs)})`),
    getNames: txResult.getRows.map((r) => `${r.player.name} (${formatLakhs(r.priceLakhs)})`),
    cashDeltaLakhs: trade.cashDeltaLakhs,
    proposerSpendDelta: txResult.proposerSpendDelta,
    proposerRemLakhs: txResult.proposerRemLakhs,
    targetRemLakhs: txResult.targetRemLakhs,
  });

  return {
    success: true,
    message:
      `✅ **Trade Complete!** ${proposerFull.emoji} **${proposerFull.code}** ⇄ ${targetFull.emoji} **${targetFull.code}**\n` +
      `• **${proposerFull.code} Purse Left:** **${formatLakhs(txResult.proposerRemLakhs)}** • **${targetFull.code} Purse Left:** **${formatLakhs(txResult.targetRemLakhs)}**`,
    updatePayload: {
      content: undefined,
      embeds: [payload.embed],
      components: payload.components,
    },
  };
}

async function syncTradeMessageInChannel(
  client: Client,
  channelId: string | null,
  messageId: string | null,
  payload: { embed: EmbedBuilder; components: ActionRowBuilder<ButtonBuilder>[] }
) {
  if (!channelId || !messageId) return;
  try {
    const ch = (await client.channels.fetch(channelId).catch(() => null)) as TextBasedChannel | null;
    if (!ch || !('messages' in ch)) return;
    const msg = await ch.messages.fetch(messageId).catch(() => null);
    if (msg) {
      await msg
        .edit({
          embeds: [payload.embed],
          components: payload.components,
        })
        .catch(() => {});
    }
  } catch {
    // Non-critical UI refresh failure
  }
}

export async function buildTradeListEmbed(seasonId: string, teamFilter?: string): Promise<EmbedBuilder> {
  const normFilter = teamFilter ? resolveTeamCode(teamFilter) : null;
  const season = await prisma.leagueSeason.findUnique({ where: { id: seasonId } });

  const [teams, allTrades] = await Promise.all([
    prisma.franchiseTeam.findMany({
      where: { seasonId },
      include: { roster: { include: { player: true } } },
    }),
    prisma.playerTrade.findMany({
      where: { seasonId, status: { in: ['PENDING', 'COMPLETED'] } },
      include: { proposerTeam: true, targetTeam: true },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
  ]);

  const playerLookup = new Map<string, string>();
  for (const t of teams) {
    for (const r of t.roster) {
      playerLookup.set(r.playerId, r.player.name);
    }
  }
  const missingPlayerIds = new Set<string>();
  for (const tr of allTrades) {
    for (const id of [...parseJsonIdList(tr.offeredPlayerIdsJson), ...parseJsonIdList(tr.requestedPlayerIdsJson)]) {
      if (!playerLookup.has(id)) missingPlayerIds.add(id);
    }
  }
  if (missingPlayerIds.size > 0) {
    const extraPlayers = await prisma.cricketPlayer.findMany({
      where: { id: { in: Array.from(missingPlayerIds) } },
      select: { id: true, name: true },
    });
    for (const p of extraPlayers) playerLookup.set(p.id, p.name);
  }

  const filtered = normFilter
    ? allTrades.filter((tr) => tr.proposerTeam.code === normFilter || tr.targetTeam.code === normFilter)
    : allTrades;

  const pending = filtered.filter((t) => t.status === 'PENDING');
  const completed = filtered.filter((t) => t.status === 'COMPLETED').slice(0, 6);

  const fmtLine = (tr: (typeof allTrades)[number]) => {
    const giveNames = parseJsonIdList(tr.offeredPlayerIdsJson).map((id) => playerLookup.get(id) || id);
    const getNames = parseJsonIdList(tr.requestedPlayerIdsJson).map((id) => playerLookup.get(id) || id);
    const cashStr =
      tr.cashDeltaLakhs > 0
        ? ` (+${formatLakhs(tr.cashDeltaLakhs)} → ${tr.targetTeam.code})`
        : tr.cashDeltaLakhs < 0
        ? ` (+${formatLakhs(Math.abs(tr.cashDeltaLakhs))} → ${tr.proposerTeam.code})`
        : '';
    return (
      `\`${tr.id}\` ${tr.proposerTeam.emoji} **${tr.proposerTeam.code}** (${giveNames.length ? giveNames.join(', ') : 'Cash'})` +
      ` ⇄ ${tr.targetTeam.emoji} **${tr.targetTeam.code}** (${getNames.length ? getNames.join(', ') : 'Cash'})${cashStr}`
    );
  };

  return new EmbedBuilder()
    .setColor(season?.tradesEnabled ? '#F59E0B' : '#64748B')
    .setTitle(
      `🤝 IPL Trade Window${normFilter ? ` — ${normFilter}` : ''} (${season?.tradesEnabled ? '🟢 OPEN' : '🔒 CLOSED'})`
    )
    .addFields(
      {
        name: `⏳ Pending Proposals (${pending.length})`,
        value: pending.length > 0 ? pending.slice(0, 10).map(fmtLine).join('\n') : '*No pending trade offers.*',
      },
      {
        name: `✅ Recent Completed Trades (${completed.length})`,
        value: completed.length > 0 ? completed.map(fmtLine).join('\n') : '*No completed trades yet.*',
      }
    )
    .setFooter({ text: 'Use /trade propose, /trade accept id:<id>, /trade reject id:<id>, or /trade cancel id:<id>' })
    .setTimestamp();
}

export function buildTradeHubBoardEmbed(tradeChannelId?: string | null): EmbedBuilder {
  return new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle('🤝 CRICVERSE IPL TRADE WINDOW')
    .setDescription(
      `Negotiate and complete official **Player Swaps** & **All-Cash Transfers**${tradeChannelId ? ` right here in <#${tradeChannelId}>` : ''}!`
    )
    .addFields(
      {
        name: '📋 Trade Commands',
        value:
          '• `/trade propose team:<TEAM> [give:<names>] [get:<names>] [cash:<±amount>] [note:<text>]`\n' +
          '• `-trade propose <TEAM> give:<names> | get:<names> | cash:<amt>`\n' +
          '• `/trade accept id:<tradeId>` / `/trade reject id:<tradeId>` / `/trade cancel id:<tradeId>` (or click buttons!)\n' +
          '• `/trade list [team]` — View open & completed trades',
      },
      {
        name: '⚖️ League Trade Rules',
        value:
          '• **Contract + Cash Accounting:** Both teams automatically absorb the received players\' ₹ contract prices (`±` any extra `cash` fee), keeping total league purse balanced!\n' +
          '• **Caps Enforced:** Max **25** squad, max **8 Overseas**, minimum **15** floor once filled, plus `₹20L/slot` empty-slot reserve protection.\n' +
          '• **👑 Franchise Icons Protected:** Icon Legends (`acquiredVia: ICON`) cannot be traded.',
      }
    )
    .setFooter({ text: 'CricVerse IPL Trade Commission' });
}
