import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ThreadAutoArchiveDuration, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { FIELD_PRESET_MAP, BOWLING_LINE_MAP } from '../config/fieldPresets.js';
import { PITCH_DESCRIPTIONS } from '../config/constants.js';
import { resolveTeamCode } from '../config/teams.js';
import { computeNetRunRate, formatNrr, formatOversFromBalls } from '../utils/formatters.js';
import { logger } from '../utils/logger.js';
import { autoConfigurePlayingXi, parseJsonIdList, resolveTeamXiAndSubs } from './squadService.js';
import { hydrateRosterWithBoosts, resolveAndPreemptFacilitiesForMatch } from './facilityService.js';
import { renderIplFixturesOrResultsCard } from '../renderers/tableAndFixturesRenderer.js';
import { renderIplPlayerStatsCard } from '../renderers/statsAndPlayerRenderer.js';
import { mapPlayersToLineupCard, renderTeamLineupShowcaseCard } from '../renderers/lineupRenderer.js';
import { renderCricketEventGif, renderOverHighlightReelGif, } from '../renderers/cricketGifRenderer.js';
import { computeDlsRevisedTarget, getPowerplayOversCount } from './matchVariance.js';
import { buildOverQuickActionRows, buildPlayerConditionsEmbed, hasActiveLiveBroadcast, isLiveMatchAborted, postLiveManagerConsole, registerActiveLiveMatch, requestStopAllActiveMatches, runInteractiveDrsWindow, runStrategicTimeoutPause, unregisterActiveLiveMatch, } from './liveMatchConsole.js';
import { applyDrsVerdictToDelivery, buildInningsResultFromRuntime, completeOverRuntime, createInningsRuntime, createMatchSessionRuntime, executeNextDelivery, finalizeMatchResult, prepareOverRuntime, resolveLineupForSession, simulateT20Match, } from './matchEngine.js';
import { scoreFantasyAfterMatch } from './fantasyService.js';
import { settlePredictionsForMatch } from './predictionService.js';
import { applyMatchFormUpdates, clampFormTier, resolveGuildFormEmojis, } from './formService.js';
import { onOfficialMatchCompletedPostHooks } from './tournamentReportService.js';
import { recordRecentMatchForAnalysis } from './analyzerService.js';
const PLAYOFF_STAGE_SET = new Set([
    'QUALIFIER_1',
    'ELIMINATOR_1',
    'ELIMINATOR_2',
    'ELIMINATOR_SF',
    'ELIMINATOR',
    'QUALIFIER_2',
    'FINAL',
]);
export function isLeagueStage(stage) {
    if (!stage)
        return false;
    return stage === 'LEAGUE' || stage.startsWith('LEAGUE_');
}
export function isPlayoffStage(stage) {
    return Boolean(stage && PLAYOFF_STAGE_SET.has(stage));
}
export function formatFixtureStageLabel(stage) {
    switch (stage) {
        case 'LEAGUE_G1':
            return 'GROUP 1';
        case 'LEAGUE_G2':
            return 'GROUP 2';
        case 'LEAGUE_CROSS':
            return 'CROSS-GRP';
        case 'QUALIFIER_1':
            return 'QUALIFIER 1';
        case 'ELIMINATOR_1':
            return 'ELIMINATOR 1';
        case 'ELIMINATOR_2':
            return 'ELIMINATOR 2';
        case 'ELIMINATOR_SF':
            return 'ELIM SF';
        case 'QUALIFIER_2':
            return 'QUALIFIER 2';
        default:
            return stage.replace(/_/g, ' ');
    }
}
function buildCircleRoundRobinPairs(teamIds) {
    const arr = [...teamIds];
    if (arr.length % 2 === 1)
        arr.push('BYE');
    const n = arr.length;
    const rounds = [];
    for (let r = 0; r < n - 1; r++) {
        const pairs = [];
        for (let i = 0; i < n / 2; i++) {
            const a = arr[i];
            const b = arr[n - 1 - i];
            if (a !== 'BYE' && b !== 'BYE') {
                pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
            }
        }
        rounds.push(pairs);
        const fixed = arr[0];
        const rotated = [fixed, arr[n - 1], ...arr.slice(1, n - 1)];
        arr.splice(0, n, ...rotated);
    }
    return rounds;
}
function buildCrossGroupRounds(g1Ids, g2Ids) {
    // Exact 6x6 balanced cross-group schedule: every team gets 3 Home + 3 Away (8H/8A overall),
    // AND every Cross-Group Matchday hosts 3 Group-1 stadiums + 3 Group-2 stadiums evenly!
    if (g1Ids.length === 6 && g2Ids.length === 6) {
        const H0 = [
            [1, 1, 1, 0, 0, 0],
            [1, 1, 0, 1, 0, 0],
            [1, 0, 1, 0, 1, 0],
            [0, 1, 0, 1, 0, 1],
            [0, 0, 1, 0, 1, 1],
            [0, 0, 0, 1, 1, 1],
        ];
        const L0 = [
            [0, 1, 2, 3, 4, 5],
            [1, 0, 3, 4, 5, 2],
            [3, 4, 5, 0, 2, 1],
            [4, 5, 1, 2, 0, 3],
            [5, 2, 4, 1, 3, 0],
            [2, 3, 0, 5, 1, 4],
        ];
        const colPerm = [0, 5, 1, 4, 2, 3];
        const g2Shift = 4;
        return colPerm.map((c) => {
            const pairs = [];
            for (let i = 0; i < 6; i++) {
                const g1 = g1Ids[i];
                const g2 = g2Ids[(L0[i][c] + g2Shift) % 6];
                // Flip parity (H0 ^ 1) and keep alternating home/away order across rounds cleanly
                const g1Home = H0[i][c] === 0;
                pairs.push(g1Home ? [g1, g2] : [g2, g1]);
            }
            return pairs;
        });
    }
    const maxLen = Math.max(g1Ids.length, g2Ids.length);
    const aPad = [...g1Ids];
    const bPad = [...g2Ids];
    while (aPad.length < maxLen)
        aPad.push('BYE');
    while (bPad.length < maxLen)
        bPad.push('BYE');
    const rounds = [];
    for (let r = 0; r < maxLen; r++) {
        const pairs = [];
        for (let i = 0; i < maxLen; i++) {
            const t1 = aPad[i];
            const t2 = bPad[(i + r) % maxLen];
            if (t1 !== 'BYE' && t2 !== 'BYE') {
                pairs.push(r % 2 === 0 ? [t1, t2] : [t2, t1]);
            }
        }
        if (pairs.length > 0)
            rounds.push(pairs);
    }
    return rounds;
}
const SEQ_LIVE_MATCH_SLOT_MINS = 15;
const SEQ_MULTI_SESSION_LIVE_SLOT_MINS = 12;
const SEQ_FAST_MATCH_SLOT_MINS = 2;
export function resolveLiveSlotGapMins(mode, dailySessionsCount = 1) {
    if (mode === 'FAST')
        return SEQ_FAST_MATCH_SLOT_MINS;
    return dailySessionsCount > 1 ? SEQ_MULTI_SESSION_LIVE_SLOT_MINS : SEQ_LIVE_MATCH_SLOT_MINS;
}
let tournamentSchemaEnsured = false;
const recentlyHaltedRapidSeasonIds = new Set();
/** Parses an IST clock string like "19:30", "20:00", "7:30pm" cleanly. */
export function parseIstClock(raw) {
    if (!raw)
        return null;
    const s = raw.trim().toLowerCase().replace(/\s*ist$/, '').trim();
    const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(s);
    if (!m)
        return null;
    let hour = Number.parseInt(m[1], 10);
    const min = m[2] ? Number.parseInt(m[2], 10) : 0;
    const ampm = m[3];
    if (ampm === 'pm' && hour < 12)
        hour += 12;
    if (ampm === 'am' && hour === 12)
        hour = 0;
    if (hour < 0 || hour > 23 || min < 0 || min > 59)
        return null;
    return { hour, min };
}
export function formatIstClockLabel(hour, min) {
    return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
export function parseDailySessionClocks(rawJsonOrCsv, fallbackHour = 19, fallbackMin = 30) {
    const tokens = [];
    if (rawJsonOrCsv && rawJsonOrCsv.trim()) {
        const trimmed = rawJsonOrCsv.trim();
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    for (const item of parsed) {
                        if (typeof item === 'string')
                            tokens.push(item);
                    }
                }
            }
            catch { }
        }
        else {
            tokens.push(...trimmed.split(/[,\s/|]+/).filter(Boolean));
        }
    }
    const byMinuteOfDay = new Map();
    for (const tok of tokens) {
        const parsed = parseIstClock(tok);
        if (!parsed)
            continue;
        const key = parsed.hour * 60 + parsed.min;
        byMinuteOfDay.set(key, {
            hour: parsed.hour,
            min: parsed.min,
            label: formatIstClockLabel(parsed.hour, parsed.min),
        });
    }
    if (byMinuteOfDay.size === 0) {
        return [{ hour: fallbackHour, min: fallbackMin, label: formatIstClockLabel(fallbackHour, fallbackMin) }];
    }
    return Array.from(byMinuteOfDay.entries())
        .sort((a, b) => a[0] - b[0])
        .map((x) => x[1]);
}
export function parseDailySessionInput(raw) {
    if (!raw || !raw.trim())
        return null;
    const low = raw.trim().toLowerCase();
    if (['single', '1', 'off', 'none', 'default', 'reset'].includes(low))
        return [];
    const parts = raw
        .split(/[,\s/|]+/)
        .map((x) => x.trim())
        .filter(Boolean);
    if (parts.length === 0 || parts.length > 6)
        return null;
    const out = new Map();
    for (const part of parts) {
        const parsed = parseIstClock(part);
        if (!parsed)
            return null;
        out.set(parsed.hour * 60 + parsed.min, formatIstClockLabel(parsed.hour, parsed.min));
    }
    return Array.from(out.entries())
        .sort((a, b) => a[0] - b[0])
        .map((x) => x[1]);
}
export function buildDailySessionSlot(anchorUtc, dayOffset, hourIst, minIst) {
    const istOffsetMs = 330 * 60_000;
    const anchorIst = new Date(anchorUtc.getTime() + istOffsetMs);
    anchorIst.setUTCHours(hourIst, minIst, 0, 0);
    if (dayOffset !== 0) {
        anchorIst.setUTCDate(anchorIst.getUTCDate() + dayOffset);
    }
    return new Date(anchorIst.getTime() - istOffsetMs);
}
export function computeNextDailySessionKickoff(sessions, minLeadMins = 20) {
    const list = sessions.length > 0 ? sessions : [{ hour: 19, min: 30, label: '19:30' }];
    const now = new Date();
    const thresholdMs = now.getTime() + minLeadMins * 60_000;
    for (let day = 0; day <= 2; day++) {
        for (const s of list) {
            const slot = buildDailySessionSlot(now, day, s.hour, s.min);
            if (slot.getTime() >= thresholdMs)
                return slot;
        }
    }
    return buildDailySessionSlot(now, 1, list[0].hour, list[0].min);
}
/**
 * Guarantees the next Playoff Round lands on the next IST calendar day (1 Playoff Round / Day)
 * even if the preceding League Matchday completed earlier in the afternoon.
 */
export function computeNextCalendarDayEveningKickoff(hourIst = 19, minIst = 30, referenceUtc) {
    const now = referenceUtc ?? new Date();
    const istOffsetMs = 330 * 60_000;
    const nextIst = new Date(now.getTime() + istOffsetMs);
    nextIst.setUTCDate(nextIst.getUTCDate() + 1);
    nextIst.setUTCHours(hourIst, minIst, 0, 0);
    const candidate = new Date(nextIst.getTime() - istOffsetMs);
    if (candidate.getTime() - Date.now() < 120 * 60_000) {
        return buildDailySessionSlot(candidate, 1, hourIst, minIst);
    }
    return candidate;
}
/**
 * Computes the next upcoming IST daily kickoff timestamp (`addDays = 0` finds next upcoming slot >= minLeadMins away;
 * `addDays >= 1` adds calendar days cleanly at exact `hourIst:minIst` IST).
 */
export function computeNextEveningKickoff(hourIst = 19, minIst = 30, minLeadMins = 60, addDays = 0) {
    const istOffsetMs = 330 * 60_000;
    const nowIst = new Date(Date.now() + istOffsetMs);
    const candidateIst = new Date(nowIst.getTime());
    candidateIst.setUTCHours(hourIst, minIst, 0, 0);
    if (candidateIst.getTime() - nowIst.getTime() < minLeadMins * 60_000) {
        candidateIst.setUTCDate(candidateIst.getUTCDate() + 1);
    }
    if (addDays > 0) {
        candidateIst.setUTCDate(candidateIst.getUTCDate() + addDays);
    }
    return new Date(candidateIst.getTime() - istOffsetMs);
}
/** Resolves a YYYY-MM-DD, "today", or "tomorrow" IST date spec at the specified IST clock. */
export function resolveIstDateKickoff(dateSpec, hourIst = 19, minIst = 30) {
    if (!dateSpec)
        return computeNextEveningKickoff(hourIst, minIst, 60, 0);
    const low = dateSpec.trim().toLowerCase();
    if (low === 'today')
        return computeNextEveningKickoff(hourIst, minIst, 5, 0);
    if (['tomorrow', 'tmrw', 'nextdate', '+1d', '1d'].includes(low)) {
        const todayStart = computeNextEveningKickoff(hourIst, minIst, 5, 0);
        // Ensure tomorrow means at least tomorrow's IST calendar date
        const istOffsetMs = 330 * 60_000;
        const nowIst = new Date(Date.now() + istOffsetMs);
        const tmrwIst = new Date(nowIst.getTime());
        tmrwIst.setUTCDate(tmrwIst.getUTCDate() + 1);
        tmrwIst.setUTCHours(hourIst, minIst, 0, 0);
        return new Date(Math.max(todayStart.getTime(), tmrwIst.getTime() - istOffsetMs));
    }
    const plusM = /^\+?(\d{1,2})d$/.exec(low);
    if (plusM) {
        return computeNextEveningKickoff(hourIst, minIst, 60, Number.parseInt(plusM[1], 10));
    }
    const dateM = /^(\d{4})-(\d{2})-(\d{2})$/.exec(low);
    if (dateM) {
        const istOffsetMs = 330 * 60_000;
        const utcMs = Date.UTC(Number(dateM[1]), Number(dateM[2]) - 1, Number(dateM[3]), hourIst, minIst, 0, 0) - istOffsetMs;
        return Number.isNaN(utcMs) ? null : new Date(utcMs);
    }
    return null;
}
export async function ensureTournamentSchemaColumns() {
    if (tournamentSchemaEnsured)
        return;
    const ddlStatements = [
        `ALTER TABLE "cricverse"."MatchFixture" ADD COLUMN IF NOT EXISTS "scheduledAt" TIMESTAMP(3);`,
        `ALTER TABLE "cricverse"."LeagueSeason" ADD COLUMN IF NOT EXISTS "scheduleVersion" INTEGER NOT NULL DEFAULT 1;`,
        `ALTER TABLE "cricverse"."LeagueSeason" ADD COLUMN IF NOT EXISTS "dailyKickoffHourIst" INTEGER NOT NULL DEFAULT 19;`,
        `ALTER TABLE "cricverse"."LeagueSeason" ADD COLUMN IF NOT EXISTS "dailyKickoffMinIst" INTEGER NOT NULL DEFAULT 30;`,
        `ALTER TABLE "cricverse"."LeagueSeason" ADD COLUMN IF NOT EXISTS "dailySessionTimesJson" TEXT NOT NULL DEFAULT '[]';`,
        `ALTER TABLE "cricverse"."GuildConfig" ADD COLUMN IF NOT EXISTS "newspaperEnabled" BOOLEAN NOT NULL DEFAULT true;`,
    ];
    for (const sql of ddlStatements) {
        try {
            await prisma.$executeRawUnsafe(sql);
        }
        catch {
            await prisma.$executeRawUnsafe(sql.replace('"cricverse".', '')).catch(() => { });
        }
    }
    // Migrate seasons to scheduleVersion 6: 1 Matchday/Day at 19:30 IST, strict +15m slots, ~10s/over optimal pacing
    try {
        const legacyRows = (await prisma.$queryRawUnsafe(`SELECT id FROM "cricverse"."LeagueSeason" WHERE "scheduleVersion" < 6;`).catch(async () => prisma.$queryRawUnsafe(`SELECT id FROM "LeagueSeason" WHERE "scheduleVersion" < 6;`).catch(() => [])));
        if (Array.isArray(legacyRows) && legacyRows.length > 0) {
            for (const r of legacyRows) {
                if (recentlyHaltedRapidSeasonIds.size < 64)
                    recentlyHaltedRapidSeasonIds.add(r.id);
            }
            const migrateSql = `UPDATE "cricverse"."LeagueSeason" SET "autoPilotEnabled" = false, "autoNextMatchAt" = NULL, "autoPrePingedFixtureId" = NULL, "autoMatchIntervalMins" = 1440, "dailyKickoffHourIst" = 19, "dailyKickoffMinIst" = 30, "liveOverGapMs" = 10000, "liveBallGapMs" = 2500, "inningsBreakMs" = 15000, "scheduleVersion" = 6 WHERE "scheduleVersion" < 6;`;
            await prisma.$executeRawUnsafe(migrateSql).catch(async () => {
                await prisma.$executeRawUnsafe(migrateSql.replace('"cricverse".', '')).catch(() => { });
            });
        }
    }
    catch {
        // Non-fatal fallback
    }
    tournamentSchemaEnsured = true;
}
/**
 * Assigns timestamps across all SCHEDULED fixtures:
 * - League Matchdays spread across configured `dailySessionTimesJson` sessions/day (default 1/day, or e.g. 3/day at 12:00/17:30/22:00 IST)
 * - Playoff Matchdays stay strictly 1 Round per Calendar Day at `dailyKickoffHourIst:dailyKickoffMinIst` (19:30 IST).
 */
