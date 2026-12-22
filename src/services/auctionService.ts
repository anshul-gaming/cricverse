import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type Client,
  type TextBasedChannel,
} from 'discord.js';
import { prisma } from '../database/prisma.js';
import {
  AUCTION_SET_LABELS,
  AUCTION_SET_ORDER,
  DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS,
  DEFAULT_MAX_UNCAPPED_RETENTIONS,
  DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS,
  ICON_AUCTION_SET,
  MAX_UNSOLD_NOMINATIONS_PER_TEAM,
  PRISMA_INTERACTIVE_TX_OPTS,
  classifyCoreRetentionBucket,
  computeMaxSafeSpendLakhs,
  nextBidIncrementLakhs,
  resolveAuctionSetKey,
} from '../config/constants.js';
import {
  analyzeTeamAuctionState,
  evaluatePlayerFitForTeam,
  getSmartCandidatePoolPlayers,
} from './auctionAiHelperService.js';
import { resolveAuthorizedTeam } from './squadService.js';
import {
  logSoldTrackerEvent,
  logUnsoldTrackerEvent,
  resolveAuctionTrackerChannelId,
} from './auctionLogService.js';
import { resolveTeamCode } from '../config/teams.js';
import {
  formatBowlingStyleLabel,
  formatLakhs,
  formatPlayerRoleTag,
  formatStatBar,
} from '../utils/formatters.js';
import { logger } from '../utils/logger.js';
import { findPlayerByQuery } from './playerService.js';
import {
  getEffectiveBidderId,
  resolveAuthorizedAuctionBidder,
  syncAllSeasonBidders,
} from './registrationService.js';
import { computeTeamRtmAvailabilityFromRoster } from './retentionService.js';
import { syncTeamRtmCardsForSeason } from './seasonService.js';
import { renderIplPlayerStatsCard } from '../renderers/statsAndPlayerRenderer.js';

interface BidHistoryItem {
  teamCode: string;
  teamEmoji: string;
  amountLakhs: number;
  userId: string;
}

interface SeasonAuctionLoopState {
  continuous: boolean;
  setFilter?: string;
  activePool?: string;
  startedByUserId?: string;
  running: boolean;
  countdownVersion: number;
  inactivityTimer?: NodeJS.Timeout;
  nextLotTimer?: NodeJS.Timeout;
  channelId: string;
  guildId: string;
}

interface RtmSession {
  lotId: string;
  seasonId: string;
  channelId: string;
  messageId: string | null;
  prevTeamId: string;
  prevTeamCode: string;
  prevTeamName: string;
  prevTeamEmoji: string;
  prevTeamColorHex: string;
  prevTeamRoleId: string | null;
  winningTeamId: string;
  winningTeamCode: string;
  winningTeamName: string;
  winningTeamEmoji: string;
  winningTeamColorHex: string;
  winningTeamRoleId: string | null;
  playerName: string;
  baseWinningBidLakhs: number;
  counterBidLakhs: number;
  phase: 'DECIDE_RTM' | 'COUNTER_RAISE' | 'FINAL_MATCH';
  timer: NodeJS.Timeout;
}

const activeTimers = new Map<string, NodeJS.Timeout>();
const activeSeasonLoops = new Map<string, SeasonAuctionLoopState>();
const activeRtmSessions = new Map<string, RtmSession>();
const inFlightBidsBySeason = new Map<string, number>();

function getOrCreateLoopState(seasonId: string, guildId: string, channelId: string): SeasonAuctionLoopState {
  const existing = activeSeasonLoops.get(seasonId);
  if (existing) {
    existing.guildId = guildId;
    existing.channelId = channelId;
    return existing;
  }
  const created: SeasonAuctionLoopState = {
    continuous: false,
    running: false,
    countdownVersion: 0,
    channelId,
    guildId,
  };
  activeSeasonLoops.set(seasonId, created);
  return created;
}

function clearLotTimer(seasonId: string) {
  const t = activeTimers.get(seasonId);
  if (t) {
    clearTimeout(t);
    activeTimers.delete(seasonId);
  }
  const loop = activeSeasonLoops.get(seasonId);
  if (loop) {
    if (loop.inactivityTimer) {
      clearTimeout(loop.inactivityTimer);
      loop.inactivityTimer = undefined;
    }
    loop.countdownVersion++;
  }
}

export function stopContinuousAuction(seasonId: string): boolean {
  clearLotTimer(seasonId);
  const loop = activeSeasonLoops.get(seasonId);
  if (loop) {
    if (loop.nextLotTimer) {
      clearTimeout(loop.nextLotTimer);
      loop.nextLotTimer = undefined;
    }
    const wasRunning = loop.continuous || loop.running;
    loop.continuous = false;
    loop.running = false;
    loop.countdownVersion++;
    return wasRunning;
  }
  return false;
}

function clearRtmSession(lotId: string) {
  const sess = activeRtmSessions.get(lotId);
  if (sess) {
    clearTimeout(sess.timer);
    activeRtmSessions.delete(lotId);
  }
}

async function resolvePreviousTeamIdMapForSeason(seasonId: string): Promise<Map<string, string>> {
  const season = await prisma.leagueSeason.findUnique({ where: { id: seasonId } });
  const teams = await prisma.franchiseTeam.findMany({ where: { seasonId } });
  const teamIdByCode = new Map(teams.map((t) => [t.code, t.id]));

  const prevRosterCodeByPlayerId = new Map<string, string>();
  if (season && season.seasonNumber > 1) {
    const prevSeason = await prisma.leagueSeason.findFirst({
      where: { guildId: season.guildId, seasonNumber: season.seasonNumber - 1 },
    });
    if (prevSeason) {
      const prevRows = await prisma.teamRosterPlayer.findMany({
        where: { seasonId: prevSeason.id },
        include: { team: { select: { code: true } } },
      });
      for (const r of prevRows) {
        prevRosterCodeByPlayerId.set(r.playerId, r.team.code);
      }
    }
  }

  const allPlayers = await prisma.cricketPlayer.findMany({
    select: { id: true, defaultTeamCode: true },
  });
  const result = new Map<string, string>();
  for (const p of allPlayers) {
    const code = prevRosterCodeByPlayerId.get(p.id) || p.defaultTeamCode;
    if (code && teamIdByCode.has(code)) {
      result.set(p.id, teamIdByCode.get(code)!);
    }
  }
  return result;
}

function parseBidHistory(raw: string): BidHistoryItem[] {
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function buildAuctionPoolForSeason(seasonId: string, includeUnsold = false): Promise<number> {
  const retainedOrSold = await prisma.teamRosterPlayer.findMany({
    where: { seasonId },
    select: { playerId: true },
  });
  const ownedIds = new Set(retainedOrSold.map((r) => r.playerId));

  // Scrub any stale pre-retention/pre-icon lots so retained or drafted-icon players never appear in the auction queue
  if (ownedIds.size > 0) {
    await prisma.auctionLot.deleteMany({
      where: {
        seasonId,
        playerId: { in: Array.from(ownedIds) },
        status: { in: ['QUEUED', 'UNSOLD'] },
      },
    });
  }
  await prisma.auctionLot.deleteMany({
    where: {
      seasonId,
      auctionSet: ICON_AUCTION_SET,
      status: { in: ['QUEUED', 'UNSOLD'] },
    },
  });

  const prevTeamIdByPlayerId = await resolvePreviousTeamIdMapForSeason(seasonId);

  const existingLots = await prisma.auctionLot.findMany({
    where: { seasonId },
    select: { id: true, playerId: true, status: true, auctionSet: true, basePriceLakhs: true, previousTeamId: true },
  });
  const lotByPlayer = new Map(existingLots.map((l) => [l.playerId, l]));

  const allPlayers = (await prisma.cricketPlayer.findMany()).filter((p) => p.auctionSet !== ICON_AUCTION_SET);
  const playerById = new Map(allPlayers.map((p) => [p.id, p]));

  // Backfill previousTeamId, updated IPL auctionSet, & basePriceLakhs on queued lots if needed
  for (const l of existingLots) {
    if (l.status !== 'QUEUED') continue;
    const pSrc = playerById.get(l.playerId);
    const mappedPrev = !l.previousTeamId ? prevTeamIdByPlayerId.get(l.playerId) : undefined;
    const nextSet = pSrc && pSrc.auctionSet !== l.auctionSet ? pSrc.auctionSet : undefined;
    const nextBase = pSrc && pSrc.basePriceLakhs !== l.basePriceLakhs ? pSrc.basePriceLakhs : undefined;
    if (mappedPrev || nextSet || nextBase) {
      await prisma.auctionLot.update({
        where: { id: l.id },
        data: {
          ...(mappedPrev ? { previousTeamId: mappedPrev } : {}),
          ...(nextSet ? { auctionSet: nextSet } : {}),
          ...(nextBase ? { basePriceLakhs: nextBase } : {}),
        },
      });
    }
  }

  if (includeUnsold) {
    const resetRes = await prisma.auctionLot.updateMany({
      where: { seasonId, status: 'UNSOLD' },
      data: {
        status: 'QUEUED',
        currentBidLakhs: 0,
        highestTeamId: null,
        bidCount: 0,
        endsAt: null,
        bidHistoryJson: '[]',
      },
    });
    return resetRes.count;
  }

  const toQueue = allPlayers.filter((p) => !ownedIds.has(p.id) && !lotByPlayer.has(p.id));

  if (toQueue.length > 0) {
    await prisma.auctionLot.createMany({
      data: toQueue.map((p) => ({
        seasonId,
        playerId: p.id,
        auctionSet: p.auctionSet,
        basePriceLakhs: p.basePriceLakhs,
        previousTeamId: prevTeamIdByPlayerId.get(p.id) ?? null,
        currentBidLakhs: 0,
        status: 'QUEUED',
      })),
      skipDuplicates: true,
    });
  }

  return await prisma.auctionLot.count({ where: { seasonId, status: 'QUEUED' } });
}

export async function buildLiveLotEmbed(
  lotId: string,
  opts?: { renderCard?: boolean; keepAttachedCard?: boolean }
) {
  const lot = await prisma.auctionLot.findUnique({
    where: { id: lotId },
    include: {
      player: true,
      highestTeam: true,
      season: { include: { auctionState: true } },
    },
  });
  if (!lot) return null;

  const p = lot.player;
  const prevTeam = lot.previousTeamId
    ? await prisma.franchiseTeam.findUnique({
        where: { id: lot.previousTeamId },
        include: {
          roster: {
            where: { acquiredVia: { in: ['RETENTION', 'RTM'] } },
            include: { player: true },
          },
        },
      })
    : null;
  const setLabel = AUCTION_SET_LABELS[lot.auctionSet] || lot.auctionSet;
  const originTag = p.isOverseas ? `✈️ Overseas (${p.country})` : `🇮🇳 Indian${p.isUncapped ? ' (Uncapped)' : ' (Capped)'}`;
  const minNextBid =
    lot.highestTeamId && lot.currentBidLakhs > 0
      ? lot.currentBidLakhs + nextBidIncrementLakhs(lot.currentBidLakhs)
      : lot.basePriceLakhs;

  const history = parseBidHistory(lot.bidHistoryJson).slice(-5).reverse();
  const historyText =
    history.length > 0
      ? history.map((h) => `${h.teamEmoji} **${h.teamCode}** — ${formatLakhs(h.amountLakhs)}`).join('\n')
      : '*No bids placed yet — open at base price!*';

  const countdownLine =
    lot.status === 'ACTIVE' && lot.endsAt
      ? `⏱️ Gavel closes <t:${Math.floor(lot.endsAt.getTime() / 1000)}:R>`
      : lot.status === 'RTM_WINDOW'
      ? `🪪 **RIGHT TO MATCH (RTM) DECISION LIVE**${prevTeam ? ` — Waiting on ${prevTeam.emoji} **${prevTeam.code}**` : ''}`
      : lot.status === 'SOLD'
      ? `✅ **SOLD to ${lot.highestTeam?.emoji || ''} ${lot.highestTeam?.name || 'Franchise'} for ${formatLakhs(lot.currentBidLakhs)}!**`
      : lot.status === 'UNSOLD'
      ? '❌ **UNSOLD — Moves to Accelerated Unsold Pool**'
      : '⏸️ **Auction Paused**';

  let prevFranchiseLine = '';
  if (prevTeam) {
    let rtmStatusText = '';
    if (lot.season.rtmEnabled) {
      const lotBucket = classifyCoreRetentionBucket(p);
      const avail = computeTeamRtmAvailabilityFromRoster({
        teamCode: prevTeam.code,
        rtmCardsLeft: prevTeam.rtmCardsLeft,
        rtmEnabled: lot.season.rtmEnabled,
        maxOverseasRetentions: lot.season.maxOverseasRetentions,
        roster: prevTeam.roster,
      });
      rtmStatusText = avail.canRtmBucket(lotBucket)
        ? ` *(🪪 RTM Eligible — ${avail.slotsTag})*`
        : prevTeam.rtmCardsLeft > 0
        ? ` *(🚫 RTM Blocked — ${avail.blockedReasonForBucket(lotBucket)})*`
        : ` *(0 RTM Left)*`;
    }
    prevFranchiseLine = `\n**Previous Team:** ${prevTeam.emoji} **${prevTeam.code}**${rtmStatusText}`;
  }

  const embed = new EmbedBuilder()
    .setColor(lot.highestTeam?.colorHex ? (lot.highestTeam.colorHex as `#${string}`) : '#F59E0B')
    .setTitle(`🔨 MEGA AUCTION | ${p.name}`)
    .setDescription(
      `**Set:** ${setLabel} • **Origin:** ${originTag} • **Age:** ${p.age}\n` +
        `**Role:** ${formatPlayerRoleTag(p)} • **Bat:** ${p.battingHand} • **Bowl:** ${formatBowlingStyleLabel(p.bowlingStyle)}` +
        prevFranchiseLine +
        `\n> 💬 **Active Bidders (\`@🔨 Auction Bidder\`): type a bid number directly in this channel!**\n` +
        `> *Examples: \`2\` (₹2 Cr) • \`4.5\` (₹4.50 Cr) • \`50\` / \`50l\` (₹50 L) • \`150\` (₹1.50 Cr) — 1 Active Bidder per franchise*\n\n` +
        `${countdownLine}`
    )
    .addFields(
      {
        name: '📊 0–100 Scouting Ratings',
        value:
          `\`\`\`\n` +
          `OVR ${String(p.overallRating).padStart(2, ' ')} ${formatStatBar(p.overallRating)}   BAT ${String(p.battingOvr).padStart(2, ' ')}   BWL ${String(p.bowlingOvr).padStart(2, ' ')}\n` +
          `FLD ${String(p.fieldingOvr).padStart(2, ' ')} ${formatStatBar(p.fieldingOvr)}   WK  ${String(p.keepingOvr).padStart(2, ' ')}   TMP ${String(p.temperament).padStart(2, ' ')}\n` +
          `PaceBat ${p.batVsPace} | SpinBat ${p.batVsSpin} | Power ${p.batPower} | Timing ${p.batTiming}\n` +
          (p.bowlingCategory === 'FAST'
            ? `Speed ${p.paceSpeed} | Swing ${p.paceSwing} | Death ${p.paceDeath}\n`
            : p.bowlingCategory === 'SPIN'
            ? `Turn ${p.spinTurn} | SpinCtrl ${p.spinControl}\n`
            : '') +
          `\`\`\``,
      },
      {
        name: '💰 Base Price',
        value: `**${formatLakhs(lot.basePriceLakhs)}**`,
        inline: true,
      },
      {
        name: '🏷️ Current Highest Bid',
        value:
          lot.highestTeamId && lot.currentBidLakhs > 0
            ? `**${formatLakhs(lot.currentBidLakhs)}**\n${lot.highestTeam?.emoji || ''} **${lot.highestTeam?.code || ''}**`
            : `**None Yet** (Opens ${formatLakhs(lot.basePriceLakhs)})`,
        inline: true,
      },
      {
        name: '➡️ Min Next Bid',
        value: `**${formatLakhs(minNextBid)}**`,
        inline: true,
      },
      {
        name: '📜 Recent Bid Log',
        value: historyText,
      }
    )
    .setFooter({ text: `CricVerse Number-Only Auction • Lot ID: ${lot.id.slice(-8)}` })
    .setTimestamp();

  const files: AttachmentBuilder[] = [];
  const fileName = `auction_lot_${p.slug}.png`;
  if (opts?.renderCard) {
    const cardBuf = await renderIplPlayerStatsCard({
      player: p,
      priceLakhs: lot.currentBidLakhs > 0 ? lot.currentBidLakhs : lot.basePriceLakhs,
      teamCode: lot.highestTeam?.code,
      teamName: lot.highestTeam?.name,
      teamLogoUrl: lot.highestTeam?.logoUrl,
    }).catch(() => null);
    if (cardBuf) {
      files.push(new AttachmentBuilder(cardBuf, { name: fileName }));
      embed.setImage(`attachment://${fileName}`);
    }
  } else if (opts?.keepAttachedCard) {
    // Preserve original `attachment://` binding so Discord never detaches it outside the embed on edit
    embed.setImage(`attachment://${fileName}`);
  }

  const disabled = lot.status !== 'ACTIVE';
  const adminRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`auc:sold:${lot.id}`)
      .setLabel('Sell Player Now (Admin)')
      .setStyle(ButtonStyle.Success)
      .setEmoji('✅')
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`auc:unsold:${lot.id}`)
      .setLabel('Skip / Unsold (Admin)')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('⏭️')
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`auc:pause:${lot.id}`)
      .setLabel(lot.season.auctionState?.status === 'PAUSED' ? 'Resume (Admin)' : 'Pause / Stop (Admin)')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('⏸️')
  );

  return { embed, files, components: lot.status === 'ACTIVE' ? [adminRow] : [], lot };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForInFlightBids(seasonId: string, maxWaitMs = 3000): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  while ((inFlightBidsBySeason.get(seasonId) ?? 0) > 0 && Date.now() < deadline) {
    await wait(50);
  }
}

