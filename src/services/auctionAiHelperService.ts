import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { prisma } from '../database/prisma.js';
import {
  AUCTION_SET_LABELS,
  DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS,
  ICON_AUCTION_SET,
  computeMaxSafeSpendLakhs,
  isNoRtmExpansionTeam,
} from '../config/constants.js';
import { isPlayerEligibleForLeague } from '../config/leagueEligibility.js';
import { formatLakhs, formatPlayerRoleTag } from '../utils/formatters.js';
import type { CricketPlayer, FranchiseTeam, LeagueSeason } from '../../generated/prisma/client/client.js';

export type AuctionHelperTab = 'OVERVIEW' | 'TARGETS' | 'BARGAINS' | 'ACTIVE_LOT';

export interface SquadGapItem {
  key: string;
  label: string;
  severity: 'CRITICAL' | 'HIGH' | 'DEPTH';
  current: number;
  target: number;
  suggestedBudgetLakhs: number;
  hint: string;
}

export interface TeamAuctionAnalysis {
  season: LeagueSeason;
  team: FranchiseTeam;
  rosterPlayers: CricketPlayer[];
  squadCount: number;
  overseasCount: number;
  overseasLeft: number;
  remainingPurseLakhs: number;
  slotsLeftToMin: number;
  totalReserveLockedLakhs: number;
  maxSingleBidLakhs: number;
  avgPerMinSlotLakhs: number;
  strategyTier: 'FLUSH' | 'BALANCED' | 'TIGHT' | 'MIN_MET';
  gaps: SquadGapItem[];
  counts: {
    wk: number;
    openers: number;
    middleFinishers: number;
    paceAr: number;
    spinAr: number;
    newBallPace: number;
    deathPace: number;
    fastTotal: number;
    spinTotal: number;
    leftHandBatters: number;
  };
}

export interface PlayerFitEvaluation {
  player: CricketPlayer;
  fitScore: number;
  verdict: 'STRONG_BUY' | 'VALUE_BID' | 'DEPTH_FILL' | 'PASS';
  verdictBadge: string;
  fairMaxBidLakhs: number;
  safeCapLakhs: number;
  fillsGaps: string[];
  reasons: string[];
}

