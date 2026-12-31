import type { Client, Guild } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { getBoundedMapEntry, setBoundedMapEntry } from '../utils/boundedCache.js';

export type FormTierNumber = 1 | 2 | 3 | 4 | 5;
export type PlayerConditionTierKey = 'VERY_GOOD' | 'GOOD' | 'MEDIUM' | 'BAD' | 'VERY_BAD';

export interface FormTierMeta {
  tierNum: FormTierNumber;
  conditionKey: PlayerConditionTierKey;
  code: 'SLUMP' | 'COLD' | 'STEADY' | 'GOOD' | 'PEAK';
  label: string;
  slotKey: 'down' | 'downright' | 'right' | 'upright' | 'up';
  fallbackEmoji: string;
  textArrow: string;
  colorHex: string;
  angleDeg: number;
  ovrDelta: number;
  skillShift: number;
  timingShift: number;
  wicketRiskMult: number;
}

export const FORM_TIER_META: Record<FormTierNumber, FormTierMeta> = {
  5: {
    tierNum: 5,
    conditionKey: 'VERY_GOOD',
    code: 'PEAK',
    label: 'Peak Form',
    slotKey: 'up',
    fallbackEmoji: '⬆️',
    textArrow: '↑',
    colorHex: '#00E59B',
    angleDeg: -90,
    ovrDelta: 5,
    skillShift: 5.0,
    timingShift: 4.0,
    wicketRiskMult: 0.91,
  },
  4: {
    tierNum: 4,
    conditionKey: 'GOOD',
    code: 'GOOD',
    label: 'Good Form',
    slotKey: 'upright',
    fallbackEmoji: '↗️',
    textArrow: '↗',
    colorHex: '#65E617',
    angleDeg: -45,
    ovrDelta: 3,
    skillShift: 2.5,
    timingShift: 2.0,
    wicketRiskMult: 0.95,
  },
  3: {
    tierNum: 3,
    conditionKey: 'MEDIUM',
    code: 'STEADY',
    label: 'Steady Form',
    slotKey: 'right',
    fallbackEmoji: '➡️',
    textArrow: '→',
    colorHex: '#FACC15',
    angleDeg: 0,
    ovrDelta: 0,
    skillShift: 0,
    timingShift: 0,
    wicketRiskMult: 1.0,
  },
  2: {
    tierNum: 2,
    conditionKey: 'BAD',
    code: 'COLD',
    label: 'Poor Form',
    slotKey: 'downright',
    fallbackEmoji: '↘️',
    textArrow: '↘',
    colorHex: '#F97316',
    angleDeg: 45,
    ovrDelta: -3,
    skillShift: -3.0,
    timingShift: -2.5,
    wicketRiskMult: 1.06,
  },
  1: {
    tierNum: 1,
    conditionKey: 'VERY_BAD',
    code: 'SLUMP',
    label: 'Slump',
    slotKey: 'down',
    fallbackEmoji: '⬇️',
    textArrow: '↓',
    colorHex: '#EF4444',
    angleDeg: 90,
    ovrDelta: -6,
    skillShift: -5.5,
    timingShift: -5.0,
    wicketRiskMult: 1.13,
  },
};

export interface GuildFormEmojiConfig {
  up?: string;
  upright?: string;
  right?: string;
  downright?: string;
  down?: string;
}

export type FormEmojiMap = Record<FormTierNumber, string>;

export interface RecentFormMatchEntry {
  md: number;
  matchNo: number;
  rating: number;
  tier: FormTierNumber;
  summary: string;
}

const MAX_FORM_EMOJI_CACHE = 40;
const FORM_EMOJI_CACHE = new Map<string, { emojis: FormEmojiMap; expiresAt: number }>();