async function waitAbortable(seasonId: string, myVersion: number, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const loop = activeSeasonLoops.get(seasonId);
    if (!loop || loop.countdownVersion !== myVersion) return false;
    await wait(Math.min(120, Math.max(20, end - Date.now())));
  }
  await waitForInFlightBids(seasonId, 3000);
  const loop = activeSeasonLoops.get(seasonId);
  return Boolean(loop && loop.countdownVersion === myVersion);
}

async function runGavelCountdown(client: Client, seasonId: string, lotId: string, myVersion: number) {
  const loop = activeSeasonLoops.get(seasonId);
  if (!loop || loop.countdownVersion !== myVersion) return;

  const lot = await prisma.auctionLot.findUnique({
    where: { id: lotId },
    include: {
      player: true,
      highestTeam: true,
      season: { include: { auctionState: true } },
    },
  });
  if (!lot || lot.status !== 'ACTIVE' || lot.season.auctionState?.status === 'PAUSED') return;

  // Guard: if a bid extended endsAt beyond the countdown start, wait until the true gavel window
  const remainingUntilEnd = lot.endsAt ? lot.endsAt.getTime() - Date.now() : 0;
  if (remainingUntilEnd > 10_000) {
    await scheduleLotAutoClose(client, seasonId, lotId, remainingUntilEnd, loop.guildId, loop.channelId);
    return;
  }

  const ch = (await client.channels.fetch(loop.channelId).catch(() => null)) as TextBasedChannel | null;
  if (!ch || !('send' in ch)) {
    await settleActiveLot(client, seasonId, lotId, 'TIMER');
    return;
  }

  const history = parseBidHistory(lot.bidHistoryJson);
  const lastBid = history.length > 0 ? history[history.length - 1] : null;

  if (lot.highestTeam && lot.currentBidLakhs > 0) {
    const bidderMention = lastBid?.userId ? `<@${lastBid.userId}> ` : '';
    await ch
      .send(
        `⏳ **Going Once... Selling **${lot.player.name}** to ${bidderMention}(${lot.highestTeam.emoji} **${lot.highestTeam.code}**) for **${formatLakhs(lot.currentBidLakhs)}**...**`
      )
      .catch(() => {});
  } else {
    await ch.send(`⏭️ **No bids received. Going Once... Passing **${lot.player.name}**...**`).catch(() => {});
  }

  if (!(await waitAbortable(seasonId, myVersion, 2800))) return;
  await ch.send('**3...**').catch(() => {});
  if (!(await waitAbortable(seasonId, myVersion, 1800))) return;
  await ch.send('**2...**').catch(() => {});
  if (!(await waitAbortable(seasonId, myVersion, 1800))) return;
  await ch.send('**1...**').catch(() => {});
  if (!(await waitAbortable(seasonId, myVersion, 1500))) return;

  await settleActiveLot(client, seasonId, lotId, 'TIMER');
}

async function scheduleLotAutoClose(client: Client, seasonId: string, lotId: string, delayMs: number, guildId?: string, channelId?: string) {
  const lotMeta =
    guildId && channelId
      ? { guildId, channelId }
      : await prisma.auctionLot.findUnique({ where: { id: lotId }, select: { season: { select: { guildId: true } }, channelId: true } }).then((x) => ({
          guildId: x?.season?.guildId || '',
          channelId: x?.channelId || '',
        }));
  const loop = getOrCreateLoopState(seasonId, lotMeta.guildId, lotMeta.channelId);
  if (loop.inactivityTimer) {
    clearTimeout(loop.inactivityTimer);
    loop.inactivityTimer = undefined;
  }
  const prevT = activeTimers.get(seasonId);
  if (prevT) {
    clearTimeout(prevT);
    activeTimers.delete(seasonId);
  }
  loop.countdownVersion++;
  const version = loop.countdownVersion;

  // Trigger the LeagueMaster Going Once -> 3 -> 2 -> 1 sequence so final hammer finishes cleanly near endsAt
  const idleWaitMs = Math.max(2000, delayMs - 8000);
  const timer = setTimeout(() => {
    runGavelCountdown(client, seasonId, lotId, version).catch((err) =>
      logger.error({ err, seasonId, lotId }, 'Error running auction gavel countdown')
    );
  }, idleWaitMs);
  loop.inactivityTimer = timer;
  activeTimers.set(seasonId, timer);
}

async function postTeamPursesSummary(client: Client, seasonId: string, channelId: string) {
  const ch = (await client.channels.fetch(channelId).catch(() => null)) as TextBasedChannel | null;
  if (!ch || !('send' in ch)) return;

  const [season, teams, counts] = await Promise.all([
    prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
    prisma.franchiseTeam.findMany({ where: { seasonId }, orderBy: { code: 'asc' } }),
    prisma.teamRosterPlayer.groupBy({ by: ['teamId'], where: { seasonId }, _count: true }),
  ]);
  if (!season) return;

  const cntMap = new Map(counts.map((c) => [c.teamId, c._count]));
  const lines = teams.map((t) => {
    const rem = Math.max(0, t.totalPurseLakhs - t.spentLakhs);
    const cnt = cntMap.get(t.id) ?? 0;
    const rtmPart = season.rtmEnabled ? ` | 🪪 **${t.rtmCardsLeft}**` : '';
    return `${t.emoji} **${t.code.padEnd(4)}** — **${formatLakhs(rem)}** • Squad **${cnt}/${season.maxSquadSize}**${rtmPart}`;
  });

  const purseEmbed = new EmbedBuilder()
    .setColor('#0EA5E9')
    .setTitle('💼 Current Team Purses & Squads')
    .setDescription(lines.join('\n'));
  await ch.send({ embeds: [purseEmbed] }).catch(() => {});
}

async function findNextQueuedPool(
  seasonId: string,
  afterSetKey?: string
): Promise<{ setKey: string; count: number } | null> {
  const counts = await prisma.auctionLot.groupBy({
    by: ['auctionSet'],
    where: { seasonId, status: 'QUEUED' },
    _count: { _all: true },
  });
  const countMap = new Map(counts.map((c) => [c.auctionSet, c._count._all]));
  if (countMap.size === 0) return null;

  const order = [...AUCTION_SET_ORDER] as string[];
  const startIdx = afterSetKey ? Math.max(0, order.indexOf(afterSetKey) + 1) : 0;
  const searchOrder = [...order.slice(startIdx), ...order.slice(0, startIdx)];
  for (const key of searchOrder) {
    const cnt = countMap.get(key) ?? 0;
    if (cnt > 0) return { setKey: key, count: cnt };
  }

  const firstAny = counts[0];
  return firstAny ? { setKey: firstAny.auctionSet, count: firstAny._count._all } : null;
}

async function pickRandomQueuedLotFromPool(seasonId: string, setKey: string) {
  const ownedRows = await prisma.teamRosterPlayer.findMany({
    where: { seasonId },
    select: { playerId: true },
  });
  const ownedIds = ownedRows.map((r) => r.playerId);
  if (ownedIds.length > 0) {
    await prisma.auctionLot.deleteMany({
      where: { seasonId, playerId: { in: ownedIds }, status: 'QUEUED' },
    });
  }
  const lots = await prisma.auctionLot.findMany({
    where: { seasonId, status: 'QUEUED', auctionSet: setKey },
  });
  if (lots.length === 0) return null;
  return lots[Math.floor(Math.random() * lots.length)];
}

export async function announceAuctionPoolStart(
  client: Client,
  guildId: string,
  seasonId: string,
  channelId: string,
  setKey: string,
  opts?: { isAcceleratedUnsold?: boolean }
): Promise<void> {
  const ch = (await client.channels.fetch(channelId).catch(() => null)) as TextBasedChannel | null;
  if (!ch || !('send' in ch)) return;

  const [cfg, poolCount, trackerId] = await Promise.all([
    prisma.guildConfig.findUnique({ where: { guildId }, select: { bidderRoleId: true } }),
    prisma.auctionLot.count({ where: { seasonId, status: 'QUEUED', auctionSet: setKey } }),
    resolveAuctionTrackerChannelId(client, guildId),
  ]);

  const poolLabel = AUCTION_SET_LABELS[setKey] || setKey;
  const bidderPing = cfg?.bidderRoleId ? `<@&${cfg.bidderRoleId}> ` : '';
  const heading = opts?.isAcceleratedUnsold
    ? `♻️ ACCELERATED UNSOLD ROUND — ${poolLabel}`
    : `📣 NOW PRESENTING POOL: ${poolLabel}`;

  const embed = new EmbedBuilder()
    .setColor('#F59E0B')
    .setTitle(heading)
    .setDescription(
      `• **Players in Pool:** **${poolCount}** (drawn **randomly** from the IPL pot)\n` +
        `• **Bidding:** Active \`@🔨 Auction Bidder\` managers type bid numbers directly (` +
        '`2`, `4.5`, `50l`, `150`)\n' +
        (trackerId ? `• **Live Tracker:** Sold & Unsold outcomes post in <#${trackerId}>` : '')
    )
    .setFooter({ text: 'First player stepping up onto the auction block momentarily...' });

  await ch
    .send({
      content: `${bidderPing}🎬 **${poolLabel} IS STARTING NOW!**`,
      embeds: [embed],
      allowedMentions: cfg?.bidderRoleId ? { roles: [cfg.bidderRoleId] } : undefined,
    })
    .catch(() => {});

  await wait(1800);
}