export async function analyzeTeamAuctionState(seasonId: string, teamId: string): Promise<TeamAuctionAnalysis> {
  const [season, team, rosterRows] = await Promise.all([
    prisma.leagueSeason.findUniqueOrThrow({ where: { id: seasonId } }),
    prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } }),
    prisma.teamRosterPlayer.findMany({
      where: { teamId },
      include: { player: true },
    }),
  ]);

  const rosterPlayers = rosterRows.map((r) => r.player);
  const squadCount = rosterPlayers.length;
  const overseasCount = rosterPlayers.filter((p) => p.isOverseas).length;
  const overseasLeft = Math.max(0, season.maxOverseasSquad - overseasCount);

  const guard = computeMaxSafeSpendLakhs({
    totalPurseLakhs: team.totalPurseLakhs,
    spentLakhs: team.spentLakhs,
    currentSquadCount: squadCount,
    minSquadSize: season.minSquadSize,
  });

  const slotsLeftToMin = Math.max(0, season.minSquadSize - squadCount);
  const totalReserveLockedLakhs = slotsLeftToMin * DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS;
  const avgPerMinSlotLakhs = slotsLeftToMin > 0 ? Math.floor(guard.remainingPurseLakhs / slotsLeftToMin) : guard.remainingPurseLakhs;

  const strategyTier: TeamAuctionAnalysis['strategyTier'] =
    slotsLeftToMin === 0
      ? 'MIN_MET'
      : avgPerMinSlotLakhs >= 500
      ? 'FLUSH'
      : avgPerMinSlotLakhs >= 200
      ? 'BALANCED'
      : 'TIGHT';

  const counts = {
    wk: rosterPlayers.filter((p) => p.primaryRole === 'WICKETKEEPER' || p.keepingOvr >= 76).length,
    openers: rosterPlayers.filter((p) => p.battingOrderHint === 'OPENER' && p.battingOvr >= 70).length,
    middleFinishers: rosterPlayers.filter(
      (p) => ['MIDDLE_ORDER', 'FINISHER', 'TOP_ORDER'].includes(p.battingOrderHint) && p.battingOvr >= 73
    ).length,
    paceAr: rosterPlayers.filter((p) => p.primaryRole === 'ALL_ROUNDER' && p.bowlingCategory === 'FAST').length,
    spinAr: rosterPlayers.filter((p) => p.primaryRole === 'ALL_ROUNDER' && p.bowlingCategory === 'SPIN').length,
    newBallPace: rosterPlayers.filter((p) => p.bowlingCategory === 'FAST' && p.paceSwing >= 76).length,
    deathPace: rosterPlayers.filter((p) => p.bowlingCategory === 'FAST' && p.paceDeath >= 78).length,
    fastTotal: rosterPlayers.filter((p) => p.bowlingCategory === 'FAST' && p.bowlingOvr >= 68).length,
    spinTotal: rosterPlayers.filter((p) => p.bowlingCategory === 'SPIN' && p.bowlingOvr >= 68).length,
    leftHandBatters: rosterPlayers.filter((p) => p.battingHand === 'LHB' && p.battingOvr >= 72).length,
  };

  const gaps: SquadGapItem[] = [];
  const addGap = (
    key: string,
    label: string,
    current: number,
    target: number,
    criticalThreshold: number,
    weightPct: number,
    hint: string
  ) => {
    if (current >= target) return;
    const severity: SquadGapItem['severity'] = current <= criticalThreshold ? 'CRITICAL' : current + 1 >= target ? 'DEPTH' : 'HIGH';
    const rawBudget = Math.round((guard.maxSafeSpendLakhs * weightPct) / 100 / 25) * 25;
    gaps.push({
      key,
      label,
      severity,
      current,
      target,
      suggestedBudgetLakhs: Math.max(20, Math.min(guard.maxSafeSpendLakhs, rawBudget)),
      hint,
    });
  };

  addGap('WK', 'Specialist Wicketkeeper', counts.wk, 2, 0, 18, 'Need at least 1 primary + 1 backup gloveman');
  addGap('OPENER', 'Powerplay Openers', counts.openers, 3, 0, 20, 'Look for high Timing & Pace-hitting openers');
  addGap('DEATH_PACE', 'Death-Over Pacers (paceDeath 78+)', counts.deathPace, 2, 0, 26, 'Crucial for Overs 16–20 control');
  addGap('NEW_BALL', 'New-Ball Swing Pacers', counts.newBallPace, 2, 0, 18, 'Exploits Powerplay swing');
  addGap(
    'SPIN',
    team.homePitchType === 'SPIN_TURNER' ? 'Lead Spinners (Home Turner Bonus!)' : 'Quality Spinners',
    counts.spinTotal,
    team.homePitchType === 'SPIN_TURNER' ? 3 : 2,
    0,
    team.homePitchType === 'SPIN_TURNER' ? 24 : 16,
    'Controls Middle Overs 7–15'
  );
  addGap('MID_FINISH', 'Middle Order / Finishers', counts.middleFinishers, 4, 1, 18, 'Need spin-hitters + Power 80+ finishers');
  addGap('ALL_ROUNDER', 'All-Rounders (Pace + Spin Balance)', counts.paceAr + counts.spinAr, 2, 0, 16, 'Adds 6th bowling option & batting depth');
  addGap('LHB', 'Left-Hand Batting Variety', counts.leftHandBatters, 2, -1, 12, 'Breaks opposition spin/angle matchups');

  const sevRank = { CRITICAL: 0, HIGH: 1, DEPTH: 2 };
  gaps.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  return {
    season,
    team,
    rosterPlayers,
    squadCount,
    overseasCount,
    overseasLeft,
    remainingPurseLakhs: guard.remainingPurseLakhs,
    slotsLeftToMin,
    totalReserveLockedLakhs,
    maxSingleBidLakhs: guard.maxSafeSpendLakhs,
    avgPerMinSlotLakhs,
    strategyTier,
    gaps,
    counts,
  };
}