const AUTO_EMOJI_PATTERNS: Record<FormTierNumber, RegExp[]> = {
  5: [
    /^(?:form[_-]?)?(?:up|arrow[_-]?up|uparrow|top[_-]?form|peak(?:[_-]?form)?|form[_-]?a|form[_-]?5|green[_-]?arrow|cyan[_-]?arrow)$/i,
    /(?:form|arrow|cond).*?(?:\bup\b|top|peak|cyan|upward)/i,
  ],
  4: [
    /^(?:form[_-]?)?(?:up[_-]?right|upright|arrow[_-]?up[_-]?right|good[_-]?form|in[_-]?form|form[_-]?b|form[_-]?4|lime[_-]?arrow|diag[_-]?up)$/i,
    /(?:up[_-]?right|upright|lime.*arrow|good.*(?:form|arrow)|in[_-]?form|diag.*up)/i,
  ],
  3: [
    /^(?:form[_-]?)?(?:right|flat|side|mid|middle|steady|normal|medium|arrow[_-]?right|rightarrow|form[_-]?c|form[_-]?3|yellow[_-]?arrow)$/i,
    /(?:(?:form|arrow|cond).*?(?:right|flat|side|steady|normal|medium)|yellow.*arrow)/i,
  ],
  2: [
    /^(?:form[_-]?)?(?:down[_-]?right|downright|arrow[_-]?down[_-]?right|bad[_-]?form|cold[_-]?form|poor[_-]?form|form[_-]?d|form[_-]?2|orange[_-]?arrow|diag[_-]?down)$/i,
    /(?:down[_-]?right|downright|orange.*arrow|bad.*(?:form|arrow)|cold.*form|poor.*form|diag.*down)/i,
  ],
  1: [
    /^(?:form[_-]?)?(?:down|arrow[_-]?down|downarrow|slump(?:[_-]?form)?|worst[_-]?form|terrible(?:[_-]?form)?|form[_-]?e|form[_-]?1|red[_-]?arrow)$/i,
    /(?:(?:form|arrow|cond).*?(?:\bdown\b|slump|worst|terrible)|red.*arrow)/i,
  ],
};

export function clampFormTier(raw?: number | null): FormTierNumber {
  const n = Math.round(Number(raw ?? 3));
  if (n <= 1) return 1;
  if (n >= 5) return 5;
  return n as FormTierNumber;
}

export function getFormMeta(tier?: number | null): FormTierMeta {
  return FORM_TIER_META[clampFormTier(tier)];
}

export function scoreToFormTier(formScore: number): FormTierNumber {
  if (formScore >= 4.6) return 5;
  if (formScore >= 1.6) return 4;
  if (formScore <= -4.6) return 1;
  if (formScore <= -1.6) return 2;
  return 3;
}

export function parseRecentFormJson(raw?: string | null): RecentFormMatchEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.rating === 'number')
      .slice(-5)
      .map((x) => ({
        md: Number(x.md || 1),
        matchNo: Number(x.matchNo || 1),
        rating: Math.round(Number(x.rating) * 10) / 10,
        tier: clampFormTier(x.tier),
        summary: String(x.summary || '-'),
      }));
  } catch {
    return [];
  }
}

export function parseFormEmojisJson(raw?: string | null): GuildFormEmojiConfig {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return {
      up: typeof parsed.up === 'string' && parsed.up.trim() ? parsed.up.trim() : undefined,
      upright: typeof parsed.upright === 'string' && parsed.upright.trim() ? parsed.upright.trim() : undefined,
      right: typeof parsed.right === 'string' && parsed.right.trim() ? parsed.right.trim() : undefined,
      downright: typeof parsed.downright === 'string' && parsed.downright.trim() ? parsed.downright.trim() : undefined,
      down: typeof parsed.down === 'string' && parsed.down.trim() ? parsed.down.trim() : undefined,
    };
  } catch {
    return {};
  }
}

export function defaultFallbackEmojiMap(): FormEmojiMap {
  return {
    5: FORM_TIER_META[5].fallbackEmoji,
    4: FORM_TIER_META[4].fallbackEmoji,
    3: FORM_TIER_META[3].fallbackEmoji,
    2: FORM_TIER_META[2].fallbackEmoji,
    1: FORM_TIER_META[1].fallbackEmoji,
  };
}