async function promptAuctioneerAfterPoolComplete(
  client: Client,
  seasonId: string,
  loop: SeasonAuctionLoopState,
  finishedPoolKey: string
): Promise<void> {
  const [state, nextPool, totalUnsold, soldInPool, unsoldInPool, guild] = await Promise.all([
    prisma.auctionState.findUnique({ where: { seasonId } }),
    findNextQueuedPool(seasonId, finishedPoolKey),
    prisma.auctionLot.count({ where: { seasonId, status: 'UNSOLD' } }),
    prisma.auctionLot.count({ where: { seasonId, auctionSet: finishedPoolKey, status: 'SOLD' } }),
    prisma.auctionLot.count({ where: { seasonId, auctionSet: finishedPoolKey, status: 'UNSOLD' } }),
    client.guilds.fetch(loop.guildId).catch(() => null),
  ]);

  const ownerId = loop.startedByUserId || state?.startedByUserId || guild?.ownerId || '';
  const finishedLabel = AUCTION_SET_LABELS[finishedPoolKey] || finishedPoolKey;

  await prisma.auctionState
    .updateMany({
      where: { seasonId },
      data: { status: 'PAUSED', currentLotId: null },
    })
    .catch(() => {});

  const ch = (await client.channels.fetch(loop.channelId).catch(() => null)) as TextBasedChannel | null;
  if (!ch || !('send' in ch)) return;

  const nextLine = nextPool
    ? `**Up Next:** **${AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey}** (**${nextPool.count}** players)`
    : totalUnsold > 0
    ? `**All Regular Pools Complete!** ♻️ **Unsold Nomination Round Open** (**${totalUnsold}** unsold players — every team may nominate up to **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** players for Re-Auction!)`
    : '🏆 **All Pools Complete!** No queued or unsold players remain.';

  const embed = new EmbedBuilder()
    .setColor('#8B5CF6')
    .setTitle(`🏁 Pool Completed: ${finishedLabel}`)
    .setDescription(
      `• **Pool Summary:** **${soldInPool}** Sold • **${unsoldInPool}** Unsold\n` +
        `• ${nextLine}\n\n` +
        (!nextPool && totalUnsold > 0
          ? `🎟️ Managers: Click **Pick My 5 Unsold Players** below (or run \`/auction nominate <player>\`) to submit up to **${MAX_UNSOLD_NOMINATIONS_PER_TEAM} picks** for Re-Auction!\n` +
            `• Mandatory Squad Rule: **15 players min** (**₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L** per empty slot locked) • Needs? Run \`/auction helper\`!\n` +
            (ownerId ? `👑 <@${ownerId}> — Click **Start Nominated Re-Auction** once teams submit their picks!` : '')
          : ownerId
          ? `👑 <@${ownerId}> — Should we start the next pool now or halt the auction for now? *(Only you can choose)*`
          : '👑 Auctioneer — Start the next pool or halt for now.')
    );

  const row = new ActionRowBuilder<ButtonBuilder>();
  if (nextPool) {
    const shortNext = (AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey).slice(0, 45);
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`auc:pool_next:${seasonId}:${nextPool.setKey}:${ownerId}`)
        .setLabel(`Start ${shortNext}`)
        .setStyle(ButtonStyle.Success)
        .setEmoji('▶️'),
      new ButtonBuilder()
        .setCustomId(`auc:pool_halt:${seasonId}:${ownerId}`)
        .setLabel('Halt For Now')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('⏸️')
    );
  } else if (totalUnsold > 0) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`auc:nom_open:${seasonId}`)
        .setLabel(`Pick My ${MAX_UNSOLD_NOMINATIONS_PER_TEAM} Unsold`)
        .setStyle(ButtonStyle.Success)
        .setEmoji('🎟️'),
      new ButtonBuilder()
        .setCustomId(`auc:nom_board:${seasonId}`)
        .setLabel('View Nominations')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('📋'),
      new ButtonBuilder()
        .setCustomId(`auc:pool_unsold_nominated:${seasonId}:${ownerId}`)
        .setLabel('Start Nominated Re-Auction')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('♻️'),
      new ButtonBuilder()
        .setCustomId(`auc:pool_halt:${seasonId}:${ownerId}`)
        .setLabel('Halt For Now')
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('⏸️')
    );
  }

  await ch
    .send({
      content: ownerId ? `<@${ownerId}>` : undefined,
      embeds: [embed],
      components: row.components.length > 0 ? [row] : [],
      allowedMentions: ownerId ? { users: [ownerId] } : undefined,
    })
    .catch(() => {});
}

async function maybeScheduleNextContinuousLot(client: Client, seasonId: string) {
  const loop = activeSeasonLoops.get(seasonId);
  if (!loop || !loop.continuous || !loop.running) return;
  if (loop.nextLotTimer) {
    clearTimeout(loop.nextLotTimer);
    loop.nextLotTimer = undefined;
  }

  const activePool = loop.activePool || loop.setFilter;
  if (activePool) {
    const remainingInPool = await prisma.auctionLot.count({
      where: { seasonId, status: 'QUEUED', auctionSet: activePool },
    });
    if (remainingInPool === 0) {
      loop.continuous = false;
      loop.running = false;
      await promptAuctioneerAfterPoolComplete(client, seasonId, loop, activePool);
      return;
    }
  }

  const ch = (await client.channels.fetch(loop.channelId).catch(() => null)) as TextBasedChannel | null;
  const poolLabel = activePool ? AUCTION_SET_LABELS[activePool] || activePool : 'Current Pool';
  if (ch && 'send' in ch) {
    await ch.send(`⏳ Next random player from **${poolLabel}** in **3 seconds...**`).catch(() => {});
  }

  loop.nextLotTimer = setTimeout(async () => {
    const latestLoop = activeSeasonLoops.get(seasonId);
    if (!latestLoop || !latestLoop.continuous || !latestLoop.running) return;
    const st = await prisma.auctionState.findUnique({ where: { seasonId } });
    if (st?.status === 'PAUSED' || st?.status === 'RTM_WINDOW' || st?.currentLotId) return;

    const poolTarget = latestLoop.activePool || latestLoop.setFilter;
    const res = await startNextQueuedLot({
      client,
      seasonId,
      guildId: latestLoop.guildId,
      channelId: latestLoop.channelId,
      setFilter: poolTarget,
      continuous: true,
      announcePool: false,
      startedByUserId: latestLoop.startedByUserId || st?.startedByUserId || undefined,
    });
    if (!res.success && ch && 'send' in ch) {
      latestLoop.continuous = false;
      latestLoop.running = false;
      await ch.send(res.message).catch(() => {});
    }
  }, 3000);
}

export async function startNextQueuedLot(opts: {
  client: Client;
  seasonId: string;
  guildId: string;
  channelId: string;
  specificPlayerQuery?: string;
  setFilter?: string;
  continuous?: boolean;
  announcePool?: boolean;
  startedByUserId?: string;
  isAcceleratedUnsold?: boolean;
}): Promise<{ success: boolean; message: string; lotId?: string }> {
  await buildAuctionPoolForSeason(opts.seasonId, false);
  const guildObj = opts.client.guilds.cache.get(opts.guildId) || null;
  if (guildObj) {
    await syncAllSeasonBidders(guildObj, opts.seasonId, opts.guildId).catch(() => 0);
  }

  const activeExisting = await prisma.auctionLot.findFirst({
    where: { seasonId: opts.seasonId, status: { in: ['ACTIVE', 'RTM_WINDOW'] } },
    include: { player: true },
  });
  if (activeExisting) {
    return {
      success: false,
      message:
        activeExisting.status === 'RTM_WINDOW'
          ? `🪪 **${activeExisting.player.name}** is currently in an **RTM Window**! Resolve RTM before calling the next lot.`
          : `⚠️ **${activeExisting.player.name}** is already live on the auction block! Settle or pass this lot first.`,
    };
  }

  let nextLot = null;
  let resolvedPoolKey: string | undefined;

  if (opts.specificPlayerQuery) {
    const p = await findPlayerByQuery(opts.specificPlayerQuery);
    if (!p) {
      return { success: false, message: `❌ Player \`${opts.specificPlayerQuery}\` not found.` };
    }
    const alreadyOwned = await prisma.teamRosterPlayer.findUnique({
      where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: p.id } },
      include: { team: true },
    });
    if (alreadyOwned) {
      return {
        success: false,
        message: `❌ **${p.name}** is already on ${alreadyOwned.team.emoji} **${alreadyOwned.team.name}**.`,
      };
    }
    const prevMap = await resolvePreviousTeamIdMapForSeason(opts.seasonId);
    const mappedPrevId = prevMap.get(p.id) ?? null;
    nextLot = await prisma.auctionLot.upsert({
      where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: p.id } },
      update: {
        status: 'QUEUED',
        currentBidLakhs: 0,
        highestTeamId: null,
        previousTeamId: mappedPrevId,
        bidCount: 0,
        bidHistoryJson: '[]',
      },
      create: {
        seasonId: opts.seasonId,
        playerId: p.id,
        auctionSet: p.auctionSet,
        basePriceLakhs: p.basePriceLakhs,
        previousTeamId: mappedPrevId,
        status: 'QUEUED',
      },
    });
    resolvedPoolKey = nextLot.auctionSet;
  } else {
    const requestedSet = opts.setFilter ? resolveAuctionSetKey(opts.setFilter) || opts.setFilter : null;
    if (requestedSet) {
      resolvedPoolKey = requestedSet;
      nextLot = await pickRandomQueuedLotFromPool(opts.seasonId, requestedSet);
    } else {
      const nextPool = await findNextQueuedPool(opts.seasonId);
      if (nextPool) {
        resolvedPoolKey = nextPool.setKey;
        nextLot = await pickRandomQueuedLotFromPool(opts.seasonId, nextPool.setKey);
      }
    }
  }

  if (!nextLot || !resolvedPoolKey) {
    const requestedLabel = opts.setFilter ? AUCTION_SET_LABELS[resolveAuctionSetKey(opts.setFilter) || opts.setFilter] || opts.setFilter : null;
    if (requestedLabel) {
      return {
        success: false,
        message: `ℹ️ No queued players remain in **${requestedLabel}**. Use \`/pools\` to inspect remaining pools or \`/auction unsold\` for the Unsold Round.`,
      };
    }
    await prisma.auctionState.upsert({
      where: { seasonId: opts.seasonId },
      update: { status: 'COMPLETED', currentLotId: null },
      create: { seasonId: opts.seasonId, guildId: opts.guildId, status: 'COMPLETED' },
    });
    return {
      success: false,
      message: '🏁 All queued players in the auction pool have been processed! Use `/auction unsold` to bring back unsold players.',
    };
  }

  if (opts.announcePool) {
    await announceAuctionPoolStart(opts.client, opts.guildId, opts.seasonId, opts.channelId, resolvedPoolKey, {
      isAcceleratedUnsold: opts.isAcceleratedUnsold,
    });
  }

  const state = await prisma.auctionState.upsert({
    where: { seasonId: opts.seasonId },
    update: {
      status: 'ACTIVE',
      channelId: opts.channelId,
      currentLotId: nextLot.id,
      currentSet: nextLot.auctionSet,
      ...(opts.startedByUserId ? { startedByUserId: opts.startedByUserId } : {}),
    },
    create: {
      seasonId: opts.seasonId,
      guildId: opts.guildId,
      status: 'ACTIVE',
      channelId: opts.channelId,
      currentLotId: nextLot.id,
      currentSet: nextLot.auctionSet,
      startedByUserId: opts.startedByUserId ?? null,
    },
  });

  await prisma.leagueSeason.update({
    where: { id: opts.seasonId },
    data: { status: 'AUCTION', retentionLocked: true },
  });

  const endsAt = new Date(Date.now() + state.autoTimerSeconds * 1000);
  await prisma.auctionLot.update({
    where: { id: nextLot.id },
    data: {
      status: 'ACTIVE',
      channelId: opts.channelId,
      endsAt,
    },
  });

  const rendered = await buildLiveLotEmbed(nextLot.id, { renderCard: true });
  if (!rendered) return { success: false, message: '❌ Failed to render lot.' };

  const channel = (await opts.client.channels.fetch(opts.channelId).catch(() => null)) as TextBasedChannel | null;
  if (channel && 'send' in channel) {
    const sent = await channel.send({
      embeds: [rendered.embed],
      files: rendered.files,
      components: rendered.components,
    });
    await prisma.auctionLot.update({
      where: { id: nextLot.id },
      data: { messageId: sent.id },
    });
  }

  const loop = getOrCreateLoopState(opts.seasonId, opts.guildId, opts.channelId);
  loop.continuous = opts.specificPlayerQuery ? false : Boolean(opts.continuous);
  loop.setFilter = opts.setFilter;
  loop.activePool = resolvedPoolKey;
  if (opts.startedByUserId) loop.startedByUserId = opts.startedByUserId;
  loop.running = true;

  await scheduleLotAutoClose(opts.client, opts.seasonId, nextLot.id, state.autoTimerSeconds * 1000, opts.guildId, opts.channelId);

  const poolTitle = AUCTION_SET_LABELS[resolvedPoolKey] || resolvedPoolKey;
  return {
    success: true,
    lotId: nextLot.id,
    message:
      `🔨 Brought **${rendered.lot.player.name}** from **${poolTitle}** onto the auction block!` +
      (loop.continuous ? ' *(Auto-advances through this pool; will ask you before next pool)*' : ''),
  };
}

