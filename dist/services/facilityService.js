import { EmbedBuilder } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { PRISMA_INTERACTIVE_TX_OPTS } from '../config/constants.js';
import { getLeagueForTeamCode } from '../config/teams.js';
import { clampFormTier, scoreToFormTier } from './formService.js';
export const TRAINING_DURATION_MS = 2 * 60 * 60_000; // 2 hours
export const MEDICAL_DURATION_MS = 5 * 60 * 60_000; // 5 hours
export const TRAINING_FATIGUE_GAIN = 28;
export const TRAINING_FATIGUE_BLOCK_AT = 75;
export const MAX_TRAINING_SLOTS_PER_TEAM = 1;
export const MAX_MEDICAL_BEDS_PER_TEAM = 2;
export const MAX_SINGLE_STAT_BOOST = 2;
export const MAX_PLAYER_SEASON_BOOSTS = 5;
export const HARD_MAX_PLAYER_ATTR = 97;
export const TRAINING_DRILLS = [
    {
        key: 'batPower',
        emoji: '⚡',
        label: 'Power Hitting Drill',
        shortLabel: 'Power',
        description: '+1 batPower (more boundaries & six-hitting power)',
        category: 'BAT',
    },
    {
        key: 'batTiming',
        emoji: '🎯',
        label: 'Timing & Gap Placement',
        shortLabel: 'Timing',
        description: '+1 batTiming (cleaner strike rotation & timing)',
        category: 'BAT',
    },
    {
        key: 'batVsPace',
        emoji: '🔥',
        label: 'Pace Hitting Lab',
        shortLabel: 'vs Pace',
        description: '+1 batVsPace (stronger against express seamers)',
        category: 'BAT',
    },
    {
        key: 'batVsSpin',
        emoji: '🌀',
        label: 'Spin Tackling Session',
        shortLabel: 'vs Spin',
        description: '+1 batVsSpin (better control against spin)',
        category: 'BAT',
    },
    {
        key: 'paceSpeed',
        emoji: '🚀',
        label: 'Express Pace Conditioning',
        shortLabel: 'Pace Speed',
        description: '+1 paceSpeed (sharper strike pace & bounce)',
        category: 'PACE',
    },
    {
        key: 'paceSwing',
        emoji: '〰️',
        label: 'Seam & Swing Workshop',
        shortLabel: 'Swing',
        description: '+1 paceSwing (new-ball movement & edge threat)',
        category: 'PACE',
    },
    {
        key: 'paceDeath',
        emoji: '💀',
        label: 'Death Over Yorker Lab',
        shortLabel: 'Death Overs',
        description: '+1 paceDeath (tighter Overs 16–20 execution)',
        category: 'PACE',
    },
    {
        key: 'spinTurn',
        emoji: '🌪️',
        label: 'Sharp Turn & Drift Drill',
        shortLabel: 'Spin Turn',
        description: '+1 spinTurn (more bite & breakthrough spin)',
        category: 'SPIN',
    },
    {
        key: 'spinControl',
        emoji: '🧊',
        label: 'Choke Line & Length Lab',
        shortLabel: 'Spin Control',
        description: '+1 spinControl (tighter economy in middle overs)',
        category: 'SPIN',
    },
    {
        key: 'keepingOvr',
        emoji: '🧤',
        label: 'Wicketkeeping Reflexes',
        shortLabel: 'Keeping',
        description: '+1 keepingOvr (fewer dropped catches & sharp stumpings)',
        category: 'WK',
    },
    {
        key: 'fieldingOvr',
        emoji: '🏃',
        label: 'Athletic Fielding & Saves',
        shortLabel: 'Fielding',
        description: '+1 fieldingOvr (sharper catches & ground saves)',
        category: 'GENERAL',
    },
    {
        key: 'temperament',
        emoji: '🧠',
        label: 'Clutch Composure Camp',
        shortLabel: 'Composure',
        description: '+1 temperament (calm in chases & stronger captain aura)',
        category: 'GENERAL',
    },
    {
        key: 'fitness',
        emoji: '❤️',
        label: 'Stamina & Recovery Conditioning',
        shortLabel: 'Fitness',
        description: '+1 fitness (resists match fatigue buildup all season)',
        category: 'GENERAL',
    },
];
export const TRAINING_DRILL_MAP = new Map(TRAINING_DRILLS.map((d) => [d.key, d]));
export function parseStatBoostsJson(raw) {
    if (!raw || raw === '{}')
        return {};
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object')
            return {};
        const out = {};
        for (const [k, v] of Object.entries(parsed)) {
            if (TRAINING_DRILL_MAP.has(k)) {
                const num = Math.max(0, Math.min(MAX_SINGLE_STAT_BOOST, Math.round(Number(v) || 0)));
                if (num > 0)
                    out[k] = num;
            }
        }
        return out;
    }
    catch {
        return {};
    }
}
export function getAllowedDrillsForPlayer(player) {
    return TRAINING_DRILLS.filter((d) => {
        if (d.category === 'GENERAL' || d.category === 'BAT')
            return true;
        if (d.category === 'WK')
            return player.primaryRole === 'WICKETKEEPER';
        if (d.category === 'PACE')
            return player.bowlingCategory === 'FAST';
        if (d.category === 'SPIN')
            return player.bowlingCategory === 'SPIN';
        return false;
    });
}
export function resolveTrainingDrillKey(input) {
    if (!input?.trim())
        return null;
    const norm = input.toLowerCase().replace(/[^a-z0-9]+/g, '');
    for (const d of TRAINING_DRILLS) {
        if (d.key.toLowerCase() === norm ||
            d.shortLabel.toLowerCase().replace(/[^a-z0-9]+/g, '') === norm ||
            d.label.toLowerCase().replace(/[^a-z0-9]+/g, '') === norm) {
            return d.key;
        }
    }
    const aliases = {
        power: 'batPower',
        sixes: 'batPower',
        timing: 'batTiming',
        pace: 'paceSpeed',
        speed: 'paceSpeed',
        fast: 'paceSpeed',
        swing: 'paceSwing',
        death: 'paceDeath',
        yorker: 'paceDeath',
        turn: 'spinTurn',
        spin: 'spinTurn',
        control: 'spinControl',
        economy: 'spinControl',
        wk: 'keepingOvr',
        keep: 'keepingOvr',
        field: 'fieldingOvr',
        tmp: 'temperament',
        mental: 'temperament',
        stamina: 'fitness',
        fit: 'fitness',
    };
    return aliases[norm] || null;
}
/**
 * Pure helper applying per-season franchise training boosts onto a player snapshot
 * without ever mutating the shared global `CricketPlayer` catalog row.
 */