export function invalidateGuildFormEmojiCache(guildId: string): void {
  FORM_EMOJI_CACHE.delete(guildId);
}

/**
 * Resolves the 5 Form Arrow emojis for a Discord guild:
 * 1) Explicit GuildConfig.formEmojisJson bindings (`/admin formemojis`)
 * 2) Auto-matched custom guild emojis (e.g. PES/eFootball arrows)
 * 3) Crisp Unicode arrow fallbacks
 */
export async function resolveGuildFormEmojis(opts: {
  guildId: string;
  guild?: Guild | null;
  client?: Client | null;
  savedJson?: string | null;
}): Promise<FormEmojiMap> {
  const cached = getBoundedMapEntry(FORM_EMOJI_CACHE, opts.guildId);
  if (cached && cached.expiresAt > Date.now() && opts.savedJson === undefined) {
    return cached.emojis;
  }

  let savedRaw = opts.savedJson;
  if (savedRaw === undefined) {
    const cfg = await prisma.guildConfig
      .findUnique({ where: { guildId: opts.guildId }, select: { formEmojisJson: true } })
      .catch(() => null);
    savedRaw = cfg?.formEmojisJson;
  }
  const saved = parseFormEmojisJson(savedRaw);

  let guild = opts.guild || null;
  if (!guild && opts.client) {
    guild = opts.client.guilds.cache.get(opts.guildId) || null;
  }

  const out: FormEmojiMap = {
    5: saved.up || FORM_TIER_META[5].fallbackEmoji,
    4: saved.upright || FORM_TIER_META[4].fallbackEmoji,
    3: saved.right || FORM_TIER_META[3].fallbackEmoji,
    2: saved.downright || FORM_TIER_META[2].fallbackEmoji,
    1: saved.down || FORM_TIER_META[1].fallbackEmoji,
  };

  const needsAutoScan = !saved.up || !saved.upright || !saved.right || !saved.downright || !saved.down;
  if (guild && needsAutoScan) {
    if (guild.emojis.cache.size === 0) {
      await guild.emojis.fetch().catch(() => null);
    }
    const emojis = Array.from(guild.emojis.cache.values());
    const usedIds = new Set<string>();
    // Evaluate diagonal tiers (4 & 2) before cardinal tiers (5 & 1) so "upright" isn't grabbed as "up"
    const order: FormTierNumber[] = [4, 2, 5, 1, 3];
    for (const tier of order) {
      const slot = FORM_TIER_META[tier].slotKey;
      if (saved[slot]) continue;
      for (const rx of AUTO_EMOJI_PATTERNS[tier]) {
        const hit = emojis.find((e) => !usedIds.has(e.id) && e.name && rx.test(e.name));
        if (hit) {
          out[tier] = hit.toString();
          usedIds.add(hit.id);
          break;
        }
      }
    }
  }

  setBoundedMapEntry(
    FORM_EMOJI_CACHE,
    opts.guildId,
    { emojis: out, expiresAt: Date.now() + 5 * 60_000 },
    MAX_FORM_EMOJI_CACHE
  );
  return out;
}

export function resolveCustomEmojiTokenInput(guild: Guild, raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const full = trimmed.match(/^<(a?):([a-zA-Z0-9_]+):(\d+)>$/);
  if (full) return trimmed;
  const idOnly = trimmed.match(/^\d{17,21}$/);
  if (idOnly) {
    const e = guild.emojis.cache.get(idOnly[0]);
    return e ? e.toString() : null;
  }
  const cleanName = trimmed.replace(/^:|:$/g, '').toLowerCase();
  const byName = guild.emojis.cache.find((e) => e.name?.toLowerCase() === cleanName);
  return byName ? byName.toString() : null;
}