export async function placeAuctionBid(opts: {
  client: Client;
  seasonId: string;
  lotId?: string;
  userId: string;
  isAdmin: boolean;
  memberRoleIds?: string[];
  teamOverride?: string;
  explicitAmountLakhs?: number;
  jumpIncrementLakhs?: number;
}): Promise<{ success: boolean; message: string; lotId?: string; bidEcho?: string }> {
  const season = await prisma.leagueSeason.findUnique({
    where: { id: opts.seasonId },
    include: { auctionState: true },
  });
  if (!season) return { success: false, message: '❌ Season not found.' };
  if (season.auctionState?.status === 'PAUSED') {
    return { success: false, message: '⏸️ Auction is currently **PAUSED**. Wait for the auctioneer to resume.' };
  }

  const lot = opts.lotId
    ? await prisma.auctionLot.findUnique({ where: { id: opts.lotId }, include: { player: true } })
    : await prisma.auctionLot.findFirst({ where: { seasonId: season.id, status: 'ACTIVE' }, include: { player: true } });

  if (!lot || lot.status !== 'ACTIVE') {
    return { success: false, message: '❌ No active auction lot is open right now.' };
  }

  let team = null;
  if (opts.teamOverride && opts.isAdmin) {
    const code = resolveTeamCode(opts.teamOverride);
    if (!code) return { success: false, message: `❌ Unknown IPL team \`${opts.teamOverride}\`.` };
    team = await prisma.franchiseTeam.findUnique({
      where: { seasonId_code: { seasonId: season.id, code } },
    });
    if (!team) {
      return { success: false, message: `❌ Team \`${code}\` not found in this season.` };
    }
  } else {
    const bidderCheck = await resolveAuthorizedAuctionBidder(
      season.id,
      opts.userId,
      opts.client.guilds.cache.get(season.guildId)
    );
    if (!bidderCheck.authorized || !bidderCheck.team) {
      return {
        success: false,
        message: bidderCheck.error || '❌ Only designated **Franchise Bidders** (`@🔨 Auction Bidder`) can bid!',
      };
    }
    team = bidderCheck.team;
  }

  inFlightBidsBySeason.set(season.id, (inFlightBidsBySeason.get(season.id) ?? 0) + 1);
  let txResult:
    | { success: false; message: string }
    | {
        success: true;
        lotId: string;
        endsAtMs: number;
        channelId: string | null;
        extendedFromCountdown: boolean;
        bidEcho: string;
        message: string;
      };

  try {
    txResult = await prisma.$transaction(async (tx) => {
    const freshLot = await tx.auctionLot.findUnique({
      where: { id: lot.id },
      include: { player: true },
    });
    if (!freshLot || freshLot.status !== 'ACTIVE') {
      return { success: false as const, message: '❌ This lot has already closed!' };
    }

    if (freshLot.highestTeamId === team.id) {
      return { success: false as const, message: `⏳ ${team.emoji} **${team.name}** already holds the highest bid!` };
    }

    const minRequired =
      freshLot.highestTeamId && freshLot.currentBidLakhs > 0
        ? freshLot.currentBidLakhs + nextBidIncrementLakhs(freshLot.currentBidLakhs)
        : freshLot.basePriceLakhs;

    const targetBid = opts.explicitAmountLakhs
      ? opts.explicitAmountLakhs
      : opts.jumpIncrementLakhs
      ? (freshLot.highestTeamId ? freshLot.currentBidLakhs : freshLot.basePriceLakhs) + opts.jumpIncrementLakhs
      : minRequired;

    if (targetBid < minRequired) {
      return {
        success: false as const,
        message: `❌ Bid too low! Minimum valid bid right now is **${formatLakhs(minRequired)}**.`,
      };
    }

    const freshTeam = await tx.franchiseTeam.findUniqueOrThrow({ where: { id: team.id } });
    const roster = await tx.teamRosterPlayer.findMany({
      where: { teamId: freshTeam.id },
      include: { player: true },
    });

    if (roster.length >= season.maxSquadSize) {
      return {
        success: false as const,
        message: `❌ ${freshTeam.emoji} **${freshTeam.name}** has already hit the max squad limit of **${season.maxSquadSize} players**.`,
      };
    }

    const overseasCount = roster.filter((r) => r.player.isOverseas).length;
    if (freshLot.player.isOverseas && overseasCount >= season.maxOverseasSquad) {
      return {
        success: false as const,
        message: `❌ Overseas cap reached (${overseasCount}/${season.maxOverseasSquad}) for ${freshTeam.emoji} **${freshTeam.name}**!`,
      };
    }

    const guard = computeMaxSafeSpendLakhs({
      totalPurseLakhs: freshTeam.totalPurseLakhs,
      spentLakhs: freshTeam.spentLakhs,
      currentSquadCount: roster.length,
      minSquadSize: season.minSquadSize,
    });

    if (targetBid > guard.maxSafeSpendLakhs) {
      return {
        success: false as const,
        message:
          `❌ Purse reserve guard! ${freshTeam.emoji} **${freshTeam.name}** has **${formatLakhs(guard.remainingPurseLakhs)}** left, ` +
          `must reserve **${formatLakhs(guard.mandatoryReserveLakhs)}** for remaining squad slots (min ${season.minSquadSize}).\n` +
          `Max safe bid: **${formatLakhs(guard.maxSafeSpendLakhs)}**.`,
      };
    }

    const history = parseBidHistory(freshLot.bidHistoryJson);
    history.push({
      teamCode: freshTeam.code,
      teamEmoji: freshTeam.emoji,
      amountLakhs: targetBid,
      userId: opts.userId,
    });

    const nowMs = Date.now();
    const prevRemMs = freshLot.endsAt ? freshLot.endsAt.getTime() - nowMs : 0;
    const minEndsAt = nowMs + 15_000;
    const nextEndsAt = freshLot.endsAt
      ? new Date(Math.max(freshLot.endsAt.getTime(), minEndsAt))
      : new Date(minEndsAt + 10_000);
    const extendedFromCountdown = prevRemMs <= 9_500;

    await tx.auctionLot.update({
      where: { id: freshLot.id },
      data: {
        currentBidLakhs: targetBid,
        highestTeamId: freshTeam.id,
        bidCount: { increment: 1 },
        endsAt: nextEndsAt,
        bidHistoryJson: JSON.stringify(history.slice(-20)),
      },
    });

    return {
      success: true as const,
      lotId: freshLot.id,
      endsAtMs: nextEndsAt.getTime(),
      channelId: freshLot.channelId,
      extendedFromCountdown,
      bidEcho:
        `✅ **Highest bid: ${formatLakhs(targetBid)}** by <@${opts.userId}> (${freshTeam.emoji} **${freshTeam.code}**)` +
        (extendedFromCountdown ? ' • ⏱️ *Timer reset to 15s!*' : ''),
      message: `🔨 ${freshTeam.emoji} **${freshTeam.name}** bids **${formatLakhs(targetBid)}** for **${freshLot.player.name}**!`,
    };
    }, PRISMA_INTERACTIVE_TX_OPTS);
  } finally {
    const cur = inFlightBidsBySeason.get(season.id) ?? 1;
    if (cur <= 1) inFlightBidsBySeason.delete(season.id);
    else inFlightBidsBySeason.set(season.id, cur - 1);
  }

  if (!txResult.success) return { success: false, message: txResult.message };

  clearLotTimer(season.id);
  await refreshLotMessage(opts.client, lot.id);
  if (txResult.channelId && txResult.bidEcho) {
    const ch = (await opts.client.channels.fetch(txResult.channelId).catch(() => null)) as TextBasedChannel | null;
    if (ch && 'send' in ch) {
      await ch.send(txResult.bidEcho).catch(() => {});
    }
  }
  await scheduleLotAutoClose(
    opts.client,
    season.id,
    lot.id,
    (txResult.endsAtMs || Date.now() + 14_000) - Date.now(),
    season.guildId,
    txResult.channelId || undefined
  );

  return { success: true, message: txResult.message, lotId: lot.id, bidEcho: txResult.bidEcho };
}

export async function refreshLotMessage(client: Client, lotId: string): Promise<void> {
  const lotMeta = await prisma.auctionLot.findUnique({
    where: { id: lotId },
    select: { channelId: true, messageId: true },
  });
  if (!lotMeta || !lotMeta.channelId || !lotMeta.messageId) return;

  const channel = (await client.channels.fetch(lotMeta.channelId).catch(() => null)) as TextBasedChannel | null;
  if (!channel || !('messages' in channel)) return;

  const msg = await channel.messages.fetch(lotMeta.messageId).catch(() => null);
  if (!msg) return;

  const hasEmbeddedImage = Boolean(msg.embeds?.[0]?.image?.url || msg.attachments.size > 0);
  const rendered = await buildLiveLotEmbed(
    lotId,
    hasEmbeddedImage ? { keepAttachedCard: true } : { renderCard: true }
  );
  if (!rendered) return;

  await msg
    .edit({
      embeds: [rendered.embed],
      components: rendered.components,
      ...(rendered.files.length > 0 ? { files: rendered.files } : {}),
    })
    .catch(() => {});
}

async function finalizeLotAward(
  client: Client,
  seasonId: string,
  lotId: string,
  opts: {
    winnerTeamId: string;
    finalPriceLakhs: number;
    acquiredVia: 'AUCTION' | 'RTM';
    extraNote?: string;
  }
): Promise<{ success: boolean; message: string }> {
  clearRtmSession(lotId);

  const outcome = await prisma.$transaction(async (tx) => {
    const lot = await tx.auctionLot.findUnique({
      where: { id: lotId },
      include: { player: true },
    });
    if (!lot || (lot.status !== 'ACTIVE' && lot.status !== 'RTM_WINDOW')) {
      return { alreadyClosed: true, alreadyOwnedBy: null as string | null, message: '⚠️ Lot already settled.' };
    }

    const existingOwner = await tx.teamRosterPlayer.findUnique({
      where: { seasonId_playerId: { seasonId, playerId: lot.playerId } },
      include: { team: true },
    });
    if (existingOwner) {
      await tx.auctionLot.delete({ where: { id: lot.id } });
      await tx.auctionState.updateMany({
        where: { seasonId },
        data: { status: 'ACTIVE', currentLotId: null },
      });
      return {
        alreadyClosed: false,
        alreadyOwnedBy: `${existingOwner.team.emoji} **${existingOwner.team.name}** (${existingOwner.acquiredVia})`,
        channelId: lot.channelId,
        guildId: null as string | null,
        winningTeam: null as any,
        player: lot.player,
        finalPriceLakhs: 0,
        acquiredVia: opts.acquiredVia,
        remainingPurseLakhs: 0,
        squadCount: 0,
        maxSquadSize: 25,
        rtmCardsLeft: 0,
        rtmEnabled: false,
        message: `⚠️ **${lot.player.name}** was already signed/retained by ${existingOwner.team.emoji} **${existingOwner.team.name}** — stale auction lot cleared with ₹0 charged!`,
      };
    }

    const winningTeam = await tx.franchiseTeam.findUniqueOrThrow({ where: { id: opts.winnerTeamId } });
    await tx.teamRosterPlayer.create({
      data: {
        seasonId,
        teamId: winningTeam.id,
        playerId: lot.playerId,
        acquiredVia: opts.acquiredVia,
        priceLakhs: opts.finalPriceLakhs,
      },
    });
    await tx.franchiseTeam.update({
      where: { id: winningTeam.id },
      data: {
        spentLakhs: { increment: opts.finalPriceLakhs },
        ...(opts.acquiredVia === 'RTM'
          ? { rtmCardsLeft: Math.max(0, winningTeam.rtmCardsLeft - 1) }
          : {}),
      },
    });
    await tx.auctionLot.update({
      where: { id: lot.id },
      data: {
        status: 'SOLD',
        highestTeamId: winningTeam.id,
        currentBidLakhs: opts.finalPriceLakhs,
        soldAt: new Date(),
        endsAt: null,
      },
    });
    await tx.auctionState.updateMany({
      where: { seasonId },
      data: { status: 'ACTIVE', currentLotId: null },
    });

    const seasonRow = await tx.leagueSeason.findUniqueOrThrow({ where: { id: seasonId } });
    const squadCount = await tx.teamRosterPlayer.count({ where: { teamId: winningTeam.id } });
    const newRemaining = winningTeam.totalPurseLakhs - (winningTeam.spentLakhs + opts.finalPriceLakhs);
    const newRtmLeft = opts.acquiredVia === 'RTM' ? Math.max(0, winningTeam.rtmCardsLeft - 1) : winningTeam.rtmCardsLeft;
    const headerVerb = opts.acquiredVia === 'RTM' ? '🪪 **RTM MATCHED!**' : '🔨 **SOLD!**';

    return {
      alreadyClosed: false,
      alreadyOwnedBy: null as string | null,
      channelId: lot.channelId,
      guildId: seasonRow.guildId,
      winningTeam,
      player: lot.player,
      finalPriceLakhs: opts.finalPriceLakhs,
      acquiredVia: opts.acquiredVia,
      remainingPurseLakhs: newRemaining,
      squadCount,
      maxSquadSize: seasonRow.maxSquadSize,
      rtmCardsLeft: newRtmLeft,
      rtmEnabled: seasonRow.rtmEnabled,
      message:
        `${headerVerb} **${lot.player.name}** ${opts.acquiredVia === 'RTM' ? 'retained via RTM by' : 'sold to'} ${winningTeam.emoji} **${winningTeam.name}** for **${formatLakhs(opts.finalPriceLakhs)}**!` +
        (opts.extraNote ? `\n${opts.extraNote}` : '') +
        `\n💰 ${winningTeam.code} Purse Left: **${formatLakhs(newRemaining)}**` +
        (opts.acquiredVia === 'RTM' ? ` • 🪪 RTM Cards Left: **${newRtmLeft}**` : ''),
    };
  }, PRISMA_INTERACTIVE_TX_OPTS);

  if (outcome.alreadyClosed) {
    return { success: false, message: outcome.message };
  }
  if (outcome.alreadyOwnedBy) {
    if (outcome.channelId) {
      const ch = (await client.channels.fetch(outcome.channelId).catch(() => null)) as TextBasedChannel | null;
      if (ch && 'send' in ch) await ch.send(outcome.message).catch(() => {});
    }
    await maybeScheduleNextContinuousLot(client, seasonId);
    return { success: true, message: outcome.message };
  }

  await refreshLotMessage(client, lotId);

  if (outcome.winningTeam && outcome.player && outcome.guildId) {
    await logSoldTrackerEvent({
      client,
      guildId: outcome.guildId,
      player: outcome.player,
      team: outcome.winningTeam,
      priceLakhs: outcome.finalPriceLakhs,
      acquiredVia: outcome.acquiredVia,
      remainingPurseLakhs: outcome.remainingPurseLakhs,
      squadCount: outcome.squadCount,
      maxSquadSize: outcome.maxSquadSize,
      rtmCardsLeft: outcome.rtmCardsLeft,
      rtmEnabled: outcome.rtmEnabled,
    });
  }

  if (outcome.channelId && outcome.winningTeam && outcome.player) {
    const ch = (await client.channels.fetch(outcome.channelId).catch(() => null)) as TextBasedChannel | null;
    if (ch && 'send' in ch) {
      const soldCard = await renderIplPlayerStatsCard({
        player: outcome.player,
        priceLakhs: outcome.finalPriceLakhs,
        teamCode: outcome.winningTeam.code,
        teamName: outcome.winningTeam.name,
        teamLogoUrl: outcome.winningTeam.logoUrl,
      }).catch(() => null);
      if (soldCard) {
        const prefix = outcome.acquiredVia === 'RTM' ? '🪪 RTM MATCHED!' : '🔨 SOLD!';
        const fileName = `sold_${outcome.player.slug}.png`;
        const att = new AttachmentBuilder(soldCard, { name: fileName });
        const soldEmbed = new EmbedBuilder()
          .setColor(outcome.winningTeam.colorHex as `#${string}`)
          .setTitle(`${prefix} ${outcome.player.name} → ${outcome.winningTeam.emoji} ${outcome.winningTeam.code}`)
          .setDescription(outcome.message)
          .setImage(`attachment://${fileName}`);
        await ch.send({ embeds: [soldEmbed], files: [att] }).catch(() => {});
      } else {
        await ch.send(outcome.message).catch(() => {});
      }
      await postTeamPursesSummary(client, seasonId, outcome.channelId);
    }
  }

  await maybeScheduleNextContinuousLot(client, seasonId);

  return { success: true, message: outcome.message };
}