export function evaluatePlayerFitForTeam(
  analysis: TeamAuctionAnalysis,
  player: CricketPlayer,
  currentLotBidLakhs = 0
): PlayerFitEvaluation {
  const safeCap = analysis.maxSingleBidLakhs;
  if (analysis.squadCount >= analysis.season.maxSquadSize) {
    return {
      player,
      fitScore: 0,
      verdict: 'PASS',
      verdictBadge: '🔴 PASS (Squad Full 25/25)',
      fairMaxBidLakhs: 0,
      safeCapLakhs: 0,
      fillsGaps: [],
      reasons: ['Your franchise already reached the max 25-player squad limit.'],
    };
  }

  if (player.isOverseas && analysis.overseasLeft <= 0) {
    return {
      player,
      fitScore: 0,
      verdict: 'PASS',
      verdictBadge: '🔴 PASS (Overseas Cap 8/8 Full)',
      fairMaxBidLakhs: 0,
      safeCapLakhs: 0,
      fillsGaps: [],
      reasons: [`You already have ${analysis.overseasCount}/${analysis.season.maxOverseasSquad} overseas players.`],
    };
  }

  let fitScore = Math.max(20, (player.overallRating - 62) * 1.45);
  const fillsGaps: string[] = [];
  const reasons: string[] = [];
  const gapByKey = new Map(analysis.gaps.map((g) => [g.key, g]));

  const creditGap = (key: string, ptsCrit: number, ptsHigh: number, ptsDepth: number, why: string) => {
    const g = gapByKey.get(key);
    if (!g) return;
    fitScore += g.severity === 'CRITICAL' ? ptsCrit : g.severity === 'HIGH' ? ptsHigh : ptsDepth;
    fillsGaps.push(g.label);
    reasons.push(why);
  };

  if (player.primaryRole === 'WICKETKEEPER' || player.keepingOvr >= 76) {
    creditGap('WK', 28, 18, 8, `Fills Wicketkeeper need (WK ${player.keepingOvr}, BAT ${player.battingOvr})`);
  }
  if (player.battingOrderHint === 'OPENER' && player.battingOvr >= 72) {
    creditGap('OPENER', 24, 15, 7, `Strong Opening option (BAT ${player.battingOvr}, Timing ${player.batTiming})`);
  }
  if (['MIDDLE_ORDER', 'FINISHER', 'TOP_ORDER'].includes(player.battingOrderHint) && player.battingOvr >= 74) {
    creditGap('MID_FINISH', 20, 13, 6, `Boosts Middle/Finisher core (Power ${player.batPower}, vsSpin ${player.batVsSpin})`);
  }
  if (player.bowlingCategory === 'FAST' && player.paceDeath >= 78) {
    creditGap('DEATH_PACE', 30, 19, 9, `Death-over weapon (Death ${player.paceDeath}, Speed ${player.paceSpeed})`);
  }
  if (player.bowlingCategory === 'FAST' && player.paceSwing >= 76) {
    creditGap('NEW_BALL', 22, 14, 7, `New-ball swing threat (Swing ${player.paceSwing})`);
  }
  if (player.bowlingCategory === 'SPIN' && player.bowlingOvr >= 72) {
    creditGap('SPIN', 24, 15, 8, `Middle-over spin weapon (Turn ${player.spinTurn}, Ctrl ${player.spinControl})`);
  }
  if (player.primaryRole === 'ALL_ROUNDER') {
    creditGap('ALL_ROUNDER', 22, 15, 7, `Dual-skill balance (${player.allRounderType.replace('_', ' ')})`);
  }
  if (player.battingHand === 'LHB' && player.battingOvr >= 74) {
    creditGap('LHB', 8, 6, 4, 'Adds valuable Left-Hand batting matchup edge');
  }

  // Home pitch synergy boost
  if (analysis.team.homePitchType === 'SPIN_TURNER' && (player.spinTurn >= 76 || player.batVsSpin >= 82)) {
    fitScore += 7;
    reasons.push(`Suits your Spin-Turner home ground (${analysis.team.homeVenue.split(',')[0]})`);
  } else if (analysis.team.homePitchType === 'FLAT_HIGHWAY' && (player.batPower >= 82 || player.paceDeath >= 82)) {
    fitScore += 7;
    reasons.push(`High-impact fit for your Flat Highway home venue`);
  } else if (analysis.team.homePitchType === 'PACE_BOUNCE' && (player.paceSpeed >= 84 || player.batVsPace >= 82)) {
    fitScore += 7;
    reasons.push(`Thrives on your Pace & Bounce home deck`);
  }

  if (!player.isOverseas && analysis.overseasCount >= Math.max(5, analysis.season.maxOverseasSquad - 2)) {
    fitScore += 6;
    reasons.push('Domestic Indian slot preserves precious Overseas spots');
  } else if (player.isOverseas && analysis.overseasLeft <= 2 && player.overallRating < 81) {
    fitScore -= 12;
    reasons.push('⚠️ Uses one of your final Overseas slots without elite 81+ rating');
  }

  fitScore = Math.round(Math.max(5, Math.min(99, fitScore)));

  // Compute realistic AI fair valuation scaled by OVR + gaps + remaining budget tier
  const tierFactor =
    analysis.strategyTier === 'FLUSH'
      ? 1.15
      : analysis.strategyTier === 'BALANCED'
      ? 0.92
      : analysis.strategyTier === 'TIGHT'
      ? 0.45
      : 0.85;
  const ovrDelta = Math.max(0, player.overallRating - 68);
  const rawMarketLakhs = 20 + Math.pow(ovrDelta, 1.38) * 32; // OVR 72 -> ~240L, OVR 80 -> ~1000L, OVR 88 -> ~1950L
  const gapMult = fillsGaps.length >= 2 ? 1.2 : fillsGaps.length === 1 ? 1.08 : 0.72;
  let fairMaxBidLakhs = Math.round((rawMarketLakhs * gapMult * tierFactor) / 25) * 25;
  fairMaxBidLakhs = Math.max(player.basePriceLakhs, Math.min(safeCap, fairMaxBidLakhs));
  if (player.basePriceLakhs <= 20 && fairMaxBidLakhs < 20) fairMaxBidLakhs = Math.min(safeCap, 20);

  let verdict: PlayerFitEvaluation['verdict'] = 'VALUE_BID';
  let verdictBadge = `🟡 VALUE BID (Up to ${formatLakhs(fairMaxBidLakhs)})`;

  if (safeCap < player.basePriceLakhs) {
    verdict = 'PASS';
    verdictBadge = `🔴 PASS (Exceeds ₹20L/slot Safe Cap ${formatLakhs(safeCap)})`;
  } else if (currentLotBidLakhs > fairMaxBidLakhs && currentLotBidLakhs > 0) {
    verdict = 'PASS';
    verdictBadge = `🔴 PASS / STOP (Live Bid ${formatLakhs(currentLotBidLakhs)} > AI Fair Value ${formatLakhs(fairMaxBidLakhs)})`;
  } else if (fitScore >= 78 && fillsGaps.length >= 1) {
    verdict = 'STRONG_BUY';
    verdictBadge = `🟢 STRONG BUY (Max Bid ${formatLakhs(fairMaxBidLakhs)})`;
  } else if (player.basePriceLakhs <= 50 && analysis.slotsLeftToMin > 0 && fitScore >= 45) {
    verdict = 'DEPTH_FILL';
    verdictBadge = `💎 SMART DEPTH PICK (Up to ${formatLakhs(Math.max(player.basePriceLakhs, fairMaxBidLakhs))})`;
  } else if (fillsGaps.length === 0 && player.overallRating < 83) {
    verdict = 'PASS';
    verdictBadge = `🔴 SKIP / BACKUP ONLY (Low Gap Fit • Fair Cap ${formatLakhs(fairMaxBidLakhs)})`;
  }

  return {
    player,
    fitScore,
    verdict,
    verdictBadge,
    fairMaxBidLakhs,
    safeCapLakhs: safeCap,
    fillsGaps,
    reasons: reasons.slice(0, 3),
  };
}