export function applyRosterStatBoosts(player, statBoostsJson) {
    const boosts = parseStatBoostsJson(statBoostsJson);
    const entries = Object.entries(boosts);
    if (entries.length === 0)
        return player;
    const clone = { ...player };
    let totalBoost = 0;
    let batSum = 0;
    let bowlSum = 0;
    for (const [key, bonus] of entries) {
        totalBoost += bonus;
        const baseVal = Number(clone[key] ?? 0);
        const nextVal = Math.min(HARD_MAX_PLAYER_ATTR, Math.max(baseVal, baseVal + bonus));
        clone[key] = nextVal;
        if (key === 'batPower' || key === 'batTiming' || key === 'batVsPace' || key === 'batVsSpin') {
            batSum += nextVal - baseVal;
        }
        else if (key === 'paceSpeed' ||
            key === 'paceSwing' ||
            key === 'paceDeath' ||
            key === 'spinTurn' ||
            key === 'spinControl') {
            bowlSum += nextVal - baseVal;
        }
    }
    if (batSum > 0) {
        clone.battingOvr = Math.min(HARD_MAX_PLAYER_ATTR, clone.battingOvr + Math.round(batSum * 0.45));
    }
    if (bowlSum > 0) {
        clone.bowlingOvr = Math.min(HARD_MAX_PLAYER_ATTR, clone.bowlingOvr + Math.round(bowlSum * 0.45));
    }
    const ovrDelta = Math.floor(totalBoost / 2);
    if (ovrDelta > 0) {
        clone.overallRating = Math.min(HARD_MAX_PLAYER_ATTR, clone.overallRating + ovrDelta);
    }
    clone._ovrBoost = ovrDelta;
    clone._boosts = boosts;
    return clone;
}
export function hydrateRosterWithBoosts(roster) {
    return roster.map((r) => ({
        ...r,
        player: applyRosterStatBoosts(r.player, r.statBoostsJson),
    }));
}
let lastNotificationSweepMs = 0;
/**
 * Resolves any finished Training/Medical sessions whose `completesAt <= now`.
 * Safe to invoke on-demand before lineups/matches or in the 60s autopilot sweep.
 */