function buildRtmPromptEmbed(opts: {
  title: string;
  colorHex: string;
  description: string;
  footer: string;
}): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(opts.colorHex as `#${string}`)
    .setTitle(opts.title)
    .setDescription(opts.description)
    .setFooter({ text: opts.footer });
}

async function scheduleRtmFinalMatchPhase(
  client: Client,
  sess: RtmSession,
  newCounterBidLakhs: number
): Promise<void> {
  clearTimeout(sess.timer);
  sess.phase = 'FINAL_MATCH';
  sess.counterBidLakhs = newCounterBidLakhs;

  const ch = (await client.channels.fetch(sess.channelId).catch(() => null)) as TextBasedChannel | null;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`auc:rtm_final_match:${sess.lotId}`)
      .setLabel(`Match ${formatLakhs(newCounterBidLakhs)} (${sess.prevTeamCode})`)
      .setStyle(ButtonStyle.Success)
      .setEmoji('🪪'),
    new ButtonBuilder()
      .setCustomId(`auc:rtm_decline:${sess.lotId}`)
      .setLabel(`Pass → ${sess.winningTeamCode} Wins`)
      .setStyle(ButtonStyle.Danger)
      .setEmoji('❌')
  );
  const embed = buildRtmPromptEmbed({
    colorHex: sess.prevTeamColorHex,
    title: `🔥 COUNTER-BID RAISED! | ${sess.playerName}`,
    description:
      `${sess.winningTeamEmoji} **${sess.winningTeamName}** exercised their IPL counter right and raised the bid to **${formatLakhs(newCounterBidLakhs)}**!\n\n` +
      `${sess.prevTeamEmoji} **${sess.prevTeamName}** — match **${formatLakhs(newCounterBidLakhs)}** or pass within **18s**!`,
    footer: `Ends soon • Final RTM Decision for ${sess.prevTeamCode}`,
  });

  if (ch && 'messages' in ch && sess.messageId) {
    const msg = await ch.messages.fetch(sess.messageId).catch(() => null);
    if (msg) await msg.edit({ embeds: [embed], components: [row] }).catch(() => {});
  } else if (ch && 'send' in ch) {
    const sent = await ch.send({ embeds: [embed], components: [row] }).catch(() => null);
    sess.messageId = sent?.id ?? null;
  }

  sess.timer = setTimeout(async () => {
    try {
      await finalizeLotAward(client, sess.seasonId, sess.lotId, {
        winnerTeamId: sess.winningTeamId,
        finalPriceLakhs: newCounterBidLakhs,
        acquiredVia: 'AUCTION',
        extraNote: `${sess.prevTeamEmoji} **${sess.prevTeamCode}** timed out on matching counter-bid.`,
      });
    } catch (err) {
      logger.error({ err, lotId: sess.lotId }, 'Error auto-closing FINAL_MATCH RTM');
    }
  }, 18_000);
}

export async function settleActiveLot(
  client: Client,
  seasonId: string,
  lotId: string,
  reason: 'TIMER' | 'ADMIN_SOLD' | 'ADMIN_UNSOLD'
): Promise<{ success: boolean; message: string }> {
  const preCheckLot = await prisma.auctionLot.findUnique({
    where: { id: lotId },
    include: { player: true },
  });
  if (preCheckLot?.status === 'RTM_WINDOW' && reason !== 'TIMER') {
    clearRtmSession(lotId);
    if (reason === 'ADMIN_SOLD' && preCheckLot.highestTeamId && preCheckLot.currentBidLakhs > 0) {
      return await finalizeLotAward(client, seasonId, lotId, {
        winnerTeamId: preCheckLot.highestTeamId,
        finalPriceLakhs: preCheckLot.currentBidLakhs,
        acquiredVia: 'AUCTION',
        extraNote: 'Settled by Admin/Auctioneer during RTM window.',
      });
    }
    // ADMIN_UNSOLD (or invalid RTM bid) clears stuck RTM window cleanly
    await prisma.$transaction(async (tx) => {
      await tx.auctionLot.update({
        where: { id: lotId },
        data: { status: 'UNSOLD', endsAt: null },
      });
      await tx.auctionState.updateMany({
        where: { seasonId },
        data: { status: 'ACTIVE', currentLotId: null },
      });
    }, PRISMA_INTERACTIVE_TX_OPTS);
    clearLotTimer(seasonId);
    await refreshLotMessage(client, lotId);
    return {
      success: true,
      message: `♻️ Cleared stuck RTM window and marked **${preCheckLot.player.name}** UNSOLD.`,
    };
  }

  const check = await prisma.$transaction(async (tx) => {
    const season = await tx.leagueSeason.findUniqueOrThrow({ where: { id: seasonId } });
    const lot = await tx.auctionLot.findUnique({
      where: { id: lotId },
      include: { player: true, highestTeam: true },
    });
    if (!lot || lot.status !== 'ACTIVE') {
      return { kind: 'CLOSED' as const, message: '⚠️ Lot already settled.' };
    }

    const remainingMs = lot.endsAt ? lot.endsAt.getTime() - Date.now() : 0;
    if (reason === 'TIMER' && remainingMs > 1800) {
      return {
        kind: 'RESCHEDULE' as const,
        remainingMs,
        guildId: season.guildId,
        channelId: lot.channelId,
      };
    }

    const existingOwner = await tx.teamRosterPlayer.findUnique({
      where: { seasonId_playerId: { seasonId, playerId: lot.playerId } },
      include: { team: true },
    });
    if (existingOwner) {
      await tx.auctionLot.delete({ where: { id: lot.id } });
      await tx.auctionState.updateMany({
        where: { seasonId },
        data: { status: 'ACTIVE', currentLotId: null },
      });
      return {
        kind: 'ALREADY_OWNED' as const,
        channelId: lot.channelId,
        message: `⚠️ **${lot.player.name}** was already retained/signed by ${existingOwner.team.emoji} **${existingOwner.team.name}**! Stale lot removed.`,
      };
    }

    if (reason === 'ADMIN_SOLD' && (!lot.highestTeamId || lot.currentBidLakhs <= 0)) {
      return {
        kind: 'NO_BIDS_BLOCKED' as const,
        message: '❌ Cannot sell a player with no bids yet! Use **Skip / Unsold** instead.',
      };
    }

    const forceUnsold = reason === 'ADMIN_UNSOLD' || !lot.highestTeamId || lot.currentBidLakhs <= 0;
    if (forceUnsold) {
      await tx.auctionLot.update({
        where: { id: lot.id },
        data: { status: 'UNSOLD', endsAt: null },
      });
      await tx.auctionState.updateMany({
        where: { seasonId },
        data: { status: 'ACTIVE', currentLotId: null },
      });
      return {
        kind: 'UNSOLD' as const,
        channelId: lot.channelId,
        guildId: season.guildId,
        player: lot.player,
        message: `❌ **UNSOLD!** **${lot.player.name}** goes into the Unsold Pool.`,
      };
    }

    // Check IRL IPL RTM eligibility (strict slot lock: 3 Capped IND + 1 Foreigner + 1 Uncapped IND)
    let rtmBlockedNote: string | undefined;
    if (season.rtmEnabled && lot.previousTeamId && lot.previousTeamId !== lot.highestTeamId) {
      const prevTeam = await tx.franchiseTeam.findUnique({ where: { id: lot.previousTeamId } });
      if (prevTeam && prevTeam.rtmCardsLeft > 0) {
        const prevRoster = await tx.teamRosterPlayer.findMany({
          where: { teamId: prevTeam.id },
          include: { player: true },
        });
        const prevOs = prevRoster.filter((r) => r.player.isOverseas).length;
        const lotBucket = classifyCoreRetentionBucket(lot.player);
        const avail = computeTeamRtmAvailabilityFromRoster({
          teamCode: prevTeam.code,
          rtmCardsLeft: prevTeam.rtmCardsLeft,
          rtmEnabled: season.rtmEnabled,
          maxOverseasRetentions: season.maxOverseasRetentions,
          roster: prevRoster,
        });

        const guard = computeMaxSafeSpendLakhs({
          totalPurseLakhs: prevTeam.totalPurseLakhs,
          spentLakhs: prevTeam.spentLakhs,
          currentSquadCount: prevRoster.length,
          minSquadSize: season.minSquadSize,
        });

        const underSquad = prevRoster.length < season.maxSquadSize;
        const underOs = !lot.player.isOverseas || prevOs < season.maxOverseasSquad;
        const underCategory = avail.canRtmBucket(lotBucket);

        if (!underCategory) {
          rtmBlockedNote = `🪪 *${prevTeam.code} could not use RTM (${avail.blockedReasonForBucket(lotBucket)}; remaining RTM: ${avail.slotsTag}).*`;
        } else if (underSquad && underOs && guard.maxSafeSpendLakhs >= lot.currentBidLakhs) {
          const rtmDeadline = new Date(Date.now() + 22_000);
          await tx.auctionLot.update({
            where: { id: lot.id },
            data: { status: 'RTM_WINDOW', endsAt: rtmDeadline },
          });
          await tx.auctionState.updateMany({
            where: { seasonId },
            data: { status: 'RTM_WINDOW' },
          });
          return {
            kind: 'RTM' as const,
            lot,
            prevTeam,
            winningTeam: lot.highestTeam!,
            prevMaxSafeLakhs: guard.maxSafeSpendLakhs,
          };
        }
      }
    }

    return {
      kind: 'DIRECT_SOLD' as const,
      winningTeamId: lot.highestTeamId!,
      finalPriceLakhs: lot.currentBidLakhs,
      rtmBlockedNote,
    };
  }, PRISMA_INTERACTIVE_TX_OPTS);

  if (check.kind === 'NO_BIDS_BLOCKED') return { success: false, message: check.message };
  if (check.kind === 'RESCHEDULE') {
    await scheduleLotAutoClose(client, seasonId, lotId, check.remainingMs, check.guildId, check.channelId || undefined);
    return { success: false, message: '⏱️ Bid received right before gavel — timer extended!' };
  }
  clearLotTimer(seasonId);
  if (check.kind === 'CLOSED') return { success: false, message: check.message };
  if (check.kind === 'ALREADY_OWNED') {
    if (check.channelId) {
      const ch = (await client.channels.fetch(check.channelId).catch(() => null)) as TextBasedChannel | null;
      if (ch && 'send' in ch) await ch.send(check.message).catch(() => {});
    }
    await maybeScheduleNextContinuousLot(client, seasonId);
    return { success: true, message: check.message };
  }

  if (check.kind === 'UNSOLD') {
    await refreshLotMessage(client, lotId);
    if (check.channelId) {
      const ch = (await client.channels.fetch(check.channelId).catch(() => null)) as TextBasedChannel | null;
      if (ch && 'send' in ch) await ch.send(check.message).catch(() => {});
    }
    await logUnsoldTrackerEvent({
      client,
      guildId: check.guildId,
      player: check.player,
    });
    await maybeScheduleNextContinuousLot(client, seasonId);
    return { success: true, message: check.message };
  }

  if (check.kind === 'DIRECT_SOLD') {
    return await finalizeLotAward(client, seasonId, lotId, {
      winnerTeamId: check.winningTeamId,
      finalPriceLakhs: check.finalPriceLakhs,
      acquiredVia: 'AUCTION',
      extraNote: check.rtmBlockedNote,
    });
  }

  // Enter live 22s RTM decision window
  await refreshLotMessage(client, lotId);
  const { lot, prevTeam, winningTeam, prevMaxSafeLakhs } = check;
  const chId = lot.channelId;
  if (!chId) {
    return await finalizeLotAward(client, seasonId, lotId, {
      winnerTeamId: winningTeam.id,
      finalPriceLakhs: lot.currentBidLakhs,
      acquiredVia: 'AUCTION',
    });
  }

  const ch = (await client.channels.fetch(chId).catch(() => null)) as TextBasedChannel | null;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`auc:rtm_use:${lot.id}`)
      .setLabel(`Use RTM at ${formatLakhs(lot.currentBidLakhs)} (${prevTeam.code})`)
      .setStyle(ButtonStyle.Primary)
      .setEmoji('🪪'),
    new ButtonBuilder()
      .setCustomId(`auc:rtm_decline:${lot.id}`)
      .setLabel('Decline RTM')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('❌')
  );
  const rtmEmbed = buildRtmPromptEmbed({
    colorHex: prevTeam.colorHex,
    title: `🪪 RIGHT TO MATCH (RTM) WINDOW | ${lot.player.name}`,
    description:
      `${winningTeam.emoji} **${winningTeam.name}** holds the winning hammer at **${formatLakhs(lot.currentBidLakhs)}**!\n\n` +
      `${prevTeam.emoji} **${prevTeam.name}** (**${prevTeam.rtmCardsLeft} RTM Card${prevTeam.rtmCardsLeft === 1 ? '' : 's'} Left** • Max Safe Spend: **${formatLakhs(prevMaxSafeLakhs)}**) — use **RTM** within **22s**?`,
    footer: 'If RTM is invoked, the winning bidder gets 1 IPL counter-raise!',
  });

  let promptMsgId: string | null = null;
  if (ch && 'send' in ch) {
    const sent = await ch.send({ embeds: [rtmEmbed], components: [row] }).catch(() => null);
    promptMsgId = sent?.id ?? null;
  }

  clearRtmSession(lot.id);
  const timer = setTimeout(async () => {
    try {
      await finalizeLotAward(client, seasonId, lot.id, {
        winnerTeamId: winningTeam.id,
        finalPriceLakhs: lot.currentBidLakhs,
        acquiredVia: 'AUCTION',
        extraNote: `${prevTeam.emoji} **${prevTeam.code}** declined / timed out on RTM.`,
      });
    } catch (err) {
      logger.error({ err, lotId: lot.id }, 'Error auto-closing DECIDE_RTM');
    }
  }, 22_000);

  activeRtmSessions.set(lot.id, {
    lotId: lot.id,
    seasonId,
    channelId: chId,
    messageId: promptMsgId,
    prevTeamId: prevTeam.id,
    prevTeamCode: prevTeam.code,
    prevTeamName: prevTeam.name,
    prevTeamEmoji: prevTeam.emoji,
    prevTeamColorHex: prevTeam.colorHex,
    prevTeamRoleId: prevTeam.roleId,
    winningTeamId: winningTeam.id,
    winningTeamCode: winningTeam.code,
    winningTeamName: winningTeam.name,
    winningTeamEmoji: winningTeam.emoji,
    winningTeamColorHex: winningTeam.colorHex,
    winningTeamRoleId: winningTeam.roleId,
    playerName: lot.player.name,
    baseWinningBidLakhs: lot.currentBidLakhs,
    counterBidLakhs: lot.currentBidLakhs,
    phase: 'DECIDE_RTM',
    timer,
  });

  return {
    success: true,
    message: `🪪 Entered **RTM Window**! ${prevTeam.emoji} **${prevTeam.code}** has 22s to challenge **${lot.player.name}** at **${formatLakhs(lot.currentBidLakhs)}**.`,
  };
}