export async function getSmartCandidatePoolPlayers(
  seasonId: string,
  teamCode: string,
  opts?: { onlyUnsold?: boolean; maxBasePriceLakhs?: number }
): Promise<{ sourceLabel: string; items: Array<{ player: CricketPlayer; auctionSet: string; status: string }> }> {
  const [seasonMeta, ownedRows, activeOrQueued, unsoldLots] = await Promise.all([
    prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { leagueCode: true } }),
    prisma.teamRosterPlayer.findMany({ where: { seasonId }, select: { playerId: true } }),
    prisma.auctionLot.findMany({
      where: { seasonId, status: { in: ['QUEUED', 'ACTIVE'] } },
      include: { player: true },
    }),
    prisma.auctionLot.findMany({
      where: { seasonId, status: 'UNSOLD' },
      include: { player: true },
    }),
  ]);
  const leagueCode = (seasonMeta as any)?.leagueCode || 'IPL';
  const ownedSet = new Set(ownedRows.map((r) => r.playerId));

  if (opts?.onlyUnsold) {
    const filtered = unsoldLots
      .filter(
        (l) =>
          !ownedSet.has(l.playerId) &&
          isPlayerEligibleForLeague(l.player, leagueCode) &&
          (!opts.maxBasePriceLakhs || l.player.basePriceLakhs <= opts.maxBasePriceLakhs)
      )
      .map((l) => ({ player: l.player, auctionSet: l.auctionSet, status: 'UNSOLD' }));
    return { sourceLabel: 'Unsold Pool', items: filtered };
  }

  if (activeOrQueued.length > 0) {
    const filtered = activeOrQueued
      .filter(
        (l) =>
          !ownedSet.has(l.playerId) &&
          isPlayerEligibleForLeague(l.player, leagueCode) &&
          (!opts?.maxBasePriceLakhs || l.player.basePriceLakhs <= opts.maxBasePriceLakhs)
      )
      .map((l) => ({ player: l.player, auctionSet: l.auctionSet, status: l.status }));
    return { sourceLabel: 'Upcoming Auction Pools', items: filtered };
  }

  const allUnownedRaw = await prisma.cricketPlayer.findMany({
    where: {
      id: { notIn: Array.from(ownedSet) },
      auctionSet: { not: ICON_AUCTION_SET },
      ...(opts?.maxBasePriceLakhs ? { basePriceLakhs: { lte: opts.maxBasePriceLakhs } } : {}),
    },
    orderBy: [{ overallRating: 'desc' }],
  });
  const allUnowned = allUnownedRaw.filter((p) => isPlayerEligibleForLeague(p, leagueCode));

  // Pre-auction: expansion teams (KTK / RPS) draft from Unassigned Pools
  const isExpansion = isNoRtmExpansionTeam(teamCode);
  return {
    sourceLabel: isExpansion ? `Available Players & ${teamCode} Expansion Pools` : 'Available Unowned Players',
    items: allUnowned.map((p) => ({ player: p, auctionSet: p.auctionSet, status: 'AVAILABLE' })),
  };
}