export async function reconcileFranchiseFacilities(teamId, now = new Date()) {
    const dueSessions = await prisma.facilitySession.findMany({
        where: {
            ...(teamId ? { teamId } : {}),
            status: 'ACTIVE',
            completesAt: { lte: now },
        },
        take: teamId ? 10 : 25,
        orderBy: { completesAt: 'asc' },
    });
    if (dueSessions.length === 0)
        return [];
    const completed = [];
    for (const sess of dueSessions) {
        const done = await prisma.$transaction(async (tx) => {
            const updatedCount = await tx.facilitySession.updateMany({
                where: { id: sess.id, status: 'ACTIVE' },
                data: { status: 'COMPLETED' },
            });
            if (updatedCount.count === 0)
                return null;
            const roster = await tx.teamRosterPlayer.findUnique({
                where: { seasonId_playerId: { seasonId: sess.seasonId, playerId: sess.playerId } },
                include: { player: true },
            });
            if (!roster || roster.teamId !== sess.teamId)
                return null;
            if (sess.facilityType === 'TRAINING' && sess.targetStat) {
                const key = sess.targetStat;
                const boosts = parseStatBoostsJson(roster.statBoostsJson);
                const curStatBoost = boosts[key] ?? 0;
                const baseStat = Number(roster.player[key] ?? 0);
                const totalUsed = Object.values(boosts).reduce((a, b) => a + (b ?? 0), 0);
                if (curStatBoost < MAX_SINGLE_STAT_BOOST &&
                    totalUsed < MAX_PLAYER_SEASON_BOOSTS &&
                    baseStat + curStatBoost < HARD_MAX_PLAYER_ATTR) {
                    boosts[key] = curStatBoost + 1;
                }
                const nextTotal = Object.values(boosts).reduce((a, b) => a + (b ?? 0), 0);
                const nextFatigue = Math.min(100, roster.fatigueLoad + TRAINING_FATIGUE_GAIN);
                await tx.teamRosterPlayer.update({
                    where: { id: roster.id },
                    data: {
                        statBoostsJson: JSON.stringify(boosts),
                        trainingTotalBoosts: nextTotal,
                        fatigueLoad: nextFatigue,
                    },
                });
            }
            else if (sess.facilityType === 'MEDICAL') {
                const curTier = clampFormTier(roster.formTier);
                // Recovery from a deep Tier 1 ⬇️ slump gently lifts confidence to Tier 2 ↘️
                const nextScore = curTier === 1 ? Math.max(-3.0, Math.round(roster.formScore * 0.55 * 100) / 100) : roster.formScore;
                const nextTier = curTier === 1 ? Math.max(2, scoreToFormTier(nextScore)) : curTier;
                await tx.teamRosterPlayer.update({
                    where: { id: roster.id },
                    data: {
                        fatigueLoad: 0,
                        formTier: nextTier,
                        formScore: nextScore,
                    },
                });
            }
            return sess;
        }, PRISMA_INTERACTIVE_TX_OPTS).catch(() => null);
        if (done)
            completed.push(done);
    }
    return completed;
}
/**
 * Lightweight 60s piggyback hook for Autopilot: settles finished sessions & posts
 * one War Room update per finished drill/rehab without polling timers.
 */