export async function handleRtmButtonInteraction(opts: {
  client: Client;
  action: 'rtm_use' | 'rtm_decline' | 'rtm_counter' | 'rtm_final_match';
  lotId: string;
  userId: string;
  isAdmin: boolean;
  memberRoleIds: string[];
  jumpLakhs?: number;
}): Promise<{ success: boolean; message: string; updatePayload?: { embeds: EmbedBuilder[]; components: any[] } }> {
  const sess = activeRtmSessions.get(opts.lotId);
  if (!sess) {
    // Recovery fallback when Render restarted or DB remained in RTM_WINDOW after in-memory session expired
    const dbLot = await prisma.auctionLot.findUnique({
      where: { id: opts.lotId },
      include: { player: true },
    });
    if (dbLot?.status === 'RTM_WINDOW') {
      const owner = await prisma.teamRosterPlayer.findUnique({
        where: { seasonId_playerId: { seasonId: dbLot.seasonId, playerId: dbLot.playerId } },
        include: { team: true },
      });
      if (owner) {
        await prisma.auctionLot.delete({ where: { id: dbLot.id } });
        await prisma.auctionState.updateMany({
          where: { seasonId: dbLot.seasonId },
          data: { status: 'ACTIVE', currentLotId: null },
        });
        return {
          success: true,
          message: `⚠️ **${dbLot.player.name}** was already retained/signed by ${owner.team.emoji} **${owner.team.name}** — stuck RTM cleared!`,
          updatePayload: {
            embeds: [
              buildRtmPromptEmbed({
                colorHex: owner.team.colorHex,
                title: `⚠️ STALE LOT CLEARED — ${dbLot.player.name}`,
                description: `**${dbLot.player.name}** already belongs to ${owner.team.emoji} **${owner.team.name}**. Auction unblocked!`,
                footer: 'Run /auction next or /auction start to continue',
              }),
            ],
            components: [],
          },
        };
      }
      if (dbLot.highestTeamId && dbLot.currentBidLakhs > 0) {
        const res = await finalizeLotAward(opts.client, dbLot.seasonId, dbLot.id, {
          winnerTeamId: dbLot.highestTeamId,
          finalPriceLakhs: dbLot.currentBidLakhs,
          acquiredVia: 'AUCTION',
          extraNote: 'Recovered expired RTM session cleanly.',
        });
        return {
          success: res.success,
          message: res.message,
          updatePayload: {
            embeds: [
              buildRtmPromptEmbed({
                colorHex: '#22C55E',
                title: `✅ RTM WINDOW RESOLVED — ${dbLot.player.name}`,
                description: res.message,
                footer: 'Auction Lot Settled',
              }),
            ],
            components: [],
          },
        };
      }
    }
    return { success: false, message: '⚠️ This RTM decision window has already closed.' };
  }

  const season = await prisma.leagueSeason.findUnique({ where: { id: sess.seasonId } });
  const prevTeam = await prisma.franchiseTeam.findUnique({ where: { id: sess.prevTeamId } });
  const winTeam = await prisma.franchiseTeam.findUnique({ where: { id: sess.winningTeamId } });
  if (!season || !prevTeam || !winTeam) {
    return { success: false, message: '❌ RTM franchise records not found.' };
  }

  const isTeamAuthorized = (team: typeof prevTeam) =>
    opts.isAdmin || getEffectiveBidderId(team) === opts.userId;

  const denyBidderMsg = (team: typeof prevTeam, actionDesc: string) => {
    const authId = getEffectiveBidderId(team);
    return `❌ Only **${team.code}**'s Active Bidder (${authId ? `<@${authId}>` : 'Manager'}) or Admin can ${actionDesc}!`;
  };

  if (opts.action === 'rtm_decline') {
    if (!isTeamAuthorized(prevTeam)) {
      const authId = getEffectiveBidderId(prevTeam);
      return {
        success: false,
        message: `❌ Only **${prevTeam.code}**'s Active Bidder (${authId ? `<@${authId}>` : 'Manager'}) or Admin can respond to this RTM!`,
      };
    }
    const price = sess.counterBidLakhs;
    const res = await finalizeLotAward(opts.client, sess.seasonId, sess.lotId, {
      winnerTeamId: winTeam.id,
      finalPriceLakhs: price,
      acquiredVia: 'AUCTION',
      extraNote: `${prevTeam.emoji} **${prevTeam.code}** passed on RTM.`,
    });
    return {
      success: res.success,
      message: res.message,
      updatePayload: {
        embeds: [
          buildRtmPromptEmbed({
            colorHex: winTeam.colorHex,
            title: `❌ RTM DECLINED — ${winTeam.emoji} ${winTeam.code} Wins!`,
            description: res.message,
            footer: 'Auction Lot Settled',
          }),
        ],
        components: [],
      },
    };
  }

  if (opts.action === 'rtm_use' || opts.action === 'rtm_final_match') {
    const [lotRow, prevRosterRows] = await Promise.all([
      prisma.auctionLot.findUnique({ where: { id: sess.lotId }, include: { player: true } }),
      prisma.teamRosterPlayer.findMany({
        where: { teamId: prevTeam.id },
        include: { player: true },
      }),
    ]);
    if (lotRow) {
      const bucket = classifyCoreRetentionBucket(lotRow.player);
      const avail = computeTeamRtmAvailabilityFromRoster({
        teamCode: prevTeam.code,
        rtmCardsLeft: prevTeam.rtmCardsLeft,
        rtmEnabled: season.rtmEnabled,
        maxOverseasRetentions: season.maxOverseasRetentions,
        roster: prevRosterRows,
      });
      if (!avail.canRtmBucket(bucket)) {
        return {
          success: false,
          message: `❌ **${prevTeam.code}** cannot use RTM on **${lotRow.player.name}** (${avail.blockedReasonForBucket(bucket)}; usable RTM slots left: **${avail.slotsTag}**).`,
        };
      }
    }
  }

  if (opts.action === 'rtm_use') {
    if (sess.phase !== 'DECIDE_RTM') {
      return { success: false, message: '⚠️ RTM invocation already recorded.' };
    }
    if (!isTeamAuthorized(prevTeam)) {
      return { success: false, message: denyBidderMsg(prevTeam, 'invoke RTM') };
    }

    clearTimeout(sess.timer);
    const winRosterCount = await prisma.teamRosterPlayer.count({ where: { teamId: winTeam.id } });
    const winGuard = computeMaxSafeSpendLakhs({
      totalPurseLakhs: winTeam.totalPurseLakhs,
      spentLakhs: winTeam.spentLakhs,
      currentSquadCount: winRosterCount,
      minSquadSize: season.minSquadSize,
    });

    // If highest bidder cannot even raise by ₹50 L, immediately award via RTM!
    if (winGuard.maxSafeSpendLakhs < sess.baseWinningBidLakhs + 50) {
      const res = await finalizeLotAward(opts.client, sess.seasonId, sess.lotId, {
        winnerTeamId: prevTeam.id,
        finalPriceLakhs: sess.baseWinningBidLakhs,
        acquiredVia: 'RTM',
        extraNote: `${winTeam.code} had no purse headroom for a counter-raise.`,
      });
      return {
        success: res.success,
        message: res.message,
        updatePayload: {
          embeds: [
            buildRtmPromptEmbed({
              colorHex: prevTeam.colorHex,
              title: `🪪 RTM MATCHED BY ${prevTeam.code}!`,
              description: res.message,
              footer: 'Auction Lot Settled',
            }),
          ],
          components: [],
        },
      };
    }

    sess.phase = 'COUNTER_RAISE';
    const base = sess.baseWinningBidLakhs;
    const counterRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:0`)
        .setLabel(`Hold ${formatLakhs(base)}`)
        .setStyle(ButtonStyle.Secondary)
        .setEmoji('✋'),
      new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:50`)
        .setLabel(`+₹50 L (${formatLakhs(base + 50)})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(base + 50 > winGuard.maxSafeSpendLakhs),
      new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:100`)
        .setLabel(`+₹1 Cr (${formatLakhs(base + 100)})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(base + 100 > winGuard.maxSafeSpendLakhs),
      new ButtonBuilder()
        .setCustomId(`auc:rtm_counter:${sess.lotId}:200`)
        .setLabel(`+₹2 Cr (${formatLakhs(base + 200)})`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(base + 200 > winGuard.maxSafeSpendLakhs)
    );

    const counterEmbed = buildRtmPromptEmbed({
      colorHex: winTeam.colorHex,
      title: `🪪 RTM INVOKED! Counter Opportunity for ${winTeam.emoji} ${winTeam.code}`,
      description:
        `${prevTeam.emoji} **${prevTeam.name}** exercised their RTM on **${sess.playerName}** at **${formatLakhs(base)}**!\n\n` +
        `🔥 **IPL Counter-Bid Rule:** ${winTeam.emoji} **${winTeam.name}** has **18s** for ONE final raise *(Max Safe: ${formatLakhs(winGuard.maxSafeSpendLakhs)})* or Hold.`,
      footer: `Waiting on ${winTeam.code} counter-raise`,
    });

    sess.timer = setTimeout(async () => {
      try {
        await finalizeLotAward(opts.client, sess.seasonId, sess.lotId, {
          winnerTeamId: prevTeam.id,
          finalPriceLakhs: base,
          acquiredVia: 'RTM',
          extraNote: `${winTeam.code} held their bid (no counter-raise).`,
        });
      } catch (err) {
        logger.error({ err, lotId: sess.lotId }, 'Error auto-closing COUNTER_RAISE RTM');
      }
    }, 18_000);

    return {
      success: true,
      message: `🪪 ${prevTeam.code} invoked RTM — waiting on ${winTeam.code}'s counter-raise!`,
      updatePayload: { embeds: [counterEmbed], components: [counterRow] },
    };
  }

  if (opts.action === 'rtm_counter') {
    if (sess.phase !== 'COUNTER_RAISE') {
      return { success: false, message: '⚠️ Counter window already resolved.' };
    }
    if (!isTeamAuthorized(winTeam)) {
      return { success: false, message: denyBidderMsg(winTeam, 'make the counter-raise') };
    }

    const jump = Math.max(0, opts.jumpLakhs ?? 0);
    if (jump === 0) {
      const res = await finalizeLotAward(opts.client, sess.seasonId, sess.lotId, {
        winnerTeamId: prevTeam.id,
        finalPriceLakhs: sess.baseWinningBidLakhs,
        acquiredVia: 'RTM',
        extraNote: `${winTeam.emoji} **${winTeam.code}** held at ${formatLakhs(sess.baseWinningBidLakhs)}.`,
      });
      return {
        success: res.success,
        message: res.message,
        updatePayload: {
          embeds: [
            buildRtmPromptEmbed({
              colorHex: prevTeam.colorHex,
              title: `🪪 RTM MATCHED BY ${prevTeam.code}!`,
              description: res.message,
              footer: 'Auction Lot Settled',
            }),
          ],
          components: [],
        },
      };
    }

    const newPrice = sess.baseWinningBidLakhs + jump;
    const winRosterCount = await prisma.teamRosterPlayer.count({ where: { teamId: winTeam.id } });
    const winGuard = computeMaxSafeSpendLakhs({
      totalPurseLakhs: winTeam.totalPurseLakhs,
      spentLakhs: winTeam.spentLakhs,
      currentSquadCount: winRosterCount,
      minSquadSize: season.minSquadSize,
    });
    if (newPrice > winGuard.maxSafeSpendLakhs) {
      return { success: false, message: `❌ Counter-bid exceeds **${winTeam.code}**'s safe purse (**${formatLakhs(winGuard.maxSafeSpendLakhs)}**)!` };
    }

    const prevRosterCount = await prisma.teamRosterPlayer.count({ where: { teamId: prevTeam.id } });
    const prevGuard = computeMaxSafeSpendLakhs({
      totalPurseLakhs: prevTeam.totalPurseLakhs,
      spentLakhs: prevTeam.spentLakhs,
      currentSquadCount: prevRosterCount,
      minSquadSize: season.minSquadSize,
    });

    if (newPrice > prevGuard.maxSafeSpendLakhs) {
      const res = await finalizeLotAward(opts.client, sess.seasonId, sess.lotId, {
        winnerTeamId: winTeam.id,
        finalPriceLakhs: newPrice,
        acquiredVia: 'AUCTION',
        extraNote: `${prevTeam.emoji} **${prevTeam.code}** cannot afford to match **${formatLakhs(newPrice)}** (Max Safe: ${formatLakhs(prevGuard.maxSafeSpendLakhs)}).`,
      });
      return {
        success: res.success,
        message: res.message,
        updatePayload: {
          embeds: [
            buildRtmPromptEmbed({
              colorHex: winTeam.colorHex,
              title: `🔨 COUNTER-BID WINS FOR ${winTeam.code}!`,
              description: res.message,
              footer: 'Auction Lot Settled',
            }),
          ],
          components: [],
        },
      };
    }

    await scheduleRtmFinalMatchPhase(opts.client, sess, newPrice);
    return {
      success: true,
      message: `🔥 ${winTeam.code} raised counter-bid to **${formatLakhs(newPrice)}**! Waiting on ${prevTeam.code}.`,
    };
  }

  // rtm_final_match
  if (sess.phase !== 'FINAL_MATCH') {
    return { success: false, message: '⚠️ Final RTM match window is not active.' };
  }
  if (!isTeamAuthorized(prevTeam)) {
    return { success: false, message: denyBidderMsg(prevTeam, 'match the final RTM bid') };
  }

  const finalPrice = sess.counterBidLakhs;
  const res = await finalizeLotAward(opts.client, sess.seasonId, sess.lotId, {
    winnerTeamId: prevTeam.id,
    finalPriceLakhs: finalPrice,
    acquiredVia: 'RTM',
    extraNote: `${prevTeam.emoji} **${prevTeam.code}** matched ${winTeam.code}'s counter-raise of **${formatLakhs(finalPrice)}**!`,
  });
  return {
    success: res.success,
    message: res.message,
    updatePayload: {
      embeds: [
        buildRtmPromptEmbed({
          colorHex: prevTeam.colorHex,
          title: `🪪 FINAL RTM MATCHED BY ${prevTeam.code}!`,
          description: res.message,
          footer: 'Auction Lot Settled',
        }),
      ],
      components: [],
    },
  };
}