export async function cascadePendingFixtureTimestamps(seasonId, firstMatchdayAt, slotGapMins) {
    await ensureTournamentSchemaColumns();
    const [seasonMeta, pending] = await Promise.all([
        prisma.leagueSeason.findUnique({
            where: { id: seasonId },
            select: {
                dailyKickoffHourIst: true,
                dailyKickoffMinIst: true,
                dailySessionTimesJson: true,
                autoMatchMode: true,
            },
        }),
        prisma.matchFixture.findMany({
            where: { seasonId, status: 'SCHEDULED' },
            select: { id: true, matchday: true, stage: true },
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        }),
    ]);
    if (pending.length === 0)
        return 0;
    const playoffHourIst = seasonMeta?.dailyKickoffHourIst ?? 19;
    const playoffMinIst = seasonMeta?.dailyKickoffMinIst ?? 30;
    const sessions = parseDailySessionClocks(seasonMeta?.dailySessionTimesJson, playoffHourIst, playoffMinIst);
    const resolvedDefaultGap = resolveLiveSlotGapMins(seasonMeta?.autoMatchMode, sessions.length);
    const rawGap = slotGapMins ?? resolvedDefaultGap;
    // Backward-compatible: if caller passes 24 (old "24h" day marker), normalize to resolved slot gap
    const effectiveSlotMins = rawGap === 24 ? resolvedDefaultGap : Math.max(1, Math.min(180, rawGap));
    const slotStepMs = effectiveSlotMins * 60_000;
    const playoffSlotStepMs = (seasonMeta?.autoMatchMode === 'FAST' ? SEQ_FAST_MATCH_SLOT_MINS : SEQ_LIVE_MATCH_SLOT_MINS) * 60_000;
    const leagueMds = Array.from(new Set(pending.filter((f) => isLeagueStage(f.stage)).map((f) => f.matchday))).sort((a, b) => a - b);
    const playoffMds = Array.from(new Set(pending.filter((f) => isPlayoffStage(f.stage)).map((f) => f.matchday))).sort((a, b) => a - b);
    // Match firstMatchdayAt's IST clock against configured daily sessions (fallback to session 0 if custom time)
    const istOffsetMs = 330 * 60_000;
    const firstIst = new Date(firstMatchdayAt.getTime() + istOffsetMs);
    const firstMinOfDay = firstIst.getUTCHours() * 60 + firstIst.getUTCMinutes();
    let startSessionIdx = sessions.findIndex((s) => Math.abs(s.hour * 60 + s.min - firstMinOfDay) <= 5);
    if (startSessionIdx < 0) {
        startSessionIdx = 0;
    }
    const mdStartMsMap = new Map();
    let lastLeagueDayOffset = -1;
    leagueMds.forEach((md, idx) => {
        const cursor = startSessionIdx + idx;
        const dayOffset = Math.floor(cursor / sessions.length);
        const sess = sessions[cursor % sessions.length];
        lastLeagueDayOffset = dayOffset;
        if (idx === 0 && sessions.length === 1) {
            mdStartMsMap.set(md, firstMatchdayAt.getTime());
        }
        else if (idx === 0 && sessions.findIndex((s) => Math.abs(s.hour * 60 + s.min - firstMinOfDay) <= 5) < 0) {
            mdStartMsMap.set(md, firstMatchdayAt.getTime());
        }
        else {
            mdStartMsMap.set(md, buildDailySessionSlot(firstMatchdayAt, dayOffset, sess.hour, sess.min).getTime());
        }
    });
    playoffMds.forEach((md, idx) => {
        const poDayOffset = (leagueMds.length > 0 ? lastLeagueDayOffset + 1 : 0) + idx;
        if (leagueMds.length === 0 && idx === 0) {
            mdStartMsMap.set(md, firstMatchdayAt.getTime());
        }
        else {
            mdStartMsMap.set(md, buildDailySessionSlot(firstMatchdayAt, poDayOffset, playoffHourIst, playoffMinIst).getTime());
        }
    });
    const slotCountInMd = new Map();
    const updates = pending.map((fx) => {
        const seqIdx = slotCountInMd.get(fx.matchday) ?? 0;
        slotCountInMd.set(fx.matchday, seqIdx + 1);
        const dayStartMs = mdStartMsMap.get(fx.matchday) ?? firstMatchdayAt.getTime();
        const stepMs = isPlayoffStage(fx.stage) ? playoffSlotStepMs : slotStepMs;
        return { id: fx.id, at: new Date(dayStartMs + seqIdx * stepMs) };
    });
    for (let i = 0; i < updates.length; i += 32) {
        const slice = updates.slice(i, i + 32);
        await prisma.$transaction(slice.map((u) => prisma.matchFixture.update({ where: { id: u.id }, data: { scheduledAt: u.at } })));
    }
    return pending.length;
}
export async function setSeasonFirstMatchTime(opts) {
    await ensureTournamentSchemaColumns();
    const season = await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } });
    if (!season) {
        return { success: false, updatedMatches: 0, nextKickoffAt: null, message: '❌ Active season not found.' };
    }
    let effectiveSessionsJson = season.dailySessionTimesJson || '[]';
    let updateClockFields = true;
    if (opts.sessionsIst !== undefined && opts.sessionsIst !== null) {
        effectiveSessionsJson = JSON.stringify(opts.sessionsIst);
        if (opts.sessionsIst.length > 1) {
            updateClockFields = false; // Keep dailyKickoffHourIst/MinIst (e.g. 19:30 IST) intact for 1/day Playoffs
        }
    }
    const sessions = parseDailySessionClocks(effectiveSessionsJson, opts.hourIst, opts.minIst);
    const slotGapMins = resolveLiveSlotGapMins(season.autoMatchMode, sessions.length);
    const firstClock = sessions.length > 1 ? sessions[0] : { hour: opts.hourIst, min: opts.minIst };
    const firstMdStart = (opts.startDate ? resolveIstDateKickoff(opts.startDate, firstClock.hour, firstClock.min) : null) ||
        (sessions.length > 1
            ? computeNextDailySessionKickoff(sessions, 15)
            : computeNextEveningKickoff(opts.hourIst, opts.minIst, 15, 0));
    let updatedMatches = 0;
    if (opts.onlyToday) {
        const firstPending = await prisma.matchFixture.findFirst({
            where: { seasonId: opts.seasonId, status: 'SCHEDULED' },
            select: { matchday: true },
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        });
        if (firstPending) {
            const todayFixtures = await prisma.matchFixture.findMany({
                where: { seasonId: opts.seasonId, matchday: firstPending.matchday, status: 'SCHEDULED' },
                select: { id: true },
                orderBy: { matchNumber: 'asc' },
            });
            await prisma.$transaction(todayFixtures.map((fx, idx) => prisma.matchFixture.update({
                where: { id: fx.id },
                data: { scheduledAt: new Date(firstMdStart.getTime() + idx * slotGapMins * 60_000) },
            })));
            updatedMatches = todayFixtures.length;
        }
        await prisma.leagueSeason.update({
            where: { id: opts.seasonId },
            data: {
                ...(opts.sessionsIst !== undefined && opts.sessionsIst !== null ? { dailySessionTimesJson: effectiveSessionsJson } : {}),
                autoNextMatchAt: season.autoPilotEnabled ? firstMdStart : season.autoNextMatchAt,
                autoPrePingedFixtureId: null,
            },
        });
    }
    else {
        await prisma.leagueSeason.update({
            where: { id: opts.seasonId },
            data: {
                ...(updateClockFields ? { dailyKickoffHourIst: opts.hourIst, dailyKickoffMinIst: opts.minIst } : {}),
                ...(opts.sessionsIst !== undefined && opts.sessionsIst !== null ? { dailySessionTimesJson: effectiveSessionsJson } : {}),
                autoNextMatchAt: season.autoPilotEnabled ? firstMdStart : season.autoNextMatchAt,
                autoPrePingedFixtureId: null,
            },
        });
        updatedMatches = await cascadePendingFixtureTimestamps(opts.seasonId, firstMdStart, slotGapMins);
    }
    await publishSeasonCalendarToChannel(opts.client, opts.guildId, opts.seasonId).catch(() => { });
    const ux = Math.floor(firstMdStart.getTime() / 1000);
    const hh = String(firstClock.hour).padStart(2, '0');
    const mm = String(firstClock.min).padStart(2, '0');
    return {
        success: true,
        updatedMatches,
        nextKickoffAt: firstMdStart,
        message: (sessions.length > 1
            ? `⚡ **Multi-Session Daily Cadence Updated (${sessions.length} League Matchdays/Day · Playoffs 1 Round/Day at \`${formatIstClockLabel(season.dailyKickoffHourIst ?? 19, season.dailyKickoffMinIst ?? 30)} IST\`)**\n` +
                `• **Daily Sessions (IST):** ${sessions.map((s) => `\`${s.label}\``).join(' · ')}\n`
            : `⏰ **First Match Time Updated to \`${hh}:${mm} IST\` (<t:${ux}:t>)**!\n`) +
            `• Shifted **${updatedMatches}** upcoming match(es) ${opts.onlyToday ? 'for **today’s Matchday** only' : 'across **all upcoming Matchdays**'} automatically (*strict +${slotGapMins}m slots*).\n` +
            `• **Next Kickoff:** <t:${ux}:f> (<t:${ux}:R>) • Refreshed \`#calendar\`.`,
    };
}
export async function postponeSeasonSchedule(seasonId, guildId, shiftMins) {
    await ensureTournamentSchemaColumns();
    if (!Number.isFinite(shiftMins) || shiftMins < 5 || shiftMins > 43200) {
        return {
            success: false,
            shiftedCount: 0,
            nextKickoffAt: null,
            message: '❌ Postpone duration must be between `5 minutes` and `30 days` (`30d`). Example: `-postpone 1d` or `-postpone 2h`.',
        };
    }
    const [season, pending] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.matchFixture.findMany({
            where: { seasonId, status: 'SCHEDULED' },
            select: { id: true, matchday: true, scheduledAt: true },
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        }),
    ]);
    if (!season) {
        return { success: false, shiftedCount: 0, nextKickoffAt: null, message: '❌ Active season not found.' };
    }
    if (pending.length === 0) {
        return { success: false, shiftedCount: 0, nextKickoffAt: null, message: 'ℹ️ No scheduled upcoming fixtures left to postpone.' };
    }
    const deltaMs = Math.round(shiftMins) * 60_000;
    const fallbackBase = season.autoNextMatchAt ||
        computeNextEveningKickoff(season.dailyKickoffHourIst ?? 19, season.dailyKickoffMinIst ?? 30);
    const mdOrder = Array.from(new Set(pending.map((f) => f.matchday))).sort((a, b) => a - b);
    const fallbackMdIdx = new Map(mdOrder.map((md, idx) => [md, idx]));
    const updates = pending.map((fx) => {
        const idx = fallbackMdIdx.get(fx.matchday) ?? 0;
        const baseAt = fx.scheduledAt || new Date(fallbackBase.getTime() + idx * 86_400_000);
        return {
            id: fx.id,
            nextAt: new Date(Math.max(Date.now() + 60_000, baseAt.getTime() + deltaMs)),
        };
    });
    for (let i = 0; i < updates.length; i += 32) {
        const chunk = updates.slice(i, i + 32);
        await prisma.$transaction(chunk.map((u) => prisma.matchFixture.update({ where: { id: u.id }, data: { scheduledAt: u.nextAt } })));
    }
    const nextKickoffAt = updates[0]?.nextAt || null;
    await prisma.leagueSeason.update({
        where: { id: seasonId },
        data: {
            ...(season.autoPilotEnabled && nextKickoffAt ? { autoNextMatchAt: nextKickoffAt } : {}),
            autoPrePingedFixtureId: null,
        },
    });
    const unix = nextKickoffAt ? Math.floor(nextKickoffAt.getTime() / 1000) : null;
    const durLabel = shiftMins >= 1440 && shiftMins % 1440 === 0
        ? `${shiftMins / 1440} day(s)`
        : shiftMins >= 60 && shiftMins % 60 === 0
            ? `${shiftMins / 60}h`
            : `${Math.round(shiftMins)}m`;
    return {
        success: true,
        shiftedCount: updates.length,
        nextKickoffAt,
        message: `⏳ Postponed **${mdOrder.length} upcoming Matchday(s)** (**${updates.length}** matches) by **+${durLabel}**!` +
            (unix ? `\n• **Next Matchday Kickoff:** <t:${unix}:f> (<t:${unix}:R>)` : ''),
    };
}
export async function generateSeasonSchedule(seasonId, guildId, mode = 'GROUP_IPL', opts = {}) {
    await ensureTournamentSchemaColumns();
    const existingPlayed = await prisma.matchFixture.count({
        where: { seasonId, status: 'COMPLETED' },
    });
    if (existingPlayed > 0) {
        return {
            success: false,
            matchCount: 0,
            message: '⚠️ Matches have already been played this season. Use `/admin newseason` before generating a fresh schedule.',
        };
    }
    await prisma.matchFixture.deleteMany({ where: { seasonId } });
    const [season, teams] = await Promise.all([
        prisma.leagueSeason.findUnique({
            where: { id: seasonId },
            select: { dailyKickoffHourIst: true, dailyKickoffMinIst: true, autoMatchMode: true },
        }),
        prisma.franchiseTeam.findMany({
            where: { seasonId },
            orderBy: { code: 'asc' },
        }),
    ]);
    const byId = new Map(teams.map((t) => [t.id, t]));
    const md1StartAt = opts.startAt ||
        computeNextEveningKickoff(season?.dailyKickoffHourIst ?? 19, season?.dailyKickoffMinIst ?? 30);
    const startAtMs = md1StartAt.getTime();
    const slotStepMs = (season?.autoMatchMode === 'FAST' ? SEQ_FAST_MATCH_SLOT_MINS : SEQ_LIVE_MATCH_SLOT_MINS) * 60_000;
    const useGroupedFormat = mode === 'GROUP_IPL' && teams.length >= 6;
    const scheduledEntries = [];
    if (useGroupedFormat) {
        const existingG1 = teams.filter((t) => t.leagueGroup === 'G1');
        const existingG2 = teams.filter((t) => t.leagueGroup === 'G2');
        const expectedG1Count = Math.ceil(teams.length / 2);
        const expectedG2Count = Math.floor(teams.length / 2);
        const hasBalancedGroups = !opts.reshuffleGroups &&
            existingG1.length === expectedG1Count &&
            existingG2.length === expectedG2Count;
        let group1 = existingG1;
        let group2 = existingG2;
        if (!hasBalancedGroups) {
            const shuffled = [...teams].sort(() => 0.5 - Math.random());
            group1 = shuffled.slice(0, expectedG1Count);
            group2 = shuffled.slice(expectedG1Count);
            await prisma.$transaction([
                ...group1.map((t) => prisma.franchiseTeam.update({ where: { id: t.id }, data: { leagueGroup: 'G1' } })),
                ...group2.map((t) => prisma.franchiseTeam.update({ where: { id: t.id }, data: { leagueGroup: 'G2' } })),
            ]);
        }
        const g1Leg1 = buildCircleRoundRobinPairs(group1.map((t) => t.id));
        const g2Leg1 = buildCircleRoundRobinPairs(group2.map((t) => t.id));
        const intraRounds = Math.max(g1Leg1.length, g2Leg1.length);
        // Phase 1: Intra-group Leg 1 (Matchday 1..5, 6 matches/day)
        for (let r = 0; r < intraRounds; r++) {
            const md = r + 1;
            for (const [h, a] of g1Leg1[r] || [])
                scheduledEntries.push({ homeId: h, awayId: a, stage: 'LEAGUE_G1', matchday: md });
            for (const [h, a] of g2Leg1[r] || [])
                scheduledEntries.push({ homeId: h, awayId: a, stage: 'LEAGUE_G2', matchday: md });
        }
        // Phase 2: Cross-group (Matchday 6..11, 6 matches/day)
        const crossRounds = buildCrossGroupRounds(group1.map((t) => t.id), group2.map((t) => t.id));
        crossRounds.forEach((roundPairs, crIdx) => {
            const md = intraRounds + crIdx + 1;
            for (const [h, a] of roundPairs) {
                scheduledEntries.push({ homeId: h, awayId: a, stage: 'LEAGUE_CROSS', matchday: md });
            }
        });
        // Phase 3: Intra-group Leg 2 (Matchday 12..16, 6 matches/day — reversed venues)
        for (let r = 0; r < intraRounds; r++) {
            const md = intraRounds + crossRounds.length + r + 1;
            for (const [h, a] of g1Leg1[r] || [])
                scheduledEntries.push({ homeId: a, awayId: h, stage: 'LEAGUE_G1', matchday: md });
            for (const [h, a] of g2Leg1[r] || [])
                scheduledEntries.push({ homeId: a, awayId: h, stage: 'LEAGUE_G2', matchday: md });
        }
        const slotCounters = new Map();
        await prisma.matchFixture.createMany({
            data: scheduledEntries.map((m, idx) => {
                const home = byId.get(m.homeId);
                const seqInDay = slotCounters.get(m.matchday) ?? 0;
                slotCounters.set(m.matchday, seqInDay + 1);
                return {
                    seasonId,
                    guildId,
                    matchNumber: idx + 1,
                    matchday: m.matchday,
                    stage: m.stage,
                    homeTeamId: m.homeId,
                    awayTeamId: m.awayId,
                    venue: home.homeVenue,
                    pitchType: home.homePitchType,
                    dewActive: Math.random() < 0.45,
                    scheduledAt: new Date(startAtMs + (m.matchday - 1) * 86_400_000 + seqInDay * slotStepMs),
                    status: 'SCHEDULED',
                };
            }),
        });
        await prisma.leagueSeason.update({
            where: { id: seasonId },
            data: { status: 'SEASON' },
        });
        const g1Label = group1.map((t) => `${t.emoji}**${t.code}**`).join(', ');
        const g2Label = group2.map((t) => `${t.emoji}**${t.code}**`).join(', ');
        const perTeamMatches = (group1.length - 1) * 2 + group2.length;
        return {
            success: true,
            matchCount: scheduledEntries.length,
            message: `📅 Generated **${scheduledEntries.length} Group-Stage Matches** across **${intraRounds * 2 + crossRounds.length} Matchdays** (**${perTeamMatches} matches/team**: 2× Own Group + 1× Opposite Group)!\n\n` +
                `🔹 **Group 1 (${group1.length}):** ${g1Label}\n` +
                `🔸 **Group 2 (${group2.length}):** ${g2Label}\n` +
                `🏆 *Top 3 from each group advance to the 6-Team Page-Playoffs (\`/schedule bracket\`)!*\n` +
                `📌 View Matchdays anytime with \`-fixtures 1\` or \`-fixtures mine\`!`,
        };
    }
    // Fallback Single or Double Round-Robin
    await prisma.franchiseTeam.updateMany({ where: { seasonId }, data: { leagueGroup: null } });
    const rounds = buildCircleRoundRobinPairs(teams.map((t) => t.id));
    rounds.forEach((r, idx) => {
        for (const [h, a] of r)
            scheduledEntries.push({ homeId: h, awayId: a, stage: 'LEAGUE', matchday: idx + 1 });
    });
    if (mode === 'DOUBLE') {
        rounds.forEach((r, idx) => {
            for (const [h, a] of r)
                scheduledEntries.push({ homeId: a, awayId: h, stage: 'LEAGUE', matchday: rounds.length + idx + 1 });
        });
    }
    const slotCountersFallback = new Map();
    await prisma.matchFixture.createMany({
        data: scheduledEntries.map((m, idx) => {
            const home = byId.get(m.homeId);
            const seqInDay = slotCountersFallback.get(m.matchday) ?? 0;
            slotCountersFallback.set(m.matchday, seqInDay + 1);
            return {
                seasonId,
                guildId,
                matchNumber: idx + 1,
                matchday: m.matchday,
                stage: m.stage,
                homeTeamId: m.homeId,
                awayTeamId: m.awayId,
                venue: home.homeVenue,
                pitchType: home.homePitchType,
                dewActive: Math.random() < 0.45,
                scheduledAt: new Date(startAtMs + (m.matchday - 1) * 86_400_000 + seqInDay * slotStepMs),
                status: 'SCHEDULED',
            };
        }),
    });
    await prisma.leagueSeason.update({
        where: { id: seasonId },
        data: { status: 'SEASON' },
    });
    return {
        success: true,
        matchCount: scheduledEntries.length,
        message: `📅 Generated **${scheduledEntries.length} league matches** (${mode === 'DOUBLE' ? 'Double Round-Robin' : 'Single Round-Robin'}) for all ${teams.length} IPL franchises!`,
    };
}
export async function generatePlayoffsForSeason(seasonId, guildId) {
    const existingPlayoff = await prisma.matchFixture.findFirst({
        where: { seasonId, stage: { in: Array.from(PLAYOFF_STAGE_SET) } },
    });
    if (existingPlayoff) {
        return { success: false, message: '⚠️ Playoff fixtures are already generated for this season. Use `/schedule bracket` to view them!' };
    }
    const [maxMatch, seasonMeta] = await Promise.all([
        prisma.matchFixture.aggregate({
            where: { seasonId },
            _max: { matchNumber: true, matchday: true },
        }),
        prisma.leagueSeason.findUnique({
            where: { id: seasonId },
            select: { dailyKickoffHourIst: true, dailyKickoffMinIst: true },
        }),
    ]);
    const baseNo = maxMatch._max.matchNumber ?? 0;
    const playoffDay = (maxMatch._max.matchday ?? 0) + 1;
    // Schedule Playoff Day 1 (Q1 + Eliminators 1 & 2) on the next calendar day evening slot (1 Round/Day)
    const poSlot = computeNextCalendarDayEveningKickoff(seasonMeta?.dailyKickoffHourIst ?? 19, seasonMeta?.dailyKickoffMinIst ?? 30);
    const grouped = await getGroupedStandings(seasonId);
    if (grouped.hasGroups && grouped.group1.length >= 3 && grouped.group2.length >= 3) {
        const [a, b, c] = grouped.group1;
        const [g, h, i] = grouped.group2;
        await prisma.matchFixture.createMany({
            data: [
                {
                    seasonId,
                    guildId,
                    matchNumber: baseNo + 1,
                    matchday: playoffDay,
                    stage: 'QUALIFIER_1',
                    homeTeamId: a.teamId,
                    awayTeamId: g.teamId,
                    venue: 'Narendra Modi Stadium, Ahmedabad',
                    pitchType: 'BALANCED',
                    dewActive: true,
                    scheduledAt: poSlot,
                    status: 'SCHEDULED',
                },
                {
                    seasonId,
                    guildId,
                    matchNumber: baseNo + 2,
                    matchday: playoffDay,
                    stage: 'ELIMINATOR_1',
                    homeTeamId: b.teamId,
                    awayTeamId: i.teamId,
                    venue: 'MA Chidambaram Stadium, Chepauk',
                    pitchType: 'SPIN_TURNER',
                    dewActive: false,
                    scheduledAt: new Date(poSlot.getTime() + SEQ_LIVE_MATCH_SLOT_MINS * 60_000),
                    status: 'SCHEDULED',
                },
                {
                    seasonId,
                    guildId,
                    matchNumber: baseNo + 3,
                    matchday: playoffDay,
                    stage: 'ELIMINATOR_2',
                    homeTeamId: h.teamId,
                    awayTeamId: c.teamId,
                    venue: 'Wankhede Stadium, Mumbai',
                    pitchType: 'FLAT_HIGHWAY',
                    dewActive: true,
                    scheduledAt: new Date(poSlot.getTime() + 2 * SEQ_LIVE_MATCH_SLOT_MINS * 60_000),
                    status: 'SCHEDULED',
                },
            ],
        });
        await prisma.leagueSeason.update({
            where: { id: seasonId },
            data: { status: 'PLAYOFFS' },
        }).catch(() => { });
        return {
            success: true,
            message: `🏆 **6-TEAM GROUP PLAYOFFS LOCKED IN!**\n\n` +
                `**Group 1 Top 3:** 1️⃣ ${a.emoji}**${a.code}** • 2️⃣ ${b.emoji}**${b.code}** • 3️⃣ ${c.emoji}**${c.code}**\n` +
                `**Group 2 Top 3:** 1️⃣ ${g.emoji}**${g.code}** • 2️⃣ ${h.emoji}**${h.code}** • 3️⃣ ${i.emoji}**${i.code}**\n\n` +
                `• **Qualifier 1 (` + `#${baseNo + 1}` + `):** ${a.emoji} **${a.code}** (G1 #1) vs ${g.emoji} **${g.code}** (G2 #1) → *Winner to Final, Loser to Q2*\n` +
                `• **Eliminator 1 (` + `#${baseNo + 2}` + `):** ${b.emoji} **${b.code}** (G1 #2) vs ${i.emoji} **${i.code}** (G2 #3) → *Winner to Elim SF*\n` +
                `• **Eliminator 2 (` + `#${baseNo + 3}` + `):** ${h.emoji} **${h.code}** (G2 #2) vs ${c.emoji} **${c.code}** (G1 #3) → *Winner to Elim SF*\n\n` +
                `🗺️ Run \`/schedule bracket\` (` + '`-bracket`' + `) anytime to track the visual knockout tree!`,
        };
    }
    const standings = grouped.overall;
    if (standings.length < 4) {
        return { success: false, message: '❌ Need at least 4 teams to generate IPL Playoffs.' };
    }
    const [t1, t2, t3, t4] = standings;
    await prisma.matchFixture.createMany({
        data: [
            {
                seasonId,
                guildId,
                matchNumber: baseNo + 1,
                matchday: playoffDay,
                stage: 'QUALIFIER_1',
                homeTeamId: t1.teamId,
                awayTeamId: t2.teamId,
                venue: 'Narendra Modi Stadium, Ahmedabad',
                pitchType: 'BALANCED',
                dewActive: true,
                scheduledAt: poSlot,
                status: 'SCHEDULED',
            },
            {
                seasonId,
                guildId,
                matchNumber: baseNo + 2,
                matchday: playoffDay,
                stage: 'ELIMINATOR',
                homeTeamId: t3.teamId,
                awayTeamId: t4.teamId,
                venue: 'MA Chidambaram Stadium, Chepauk',
                pitchType: 'SPIN_TURNER',
                dewActive: false,
                scheduledAt: poSlot,
                status: 'SCHEDULED',
            },
        ],
    });
    await prisma.leagueSeason.update({
        where: { id: seasonId },
        data: { status: 'PLAYOFFS' },
    }).catch(() => { });
    return {
        success: true,
        message: `🏆 **IPL PLAYOFFS LOCKED IN!**\n` +
            `• **Qualifier 1:** ${t1.emoji} **${t1.code}** vs ${t2.emoji} **${t2.code}**\n` +
            `• **Eliminator:** ${t3.emoji} **${t3.code}** vs ${t4.emoji} **${t4.code}**`,
    };
}
export function buildMatchResultEmbed(opts) {
    const { sim, homeTeam, awayTeam } = opts;
    const pitchInfo = PITCH_DESCRIPTIONS[sim.pitchType] || PITCH_DESCRIPTIONS.BALANCED;
    const winnerEmoji = sim.winnerTeamCode === homeTeam.code ? homeTeam.emoji : awayTeam.emoji;
    const winnerColor = sim.winnerTeamCode === homeTeam.code
        ? homeTeam.colorHex
        : awayTeam.colorHex;
    const topBatters = (inn) => [...inn.battingCard]
        .sort((a, b) => b.runs - a.runs)
        .slice(0, 3)
        .map((b) => `**${b.name}** ${b.runs}${b.out ? '' : '*'} (${b.balls}) • ${b.fours}×4 ${b.sixes}×6`)
        .join('\n') || 'N/A';
    const topBowlers = (inn) => [...inn.bowlingCard]
        .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
        .slice(0, 3)
        .map((bw) => `**${bw.name}** ${bw.wickets}/${bw.runsConceded} (${formatOversFromBalls(bw.balls)})`)
        .join('\n') || 'N/A';
    const tossTeamCode = sim.tossWinnerId === homeTeam.id ? homeTeam.code : awayTeam.code;
    const f = sim.factors;
    const descLines = [
        `🏟️ **${opts.venue}** • ${pitchInfo.emoji} ${pitchInfo.label}`,
        `${f.weatherLabel}${sim.dewActive ? ' • 💧 Dew Active' : ''} • 🧑‍⚖️ Umpire: **${f.umpire}**`,
        `📊 **80% Stats / 20% Factors:** ${homeTeam.code} XI **${f.homeAvgOvr}** (${f.homeFormTag}) vs ${awayTeam.code} XI **${f.awayAvgOvr}** (${f.awayFormTag})`,
        `🪙 **Toss:** ${tossTeamCode} won & chose to **${sim.tossDecision.toLowerCase()}**`,
        ...(sim.dlsRevisedTarget ? [`🌧️ **DLS Revised Target:** **${sim.dlsRevisedTarget} runs** (${sim.maxOversPerSide ?? 20} overs)`] : []),
        '',
        `🏆 **${winnerEmoji} ${sim.winnerTeamName} ${sim.winMargin}!**`,
    ];
    if (sim.superOverNote)
        descLines.push(sim.superOverNote);
    return new EmbedBuilder()
        .setColor(winnerColor)
        .setTitle(`🏏 ${opts.matchLabel} | ${homeTeam.emoji} ${homeTeam.code} vs ${awayTeam.emoji} ${awayTeam.code}`)
        .setDescription(descLines.join('\n'))
        .addFields({
        name: `1st Innings: ${sim.innings1.battingTeamCode} — ${sim.innings1.runs}/${sim.innings1.wickets} (${sim.innings1.oversDisplay} ov)`,
        value: `**Top Batters:**\n${topBatters(sim.innings1)}\n\n**Top Bowlers:**\n${topBowlers(sim.innings1)}`,
        inline: true,
    }, {
        name: `2nd Innings: ${sim.innings2.battingTeamCode} — ${sim.innings2.runs}/${sim.innings2.wickets} (${sim.innings2.oversDisplay} ov)`,
        value: `**Top Batters:**\n${topBatters(sim.innings2)}\n\n**Top Bowlers:**\n${topBowlers(sim.innings2)}`,
        inline: true,
    }, {
        name: '🌟 Player of the Match',
        value: `**${sim.potmPlayerName}** (${sim.potmSummary})`,
    })
        .setFooter({ text: 'CricVerse • Ball-by-Ball Match Engine' })
        .setTimestamp();
}
/**
 * Computes ICC/IPL NRR contributions for both innings, crediting Team 1 with DLS Par Score
 * over the reduced overs quota whenever 2nd-innings rain alters the target.
 */