export async function flushCompletedFacilityNotifications(client) {
    const nowMs = Date.now();
    if (nowMs - lastNotificationSweepMs < 60_000)
        return;
    lastNotificationSweepMs = nowMs;
    await reconcileFranchiseFacilities(undefined, new Date(nowMs)).catch(() => []);
    const unnotified = await prisma.facilitySession.findMany({
        where: { status: 'COMPLETED', notified: false },
        include: {
            team: { select: { code: true, emoji: true, colorHex: true, officeChannelId: true } },
            player: true,
        },
        take: 15,
        orderBy: { completesAt: 'asc' },
    });
    if (unnotified.length === 0)
        return;
    for (const s of unnotified) {
        const claimed = await prisma.facilitySession
            .updateMany({ where: { id: s.id, notified: false }, data: { notified: true } })
            .catch(() => ({ count: 0 }));
        if (claimed.count === 0 || !s.team.officeChannelId)
            continue;
        const ch = await client.channels.fetch(s.team.officeChannelId).catch(() => null);
        if (!ch || !('send' in ch))
            continue;
        if (s.facilityType === 'TRAINING') {
            const drill = TRAINING_DRILL_MAP.get(s.targetStat);
            const roster = await prisma.teamRosterPlayer.findUnique({
                where: { seasonId_playerId: { seasonId: s.seasonId, playerId: s.playerId } },
            });
            const boosted = roster ? applyRosterStatBoosts(s.player, roster.statBoostsJson) : s.player;
            const newVal = s.targetStat ? Number(boosted[s.targetStat] ?? 0) : 0;
            const embed = new EmbedBuilder()
                .setColor(s.team.colorHex)
                .setTitle(`🏋️ Training Drill Complete — ${s.player.name}`)
                .setDescription(`${drill?.emoji || '📈'} **${drill?.label || s.targetStat}** finished for ${s.team.emoji} **${s.team.code}**!\n` +
                `• **Upgrade:** \`${s.targetStat}\` → **${newVal}** *(OVR ${boosted.overallRating})*\n` +
                `• **Current Fatigue:** **${roster?.fatigueLoad ?? 0}%**` +
                ((roster?.fatigueLoad ?? 0) >= TRAINING_FATIGUE_BLOCK_AT
                    ? ' *(Send to `/medical` to recover!)*'
                    : ''))
                .setTimestamp();
            await ch.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => { });
        }
        else {
            const embed = new EmbedBuilder()
                .setColor('#22C55E')
                .setTitle(`🏥 Medical Rehab Complete — ${s.player.name}`)
                .setDescription(`✅ **${s.player.name}** is cleared for matchday for ${s.team.emoji} **${s.team.code}**!\n` +
                `• **Fatigue Reset:** **0%** (Match-ready fitness)`)
                .setTimestamp();
            await ch.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => { });
        }
    }
}
export async function getTeamFacilityState(teamId) {
    await reconcileFranchiseFacilities(teamId);
    const [team, activeSessions] = await Promise.all([
        prisma.franchiseTeam.findUnique({
            where: { id: teamId },
            include: {
                roster: {
                    include: { player: true },
                    orderBy: [{ fatigueLoad: 'desc' }, { player: { overallRating: 'desc' } }],
                },
            },
        }),
        prisma.facilitySession.findMany({
            where: { teamId, status: 'ACTIVE' },
            include: { player: true },
            orderBy: { completesAt: 'asc' },
        }),
    ]);
    if (!team)
        return null;
    const hydratedRoster = hydrateRosterWithBoosts(team.roster);
    const training = activeSessions.find((s) => s.facilityType === 'TRAINING') || null;
    const medical = activeSessions.filter((s) => s.facilityType === 'MEDICAL');
    return {
        team: { ...team, roster: hydratedRoster },
        training,
        medical,
        activePlayerIds: new Set(activeSessions.map((s) => s.playerId)),
    };
}
export async function startTrainingSession(opts) {
    await reconcileFranchiseFacilities(opts.teamId);
    const drill = TRAINING_DRILL_MAP.get(opts.statKey);
    if (!drill)
        return { success: false, message: '❌ Unknown training drill selected.' };
    const res = await prisma.$transaction(async (tx) => {
        const team = await tx.franchiseTeam.findUnique({ where: { id: opts.teamId } });
        if (!team)
            return { ok: false, message: '❌ Franchise not found.' };
        const roster = await tx.teamRosterPlayer.findUnique({
            where: { seasonId_playerId: { seasonId: team.seasonId, playerId: opts.playerId } },
            include: { player: true },
        });
        if (!roster || roster.teamId !== team.id) {
            return { ok: false, message: '❌ That player is not on this franchise roster.' };
        }
        const active = await tx.facilitySession.findMany({
            where: { teamId: team.id, status: 'ACTIVE' },
        });
        const activeTraining = active.filter((s) => s.facilityType === 'TRAINING');
        if (activeTraining.length >= MAX_TRAINING_SLOTS_PER_TEAM) {
            return {
                ok: false,
                message: '🏋️ Your Training Room already has **1 active player**! Finish or cancel the current drill first.',
            };
        }
        if (active.some((s) => s.playerId === opts.playerId)) {
            return {
                ok: false,
                message: `🏥 **${roster.player.name}** is currently busy inside the Medical / Training facility.`,
            };
        }
        if (roster.fatigueLoad >= TRAINING_FATIGUE_BLOCK_AT) {
            return {
                ok: false,
                message: `🥵 **${roster.player.name}** has **${roster.fatigueLoad}% fatigue** (\`>= ${TRAINING_FATIGUE_BLOCK_AT}%\`)!\n` +
                    `Send them to \`/medical\` for a 5-hour full recovery before training again.`,
            };
        }
        const allowed = getAllowedDrillsForPlayer(roster.player);
        if (!allowed.some((d) => d.key === opts.statKey)) {
            return {
                ok: false,
                message: `❌ **${roster.player.name}** (${roster.player.primaryRole}/${roster.player.bowlingCategory}) cannot take **${drill.label}**.`,
            };
        }
        const boosts = parseStatBoostsJson(roster.statBoostsJson);
        const statUsed = boosts[opts.statKey] ?? 0;
        const totalUsed = Object.values(boosts).reduce((a, b) => a + (b ?? 0), 0);
        const baseVal = Number(roster.player[opts.statKey] ?? 0);
        if (totalUsed >= MAX_PLAYER_SEASON_BOOSTS) {
            return {
                ok: false,
                message: `⚠️ **${roster.player.name}** already reached the season Training Cap (**${MAX_PLAYER_SEASON_BOOSTS}/${MAX_PLAYER_SEASON_BOOSTS}** upgrades used)!`,
            };
        }
        if (statUsed >= MAX_SINGLE_STAT_BOOST) {
            return {
                ok: false,
                message: `⚠️ **${roster.player.name}** already maxed \`${opts.statKey}\` (**+${MAX_SINGLE_STAT_BOOST}/${MAX_SINGLE_STAT_BOOST}**). Pick a different stat!`,
            };
        }
        if (baseVal + statUsed >= HARD_MAX_PLAYER_ATTR) {
            return {
                ok: false,
                message: `⭐ **${roster.player.name}**'s \`${opts.statKey}\` is already at the hard cap (**${baseVal + statUsed}/${HARD_MAX_PLAYER_ATTR}**).`,
            };
        }
        const startedAt = new Date();
        const completesAt = new Date(startedAt.getTime() + TRAINING_DURATION_MS);
        const session = await tx.facilitySession.create({
            data: {
                seasonId: team.seasonId,
                teamId: team.id,
                playerId: roster.playerId,
                facilityType: 'TRAINING',
                targetStat: opts.statKey,
                status: 'ACTIVE',
                startedAt,
                completesAt,
            },
        });
        const league = getLeagueForTeamCode(team.code);
        const endsUnix = Math.floor(completesAt.getTime() / 1000);
        return {
            ok: true,
            session,
            message: `🏋️ **Training Started (${league.shortName})!**\n` +
                `• **Player:** **${roster.player.name}** • **Drill:** ${drill.emoji} **${drill.label}** (\`${baseVal + statUsed} → ${baseVal + statUsed + 1}\`)\n` +
                `• **Completes:** <t:${endsUnix}:R> (<t:${endsUnix}:t>) • *(Adds +${TRAINING_FATIGUE_GAIN}% fatigue on completion)*`,
        };
    }, PRISMA_INTERACTIVE_TX_OPTS);
    return { success: res.ok, message: res.message, session: res.ok ? res.session : undefined };
}
export async function startMedicalSession(opts) {
    await reconcileFranchiseFacilities(opts.teamId);
    const res = await prisma.$transaction(async (tx) => {
        const team = await tx.franchiseTeam.findUnique({ where: { id: opts.teamId } });
        if (!team)
            return { ok: false, message: '❌ Franchise not found.' };
        const roster = await tx.teamRosterPlayer.findUnique({
            where: { seasonId_playerId: { seasonId: team.seasonId, playerId: opts.playerId } },
            include: { player: true },
        });
        if (!roster || roster.teamId !== team.id) {
            return { ok: false, message: '❌ That player is not on this franchise roster.' };
        }
        const active = await tx.facilitySession.findMany({
            where: { teamId: team.id, status: 'ACTIVE' },
        });
        const activeMedical = active.filter((s) => s.facilityType === 'MEDICAL');
        if (activeMedical.length >= MAX_MEDICAL_BEDS_PER_TEAM) {
            return {
                ok: false,
                message: `🏥 All **${MAX_MEDICAL_BEDS_PER_TEAM}/${MAX_MEDICAL_BEDS_PER_TEAM}** Medical Beds are currently occupied! Wait or cancel a bed first.`,
            };
        }
        if (active.some((s) => s.playerId === opts.playerId)) {
            return {
                ok: false,
                message: `⚠️ **${roster.player.name}** already has an active Training / Medical session.`,
            };
        }
        if (roster.fatigueLoad <= 0 && clampFormTier(roster.formTier) > 1) {
            return {
                ok: false,
                message: `✅ **${roster.player.name}** already has **0% fatigue** and doesn't need Medical Rehab!`,
            };
        }
        const startedAt = new Date();
        const completesAt = new Date(startedAt.getTime() + MEDICAL_DURATION_MS);
        const session = await tx.facilitySession.create({
            data: {
                seasonId: team.seasonId,
                teamId: team.id,
                playerId: roster.playerId,
                facilityType: 'MEDICAL',
                status: 'ACTIVE',
                startedAt,
                completesAt,
            },
        });
        const endsUnix = Math.floor(completesAt.getTime() / 1000);
        return {
            ok: true,
            session,
            message: `🏥 **Sent to Medical Room!**\n` +
                `• **Player:** **${roster.player.name}** (Current Fatigue: **${roster.fatigueLoad}%**)\n` +
                `• **Full Recovery (0% Fatigue):** <t:${endsUnix}:R> (<t:${endsUnix}:t>)`,
        };
    }, PRISMA_INTERACTIVE_TX_OPTS);
    return { success: res.ok, message: res.message, session: res.ok ? res.session : undefined };
}
export async function cancelFacilitySession(teamId, sessionId) {
    const sess = await prisma.facilitySession.findUnique({
        where: { id: sessionId },
        include: { player: true },
    });
    if (!sess || sess.teamId !== teamId || sess.status !== 'ACTIVE') {
        return { success: false, message: 'ℹ️ That Training / Medical session is no longer active.' };
    }
    await prisma.facilitySession.update({
        where: { id: sess.id },
        data: { status: 'CANCELLED' },
    });
    return {
        success: true,
        message: `🛑 Cancelled active **${sess.facilityType === 'MEDICAL' ? 'Medical Rehab' : 'Training'}** session for **${sess.player.name}** *(0 partial gain/fatigue applied)*.`,
    };
}
/**
 * Called right before an official match runs: completes due sessions first, then cancels
 * any still-incomplete Training/Medical sessions for players selected in the active Playing XI.
 */
export async function resolveAndPreemptFacilitiesForMatch(opts) {
    await reconcileFranchiseFacilities(opts.teamId);
    if (!opts.isOfficialMatch || opts.playingXiPlayerIds.length === 0)
        return 0;
    const cancelled = await prisma.facilitySession.updateMany({
        where: {
            teamId: opts.teamId,
            status: 'ACTIVE',
            playerId: { in: opts.playingXiPlayerIds },
        },
        data: { status: 'CANCELLED' },
    });
    return cancelled.count;
}