export async function togglePauseAuction(
  client: Client,
  seasonId: string
): Promise<{ success: boolean; paused: boolean; message: string }> {
  const state = await prisma.auctionState.findUnique({ where: { seasonId } });
  if (!state) return { success: false, paused: false, message: '❌ No auction state found.' };

  if (state.status === 'PAUSED') {
    await prisma.auctionState.update({
      where: { seasonId },
      data: { status: 'ACTIVE' },
    });
    const loop = activeSeasonLoops.get(seasonId);
    if (loop) loop.running = true;
    if (state.currentLotId) {
      const endsAt = new Date(Date.now() + state.autoTimerSeconds * 1000);
      await prisma.auctionLot.update({
        where: { id: state.currentLotId },
        data: { endsAt },
      });
      await refreshLotMessage(client, state.currentLotId);
      await scheduleLotAutoClose(client, seasonId, state.currentLotId, state.autoTimerSeconds * 1000, state.guildId, state.channelId || undefined);
    }
    return { success: true, paused: false, message: '▶️ **Auction Resumed!** Bidding is live again.' };
  }

  stopContinuousAuction(seasonId);
  await prisma.auctionState.update({
    where: { seasonId },
    data: { status: 'PAUSED' },
  });
  if (state.currentLotId) {
    await refreshLotMessage(client, state.currentLotId);
  }
  return { success: true, paused: true, message: '⏸️ **Auction Paused!** All bids frozen safely in PostgreSQL.' };
}

/**
 * Crash-safe recovery: if hosting restarted mid-auction, resume any ACTIVE lot timer automatically!
 */
export async function resumeAuctionLoopsOnBoot(client: Client): Promise<void> {
  // Finalize any interrupted RTM_WINDOW lots cleanly so no auction gets wedged after restart
  const rtmInterrupted = await prisma.auctionLot.findMany({
    where: { status: 'RTM_WINDOW' },
  });
  for (const rLot of rtmInterrupted) {
    if (rLot.highestTeamId && rLot.currentBidLakhs > 0) {
      await finalizeLotAward(client, rLot.seasonId, rLot.id, {
        winnerTeamId: rLot.highestTeamId,
        finalPriceLakhs: rLot.currentBidLakhs,
        acquiredVia: 'AUCTION',
        extraNote: 'Recovered after server restart.',
      }).catch(() => {});
    }
  }

  const activeStates = await prisma.auctionState.findMany({
    where: { status: 'ACTIVE', currentLotId: { not: null } },
  });

  for (const st of activeStates) {
    if (!st.currentLotId) continue;
    const lot = await prisma.auctionLot.findUnique({ where: { id: st.currentLotId } });
    if (!lot || lot.status !== 'ACTIVE') continue;

    // Give managers 15s grace period after bot comes back online
    const nextEnds = new Date(Date.now() + 15_000);
    await prisma.auctionLot.update({
      where: { id: lot.id },
      data: { endsAt: nextEnds },
    });
    await refreshLotMessage(client, lot.id).catch(() => {});
    await scheduleLotAutoClose(client, st.seasonId, lot.id, 15_000);
    logger.info({ seasonId: st.seasonId, lotId: lot.id }, 'Resumed active auction lot after boot');
  }
}

export async function getAuctionSetSneakPeek(seasonId: string, setFilter?: string) {
  await buildAuctionPoolForSeason(seasonId, false);
  const resolved = setFilter ? resolveAuctionSetKey(setFilter) || setFilter : undefined;
  const where: any = { seasonId, status: 'QUEUED' };
  if (resolved) where.auctionSet = resolved;

  const queued = await prisma.auctionLot.findMany({
    where,
    include: { player: true },
    orderBy: [{ player: { overallRating: 'desc' } }],
    take: 25,
  });
  const shuffled = [...queued].sort(() => 0.5 - Math.random()).slice(0, 5);
  return { totalRemaining: queued.length, preview: shuffled, resolvedSet: resolved };
}

export async function getAuctionPoolsOverview(seasonId: string) {
  await buildAuctionPoolForSeason(seasonId, false);
  const [lotGroups, retainedRows, aucState] = await Promise.all([
    prisma.auctionLot.groupBy({
      by: ['auctionSet', 'status'],
      where: { seasonId },
      _count: { _all: true },
    }),
    prisma.teamRosterPlayer.findMany({
      where: { seasonId, acquiredVia: 'RETENTION' },
      include: { player: { select: { auctionSet: true } } },
    }),
    prisma.auctionState.findUnique({ where: { seasonId } }),
  ]);

  const statsMap = new Map<string, { queued: number; active: number; sold: number; unsold: number; retained: number }>();
  const ensure = (k: string) => {
    let row = statsMap.get(k);
    if (!row) {
      row = { queued: 0, active: 0, sold: 0, unsold: 0, retained: 0 };
      statsMap.set(k, row);
    }
    return row;
  };

  for (const g of lotGroups) {
    const r = ensure(g.auctionSet);
    if (g.status === 'QUEUED') r.queued += g._count._all;
    else if (g.status === 'ACTIVE' || g.status === 'RTM_WINDOW') r.active += g._count._all;
    else if (g.status === 'SOLD') r.sold += g._count._all;
    else if (g.status === 'UNSOLD') r.unsold += g._count._all;
  }
  for (const ret of retainedRows) {
    ensure(ret.player.auctionSet).retained++;
  }

  const nextPool = await findNextQueuedPool(seasonId);
  const pools = AUCTION_SET_ORDER.map((key) => {
    const s = statsMap.get(key) || { queued: 0, active: 0, sold: 0, unsold: 0, retained: 0 };
    return {
      key,
      label: AUCTION_SET_LABELS[key] || key,
      ...s,
      total: s.queued + s.active + s.sold + s.unsold + s.retained,
      isLive: aucState?.currentSet === key && aucState?.status === 'ACTIVE',
      isNext: nextPool?.setKey === key,
    };
  });

  return { pools, aucState, nextPoolKey: nextPool?.setKey ?? null };
}

export async function getAuctionPoolDetail(seasonId: string, setKey: string) {
  await buildAuctionPoolForSeason(seasonId, false);
  const [players, lots, roster] = await Promise.all([
    prisma.cricketPlayer.findMany({
      where: { auctionSet: setKey },
      orderBy: [{ overallRating: 'desc' }, { basePriceLakhs: 'desc' }, { name: 'asc' }],
    }),
    prisma.auctionLot.findMany({
      where: { seasonId, auctionSet: setKey },
      include: { highestTeam: true },
    }),
    prisma.teamRosterPlayer.findMany({
      where: { seasonId, player: { auctionSet: setKey } },
      include: { team: true },
    }),
  ]);

  const lotByPlayer = new Map(lots.map((l) => [l.playerId, l]));
  const rosterByPlayer = new Map(roster.map((r) => [r.playerId, r]));

  return {
    key: setKey,
    label: AUCTION_SET_LABELS[setKey] || setKey,
    items: players.map((p) => ({
      player: p,
      lot: lotByPlayer.get(p.id) || null,
      roster: rosterByPlayer.get(p.id) || null,
    })),
  };
}

export async function nominateUnsoldPlayerForTeam(opts: {
  seasonId: string;
  actorUserId: string;
  isAdmin: boolean;
  memberRoleIds?: string[];
  playerQuery: string;
  teamOverride?: string;
}): Promise<{ success: boolean; message: string; teamId?: string }> {
  const { team, error } = await resolveAuthorizedTeam(
    opts.seasonId,
    opts.actorUserId,
    opts.isAdmin,
    opts.teamOverride,
    opts.memberRoleIds || [],
    'AUCTION'
  );
  if (!team) {
    return { success: false, message: error || '❌ Only Franchise Managers or Auction Co-Managers can nominate Unsold players.' };
  }

  const player = await findPlayerByQuery(opts.playerQuery);
  if (!player) {
    return { success: false, message: `❌ Player matching \`${opts.playerQuery}\` not found.` };
  }

  const unsoldLot = await prisma.auctionLot.findUnique({
    where: { seasonId_playerId: { seasonId: opts.seasonId, playerId: player.id } },
  });
  if (!unsoldLot || unsoldLot.status !== 'UNSOLD') {
    return {
      success: false,
      message: `❌ **${player.name}** is not currently in the **UNSOLD** pool (status: \`${unsoldLot?.status || 'NOT_IN_AUCTION'}\`).`,
    };
  }

  const currentCount = await prisma.unsoldNomination.count({
    where: { seasonId: opts.seasonId, teamId: team.id },
  });
  const alreadyMine = await prisma.unsoldNomination.findUnique({
    where: { seasonId_teamId_playerId: { seasonId: opts.seasonId, teamId: team.id, playerId: player.id } },
  });
  if (alreadyMine) {
    return {
      success: false,
      teamId: team.id,
      message: `ℹ️ ${team.emoji} **${team.code}** already nominated **${player.name}** (${currentCount}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}).`,
    };
  }
  if (currentCount >= MAX_UNSOLD_NOMINATIONS_PER_TEAM) {
    return {
      success: false,
      teamId: team.id,
      message: `❌ ${team.emoji} **${team.code}** already nominated the max **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** Unsold players! Remove one first in \`/auction nominate\`.`,
    };
  }

  await prisma.unsoldNomination.create({
    data: { seasonId: opts.seasonId, teamId: team.id, playerId: player.id },
  });
  const newCount = currentCount + 1;
  return {
    success: true,
    teamId: team.id,
    message: `🎟️ ${team.emoji} **${team.code}** nominated **${player.name}** (${formatLakhs(player.basePriceLakhs)} base) for Re-Auction! [**${newCount}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}**]`,
  };
}

export async function removeUnsoldNominationForTeam(opts: {
  seasonId: string;
  teamId: string;
  playerQueryOrId: string;
}): Promise<{ success: boolean; message: string }> {
  const existing = await prisma.unsoldNomination.findMany({
    where: { seasonId: opts.seasonId, teamId: opts.teamId },
    include: { player: true },
  });
  const low = opts.playerQueryOrId.trim().toLowerCase();
  const hit = existing.find(
    (x) => x.playerId === opts.playerQueryOrId || x.player.name.toLowerCase().includes(low)
  );
  if (!hit) {
    return { success: false, message: `❌ \`${opts.playerQueryOrId}\` is not in your Unsold nominations.` };
  }
  await prisma.unsoldNomination.delete({ where: { id: hit.id } });
  return {
    success: true,
    message: `🗑️ Removed **${hit.player.name}** from your Re-Auction nominations (${existing.length - 1}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}).`,
  };
}