export function computeMatchNrrContribution(opts) {
    const maxOv = Math.max(1, Math.min(20, Number(opts.maxOversPerSide || 20)));
    const quotaBalls = maxOv * 6;
    const hasDls = opts.dlsRevisedTarget !== null && opts.dlsRevisedTarget !== undefined && opts.dlsRevisedTarget > 0;
    const firstBatRuns = hasDls ? Math.max(0, opts.dlsRevisedTarget - 1) : opts.innings1.runs;
    const firstBatBalls = hasDls
        ? quotaBalls
        : opts.innings1.wickets >= 10
            ? quotaBalls
            : Math.min(quotaBalls, Math.max(1, opts.innings1.balls));
    const secondBatRuns = opts.innings2.runs;
    const secondBatBalls = opts.innings2.wickets >= 10 ? quotaBalls : Math.min(quotaBalls, Math.max(1, opts.innings2.balls));
    return { firstBatRuns, firstBatBalls, secondBatRuns, secondBatBalls };
}
/**
 * Rebuilds all FranchiseTeam league standings, points, NRR totals, and W/L form strictly
 * from completed LEAGUE fixtures (up to `maxMatchday` if specified).
 */
export async function recalculateSeasonStandingsFromFixtures(seasonId, opts) {
    const [teams, fixtures] = await Promise.all([
        prisma.franchiseTeam.findMany({ where: { seasonId }, select: { id: true } }),
        prisma.matchFixture.findMany({
            where: {
                seasonId,
                status: 'COMPLETED',
                ...(opts?.maxMatchday ? { matchday: { lte: opts.maxMatchday } } : {}),
            },
            orderBy: { matchNumber: 'asc' },
            select: {
                stage: true,
                homeTeamId: true,
                awayTeamId: true,
                winnerTeamId: true,
                homeRuns: true,
                homeWickets: true,
                awayRuns: true,
                awayWickets: true,
                scorecardJson: true,
            },
        }),
    ]);
    const acc = new Map(teams.map((t) => [
        t.id,
        {
            played: 0,
            won: 0,
            lost: 0,
            tied: 0,
            noResult: 0,
            points: 0,
            runsScored: 0,
            ballsFaced: 0,
            runsConceded: 0,
            ballsBowled: 0,
            form: [],
        },
    ]));
    for (const fx of fixtures) {
        if (!isLeagueStage(fx.stage))
            continue;
        const h = acc.get(fx.homeTeamId);
        const a = acc.get(fx.awayTeamId);
        if (!h || !a)
            continue;
        let sc = null;
        try {
            sc = fx.scorecardJson ? JSON.parse(fx.scorecardJson) : null;
        }
        catch { }
        const i1 = sc?.innings1;
        const i2 = sc?.innings2;
        let homeRuns = fx.homeRuns ?? 0;
        let homeBalls = 120;
        let awayRuns = fx.awayRuns ?? 0;
        let awayBalls = 120;
        if (i1 && i2) {
            const nrr = computeMatchNrrContribution({
                innings1: i1,
                innings2: i2,
                dlsRevisedTarget: sc?.dlsRevisedTarget ?? null,
                maxOversPerSide: sc?.maxOversPerSide ?? 20,
            });
            if (i1.battingTeamId === fx.homeTeamId) {
                homeRuns = nrr.firstBatRuns;
                homeBalls = nrr.firstBatBalls;
                awayRuns = nrr.secondBatRuns;
                awayBalls = nrr.secondBatBalls;
            }
            else {
                awayRuns = nrr.firstBatRuns;
                awayBalls = nrr.firstBatBalls;
                homeRuns = nrr.secondBatRuns;
                homeBalls = nrr.secondBatBalls;
            }
        }
        const homeWon = fx.winnerTeamId === fx.homeTeamId;
        const awayWon = fx.winnerTeamId === fx.awayTeamId;
        h.played += 1;
        a.played += 1;
        if (homeWon) {
            h.won += 1;
            h.points += 2;
            h.form.push('W');
            a.lost += 1;
            a.form.push('L');
        }
        else if (awayWon) {
            a.won += 1;
            a.points += 2;
            a.form.push('W');
            h.lost += 1;
            h.form.push('L');
        }
        else {
            h.noResult += 1;
            a.noResult += 1;
            h.points += 1;
            a.points += 1;
        }
        h.runsScored += homeRuns;
        h.ballsFaced += homeBalls;
        h.runsConceded += awayRuns;
        h.ballsBowled += awayBalls;
        a.runsScored += awayRuns;
        a.ballsFaced += awayBalls;
        a.runsConceded += homeRuns;
        a.ballsBowled += homeBalls;
    }
    for (const [teamId, s] of acc.entries()) {
        await prisma.franchiseTeam.update({
            where: { id: teamId },
            data: {
                played: s.played,
                won: s.won,
                lost: s.lost,
                tied: s.tied,
                noResult: s.noResult,
                points: s.points,
                runsScored: s.runsScored,
                ballsFaced: s.ballsFaced,
                runsConceded: s.runsConceded,
                ballsBowled: s.ballsBowled,
                formJson: JSON.stringify(s.form.slice(-5)),
            },
        });
    }
    return acc.size;
}
export function parseFieldingCreditsFromDismissal(dismissal, bowlingTeamRoster) {
    const res = [];
    if (!dismissal || dismissal === 'not out')
        return res;
    const findByName = (name) => bowlingTeamRoster.find((r) => r.player.name.toLowerCase() === name.trim().toLowerCase());
    const cbMatch = dismissal.match(/^c\s+&\s+b\s+(.+)$/i);
    if (cbMatch) {
        const p = findByName(cbMatch[1]);
        if (p)
            res.push({ playerId: p.playerId, kind: 'c' });
        return res;
    }
    const cMatch = dismissal.match(/^c\s+(.+?)\s+b\s+/i);
    if (cMatch) {
        const p = findByName(cMatch[1]);
        if (p)
            res.push({ playerId: p.playerId, kind: 'c' });
        return res;
    }
    const stMatch = dismissal.match(/^st\s+(.+?)\s+b\s+/i);
    if (stMatch) {
        const p = findByName(stMatch[1]);
        if (p)
            res.push({ playerId: p.playerId, kind: 'st' });
        return res;
    }
    const roMatch = dismissal.match(/^run out\s*\(([^)]+)\)/i);
    if (roMatch) {
        const p = findByName(roMatch[1]);
        if (p)
            res.push({ playerId: p.playerId, kind: 'ro' });
        return res;
    }
    return res;
}
export function extractMatchPlayerPerformancesFromScorecard(opts) {
    const perfMap = new Map();
    const hasExplicitMvp = Boolean(opts.mvpByPlayerId && opts.mvpByPlayerId.size > 0);
    const ensurePerf = (playerId, teamId) => {
        let cur = perfMap.get(playerId);
        if (!cur) {
            cur = {
                playerId,
                teamId,
                fitness: opts.fitnessByPlayerId?.get(playerId) ?? 80,
                runs: 0,
                ballsFaced: 0,
                fours: 0,
                sixes: 0,
                out: false,
                wickets: 0,
                ballsBowled: 0,
                runsConceded: 0,
                maidens: 0,
                catches: 0,
                stumpings: 0,
                runOuts: 0,
                isPotm: playerId === opts.potmPlayerId,
                wonMatch: teamId === opts.winnerTeamId,
                inningsBatted: 0,
                notOuts: 0,
                inningsBowled: 0,
                fifties: 0,
                hundreds: 0,
                threeWickets: 0,
                fiveWickets: 0,
                bestWickets: 0,
                bestRuns: 999,
                mvpPoints: hasExplicitMvp ? (opts.mvpByPlayerId.get(playerId) ?? 0) : 0,
            };
            perfMap.set(playerId, cur);
        }
        return cur;
    };
    for (const inn of [opts.innings1, opts.innings2]) {
        if (!inn)
            continue;
        const bowlRoster = opts.rosterByTeamId?.get(inn.bowlingTeamId) || [];
        for (const b of inn.battingCard || []) {
            const p = ensurePerf(b.playerId, inn.battingTeamId);
            p.inningsBatted += 1;
            p.runs += b.runs;
            p.ballsFaced += b.balls;
            p.fours += b.fours;
            p.sixes += b.sixes;
            p.out = p.out || b.out;
            if (!b.out)
                p.notOuts += 1;
            if (b.runs >= 100)
                p.hundreds += 1;
            else if (b.runs >= 50)
                p.fifties += 1;
            if (!hasExplicitMvp) {
                let pts = b.runs * 1.0 + b.fours * 1.5 + b.sixes * 3.0;
                if (b.balls >= 10) {
                    const sr = (b.runs / b.balls) * 100;
                    if (sr >= 165)
                        pts += 12;
                    else if (sr >= 145)
                        pts += 6;
                }
                if (b.runs >= 50)
                    pts += 10;
                if (b.runs >= 100)
                    pts += 20;
                p.mvpPoints += pts;
            }
            if (!opts.fieldingCredits && bowlRoster.length > 0) {
                for (const fc of parseFieldingCreditsFromDismissal(b.dismissal, bowlRoster)) {
                    const fp = ensurePerf(fc.playerId, inn.bowlingTeamId);
                    if (fc.kind === 'c') {
                        fp.catches += 1;
                        if (!hasExplicitMvp)
                            fp.mvpPoints += 8;
                    }
                    else if (fc.kind === 'st') {
                        fp.stumpings += 1;
                        if (!hasExplicitMvp)
                            fp.mvpPoints += 12;
                    }
                    else if (fc.kind === 'ro') {
                        fp.runOuts += 1;
                        if (!hasExplicitMvp)
                            fp.mvpPoints += 12;
                    }
                }
            }
        }
        for (const bw of inn.bowlingCard || []) {
            const p = ensurePerf(bw.playerId, inn.bowlingTeamId);
            p.inningsBowled += 1;
            p.wickets += bw.wickets;
            p.ballsBowled += bw.balls;
            p.runsConceded += bw.runsConceded;
            p.maidens += bw.maidens;
            if (bw.wickets >= 5)
                p.fiveWickets += 1;
            else if (bw.wickets >= 3)
                p.threeWickets += 1;
            if (bw.wickets > p.bestWickets || (bw.wickets === p.bestWickets && bw.runsConceded < p.bestRuns)) {
                p.bestWickets = bw.wickets;
                p.bestRuns = bw.runsConceded;
            }
            if (!hasExplicitMvp) {
                let pts = bw.wickets * 26 + bw.maidens * 15;
                if (bw.balls >= 12) {
                    const econ = bw.runsConceded / (bw.balls / 6);
                    if (econ <= 6.5)
                        pts += 14;
                    else if (econ <= 7.8)
                        pts += 7;
                    else if (econ >= 11.5)
                        pts -= 6;
                }
                if (bw.wickets >= 3)
                    pts += 10;
                if (bw.wickets >= 5)
                    pts += 20;
                p.mvpPoints += pts;
            }
        }
    }
    if (opts.fieldingCredits) {
        for (const fc of opts.fieldingCredits) {
            const p = ensurePerf(fc.playerId, fc.teamId);
            p.catches += fc.catches;
            p.stumpings += fc.stumpings;
            p.runOuts += fc.runOuts;
            if (!hasExplicitMvp) {
                p.mvpPoints += fc.catches * 8 + fc.stumpings * 12 + fc.runOuts * 12;
            }
        }
    }
    return perfMap;
}
/**
 * Deterministically rebuilds all SeasonPlayerStat rows for a season strictly from COMPLETED
 * official MatchFixture scorecards so partial DB failures can never desync player stats.
 */