export interface PlayerMatchPerformanceInput {
  playerId: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  out: boolean;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
  maidens: number;
  catches: number;
  stumpings: number;
  runOuts: number;
  isPotm: boolean;
  wonMatch: boolean;
}

/**
 * Computes an objective 3.5-10.0 Match Rating (centered around 6.5 neutral) for post-match Form progression.
 */
export function computePlayerMatchImpactRating(perf: PlayerMatchPerformanceInput): {
  rating: number;
  summary: string;
} {
  let rating = 6.35;
  const parts: string[] = [];

  if (perf.ballsFaced > 0 || perf.out) {
    rating += perf.runs / 24;
    if (perf.ballsFaced >= 6) {
      const sr = (perf.runs / perf.ballsFaced) * 100;
      rating += ((sr - 130) / 55) * Math.min(1, perf.ballsFaced / 14);
    }
    if (perf.runs >= 100) rating += 1.6;
    else if (perf.runs >= 50) rating += 0.9;
    else if (perf.runs >= 30) rating += 0.35;
    if (perf.runs === 0 && perf.out) rating -= 0.85;
    if (!perf.out && perf.runs >= 20) rating += 0.2;
    parts.push(`${perf.runs}(${perf.ballsFaced})`);
  }

  if (perf.ballsBowled > 0) {
    rating += perf.wickets * 0.92 + perf.maidens * 0.45;
    if (perf.ballsBowled >= 6) {
      const econ = perf.runsConceded / (perf.ballsBowled / 6);
      rating += ((8.2 - econ) / 2.2) * Math.min(1, perf.ballsBowled / 18);
    }
    if (perf.wickets >= 5) rating += 1.5;
    else if (perf.wickets >= 3) rating += 0.8;
    parts.push(`${perf.wickets}/${perf.runsConceded}`);
  }

  const fieldCount = perf.catches + perf.stumpings + perf.runOuts;
  if (fieldCount > 0) rating += Math.min(1.0, fieldCount * 0.32);
  if (perf.isPotm) rating += 0.7;
  if (perf.wonMatch) rating += 0.15;

  const clamped = Math.round(Math.max(3.5, Math.min(10.0, rating)) * 10) / 10;
  return {
    rating: clamped,
    summary: parts.join(' & ') || (fieldCount > 0 ? `${fieldCount} field` : 'XI'),
  };
}

