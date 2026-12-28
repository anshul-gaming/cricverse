import { AttachmentBuilder, EmbedBuilder, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { logger } from '../utils/logger.js';
import { computeNetRunRate, formatNrr } from '../utils/formatters.js';
import { renderIplPlayerStatsCard } from '../renderers/statsAndPlayerRenderer.js';
import { renderIplTableCard } from '../renderers/tableAndFixturesRenderer.js';
import { renderNewspaperFrontPage, resolveNewspaperVariant, } from '../renderers/newspaperRenderer.js';
import { loadPlayerPortraitImage } from './playerImageService.js';
import { loadTeamLogoImage } from '../utils/teamAssets.js';
import { clampFormTier, computePlayerMatchImpactRating } from './formService.js';
function safeParseScorecard(raw) {
    if (!raw)
        return null;
    try {
        const obj = JSON.parse(raw);
        if (obj?.innings1 && obj?.innings2)
            return obj;
    }
    catch { }
    return null;
}
function parseFormList(raw) {
    if (!raw)
        return [];
    try {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
    }
    catch {
        return [];
    }
}
async function resolveChannelByIdOrSlugs(client, guildId, configuredId, slugs) {
    if (configuredId) {
        const fetched = await client.channels.fetch(configuredId).catch(() => null);
        if (fetched && 'send' in fetched)
            return fetched;
    }
    const guild = await client.guilds.fetch(guildId).catch(() => null);
    if (!guild)
        return null;
    const hit = guild.channels.cache.find((c) => {
        if (!c.isTextBased())
            return false;
        const norm = c.name.toLowerCase().replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '');
        return slugs.some((s) => norm === s || norm.endsWith(s));
    });
    return hit && 'send' in hit ? hit : null;
}
export async function computeTeamH2H(guildId, seasonId, teamCodeA, teamCodeB) {
    const [teamA, teamB, completedMatches] = await Promise.all([
        prisma.franchiseTeam.findUnique({ where: { seasonId_code: { seasonId, code: teamCodeA } } }),
        prisma.franchiseTeam.findUnique({ where: { seasonId_code: { seasonId, code: teamCodeB } } }),
        prisma.matchFixture.findMany({
            where: {
                guildId,
                status: 'COMPLETED',
                stage: { not: 'FRIENDLY' },
                OR: [
                    { homeTeam: { code: teamCodeA }, awayTeam: { code: teamCodeB } },
                    { homeTeam: { code: teamCodeB }, awayTeam: { code: teamCodeA } },
                ],
            },
            select: {
                seasonId: true,
                matchNumber: true,
                matchday: true,
                homeTeamId: true,
                winnerTeamId: true,
                winMargin: true,
                homeRuns: true,
                homeWickets: true,
                awayRuns: true,
                awayWickets: true,
                homeTeam: { select: { code: true, name: true, emoji: true } },
                awayTeam: { select: { code: true, name: true, emoji: true } },
            },
            orderBy: [{ playedAt: 'desc' }, { matchNumber: 'desc' }],
        }),
    ]);
    let winsA = 0;
    let winsB = 0;
    let superOverWinsA = 0;
    let superOverWinsB = 0;
    let highestA = null;
    let highestB = null;
    for (const m of completedMatches) {
        const aIsHome = m.homeTeam.code === teamCodeA;
        const runsA = aIsHome ? m.homeRuns ?? 0 : m.awayRuns ?? 0;
        const wktsA = aIsHome ? m.homeWickets ?? 0 : m.awayWickets ?? 0;
        const runsB = aIsHome ? m.awayRuns ?? 0 : m.homeRuns ?? 0;
        const wktsB = aIsHome ? m.awayWickets ?? 0 : m.homeWickets ?? 0;
        if (!highestA || runsA > highestA.runs) {
            highestA = { score: `${runsA}/${wktsA}`, runs: runsA, seasonId: m.seasonId, matchNumber: m.matchNumber };
        }
        if (!highestB || runsB > highestB.runs) {
            highestB = { score: `${runsB}/${wktsB}`, runs: runsB, seasonId: m.seasonId, matchNumber: m.matchNumber };
        }
        const winnerCode = m.winnerTeamId === m.homeTeamId ? m.homeTeam.code : m.awayTeam.code;
        const isSo = (m.winMargin || '').toLowerCase().includes('super over');
        if (winnerCode === teamCodeA) {
            winsA++;
            if (isSo)
                superOverWinsA++;
        }
        else if (winnerCode === teamCodeB) {
            winsB++;
            if (isSo)
                superOverWinsB++;
        }
    }
    return {
        teamA,
        teamB,
        totalMatches: completedMatches.length,
        seasonMatches: completedMatches.filter((m) => m.seasonId === seasonId).length,
        winsA,
        winsB,
        superOverWinsA,
        superOverWinsB,
        highestA,
        highestB,
        recent: completedMatches.slice(0, 6),
    };
}
export async function computeSeasonRecords(seasonId) {
    const [fixtures, playerStats] = await Promise.all([
        prisma.matchFixture.findMany({
            where: { seasonId, status: 'COMPLETED', stage: { not: 'FRIENDLY' } },
            select: {
                matchNumber: true,
                homeTeamId: true,
                winnerTeamId: true,
                winMargin: true,
                homeRuns: true,
                homeWickets: true,
                awayRuns: true,
                awayWickets: true,
                scorecardJson: true,
                homeTeam: { select: { code: true, emoji: true } },
                awayTeam: { select: { code: true, emoji: true } },
            },
            orderBy: { matchNumber: 'asc' },
        }),
        prisma.seasonPlayerStat.findMany({
            where: { seasonId },
            include: {
                player: { select: { name: true } },
                team: { select: { code: true } },
            },
        }),
    ]);
    let highestTeamTotal = null;
    let lowestAllOutOrFullTotal = null;
    let highestMatchAgg = null;
    let biggestRunMargin = null;
    let biggestWktMargin = null;
    let bestBatterInnings = null;
    let mostSixesInnings = null;
    let bestBowlerSpell = null;
    for (const f of fixtures) {
        const hRuns = f.homeRuns ?? 0;
        const hWkts = f.homeWickets ?? 0;
        const aRuns = f.awayRuns ?? 0;
        const aWkts = f.awayWickets ?? 0;
        if (!highestTeamTotal || hRuns > highestTeamTotal.runs) {
            highestTeamTotal = { teamCode: f.homeTeam.code, vsCode: f.awayTeam.code, runs: hRuns, wkts: hWkts, matchNo: f.matchNumber };
        }
        if (aRuns > highestTeamTotal.runs) {
            highestTeamTotal = { teamCode: f.awayTeam.code, vsCode: f.homeTeam.code, runs: aRuns, wkts: aWkts, matchNo: f.matchNumber };
        }
        if (hWkts >= 10 || hRuns > 0) {
            if (!lowestAllOutOrFullTotal || (hWkts >= 10 && hRuns < lowestAllOutOrFullTotal.runs) || (lowestAllOutOrFullTotal.wkts < 10 && hRuns < lowestAllOutOrFullTotal.runs)) {
                lowestAllOutOrFullTotal = { teamCode: f.homeTeam.code, vsCode: f.awayTeam.code, runs: hRuns, wkts: hWkts, matchNo: f.matchNumber };
            }
        }
        if (aWkts >= 10) {
            if (!lowestAllOutOrFullTotal || aRuns < lowestAllOutOrFullTotal.runs) {
                lowestAllOutOrFullTotal = { teamCode: f.awayTeam.code, vsCode: f.homeTeam.code, runs: aRuns, wkts: aWkts, matchNo: f.matchNumber };
            }
        }
        const agg = hRuns + aRuns;
        if (!highestMatchAgg || agg > highestMatchAgg.totalRuns) {
            highestMatchAgg = { label: `${f.homeTeam.code} vs ${f.awayTeam.code}`, totalRuns: agg, matchNo: f.matchNumber };
        }
        const marginStr = f.winMargin || '';
        const runMatch = marginStr.match(/by\s+(\d+)\s+runs?/i);
        const wktMatch = marginStr.match(/by\s+(\d+)\s+wkts?/i);
        const winCode = f.winnerTeamId === f.homeTeamId ? f.homeTeam.code : f.awayTeam.code;
        const loseCode = f.winnerTeamId === f.homeTeamId ? f.awayTeam.code : f.homeTeam.code;
        if (runMatch) {
            const mRuns = Number(runMatch[1]);
            if (!biggestRunMargin || mRuns > biggestRunMargin.runs) {
                biggestRunMargin = { winnerCode: winCode, loserCode: loseCode, runs: mRuns, text: marginStr, matchNo: f.matchNumber };
            }
        }
        if (wktMatch) {
            const mWkts = Number(wktMatch[1]);
            if (!biggestWktMargin || mWkts > biggestWktMargin.wkts) {
                biggestWktMargin = { winnerCode: winCode, loserCode: loseCode, wkts: mWkts, text: marginStr, matchNo: f.matchNumber };
            }
        }
        const sc = safeParseScorecard(f.scorecardJson);
        if (sc) {
            for (const inn of [sc.innings1, sc.innings2]) {
                for (const b of inn.battingCard) {
                    if (!bestBatterInnings || b.runs > bestBatterInnings.runs || (b.runs === bestBatterInnings.runs && b.balls < bestBatterInnings.balls)) {
                        bestBatterInnings = { name: b.name, teamCode: inn.battingTeamCode, runs: b.runs, balls: b.balls, sixes: b.sixes, matchNo: f.matchNumber };
                    }
                    if (!mostSixesInnings || b.sixes > mostSixesInnings.sixes || (b.sixes === mostSixesInnings.sixes && b.runs > mostSixesInnings.runs)) {
                        mostSixesInnings = { name: b.name, teamCode: inn.battingTeamCode, sixes: b.sixes, runs: b.runs, balls: b.balls, matchNo: f.matchNumber };
                    }
                }
                for (const bw of inn.bowlingCard) {
                    const better = !bestBowlerSpell ||
                        bw.wickets > bestBowlerSpell.wkts ||
                        (bw.wickets === bestBowlerSpell.wkts && bw.runsConceded < bestBowlerSpell.runs);
                    if (better) {
                        bestBowlerSpell = {
                            name: bw.name,
                            teamCode: inn.bowlingTeamCode,
                            wkts: bw.wickets,
                            runs: bw.runsConceded,
                            balls: bw.balls,
                            matchNo: f.matchNumber,
                        };
                    }
                }
            }
        }
    }
    const totalHundreds = playerStats.reduce((s, p) => s + p.hundreds, 0);
    const totalFifties = playerStats.reduce((s, p) => s + p.fifties, 0);
    const totalFiveFers = playerStats.reduce((s, p) => s + p.fiveWickets, 0);
    const totalSixes = playerStats.reduce((s, p) => s + p.sixes, 0);
    const totalFours = playerStats.reduce((s, p) => s + p.fours, 0);
    return {
        matchesCompleted: fixtures.length,
        highestTeamTotal,
        lowestAllOutOrFullTotal,
        highestMatchAgg,
        biggestRunMargin,
        biggestWktMargin,
        bestBatterInnings,
        mostSixesInnings,
        bestBowlerSpell,
        milestones: { totalHundreds, totalFifties, totalFiveFers, totalSixes, totalFours },
    };
}
export async function computeExpandedSeasonAwards(seasonId) {
    const [stats, teams] = await Promise.all([
        prisma.seasonPlayerStat.findMany({
            where: { seasonId },
            include: { player: true, team: true },
        }),
        prisma.franchiseTeam.findMany({ where: { seasonId } }),
    ]);
    const orangeCap = [...stats].filter((s) => s.runs > 0).sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)[0] || null;
    const purpleCap = [...stats].filter((s) => s.wickets > 0).sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0] || null;
    const seasonMvp = [...stats].filter((s) => s.mvpPoints > 0).sort((a, b) => b.mvpPoints - a.mvpPoints)[0] || null;
    const mostSixes = [...stats].filter((s) => s.sixes > 0).sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0] || null;
    const mostPotm = [...stats].filter((s) => s.potmAwards > 0).sort((a, b) => b.potmAwards - a.potmAwards || b.mvpPoints - a.mvpPoints)[0] || null;
    const superStriker = [...stats]
        .filter((s) => s.ballsFaced >= 30)
        .sort((a, b) => b.runs / b.ballsFaced - a.runs / a.ballsFaced || b.runs - a.runs)[0] || null;
    const bestEconomy = [...stats]
        .filter((s) => s.ballsBowled >= 36)
        .sort((a, b) => a.runsConceded / a.ballsBowled - b.runsConceded / b.ballsBowled || b.wickets - a.wickets)[0] || null;
    const bestFigures = [...stats]
        .filter((s) => s.bestWickets > 0)
        .sort((a, b) => b.bestWickets - a.bestWickets || a.bestRuns - b.bestRuns)[0] || null;
    const bestTeamNrr = [...teams]
        .filter((t) => t.played > 0)
        .map((t) => ({ team: t, nrr: computeNetRunRate(t.runsScored, t.ballsFaced, t.runsConceded, t.ballsBowled) }))
        .sort((a, b) => b.team.points - a.team.points || b.nrr - a.nrr)[0] || null;
    return {
        orangeCap,
        purpleCap,
        seasonMvp,
        mostSixes,
        mostPotm,
        superStriker,
        bestEconomy,
        bestFigures,
        bestTeamNrr,
    };
}
export async function buildMatchdayDigestAndPotd(seasonId, matchday, variantRaw) {
    const [season, mdFixtures, nextFixtures, allTeams] = await Promise.all([
        prisma.leagueSeason.findUnique({ where: { id: seasonId } }),
        prisma.matchFixture.findMany({
            where: { seasonId, matchday, status: 'COMPLETED', stage: { not: 'FRIENDLY' } },
            include: { homeTeam: true, awayTeam: true },
            orderBy: { matchNumber: 'asc' },
        }),
        prisma.matchFixture.findMany({
            where: { seasonId, status: 'SCHEDULED' },
            include: { homeTeam: true, awayTeam: true },
            orderBy: [{ matchday: 'asc' }, { matchNumber: 'asc' }],
            take: 6,
        }),
        prisma.franchiseTeam.findMany({ where: { seasonId } }),
    ]);
    if (!season || mdFixtures.length === 0)
        return null;
    const mdPerfList = [];
    for (const f of mdFixtures) {
        const sc = safeParseScorecard(f.scorecardJson);
        if (!sc)
            continue;
        const perPlayer = new Map();
        for (const inn of [sc.innings1, sc.innings2]) {
            for (const b of inn.battingCard) {
                const cur = perPlayer.get(b.playerId) || {
                    playerId: b.playerId,
                    name: b.name,
                    teamCode: inn.battingTeamCode,
                    teamId: inn.battingTeamId,
                    runs: 0,
                    ballsFaced: 0,
                    fours: 0,
                    sixes: 0,
                    out: false,
                    wickets: 0,
                    ballsBowled: 0,
                    runsConceded: 0,
                    maidens: 0,
                };
                cur.runs += b.runs;
                cur.ballsFaced += b.balls;
                cur.fours += b.fours;
                cur.sixes += b.sixes;
                cur.out = b.out;
                perPlayer.set(b.playerId, cur);
            }
            for (const bw of inn.bowlingCard) {
                const cur = perPlayer.get(bw.playerId) || {
                    playerId: bw.playerId,
                    name: bw.name,
                    teamCode: inn.bowlingTeamCode,
                    teamId: inn.bowlingTeamId,
                    runs: 0,
                    ballsFaced: 0,
                    fours: 0,
                    sixes: 0,
                    out: false,
                    wickets: 0,
                    ballsBowled: 0,
                    runsConceded: 0,
                    maidens: 0,
                };
                cur.wickets += bw.wickets;
                cur.ballsBowled += bw.balls;
                cur.runsConceded += bw.runsConceded;
                cur.maidens += bw.maidens;
                perPlayer.set(bw.playerId, cur);
            }
        }
        for (const p of perPlayer.values()) {
            const wonMatch = f.winnerTeamId === p.teamId;
            const isPotm = f.potmPlayerId === p.playerId;
            const rated = computePlayerMatchImpactRating({
                ...p,
                catches: 0,
                stumpings: 0,
                runOuts: 0,
                isPotm,
                wonMatch,
            });
            mdPerfList.push({
                playerId: p.playerId,
                name: p.name,
                teamCode: p.teamCode,
                teamId: p.teamId,
                rating: rated.rating,
                summary: rated.summary,
                wonMatch,
                isPotm,
                runs: p.runs,
                ballsFaced: p.ballsFaced,
                wickets: p.wickets,
                runsConceded: p.runsConceded,
                catches: 0,
            });
        }
    }
    mdPerfList.sort((a, b) => b.rating - a.rating || Number(b.isPotm) - Number(a.isPotm));
    const potd = mdPerfList[0] || null;
    const top5 = mdPerfList.slice(0, 5);
    const bottom3 = mdPerfList.filter((x) => x.ballsFaced >= 5 || x.runsConceded >= 24).slice(-3).reverse();
    let potdPng = null;
    let potdEmbed = null;
    let potdPortrait = null;
    let potdTeamLogo = null;
    let potdTeamObj = null;
    if (potd) {
        const [player, rosterEntry, team] = await Promise.all([
            prisma.cricketPlayer.findUnique({ where: { id: potd.playerId } }),
            prisma.teamRosterPlayer.findUnique({ where: { seasonId_playerId: { seasonId, playerId: potd.playerId } } }),
            prisma.franchiseTeam.findUnique({ where: { id: potd.teamId } }),
        ]);
        potdTeamObj = team;
        if (player) {
            [potdPortrait, potdTeamLogo, potdPng] = await Promise.all([
                loadPlayerPortraitImage(player.name).catch(() => null),
                team ? loadTeamLogoImage(team.code, team.logoUrl).catch(() => null) : Promise.resolve(null),
                renderIplPlayerStatsCard({
                    player,
                    teamCode: team?.code || potd.teamCode,
                    teamName: team?.name || potd.teamCode,
                    teamLogoUrl: team?.logoUrl || null,
                    priceLakhs: rosterEntry?.priceLakhs || null,
                    formTier: rosterEntry ? clampFormTier(rosterEntry.formTier) : null,
                }).catch(() => null),
            ]);
            potdEmbed = new EmbedBuilder()
                .setColor('#F59E0B')
                .setTitle(`🌟 PLAYER OF MATCHDAY ${matchday} — ${player.name} (${team?.code || potd.teamCode})`)
                .setDescription(`**Matchday Impact Rating:** **${potd.rating.toFixed(1)}/10** • **Line:** **${potd.summary}**\n` +
                `Crown performance across all ${mdFixtures.length} Matchday ${matchday} fixtures!`);
            if (potdPng)
                potdEmbed.setImage('attachment://potd_card.png');
        }
    }
    const standingsRanked = allTeams
        .map((t) => ({
        code: t.code,
        emoji: t.emoji,
        leagueGroup: t.leagueGroup,
        points: t.points,
        won: t.won,
        lost: t.lost,
        nrr: computeNetRunRate(t.runsScored, t.ballsFaced, t.runsConceded, t.ballsBowled),
    }))
        .sort((a, b) => b.points - a.points || b.nrr - a.nrr);
    const g1Top = standingsRanked.filter((t) => t.leagueGroup === 'G1').slice(0, 3);
    const g2Top = standingsRanked.filter((t) => t.leagueGroup === 'G2').slice(0, 3);
    const standingsNote = g1Top.length > 0 && g2Top.length > 0
        ? `🔹 **G1 Top 3:** ${g1Top.map((t, i) => `${i + 1}.${t.emoji}${t.code} (${t.points})`).join(' • ')}\n` +
            `🔸 **G2 Top 3:** ${g2Top.map((t, i) => `${i + 1}.${t.emoji}${t.code} (${t.points})`).join(' • ')}`
        : standingsRanked.slice(0, 4).map((t, i) => `${i + 1}.${t.emoji}**${t.code}** ${t.points}pts (\`${formatNrr(t.nrr)}\`)`).join(' • ');
    const resultsLines = mdFixtures.map((f) => `• **#${f.matchNumber}** ${f.homeTeam.code} ${f.homeRuns}/${f.homeWickets} vs ${f.awayTeam.code} ${f.awayRuns}/${f.awayWickets} — *${f.winMargin}*`);
    const nextMd = nextFixtures[0]?.matchday;
    const nextLines = nextFixtures
        .filter((f) => f.matchday === nextMd)
        .slice(0, 6)
        .map((f) => `• **#${f.matchNumber}** ${f.homeTeam.emoji}${f.homeTeam.code} vs ${f.awayTeam.emoji}${f.awayTeam.code}`);
    const digestEmbed = new EmbedBuilder()
        .setColor('#38BDF8')
        .setTitle(`📰 CRICVERSE DAILY DIGEST — MATCHDAY ${matchday} RECAP`)
        .setDescription(resultsLines.join('\n').slice(0, 1200))
        .addFields({
        name: `⭐ Top ${top5.length} Stars of Matchday ${matchday}`,
        value: top5
            .map((p, i) => `${i + 1}. **${p.name}** (${p.teamCode}) — **${p.rating.toFixed(1)}/10** (${p.summary})`)
            .join('\n') || '*None*',
    }, {
        name: '📉 Tough Outings',
        value: bottom3
            .map((p) => `• **${p.name}** (${p.teamCode}) — **${p.rating.toFixed(1)}/10** (${p.summary})`)
            .join('\n') || '*No heavy flops recorded.*',
    }, {
        name: '📊 Title & Playoff Race',
        value: standingsNote || '*Pending*',
    })
        .setTimestamp();
    if (nextLines.length > 0 && nextMd) {
        digestEmbed.addFields({ name: `🔥 Next Up — Matchday ${nextMd}`, value: nextLines.join('\n') });
    }
    const gCfg = await prisma.guildConfig
        .findUnique({ where: { guildId: season.guildId }, select: { newspaperEnabled: true } })
        .catch(() => null);
    const vLow = (variantRaw || '').trim().toLowerCase();
    const forceOff = ['off', 'none', 'legacy', 'previous', 'disable', 'false'].includes(vLow);
    const forceOn = Boolean(vLow && !forceOff);
    const useNewspaper = forceOff ? false : forceOn ? true : gCfg?.newspaperEnabled !== false;
    const isPlayoffRound = mdFixtures.some((f) => ['QUALIFIER_1', 'ELIMINATOR_1', 'ELIMINATOR_2', 'ELIMINATOR_SF', 'ELIMINATOR', 'QUALIFIER_2', 'FINAL'].includes(f.stage));
    const resolvedVariant = resolveNewspaperVariant(variantRaw, isPlayoffRound ? 2 : Math.max(0, matchday - 1));
    const topStarSurname = potd ? potd.name.split(/\s+/).slice(-1)[0].toUpperCase() : '';
    const wireStandingsLines = standingsRanked
        .slice(0, 3)
        .map((t, i) => `#${i + 1} ${t.code} (${t.points}pts · ${t.won}W-${t.lost}L · NRR ${formatNrr(t.nrr)})`);
    if (nextMd && nextFixtures[0]) {
        wireStandingsLines.push(`NEXT MD ${nextMd}: ${nextFixtures[0].homeTeam.code} vs ${nextFixtures[0].awayTeam.code} (+${Math.max(0, nextFixtures.filter((x) => x.matchday === nextMd).length - 1)} more)`);
    }
    const newspaperPng = useNewspaper
        ? await renderNewspaperFrontPage({
            variant: resolvedVariant,
            masthead: 'THE CRICVERSE GAZETTE',
            volumeText: `Vol. ${season.seasonNumber}, No. ${matchday}`,
            ribbonTitle: isPlayoffRound ? 'PLAYOFF FINALS CHRONICLE' : 'THE MATCHDAY ARCHIVES',
            editionText: `MATCHDAY ${String(matchday).padStart(2, '0')} EDITION`,
            headlineTop: isPlayoffRound ? 'PLAYOFFS CLIMAX' : `MATCHDAY ${matchday} ACTION`,
            headlineMain: potd ? `${topStarSurname} SHINES!` : 'CHAOS ON DECK!',
            subhead: potd
                ? `${potd.name.toUpperCase()} FIRES ${potd.summary.toUpperCase()} FOR ${potd.teamCode}!`
                : `${mdFixtures.length} HIGH-STAKES FIXTURES RESHAPE THE SEASON TABLE!`,
            kicker: `CROWN PERFORMANCE IN ${season.name.toUpperCase()} MD ${matchday}.`,
            bodyText: potd
                ? `${potd.name} powered ${potdTeamObj?.name || potd.teamCode} on Matchday ${matchday} with a clinical ${potd.summary}, posting ${potd.rating.toFixed(1)}/10 impact as ${top5[1]?.name || 'rivals'} battled across ${mdFixtures.length} fixtures.`
                : `${mdFixtures.length} fiercely contested Matchday ${matchday} fixtures shook up both conference tables as contenders chased playoff berths.`,
            detailsTitle: 'MATCHDAY LEDGER',
            detailsRows: [
                { label: 'SEASON', value: season.name },
                { label: 'TOP STAR', value: potd ? `${potd.name} (${potd.teamCode})` : 'MATCHDAY XI' },
                { label: 'KEY LINE', value: potd?.summary || `${mdFixtures.length} MATCHES PLAYED` },
                { label: 'IMPACT', value: potd ? `${potd.rating.toFixed(1)} / 10 MVP` : `${standingsRanked[0]?.code || 'IPL'} LEADS`, highlight: true },
            ],
            heroImage: potdPortrait,
            emblemImage: potdTeamLogo,
            emblemFallback: potd?.teamCode || 'IPL',
            photoCaption: potd ? `PLAYER OF MATCHDAY ${matchday} • ${potd.name} (${potd.teamCode})` : `CRICVERSE OFFICIAL MATCHDAY ${matchday}`,
            leftWireTitle: 'MATCHDAY SCORELINES',
            leftWireLines: mdFixtures.slice(0, 4).map((f) => `#${f.matchNumber} ${f.homeTeam.code} ${f.homeRuns}/${f.homeWickets} v ${f.awayTeam.code} ${f.awayRuns}/${f.awayWickets} - ${f.winMargin || 'FT'}`),
            rightWireTitle: 'TITLE RACE & NEXT UP',
            rightWireLines: wireStandingsLines,
            footerImprint: `THE CRICVERSE GAZETTE • ${season.name.toUpperCase()} • PRINTED BY CRICVERSE PRESS`,
        }).catch(() => null)
        : null;
    if (newspaperPng) {
        digestEmbed.setImage('attachment://matchday_gazette.png');
    }
    return { digestEmbed, newspaperPng, potdEmbed, potdPng };
}
export async function postMatchdayStandingsAndDigest(opts) {
    const [cfg, season] = await Promise.all([
        prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } }),
        prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } }),
    ]);
    if (!season)
        return { standingsPosted: false, digestPosted: false };
    const [standingsCh, announcementsCh] = await Promise.all([
        resolveChannelByIdOrSlugs(opts.client, opts.guildId, season.standingsChannelId || cfg?.standingsChannelId, ['points-table-and-caps', 'points-table']),
        resolveChannelByIdOrSlugs(opts.client, opts.guildId, cfg?.announcementChannelId, ['announcements']),
    ]);
    let standingsPosted = false;
    let digestPosted = false;
    const [teams, awards, digest] = await Promise.all([
        prisma.franchiseTeam.findMany({ where: { seasonId: opts.seasonId } }),
        computeExpandedSeasonAwards(opts.seasonId),
        opts.skipDigest ? Promise.resolve(null) : buildMatchdayDigestAndPotd(opts.seasonId, opts.matchday),
    ]);
    if (!opts.skipStandings) {
        if (!standingsCh) {
            logger.warn({ guildId: opts.guildId, seasonId: opts.seasonId, matchday: opts.matchday }, 'Standings channel not found; skipped points table post');
        }
        else {
            const mappedRows = teams
                .map((t) => ({
                code: t.code,
                name: t.name,
                logoUrl: t.logoUrl,
                leagueGroup: t.leagueGroup,
                played: t.played,
                won: t.won,
                lost: t.lost,
                points: t.points,
                nrr: computeNetRunRate(t.runsScored, t.ballsFaced, t.runsConceded, t.ballsBowled),
                nrrLabel: formatNrr(computeNetRunRate(t.runsScored, t.ballsFaced, t.runsConceded, t.ballsBowled)),
                form: parseFormList(t.formJson),
            }))
                .sort((a, b) => b.points - a.points || b.nrr - a.nrr || b.won - a.won || a.code.localeCompare(b.code));
            const g1 = mappedRows.filter((r) => r.leagueGroup === 'G1');
            const g2 = mappedRows.filter((r) => r.leagueGroup === 'G2');
            const tablePng = await renderIplTableCard(season.name, mappedRows, g1.length > 0 && g2.length > 0 ? { group1: g1, group2: g2 } : undefined).catch((err) => {
                logger.warn({ err, matchday: opts.matchday }, 'renderIplTableCard failed');
                return null;
            });
            const capsSummary = [
                awards.orangeCap ? `🧡 **Orange Cap:** ${awards.orangeCap.player.name} (${awards.orangeCap.team.code}) — **${awards.orangeCap.runs}** runs` : null,
                awards.purpleCap ? `💜 **Purple Cap:** ${awards.purpleCap.player.name} (${awards.purpleCap.team.code}) — **${awards.purpleCap.wickets}** wkts` : null,
                awards.seasonMvp ? `⭐ **MVP Race:** ${awards.seasonMvp.player.name} (${awards.seasonMvp.team.code}) — **${Math.round(awards.seasonMvp.mvpPoints)}** pts` : null,
            ]
                .filter(Boolean)
                .join('\n');
            const fmtGroupRows = (list) => list
                .map((r, i) => `${i === 0 ? '👑' : i < 3 ? '🟢' : '⚪'} \`${i + 1}\` **${r.code}** ${r.played}P ${r.won}W-${r.lost}L · **${r.points}pts** (\`${r.nrrLabel}\`)`)
                .join('\n');
            const stEmbed = new EmbedBuilder()
                .setColor('#F59E0B')
                .setTitle(`📊 Official Standings & Caps — After Matchday ${opts.matchday}`)
                .setDescription(capsSummary || `*Matchday ${opts.matchday} complete.*`);
            if (tablePng) {
                const stFiles = [new AttachmentBuilder(tablePng, { name: `standings_md_${opts.matchday}.png` })];
                stEmbed.setImage(`attachment://standings_md_${opts.matchday}.png`);
                try {
                    await standingsCh.send({ embeds: [stEmbed], files: stFiles });
                    standingsPosted = true;
                }
                catch (err) {
                    logger.warn({ err, matchday: opts.matchday, channelId: standingsCh.id }, 'Standings image upload failed; falling back to text table embed');
                }
            }
            if (!standingsPosted) {
                const fallbackEmbed = new EmbedBuilder()
                    .setColor('#F59E0B')
                    .setTitle(`📊 Official Standings & Caps — After Matchday ${opts.matchday}`)
                    .setDescription(capsSummary || `*Matchday ${opts.matchday} complete.*`);
                if (g1.length > 0 && g2.length > 0) {
                    fallbackEmbed.addFields({ name: '🔹 Group 1', value: fmtGroupRows(g1), inline: true }, { name: '🔸 Group 2', value: fmtGroupRows(g2), inline: true });
                }
                else {
                    fallbackEmbed.addFields({ name: '📊 Standings', value: fmtGroupRows(mappedRows) });
                }
                await standingsCh.send({ embeds: [fallbackEmbed] }).then(() => {
                    standingsPosted = true;
                }, (err) => {
                    logger.warn({ err, matchday: opts.matchday, channelId: standingsCh.id }, 'Standings text fallback send also failed');
                });
            }
        }
    }
    if (!opts.skipDigest && digest) {
        if (!announcementsCh) {
            logger.warn({ guildId: opts.guildId, seasonId: opts.seasonId, matchday: opts.matchday }, 'Announcements channel not found; skipped digest post');
        }
        else {
            const files = [];
            const embeds = [digest.digestEmbed];
            if (digest.newspaperPng)
                files.push(new AttachmentBuilder(digest.newspaperPng, { name: 'matchday_gazette.png' }));
            if (digest.potdEmbed)
                embeds.push(digest.potdEmbed);
            if (digest.potdPng)
                files.push(new AttachmentBuilder(digest.potdPng, { name: 'potd_card.png' }));
            try {
                await announcementsCh.send({ embeds, ...(files.length > 0 ? { files } : {}) });
                digestPosted = true;
            }
            catch (err) {
                logger.warn({ err, matchday: opts.matchday, channelId: announcementsCh.id }, 'Combined digest+POTD upload failed; splitting into separate messages');
                // Split Gazette & POTD into smaller individual uploads to fit host timeout/RAM cleanly
                try {
                    const gazEmbed = EmbedBuilder.from(digest.digestEmbed);
                    const gazFiles = digest.newspaperPng ? [new AttachmentBuilder(digest.newspaperPng, { name: 'matchday_gazette.png' })] : [];
                    if (!digest.newspaperPng)
                        gazEmbed.setImage(null);
                    await announcementsCh.send({ embeds: [gazEmbed], ...(gazFiles.length > 0 ? { files: gazFiles } : {}) });
                    digestPosted = true;
                    if (digest.potdEmbed) {
                        const pEmbed = EmbedBuilder.from(digest.potdEmbed);
                        const pFiles = digest.potdPng ? [new AttachmentBuilder(digest.potdPng, { name: 'potd_card.png' })] : [];
                        if (!digest.potdPng)
                            pEmbed.setImage(null);
                        await announcementsCh.send({ embeds: [pEmbed], ...(pFiles.length > 0 ? { files: pFiles } : {}) }).catch((e) => {
                            logger.warn({ err: e, matchday: opts.matchday }, 'Split POTD card send failed');
                        });
                    }
                }
                catch (splitErr) {
                    logger.warn({ err: splitErr, matchday: opts.matchday }, 'Split digest send failed; sending text-only recap');
                    const textDigest = EmbedBuilder.from(digest.digestEmbed).setImage(null);
                    await announcementsCh.send({ embeds: [textDigest] }).then(() => {
                        digestPosted = true;
                    }, (e) => {
                        logger.warn({ err: e, matchday: opts.matchday }, 'Text-only digest send also failed');
                    });
                }
            }
        }
    }
    return { standingsPosted, digestPosted };
}
export async function onOfficialMatchCompletedPostHooks(opts) {
    const [cfg, season] = await Promise.all([
        prisma.guildConfig.findUnique({ where: { guildId: opts.guildId } }),
        prisma.leagueSeason.findUnique({ where: { id: opts.seasonId } }),
    ]);
    if (!season)
        return;
    const [standingsCh, announcementsCh] = await Promise.all([
        resolveChannelByIdOrSlugs(opts.client, opts.guildId, season.standingsChannelId || cfg?.standingsChannelId, ['points-table-and-caps', 'points-table']),
        resolveChannelByIdOrSlugs(opts.client, opts.guildId, cfg?.announcementChannelId, ['announcements']),
    ]);
    // 1) Check if all scheduled matches in this Matchday are finished -> Auto-post Table + Caps + POTD + Digest!
    const remainingInMd = await prisma.matchFixture.count({
        where: { seasonId: opts.seasonId, matchday: opts.matchday, status: { not: 'COMPLETED' } },
    });
    if (remainingInMd === 0 && opts.matchday > 0) {
        await postMatchdayStandingsAndDigest({
            client: opts.client,
            guildId: opts.guildId,
            seasonId: opts.seasonId,
            matchday: opts.matchday,
        });
        // Mid-season Trade Deadline Enforcement (after tradeDeadlineMd completes)
        const isLeague = opts.stage === 'LEAGUE' || opts.stage.startsWith('LEAGUE_');
        if (isLeague && season.tradeDeadlineMd > 0 && opts.matchday >= season.tradeDeadlineMd && season.tradesEnabled) {
            await prisma.leagueSeason.update({
                where: { id: season.id },
                data: { tradesEnabled: false },
            });
            await prisma.playerTrade.updateMany({
                where: { seasonId: season.id, status: 'PENDING' },
                data: { status: 'EXPIRED', resolvedAt: new Date() },
            });
            if (announcementsCh) {
                await announcementsCh
                    .send({
                    embeds: [
                        new EmbedBuilder()
                            .setColor('#EF4444')
                            .setTitle(`🔒 MID-SEASON TRADE DEADLINE REACHED (AFTER MD ${opts.matchday})`)
                            .setDescription(`The **${season.name}** Trade Window is now **LOCKED** for the playoff push! Pending unaccepted proposals expired automatically.`),
                    ],
                })
                    .catch(() => { });
            }
        }
    }
    // 2) Grand Final Champion Ceremony & Season Awards!
    if (opts.stage === 'FINAL') {
        const [champTeam, awards, records] = await Promise.all([
            prisma.franchiseTeam.findUnique({ where: { id: opts.winnerTeamId } }),
            computeExpandedSeasonAwards(opts.seasonId),
            computeSeasonRecords(opts.seasonId),
        ]);
        if (champTeam) {
            const awardLines = [
                awards.orangeCap ? `🧡 **Orange Cap:** ${awards.orangeCap.player.name} (${awards.orangeCap.team.code}) — **${awards.orangeCap.runs} runs**` : null,
                awards.purpleCap ? `💜 **Purple Cap:** ${awards.purpleCap.player.name} (${awards.purpleCap.team.code}) — **${awards.purpleCap.wickets} wkts**` : null,
                awards.seasonMvp ? `⭐ **Player of the Tournament (MVP):** ${awards.seasonMvp.player.name} (${awards.seasonMvp.team.code}) — **${Math.round(awards.seasonMvp.mvpPoints)} pts**` : null,
                awards.superStriker
                    ? `⚡ **Super Striker:** ${awards.superStriker.player.name} (${awards.superStriker.team.code}) — **SR ${((awards.superStriker.runs / awards.superStriker.ballsFaced) * 100).toFixed(1)}**`
                    : null,
                awards.bestEconomy
                    ? `🎯 **Best Economy:** ${awards.bestEconomy.player.name} (${awards.bestEconomy.team.code}) — **${(awards.bestEconomy.runsConceded / (awards.bestEconomy.ballsBowled / 6)).toFixed(2)} ER**`
                    : null,
                awards.mostSixes ? `💥 **Maximum Sixes:** ${awards.mostSixes.player.name} (${awards.mostSixes.team.code}) — **${awards.mostSixes.sixes} sixes**` : null,
                records.bestBatterInnings
                    ? `🏏 **Highest Individual Score:** ${records.bestBatterInnings.name} — **${records.bestBatterInnings.runs}(${records.bestBatterInnings.balls})** (Match #${records.bestBatterInnings.matchNo})`
                    : null,
                records.bestBowlerSpell
                    ? `🎳 **Best Bowling Figures:** ${records.bestBowlerSpell.name} — **${records.bestBowlerSpell.wkts}/${records.bestBowlerSpell.runs}** (Match #${records.bestBowlerSpell.matchNo})`
                    : null,
            ]
                .filter(Boolean)
                .join('\n');
            const champEmbed = new EmbedBuilder()
                .setColor('#FACC15')
                .setTitle(`🏆👑 ${champTeam.emoji} ${champTeam.name.toUpperCase()} ARE ${season.name.toUpperCase()} CHAMPIONS!`)
                .setDescription((champTeam.managerId ? `**Champion Manager:** <@${champTeam.managerId}>\n` : '') +
                `\n**🏅 Official Season Trophy & Hall of Fame Honours:**\n${awardLines || '*Complete*'}`)
                .setTimestamp();
            for (const ch of [announcementsCh, standingsCh]) {
                if (ch)
                    await ch.send({ embeds: [champEmbed] }).catch(() => { });
            }
        }
    }
}