export async function buildAuctionHelperMessagePayload(
  seasonId: string,
  teamId: string,
  opts?: { tab?: AuctionHelperTab; playerFocus?: CricketPlayer | null }
) {
  const tab: AuctionHelperTab = opts?.playerFocus ? 'ACTIVE_LOT' : opts?.tab || 'OVERVIEW';
  const needCandidates = tab === 'TARGETS' || tab === 'BARGAINS';
  const [analysis, activeLot] = await Promise.all([
    analyzeTeamAuctionState(seasonId, teamId),
    prisma.auctionLot.findFirst({
      where: { seasonId, status: { in: ['ACTIVE', 'RTM_WINDOW'] } },
      include: { player: true, highestTeam: true },
    }),
  ]);
  const { team, season } = analysis;

  const candPromise = needCandidates
    ? getSmartCandidatePoolPlayers(seasonId, team.code, {
        maxBasePriceLakhs: tab === 'BARGAINS' ? 75 : undefined,
      })
    : null;

  const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`auchelp:tab:${team.id}:OVERVIEW`)
      .setLabel('Gaps & Budget')
      .setEmoji('📊')
      .setStyle(tab === 'OVERVIEW' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`auchelp:tab:${team.id}:TARGETS`)
      .setLabel('Top Gap Targets')
      .setEmoji('🎯')
      .setStyle(tab === 'TARGETS' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`auchelp:tab:${team.id}:BARGAINS`)
      .setLabel('₹20L-₹75L Steals')
      .setEmoji('💎')
      .setStyle(tab === 'BARGAINS' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`auchelp:tab:${team.id}:ACTIVE_LOT`)
      .setLabel('Eval Active Lot')
      .setEmoji('🔥')
      .setStyle(tab === 'ACTIVE_LOT' ? ButtonStyle.Primary : ButtonStyle.Secondary)
  );

  if (tab === 'ACTIVE_LOT') {
    const targetPlayer = opts?.playerFocus || activeLot?.player || null;
    if (!targetPlayer) {
      const embed = new EmbedBuilder()
        .setColor(team.colorHex as `#${string}`)
        .setTitle(`🤖 AI Auction Scout — ${team.emoji} ${team.code}`)
        .setDescription(
          `*No auction lot is currently on the block in \`#auction-hall\`.*\n` +
            `Pass a player name anytime with \`/auction helper player:<name>\` (or \`-aihelper <name>\`) to evaluate exact Fit Score & Max Safe Bid for **${team.code}**!`
        );
      return { embeds: [embed], components: [navRow] };
    }

    const currentBid = activeLot && activeLot.playerId === targetPlayer.id ? activeLot.currentBidLakhs || activeLot.basePriceLakhs : 0;
    const evalRes = evaluatePlayerFitForTeam(analysis, targetPlayer, currentBid);
    const embed = new EmbedBuilder()
      .setColor(
        evalRes.verdict === 'STRONG_BUY'
          ? '#22C55E'
          : evalRes.verdict === 'VALUE_BID' || evalRes.verdict === 'DEPTH_FILL'
          ? '#F59E0B'
          : '#EF4444'
      )
      .setTitle(`🤖 AI Target Evaluation — ${targetPlayer.name} (${team.emoji} ${team.code})`)
      .setDescription(
        `**Verdict:** ${evalRes.verdictBadge}\n` +
          `**Fit Score for ${team.code}:** **${evalRes.fitScore}/100** • **Rating:** **${targetPlayer.overallRating}/100** (${formatPlayerRoleTag(targetPlayer)})\n` +
          `**Origin:** ${targetPlayer.isOverseas ? `✈️ ${targetPlayer.country} (${analysis.overseasLeft} OS slots left)` : '🇮🇳 India'}` +
          (currentBid > 0
            ? `\n**Live Bid:** **${formatLakhs(currentBid)}** (${activeLot?.highestTeam?.code || 'Open'}) • **Base:** ${formatLakhs(targetPlayer.basePriceLakhs)}`
            : `\n**Base Price:** **${formatLakhs(targetPlayer.basePriceLakhs)}** • **Safe Max Cap:** **${formatLakhs(evalRes.safeCapLakhs)}**`)
      )
      .addFields(
        {
          name: '🧩 Gaps Plugged',
          value: evalRes.fillsGaps.length > 0 ? evalRes.fillsGaps.map((g) => `• ${g}`).join('\n') : '*No urgent gap matched (depth/luxury pickup)*',
        },
        {
          name: '🧠 AI Scouting Reasoning',
          value:
            (evalRes.reasons.length > 0 ? evalRes.reasons.map((r) => `• ${r}`).join('\n') : `• Solid OVR ${targetPlayer.overallRating} profile`) +
            `\n• ₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L Reserve Rule: ${analysis.slotsLeftToMin} empty slots to ${season.minSquadSize} (**${formatLakhs(analysis.totalReserveLockedLakhs)} locked**)`,
        }
      );
    return { embeds: [embed], components: [navRow] };
  }

  if (tab === 'TARGETS' || tab === 'BARGAINS') {
    const isBargain = tab === 'BARGAINS';
    const cand = (await candPromise)!;
    const scored = cand.items
      .map((entry) => ({
        entry,
        eval: evaluatePlayerFitForTeam(analysis, entry.player),
      }))
      .filter((x) => x.eval.fitScore > 0)
      .sort((a, b) => {
        if (isBargain) {
          const valA = a.eval.fitScore * 1.15 - a.entry.player.basePriceLakhs * 0.25;
          const valB = b.eval.fitScore * 1.15 - b.entry.player.basePriceLakhs * 0.25;
          return valB - valA;
        }
        return b.eval.fitScore - a.eval.fitScore || b.entry.player.overallRating - a.entry.player.overallRating;
      })
      .slice(0, 10);

    const lines = scored.map((s, idx) => {
      const p = s.entry.player;
      const setShort = (AUCTION_SET_LABELS[s.entry.auctionSet] || s.entry.auctionSet).split('—')[0].trim();
      const gapTag = s.eval.fillsGaps[0] ? ` [${s.eval.fillsGaps[0]}]` : '';
      return (
        `**${idx + 1}. ${p.name}** (${p.isOverseas ? '✈️' : '🇮🇳'} ${formatPlayerRoleTag(p)} • OVR **${p.overallRating}**)\n` +
        `┗ Fit **${s.eval.fitScore}/100**${gapTag} • Pool \`${setShort}\` • Base **${formatLakhs(p.basePriceLakhs)}** → AI Cap **${formatLakhs(s.eval.fairMaxBidLakhs)}**`
      );
    });

    const embed = new EmbedBuilder()
      .setColor(team.colorHex as `#${string}`)
      .setTitle(
        isBargain
          ? `💎 Smart ₹20L–₹75L Depth Bargains — ${team.emoji} ${team.code}`
          : `🎯 Top AI Gap Targets (${cand.sourceLabel}) — ${team.emoji} ${team.code}`
      )
      .setDescription(
        (
          `• **Remaining Purse:** **${formatLakhs(analysis.remainingPurseLakhs)}** | **Max Single Bid:** **${formatLakhs(analysis.maxSingleBidLakhs)}** (keeps ₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L/slot reserve to ${season.minSquadSize})\n\n` +
          (lines.length > 0 ? lines.join('\n') : '*No eligible targets available under current overseas/squad filters.*')
        ).slice(0, 3950)
      );

    const pickEvalRow =
      scored.length > 0
        ? new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(`auchelp:eval:${team.id}`)
              .setPlaceholder('🔍 Deep-Inspect Any Recommended Player Above')
              .addOptions(
                scored.map((s) => ({
                  label: `${s.entry.player.name} (Fit ${s.eval.fitScore} • Base ${formatLakhs(s.entry.player.basePriceLakhs)})`.slice(0, 95),
                  value: s.entry.player.id,
                  description: `${s.eval.fillsGaps[0] || formatPlayerRoleTag(s.entry.player)} • Cap ${formatLakhs(s.eval.fairMaxBidLakhs)}`.slice(0, 95),
                }))
              )
          )
        : null;

    return { embeds: [embed], components: pickEvalRow ? [pickEvalRow, navRow] : [navRow] };
  }

  // OVERVIEW Tab
  const criticalLines = analysis.gaps.slice(0, 6).map((g) => {
    const icon = g.severity === 'CRITICAL' ? '🚨' : g.severity === 'HIGH' ? '⚠️' : '🔹';
    return `${icon} **${g.label}** (${g.current}/${g.target}) — Target Budget: ~**${formatLakhs(g.suggestedBudgetLakhs)}**\n┗ *${g.hint}*`;
  });

  let activeLotBanner = '';
  if (activeLot) {
    const evalNow = evaluatePlayerFitForTeam(analysis, activeLot.player, activeLot.currentBidLakhs || activeLot.basePriceLakhs);
    activeLotBanner =
      `\n\n🔥 **LIVE ON BLOCK: ${activeLot.player.name}** (Fit **${evalNow.fitScore}/100**)\n┗ ${evalNow.verdictBadge}`;
  }

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🤖 Smart AI Auction Strategist — ${team.emoji} ${team.name}`)
    .setDescription(
      `**💰 Purse & ₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L Reserve Audit:**\n` +
        `• **Squad Size:** **${analysis.squadCount}/${season.minSquadSize}** min (*max ${season.maxSquadSize}*) • **Overseas:** **${analysis.overseasCount}/${season.maxOverseasSquad}**\n` +
        `• **Purse Left:** **${formatLakhs(analysis.remainingPurseLakhs)}** • **Slots to ${season.minSquadSize}:** **${analysis.slotsLeftToMin}**\n` +
        `• **Base Reserve Locked (${analysis.slotsLeftToMin} × ₹${DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS}L):** **${formatLakhs(analysis.totalReserveLockedLakhs)}**\n` +
        `• **Max Safe Single Bid Right Now:** **${formatLakhs(analysis.maxSingleBidLakhs)}** *(Avg ${formatLakhs(analysis.avgPerMinSlotLakhs)}/slot)*` +
        (isNoRtmExpansionTeam(team.code) ? `\n• **${team.emoji} Expansion Status (${team.code}):** 0 RTMs — draft from Unassigned Pools!` : '') +
        activeLotBanner
    )
    .addFields(
      {
        name: '📋 Current XI Depth Snapshot',
        value:
          `WK: **${analysis.counts.wk}** • Openers: **${analysis.counts.openers}** • Mid/Fin: **${analysis.counts.middleFinishers}** (LHB: **${analysis.counts.leftHandBatters}**)\n` +
          `Pace: **${analysis.counts.fastTotal}** (Swing **${analysis.counts.newBallPace}**, Death **${analysis.counts.deathPace}**) • Spin: **${analysis.counts.spinTotal}** • AR: **${analysis.counts.paceAr + analysis.counts.spinAr}**`,
      },
      {
        name: '🚨 Priority Squad Gaps & Spend Plan',
        value: criticalLines.length > 0 ? criticalLines.join('\n') : '✅ **All core IPL roles covered!** Hunt marquee upgrades or ₹20L backups.',
      }
    )
    .setFooter({ text: 'Private to your War Room & Admins • Tip: Click Top Gap Targets or Eval Active Lot below' });

  return { embeds: [embed], components: [navRow] };
}