export async function autoNominateAiUnsoldForTeam(seasonId: string, teamId: string): Promise<{
  success: boolean;
  addedNames: string[];
  totalCount: number;
}> {
  const analysis = await analyzeTeamAuctionState(seasonId, teamId);
  const existing = await prisma.unsoldNomination.findMany({
    where: { seasonId, teamId },
  });
  const existingIds = new Set(existing.map((e) => e.playerId));
  const slotsFree = Math.max(0, MAX_UNSOLD_NOMINATIONS_PER_TEAM - existing.length);
  if (slotsFree === 0) {
    return { success: true, addedNames: [], totalCount: existing.length };
  }

  const { items } = await getSmartCandidatePoolPlayers(seasonId, analysis.team.code, { onlyUnsold: true });
  const ranked = items
    .filter((i) => !existingIds.has(i.player.id))
    .map((i) => ({ player: i.player, eval: evaluatePlayerFitForTeam(analysis, i.player) }))
    .filter((x) => x.eval.safeCapLakhs >= x.player.basePriceLakhs && x.eval.fitScore > 0)
    .sort((a, b) => b.eval.fitScore - a.eval.fitScore || b.player.overallRating - a.player.overallRating)
    .slice(0, slotsFree);

  for (const r of ranked) {
    await prisma.unsoldNomination
      .create({ data: { seasonId, teamId, playerId: r.player.id } })
      .catch(() => {});
  }

  return {
    success: true,
    addedNames: ranked.map((r) => `${r.player.name} (Fit ${r.eval.fitScore})`),
    totalCount: existing.length + ranked.length,
  };
}

export async function buildUnsoldNominationsBoardEmbed(seasonId: string): Promise<EmbedBuilder> {
  const [teams, noms, totalUnsold] = await Promise.all([
    prisma.franchiseTeam.findMany({ where: { seasonId }, orderBy: { code: 'asc' } }),
    prisma.unsoldNomination.findMany({
      where: { seasonId },
      include: { player: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.auctionLot.count({ where: { seasonId, status: 'UNSOLD' } }),
  ]);

  const byTeam = new Map<string, string[]>();
  const uniquePlayers = new Set<string>();
  for (const n of noms) {
    uniquePlayers.add(n.playerId);
    const list = byTeam.get(n.teamId) || [];
    list.push(`${n.player.name} (${formatLakhs(n.player.basePriceLakhs)})`);
    byTeam.set(n.teamId, list);
  }

  const lines = teams.map((t) => {
    const picks = byTeam.get(t.id) || [];
    return `${t.emoji} **${t.code} (${picks.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}):** ${picks.length > 0 ? picks.join(', ') : '*None yet*'}`;
  });

  return new EmbedBuilder()
    .setColor('#38BDF8')
    .setTitle(`♻️ Unsold Re-Auction Nominations Board (${uniquePlayers.size} Unique Players)`)
    .setDescription(
      `**Total Unsold Pool:** ${totalUnsold} players • **Max Picks Per Team:** ${MAX_UNSOLD_NOMINATIONS_PER_TEAM}\n\n` +
        lines.join('\n')
    )
    .setFooter({ text: 'Every team can nominate up to 5 players via /auction nominate or the Pick button!' });
}

export async function buildUnsoldNominationPanelPayload(seasonId: string, teamId: string) {
  const [analysis, myNoms, cand] = await Promise.all([
    analyzeTeamAuctionState(seasonId, teamId),
    prisma.unsoldNomination.findMany({
      where: { seasonId, teamId },
      include: { player: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.auctionLot.findMany({
      where: { seasonId, status: 'UNSOLD' },
      include: { player: true },
    }),
  ]);

  const { team, season } = analysis;
  const myIds = new Set(myNoms.map((n) => n.playerId));
  const rankedAvailable = cand
    .filter((l) => !myIds.has(l.playerId))
    .map((l) => ({ lot: l, eval: evaluatePlayerFitForTeam(analysis, l.player) }))
    .sort((a, b) => b.eval.fitScore - a.eval.fitScore || b.lot.player.overallRating - a.lot.player.overallRating)
    .slice(0, 25);

  const nomText =
    myNoms.length > 0
      ? myNoms
          .map(
            (n, i) =>
              `**${i + 1}. ${n.player.name}** (${formatPlayerRoleTag(n.player)} • OVR **${n.player.overallRating}** • Base **${formatLakhs(n.player.basePriceLakhs)}**)`
          )
          .join('\n')
      : `*No Unsold players nominated yet (${myNoms.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}).*`;

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🎟️ Unsold Re-Auction Picks (${myNoms.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}) — ${team.emoji} ${team.name}`)
    .setDescription(
      `Every team can pick up to **${MAX_UNSOLD_NOMINATIONS_PER_TEAM} Unsold players** to bring back for Re-Auction!\n` +
        `• **Squad:** **${analysis.squadCount}/${season.minSquadSize}** min • **Purse Left:** **${formatLakhs(analysis.remainingPurseLakhs)}** (Max Bid **${formatLakhs(analysis.maxSingleBidLakhs)}** keeping ₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L/slot)\n\n` +
        `**📋 Your Selected Re-Auction Picks:**\n${nomText}`
    );

  const rows: any[] = [];
  if (myNoms.length < MAX_UNSOLD_NOMINATIONS_PER_TEAM && rankedAvailable.length > 0) {
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`aucnom:add:${seasonId}:${team.id}`)
          .setPlaceholder(`➕ Add Unsold Player Ranked by AI Fit (${myNoms.length}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM})`)
          .addOptions(
            rankedAvailable.map((r) => ({
              label: `${r.lot.player.name} (Fit ${r.eval.fitScore} • Base ${formatLakhs(r.lot.player.basePriceLakhs)})`.slice(0, 95),
              value: r.lot.player.id,
              description: `${formatPlayerRoleTag(r.lot.player)} • ${r.eval.fillsGaps[0] || 'Backup'} • Cap ${formatLakhs(r.eval.fairMaxBidLakhs)}`.slice(0, 95),
            }))
          )
      )
    );
  }

  if (myNoms.length > 0) {
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`aucnom:del:${seasonId}:${team.id}`)
          .setPlaceholder('🗑️ Remove a Nominated Player')
          .addOptions(
            myNoms.map((n) => ({
              label: `Remove: ${n.player.name} (${formatLakhs(n.player.basePriceLakhs)})`.slice(0, 95),
              value: n.playerId,
            }))
          )
      )
    );
  }

  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`aucnom:ai:${seasonId}:${team.id}`)
        .setLabel('AI Pick Remaining Gaps')
        .setEmoji('🤖')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`aucnom:clear:${seasonId}:${team.id}`)
        .setLabel('Clear My Picks')
        .setEmoji('🧹')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`aucnom:refresh:${seasonId}:${team.id}`)
        .setLabel('Refresh')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  return { embeds: [embed], components: rows };
}

export async function launchNominatedUnsoldReauction(opts: {
  client: Client;
  seasonId: string;
  guildId: string;
  channelId: string;
  actorUserId: string;
  allowAllFallback?: boolean;
}): Promise<{ ok: boolean; requeuedCount: number; message: string; nominatedMode: boolean }> {
  const noms = await prisma.unsoldNomination.findMany({
    where: { seasonId: opts.seasonId },
    select: { playerId: true },
  });
  const nominatedIds = Array.from(new Set(noms.map((n) => n.playerId)));

  let requeued = 0;
  let nominatedMode = false;

  if (nominatedIds.length > 0) {
    nominatedMode = true;
    const res = await prisma.auctionLot.updateMany({
      where: { seasonId: opts.seasonId, status: 'UNSOLD', playerId: { in: nominatedIds } },
      data: {
        status: 'QUEUED',
        currentBidLakhs: 0,
        highestTeamId: null,
        bidCount: 0,
        endsAt: null,
        bidHistoryJson: '[]',
      },
    });
    requeued = res.count;
    await prisma.unsoldNomination.deleteMany({ where: { seasonId: opts.seasonId } });
  } else if (opts.allowAllFallback) {
    requeued = await buildAuctionPoolForSeason(opts.seasonId, true);
  } else {
    return {
      ok: false,
      requeuedCount: 0,
      nominatedMode: false,
      message: `ℹ️ No teams have nominated any Unsold players yet! Teams can pick up to **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** players via **Pick My 5 Unsold** or \`/auction nominate <player>\` (or Admin can run \`/auction unsold mode:all\`).`,
    };
  }

  if (requeued === 0) {
    return {
      ok: false,
      requeuedCount: 0,
      nominatedMode,
      message: 'ℹ️ No eligible Unsold lots remain to re-queue.',
    };
  }

  const nextPool = await findNextQueuedPool(opts.seasonId);
  if (!nextPool) {
    return { ok: false, requeuedCount: 0, nominatedMode, message: 'ℹ️ No queued pools ready.' };
  }

  void startNextQueuedLot({
    client: opts.client,
    seasonId: opts.seasonId,
    guildId: opts.guildId,
    channelId: opts.channelId,
    setFilter: nextPool.setKey,
    continuous: true,
    announcePool: true,
    startedByUserId: opts.actorUserId,
    isAcceleratedUnsold: true,
  });

  return {
    ok: true,
    requeuedCount: requeued,
    nominatedMode,
    message:
      nominatedMode
        ? `♻️ <@${opts.actorUserId}> launched the **Nominated Unsold Re-Auction** (**${requeued}** manager-nominated players queued, starting with **${AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey}**)!`
        : `♻️ <@${opts.actorUserId}> launched the **Accelerated Unsold Round** (**${requeued}** unsold players queued, starting with **${AUCTION_SET_LABELS[nextPool.setKey] || nextPool.setKey}**)!`,
  };
}

export async function handlePoolGateButtonInteraction(opts: {
  client: Client;
  action: 'pool_next' | 'pool_halt' | 'pool_unsold' | 'pool_unsold_nominated';
  seasonId: string;
  nextPoolKey?: string;
  allowedUserId: string;
  actorUserId: string;
  guildId: string;
  guildOwnerId?: string | null;
  channelId: string;
}): Promise<{
  allowed: boolean;
  updateContent: string;
}> {
  const isOwnerOrAuctioneer =
    opts.actorUserId === opts.allowedUserId ||
    (opts.guildOwnerId && opts.actorUserId === opts.guildOwnerId);

  if (!isOwnerOrAuctioneer) {
    return {
      allowed: false,
      updateContent: opts.allowedUserId
        ? `❌ Only <@${opts.allowedUserId}> can choose whether to start the next pool or halt.`
        : '❌ Only the Server Owner / Auctioneer can use pool controls.',
    };
  }

  if (opts.action === 'pool_halt') {
    stopContinuousAuction(opts.seasonId);
    await prisma.auctionState
      .updateMany({
        where: { seasonId: opts.seasonId },
        data: { status: 'PAUSED', currentLotId: null },
      })
      .catch(() => {});
    return {
      allowed: true,
      updateContent: `⏸️ **Auction Halted** by <@${opts.actorUserId}>. Run \`/auction start\` anytime to pick up with the next pool!`,
    };
  }

  if (opts.action === 'pool_unsold' || opts.action === 'pool_unsold_nominated') {
    const res = await launchNominatedUnsoldReauction({
      client: opts.client,
      seasonId: opts.seasonId,
      guildId: opts.guildId,
      channelId: opts.channelId,
      actorUserId: opts.actorUserId,
      allowAllFallback: opts.action === 'pool_unsold',
    });
    if (!res.ok) {
      return { allowed: false, updateContent: res.message };
    }
    return { allowed: true, updateContent: res.message };
  }

  // pool_next
  const targetPool = opts.nextPoolKey;
  if (!targetPool) {
    return { allowed: true, updateContent: '🏁 No next pool specified.' };
  }
  const label = AUCTION_SET_LABELS[targetPool] || targetPool;
  void startNextQueuedLot({
    client: opts.client,
    seasonId: opts.seasonId,
    guildId: opts.guildId,
    channelId: opts.channelId,
    setFilter: targetPool,
    continuous: true,
    announcePool: true,
    startedByUserId: opts.actorUserId,
  });

  return {
    allowed: true,
    updateContent: `▶️ <@${opts.actorUserId}> started **${label}**!`,
  };
}

/**
 * Resets live auction progress (AUCTION/RTM buys & lots back to QUEUED) while preserving all RETENTION & ICON picks.
 */
export async function resetAuctionProgressForSeason(seasonId: string): Promise<{
  refundedBuysCount: number;
  queuedLotsCount: number;
}> {
  stopContinuousAuction(seasonId);
  for (const [lotId, sess] of activeRtmSessions.entries()) {
    if (sess.seasonId === seasonId) clearRtmSession(lotId);
  }

  const auctionRows = await prisma.teamRosterPlayer.findMany({
    where: { seasonId, acquiredVia: { in: ['AUCTION', 'RTM'] } },
    select: { id: true, teamId: true, priceLakhs: true },
  });

  await prisma.$transaction(async (tx) => {
    const refundByTeam = new Map<string, number>();
    for (const r of auctionRows) {
      refundByTeam.set(r.teamId, (refundByTeam.get(r.teamId) ?? 0) + r.priceLakhs);
    }

    if (auctionRows.length > 0) {
      await tx.teamRosterPlayer.deleteMany({
        where: { id: { in: auctionRows.map((r) => r.id) } },
      });
    }

    for (const [teamId, refundLakhs] of refundByTeam.entries()) {
      await tx.franchiseTeam.update({
        where: { id: teamId },
        data: { spentLakhs: { decrement: refundLakhs } },
      });
    }

    await tx.unsoldNomination.deleteMany({ where: { seasonId } });

    await tx.auctionLot.updateMany({
      where: { seasonId },
      data: {
        status: 'QUEUED',
        currentBidLakhs: 0,
        highestTeamId: null,
        bidCount: 0,
        endsAt: null,
        soldAt: null,
        bidHistoryJson: '[]',
      },
    });

    await tx.auctionState.updateMany({
      where: { seasonId },
      data: {
        status: 'PAUSED',
        currentLotId: null,
        currentSet: 'MARQUEE_1',
      },
    });
  }, PRISMA_INTERACTIVE_TX_OPTS);

  await syncTeamRtmCardsForSeason(seasonId);
  await buildAuctionPoolForSeason(seasonId, false);
  const queuedLotsCount = await prisma.auctionLot.count({
    where: { seasonId, status: 'QUEUED' },
  });

  return {
    refundedBuysCount: auctionRows.length,
    queuedLotsCount,
  };
}