export async function recalculateSeasonPlayerStatsFromFixtures(seasonId) {
    const [roster, fixtures] = await Promise.all([
        prisma.teamRosterPlayer.findMany({
            where: { seasonId },
            select: { playerId: true, teamId: true, player: { select: { name: true, fitness: true } } },
        }),
        prisma.matchFixture.findMany({
            where: { seasonId, status: 'COMPLETED', stage: { not: 'FRIENDLY' } },
            orderBy: { matchNumber: 'asc' },
            select: {
                winnerTeamId: true,
                potmPlayerId: true,
                scorecardJson: true,
            },
        }),
    ]);
    const currentTeamByPlayerId = new Map();
    const fitnessByPlayerId = new Map();
    const rosterByTeamId = new Map();
    for (const r of roster) {
        currentTeamByPlayerId.set(r.playerId, r.teamId);
        fitnessByPlayerId.set(r.playerId, r.player.fitness);
        const list = rosterByTeamId.get(r.teamId) || [];
        list.push({ playerId: r.playerId, player: r.player });
        rosterByTeamId.set(r.teamId, list);
    }
    const totals = new Map();
    for (const fx of fixtures) {
        if (!fx.scorecardJson)
            continue;
        let sc = null;
        try {
            sc = JSON.parse(fx.scorecardJson);
        }
        catch {
            continue;
        }
        if (!sc?.innings1 || !sc?.innings2)
            continue;
        const perfMap = extractMatchPlayerPerformancesFromScorecard({
            innings1: sc.innings1,
            innings2: sc.innings2,
            winnerTeamId: fx.winnerTeamId || '',
            potmPlayerId: fx.potmPlayerId || '',
            fieldingCredits: Array.isArray(sc.fieldingCredits) ? sc.fieldingCredits : undefined,
            fitnessByPlayerId,
            rosterByTeamId,
        });
        for (const p of perfMap.values()) {
            const resolvedTeamId = currentTeamByPlayerId.get(p.playerId) || p.teamId;
            const cur = totals.get(p.playerId);
            if (!cur) {
                totals.set(p.playerId, {
                    teamId: resolvedTeamId,
                    matches: 1,
                    inningsBatted: p.inningsBatted,
                    runs: p.runs,
                    ballsFaced: p.ballsFaced,
                    fours: p.fours,
                    sixes: p.sixes,
                    notOuts: p.notOuts,
                    highestScore: p.runs,
                    fifties: p.fifties,
                    hundreds: p.hundreds,
                    inningsBowled: p.inningsBowled,
                    ballsBowled: p.ballsBowled,
                    runsConceded: p.runsConceded,
                    wickets: p.wickets,
                    maidens: p.maidens,
                    threeWickets: p.threeWickets,
                    fiveWickets: p.fiveWickets,
                    bestWickets: p.bestWickets,
                    bestRuns: p.bestRuns,
                    catches: p.catches,
                    stumpings: p.stumpings,
                    runOuts: p.runOuts,
                    potmAwards: p.isPotm ? 1 : 0,
                    mvpPoints: p.mvpPoints,
                });
            }
            else {
                cur.teamId = resolvedTeamId;
                cur.matches += 1;
                cur.inningsBatted += p.inningsBatted;
                cur.runs += p.runs;
                cur.ballsFaced += p.ballsFaced;
                cur.fours += p.fours;
                cur.sixes += p.sixes;
                cur.notOuts += p.notOuts;
                cur.highestScore = Math.max(cur.highestScore, p.runs);
                cur.fifties += p.fifties;
                cur.hundreds += p.hundreds;
                cur.inningsBowled += p.inningsBowled;
                cur.ballsBowled += p.ballsBowled;
                cur.runsConceded += p.runsConceded;
                cur.wickets += p.wickets;
                cur.maidens += p.maidens;
                cur.threeWickets += p.threeWickets;
                cur.fiveWickets += p.fiveWickets;
                if (p.inningsBowled > 0 &&
                    (p.bestWickets > cur.bestWickets ||
                        (p.bestWickets === cur.bestWickets && p.bestRuns < cur.bestRuns))) {
                    cur.bestWickets = p.bestWickets;
                    cur.bestRuns = p.bestRuns;
                }
                cur.catches += p.catches;
                cur.stumpings += p.stumpings;
                cur.runOuts += p.runOuts;
                cur.potmAwards += p.isPotm ? 1 : 0;
                cur.mvpPoints += p.mvpPoints;
            }
        }
    }
    const rowsToInsert = Array.from(totals.entries()).map(([playerId, s]) => ({
        seasonId,
        playerId,
        teamId: s.teamId,
        matches: s.matches,
        inningsBatted: s.inningsBatted,
        runs: s.runs,
        ballsFaced: s.ballsFaced,
        fours: s.fours,
        sixes: s.sixes,
        notOuts: s.notOuts,
        highestScore: s.highestScore,
        fifties: s.fifties,
        hundreds: s.hundreds,
        inningsBowled: s.inningsBowled,
        ballsBowled: s.ballsBowled,
        runsConceded: s.runsConceded,
        wickets: s.wickets,
        maidens: s.maidens,
        threeWickets: s.threeWickets,
        fiveWickets: s.fiveWickets,
        bestWickets: s.bestWickets,
        bestRuns: s.bestRuns,
        catches: s.catches,
        stumpings: s.stumpings,
        runOuts: s.runOuts,
        potmAwards: s.potmAwards,
        mvpPoints: Math.round(s.mvpPoints * 100) / 100,
    }));
    await prisma.$transaction(async (tx) => {
        await tx.seasonPlayerStat.deleteMany({ where: { seasonId } });
        if (rowsToInsert.length > 0) {
            await tx.seasonPlayerStat.createMany({ data: rowsToInsert });
        }
    }, { timeout: 25_000, maxWait: 10_000 });
    return rowsToInsert.length;
}
async function persistMatchOutcome(opts) {
    const { sim, homeTeam, awayTeam } = opts;
    const isOfficialLeagueOrPlayoff = opts.stage !== 'FRIENDLY';
    const fitnessByPlayerId = new Map();
    for (const r of [...homeTeam.roster, ...awayTeam.roster]) {
        fitnessByPlayerId.set(r.playerId, r.player.fitness);
    }
    const perfMap = isOfficialLeagueOrPlayoff
        ? extractMatchPlayerPerformancesFromScorecard({
            innings1: sim.innings1,
            innings2: sim.innings2,
            winnerTeamId: sim.winnerTeamId,
            potmPlayerId: sim.potmPlayerId,
            fieldingCredits: sim.fieldingCredits,
            mvpByPlayerId: sim.mvpByPlayerId,
            fitnessByPlayerId,
        })
        : new Map();
    // Commit MatchFixture, FranchiseTeam standings, AND SeasonPlayerStat inside ONE atomic transaction
    // (with 1 automatic retry on transient DB/network blips; rollback guarantees zero partial writes).
    let alreadyPersisted = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            alreadyPersisted = false;
            await prisma.$transaction(async (tx) => {
                if (opts.fixtureId) {
                    const homeInn = sim.innings1.battingTeamId === homeTeam.id ? sim.innings1 : sim.innings2;
                    const awayInn = sim.innings1.battingTeamId === awayTeam.id ? sim.innings1 : sim.innings2;
                    const upd = await tx.matchFixture.updateMany({
                        where: { id: opts.fixtureId, status: { not: 'COMPLETED' } },
                        data: {
                            status: 'COMPLETED',
                            pitchType: sim.pitchType,
                            weather: sim.weather,
                            dewActive: sim.dewActive,
                            tossWinnerId: sim.tossWinnerId,
                            tossDecision: sim.tossDecision,
                            winnerTeamId: sim.winnerTeamId,
                            winMargin: sim.winMargin,
                            potmPlayerId: sim.potmPlayerId,
                            homeRuns: homeInn.runs,
                            homeWickets: homeInn.wickets,
                            homeOvers: homeInn.oversDisplay,
                            awayRuns: awayInn.runs,
                            awayWickets: awayInn.wickets,
                            awayOvers: awayInn.oversDisplay,
                            scorecardJson: JSON.stringify({
                                innings1: sim.innings1,
                                innings2: sim.innings2,
                                fieldingCredits: sim.fieldingCredits,
                                dlsRevisedTarget: sim.dlsRevisedTarget ?? null,
                                maxOversPerSide: sim.maxOversPerSide ?? 20,
                                superOverNote: sim.superOverNote || null,
                                tacticalMeta: sim.tacticalMeta || null,
                            }),
                            playedAt: new Date(),
                        },
                    });
                    if (upd.count === 0) {
                        alreadyPersisted = true;
                        return;
                    }
                }
                if (!isOfficialLeagueOrPlayoff)
                    return;
                if (isLeagueStage(opts.stage)) {
                    const nrr = computeMatchNrrContribution({
                        innings1: sim.innings1,
                        innings2: sim.innings2,
                        dlsRevisedTarget: sim.dlsRevisedTarget ?? null,
                        maxOversPerSide: sim.maxOversPerSide ?? 20,
                    });
                    const homeBattedFirst = sim.innings1.battingTeamId === homeTeam.id;
                    const homeScoredRuns = homeBattedFirst ? nrr.firstBatRuns : nrr.secondBatRuns;
                    const homeScoredBalls = homeBattedFirst ? nrr.firstBatBalls : nrr.secondBatBalls;
                    const awayScoredRuns = homeBattedFirst ? nrr.secondBatRuns : nrr.firstBatRuns;
                    const awayScoredBalls = homeBattedFirst ? nrr.secondBatBalls : nrr.firstBatBalls;
                    const updateTeamRecord = (team, runsFor, ballsFor, runsAgainst, ballsAgainst, won) => {
                        const formArr = (() => {
                            try {
                                return JSON.parse(team.formJson);
                            }
                            catch {
                                return [];
                            }
                        })();
                        formArr.push(won ? 'W' : 'L');
                        return tx.franchiseTeam.update({
                            where: { id: team.id },
                            data: {
                                played: { increment: 1 },
                                won: { increment: won ? 1 : 0 },
                                lost: { increment: won ? 0 : 1 },
                                points: { increment: won ? 2 : 0 },
                                runsScored: { increment: runsFor },
                                ballsFaced: { increment: ballsFor },
                                runsConceded: { increment: runsAgainst },
                                ballsBowled: { increment: ballsAgainst },
                                formJson: JSON.stringify(formArr.slice(-5)),
                            },
                        });
                    };
                    await Promise.all([
                        updateTeamRecord(homeTeam, homeScoredRuns, homeScoredBalls, awayScoredRuns, awayScoredBalls, sim.winnerTeamId === homeTeam.id),
                        updateTeamRecord(awayTeam, awayScoredRuns, awayScoredBalls, homeScoredRuns, homeScoredBalls, sim.winnerTeamId === awayTeam.id),
                    ]);
                }
                const playerIds = Array.from(perfMap.keys());
                if (playerIds.length > 0) {
                    const existingStats = await tx.seasonPlayerStat.findMany({
                        where: { seasonId: opts.seasonId, playerId: { in: playerIds } },
                    });
                    const existingByPid = new Map(existingStats.map((s) => [s.playerId, s]));
                    const toCreate = [];
                    const updates = [];
                    for (const p of perfMap.values()) {
                        const prev = existingByPid.get(p.playerId);
                        const isPotm = p.isPotm ? 1 : 0;
                        if (!prev) {
                            toCreate.push({
                                seasonId: opts.seasonId,
                                teamId: p.teamId,
                                playerId: p.playerId,
                                matches: 1,
                                inningsBatted: p.inningsBatted,
                                runs: p.runs,
                                ballsFaced: p.ballsFaced,
                                fours: p.fours,
                                sixes: p.sixes,
                                notOuts: p.notOuts,
                                highestScore: p.runs,
                                fifties: p.fifties,
                                hundreds: p.hundreds,
                                inningsBowled: p.inningsBowled,
                                ballsBowled: p.ballsBowled,
                                runsConceded: p.runsConceded,
                                wickets: p.wickets,
                                maidens: p.maidens,
                                threeWickets: p.threeWickets,
                                fiveWickets: p.fiveWickets,
                                bestWickets: p.bestWickets,
                                bestRuns: p.bestRuns,
                                catches: p.catches,
                                stumpings: p.stumpings,
                                runOuts: p.runOuts,
                                potmAwards: isPotm,
                                mvpPoints: p.mvpPoints,
                            });
                        }
                        else {
                            const betterBest = p.inningsBowled > 0 &&
                                (p.bestWickets > prev.bestWickets ||
                                    (p.bestWickets === prev.bestWickets && p.bestRuns < prev.bestRuns));
                            updates.push(() => tx.seasonPlayerStat.update({
                                where: { id: prev.id },
                                data: {
                                    matches: { increment: 1 },
                                    inningsBatted: { increment: p.inningsBatted },
                                    runs: { increment: p.runs },
                                    ballsFaced: { increment: p.ballsFaced },
                                    fours: { increment: p.fours },
                                    sixes: { increment: p.sixes },
                                    notOuts: { increment: p.notOuts },
                                    highestScore: Math.max(prev.highestScore, p.runs),
                                    fifties: { increment: p.fifties },
                                    hundreds: { increment: p.hundreds },
                                    inningsBowled: { increment: p.inningsBowled },
                                    ballsBowled: { increment: p.ballsBowled },
                                    runsConceded: { increment: p.runsConceded },
                                    wickets: { increment: p.wickets },
                                    maidens: { increment: p.maidens },
                                    threeWickets: { increment: p.threeWickets },
                                    fiveWickets: { increment: p.fiveWickets },
                                    bestWickets: betterBest ? p.bestWickets : prev.bestWickets,
                                    bestRuns: betterBest ? p.bestRuns : prev.bestRuns,
                                    catches: { increment: p.catches },
                                    stumpings: { increment: p.stumpings },
                                    runOuts: { increment: p.runOuts },
                                    potmAwards: { increment: isPotm },
                                    mvpPoints: { increment: p.mvpPoints },
                                },
                            }));
                        }
                    }
                    if (toCreate.length > 0) {
                        await tx.seasonPlayerStat.createMany({ data: toCreate, skipDuplicates: true });
                    }
                    for (let i = 0; i < updates.length; i += 8) {
                        await Promise.all(updates.slice(i, i + 8).map((fn) => fn()));
                    }
                }
            }, { timeout: 30_000, maxWait: 10_000 });
            break;
        }
        catch (txErr) {
            if (attempt === 2)
                throw txErr;
            logger.warn({ err: txErr, attempt, seasonId: opts.seasonId, matchNumber: opts.matchNumber }, 'Match persistence transaction hit transient error; retrying');
            await new Promise((r) => setTimeout(r, 800));
        }
    }
    if (alreadyPersisted)
        return;
    if (isOfficialLeagueOrPlayoff) {
        await applyMatchFormUpdates({
            seasonId: opts.seasonId,
            teamIds: [homeTeam.id, awayTeam.id],
            matchNumber: opts.matchNumber ?? 1,
            matchday: opts.matchday ?? 1,
            winnerTeamId: sim.winnerTeamId,
            potmPlayerId: sim.potmPlayerId,
            performances: perfMap,
        }).catch((err) => {
            logger.warn({ err, seasonId: opts.seasonId, matchNumber: opts.matchNumber }, 'applyMatchFormUpdates failed');
        });
        if (opts.matchNumber) {
            await scoreFantasyAfterMatch(opts.seasonId, opts.matchNumber, sim.mvpByPlayerId, opts.matchday).catch((err) => {
                logger.warn({ err, seasonId: opts.seasonId, matchNumber: opts.matchNumber }, 'scoreFantasyAfterMatch failed');
            });
        }
        if (opts.fixtureId) {
            await settlePredictionsForMatch(opts.fixtureId, sim.winnerTeamCode, sim.potmPlayerId).catch((err) => {
                logger.warn({ err, fixtureId: opts.fixtureId }, 'settlePredictionsForMatch failed');
            });
        }
    }
    // Auto-create next Playoff round (ELIMINATOR_SF, QUALIFIER_2, FINAL) when prerequisites complete
    if (isPlayoffStage(opts.stage)) {
        await advancePlayoffBracketIfReady(opts.seasonId);
    }
}
export async function advancePlayoffBracketIfReady(seasonId) {
    const [playoffs, seasonTiming] = await Promise.all([
        prisma.matchFixture.findMany({
            where: { seasonId, stage: { in: Array.from(PLAYOFF_STAGE_SET) } },
            orderBy: { matchNumber: 'asc' },
        }),
        prisma.leagueSeason.findUnique({
            where: { id: seasonId },
            select: { dailyKickoffHourIst: true, dailyKickoffMinIst: true },
        }),
    ]);
    if (playoffs.length === 0)
        return;
    // Next daily playoff round starts on the next calendar day at the league daily IST kickoff clock (1 Round/Day)
    const nextScheduledBase = computeNextCalendarDayEveningKickoff(seasonTiming?.dailyKickoffHourIst ?? 19, seasonTiming?.dailyKickoffMinIst ?? 30);
    const q1 = playoffs.find((f) => f.stage === 'QUALIFIER_1');
    const elim1 = playoffs.find((f) => f.stage === 'ELIMINATOR_1');
    const elim2 = playoffs.find((f) => f.stage === 'ELIMINATOR_2');
    let elimSf = playoffs.find((f) => f.stage === 'ELIMINATOR_SF');
    const legacyElim = playoffs.find((f) => f.stage === 'ELIMINATOR');
    let q2 = playoffs.find((f) => f.stage === 'QUALIFIER_2');
    const fin = playoffs.find((f) => f.stage === 'FINAL');
    let maxNo = Math.max(...playoffs.map((p) => p.matchNumber));
    let maxMd = Math.max(...playoffs.map((p) => p.matchday));
    // Step 1 (6-team bracket): Winner(ELIM 1) vs Winner(ELIM 2) -> ELIMINATOR_SF
    if (elim1?.status === 'COMPLETED' &&
        elim2?.status === 'COMPLETED' &&
        !elimSf &&
        elim1.winnerTeamId &&
        elim2.winnerTeamId) {
        maxNo += 1;
        maxMd = Math.max(maxMd, elim1.matchday + 1, elim2.matchday + 1);
        elimSf = await prisma.matchFixture.create({
            data: {
                seasonId,
                guildId: elim1.guildId,
                matchNumber: maxNo,
                matchday: maxMd,
                stage: 'ELIMINATOR_SF',
                homeTeamId: elim1.winnerTeamId,
                awayTeamId: elim2.winnerTeamId,
                venue: 'Eden Gardens, Kolkata',
                pitchType: 'FLAT_HIGHWAY',
                dewActive: true,
                scheduledAt: nextScheduledBase,
                status: 'SCHEDULED',
            },
        });
    }
    // Step 2: Loser(Q1) vs Winner(ELIMINATOR_SF or legacy ELIMINATOR) -> QUALIFIER_2
    const elimDecider = elimSf || (!elim1 && !elim2 ? legacyElim : undefined);
    if (q1?.status === 'COMPLETED' &&
        elimDecider?.status === 'COMPLETED' &&
        !q2 &&
        q1.winnerTeamId &&
        elimDecider.winnerTeamId) {
        const q1Loser = q1.winnerTeamId === q1.homeTeamId ? q1.awayTeamId : q1.homeTeamId;
        maxNo += 1;
        maxMd = Math.max(maxMd + 1, q1.matchday + 1, elimDecider.matchday + 1);
        q2 = await prisma.matchFixture.create({
            data: {
                seasonId,
                guildId: q1.guildId,
                matchNumber: maxNo,
                matchday: maxMd,
                stage: 'QUALIFIER_2',
                homeTeamId: q1Loser,
                awayTeamId: elimDecider.winnerTeamId,
                venue: 'MA Chidambaram Stadium, Chepauk',
                pitchType: 'BALANCED',
                dewActive: true,
                scheduledAt: nextScheduledBase,
                status: 'SCHEDULED',
            },
        });
    }
    // Step 3: Winner(Q1) vs Winner(Q2) -> GRAND FINAL
    if (q1?.status === 'COMPLETED' && q2?.status === 'COMPLETED' && !fin && q1.winnerTeamId && q2.winnerTeamId) {
        maxNo += 1;
        maxMd = Math.max(maxMd + 1, q1.matchday + 1, q2.matchday + 1);
        await prisma.matchFixture.create({
            data: {
                seasonId,
                guildId: q1.guildId,
                matchNumber: maxNo,
                matchday: maxMd,
                stage: 'FINAL',
                homeTeamId: q1.winnerTeamId,
                awayTeamId: q2.winnerTeamId,
                venue: 'Narendra Modi Stadium, Ahmedabad',
                pitchType: 'BALANCED',
                dewActive: true,
                scheduledAt: nextScheduledBase,
                status: 'SCHEDULED',
            },
        });
    }
    if (fin?.status === 'COMPLETED') {
        await prisma.leagueSeason.update({
            where: { id: seasonId },
            data: { status: 'COMPLETED' },
        }).catch(() => { });
    }
}
function formatLiveBallLine(b) {
    const badge = b.isWicket
        ? '☝️'
        : b.token === '6'
            ? '🚀'
            : b.token === '4'
                ? '⚡'
                : b.isCloseAppeal
                    ? '🙏'
                    : b.isExtra
                        ? '🟡'
                        : b.token === '•'
                            ? '▫️'
                            : '🟢';
    const alert = b.milestoneAlert ? `\n   ${b.milestoneAlert}` : '';
    return `${badge} \`${b.ballLabel.padEnd(4)}\` **${b.token}** — ${b.commentary}${alert}`;
}
function buildOverLiveEmbed(opts) {
    const { snap, ballsToShow } = opts;
    const lastBall = ballsToShow[ballsToShow.length - 1];
    const scoreNow = lastBall ? lastBall.scoreAfter : snap.scoreAfterOver;
    const wktsNow = lastBall ? lastBall.wicketsAfter : snap.wicketsAfterOver;
    const legalBallsBeforeOver = (snap.over - 1) * 6;
    const legalInSlice = ballsToShow.filter((b) => !b.isExtra || b.token === '1b').length;
    const totalBallsNow = opts.inProgress
        ? legalBallsBeforeOver + legalInSlice
        : Math.min(snap.over * 6, opts.totalInningsLegalBalls);
    const oversText = formatOversFromBalls(totalBallsNow);
    const crr = totalBallsNow > 0 ? ((scoreNow / totalBallsNow) * 6).toFixed(2) : '0.00';
    const hasWicket = ballsToShow.some((b) => b.isWicket);
    const hasMilestoneOrBig = ballsToShow.some((b) => Boolean(b.milestoneAlert)) || (!opts.inProgress && snap.runsInOver >= 14);
    const color = hasWicket ? '#EF4444' : hasMilestoneOrBig ? '#F59E0B' : opts.battingTeamColor;
    let chaseLine = '';
    const maxBallsMatch = (opts.maxOversPerSide ?? 20) * 6;
    if (opts.inningsNum === 2 && opts.targetRuns !== null) {
        const need = Math.max(0, opts.targetRuns - scoreNow);
        const left = Math.max(0, maxBallsMatch - totalBallsNow);
        const rrr = left > 0 ? ((need / left) * 6).toFixed(2) : '0.00';
        chaseLine =
            need === 0
                ? ` • 🎉 **TARGET CHASED!**`
                : ` • 🎯 Need **${need}** off **${left}b** (RRR ${rrr})`;
    }
    const stripNow = ballsToShow.map((b) => `[${b.token}]`).join(' ');
    const runsInSlice = ballsToShow.reduce((s, b) => s + b.runsOnBall, 0);
    const wktsInSlice = ballsToShow.filter((b) => b.isWicket).length;
    const strikerTxt = lastBall
        ? `${lastBall.strikerName}* **${lastBall.strikerRunsAfter}**(${lastBall.strikerBallsAfter})`
        : snap.strikerLine;
    const nonStrikerTxt = lastBall
        ? `${lastBall.nonStrikerName} **${lastBall.nonStrikerRunsAfter}**(${lastBall.nonStrikerBallsAfter})`
        : snap.nonStrikerLine;
    const bowlerTxt = lastBall ? `${lastBall.bowlerName} **${lastBall.bowlerFiguresAfter}**` : `${snap.bowlerName} **${snap.bowlerFigures}**`;
    const fieldTag = FIELD_PRESET_MAP[snap.fieldPresetUsed]?.shortTag || snap.fieldPresetUsed;
    const lineTag = BOWLING_LINE_MAP[snap.bowlingLineUsed]?.shortTag || 'MIXED';
    const ppLabel = snap.isPowerplay ? 'PP (Max 2 Out)' : 'Post-PP (Max 5 Out)';
    const lines = [
        `🎱 **Ball Strip:** \`${stripNow || '[•]'}\` *(${runsInSlice} run${runsInSlice === 1 ? '' : 's'}, ${wktsInSlice} wkt${wktsInSlice === 1 ? '' : 's'})*`,
        `🗺️ \`${fieldTag}\` • 🪵 \`${lineTag}\` • \`${ppLabel}\` • ${snap.ballAgeBadge}${snap.tacticsSource ? ` • ${snap.tacticsSource}` : ''}`,
        snap.tacticalSynergyNote ? snap.tacticalSynergyNote : null,
        '',
        ...ballsToShow.map(formatLiveBallLine),
        '',
        `🏏 **Crease:** ${strikerTxt}${nonStrikerTxt ? ` • ${nonStrikerTxt}` : ''} • P'ship **${snap.partnershipText}**`,
        `🎯 **Bowler:** ${bowlerTxt} • CRR **${crr}**${chaseLine}`,
    ].filter((x) => x !== null);
    return new EmbedBuilder()
        .setColor(color)
        .setTitle(`${opts.battingTeamEmoji} INNINGS ${opts.inningsNum} • OVER ${snap.over}${opts.inProgress ? ' (LIVE)' : ''} | ${opts.battingTeamCode} ${scoreNow}/${wktsNow} (${oversText} ov)`)
        .setDescription(lines.join('\n').slice(0, 4050))
        .setFooter({ text: `${opts.matchLabel} • CricVerse Ball-by-Ball Sim` });
}
async function renderOverHighlightGif(opts) {
    const { snap, batTeam, bowlTeam, oversText } = opts;
    let selected = snap.balls.filter((b) => b.isWicket || b.token === '6' || b.token === '4' || b.isCloseAppeal);
    if (selected.length === 0)
        return null;
    // Preserve chronological order while capping to 2 clips per over (keeps gifenc CPU/RAM light on WispByte)
    if (selected.length > 2) {
        const scorePriority = (ev) => ev.isWicket ? 4 : ev.token === '6' ? 3 : ev.token === '4' ? 2 : 1;
        const keepSet = new Set([...selected].sort((a, b) => scorePriority(b) - scorePriority(a)).slice(0, 2));
        selected = selected.filter((b) => keepSet.has(b));
    }
    const clips = selected.map((ev) => {
        const kind = ev.isWicket
            ? 'WICKET'
            : ev.token === '6'
                ? 'SIX'
                : ev.token === '4'
                    ? 'FOUR'
                    : 'LBW_APPEAL';
        const actorBatter = ev.actorBatterName || ev.strikerName;
        return {
            kind,
            subKind: ev.isWicket ? ev.wicketKind : ev.appealKind,
            battingCode: batTeam.code,
            battingColor: batTeam.colorHex,
            bowlingCode: bowlTeam.code,
            bowlingColor: bowlTeam.colorHex,
            scoreText: `${snap.scoreAfterOver}/${snap.wicketsAfterOver}`,
            oversText,
            ballLabel: ev.ballLabel,
            batterName: actorBatter,
            battingHand: ev.actorBattingHand,
            bowlerName: ev.bowlerName,
            fieldPreset: snap.fieldPresetUsed,
            isPowerplay: snap.isPowerplay,
            shotZone: ev.shotZone,
            catchSpotIdx: ev.catchSpotIdx,
            tickerText: `${ev.ballLabel} ${ev.bowlerName.split(' ').slice(-1)[0]} to ${actorBatter.split(' ').slice(-1)[0]}: ${ev.commentary}`,
        };
    });
    const buffer = await renderOverHighlightReelGif(clips).catch(() => null);
    if (!buffer)
        return null;
    const labels = selected.map((ev) => ev.isWicket
        ? `${ev.ballLabel} W`
        : ev.token === '6'
            ? `${ev.ballLabel} SIX`
            : ev.token === '4'
                ? `${ev.ballLabel} FOUR`
                : `${ev.ballLabel} APPEAL`);
    return { buffer, labels };
}
async function dispatchFullTimeCards(opts) {
    const { channel, homeTeam, awayTeam, venue, sim } = opts;
    const finalEmbed = buildMatchResultEmbed({ matchLabel: opts.matchLabel, homeTeam, awayTeam, venue, sim });
    const formatInn = (inn) => {
        const batLines = inn.battingCard
            .map((b) => `${b.name.padEnd(18).slice(0, 18)} ${String(b.runs).padStart(3)}(${String(b.balls).padStart(2)}) ${b.out ? '' : '*'}`)
            .join('\n');
        const bowlLines = inn.bowlingCard
            .map((bw) => `${bw.name.padEnd(18).slice(0, 18)} ${formatOversFromBalls(bw.balls).padStart(4)}-${bw.maidens}-${String(bw.runsConceded).padStart(3)}-${bw.wickets}`)
            .join('\n');
        return `\`\`\`\n${batLines}\n---\n${bowlLines}\n\`\`\``;
    };
    const scorecardEmbed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle(`📊 Full Scorecard | ${homeTeam.code} vs ${awayTeam.code}`)
        .addFields({
        name: `${sim.innings1.battingTeamCode}: ${sim.innings1.runs}/${sim.innings1.wickets} (${sim.innings1.oversDisplay})`,
        value: formatInn(sim.innings1).slice(0, 1020),
    }, {
        name: `${sim.innings2.battingTeamCode}: ${sim.innings2.runs}/${sim.innings2.wickets} (${sim.innings2.oversDisplay})`,
        value: formatInn(sim.innings2).slice(0, 1020),
    });
    const homeInn = sim.innings1.battingTeamId === homeTeam.id ? sim.innings1 : sim.innings2;
    const awayInn = sim.innings1.battingTeamId === awayTeam.id ? sim.innings1 : sim.innings2;
    const resultPng = await renderIplFixturesOrResultsCard(opts.seasonName || 'CRICVERSE', opts.matchLabel.toUpperCase(), 'RESULTS', [
        {
            matchNumber: opts.matchNumber ?? 1,
            stage: opts.matchLabel.toUpperCase(),
            status: 'COMPLETED',
            homeCode: homeTeam.code,
            homeName: homeTeam.name,
            homeLogoUrl: homeTeam.logoUrl,
            homeRuns: homeInn.runs,
            homeWickets: homeInn.wickets,
            awayCode: awayTeam.code,
            awayName: awayTeam.name,
            awayLogoUrl: awayTeam.logoUrl,
            awayRuns: awayInn.runs,
            awayWickets: awayInn.wickets,
            venue,
            winMargin: `${sim.winnerTeamCode} ${sim.winMargin}`,
        },
    ]).catch(() => null);
    const potmRoster = homeTeam.roster.find((r) => r.player.id === sim.potmPlayerId) ||
        awayTeam.roster.find((r) => r.player.id === sim.potmPlayerId) ||
        null;
    const potmTeam = potmRoster
        ? homeTeam.roster.some((r) => r.player.id === sim.potmPlayerId)
            ? homeTeam
            : awayTeam
        : null;
    const potmPng = potmRoster && potmTeam
        ? await renderIplPlayerStatsCard({
            player: potmRoster.player,
            teamCode: potmTeam.code,
            teamName: potmTeam.name,
            teamLogoUrl: potmTeam.logoUrl,
            priceLakhs: potmRoster.priceLakhs,
            formTier: clampFormTier(potmRoster.formTier),
        }).catch(() => null)
        : null;
    const headFiles = [];
    if (resultPng) {
        headFiles.push(new AttachmentBuilder(resultPng, { name: 'match_result.png' }));
        finalEmbed.setImage('attachment://match_result.png');
    }
    const threadEmbeds = [scorecardEmbed];
    const threadFiles = [];
    if (potmPng && potmRoster && potmTeam) {
        threadFiles.push(new AttachmentBuilder(potmPng, { name: 'potm_card.png' }));
        threadEmbeds.push(new EmbedBuilder()
            .setColor('#F59E0B')
            .setTitle(`🌟 Player of the Match — ${potmRoster.player.name} (${potmTeam.code})`)
            .setDescription(`**Match Impact:** ${sim.potmSummary}`)
            .setImage('attachment://potm_card.png'));
    }
    const headlineMsg = await channel
        .send({
        ...(opts.kickoffMentions ? { content: `🏟️ **${opts.matchLabel}** • ${opts.kickoffMentions}` } : {}),
        embeds: [finalEmbed],
        ...(headFiles.length > 0 ? { files: headFiles } : {}),
        ...(opts.allowedRoleIds && opts.allowedRoleIds.length > 0
            ? { allowedMentions: { roles: opts.allowedRoleIds } }
            : {}),
    })
        .catch(() => null);
    let resultThreadId = null;
    if (headlineMsg && typeof headlineMsg.startThread === 'function') {
        const matchTag = opts.matchNumber ? `M#${opts.matchNumber} ` : '';
        const threadName = `📊 ${matchTag}${homeTeam.code} vs ${awayTeam.code} — Scorecard`.slice(0, 96);
        const thread = await headlineMsg
            .startThread({
            name: threadName,
            autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
            reason: 'CricVerse Post-Match Scorecard & POTM Archive Thread',
        })
            .catch(() => null);
        if (thread && typeof thread.send === 'function') {
            resultThreadId = thread.id;
            await thread
                .send({
                content: `📋 **Official Box Score & POTM** — Use \`/scorecard ${opts.matchNumber ?? 1}\` anytime.`,
                embeds: threadEmbeds,
                ...(threadFiles.length > 0 ? { files: threadFiles } : {}),
            })
                .catch(() => { });
        }
    }
    if (!resultThreadId) {
        await channel
            .send({ embeds: threadEmbeds, ...(threadFiles.length > 0 ? { files: threadFiles } : {}) })
            .catch(() => { });
    }
    else if (headlineMsg && typeof headlineMsg.edit === 'function') {
        await headlineMsg
            .edit({
            content: `${opts.kickoffMentions ? `🏟️ **${opts.matchLabel}** • ${opts.kickoffMentions}\n` : ''}` +
                `🧵 **Full Scorecard & POTM Thread:** <#${resultThreadId}>`,
        })
            .catch(() => { });
    }
    return { finalEmbed, resultThreadId };
}
export async function runLiveInteractiveMatch(opts) {
    const { channel, homeTeam, awayTeam, venue } = opts;
    const overDelay = Math.max(5_000, opts.overDelayMs ?? 11_000);
    const deathBallDelay = Math.max(1_500, opts.deathBallDelayMs ?? 3_000);
    const inningsBreakWait = opts.inningsBreakMs ?? 15_000;
    const timeoutWaitMs = opts.timeoutWaitMs ?? 6_000;
    const drsWaitMs = opts.drsWaitMs ?? 12_000;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const session = createMatchSessionRuntime({
        homeTeam,
        awayTeam,
        pitchType: opts.pitchType,
        dewActive: opts.dewActive,
        isNeutralVenue: opts.isNeutralVenue,
        formEmojis: opts.formEmojis,
    });
    const entry = registerActiveLiveMatch(session, channel.id);
    try {
        // Step 1: Broadcast Coin Toss, Pitch Report, Weather & 5-Tier Matchday Conditions (so Toss XI Flips reveal right after Toss!)
        const homeResolved = resolveLineupForSession(homeTeam, session);
        const awayResolved = resolveLineupForSession(awayTeam, session);
        const homeFormMap = new Map(homeTeam.roster.map((r) => [r.playerId, clampFormTier(r.formTier)]));
        const awayFormMap = new Map(awayTeam.roster.map((r) => [r.playerId, clampFormTier(r.formTier)]));
        const ctrl = session.controlState;
        const pitchInfo = PITCH_DESCRIPTIONS[ctrl.pitchType] || PITCH_DESCRIPTIONS.BALANCED;
        const tossCode = session.tossWinner.id === homeTeam.id ? homeTeam.code : awayTeam.code;
        const tossEmoji = session.tossWinner.id === homeTeam.id ? homeTeam.emoji : awayTeam.emoji;
        const ppInit = getPowerplayOversCount(ctrl.maxOversPerSide);
        const tossFlipLines = [homeResolved.tossSwapNote, awayResolved.tossSwapNote].filter((x) => Boolean(x));
        const kickoffEmbed = new EmbedBuilder()
            .setColor('#38BDF8')
            .setTitle(`🪙 COIN TOSS & BROADCAST | ${opts.matchLabel}: ${homeTeam.emoji} ${homeTeam.code} vs ${awayTeam.emoji} ${awayTeam.code}`)
            .setDescription([
            `🏟️ **${venue}** • ${pitchInfo.emoji} **${pitchInfo.label}**`,
            `${ctrl.weatherLabel}${ctrl.dewActive ? ' • 💧 Dew Active' : ''} • 🧑‍⚖️ Umpire: **${ctrl.umpireLabel}**`,
            `📊 **Effective XI OVR:** ${homeTeam.code} **${session.homeAvgOvr}** (${session.homeFormTag}) vs ${awayTeam.code} **${session.awayAvgOvr}** (${session.awayFormTag})`,
            `🪙 **TOSS RESULT:** ${tossEmoji} **${tossCode}** won the toss & elected to **${session.tossDecision}** first! • Powerplay: **Overs 1–${ppInit}** (Max 2 outside ring)`,
            ...tossFlipLines,
            `🔊 *Enabled: **2D Replay & Field-Shift GIFs**, **5-Tier Conditions**, **Ball Aging**, **Pre-Set/On-Spot Tactics**, **Timeouts**, **DRS**, & **DLS**!*`,
        ].join('\n'));
        await channel.send({ embeds: [kickoffEmbed, buildPlayerConditionsEmbed(session)] });
        await sleep(Math.min(1600, overDelay + 400));
        // Step 2: Broadcast Post-Toss Playing XI cards one-by-one and release each PNG buffer right away to keep WispByte RSS low
        {
            const homeXiPng = await renderTeamLineupShowcaseCard({
                code: homeTeam.code,
                name: homeTeam.name,
                colorHex: homeTeam.colorHex,
                logoUrl: homeTeam.logoUrl,
                subtitle: `VS ${awayTeam.code} • ${venue} • AVG OVR ${session.homeAvgOvr}`,
                badgeText: `${homeTeam.code} ${session.firstBatTeam.id === homeTeam.id ? 'BAT 1ST XI' : 'BOWL 1ST XI'}`,
                xi: mapPlayersToLineupCard(homeResolved.xi, {
                    captainId: homeResolved.captain?.id ?? homeTeam.captainPlayerId,
                    viceCaptainId: homeTeam.viceCaptainPlayerId,
                    keeperId: homeResolved.keeper?.id ?? homeTeam.wicketkeeperPlayerId,
                    formTierByPlayerId: homeFormMap,
                }),
                subs: mapPlayersToLineupCard(homeResolved.subs, { formTierByPlayerId: homeFormMap }),
            }).catch(() => null);
            if (homeXiPng) {
                const homeFile = `${homeTeam.code.toLowerCase()}_playing_xi.png`;
                await channel
                    .send({
                    embeds: [
                        new EmbedBuilder()
                            .setColor(homeTeam.colorHex)
                            .setTitle(`${homeTeam.emoji} ${homeTeam.name} — Post-Toss Playing XI (${session.firstBatTeam.id === homeTeam.id ? 'Batting First' : 'Bowling First'})`)
                            .setImage(`attachment://${homeFile}`),
                    ],
                    files: [new AttachmentBuilder(homeXiPng, { name: homeFile })],
                })
                    .catch(() => { });
            }
        }
        {
            const awayXiPng = await renderTeamLineupShowcaseCard({
                code: awayTeam.code,
                name: awayTeam.name,
                colorHex: awayTeam.colorHex,
                logoUrl: awayTeam.logoUrl,
                subtitle: `AT ${venue} • VS ${homeTeam.code} • AVG OVR ${session.awayAvgOvr}`,
                badgeText: `${awayTeam.code} ${session.firstBatTeam.id === awayTeam.id ? 'BAT 1ST XI' : 'BOWL 1ST XI'}`,
                xi: mapPlayersToLineupCard(awayResolved.xi, {
                    captainId: awayResolved.captain?.id ?? awayTeam.captainPlayerId,
                    viceCaptainId: awayTeam.viceCaptainPlayerId,
                    keeperId: awayResolved.keeper?.id ?? awayTeam.wicketkeeperPlayerId,
                    formTierByPlayerId: awayFormMap,
                }),
                subs: mapPlayersToLineupCard(awayResolved.subs, { formTierByPlayerId: awayFormMap }),
            }).catch(() => null);
            if (awayXiPng) {
                const awayFile = `${awayTeam.code.toLowerCase()}_playing_xi.png`;
                await channel
                    .send({
                    embeds: [
                        new EmbedBuilder()
                            .setColor(awayTeam.colorHex)
                            .setTitle(`${awayTeam.emoji} ${awayTeam.name} — Post-Toss Playing XI (${session.firstBatTeam.id === awayTeam.id ? 'Batting First' : 'Bowling First'})`)
                            .setImage(`attachment://${awayFile}`),
                    ],
                    files: [new AttachmentBuilder(awayXiPng, { name: awayFile })],
                })
                    .catch(() => { });
            }
        }
        await sleep(Math.min(1600, overDelay + 400));
        await postLiveManagerConsole(channel, session);
        await sleep(overDelay);
        const runInteractiveInnings = async (inningsNum, targetRuns, inn1PlayedOvers = 20) => {
            const rt = createInningsRuntime(session, inningsNum, targetRuns);
            entry.liveBallsByBowlerId = rt.ballsByBowler;
            entry.lastBowlerId = rt.lastBowlerId;
            let lastOverMsg = null;
            const flushImpactAnnouncements = async () => {
                if (!rt.pendingImpactAnnouncements || rt.pendingImpactAnnouncements.length === 0)
                    return;
                const notes = rt.pendingImpactAnnouncements.splice(0, rt.pendingImpactAnnouncements.length);
                const subEmbed = new EmbedBuilder()
                    .setColor('#10B981')
                    .setTitle(`🔄 IMPACT PLAYER SUBSTITUTION | Innings ${inningsNum}`)
                    .setDescription(notes.join('\n'));
                await channel.send({ embeds: [subEmbed] }).catch(() => { });
            };
            await flushImpactAnnouncements();
            for (let over = 1; over <= ctrl.maxOversPerSide; over++) {
                if (isLiveMatchAborted(ctrl.matchRunId)) {
                    await channel
                        .send({
                        embeds: [
                            new EmbedBuilder()
                                .setColor('#EF4444')
                                .setTitle('🛑 LIVE MATCH BROADCAST STOPPED')
                                .setDescription('Match halted by Commissioner / Admin (`-stopmatch` / `-autopilot off`). Incomplete scorecards were not saved.'),
                        ],
                    })
                        .catch(() => { });
                    throw new Error('LIVE_MATCH_ABORTED');
                }
                if (rt.totalWickets >= 10)
                    break;
                if (rt.targetRuns !== null && rt.totalRuns >= rt.targetRuns)
                    break;
                const overCtx = prepareOverRuntime(rt, session, over);
                await flushImpactAnnouncements();
                entry.lastBowlerId = overCtx.bowler.id;
                const runsNeededAtStart = rt.targetRuns !== null ? rt.targetRuns - rt.totalRuns : 999;
                const isDeathThriller = inningsNum === 2 && over >= ctrl.maxOversPerSide - 1 && runsNeededAtStart > 0 && runsNeededAtStart <= 26;
                let thrillerMsg = null;
                while (overCtx.ballsInOver < 6) {
                    if (isLiveMatchAborted(ctrl.matchRunId)) {
                        await channel
                            .send({
                            embeds: [
                                new EmbedBuilder()
                                    .setColor('#EF4444')
                                    .setTitle('🛑 LIVE MATCH BROADCAST STOPPED')
                                    .setDescription('Match halted by Commissioner / Admin (`-stopmatch` / `-autopilot off`). Incomplete scorecards were not saved.'),
                            ],
                        })
                            .catch(() => { });
                        throw new Error('LIVE_MATCH_ABORTED');
                    }
                    if (rt.totalWickets >= 10)
                        break;
                    if (rt.targetRuns !== null && rt.totalRuns >= rt.targetRuns)
                        break;
                    const step = executeNextDelivery(rt, overCtx, session);
                    if (!step.extraContinue && step.drsCandidate) {
                        const ovLeft = ctrl.overridesByTeamId.get(step.drsCandidate.challengingTeamId)?.drsReviewsLeft ?? 0;
                        if (ovLeft > 0) {
                            const drsRes = await runInteractiveDrsWindow({
                                channel,
                                entry,
                                candidate: step.drsCandidate,
                                scoreText: `${rt.totalRuns}/${rt.totalWickets}`,
                                oversText: formatOversFromBalls(rt.legalBalls),
                                fieldPreset: overCtx.fieldPresetUsed,
                                autoDecideMs: drsWaitMs,
                            });
                            if (drsRes.challenged && drsRes.roll) {
                                applyDrsVerdictToDelivery(rt, overCtx, step, step.drsCandidate, drsRes.roll, session);
                            }
                        }
                    }
                    if (isDeathThriller && overCtx.overBalls.length > 0) {
                        const previewSnap = {
                            over,
                            runsInOver: overCtx.overRuns,
                            wicketsInOver: overCtx.overWickets,
                            scoreAfterOver: rt.totalRuns,
                            wicketsAfterOver: rt.totalWickets,
                            bowlerName: overCtx.bowler.name,
                            bowlerFigures: `${formatOversFromBalls(overCtx.bRow.balls)}-${overCtx.bRow.maidens}-${overCtx.bRow.runsConceded}-${overCtx.bRow.wickets}`,
                            strikerLine: `${step.ballEvent.strikerName}* ${step.ballEvent.strikerRunsAfter}(${step.ballEvent.strikerBallsAfter})`,
                            nonStrikerLine: `${step.ballEvent.nonStrikerName} ${step.ballEvent.nonStrikerRunsAfter}(${step.ballEvent.nonStrikerBallsAfter})`,
                            partnershipText: `${rt.partnershipRuns}(${rt.partnershipBalls})`,
                            ballStrip: overCtx.ballTokens.map((t) => `[${t}]`).join(' '),
                            fieldPresetUsed: overCtx.fieldPresetUsed,
                            bowlingLineUsed: overCtx.bowlingLineUsed,
                            tacticsSource: overCtx.tacticsSource,
                            isPowerplay: overCtx.isPowerplay,
                            ballAgeBadge: overCtx.ballAgeBadge,
                            tacticalSynergyNote: overCtx.tacticalSynergyNote,
                            balls: overCtx.overBalls,
                            highlights: overCtx.overHighlights,
                        };
                        const liveCard = buildOverLiveEmbed({
                            inningsNum,
                            battingTeamCode: rt.battingTeam.code,
                            snap: previewSnap,
                            ballsToShow: overCtx.overBalls,
                            battingTeamColor: rt.battingTeam.colorHex,
                            battingTeamEmoji: rt.battingTeam.emoji,
                            totalInningsLegalBalls: rt.legalBalls,
                            targetRuns: rt.targetRuns,
                            maxOversPerSide: ctrl.maxOversPerSide,
                            matchLabel: opts.matchLabel,
                            inProgress: overCtx.ballsInOver < 6 && rt.totalWickets < 10 && (rt.targetRuns === null || rt.totalRuns < rt.targetRuns),
                        });
                        if (!thrillerMsg)
                            thrillerMsg = await channel.send({ embeds: [liveCard] }).catch(() => null);
                        else
                            await thrillerMsg.edit({ embeds: [liveCard] }).catch(() => { });
                        await sleep(deathBallDelay);
                    }
                }
                await flushImpactAnnouncements();
                const snap = completeOverRuntime(rt, overCtx);
                const reelRes = await renderOverHighlightGif({
                    snap,
                    batTeam: rt.battingTeam,
                    bowlTeam: rt.bowlingTeam,
                    oversText: formatOversFromBalls(rt.legalBalls),
                });
                const gifBuf = reelRes?.buffer ?? null;
                const finalOverEmbed = buildOverLiveEmbed({
                    inningsNum,
                    battingTeamCode: rt.battingTeam.code,
                    snap,
                    ballsToShow: snap.balls,
                    battingTeamColor: rt.battingTeam.colorHex,
                    battingTeamEmoji: rt.battingTeam.emoji,
                    totalInningsLegalBalls: rt.legalBalls,
                    targetRuns: rt.targetRuns,
                    maxOversPerSide: ctrl.maxOversPerSide,
                    matchLabel: opts.matchLabel,
                    inProgress: false,
                });
                if (reelRes && reelRes.labels.length > 0) {
                    finalOverEmbed.setFooter({
                        text: `🎬 Over Reel (${reelRes.labels.length}): ${reelRes.labels.join(' • ')} | ${opts.matchLabel}`.slice(0, 200),
                    });
                }
                const quickRows = buildOverQuickActionRows(ctrl.matchRunId);
                if (lastOverMsg && 'edit' in lastOverMsg) {
                    await lastOverMsg.edit({ components: [] }).catch(() => { });
                }
                if (isDeathThriller && thrillerMsg) {
                    if (gifBuf) {
                        const gifAtt = new AttachmentBuilder(gifBuf, { name: `over_${inningsNum}_${over}.gif` });
                        finalOverEmbed.setImage(`attachment://over_${inningsNum}_${over}.gif`);
                        lastOverMsg = await channel.send({ embeds: [finalOverEmbed], files: [gifAtt], components: quickRows }).catch(() => null);
                        if (typeof thrillerMsg.delete === 'function') {
                            await thrillerMsg.delete().catch(() => { });
                        }
                    }
                    else if (typeof thrillerMsg.edit === 'function') {
                        await thrillerMsg.edit({ embeds: [finalOverEmbed], components: quickRows }).catch(() => { });
                        lastOverMsg = thrillerMsg;
                    }
                }
                else {
                    if (gifBuf) {
                        const gifAtt = new AttachmentBuilder(gifBuf, { name: `over_${inningsNum}_${over}.gif` });
                        finalOverEmbed.setImage(`attachment://over_${inningsNum}_${over}.gif`);
                        lastOverMsg = await channel.send({ embeds: [finalOverEmbed], files: [gifAtt], components: quickRows }).catch(() => null);
                    }
                    else {
                        lastOverMsg = await channel.send({ embeds: [finalOverEmbed], components: quickRows }).catch(() => null);
                    }
                    await sleep(overDelay);
                }
                const inningsStillActive = over < ctrl.maxOversPerSide &&
                    rt.totalWickets < 10 &&
                    (rt.targetRuns === null || rt.totalRuns < rt.targetRuns);
                if (!inningsStillActive)
                    break;
                // Rain & DLS dynamic check on damp/overcast weather
                const rainChance = ctrl.weather === 'LIGHT_DRIZZLE'
                    ? 0.25
                    : ctrl.weather === 'OVERCAST_SWING'
                        ? 0.08
                        : ctrl.weather === 'HUMID_DEW'
                            ? 0.04
                            : 0;
                if (!ctrl.rainTriggered && over >= 5 && over <= ctrl.maxOversPerSide - 4 && Math.random() < rainChance) {
                    ctrl.rainTriggered = true;
                    const cut = 2 + Math.floor(Math.random() * 3); // 2-4 overs lost
                    const reducedMax = Math.max(over + 3, Math.max(12, ctrl.maxOversPerSide - cut));
                    if (reducedMax < ctrl.maxOversPerSide) {
                        ctrl.maxOversPerSide = reducedMax;
                        let dlsLine = `Covers on! Match shortened to **${reducedMax} overs per side**.`;
                        if (inningsNum === 2 && rt.targetRuns !== null) {
                            const dls = computeDlsRevisedTarget({
                                inn1Runs: targetRuns - 1,
                                inn1OversPlayed: inn1PlayedOvers,
                                inn2CurrentRuns: rt.totalRuns,
                                inn2WicketsLost: rt.totalWickets,
                                inn2OversBowled: over,
                                revisedMaxOvers: reducedMax,
                            });
                            rt.targetRuns = dls.revisedTarget;
                            ctrl.dlsRevisedTarget = dls.revisedTarget;
                            dlsLine = `Covers off! Shortened to **${reducedMax} overs** • **DLS Par Now:** ${dls.parScoreAtMoment} • **Revised Target:** **${dls.revisedTarget} runs**!`;
                        }
                        const rainGif = await renderCricketEventGif({
                            kind: 'RAIN_DELAY',
                            battingCode: rt.battingTeam.code,
                            battingColor: rt.battingTeam.colorHex,
                            bowlingCode: rt.bowlingTeam.code,
                            bowlingColor: rt.bowlingTeam.colorHex,
                            scoreText: `${rt.totalRuns}/${rt.totalWickets}`,
                            oversText: formatOversFromBalls(rt.legalBalls),
                            batterName: 'RAIN',
                            bowlerName: 'DLS',
                            fieldPreset: overCtx.fieldPresetUsed,
                            tickerText: dlsLine,
                        }).catch(() => null);
                        const rainEmbed = new EmbedBuilder()
                            .setColor('#64748B')
                            .setTitle('🌧️ RAIN STOPPAGE & DLS INTERVENTION!')
                            .setDescription(dlsLine);
                        if (rainGif) {
                            const att = new AttachmentBuilder(rainGif, { name: 'rain_dls.gif' });
                            rainEmbed.setImage('attachment://rain_dls.gif');
                            await channel.send({ embeds: [rainEmbed], files: [att] }).catch(() => { });
                        }
                        else {
                            await channel.send({ embeds: [rainEmbed] }).catch(() => { });
                        }
                        await sleep(2000);
                    }
                }
                // Strategic Timeouts (Powerplay End, Death Prep, or Manual Coach Timeout)
                const manualReq = ctrl.timeoutRequestedByCode;
                ctrl.timeoutRequestedByCode = null;
                const ppEndOver = getPowerplayOversCount(ctrl.maxOversPerSide);
                const deathPrepOver = Math.max(ppEndOver + 4, ctrl.maxOversPerSide - 6);
                if (manualReq || over === ppEndOver || over === deathPrepOver) {
                    const isCaptainTimeout = Boolean(manualReq);
                    const effectiveWaitMs = isCaptainTimeout ? Math.max(timeoutWaitMs, 90_000) : timeoutWaitMs;
                    const title = manualReq
                        ? `COACH STRATEGIC TIMEOUT (${manualReq})`
                        : over === ppEndOver
                            ? 'STRATEGIC TIMEOUT — END OF POWERPLAY'
                            : 'STRATEGIC TIMEOUT — DEATH OVERS HUDDLE';
                    const scoreHeader = `${rt.battingTeam.code} **${rt.totalRuns}/${rt.totalWickets}** (${formatOversFromBalls(rt.legalBalls)}/${ctrl.maxOversPerSide} ov)`;
                    await runStrategicTimeoutPause({
                        channel,
                        entry,
                        reasonTitle: title,
                        subtitle: rt.targetRuns !== null
                            ? `${scoreHeader} • Need **${Math.max(0, rt.targetRuns - rt.totalRuns)}** off **${Math.max(1, ctrl.maxOversPerSide * 6 - rt.legalBalls)} balls**`
                            : scoreHeader,
                        waitMs: effectiveWaitMs,
                        requestedByTeamCode: manualReq || undefined,
                    });
                }
            }
            ctrl.timeoutRequestedByCode = null;
            if (lastOverMsg && 'edit' in lastOverMsg) {
                await lastOverMsg.edit({ components: [] }).catch(() => { });
            }
            session.activeInningsRuntime = null;
            return buildInningsResultFromRuntime(rt);
        };
        const innings1 = await runInteractiveInnings(1, null);
        const inn1OversPlayed = Math.max(1, Math.ceil(innings1.balls / 6));
        // Innings Break Intermission with interactive Tactical Huddle
        const top1Bat = [...innings1.battingCard]
            .sort((a, b) => b.runs - a.runs)
            .slice(0, 3)
            .map((b) => `**${b.name}** ${b.runs}${b.out ? '' : '*'} (${b.balls})`)
            .join(' • ');
        const top1Bowl = [...innings1.bowlingCard]
            .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
            .slice(0, 3)
            .map((bw) => `**${bw.name}** ${bw.wickets}/${bw.runsConceded}`)
            .join(' • ');
        const chaseTarget = innings1.runs + 1;
        await runStrategicTimeoutPause({
            channel,
            entry,
            reasonTitle: `INNINGS BREAK | ${innings1.battingTeamCode} ${innings1.runs}/${innings1.wickets} (${innings1.oversDisplay} ov)`,
            subtitle: `🏏 **Top Batters:** ${top1Bat || 'N/A'}\n` +
                `🎯 **Top Bowlers:** ${top1Bowl || 'N/A'}\n` +
                (innings1.impactSubUsed ? `🔄 **${innings1.impactSubUsed}**\n` : '') +
                `\n🎯 **TARGET FOR ${session.secondBatTeam.code}: ${chaseTarget} RUNS** *(in ${ctrl.maxOversPerSide} overs • Req RR **${(chaseTarget / ctrl.maxOversPerSide).toFixed(2)}**)*`,
            waitMs: inningsBreakWait,
        });
        const innings2 = await runInteractiveInnings(2, chaseTarget, inn1OversPlayed);
        const sim = finalizeMatchResult(session, innings1, innings2);
        if (sim.superOverNote) {
            const soEmbed = new EmbedBuilder()
                .setColor('#F59E0B')
                .setTitle('🔥 SCORES TIED — SUPER OVER CLIMAX!')
                .setDescription(sim.superOverNote);
            await channel.send({ embeds: [soEmbed] });
            await sleep(1800);
        }
        const { finalEmbed, resultThreadId } = await dispatchFullTimeCards({
            channel,
            matchLabel: opts.matchLabel,
            seasonName: opts.seasonName,
            matchNumber: opts.matchNumber,
            homeTeam,
            awayTeam,
            venue,
            sim,
        });
        return { finalEmbed, sim, resultThreadId };
    }
    finally {
        unregisterActiveLiveMatch(session.controlState.matchRunId);
    }
}
export async function resolveBroadcastStadiumChannel(opts) {
    const venueLow = opts.venue.toLowerCase();
    const venueTeam = await prisma.franchiseTeam
        .findFirst({
        where: { seasonId: opts.seasonId, stadiumChannelId: { not: null } },
        orderBy: { code: 'asc' },
    })
        .catch(() => null);
    let resolvedChannelId = null;
    if (opts.homeTeam.stadiumChannelId && opts.homeTeam.homeVenue.toLowerCase() === venueLow) {
        resolvedChannelId = opts.homeTeam.stadiumChannelId;
    }
    else {
        const allTeams = await prisma.franchiseTeam.findMany({
            where: { seasonId: opts.seasonId, stadiumChannelId: { not: null } },
            select: { homeVenue: true, stadiumChannelId: true },
        });
        const host = allTeams.find((t) => {
            const hv = t.homeVenue.toLowerCase();
            return hv === venueLow || venueLow.includes(hv.split(',')[0]) || hv.includes(venueLow.split(',')[0]);
        });
        resolvedChannelId = host?.stadiumChannelId || opts.homeTeam.stadiumChannelId || venueTeam?.stadiumChannelId || null;
    }
    if (!resolvedChannelId) {
        const cfg = await prisma.guildConfig
            .findUnique({ where: { guildId: opts.guildId }, select: { matchChannelId: true } })
            .catch(() => null);
        resolvedChannelId = cfg?.matchChannelId || opts.fallbackChannelId || null;
    }
    if (!resolvedChannelId)
        return { channel: null, channelId: null };
    const fetched = (await opts.client.channels.fetch(resolvedChannelId).catch(() => null));
    if (fetched && 'send' in fetched)
        return { channel: fetched, channelId: resolvedChannelId };
    if (opts.fallbackChannelId && opts.fallbackChannelId !== resolvedChannelId) {
        const fb = (await opts.client.channels.fetch(opts.fallbackChannelId).catch(() => null));
        if (fb && 'send' in fb)
            return { channel: fb, channelId: opts.fallbackChannelId };
    }
    return { channel: null, channelId: null };
}
export async function resolveActiveMatchday(seasonId) {
    const nextPending = await prisma.matchFixture.findFirst({
        where: { seasonId, status: { in: ['SCHEDULED', 'LIVE'] } },
        orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        select: { matchday: true },
    });
    if (nextPending?.matchday)
        return nextPending.matchday;
    const latest = await prisma.matchFixture.findFirst({
        where: { seasonId },
        orderBy: [{ matchday: 'desc' }, { matchNumber: 'desc' }],
        select: { matchday: true },
    });
    return latest?.matchday || 1;
}
const LIGHTWEIGHT_FIXTURE_SELECT = {
    id: true,
    guildId: true,
    matchNumber: true,
    matchday: true,
    stage: true,
    status: true,
    scheduledAt: true,
    playedAt: true,
    homeTeamId: true,
    awayTeamId: true,
    winnerTeamId: true,
    winMargin: true,
    homeRuns: true,
    homeWickets: true,
    awayRuns: true,
    awayWickets: true,
    venue: true,
    pitchType: true,
    homeTeam: {
        select: { id: true, code: true, name: true, emoji: true, logoUrl: true, stadiumChannelId: true },
    },
    awayTeam: {
        select: { id: true, code: true, name: true, emoji: true, logoUrl: true, stadiumChannelId: true },
    },
};
function compactStageTag(stage) {
    switch (stage) {
        case 'LEAGUE_G1':
            return 'G1';
        case 'LEAGUE_G2':
            return 'G2';
        case 'LEAGUE_CROSS':
            return 'CROSS';
        case 'QUALIFIER_1':
            return 'Q1';
        case 'ELIMINATOR_1':
            return 'E1';
        case 'ELIMINATOR_2':
            return 'E2';
        case 'ELIMINATOR_SF':
            return 'ESF';
        case 'QUALIFIER_2':
            return 'Q2';
        case 'FINAL':
            return 'FINAL';
        default:
            return stage;
    }
}
function splitMarkdownBlocks(blocks, maxLen = 3600) {
    const out = [];
    let buf = '';
    for (const blk of blocks) {
        if (!blk.trim())
            continue;
        const candidate = buf ? `${buf}\n\n${blk}` : blk;
        if (candidate.length > maxLen) {
            if (buf)
                out.push(buf);
            if (blk.length > maxLen) {
                let sub = '';
                for (const line of blk.split('\n')) {
                    if ((sub ? `${sub}\n${line}` : line).length > maxLen) {
                        if (sub)
                            out.push(sub);
                        sub = line;
                    }
                    else {
                        sub = sub ? `${sub}\n${line}` : line;
                    }
                }
                buf = sub;
            }
            else {
                buf = blk;
            }
        }
        else {
            buf = candidate;
        }
    }
    if (buf)
        out.push(buf);
    return out;
}
function serializeCalendarPayload(payload) {
    return JSON.stringify({
        embeds: payload.embeds.map((e) => {
            const d = e.toJSON();
            return {
                title: d.title || '',
                description: d.description || '',
                fields: (d.fields || []).map((f) => ({ n: f.name, v: f.value, i: Boolean(f.inline) })),
                color: d.color ?? 0,
            };
        }),
        components: (payload.components || []).map((r) => (r.components || []).map((c) => c.data?.custom_id || c.data?.label || '')),
    });
}
async function upsertCalendarMessageStack(calCh, botId, desiredPayloads) {
    const fetched = botId && calCh.messages?.fetch ? await calCh.messages.fetch({ limit: 35 }).catch(() => null) : null;
    const existingBotMsgs = fetched
        ? Array.from(fetched.values())
            .filter((m) => {
            if (m.author?.id !== botId)
                return false;
            const title = String(m.embeds?.[0]?.title || '').toLowerCase();
            // Never delete non-calendar messages when sharing a league Hub channel (trades, auction logs, etc.)
            if (title && (title.includes('trade') || title.includes('sold') || title.includes('unsold') || title.includes('icon'))) {
                return false;
            }
            return title.includes('calendar') || title.includes('fixtures') || title.includes('schedule') || title.includes('playoff') || !title;
        })
            .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
        : [];
    if (existingBotMsgs.length === desiredPayloads.length && desiredPayloads.length > 0) {
        for (let i = 0; i < desiredPayloads.length; i++) {
            const curMsg = existingBotMsgs[i];
            const nextPayload = desiredPayloads[i];
            const curSig = serializeCalendarPayload({
                embeds: (curMsg.embeds || []).map((e) => EmbedBuilder.from(e)),
                components: curMsg.components || [],
            });
            const nextSig = serializeCalendarPayload(nextPayload);
            if (curSig === nextSig)
                continue;
            if (curMsg.editable) {
                await curMsg
                    .edit({
                    content: '',
                    embeds: nextPayload.embeds,
                    components: nextPayload.components || [],
                })
                    .catch(() => { });
                await new Promise((r) => setTimeout(r, 220));
            }
        }
        return;
    }
    for (const old of existingBotMsgs) {
        await old.delete().catch(() => { });
    }
    for (const p of desiredPayloads) {
        await calCh
            .send({
            embeds: p.embeds,
            ...(p.components && p.components.length > 0 ? { components: p.components } : {}),
        })
            .catch(() => { });
        await new Promise((r) => setTimeout(r, 280));
    }
}
export async function publishSeasonCalendarToChannel(client, guildId, seasonId) {
    await ensureTournamentSchemaColumns();
    const [cfg, season, teams, fixtures] = await Promise.all([
        prisma.guildConfig.findUnique({ where: { guildId }, select: { calendarChannelId: true } }),
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.franchiseTeam.findMany({
            where: { seasonId },
            select: {
                id: true,
                code: true,
                emoji: true,
                leagueGroup: true,
                stadiumChannelId: true,
                homeVenue: true,
                won: true,
                lost: true,
                points: true,
                _count: { select: { roster: true } },
            },
            orderBy: [{ leagueGroup: 'asc' }, { code: 'asc' }],
        }),
        prisma.matchFixture.findMany({
            where: { seasonId },
            select: LIGHTWEIGHT_FIXTURE_SELECT,
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        }),
    ]);
    if (!season)
        return { ok: false };
    let calChannelId = season.calendarChannelId || cfg?.calendarChannelId || null;
    if (!calChannelId) {
        const guild = await client.guilds.fetch(guildId).catch(() => null);
        const matched = guild?.channels.cache.find((c) => c.isTextBased() && c.name.toLowerCase().replace(/[^a-z]/g, '').includes('calendar'));
        calChannelId = matched?.id || null;
    }
    if (!calChannelId)
        return { ok: false };
    const calCh = (await client.channels.fetch(calChannelId).catch(() => null));
    if (!calCh || !('send' in calCh))
        return { ok: false };
    const g1 = teams.filter((t) => t.leagueGroup === 'G1');
    const g2 = teams.filter((t) => t.leagueGroup === 'G2');
    const hasGroups = g1.length > 0 && g2.length > 0;
    const colA = hasGroups ? g1 : teams.slice(0, Math.ceil(teams.length / 2));
    const colB = hasGroups ? g2 : teams.slice(Math.ceil(teams.length / 2));
    const fmtStadiumRow = (t) => `${t.emoji} **${t.code}:** ${t.stadiumChannelId ? `<#${t.stadiumChannelId}>` : t.homeVenue.split(',')[0]}`;
    const playoffHour = season.dailyKickoffHourIst ?? 19;
    const playoffMin = season.dailyKickoffMinIst ?? 30;
    const sessions = parseDailySessionClocks(season.dailySessionTimesJson, playoffHour, playoffMin);
    const clockSample = buildDailySessionSlot(new Date(), 0, playoffHour, playoffMin);
    const clockUnix = Math.floor(clockSample.getTime() / 1000);
    const sessionTags = sessions.map((s) => `<t:${Math.floor(buildDailySessionSlot(new Date(), 0, s.hour, s.min).getTime() / 1000)}:t>`);
    const clockSlotStep = resolveLiveSlotGapMins(season.autoMatchMode, sessions.length);
    const cadenceLabel = sessions.length > 1
        ? `**${sessions.length} Matchdays/Day** (${sessionTags.join(' · ')}) · **Playoffs 1/Day** (<t:${clockUnix}:t>)`
        : `**1 Matchday/Day** · Daily <t:${clockUnix}:t>`;
    const autopilotLine = season.autoPilotEnabled
        ? `🟢 **ON (${cadenceLabel} · Strict +${clockSlotStep}m Slots)** · \`${season.autoMatchMode}\` (${(season.liveOverGapMs / 1000).toFixed(0)}s/ov)` +
            (season.autoNextMatchAt ? ` · Next Match <t:${Math.floor(season.autoNextMatchAt.getTime() / 1000)}:R>` : '')
        : `⚪ OFF *(/schedule autopilot or /schedule settime)*`;
    // Pre-Season cleanly formatted board when 0 fixtures exist yet
    if (fixtures.length === 0) {
        const readyCount = teams.filter((t) => t._count.roster >= 11).length;
        const preSeasonEmbed = new EmbedBuilder()
            .setColor('#38BDF8')
            .setTitle(`📅 ${season.name} — Official Season Calendar & Stadiums`)
            .setDescription(`### 🧭 Season Setup & Auto-Schedule Status\n` +
            `• **Franchises Ready (≥11 players):** **${readyCount}/${teams.length}** *(Auto-schedules 96 matches + Autopilot automatically once all franchises fill squads!)*\n` +
            `• **Format:** 2 Groups of 6 (\`2× Own Group + 1× Cross-Group\` = **16 Matches/Team**, **96 League Matches** → **6-Team Page Playoffs**)\n` +
            `• **Autopilot Engine:** ${autopilotLine}\n\n` +
            `> 💡 *Admins can run \`/schedule autoseason\` (\`-autoschedule\`) or \`/schedule generate\` anytime to lock dates & kickoff immediately.*`)
            .addFields({ name: '🏟️ Stadiums · Block A', value: colA.map(fmtStadiumRow).join('\n').slice(0, 1020) || 'Pending', inline: true }, { name: '🏟️ Stadiums · Block B', value: colB.map(fmtStadiumRow).join('\n').slice(0, 1020) || 'Pending', inline: true })
            .setFooter({ text: 'Dates auto-adjust to your local Discord timezone once generated' })
            .setTimestamp();
        await upsertCalendarMessageStack(calCh, client.user?.id, [{ embeds: [preSeasonEmbed] }]);
        return { ok: true, channelId: calChannelId };
    }
    const leagueFixtures = fixtures.filter((f) => isLeagueStage(f.stage));
    const playoffFixtures = fixtures.filter((f) => isPlayoffStage(f.stage));
    const completedCount = fixtures.filter((f) => f.status === 'COMPLETED').length;
    const firstScheduled = fixtures.find((f) => f.scheduledAt)?.scheduledAt || fixtures[0]?.playedAt || null;
    const lastLeagueScheduled = [...leagueFixtures].reverse().find((f) => f.scheduledAt)?.scheduledAt ||
        [...leagueFixtures].reverse()[0]?.playedAt ||
        null;
    const activeMd = await resolveActiveMatchday(seasonId);
    const tradeMdFixtures = season.tradeDeadlineMd > 0 ? leagueFixtures.filter((f) => f.matchday === season.tradeDeadlineMd) : [];
    const tradeDeadlineAt = tradeMdFixtures.find((f) => f.scheduledAt)?.scheduledAt || null;
    const tradeStatusTag = !season.tradesEnabled
        ? '🔒 **LOCKED**'
        : season.tradeDeadlineMd > 0 && activeMd >= season.tradeDeadlineMd && completedCount > 0
            ? '🔒 **DEADLINE PASSED**'
            : season.tradeDeadlineMd > 0
                ? `🪟 **OPEN** *(Closes at MD ${season.tradeDeadlineMd}${tradeDeadlineAt ? ` · <t:${Math.floor(tradeDeadlineAt.getTime() / 1000)}:d> <t:${Math.floor(tradeDeadlineAt.getTime() / 1000)}:t>` : ''})*`
                : '🪟 **OPEN**';
    const groupDesc = hasGroups
        ? `🔹 **Group 1:** ${g1.map((t) => `${t.emoji}**${t.code}**`).join(' · ')}\n` +
            `🔸 **Group 2:** ${g2.map((t) => `${t.emoji}**${t.code}**`).join(' · ')}\n`
        : '';
    const masterEmbed = new EmbedBuilder()
        .setColor('#38BDF8')
        .setTitle(`📅 ${season.name} — Official Season Hub & Stadiums`)
        .setDescription(groupDesc +
        `\n**Fairness & Format:** **16 Matches/Team** (**Equal 8 Home · 8 Away** · *12 Official Team Stadiums*)` +
        `\n**Progress:** **${completedCount}/${fixtures.length}** Played` +
        (firstScheduled ? ` · **First Match:** <t:${Math.floor(firstScheduled.getTime() / 1000)}:f>` : '') +
        (lastLeagueScheduled ? ` · **League Ends:** <t:${Math.floor(lastLeagueScheduled.getTime() / 1000)}:d>` : '') +
        `\n**Trade Window:** ${tradeStatusTag}` +
        `\n**Autopilot:** ${autopilotLine}` +
        `\n**Quick Tools:** \`-fixtures <md>\` · \`-fixtures mine\` · \`/schedule bracket\` · \`/standings\``)
        .addFields({
        name: hasGroups ? '🏟️ Group 1 Home Stadiums' : '🏟️ Home Stadiums (Part 1)',
        value: colA.map(fmtStadiumRow).join('\n').slice(0, 1020) || '—',
        inline: true,
    }, {
        name: hasGroups ? '🏟️ Group 2 Home Stadiums' : '🏟️ Home Stadiums (Part 2)',
        value: colB.map(fmtStadiumRow).join('\n').slice(0, 1020) || '—',
        inline: true,
    })
        .setFooter({ text: 'All kickoff dates adjust automatically to your local Discord timezone' })
        .setTimestamp();
    // Build BTFW-style Multi-Phase Season Roadmap (Card 2)
    const leagueMds = Array.from(new Set(leagueFixtures.map((f) => f.matchday))).sort((a, b) => a - b);
    const crossMds = new Set(leagueFixtures.filter((f) => f.stage === 'LEAGUE_CROSS').map((f) => f.matchday));
    const minCross = crossMds.size > 0 ? Math.min(...crossMds) : -1;
    const maxCross = crossMds.size > 0 ? Math.max(...crossMds) : -1;
    const formatMdOverviewRow = (md) => {
        const list = leagueFixtures.filter((f) => f.matchday === md);
        const done = list.filter((f) => f.status === 'COMPLETED').length;
        const firstNo = list[0]?.matchNumber ?? 0;
        const lastNo = list[list.length - 1]?.matchNumber ?? 0;
        const firstTs = list.find((f) => f.scheduledAt)?.scheduledAt;
        const icon = done === list.length && list.length > 0 ? '✅' : md === activeMd ? '🟢' : '🗓️';
        const stageTxt = list.some((f) => f.stage === 'LEAGUE_CROSS')
            ? 'Cross-Grp'
            : hasGroups
                ? 'G1 & G2'
                : 'League';
        let timeTxt = '`TBA`';
        if (done === list.length && list.length > 0) {
            const doneAt = list[list.length - 1]?.playedAt;
            timeTxt = doneAt ? `Completed · <t:${Math.floor(doneAt.getTime() / 1000)}:d>` : 'Completed';
        }
        else if (firstTs) {
            const ux = Math.floor(firstTs.getTime() / 1000);
            timeTxt = sessions.length > 1 ? `<t:${ux}:d> <t:${ux}:t> · <t:${ux}:R>` : `<t:${ux}:D> · <t:${ux}:R>`;
        }
        return `${icon} **MD ${String(md).padStart(2, '0')}** (${stageTxt} · #${firstNo}–#${lastNo}${done > 0 && done < list.length ? ` · ${done}/${list.length}` : ''}) — ${timeTxt}`;
    };
    const roadmapSections = [
        sessions.length > 1
            ? `**Daily League Windows:** ${sessionTags.join(' · ')}  ·  **Pacing:** **${sessions.length} Matchdays/Day** (*+${clockSlotStep}m/match*)  ·  **Playoffs:** **1 Round/Day** (<t:${clockUnix}:t>)`
            : `**Daily Kickoff Time:** <t:${clockUnix}:t> *(auto-adjusts to your timezone)*  ·  **Pacing:** **1 Matchday / Day** (*strict **+${clockSlotStep}m** slot per match*)`,
        '',
    ];
    if (hasGroups && minCross > 0) {
        const p1Mds = leagueMds.filter((md) => md < minCross);
        const p2Mds = leagueMds.filter((md) => md >= minCross && md <= maxCross);
        const p3Mds = leagueMds.filter((md) => md > maxCross);
        if (p1Mds.length > 0) {
            roadmapSections.push('### 🌅 Phase 1 · Intra-Group Rivalry Leg 1', ...p1Mds.map(formatMdOverviewRow));
        }
        if (p2Mds.length > 0) {
            roadmapSections.push('', '### ⚔️ Phase 2 · Cross-Group Clash & Trade Window');
            for (const md of p2Mds) {
                roadmapSections.push(formatMdOverviewRow(md));
                if (season.tradeDeadlineMd > 0 && md === season.tradeDeadlineMd) {
                    const tdAt = leagueFixtures.find((f) => f.matchday === md && f.scheduledAt)?.scheduledAt;
                    roadmapSections.push(`> 🔒 **Trade Window Auto-Locks** after **MD ${md}**${tdAt ? ` (<t:${Math.floor(tdAt.getTime() / 1000)}:D>)` : ''}`);
                }
            }
        }
        if (p3Mds.length > 0) {
            roadmapSections.push('', '### 🔥 Phase 3 · Intra-Group Return Leg 2', ...p3Mds.map(formatMdOverviewRow));
        }
    }
    else if (leagueMds.length > 0) {
        const split = Math.ceil(leagueMds.length / 2);
        roadmapSections.push('### 🌅 First Half', ...leagueMds.slice(0, split).map(formatMdOverviewRow));
        if (leagueMds.length > split) {
            roadmapSections.push('', '### 🔥 Second Half', ...leagueMds.slice(split).map(formatMdOverviewRow));
        }
    }
    roadmapSections.push('', '### 🏆 Phase 4 · 6-Team Page-Playoffs (4 Playoff Days)');
    if (playoffFixtures.length > 0) {
        for (const pf of playoffFixtures) {
            const done = pf.status === 'COMPLETED';
            const ts = pf.scheduledAt ? Math.floor(pf.scheduledAt.getTime() / 1000) : null;
            const line = done
                ? `✅ **${formatFixtureStageLabel(pf.stage)} (#${pf.matchNumber}):** ${pf.homeTeam.emoji}${pf.homeTeam.code} ${pf.homeRuns}/${pf.homeWickets} vs ${pf.awayTeam.emoji}${pf.awayTeam.code} ${pf.awayRuns}/${pf.awayWickets} (*${pf.winMargin}*)`
                : `🏆 **${formatFixtureStageLabel(pf.stage)} (#${pf.matchNumber}):** ${pf.homeTeam.emoji}**${pf.homeTeam.code}** vs ${pf.awayTeam.emoji}**${pf.awayTeam.code}**${ts ? ` — <t:${ts}:D> · <t:${ts}:R>` : ' · `TBA`'}`;
            roadmapSections.push(line);
        }
    }
    else if (lastLeagueScheduled) {
        const d17 = Math.floor(buildDailySessionSlot(lastLeagueScheduled, 1, playoffHour, playoffMin).getTime() / 1000);
        const d18 = Math.floor(buildDailySessionSlot(lastLeagueScheduled, 2, playoffHour, playoffMin).getTime() / 1000);
        const d19 = Math.floor(buildDailySessionSlot(lastLeagueScheduled, 3, playoffHour, playoffMin).getTime() / 1000);
        const d20 = Math.floor(buildDailySessionSlot(lastLeagueScheduled, 4, playoffHour, playoffMin).getTime() / 1000);
        roadmapSections.push(`👑 **Playoff Day 1 (Q1 · Elim 1 · Elim 2)** — <t:${d17}:d> <t:${d17}:t> · <t:${d17}:R>`, `🔥 **Playoff Day 2 (Eliminator SF)** — <t:${d18}:d> <t:${d18}:t> · <t:${d18}:R>`, `⚔️ **Playoff Day 3 (Qualifier 2)** — <t:${d19}:d> <t:${d19}:t> · <t:${d19}:R>`, `🏆 **Playoff Day 4 (Grand Final)** — <t:${d20}:d> <t:${d20}:t> · <t:${d20}:R>`);
    }
    else {
        roadmapSections.push(`👑 **Qualifier 1** (G1 #1 vs G2 #1) → Winner to Final`, `🥊 **Eliminator 1** (G1 #2 vs G2 #3) & **Eliminator 2** (G2 #2 vs G1 #3)`, `🔥 **Eliminator SF** → **Qualifier 2** → **Grand Final**`);
    }
    const roadmapEmbed = new EmbedBuilder()
        .setColor('#0EA5E9')
        .setTitle(`🗓️ ${season.name} — Multi-Phase Tournament Calendar`)
        .setDescription(roadmapSections.join('\n').slice(0, 3950))
        .setFooter({ text: 'Phase-by-phase breakdown below • Completed matches auto-archive into Stadium threads' });
    const desiredPayloads = [
        { embeds: [masterEmbed] },
        { embeds: [roadmapEmbed] },
    ];
    // Build detailed Phase Fixture Cards (Cards 3..N)
    const formatDetailedMatchLine = (f) => {
        const stLink = f.homeTeam.stadiumChannelId ? `<#${f.homeTeam.stadiumChannelId}>` : f.venue.split(',')[0];
        if (f.status === 'COMPLETED') {
            return `• ✅ **#${f.matchNumber}** [${compactStageTag(f.stage)}] **${f.homeTeam.code}** ${f.homeRuns}/${f.homeWickets} v **${f.awayTeam.code}** ${f.awayRuns}/${f.awayWickets} — *${f.winMargin}*`;
        }
        const tsTxt = f.scheduledAt ? ` · <t:${Math.floor(f.scheduledAt.getTime() / 1000)}:t>` : '';
        return `• **#${f.matchNumber}** [${compactStageTag(f.stage)}] ${f.homeTeam.emoji}**${f.homeTeam.code}** v ${f.awayTeam.emoji}**${f.awayTeam.code}** · ${stLink}${tsTxt}`;
    };
    const appendPhaseFixtureCards = (phaseTitle, color, mds, sourceList) => {
        if (mds.length === 0)
            return;
        const mdBlocks = mds
            .map((md) => {
            const list = sourceList.filter((f) => f.matchday === md);
            if (list.length === 0)
                return '';
            const mdTs = list.find((f) => f.scheduledAt)?.scheduledAt;
            const done = list.filter((f) => f.status === 'COMPLETED').length;
            const hdrTs = mdTs ? ` · <t:${Math.floor(mdTs.getTime() / 1000)}:D> (1st Match <t:${Math.floor(mdTs.getTime() / 1000)}:t>)` : '';
            const hdrIcon = done === list.length ? '✅' : md === activeMd ? '🟢' : '📅';
            return [`${hdrIcon} **Matchday ${String(md).padStart(2, '0')}**${hdrTs}`, ...list.map(formatDetailedMatchLine)].join('\n');
        })
            .filter(Boolean);
        const chunks = splitMarkdownBlocks(mdBlocks, 3600);
        chunks.forEach((chunk, idx) => {
            const partLabel = chunks.length > 1 ? ` (${idx + 1}/${chunks.length})` : '';
            desiredPayloads.push({
                embeds: [
                    new EmbedBuilder()
                        .setColor(color)
                        .setTitle(`${phaseTitle}${partLabel}`)
                        .setDescription(chunk),
                ],
            });
        });
    };
    if (hasGroups && minCross > 0) {
        appendPhaseFixtureCards('🌅 Phase 1 Fixtures — Intra-Group Leg 1', '#2563EB', leagueMds.filter((md) => md < minCross), leagueFixtures);
        appendPhaseFixtureCards('⚔️ Phase 2 Fixtures — Cross-Group Rivalry', '#7C3AED', leagueMds.filter((md) => md >= minCross && md <= maxCross), leagueFixtures);
        appendPhaseFixtureCards('🔥 Phase 3 Fixtures — Return Leg 2', '#EA580C', leagueMds.filter((md) => md > maxCross), leagueFixtures);
    }
    else {
        const half = Math.ceil(leagueMds.length / 2);
        appendPhaseFixtureCards('🌅 First Half Fixtures', '#2563EB', leagueMds.slice(0, half), leagueFixtures);
        if (leagueMds.length > half) {
            appendPhaseFixtureCards('🔥 Second Half Fixtures', '#EA580C', leagueMds.slice(half), leagueFixtures);
        }
    }
    if (playoffFixtures.length > 0) {
        const poMds = Array.from(new Set(playoffFixtures.map((f) => f.matchday))).sort((a, b) => a - b);
        appendPhaseFixtureCards('🏆 Phase 4 — 6-Team Page-Playoff Fixtures', '#A855F7', poMds, playoffFixtures);
    }
    // Bottom Interactive Control Spotlight Card
    const mdNumbers = Array.from(new Set(fixtures.map((f) => f.matchday))).sort((a, b) => a - b);
    const mdFixtures = fixtures.filter((f) => f.matchday === activeMd);
    const mdLines = mdFixtures.map((f) => {
        const stTag = f.homeTeam.stadiumChannelId ? `<#${f.homeTeam.stadiumChannelId}>` : f.venue.split(',')[0];
        if (f.status === 'COMPLETED') {
            return `✅ **#${f.matchNumber}** [${formatFixtureStageLabel(f.stage)}] ${f.homeTeam.code} ${f.homeRuns}/${f.homeWickets} vs ${f.awayTeam.code} ${f.awayRuns}/${f.awayWickets} (*${f.winMargin}*) • 🏟️ ${stTag}`;
        }
        const ts = f.scheduledAt ? Math.floor(f.scheduledAt.getTime() / 1000) : null;
        const timeNote = ts ? ` · <t:${ts}:t> (<t:${ts}:R>)` : '';
        return `**#${f.matchNumber}** [${formatFixtureStageLabel(f.stage)}] ${f.homeTeam.emoji}**${f.homeTeam.code}** vs ${f.awayTeam.emoji}**${f.awayTeam.code}** • 🏟️ ${stTag}${timeNote}`;
    });
    const activeEmbed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle(`🟢 Matchday ${activeMd} Spotlight — ${season.name}`)
        .setDescription(mdLines.join('\n').slice(0, 4000) || '*All fixtures completed!*')
        .setFooter({ text: 'Use buttons below to browse any Matchday, your team schedule, or the Playoff Bracket!' });
    const navRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`schedbtn:md:${seasonId}:${Math.max(1, activeMd - 1)}`)
        .setLabel('◀ Prev MD')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(activeMd <= 1), new ButtonBuilder()
        .setCustomId(`schedbtn:md:${seasonId}:${activeMd + 1}`)
        .setLabel('Next MD ▶')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(mdNumbers.length === 0 || activeMd >= mdNumbers[mdNumbers.length - 1]), new ButtonBuilder()
        .setCustomId(`schedbtn:mine:${seasonId}`)
        .setLabel('My Team Schedule')
        .setEmoji('📍')
        .setStyle(ButtonStyle.Primary), new ButtonBuilder()
        .setCustomId(`schedbtn:bracket:${seasonId}`)
        .setLabel('Playoff Bracket')
        .setEmoji('🏆')
        .setStyle(ButtonStyle.Success));
    desiredPayloads.push({ embeds: [activeEmbed], components: [navRow] });
    await upsertCalendarMessageStack(calCh, client.user?.id, desiredPayloads);
    return { ok: true, channelId: calChannelId };
}
export async function autoScheduleEverythingForSeason(opts) {
    await ensureTournamentSchemaColumns();
    const season = opts.seasonId
        ? await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } })
        : await prisma.leagueSeason.findFirst({
            where: { guildId: opts.guildId, status: { not: 'COMPLETED' } },
            orderBy: { seasonNumber: 'desc' },
        });
    if (!season) {
        return {
            success: false,
            action: 'SKIPPED',
            matchCount: 0,
            autoLineupsConfigured: 0,
            firstKickoffAt: null,
            message: '❌ No active season found.',
        };
    }
    let hourIst = opts.kickoffHourIst ?? season.dailyKickoffHourIst ?? 19;
    let minIst = opts.kickoffMinIst ?? season.dailyKickoffMinIst ?? 30;
    // Stagger default kickoff time for secondary leagues (SA20, BBL, PSL...) so daily matchdays don't collide at 19:30 IST
    if (opts.kickoffHourIst === undefined && (season.leagueCode || 'IPL') !== 'IPL') {
        const otherActiveCount = await prisma.leagueSeason.count({
            where: { guildId: opts.guildId, id: { not: season.id }, status: { not: 'COMPLETED' } },
        });
        if (otherActiveCount > 0) {
            const totalMins = (hourIst * 60 + minIst + otherActiveCount * 90) % (24 * 60);
            hourIst = Math.floor(totalMins / 60);
            minIst = totalMins % 60;
        }
    }
    const dayIntervalMins = Math.max(60, Math.round(opts.intervalMins ?? 1440));
    let firstStartAt;
    if (opts.startInMins !== undefined) {
        const mins = Math.max(0, Math.min(1440, opts.startInMins));
        firstStartAt = new Date(Date.now() + (mins === 0 ? 15_000 : mins * 60_000));
    }
    else if (opts.startDate) {
        firstStartAt = resolveIstDateKickoff(opts.startDate, hourIst, minIst) || computeNextEveningKickoff(hourIst, minIst);
    }
    else {
        firstStartAt = computeNextEveningKickoff(hourIst, minIst);
    }
    const targetMode = opts.mode ?? (season.autoMatchMode === 'FAST' ? 'FAST' : 'LIVE');
    const targetAutopilot = opts.enableAutopilot ?? false;
    const [existingCount, completedCount, teams] = await Promise.all([
        prisma.matchFixture.count({ where: { seasonId: season.id } }),
        prisma.matchFixture.count({ where: { seasonId: season.id, status: 'COMPLETED' } }),
        prisma.franchiseTeam.findMany({
            where: { seasonId: season.id },
            include: { _count: { select: { roster: true } } },
            orderBy: { code: 'asc' },
        }),
    ]);
    let action = 'RESCHEDULED';
    let totalMatches = existingCount;
    let genBanner = '';
    if (existingCount === 0 || ((opts.forceRegenerateUnplayed || opts.reshuffleGroups) && completedCount === 0)) {
        const gen = await generateSeasonSchedule(season.id, opts.guildId, opts.format || 'GROUP_IPL', {
            reshuffleGroups: Boolean(opts.reshuffleGroups),
            intervalMins: dayIntervalMins,
            startAt: firstStartAt,
        });
        if (!gen.success) {
            return {
                success: false,
                action: 'SKIPPED',
                matchCount: existingCount,
                autoLineupsConfigured: 0,
                firstKickoffAt: null,
                message: gen.message,
            };
        }
        action = 'GENERATED';
        totalMatches = gen.matchCount;
        genBanner = gen.message;
    }
    else {
        const slotGapMins = targetMode === 'FAST' ? SEQ_FAST_MATCH_SLOT_MINS : SEQ_LIVE_MATCH_SLOT_MINS;
        const updatedPending = await cascadePendingFixtureTimestamps(season.id, firstStartAt, slotGapMins);
        totalMatches = updatedPending || existingCount;
    }
    // Ensure every franchise with enough players has a default 11-player XI ready (without touching saved XIs)
    let autoLineupsConfigured = 0;
    for (const t of teams) {
        if (t._count.roster >= 11 && parseJsonIdList(t.playingXiJson).length < 11) {
            const configured = await autoConfigurePlayingXi(t.id, { bypassLock: true }).catch(() => null);
            if (configured)
                autoLineupsConfigured++;
        }
    }
    const firstPending = await prisma.matchFixture.findFirst({
        where: { seasonId: season.id, status: 'SCHEDULED' },
        select: { matchday: true, scheduledAt: true },
        orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
    });
    const nextKickoffAt = firstPending?.scheduledAt || firstStartAt;
    await prisma.leagueSeason.update({
        where: { id: season.id },
        data: {
            retentionLocked: true,
            status: season.status === 'PLAYOFFS' || season.status === 'COMPLETED' ? season.status : 'SEASON',
            autoPilotEnabled: targetAutopilot,
            autoMatchIntervalMins: dayIntervalMins,
            dailyKickoffHourIst: hourIst,
            dailyKickoffMinIst: minIst,
            autoMatchMode: targetMode,
            autoNextMatchAt: targetAutopilot ? nextKickoffAt : null,
            autoPrePingedFixtureId: null,
        },
    });
    const cal = await publishSeasonCalendarToChannel(opts.client, opts.guildId, season.id).catch(() => ({
        ok: false,
        channelId: undefined,
    }));
    if (opts.announceInChannel) {
        const [cfg, updatedTeams] = await Promise.all([
            prisma.guildConfig.findUnique({ where: { guildId: opts.guildId }, select: { announcementChannelId: true } }),
            prisma.franchiseTeam.findMany({
                where: { seasonId: season.id },
                select: { code: true, emoji: true, leagueGroup: true },
                orderBy: [{ leagueGroup: 'asc' }, { code: 'asc' }],
            }),
        ]);
        const annCh = cfg?.announcementChannelId
            ? await opts.client.channels.fetch(cfg.announcementChannelId).catch(() => null)
            : null;
        if (annCh && 'send' in annCh) {
            const g1 = updatedTeams.filter((t) => t.leagueGroup === 'G1').map((t) => `${t.emoji}**${t.code}**`).join(' · ');
            const g2 = updatedTeams.filter((t) => t.leagueGroup === 'G2').map((t) => `${t.emoji}**${t.code}**`).join(' · ');
            const unix = Math.floor(nextKickoffAt.getTime() / 1000);
            await annCh
                .send({
                embeds: [
                    new EmbedBuilder()
                        .setColor('#22C55E')
                        .setTitle(`📅 ${season.name} — FULL DAILY MATCHDAY CALENDAR PUBLISHED!`)
                        .setDescription(`${opts.reasonLabel ? `*${opts.reasonLabel}*\n\n` : ''}` +
                        (g1 && g2 ? `🔹 **Group 1:** ${g1}\n🔸 **Group 2:** ${g2}\n\n` : '') +
                        `• **Schedule:** **1 Matchday / Day** (**${totalMatches}** total matches · **${targetMode}** sequential one after another)\n` +
                        `• **MD ${firstPending?.matchday ?? 1} Kickoff:** <t:${unix}:f> (<t:${unix}:R>)\n` +
                        `• **Daily Auto-Matchday:** ${targetAutopilot ? `🟢 **ON** (Daily at <t:${unix}:t>)` : '⚪ **OFF**'}\n` +
                        (cal.channelId ? `• **Official Calendar:** <#${cal.channelId}> *(Browse all 16 Matchdays, Trade Deadline & Stadium links!)*\n` : '') +
                        `\n💡 Managers: set your Playing XI (\`/lineup builder\`) & Bat/Bowl-First Impact Plan (\`/tactics\`) before daily kickoff!`)
                        .setTimestamp(),
                ],
            })
                .catch(() => { });
        }
    }
    const nextUnix = Math.floor(nextKickoffAt.getTime() / 1000);
    return {
        success: true,
        action,
        matchCount: totalMatches,
        autoLineupsConfigured,
        firstKickoffAt: nextKickoffAt,
        calendarChannelId: cal.channelId || null,
        message: (genBanner ? `${genBanner}\n\n` : `✅ Updated Daily Matchday calendar (**1 Matchday / Day**, **${totalMatches}** upcoming matches)!\n`) +
            `• **Daily Kickoff Time:** <t:${nextUnix}:t> (\`${String(hourIst).padStart(2, '0')}:${String(minIst).padStart(2, '0')} IST\`) — **One After Another**\n` +
            `• **Daily Autopilot:** ${targetAutopilot ? `🟢 ON (**${targetMode}** · Next MD <t:${nextUnix}:R>)` : '⚪ OFF'}\n` +
            `• **Next Matchday (MD ${firstPending?.matchday ?? 1}):** <t:${nextUnix}:f> (<t:${nextUnix}:R>)\n` +
            (autoLineupsConfigured > 0
                ? `• **Auto-Prepared XIs:** Auto-configured balanced Starting XI for **${autoLineupsConfigured}** team(s) missing one.\n`
                : '') +
            (cal.channelId ? `• **Official Calendar:** Synced full Multi-Phase Schedule to <#${cal.channelId}>!` : ''),
    };
}
async function purgeBotChannelMatchFeeds(ch, botId, opts) {
    let deletedMessages = 0;
    let deletedThreads = 0;
    if (!ch || !botId)
        return { deletedMessages, deletedThreads };
    if (!opts?.onlyMatchAnnouncements && ch.threads) {
        const active = await ch.threads.fetchActive().catch(() => null);
        const archived = await ch.threads.fetchArchived({ type: 'public', limit: 50 }).catch(() => null);
        const threadMap = new Map();
        for (const th of active?.threads?.values() || [])
            threadMap.set(th.id, th);
        for (const th of archived?.threads?.values() || [])
            threadMap.set(th.id, th);
        for (const th of threadMap.values()) {
            if (th.ownerId === botId || (typeof th.name === 'string' && th.name.startsWith('📊'))) {
                const ok = await th.delete('CricVerse match info reset').then(() => true).catch(() => false);
                if (ok)
                    deletedThreads++;
            }
        }
    }
    if (!ch.messages?.fetch)
        return { deletedMessages, deletedThreads };
    const isMatchAnnouncementMsg = (m) => {
        const txt = String(m.content || '').toUpperCase();
        const titles = (m.embeds || []).map((e) => String(e?.title || '').toUpperCase()).join(' ');
        const combined = `${txt} ${titles}`;
        return [
            'FULL SCHEDULE LOCKED',
            'MATCHDAY DIGEST',
            'PLAYER OF THE MATCHDAY',
            '6-TEAM PLAYOFFS',
            'TRADE DEADLINE REACHED',
            'CHAMPIONS!',
            'LIVE MATCH BROADCAST',
            'MATCHDAY LIVE',
            'AUTOPILOT',
        ].some((kw) => combined.includes(kw));
    };
    let beforeId;
    for (let pass = 0; pass < 3; pass++) {
        const batch = await ch.messages.fetch({ limit: 100, ...(beforeId ? { before: beforeId } : {}) }).catch(() => null);
        if (!batch || batch.size === 0)
            break;
        const allFetched = Array.from(batch.values());
        beforeId = allFetched[allFetched.length - 1]?.id;
        const toRemove = allFetched.filter((m) => {
            if (m.author?.id !== botId)
                return false;
            if (opts?.onlyMatchAnnouncements)
                return isMatchAnnouncementMsg(m);
            return true;
        });
        if (toRemove.length === 0) {
            if (batch.size < 100)
                break;
            continue;
        }
        const cutoffMs = Date.now() - 13.5 * 24 * 60 * 60_000;
        const recent = toRemove.filter((m) => m.createdTimestamp > cutoffMs);
        const older = toRemove.filter((m) => m.createdTimestamp <= cutoffMs);
        if (recent.length >= 2 && typeof ch.bulkDelete === 'function') {
            const res = await ch.bulkDelete(recent, true).catch(() => null);
            if (res) {
                deletedMessages += res.size;
            }
            else {
                for (const m of recent) {
                    const ok = await m.delete().then(() => true).catch(() => false);
                    if (ok)
                        deletedMessages++;
                }
            }
        }
        else {
            for (const m of recent) {
                const ok = await m.delete().then(() => true).catch(() => false);
                if (ok)
                    deletedMessages++;
            }
        }
        for (const m of older) {
            const ok = await m.delete().then(() => true).catch(() => false);
            if (ok)
                deletedMessages++;
            await new Promise((r) => setTimeout(r, 150));
        }
        if (batch.size < 100)
            break;
    }
    return { deletedMessages, deletedThreads };
}
/**
 * Deletes all match results, scorecards, stadium threads, standings, announcements match digests,
 * player season stats, form/fatigue changes, fantasy points, and prediction records for the season,
 * while 100% preserving squads, purses, retentions, Icon Legends, trades, co-managers, XIs & tactics.
 */
