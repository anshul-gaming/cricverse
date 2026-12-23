import { prisma } from '../database/prisma.js';
import { findPlayerByQuery } from './playerService.js';

export async function getActiveFantasyMatchday(seasonId: string): Promise<number> {
  const nextScheduled = await prisma.matchFixture.findFirst({
    where: { seasonId, status: { in: ['SCHEDULED', 'LIVE'] } },
    orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
    select: { matchday: true },
  });
  if (nextScheduled?.matchday) return nextScheduled.matchday;

  const latest = await prisma.matchFixture.findFirst({
    where: { seasonId, status: 'COMPLETED' },
    orderBy: [{ matchday: 'desc' }, { matchNumber: 'desc' }],
    select: { matchday: true },
  });
  if (latest?.matchday) return latest.matchday;

  return 1;
}

export async function pickFantasyFive(opts: {
  seasonId: string;
  guildId: string;
  userId: string;
  playerQueries: string[];
}): Promise<{
  success: boolean;
  message: string;
  matchday?: number;
  starters?: Array<{ id: string; name: string }>;
  bench?: Array<{ id: string; name: string }>;
}> {
  if (opts.playerQueries.length < 5) {
    return {
      success: false,
      message: '❌ Pick **5 players** (comma-separated): first **3** are Starters (1st is **2x Captain**), last **2** are Bench (**0.5x**).',
    };
  }

  const resolved: Array<{ id: string; name: string }> = [];
  const seen = new Set<string>();

  for (const q of opts.playerQueries.slice(0, 5)) {
    const p = await findPlayerByQuery(q);
    if (!p) {
      return { success: false, message: `❌ Could not find real player \`${q}\`.` };
    }
    if (seen.has(p.id)) {
      return { success: false, message: `❌ **${p.name}** cannot be picked twice.` };
    }
    seen.add(p.id);
    resolved.push({ id: p.id, name: p.name });
  }

  const matchday = await getActiveFantasyMatchday(opts.seasonId);
  const starters = resolved.slice(0, 3);
  const bench = resolved.slice(3, 5);
  const captainId = starters[0].id;

  await prisma.fantasyEntry.upsert({
    where: { seasonId_userId_matchday: { seasonId: opts.seasonId, userId: opts.userId, matchday } },
    update: {
      startersJson: JSON.stringify(starters.map((s) => s.id)),
      benchJson: JSON.stringify(bench.map((b) => b.id)),
      captainPlayerId: captainId,
    },
    create: {
      seasonId: opts.seasonId,
      guildId: opts.guildId,
      userId: opts.userId,
      matchday,
      startersJson: JSON.stringify(starters.map((s) => s.id)),
      benchJson: JSON.stringify(bench.map((b) => b.id)),
      captainPlayerId: captainId,
    },
  });

  return {
    success: true,
    matchday,
    starters,
    bench,
    message:
      `🌟 **Fantasy 5 Locked for Matchday ${matchday}!**\n` +
      `⚔️ **Starters (100% • #1 is 2x Captain):** ${starters.map((s, i) => (i === 0 ? `**${s.name} (C)**` : s.name)).join(', ')}\n` +
      `🪑 **Bench (50%):** ${bench.map((b) => b.name).join(', ')}`,
  };
}

export async function scoreFantasyAfterMatch(
  seasonId: string,
  matchNumber: number,
  mvpByPlayerId: Map<string, number>,
  matchdayOverride?: number
): Promise<void> {
  const matchday = matchdayOverride ?? Math.floor((Math.max(1, matchNumber) - 1) / 6) + 1;
  const entries = await prisma.fantasyEntry.findMany({
    where: { seasonId, matchday },
  });
  if (entries.length === 0) return;

  for (const entry of entries) {
    let starters: string[] = [];
    let bench: string[] = [];
    let breakdown: Record<string, number> = {};
    try {
      starters = JSON.parse(entry.startersJson);
      bench = JSON.parse(entry.benchJson);
      breakdown = JSON.parse(entry.breakdownJson);
    } catch {}

    let added = 0;
    for (const pid of starters) {
      const raw = mvpByPlayerId.get(pid) ?? 0;
      if (raw !== 0) {
        const mult = pid === entry.captainPlayerId ? 2.0 : 1.0;
        const pts = Math.round(raw * mult * 10) / 10;
        added += pts;
        breakdown[pid] = Math.round(((breakdown[pid] ?? 0) + pts) * 10) / 10;
      }
    }
    for (const pid of bench) {
      const raw = mvpByPlayerId.get(pid) ?? 0;
      if (raw !== 0) {
        const pts = Math.round(raw * 0.5 * 10) / 10;
        added += pts;
        breakdown[pid] = Math.round(((breakdown[pid] ?? 0) + pts) * 10) / 10;
      }
    }

    if (added !== 0) {
      await prisma.fantasyEntry.update({
        where: { id: entry.id },
        data: {
          totalPoints: { increment: added },
          breakdownJson: JSON.stringify(breakdown),
        },
      });
    }
  }
}

export async function getUserFantasyEntries(seasonId: string, userId: string) {
  return await prisma.fantasyEntry.findMany({
    where: { seasonId, userId },
    orderBy: { matchday: 'asc' },
  });
}

export async function getFantasyLeaderboard(seasonId: string) {
  const entries = await prisma.fantasyEntry.findMany({
    where: { seasonId },
  });
  const totals = new Map<string, { userId: string; totalPoints: number; matchdays: number }>();
  for (const e of entries) {
    const curr = totals.get(e.userId) || { userId: e.userId, totalPoints: 0, matchdays: 0 };
    curr.totalPoints += e.totalPoints;
    curr.matchdays++;
    totals.set(e.userId, curr);
  }
  return Array.from(totals.values())
    .sort((a, b) => b.totalPoints - a.totalPoints)
    .slice(0, 15);
}
