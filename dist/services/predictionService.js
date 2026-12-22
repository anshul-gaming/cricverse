import { prisma } from '../database/prisma.js';
import { resolveTeamCode } from '../config/teams.js';
import { findPlayerByQuery } from './playerService.js';
import { resolveLineup } from './matchEngine.js';
export async function getOrCreatePredictionWallet(guildId, userId) {
    return await prisma.predictionWallet.upsert({
        where: { guildId_userId: { guildId, userId } },
        update: {},
        create: { guildId, userId, balance: 100000n },
    });
}
export function computeMatchWinOdds(homeTeam, awayTeam) {
    const hOvr = homeTeam.roster.length > 0 ? resolveLineup(homeTeam).avgOvr : 78;
    const aOvr = awayTeam.roster.length > 0 ? resolveLineup(awayTeam).avgOvr : 78;
    // Home venue slight advantage (+1.5 effective OVR)
    const diff = (hOvr + 1.5) - aOvr;
    const homeWinPct = Math.max(22, Math.min(78, Math.round(50 + diff * 3.2)));
    const awayWinPct = 100 - homeWinPct;
    const homeOdds = Math.max(1.25, Math.min(4.2, Math.round((95 / homeWinPct) * 100) / 100));
    const awayOdds = Math.max(1.25, Math.min(4.2, Math.round((95 / awayWinPct) * 100) / 100));
    return { homeWinPct, awayWinPct, homeOdds, awayOdds, mvpOdds: 5.5 };
}
export function parseCoinStake(raw) {
    const cleaned = raw.trim().toLowerCase().replace(/,/g, '');
    if (!cleaned)
        return null;
    const m = cleaned.match(/^(\d+(?:\.\d+)?)([km])?$/);
    if (!m)
        return null;
    let val = parseFloat(m[1]);
    if (m[2] === 'k')
        val *= 1000;
    if (m[2] === 'm')
        val *= 1_000_000;
    const rounded = Math.round(val);
    return rounded > 0 ? rounded : null;
}
export async function placeMatchPrediction(opts) {
    if (opts.stakeCoins < 100 || opts.stakeCoins > 250000) {
        return { success: false, message: '❌ Stake must be between **100** and **250,000** prediction coins.' };
    }
    const fixture = await prisma.matchFixture.findUnique({
        where: { seasonId_matchNumber: { seasonId: opts.seasonId, matchNumber: opts.matchNumber } },
        include: {
            homeTeam: { include: { roster: { include: { player: true } } } },
            awayTeam: { include: { roster: { include: { player: true } } } },
        },
    });
    if (!fixture || fixture.status !== 'SCHEDULED') {
        return { success: false, message: `❌ Match #${opts.matchNumber} is not open for predictions.` };
    }
    const oddsInfo = computeMatchWinOdds(fixture.homeTeam, fixture.awayTeam);
    const code = resolveTeamCode(opts.pickInput);
    let pickType = 'TEAM';
    let pickTarget = '';
    let pickLabel = '';
    let odds = 2.0;
    if (code && (code === fixture.homeTeam.code || code === fixture.awayTeam.code)) {
        pickType = 'TEAM';
        pickTarget = code;
        pickLabel = code === fixture.homeTeam.code ? fixture.homeTeam.name : fixture.awayTeam.name;
        odds = code === fixture.homeTeam.code ? oddsInfo.homeOdds : oddsInfo.awayOdds;
    }
    else {
        const player = await findPlayerByQuery(opts.pickInput);
        if (!player) {
            return {
                success: false,
                message: `❌ Could not match \`${opts.pickInput}\` to **${fixture.homeTeam.code}**, **${fixture.awayTeam.code}**, or an active player for MVP.`,
            };
        }
        const inMatch = fixture.homeTeam.roster.some((r) => r.playerId === player.id) ||
            fixture.awayTeam.roster.some((r) => r.playerId === player.id);
        if (!inMatch) {
            return {
                success: false,
                message: `❌ **${player.name}** is not in either squad for Match #${opts.matchNumber}.`,
            };
        }
        pickType = 'MVP';
        pickTarget = player.id;
        pickLabel = `MVP: ${player.name}`;
        odds = oddsInfo.mvpOdds;
    }
    const wallet = await getOrCreatePredictionWallet(opts.guildId, opts.userId);
    const stakeBig = BigInt(opts.stakeCoins);
    if (wallet.balance < stakeBig) {
        return {
            success: false,
            message: `❌ Insufficient prediction balance! You have **${wallet.balance.toLocaleString()}** coins.`,
        };
    }
    const existingSame = await prisma.matchPrediction.findFirst({
        where: { fixtureId: fixture.id, userId: opts.userId, pickType },
    });
    if (existingSame) {
        return {
            success: false,
            message: `❌ You already placed a **${pickType}** prediction on Match #${opts.matchNumber}!`,
        };
    }
    await prisma.$transaction([
        prisma.predictionWallet.update({
            where: { id: wallet.id },
            data: { balance: { decrement: stakeBig } },
        }),
        prisma.matchPrediction.create({
            data: {
                seasonId: opts.seasonId,
                guildId: opts.guildId,
                fixtureId: fixture.id,
                userId: opts.userId,
                pickType,
                pickTarget,
                pickLabel,
                stake: stakeBig,
                odds,
            },
        }),
    ]);
    const projected = Math.round(opts.stakeCoins * odds);
    return {
        success: true,
        message: `🎲 **Prediction Locked — Match #${opts.matchNumber}** (${fixture.homeTeam.code} vs ${fixture.awayTeam.code})\n` +
            `• **Pick:** **${pickLabel}**\n` +
            `• **Stake:** **${opts.stakeCoins.toLocaleString()}** coins @ **${odds}x**\n` +
            `• **Potential Payout:** **${projected.toLocaleString()}** coins`,
    };
}
export async function settlePredictionsForMatch(fixtureId, winnerTeamCode, potmPlayerId) {
    const pending = await prisma.matchPrediction.findMany({
        where: { fixtureId, status: 'PENDING' },
    });
    if (pending.length === 0)
        return 0;
    let winners = 0;
    for (const pred of pending) {
        const won = pred.pickType === 'TEAM'
            ? pred.pickTarget === winnerTeamCode
            : pred.pickTarget === potmPlayerId;
        if (won) {
            winners++;
            const payout = BigInt(Math.round(Number(pred.stake) * pred.odds));
            await prisma.$transaction([
                prisma.matchPrediction.update({
                    where: { id: pred.id },
                    data: { status: 'WON', payout },
                }),
                prisma.predictionWallet.upsert({
                    where: { guildId_userId: { guildId: pred.guildId, userId: pred.userId } },
                    update: { balance: { increment: payout }, totalWon: { increment: payout } },
                    create: { guildId: pred.guildId, userId: pred.userId, balance: 100000n + payout, totalWon: payout },
                }),
            ]);
        }
        else {
            await prisma.$transaction([
                prisma.matchPrediction.update({
                    where: { id: pred.id },
                    data: { status: 'LOST', payout: 0n },
                }),
                prisma.predictionWallet.updateMany({
                    where: { guildId: pred.guildId, userId: pred.userId },
                    data: { totalLost: { increment: pred.stake } },
                }),
            ]);
        }
    }
    return winners;
}