export async function applyMatchFormUpdates(opts: {
  seasonId: string;
  teamIds: [string, string];
  matchNumber: number;
  matchday: number;
  winnerTeamId: string;
  potmPlayerId: string;
  performances: Map<string, PlayerMatchPerformanceInput & { fitness: number; teamId: string }>;
}): Promise<Array<{ playerId: string; prevTier: FormTierNumber; nextTier: FormTierNumber; rating: number }>> {
  const rosterRows = await prisma.teamRosterPlayer.findMany({
    where: { seasonId: opts.seasonId, teamId: { in: opts.teamIds } },
    select: {
      id: true,
      playerId: true,
      teamId: true,
      formTier: true,
      formScore: true,
      recentFormJson: true,
      fatigueLoad: true,
      player: { select: { fitness: true, temperament: true } },
    },
  });

  const alreadyRecordedTeamIds = new Set<string>();
  for (const row of rosterRows) {
    const history = parseRecentFormJson(row.recentFormJson);
    if (history.some((h) => h.matchNo === opts.matchNumber)) {
      alreadyRecordedTeamIds.add(row.teamId);
    }
  }

  const shifts: Array<{ playerId: string; prevTier: FormTierNumber; nextTier: FormTierNumber; rating: number }> = [];
  const pendingUpdates: Array<{
    id: string;
    data: {
      formScore: number;
      formTier: FormTierNumber;
      fatigueLoad: number;
      recentFormJson?: string;
    };
  }> = [];

  for (const row of rosterRows) {
    if (alreadyRecordedTeamIds.has(row.teamId)) continue;
    const perf = opts.performances.get(row.playerId);
    const prevTier = clampFormTier(row.formTier);

    if (perf && (perf.ballsFaced > 0 || perf.ballsBowled > 0 || perf.out || perf.catches + perf.stumpings + perf.runOuts > 0)) {
      const { rating, summary } = computePlayerMatchImpactRating(perf);
      const delta = (rating - 6.5) * 1.45;
      const staminaMitigation = row.player.fitness >= 88 ? -5 : row.player.fitness < 78 ? 6 : 0;
      const addedLoad =
        Math.round((perf.ballsBowled / 24) * 20) +
        Math.round(perf.ballsFaced * 0.32) +
        6 +
        staminaMitigation;
      const nextFatigue = Math.max(0, Math.min(100, row.fatigueLoad + addedLoad));
      const nextScore = Math.max(-10, Math.min(10, Math.round((row.formScore * 0.56 + delta) * 100) / 100));
      const nextTier = scoreToFormTier(nextScore);

      const history = parseRecentFormJson(row.recentFormJson);
      history.push({
        md: opts.matchday,
        matchNo: opts.matchNumber,
        rating,
        tier: nextTier,
        summary,
      });

      const nextHistoryStr = JSON.stringify(history.slice(-5));
      pendingUpdates.push({
        id: row.id,
        data: {
          formScore: nextScore,
          formTier: nextTier,
          recentFormJson: nextHistoryStr,
          fatigueLoad: nextFatigue,
        },
      });
      shifts.push({ playerId: row.playerId, prevTier, nextTier, rating });
    } else if (row.fatigueLoad > 0 || Math.abs(row.formScore) >= 0.4) {
      // Resting squad members heal match fatigue and gently mean-revert out of deep slumps
      const restedFatigue = Math.max(0, row.fatigueLoad - 35);
      const nextScore = Math.round(row.formScore * 0.78 * 100) / 100;
      const nextTier = scoreToFormTier(nextScore);
      pendingUpdates.push({
        id: row.id,
        data: {
          fatigueLoad: restedFatigue,
          formScore: nextScore,
          formTier: nextTier,
        },
      });
    }
  }

  if (pendingUpdates.length > 0) {
    await prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < pendingUpdates.length; i += 8) {
          await Promise.all(
            pendingUpdates
              .slice(i, i + 8)
              .map((u) => tx.teamRosterPlayer.update({ where: { id: u.id }, data: u.data }))
          );
        }
      },
      { timeout: 25_000, maxWait: 10_000 }
    );
  }

  return shifts;
}

export async function getSeasonFormOverview(seasonId: string) {
  const entries = await prisma.teamRosterPlayer.findMany({
    where: { seasonId },
    include: {
      player: true,
      team: { select: { id: true, code: true, name: true, emoji: true, colorHex: true, logoUrl: true } },
    },
    orderBy: [{ formScore: 'desc' }, { player: { overallRating: 'desc' } }],
  });

  const sortedByScoreDesc = [...entries].sort(
    (a, b) => b.formScore - a.formScore || b.formTier - a.formTier || b.player.overallRating - a.player.overallRating
  );
  const sortedByScoreAsc = [...entries].sort(
    (a, b) => a.formScore - b.formScore || a.formTier - b.formTier || b.player.overallRating - a.player.overallRating
  );
  const highFatigue = [...entries]
    .filter((e) => e.fatigueLoad >= 60)
    .sort((a, b) => b.fatigueLoad - a.fatigueLoad)
    .slice(0, 8);

  return {
    totalTracked: entries.length,
    hotPlayers: sortedByScoreDesc.filter((e) => e.formTier >= 4 || e.formScore > 0.3).slice(0, 10),
    coldPlayers: sortedByScoreAsc.filter((e) => e.formTier <= 2 || e.formScore < -0.3).slice(0, 10),
    highFatigue,
    allEntries: sortedByScoreDesc,
  };
}
