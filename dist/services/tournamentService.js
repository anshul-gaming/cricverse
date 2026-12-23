import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ThreadAutoArchiveDuration, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { FIELD_PRESET_MAP, BOWLING_LINE_MAP } from '../config/fieldPresets.js';
import { PITCH_DESCRIPTIONS } from '../config/constants.js';
import { resolveTeamCode } from '../config/teams.js';
import { computeNetRunRate, formatNrr, formatOversFromBalls } from '../utils/formatters.js';
import { renderIplFixturesOrResultsCard } from '../renderers/tableAndFixturesRenderer.js';
import { renderIplPlayerStatsCard } from '../renderers/statsAndPlayerRenderer.js';
import { mapPlayersToLineupCard, renderTeamLineupShowcaseCard } from '../renderers/lineupRenderer.js';
import { renderCricketEventGif, renderOverHighlightReelGif, } from '../renderers/cricketGifRenderer.js';
import { computeDlsRevisedTarget, getPowerplayOversCount } from './matchVariance.js';
import { buildOverQuickActionRows, buildPlayerConditionsEmbed, postLiveManagerConsole, registerActiveLiveMatch, runInteractiveDrsWindow, runStrategicTimeoutPause, unregisterActiveLiveMatch, } from './liveMatchConsole.js';
import { applyDrsVerdictToDelivery, buildInningsResultFromRuntime, completeOverRuntime, createInningsRuntime, createMatchSessionRuntime, executeNextDelivery, finalizeMatchResult, prepareOverRuntime, resolveLineup, simulateT20Match, } from './matchEngine.js';
import { scoreFantasyAfterMatch } from './fantasyService.js';
import { settlePredictionsForMatch } from './predictionService.js';
import { applyMatchFormUpdates, clampFormTier, resolveGuildFormEmojis, } from './formService.js';
import { onOfficialMatchCompletedPostHooks } from './tournamentReportService.js';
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
                // Flip home/away by round parity so every G1 and G2 team splits cross-group home/away evenly
                pairs.push(r % 2 === 0 ? [t1, t2] : [t2, t1]);
            }
        }
        if (pairs.length > 0)
            rounds.push(pairs);
    }
    return rounds;
}
export async function generateSeasonSchedule(seasonId, guildId, mode = 'GROUP_IPL', opts = {}) {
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
    const teams = await prisma.franchiseTeam.findMany({
        where: { seasonId },
        orderBy: { code: 'asc' },
    });
    const byId = new Map(teams.map((t) => [t.id, t]));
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
        await prisma.matchFixture.createMany({
            data: scheduledEntries.map((m, idx) => {
                const home = byId.get(m.homeId);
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
    await prisma.matchFixture.createMany({
        data: scheduledEntries.map((m, idx) => {
            const home = byId.get(m.homeId);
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
    const maxMatch = await prisma.matchFixture.aggregate({
        where: { seasonId },
        _max: { matchNumber: true, matchday: true },
    });
    const baseNo = maxMatch._max.matchNumber ?? 0;
    const playoffDay = (maxMatch._max.matchday ?? 0) + 1;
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
async function persistMatchOutcome(opts) {
    const { sim, homeTeam, awayTeam } = opts;
    const isOfficialLeagueOrPlayoff = opts.stage !== 'FRIENDLY';
    await prisma.$transaction(async (tx) => {
        if (opts.fixtureId) {
            const homeInn = sim.innings1.battingTeamId === homeTeam.id ? sim.innings1 : sim.innings2;
            const awayInn = sim.innings1.battingTeamId === awayTeam.id ? sim.innings1 : sim.innings2;
            await tx.matchFixture.update({
                where: { id: opts.fixtureId },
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
                        superOverNote: sim.superOverNote || null,
                    }),
                    playedAt: new Date(),
                },
            });
        }
        if (!isOfficialLeagueOrPlayoff)
            return;
        // Core fixture + team standings updates run atomically in <= 3 queries inside tx
        await Promise.all([
            (async () => {
                if (!isLeagueStage(opts.stage))
                    return;
                const updateTeamRecord = (team, batInn, bowlInn, won) => {
                    const formArr = (() => {
                        try {
                            return JSON.parse(team.formJson);
                        }
                        catch {
                            return [];
                        }
                    })();
                    formArr.push(won ? 'W' : 'L');
                    const nrrBallsFaced = batInn.wickets >= 10 ? 120 : batInn.balls;
                    const nrrBallsBowled = bowlInn.wickets >= 10 ? 120 : bowlInn.balls;
                    return tx.franchiseTeam.update({
                        where: { id: team.id },
                        data: {
                            played: { increment: 1 },
                            won: { increment: won ? 1 : 0 },
                            lost: { increment: won ? 0 : 1 },
                            points: { increment: won ? 2 : 0 },
                            runsScored: { increment: batInn.runs },
                            ballsFaced: { increment: nrrBallsFaced },
                            runsConceded: { increment: bowlInn.runs },
                            ballsBowled: { increment: nrrBallsBowled },
                            formJson: JSON.stringify(formArr.slice(-5)),
                        },
                    });
                };
                const homeBat = sim.innings1.battingTeamId === homeTeam.id ? sim.innings1 : sim.innings2;
                const awayBat = sim.innings1.battingTeamId === awayTeam.id ? sim.innings1 : sim.innings2;
                await Promise.all([
                    updateTeamRecord(homeTeam, homeBat, awayBat, sim.winnerTeamId === homeTeam.id),
                    updateTeamRecord(awayTeam, awayBat, homeBat, sim.winnerTeamId === awayTeam.id),
                ]);
            })(),
        ]);
    }, { timeout: 25_000, maxWait: 10_000 });
    // Aggregate batting + bowling + fielding + form deltas in a single pass per player outside the tx
    if (isOfficialLeagueOrPlayoff) {
        const perfMap = new Map();
        const rosterFit = new Map();
        for (const r of [...homeTeam.roster, ...awayTeam.roster]) {
            rosterFit.set(r.playerId, r.player.fitness);
        }
        const ensurePerf = (playerId, teamId) => {
            let cur = perfMap.get(playerId);
            if (!cur) {
                cur = {
                    playerId,
                    teamId,
                    fitness: rosterFit.get(playerId) ?? 80,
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
                    isPotm: playerId === sim.potmPlayerId,
                    wonMatch: teamId === sim.winnerTeamId,
                    inningsBatted: 0,
                    notOuts: 0,
                    inningsBowled: 0,
                    fifties: 0,
                    hundreds: 0,
                    threeWickets: 0,
                    fiveWickets: 0,
                    bestWickets: 0,
                    bestRuns: 999,
                    mvpPoints: sim.mvpByPlayerId.get(playerId) ?? 0,
                };
                perfMap.set(playerId, cur);
            }
            return cur;
        };
        for (const inn of [sim.innings1, sim.innings2]) {
            for (const b of inn.battingCard) {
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
            }
            for (const bw of inn.bowlingCard) {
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
            }
        }
        for (const fc of sim.fieldingCredits) {
            const p = ensurePerf(fc.playerId, fc.teamId);
            p.catches += fc.catches;
            p.stumpings += fc.stumpings;
            p.runOuts += fc.runOuts;
        }
        const playerIds = Array.from(perfMap.keys());
        const existingStats = await prisma.seasonPlayerStat.findMany({
            where: { seasonId: opts.seasonId, playerId: { in: playerIds } },
        });
        const existingByPid = new Map(existingStats.map((s) => [s.playerId, s]));
        const toCreate = [];
        const updateOps = [];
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
                updateOps.push(() => prisma.seasonPlayerStat.update({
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
            await prisma.seasonPlayerStat.createMany({ data: toCreate, skipDuplicates: true });
        }
        for (let i = 0; i < updateOps.length; i += 6) {
            await Promise.all(updateOps.slice(i, i + 6).map((fn) => fn()));
        }
        await applyMatchFormUpdates({
            seasonId: opts.seasonId,
            teamIds: [homeTeam.id, awayTeam.id],
            matchNumber: opts.matchNumber ?? 1,
            matchday: opts.matchday ?? 1,
            winnerTeamId: sim.winnerTeamId,
            potmPlayerId: sim.potmPlayerId,
            performances: perfMap,
        }).catch(() => { });
    }
    // Auto-score Fantasy 5 & settle Match Predictions on official matches
    if (isOfficialLeagueOrPlayoff) {
        if (opts.matchNumber) {
            await scoreFantasyAfterMatch(opts.seasonId, opts.matchNumber, sim.mvpByPlayerId, opts.matchday).catch(() => { });
        }
        if (opts.fixtureId) {
            await settlePredictionsForMatch(opts.fixtureId, sim.winnerTeamCode, sim.potmPlayerId).catch(() => { });
        }
    }
    // Auto-create next Playoff round (ELIMINATOR_SF, QUALIFIER_2, FINAL) when prerequisites complete
    if (isPlayoffStage(opts.stage)) {
        await advancePlayoffBracketIfReady(opts.seasonId);
    }
}
export async function advancePlayoffBracketIfReady(seasonId) {
    const playoffs = await prisma.matchFixture.findMany({
        where: { seasonId, stage: { in: Array.from(PLAYOFF_STAGE_SET) } },
        orderBy: { matchNumber: 'asc' },
    });
    if (playoffs.length === 0)
        return;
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
    // Preserve chronological order while capping to 3 clips per over (keeps gifenc CPU light on low-CPU hosts)
    if (selected.length > 3) {
        const scorePriority = (ev) => ev.isWicket ? 4 : ev.token === '6' ? 3 : ev.token === '4' ? 2 : 1;
        const keepSet = new Set([...selected].sort((a, b) => scorePriority(b) - scorePriority(a)).slice(0, 3));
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
    const overDelay = opts.overDelayMs ?? 12_000;
    const deathBallDelay = opts.deathBallDelayMs ?? 3_500;
    const inningsBreakWait = opts.inningsBreakMs ?? 30_000;
    const timeoutWaitMs = opts.timeoutWaitMs ?? 10_000;
    const drsWaitMs = opts.drsWaitMs ?? 15_000;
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
        // Step 1: Broadcast IRL-style Playing XI & Impact Bench showcase cards sequentially to halve peak canvas/portrait RAM
        const homeResolved = resolveLineup(homeTeam);
        const awayResolved = resolveLineup(awayTeam);
        const homeFormMap = new Map(homeTeam.roster.map((r) => [r.playerId, clampFormTier(r.formTier)]));
        const awayFormMap = new Map(awayTeam.roster.map((r) => [r.playerId, clampFormTier(r.formTier)]));
        const homeXiPng = await renderTeamLineupShowcaseCard({
            code: homeTeam.code,
            name: homeTeam.name,
            colorHex: homeTeam.colorHex,
            logoUrl: homeTeam.logoUrl,
            subtitle: `VS ${awayTeam.code} • ${venue} • AVG OVR ${session.homeAvgOvr}`,
            badgeText: `${homeTeam.code} PLAYING XI`,
            xi: mapPlayersToLineupCard(homeResolved.xi, {
                captainId: homeResolved.captain?.id ?? homeTeam.captainPlayerId,
                viceCaptainId: homeTeam.viceCaptainPlayerId,
                keeperId: homeResolved.keeper?.id ?? homeTeam.wicketkeeperPlayerId,
                formTierByPlayerId: homeFormMap,
            }),
            subs: mapPlayersToLineupCard(homeResolved.subs, { formTierByPlayerId: homeFormMap }),
        }).catch(() => null);
        const awayXiPng = await renderTeamLineupShowcaseCard({
            code: awayTeam.code,
            name: awayTeam.name,
            colorHex: awayTeam.colorHex,
            logoUrl: awayTeam.logoUrl,
            subtitle: `AT ${venue} • VS ${homeTeam.code} • AVG OVR ${session.awayAvgOvr}`,
            badgeText: `${awayTeam.code} PLAYING XI`,
            xi: mapPlayersToLineupCard(awayResolved.xi, {
                captainId: awayResolved.captain?.id ?? awayTeam.captainPlayerId,
                viceCaptainId: awayTeam.viceCaptainPlayerId,
                keeperId: awayResolved.keeper?.id ?? awayTeam.wicketkeeperPlayerId,
                formTierByPlayerId: awayFormMap,
            }),
            subs: mapPlayersToLineupCard(awayResolved.subs, { formTierByPlayerId: awayFormMap }),
        }).catch(() => null);
        const xiEmbeds = [];
        const xiFiles = [];
        if (homeXiPng) {
            const att = new AttachmentBuilder(homeXiPng, { name: `${homeTeam.code.toLowerCase()}_playing_xi.png` });
            xiFiles.push(att);
            xiEmbeds.push(new EmbedBuilder()
                .setColor(homeTeam.colorHex)
                .setTitle(`${homeTeam.emoji} ${homeTeam.name} — Official Matchday Playing XI`)
                .setImage(`attachment://${homeTeam.code.toLowerCase()}_playing_xi.png`));
        }
        if (awayXiPng) {
            const att = new AttachmentBuilder(awayXiPng, { name: `${awayTeam.code.toLowerCase()}_playing_xi.png` });
            xiFiles.push(att);
            xiEmbeds.push(new EmbedBuilder()
                .setColor(awayTeam.colorHex)
                .setTitle(`${awayTeam.emoji} ${awayTeam.name} — Official Matchday Playing XI`)
                .setImage(`attachment://${awayTeam.code.toLowerCase()}_playing_xi.png`));
        }
        if (xiEmbeds.length > 0) {
            await channel.send({ embeds: xiEmbeds, files: xiFiles }).catch(() => { });
            await sleep(Math.min(1800, overDelay + 500));
        }
        // Step 2: Broadcast Pitch Report, Weather, 5-Tier Matchday Conditions & COIN TOSS
        const ctrl = session.controlState;
        const pitchInfo = PITCH_DESCRIPTIONS[ctrl.pitchType] || PITCH_DESCRIPTIONS.BALANCED;
        const tossCode = session.tossWinner.id === homeTeam.id ? homeTeam.code : awayTeam.code;
        const tossEmoji = session.tossWinner.id === homeTeam.id ? homeTeam.emoji : awayTeam.emoji;
        const ppInit = getPowerplayOversCount(ctrl.maxOversPerSide);
        const kickoffEmbed = new EmbedBuilder()
            .setColor('#38BDF8')
            .setTitle(`🪙 COIN TOSS & BROADCAST | ${opts.matchLabel}: ${homeTeam.emoji} ${homeTeam.code} vs ${awayTeam.emoji} ${awayTeam.code}`)
            .setDescription([
            `🏟️ **${venue}** • ${pitchInfo.emoji} **${pitchInfo.label}**`,
            `${ctrl.weatherLabel}${ctrl.dewActive ? ' • 💧 Dew Active' : ''} • 🧑‍⚖️ Umpire: **${ctrl.umpireLabel}**`,
            `📊 **Effective XI OVR:** ${homeTeam.code} **${session.homeAvgOvr}** (${session.homeFormTag}) vs ${awayTeam.code} **${session.awayAvgOvr}** (${session.awayFormTag})`,
            `🪙 **TOSS RESULT:** ${tossEmoji} **${tossCode}** won the toss & elected to **${session.tossDecision}** first! • Powerplay: **Overs 1–${ppInit}** (Max 2 outside ring)`,
            `🔊 *Enabled: **2D Replay & Field-Shift GIFs**, **5-Tier Conditions**, **Ball Aging**, **Pre-Set/On-Spot Tactics**, **Timeouts**, **DRS**, & **DLS**!*`,
        ].join('\n'));
        await channel.send({ embeds: [kickoffEmbed, buildPlayerConditionsEmbed(session)] });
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
                        waitMs: timeoutWaitMs,
                    });
                }
            }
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
export async function publishSeasonCalendarToChannel(client, guildId, seasonId) {
    const [cfg, season, teams, fixtures] = await Promise.all([
        prisma.guildConfig.findUnique({ where: { guildId }, select: { calendarChannelId: true } }),
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.franchiseTeam.findMany({
            where: { seasonId },
            select: { code: true, emoji: true, leagueGroup: true, stadiumChannelId: true, homeVenue: true },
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
    let calChannelId = cfg?.calendarChannelId || null;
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
    const botId = client.user?.id;
    if (botId && calCh.messages?.fetch) {
        const oldMsgs = await calCh.messages.fetch({ limit: 25 }).catch(() => null);
        if (oldMsgs) {
            for (const m of oldMsgs.values()) {
                if (m.author.id === botId)
                    await m.delete().catch(() => { });
            }
        }
    }
    const g1 = teams.filter((t) => t.leagueGroup === 'G1');
    const g2 = teams.filter((t) => t.leagueGroup === 'G2');
    const groupedDesc = g1.length > 0 && g2.length > 0
        ? `🔹 **Group 1:** ${g1.map((t) => `${t.emoji}${t.code}`).join(' • ')}\n` +
            `🔸 **Group 2:** ${g2.map((t) => `${t.emoji}${t.code}`).join(' • ')}\n` +
            `*Format: 2× Own Group + 1× Opposite Group = 16 matches/team • Top 3/group reach Page-Playoffs!*\n\n`
        : '';
    const stadiumLines = teams
        .map((t) => `${t.emoji} **${t.code}:** ${t.stadiumChannelId ? `<#${t.stadiumChannelId}>` : t.homeVenue}`)
        .join('\n');
    const mdNumbers = Array.from(new Set(fixtures.map((f) => f.matchday))).sort((a, b) => a - b);
    const activeMd = await resolveActiveMatchday(seasonId);
    const mdFixtures = fixtures.filter((f) => f.matchday === activeMd);
    const mdOverviewLines = mdNumbers.slice(0, 20).map((md) => {
        const list = fixtures.filter((f) => f.matchday === md);
        const doneCount = list.filter((f) => f.status === 'COMPLETED').length;
        const stageTags = Array.from(new Set(list.map((f) => formatFixtureStageLabel(f.stage)))).join('/');
        const icon = doneCount === list.length ? '✅' : md === activeMd ? '🟢' : '🗓️';
        return `${icon} **MD ${String(md).padStart(2, '0')}** [${stageTags}]: ${doneCount}/${list.length} played — \`-fixtures ${md}\``;
    });
    const autopilotLine = season.autoPilotEnabled
        ? `\n🤖 **Autopilot Mode:** 🟢 **ON** (${season.autoMatchMode} • ${Math.round(season.liveOverGapMs / 1000)}s/over, ${(season.liveBallGapMs / 1000).toFixed(1)}s/ball • Every **${season.autoMatchIntervalMins}m**` +
            (season.autoNextMatchAt ? ` • Next: <t:${Math.floor(season.autoNextMatchAt.getTime() / 1000)}:R>` : '') +
            ')'
        : `\n🤖 **Autopilot Mode:** ⚪ OFF *(/schedule autopilot)*`;
    const calEmbed = new EmbedBuilder()
        .setColor('#38BDF8')
        .setTitle(`📅 ${season.name} — Official Season Calendar & Stadiums`)
        .setDescription(groupedDesc +
        `**Quick Commands:** \`-fixtures <md>\` • \`-fixtures mine\` • \`/schedule bracket\` • \`/standings\`` +
        autopilotLine)
        .addFields({
        name: `🗓️ Season Matchdays (${fixtures.length} Matches)`,
        value: mdOverviewLines.join('\n').slice(0, 1020) || '*No fixtures generated yet (`/schedule generate`).*',
    }, {
        name: '🏟️ Official Home Stadium Channels (Where Matches Broadcast Live)',
        value: stadiumLines.slice(0, 1020) || '*Run `/setup` to generate stadium channels.*',
    })
        .setTimestamp();
    const mdLines = mdFixtures.map((f) => {
        const stTag = f.homeTeam.stadiumChannelId ? `<#${f.homeTeam.stadiumChannelId}>` : f.venue;
        const score = f.status === 'COMPLETED'
            ? `✅ ${f.homeTeam.code} ${f.homeRuns}/${f.homeWickets} vs ${f.awayTeam.code} ${f.awayRuns}/${f.awayWickets} (*${f.winMargin}*)`
            : `${f.homeTeam.emoji} **${f.homeTeam.code}** vs ${f.awayTeam.emoji} **${f.awayTeam.code}**`;
        return `**#${f.matchNumber}** [${formatFixtureStageLabel(f.stage)}] ${score} • 🏟️ ${stTag}`;
    });
    const activeEmbed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle(`🟢 Matchday ${activeMd} Spotlight — ${season.name}`)
        .setDescription(mdLines.join('\n').slice(0, 4000) || '*No fixtures on this Matchday yet.*');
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
    await calCh.send({ embeds: [calEmbed, activeEmbed], components: [navRow] }).catch(() => { });
    return { ok: true, channelId: calChannelId };
}
async function postOfficialResultSummaryFeed(opts) {
    const guild = await opts.client.guilds.fetch(opts.guildId).catch(() => null);
    if (!guild)
        return;
    const resultsCh = guild.channels.cache.find((c) => c.isTextBased() &&
        ['fixtures-and-results', 'results', 'match-results'].includes(c.name.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '')));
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
    if (opts.liveMode && targetChannel) {
        await targetChannel
            .send({
            content: `🏟️ **MATCHDAY LIVE AT ${venue.toUpperCase()}!** — ${kickoffMentions}`,
            allowedMentions: { roles: allowedRoleIds },
        })
            .catch(() => { });
        const { finalEmbed, sim, resultThreadId } = await runLiveInteractiveMatch({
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
            overDelayMs: season?.liveOverGapMs ?? 12_000,
            deathBallDelayMs: season?.liveBallGapMs ?? 3_500,
            inningsBreakMs: season?.inningsBreakMs ?? 30_000,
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
            }).catch(() => { });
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
    if (targetChannel) {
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
        }).catch(() => { });
        if (!opts.skipCalendarSync) {
            await publishSeasonCalendarToChannel(opts.client, guildId, opts.seasonId).catch(() => { });
        }
    }
    return {
        success: true,
        message: targetChannelId ? `✅ Match simulated & posted in <#${targetChannelId}>!` : '✅ Match simulated!',
        embed: finalEmbed,
        sim,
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