export async function wipeMatchesInfoFromServer(opts) {
    await ensureTournamentSchemaColumns();
    requestStopAllActiveMatches();
    const season = opts.seasonId
        ? await prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } })
        : await prisma.leagueSeason.findFirst({
            where: { guildId: opts.guildId, status: { not: 'COMPLETED' } },
            orderBy: { seasonNumber: 'desc' },
        });
    if (!season) {
        return {
            success: false,
            clearedFixtures: 0,
            deletedMessages: 0,
            deletedThreads: 0,
            refundedPredictions: 0,
            channelsCleaned: 0,
            message: '❌ No active season found to reset.',
        };
    }
    const [cfg, teams, pendingPreds, allFixturesCount] = await Promise.all([
        prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } }),
        prisma.franchiseTeam.findMany({
            where: { seasonId: season.id },
            select: { id: true, stadiumChannelId: true, _count: { select: { roster: true } } },
        }),
        prisma.matchPrediction.findMany({
            where: { seasonId: season.id, status: 'PENDING' },
            select: { guildId: true, userId: true, stake: true },
        }),
        prisma.matchFixture.count({ where: { seasonId: season.id } }),
    ]);
    // Refund any pending bets cleanly
    const refundByUser = new Map();
    for (const p of pendingPreds) {
        const key = `${p.guildId}:${p.userId}`;
        refundByUser.set(key, (refundByUser.get(key) ?? 0n) + p.stake);
    }
    for (const [key, amount] of refundByUser.entries()) {
        const [gId, uId] = key.split(':');
        await prisma.predictionWallet
            .updateMany({ where: { guildId: gId, userId: uId }, data: { balance: { increment: amount } } })
            .catch(() => { });
    }
    await prisma.$transaction([
        prisma.seasonPlayerStat.deleteMany({ where: { seasonId: season.id } }),
        prisma.matchPrediction.deleteMany({ where: { seasonId: season.id } }),
        prisma.fantasyEntry.updateMany({
            where: { seasonId: season.id },
            data: { totalPoints: 0, breakdownJson: '{}' },
        }),
        prisma.franchiseTeam.updateMany({
            where: { seasonId: season.id },
            data: {
                played: 0,
                won: 0,
                lost: 0,
                tied: 0,
                noResult: 0,
                points: 0,
                runsScored: 0,
                ballsFaced: 0,
                runsConceded: 0,
                ballsBowled: 0,
                formJson: '[]',
            },
        }),
        prisma.teamRosterPlayer.updateMany({
            where: { seasonId: season.id },
            data: { formTier: 3, formScore: 0, fatigueLoad: 0, recentFormJson: '[]' },
        }),
    ]);
    let clearedFixtures = allFixturesCount;
    if (opts.clearSchedule) {
        await prisma.matchFixture.deleteMany({ where: { seasonId: season.id } });
    }
    else if (allFixturesCount > 0) {
        await prisma.matchFixture.deleteMany({
            where: { seasonId: season.id, stage: { in: Array.from(PLAYOFF_STAGE_SET) } },
        });
        await prisma.matchFixture.updateMany({
            where: { seasonId: season.id },
            data: {
                status: 'SCHEDULED',
                tossWinnerId: null,
                tossDecision: null,
                winnerTeamId: null,
                winMargin: null,
                potmPlayerId: null,
                homeRuns: null,
                homeWickets: null,
                homeOvers: null,
                awayRuns: null,
                awayWickets: null,
                awayOvers: null,
                scorecardJson: null,
                messageId: null,
                playedAt: null,
            },
        });
        const calmInterval = Math.max(1440, season.autoMatchIntervalMins || 1440);
        await cascadePendingFixtureTimestamps(season.id, computeNextEveningKickoff(season.dailyKickoffHourIst ?? 19, season.dailyKickoffMinIst ?? 30), 24);
        clearedFixtures = await prisma.matchFixture.count({ where: { seasonId: season.id } });
    }
    const allReady = teams.length >= 4 && teams.every((t) => t._count.roster >= 11);
    await prisma.leagueSeason.update({
        where: { id: season.id },
        data: {
            autoPilotEnabled: false,
            autoNextMatchAt: null,
            autoPrePingedFixtureId: null,
            autoMatchIntervalMins: 1440,
            tradesEnabled: true,
            status: allReady ? 'SEASON' : season.status === 'COMPLETED' || season.status === 'PLAYOFFS' ? 'SEASON' : season.status,
        },
    });
    let deletedMessages = 0;
    let deletedThreads = 0;
    let channelsCleaned = 0;
    const botId = opts.client.user?.id || '';
    const guild = await opts.client.guilds.fetch(opts.guildId).catch(() => null);
    if (guild && botId) {
        await guild.channels.fetch().catch(() => null);
        const fullWipeChannelIds = new Set();
        for (const t of teams) {
            if (t.stadiumChannelId)
                fullWipeChannelIds.add(t.stadiumChannelId);
        }
        if (cfg?.matchChannelId)
            fullWipeChannelIds.add(cfg.matchChannelId);
        if (cfg?.standingsChannelId)
            fullWipeChannelIds.add(cfg.standingsChannelId);
        for (const ch of guild.channels.cache.values()) {
            if (!ch.isTextBased())
                continue;
            const slug = ch.name.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '');
            const parentName = ch.parent?.name?.toLowerCase() || '';
            if (parentName.includes('ipl stadiums') ||
                slug.endsWith('-stadium') ||
                ['match-arena', 'fixtures-and-results', 'results', 'match-results', 'points-table-and-caps', 'points-table'].includes(slug)) {
                fullWipeChannelIds.add(ch.id);
            }
        }
        for (const chId of fullWipeChannelIds) {
            const ch = guild.channels.cache.get(chId);
            if (!ch)
                continue;
            const r = await purgeBotChannelMatchFeeds(ch, botId, { onlyMatchAnnouncements: false });
            deletedMessages += r.deletedMessages;
            deletedThreads += r.deletedThreads;
            channelsCleaned++;
        }
        const annCh = (cfg?.announcementChannelId ? guild.channels.cache.get(cfg.announcementChannelId) : null) ||
            guild.channels.cache.find((c) => c.isTextBased() && c.name.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '') === 'announcements');
        if (annCh) {
            const r = await purgeBotChannelMatchFeeds(annCh, botId, { onlyMatchAnnouncements: true });
            deletedMessages += r.deletedMessages;
            channelsCleaned++;
        }
    }
    await publishSeasonCalendarToChannel(opts.client, opts.guildId, season.id).catch(() => { });
    return {
        success: true,
        clearedFixtures,
        deletedMessages,
        deletedThreads,
        refundedPredictions: pendingPreds.length,
        channelsCleaned,
        message: `🧹 **Matches Info Deleted Cleanly From Server!**\n` +
            `• **Discord Cleanup:** Removed **${deletedMessages}** match message(s) & **${deletedThreads}** scorecard thread(s) across **${channelsCleaned}** channel(s) *(Stadiums, #fixtures-and-results, #points-table-and-caps, #match-arena, #announcements digests)*.\n` +
            `• **Stats & Standings:** Reset all team W-L/NRR (` + '`0-0`' + `), player season stats, 5-arrow form/fatigue (` + '`Steady 0`' + `), fantasy scores & refunded **${pendingPreds.length}** pending bet(s).\n` +
            `• **Preserved 100%:** All squads, purses, retentions, Icon Legends, trades, co-managers, XIs & War Room tactics kept intact!\n` +
            `• **Schedule & Autopilot:** **Autopilot = ⚪ OFF** • ` +
            (opts.clearSchedule
                ? `All **${clearedFixtures}** fixtures cleared from \`#calendar\`.`
                : `Reset **${clearedFixtures}** league fixtures to unplayed (**0/${clearedFixtures}**, starting **19:30 IST** / **4h** gap) in \`#calendar\`.`),
    };
}
export async function maybeAutoScheduleReadySeasonOnBoot(client, guildId, seasonId) {
    await ensureTournamentSchemaColumns();
    const [season, fixturesCount, completedCount, auctionState, teams] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.matchFixture.count({ where: { seasonId } }),
        prisma.matchFixture.count({ where: { seasonId, status: 'COMPLETED' } }),
        prisma.auctionState.findUnique({ where: { seasonId }, select: { status: true } }),
        prisma.franchiseTeam.findMany({
            where: { seasonId },
            select: { id: true, played: true, _count: { select: { roster: true } } },
        }),
    ]);
    if (!season || season.status === 'COMPLETED')
        return false;
    const liveAuctionActive = ['ACTIVE', 'PAUSED', 'RTM_WINDOW'].includes(auctionState?.status || '');
    const allSquadsReady = teams.length >= 4 && teams.every((t) => t._count.roster >= 11);
    const hourIst = season.dailyKickoffHourIst ?? 19;
    const minIst = season.dailyKickoffMinIst ?? 30;
    const md1Start = computeNextEveningKickoff(hourIst, minIst, 60, 0);
    // Case 0: One-time cleanup + balanced 8H/8A 1-Matchday-Per-Day re-alignment on upgrade to scheduleVersion 6
    if (recentlyHaltedRapidSeasonIds.has(seasonId)) {
        recentlyHaltedRapidSeasonIds.delete(seasonId);
        const hasMatchArtifacts = fixturesCount > 0 || completedCount > 0 || teams.some((t) => t.played > 0) || season.status === 'PLAYOFFS';
        if (hasMatchArtifacts) {
            await wipeMatchesInfoFromServer({
                client,
                guildId,
                seasonId,
                clearSchedule: completedCount === 0,
            });
            if (completedCount === 0 && allSquadsReady && !liveAuctionActive) {
                await autoScheduleEverythingForSeason({
                    client,
                    guildId,
                    seasonId,
                    format: 'GROUP_IPL',
                    kickoffHourIst: hourIst,
                    kickoffMinIst: minIst,
                    intervalMins: 1440,
                    mode: season.autoMatchMode === 'FAST' ? 'FAST' : 'LIVE',
                    enableAutopilot: true,
                    announceInChannel: false,
                });
            }
            else if (allSquadsReady && !liveAuctionActive) {
                await prisma.leagueSeason.update({
                    where: { id: seasonId },
                    data: {
                        autoPilotEnabled: true,
                        autoMatchIntervalMins: 1440,
                        dailyKickoffHourIst: hourIst,
                        dailyKickoffMinIst: minIst,
                        liveOverGapMs: 10_000,
                        liveBallGapMs: 2_500,
                        inningsBreakMs: 15_000,
                        autoNextMatchAt: md1Start,
                        autoPrePingedFixtureId: null,
                    },
                });
                await publishSeasonCalendarToChannel(client, guildId, seasonId).catch(() => { });
            }
            return true;
        }
    }
    // Case 1: Existing schedule missing timestamps -> align 1 Matchday per Day cleanly
    if (fixturesCount > 0) {
        const missingTsCount = await prisma.matchFixture.count({
            where: { seasonId, status: 'SCHEDULED', scheduledAt: null },
        });
        if (missingTsCount > 0) {
            await cascadePendingFixtureTimestamps(seasonId, season.autoNextMatchAt || md1Start, season.autoMatchMode === 'FAST' ? SEQ_FAST_MATCH_SLOT_MINS : SEQ_LIVE_MATCH_SLOT_MINS);
            return true;
        }
        return false;
    }
    // Case 2: No fixtures yet, auction isn't live/paused/RTM, and every franchise has >= 11 players -> arm full Daily Matchday Calendar
    if (liveAuctionActive || !allSquadsReady)
        return false;
    const res = await autoScheduleEverythingForSeason({
        client,
        guildId,
        seasonId,
        format: 'GROUP_IPL',
        kickoffHourIst: hourIst,
        kickoffMinIst: minIst,
        intervalMins: 1440,
        mode: season.autoMatchMode === 'FAST' ? 'FAST' : 'LIVE',
        enableAutopilot: true,
        announceInChannel: true,
        reasonLabel: 'Automatic Daily Matchday Calendar (1 Matchday/Day sequentially at 19:30 IST)',
    });
    return res.success;
}
async function postOfficialResultSummaryFeed(opts) {
    const [guild, season] = await Promise.all([
        opts.client.guilds.fetch(opts.guildId).catch(() => null),
        prisma.leagueSeason.findUnique({
            where: { id: opts.seasonId },
            select: { leagueCode: true, calendarChannelId: true, matchChannelId: true },
        }),
    ]);
    if (!guild)
        return;
    const isPrimaryIpl = (season?.leagueCode || 'IPL') === 'IPL';
    let resultsCh = null;
    if (!isPrimaryIpl && season?.calendarChannelId && season.calendarChannelId !== opts.stadiumChannelId) {
        resultsCh = guild.channels.cache.get(season.calendarChannelId) ?? null;
    }
    if (!resultsCh) {
        resultsCh = guild.channels.cache.find((c) => c.isTextBased() &&
            ['fixtures-and-results', 'results', 'match-results'].includes(c.name.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '')));
    }
    if (resultsCh && 'send' in resultsCh && resultsCh.id !== opts.stadiumChannelId) {
        const noteParts = [];
        if (opts.matchNumber && opts.stadiumChannelId) {
            noteParts.push(`📢 **Official Result — Match #${opts.matchNumber}${opts.matchday ? ` (MD ${opts.matchday})` : ''}** • Broadcasted at <#${opts.stadiumChannelId}>`);
        }
        if (opts.resultThreadId) {
            noteParts.push(`🧵 **Scorecard & POTM Thread:** <#${opts.resultThreadId}>`);
        }
        await resultsCh
            .send({ ...(noteParts.length > 0 ? { content: noteParts.join(' • ') } : {}), embeds: [opts.embed] })
            .catch(() => { });
    }
}
export async function runScheduledOrFriendlyMatch(opts) {
    let fixture = opts.fixtureId
        ? await prisma.matchFixture.findUnique({ where: { id: opts.fixtureId } })
        : null;
    if (!opts.fixtureId && !opts.homeCode) {
        fixture = await prisma.matchFixture.findFirst({
            where: { seasonId: opts.seasonId, status: 'SCHEDULED' },
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
        });
    }
    let homeCode = opts.homeCode ? resolveTeamCode(opts.homeCode) : null;
    let awayCode = opts.awayCode ? resolveTeamCode(opts.awayCode) : null;
    let homeTeam = null;
    let awayTeam = null;
    if (fixture) {
        if (fixture.status === 'COMPLETED') {
            return { success: false, message: `⚠️ Match #${fixture.matchNumber} has already been played.` };
        }
        homeTeam = await prisma.franchiseTeam.findUnique({
            where: { id: fixture.homeTeamId },
            include: { roster: { include: { player: true } } },
        });
        awayTeam = await prisma.franchiseTeam.findUnique({
            where: { id: fixture.awayTeamId },
            include: { roster: { include: { player: true } } },
        });
    }
    else if (homeCode && awayCode) {
        if (homeCode === awayCode)
            return { success: false, message: '❌ Pick two different franchises!' };
        homeTeam = await prisma.franchiseTeam.findUnique({
            where: { seasonId_code: { seasonId: opts.seasonId, code: homeCode } },
            include: { roster: { include: { player: true } } },
        });
        awayTeam = await prisma.franchiseTeam.findUnique({
            where: { seasonId_code: { seasonId: opts.seasonId, code: awayCode } },
            include: { roster: { include: { player: true } } },
        });
    }
    else {
        return {
            success: false,
            message: '❌ No scheduled matches found. Generate a season schedule with `/schedule generate` or run a friendly with `/match friendly <team1> <team2>`.',
        };
    }
    if (!homeTeam || !awayTeam)
        return { success: false, message: '❌ Teams not found.' };
    if (homeTeam.roster.length < 7 || awayTeam.roster.length < 7) {
        return {
            success: false,
            message: `❌ Both squads need at least 7 players to simulate! (${homeTeam.code}: ${homeTeam.roster.length}, ${awayTeam.code}: ${awayTeam.roster.length})`,
        };
    }
    const stage = fixture ? fixture.stage : 'FRIENDLY';
    const homeXiIds = resolveTeamXiAndSubs(homeTeam).xi.map((p) => p.id);
    const awayXiIds = resolveTeamXiAndSubs(awayTeam).xi.map((p) => p.id);
    await Promise.all([
        resolveAndPreemptFacilitiesForMatch({
            teamId: homeTeam.id,
            playingXiPlayerIds: homeXiIds,
            isOfficialMatch: stage !== 'FRIENDLY',
        }),
        resolveAndPreemptFacilitiesForMatch({
            teamId: awayTeam.id,
            playingXiPlayerIds: awayXiIds,
            isOfficialMatch: stage !== 'FRIENDLY',
        }),
    ]);
    const [freshHome, freshAway] = await Promise.all([
        prisma.franchiseTeam.findUnique({
            where: { id: homeTeam.id },
            include: { roster: { include: { player: true } } },
        }),
        prisma.franchiseTeam.findUnique({
            where: { id: awayTeam.id },
            include: { roster: { include: { player: true } } },
        }),
    ]);
    if (freshHome)
        homeTeam = { ...freshHome, roster: hydrateRosterWithBoosts(freshHome.roster) };
    if (freshAway)
        awayTeam = { ...freshAway, roster: hydrateRosterWithBoosts(freshAway.roster) };
    const matchLabel = fixture ? `${formatFixtureStageLabel(fixture.stage)} • Match #${fixture.matchNumber}` : 'EXHIBITION T20';
    const venue = fixture?.venue || homeTeam.homeVenue;
    const resolvedPitch = opts.pitchOverride ?? (fixture?.pitchType || homeTeam.homePitchType);
    const isNeutral = Boolean(fixture && !isLeagueStage(fixture.stage));
    const season = await prisma.leagueSeason.findUnique({
        where: { id: opts.seasonId },
        select: { name: true, guildId: true, liveOverGapMs: true, liveBallGapMs: true, inningsBreakMs: true },
    }).catch(() => null);
    const guildId = fixture?.guildId || season?.guildId || '';
    const stadiumTarget = guildId
        ? await resolveBroadcastStadiumChannel({
            client: opts.client,
            seasonId: opts.seasonId,
            guildId,
            homeTeam,
            venue,
            fallbackChannelId: opts.channelId,
        })
        : { channel: null, channelId: opts.channelId || null };
    const targetChannel = stadiumTarget.channel;
    const targetChannelId = stadiumTarget.channelId;
    const allowedRoleIds = [homeTeam.roleId, awayTeam.roleId].filter((r) => Boolean(r));
    const kickoffMentions = [
        homeTeam.roleId ? `<@&${homeTeam.roleId}>` : `**${homeTeam.code}**`,
        awayTeam.roleId ? `<@&${awayTeam.roleId}>` : `**${awayTeam.code}**`,
    ].join(' vs ');
    const formEmojis = guildId
        ? await resolveGuildFormEmojis({ guildId, client: opts.client }).catch(() => undefined)
        : undefined;
    if (opts.liveMode && stage !== 'FRIENDLY' && targetChannel) {
        const activeBroadcast = hasActiveLiveBroadcast();
        if (activeBroadcast.active) {
            return {
                success: false,
                message: `⚠️ A live ball-by-ball match is already broadcasting in ${activeBroadcast.channelId ? `<#${activeBroadcast.channelId}>` : 'a stadium channel'}! ` +
                    `Wait for it to finish, run \`fast\` mode, or use \`-match stop\` first.`,
                stadiumChannelId: targetChannelId,
            };
        }
        await opts.onBroadcastStarted?.(targetChannelId);
        await targetChannel
            .send({
            content: `🏟️ **MATCHDAY LIVE AT ${venue.toUpperCase()}!** — ${kickoffMentions}`,
            allowedMentions: { roles: allowedRoleIds },
        })
            .catch(() => { });
        let liveResult;
        try {
            liveResult = await runLiveInteractiveMatch({
                channel: targetChannel,
                matchLabel,
                seasonName: season?.name || 'SEASON 1',
                matchNumber: fixture?.matchNumber ?? 1,
                homeTeam,
                awayTeam,
                venue,
                pitchType: resolvedPitch,
                dewActive: fixture?.dewActive,
                isNeutralVenue: isNeutral,
                formEmojis,
                overDelayMs: season?.liveOverGapMs ?? 10_000,
                deathBallDelayMs: season?.liveBallGapMs ?? 2_500,
                inningsBreakMs: season?.inningsBreakMs ?? 15_000,
            });
        }
        catch (err) {
            if (err?.message === 'LIVE_MATCH_ABORTED') {
                return {
                    success: false,
                    message: '🛑 Live match broadcast stopped by Commissioner/Admin before completion.',
                    stadiumChannelId: targetChannelId,
                };
            }
            throw err;
        }
        const { finalEmbed, sim, resultThreadId } = liveResult;
        recordRecentMatchForAnalysis({
            seasonId: opts.seasonId,
            guildId,
            matchLabel,
            venue,
            homeTeam,
            awayTeam,
            sim,
        });
        await persistMatchOutcome({
            seasonId: opts.seasonId,
            fixtureId: fixture?.id,
            matchNumber: fixture?.matchNumber,
            matchday: fixture?.matchday,
            stage,
            homeTeam,
            awayTeam,
            sim,
        });
        if (guildId && stage !== 'FRIENDLY') {
            await postOfficialResultSummaryFeed({
                client: opts.client,
                guildId,
                seasonId: opts.seasonId,
                stadiumChannelId: targetChannelId,
                resultThreadId,
                matchNumber: fixture?.matchNumber,
                matchday: fixture?.matchday,
                stage,
                embed: finalEmbed,
            });
            await onOfficialMatchCompletedPostHooks({
                client: opts.client,
                guildId,
                seasonId: opts.seasonId,
                stage,
                matchday: fixture?.matchday ?? 1,
                winnerTeamId: sim.winnerTeamId,
            }).catch((err) => {
                logger.warn({ err, seasonId: opts.seasonId, matchday: fixture?.matchday }, 'Post-matchday report hook failed');
            });
            if (!opts.skipCalendarSync) {
                await publishSeasonCalendarToChannel(opts.client, guildId, opts.seasonId).catch(() => { });
            }
        }
        return {
            success: true,
            message: targetChannelId
                ? `✅ Live over-by-over broadcast completed inside <#${targetChannelId}>!`
                : '✅ Live interactive broadcast completed!',
            embed: finalEmbed,
            sim,
            stadiumChannelId: targetChannelId,
        };
    }
    const sim = simulateT20Match({
        homeTeam,
        awayTeam,
        pitchType: resolvedPitch,
        dewActive: fixture?.dewActive,
        isNeutralVenue: isNeutral,
    });
    recordRecentMatchForAnalysis({
        seasonId: opts.seasonId,
        guildId,
        matchLabel,
        venue,
        homeTeam,
        awayTeam,
        sim,
    });
    await persistMatchOutcome({
        seasonId: opts.seasonId,
        fixtureId: fixture?.id,
        matchNumber: fixture?.matchNumber,
        matchday: fixture?.matchday,
        stage,
        homeTeam,
        awayTeam,
        sim,
    });
    let finalEmbed = buildMatchResultEmbed({ matchLabel, homeTeam, awayTeam, venue, sim });
    let resultThreadId = null;
    if (stage !== 'FRIENDLY' && targetChannel) {
        const dispatched = await dispatchFullTimeCards({
            channel: targetChannel,
            matchLabel,
            seasonName: season?.name || 'SEASON 1',
            matchNumber: fixture?.matchNumber ?? 1,
            homeTeam,
            awayTeam,
            venue,
            sim,
            kickoffMentions,
            allowedRoleIds,
        });
        finalEmbed = dispatched.finalEmbed;
        resultThreadId = dispatched.resultThreadId;
    }
    if (guildId && stage !== 'FRIENDLY') {
        await postOfficialResultSummaryFeed({
            client: opts.client,
            guildId,
            seasonId: opts.seasonId,
            stadiumChannelId: targetChannelId,
            resultThreadId,
            matchNumber: fixture?.matchNumber,
            matchday: fixture?.matchday,
            stage,
            embed: finalEmbed,
        });
        await onOfficialMatchCompletedPostHooks({
            client: opts.client,
            guildId,
            seasonId: opts.seasonId,
            stage,
            matchday: fixture?.matchday ?? 1,
            winnerTeamId: sim.winnerTeamId,
        }).catch((err) => {
            logger.warn({ err, seasonId: opts.seasonId, matchday: fixture?.matchday }, 'Post-matchday report hook failed');
        });
        if (!opts.skipCalendarSync) {
            await publishSeasonCalendarToChannel(opts.client, guildId, opts.seasonId).catch(() => { });
        }
    }
    return {
        success: true,
        message: targetChannelId ? `✅ Match simulated & posted in <#${targetChannelId}>!` : '✅ Match simulated!',
        embed: finalEmbed,
        sim,
        homeTeam,
        awayTeam,
        stadiumChannelId: targetChannelId,
    };
}
export async function getSeasonStandings(seasonId) {
    const teams = await prisma.franchiseTeam.findMany({ where: { seasonId } });
    return teams
        .map((t) => {
        const nrr = computeNetRunRate(t.runsScored, t.ballsFaced, t.runsConceded, t.ballsBowled);
        let form = [];
        try {
            form = JSON.parse(t.formJson);
        }
        catch {
            form = [];
        }
        return {
            teamId: t.id,
            code: t.code,
            name: t.name,
            emoji: t.emoji,
            logoUrl: t.logoUrl,
            leagueGroup: t.leagueGroup || null,
            played: t.played,
            won: t.won,
            lost: t.lost,
            noResult: t.noResult,
            points: t.points,
            nrr,
            nrrLabel: formatNrr(nrr),
            form,
            formLabel: form.join('') || '-',
        };
    })
        .sort((a, b) => b.points - a.points || b.nrr - a.nrr || b.won - a.won || a.code.localeCompare(b.code));
}
export async function getGroupedStandings(seasonId) {
    const overall = await getSeasonStandings(seasonId);
    const group1 = overall.filter((r) => r.leagueGroup === 'G1');
    const group2 = overall.filter((r) => r.leagueGroup === 'G2');
    const hasGroups = group1.length > 0 && group2.length > 0;
    return { hasGroups, group1, group2, overall };
}
export async function getSeasonPlayoffBracketSnapshot(seasonId) {
    const [grouped, playoffs] = await Promise.all([
        getGroupedStandings(seasonId),
        prisma.matchFixture.findMany({
            where: { seasonId, stage: { in: Array.from(PLAYOFF_STAGE_SET) } },
            select: LIGHTWEIGHT_FIXTURE_SELECT,
            orderBy: { matchNumber: 'asc' },
        }),
    ]);
    const byStage = new Map(playoffs.map((p) => [p.stage, p]));
    return {
        grouped,
        playoffs,
        q1: byStage.get('QUALIFIER_1') || null,
        elim1: byStage.get('ELIMINATOR_1') || null,
        elim2: byStage.get('ELIMINATOR_2') || null,
        elimSf: byStage.get('ELIMINATOR_SF') || null,
        legacyElim: byStage.get('ELIMINATOR') || null,
        q2: byStage.get('QUALIFIER_2') || null,
        final: byStage.get('FINAL') || null,
    };
}
export async function getSeasonLeaderboards(seasonId) {
    const all = await prisma.seasonPlayerStat.findMany({
        where: { seasonId },
        include: { player: true, team: true },
    });
    const orangeCap = [...all]
        .filter((s) => s.runs > 0)
        .sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)
        .slice(0, 10);
    const purpleCap = [...all]
        .filter((s) => s.wickets > 0)
        .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
        .slice(0, 10);
    const mvpRace = [...all]
        .filter((s) => s.mvpPoints > 0)
        .sort((a, b) => b.mvpPoints - a.mvpPoints)
        .slice(0, 10);
    const mostSixes = [...all]
        .filter((s) => s.sixes > 0)
        .sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)
        .slice(0, 10);
    return { orangeCap, purpleCap, mvpRace, mostSixes };
}
