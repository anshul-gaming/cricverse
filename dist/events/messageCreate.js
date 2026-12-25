import { resolveAuctionSetKey } from '../config/constants.js';
import { FRANCHISE_MAP } from '../config/teams.js';
import { prisma } from '../database/prisma.js';
import { beginPendingAuctionBid, getActiveRtmSessionForChannel, getPendingSeasonIdForChannel, handleRtmTextResponse, placeAuctionBid, } from '../services/auctionService.js';
import { handleCricVerseGitPull, handleCricVerseGitPullBack } from '../services/gitService.js';
import { enforceOwnerAntiPingOnMessage } from '../services/antiPingService.js';
import { GENERAL_COMMANDS_LOCKED_MSG, isAuctionHallChannel, isAuctioneerOrAdmin, isGeneralChannel, isGeneralCommandAttempt, isOwnerUser, } from '../utils/discordHelpers.js';
import { logger } from '../utils/logger.js';
import { cmdCoManagerAdvisor, cmdCoManagerAssign, cmdCoManagerLeave, cmdCoManagerPanel, cmdCoManagerRemove, cmdCoManagerWork, cmdForm, cmdGuide, cmdHelp, cmdIconBoard, cmdIconList, cmdIconPick, cmdIconRelease, cmdIconToggle, cmdLeagueAutoUnlock, cmdLeagueList, cmdLeagueSetup, cmdLeagueSwitch, cmdLeagueUnlock, cmdLineupAuto, cmdLineupBuilder, cmdLineupLeadership, cmdLineupSet, cmdLineupView, cmdMedicalRoom, cmdPlayerSearch, cmdPlayerView, cmdRegister, cmdRelease, cmdRetain, cmdRetainables, cmdRetentionsList, cmdSetup, cmdSquad, cmdStaffDirectory, cmdTactics, cmdAnalyzer, parseAnalyzerPrefixArgs, parseTrainingPrefixArgs, cmdTeamInfo, cmdTeams, cmdTradeList, cmdTradePropose, cmdTradeRespond, cmdTrainingRoom, } from '../handlers/leagueHandlers.js';
import { cmdAuctionBidder, cmdAuctionCallPlayer, cmdAuctionContinue, cmdAuctionHelper, cmdAuctionNext, cmdAuctionNominate, cmdAuctionPause, cmdAuctionPick, cmdAuctionPoolMode, cmdAuctionPools, cmdAuctionRoomLock, cmdAuctionRtm, cmdAuctionSneakPeek, cmdAuctionSold, cmdAuctionStart, cmdAuctionStatus, cmdAuctionStop, cmdAuctionTimer, cmdAuctionUnsold, cmdBid, cmdCaps, cmdChallenge, cmdDaily, cmdFantasyLb, cmdFantasyMy, cmdFantasyPick, cmdH2H, cmdLineupLock, cmdMatchFriendly, cmdMatchScorecard, cmdMatchSim, cmdMatchSimMatchday, cmdMatchStop, cmdMatchdayDigest, cmdOdds, cmdPredictLeaderboard, cmdPredictPlace, cmdPredictWallet, cmdQuiz, cmdRecords, cmdScheduleAutopilot, cmdScheduleAutoSeason, cmdScheduleBracket, cmdScheduleCalendar, cmdScheduleGenerate, cmdScheduleGroups, cmdScheduleList, cmdSchedulePlayoffs, cmdSchedulePostpone, cmdScheduleSetGroup, cmdScheduleSetTime, cmdStandings, cmdSuperOver, } from '../handlers/auctionAndMatchHandlers.js';
import { cmdAdminAdvisor, cmdAdminAdvisorAllow, cmdAdminAntiPing, cmdAdminAssign, cmdAdminAssistant, cmdAdminAuctioneer, cmdAdminAuctioneerRole, cmdAdminAutoFillSquads, cmdAdminFormEmojis, cmdAdminFriendlyHost, cmdAdminFriendlyRole, cmdAdminLoadEftp, cmdAdminLockRetentions, cmdAdminMegaAuction, cmdAdminNewSeason, cmdAdminNewspaper, cmdAdminPostDocs, cmdAdminPostGuide, cmdAdminPostOwner, cmdAdminPurse, cmdOwnerHelp, cmdAdminRegistration, cmdAdminResetAuction, cmdAdminResetMatches, cmdAdminSack, cmdAdminSetLogo, cmdAdminStimulus, cmdAdminTradeDeadline, cmdAdminTrades, } from '../handlers/adminHandlers.js';
const PREFIX = '-';
const AUCTION_CHAT_BID_REGEX = /^₹?\s*(\d+(?:\.\d+)?)\s*(?:cr|crores?|l|lakhs?)?$/i;
function parsePostponePrefixMins(rawArg) {
    const raw = (rawArg || '1d').trim().toLowerCase();
    if (raw.endsWith('d')) {
        const n = Number(raw.replace(/d$/, ''));
        return Number.isFinite(n) && n > 0 ? Math.round(n * 1440) : 1440;
    }
    if (raw.endsWith('h')) {
        const n = Number(raw.replace(/h$/, ''));
        return Number.isFinite(n) && n > 0 ? Math.round(n * 60) : 1440;
    }
    if (/^\d+m?$/.test(raw)) {
        const n = Number(raw.replace(/m$/, ''));
        return Number.isFinite(n) && n > 0 ? (n <= 14 && !raw.endsWith('m') ? n * 1440 : n) : 1440;
    }
    return 1440;
}
function parseAutoSeasonPrefixArgs(rawArgs) {
    const lower = rawArgs.map((a) => a.toLowerCase());
    const clockTok = lower.find((a) => /^\d{1,2}:\d{2}(?:am|pm)?$/i.test(a) || /^\d{1,2}(?:am|pm)$/i.test(a));
    const dateTok = lower.find((a) => ['today', 'tomorrow', 'tmrw'].includes(a) || /^\+?\d{1,2}d$/.test(a) || /^\d{4}-\d{2}-\d{2}$/.test(a));
    const mode = lower.includes('fast') ? 'FAST' : lower.includes('live') ? 'LIVE' : undefined;
    const enableAutopilot = lower.includes('off') ? false : true;
    const reshuffleGroups = lower.includes('reshuffle');
    const startInMins = lower.includes('now') ? 0 : undefined;
    return { kickoffIst: clockTok, startDate: dateTok, mode, enableAutopilot, reshuffleGroups, startInMins };
}
function parseAutopilotPrefixArgs(rawArgs) {
    const lower = rawArgs.map((a) => a.toLowerCase());
    const enabled = lower.includes('on') || lower.includes('true') ? true : lower.includes('off') || lower.includes('false') ? false : undefined;
    const runNow = lower.includes('now');
    const mode = lower.includes('fast') ? 'FAST' : lower.includes('live') ? 'LIVE' : undefined;
    const kickoffIst = lower.find((a) => /^\d{1,2}:\d{2}(?:am|pm)?$/i.test(a) || /^\d{1,2}(?:am|pm)$/i.test(a));
    return { enabled, kickoffIst, mode, runNow };
}
async function tryHandleAuctionChatBid(message, content) {
    if (!content || message.attachments.size > 0 || message.stickers.size > 0) {
        return 'NOT_A_BID';
    }
    const memberRoleIds = message.member ? Array.from(message.member.roles.cache.keys()) : [];
    if (getActiveRtmSessionForChannel(message.channelId)) {
        const rtmOutcome = await handleRtmTextResponse({
            client: message.client,
            channelId: message.channelId,
            userId: message.author.id,
            isAdmin: false,
            memberRoleIds,
            text: content,
        });
        if (rtmOutcome === 'ACCEPTED') {
            await message.react('🪪').catch(() => { });
            return 'ACCEPTED';
        }
        if (rtmOutcome === 'REJECTED') {
            return 'REJECTED';
        }
    }
    else if (/^(?:yes|y|rtm|use|match|no|n|pass|decline|hold|stay|keep|\+\d)/i.test(content)) {
        const rtmOutcome = await handleRtmTextResponse({
            client: message.client,
            channelId: message.channelId,
            userId: message.author.id,
            isAdmin: false,
            memberRoleIds,
            text: content,
        });
        if (rtmOutcome === 'ACCEPTED') {
            await message.react('🪪').catch(() => { });
            return 'ACCEPTED';
        }
        if (rtmOutcome === 'REJECTED') {
            return 'REJECTED';
        }
    }
    if (!AUCTION_CHAT_BID_REGEX.test(content)) {
        return 'NOT_A_BID';
    }
    let seasonId = getPendingSeasonIdForChannel(message.channelId);
    let releasePending = seasonId ? beginPendingAuctionBid(seasonId) : () => { };
    try {
        if (!seasonId) {
            const activeLot = await prisma.auctionLot.findFirst({
                where: { channelId: message.channelId, status: 'ACTIVE' },
                select: { seasonId: true },
            });
            if (!activeLot) {
                return 'NOT_A_BID';
            }
            seasonId = activeLot.seasonId;
            releasePending = beginPendingAuctionBid(seasonId);
        }
        const res = await placeAuctionBid({
            client: message.client,
            seasonId,
            userId: message.author.id,
            isAdmin: false,
            memberRoleIds,
            rawBidText: content,
        });
        if (res.noActiveLot || res.notABid) {
            return 'NOT_A_BID';
        }
        if (res.success) {
            await message.react('🔨').catch(() => { });
            return 'ACCEPTED';
        }
        if ('send' in message.channel) {
            await message.channel
                .send({
                content: `<@${message.author.id}> ${res.message}`,
                allowedMentions: { users: [message.author.id] },
            })
                .then((m) => setTimeout(() => m.delete().catch(() => { }), 5000))
                .catch(() => { });
        }
        return 'REJECTED';
    }
    finally {
        releasePending();
    }
}
export async function onMessageCreate(message) {
    if (message.author.bot || !message.guild)
        return;
    const content = message.content.trim();
    const inAuctionHall = await isAuctionHallChannel(message.guild.id, {
        id: message.channelId,
        name: 'name' in message.channel ? message.channel.name : null,
    });
    if (await enforceOwnerAntiPingOnMessage(message, { suppressReplyNotice: inAuctionHall })) {
        return;
    }
    const isOwner = isOwnerUser(message.guild, message.author.id);
    if (inAuctionHall && !isOwner) {
        if (!content.startsWith(PREFIX)) {
            const outcome = await tryHandleAuctionChatBid(message, content);
            if (outcome === 'ACCEPTED')
                return;
        }
        else {
            const hallParts = content.slice(PREFIX.length).trim().split(/\s+/);
            const hallCmd = hallParts[0]?.toLowerCase() || '';
            const isRtmWrite = hallCmd === 'rtm' || (hallCmd === 'auction' && hallParts[1]?.toLowerCase() === 'rtm');
            const isAuctionControlCmd = [
                'auction',
                'call',
                'auctionplayer',
                'bid',
                'sold',
                'unsold',
                'pause',
                'continue',
                'resume',
                'next',
                'nextpool',
                'halt',
                'reauction',
                'poolmode',
            ].includes(hallCmd);
            if (isRtmWrite) {
                // Authorized RTM bidder check is enforced inside handleRtmWriteCommand
            }
            else if (isAuctionControlCmd) {
                const cfg = await prisma.guildConfig.findUnique({
                    where: { guildId: message.guild.id },
                    select: { staffRoleId: true, auctioneerRoleId: true },
                });
                if (isAuctioneerOrAdmin(message, cfg?.staffRoleId, cfg?.auctioneerRoleId)) {
                    // Auctioneers / Admins may run auction write fallbacks directly inside auction halls
                }
                else {
                    await message.delete().catch(() => { });
                    return;
                }
            }
            else {
                await message.delete().catch(() => { });
                return;
            }
        }
        if (!content.startsWith(PREFIX)) {
            await message.delete().catch(() => { });
            return;
        }
    }
    const inGeneral = isGeneralChannel('name' in message.channel ? { name: message.channel.name } : null);
    if (inGeneral && !isOwner && isGeneralCommandAttempt(content)) {
        await message.delete().catch(() => { });
        if ('send' in message.channel) {
            await message.channel
                .send({
                content: `<@${message.author.id}> ${GENERAL_COMMANDS_LOCKED_MSG}`,
                allowedMentions: { users: [message.author.id] },
            })
                .then((m) => setTimeout(() => m.delete().catch(() => { }), 4500))
                .catch(() => { });
        }
        return;
    }
    if (!content.startsWith(PREFIX)) {
        await tryHandleAuctionChatBid(message, content);
        return;
    }
    const args = content.slice(PREFIX.length).trim().split(/\s+/);
    const cmd = args.shift()?.toLowerCase();
    if (!cmd)
        return;
    try {
        switch (cmd) {
            case 'help':
            case 'commands':
                await cmdHelp(message);
                return;
            case 'staff':
            case 'admins':
            case 'advisors':
            case 'auctioneers':
            case 'helpers':
                await cmdStaffDirectory(message);
                return;
            case 'guide':
            case 'manual':
            case 'beginner':
                await cmdGuide(message, args[0]);
                return;
            case 'ownerhelp':
            case 'ownerguide':
                await cmdOwnerHelp(message, args.join(' ').trim() || undefined);
                return;
            case 'postguide':
                await cmdAdminPostGuide(message);
                return;
            case 'postowner': {
                const ch = message.mentions.channels.first();
                await cmdAdminPostOwner(message, ch && 'send' in ch ? ch : undefined);
                return;
            }
            case 'postdocs': {
                const ch = message.mentions.channels.first();
                await cmdAdminPostDocs(message, ch && 'send' in ch ? ch : undefined);
                return;
            }
            case 'setup':
                await cmdSetup(message);
                return;
            case 'register':
            case 'apply': {
                const teamArg = args.shift();
                const note = args.join(' ').trim() || undefined;
                await cmdRegister(message, teamArg, note);
                return;
            }
            case 'teams':
            case 'franchises':
                await cmdTeams(message, args[0]);
                return;
            case 'league':
            case 'leagues': {
                const sub = args.shift()?.toLowerCase() || 'list';
                if (sub === 'unlock') {
                    await cmdLeagueUnlock(message, args[0]);
                }
                else if (sub === 'switch' && args[0]) {
                    await cmdLeagueSwitch(message, args[0]);
                }
                else if (sub === 'autounlock' || sub === 'auto') {
                    const arg0 = args[0]?.toLowerCase();
                    const desired = arg0 ? !['off', 'false', '0', 'disable'].includes(arg0) : undefined;
                    await cmdLeagueAutoUnlock(message, desired);
                }
                else if (sub === 'setup' || sub === 'provision') {
                    await cmdLeagueSetup(message, args[0]);
                }
                else if (sub === 'assign') {
                    const team = args[0];
                    const targetId = message.mentions.users.first()?.id || args[1]?.replace(/[<@!>]/g, '');
                    if (!team || !targetId) {
                        await message.reply('Usage: `-league assign <team> @user`');
                        return;
                    }
                    await cmdAdminAssign(message, team, targetId);
                }
                else if (sub === 'sack' && args[0]) {
                    await cmdAdminSack(message, args[0]);
                }
                else {
                    await cmdLeagueList(message);
                }
                return;
            }
            case 'team':
            case 'teaminfo':
                await cmdTeamInfo(message, args[0]);
                return;
            case 'retain': {
                if (args.length === 0) {
                    await cmdRetainables(message);
                    return;
                }
                if (args.length === 1 && FRANCHISE_MAP.has(args[0].toUpperCase())) {
                    await cmdRetainables(message, args[0]);
                    return;
                }
                const maybePrice = args[args.length - 1];
                const looksLikePrice = /^(\d+(?:\.\d+)?)(cr|crores?|l|lakhs?)$/i.test(maybePrice);
                if (looksLikePrice && args.length >= 2) {
                    const price = args.pop();
                    await cmdRetain(message, args.join(' '), price);
                }
                else {
                    await cmdRetain(message, args.join(' '));
                }
                return;
            }
            case 'retainables':
            case 'retainable':
            case 'eligible':
            case 'canretain':
            case 'retainpool':
                await cmdRetainables(message, args[0]);
                return;
            case 'release':
                if (args.length === 0) {
                    await message.reply('Usage: `-release <player name>`');
                    return;
                }
                await cmdRelease(message, args.join(' '));
                return;
            case 'retentions':
            case 'retentionlist':
                await cmdRetentionsList(message);
                return;
            case 'trade':
            case 'trades': {
                const sub = args[0]?.toLowerCase();
                if (!sub || sub === 'list' || sub === 'board') {
                    await cmdTradeList(message, sub ? args[1] : undefined);
                    return;
                }
                if (sub === 'accept' && args[1]) {
                    await cmdTradeRespond(message, args[1], 'ACCEPT');
                    return;
                }
                if ((sub === 'reject' || sub === 'decline') && args[1]) {
                    await cmdTradeRespond(message, args[1], 'REJECT');
                    return;
                }
                if ((sub === 'cancel' || sub === 'withdraw') && args[1]) {
                    await cmdTradeRespond(message, args[1], 'CANCEL');
                    return;
                }
                if (sub === 'propose' || FRANCHISE_MAP.has(sub.toUpperCase())) {
                    const rest = sub === 'propose' ? args.slice(1) : [...args];
                    const targetTeam = rest.shift();
                    if (!targetTeam) {
                        await message.reply('Usage: `-trade propose <TEAM> give:<player1, player2> | get:<player3> | cash:<±2cr>` (or use `/trade propose`)');
                        return;
                    }
                    if (sub !== 'propose' && rest.length === 0) {
                        await cmdTradeList(message, targetTeam);
                        return;
                    }
                    const rawTail = rest.join(' ');
                    const segments = rawTail.split('|').map((s) => s.trim()).filter(Boolean);
                    let give;
                    let get;
                    let cash;
                    let note;
                    for (const seg of segments) {
                        const m = seg.match(/^(give|get|cash|note)\s*[:=]\s*(.+)$/i);
                        if (!m)
                            continue;
                        const key = m[1].toLowerCase();
                        const val = m[2].trim();
                        if (key === 'give')
                            give = val;
                        else if (key === 'get')
                            get = val;
                        else if (key === 'cash')
                            cash = val;
                        else if (key === 'note')
                            note = val;
                    }
                    if (!give && !get) {
                        await message.reply('Usage: `-trade propose <TEAM> give:<player(s)> | get:<player(s)> | cash:<±amount>`\n' +
                            'Example: `-trade propose RCB give: Hardik Pandya | get: Virat Kohli | cash: 2cr`\n' +
                            'All-Cash: `-trade propose RCB get: Virat Kohli | cash: 1cr`');
                        return;
                    }
                    await cmdTradePropose(message, { targetTeam, give, get, cash, note });
                    return;
                }
                await cmdTradeList(message, undefined);
                return;
            }
            case 'icon':
            case 'icons': {
                const sub = args[0]?.toLowerCase();
                if (!sub || sub === 'list') {
                    await cmdIconList(message, sub === 'list' ? args[1] : undefined);
                }
                else if (sub === 'board' || sub === 'status') {
                    await cmdIconBoard(message);
                }
                else if (sub === 'release' || sub === 'remove' || sub === 'drop') {
                    await cmdIconRelease(message, args[1] || undefined);
                }
                else if (sub === 'toggle' ||
                    sub === 'enable' ||
                    sub === 'disable' ||
                    sub === 'unlock' ||
                    sub === 'lock' ||
                    sub === 'on' ||
                    sub === 'off') {
                    const arg1 = args[1]?.toLowerCase();
                    const val = sub === 'enable' || sub === 'unlock' || sub === 'on'
                        ? true
                        : sub === 'disable' || sub === 'lock' || sub === 'off'
                            ? false
                            : arg1
                                ? ['on', 'true', 'open', 'enable', 'unlock', '1', 'yes'].includes(arg1)
                                    ? true
                                    : ['off', 'false', 'close', 'disable', 'lock', '0', 'no'].includes(arg1)
                                        ? false
                                        : undefined
                                : undefined;
                    await cmdIconToggle(message, val);
                }
                else if (sub === 'pick' || sub === 'claim' || sub === 'draft' || sub === 'change' || sub === 'swap') {
                    await cmdIconPick(message, args.slice(1).join(' ') || undefined);
                }
                else if (FRANCHISE_MAP.has(sub.toUpperCase())) {
                    await cmdIconList(message, sub);
                }
                else {
                    await cmdIconPick(message, [sub, ...args.slice(1)].join(' '));
                }
                return;
            }
            case 'player':
            case 'scout':
                if (args.length === 0) {
                    await message.reply('Usage: `-player <name>` or `-players [role|query]`');
                    return;
                }
                await cmdPlayerView(message, args.join(' '));
                return;
            case 'players': {
                const first = args[0]?.toUpperCase();
                const roleMap = {
                    BAT: 'BATTER',
                    BATTER: 'BATTER',
                    BATTERS: 'BATTER',
                    WK: 'WICKETKEEPER',
                    KEEPER: 'WICKETKEEPER',
                    AR: 'ALL_ROUNDER',
                    ALLROUNDER: 'ALL_ROUNDER',
                    BOWL: 'BOWLER',
                    BOWLER: 'BOWLER',
                    BOWLERS: 'BOWLER',
                };
                if (first && roleMap[first]) {
                    await cmdPlayerSearch(message, { role: roleMap[first], query: args.slice(1).join(' ') || undefined });
                }
                else {
                    await cmdPlayerSearch(message, { query: args.join(' ') || undefined });
                }
                return;
            }
            case 'auction': {
                const sub = args.shift()?.toLowerCase() || 'status';
                if (sub === 'start') {
                    await cmdAuctionStart(message, args.join(' ') || undefined);
                }
                else if (sub === 'continue' || sub === 'resume') {
                    await cmdAuctionContinue(message, args.join(' ') || undefined);
                }
                else if (sub === 'stop') {
                    await cmdAuctionStop(message);
                }
                else if (sub === 'next') {
                    const rawNext = args.join(' ').trim();
                    const asSet = rawNext ? resolveAuctionSetKey(rawNext) : null;
                    if (asSet) {
                        await cmdAuctionNext(message, undefined, asSet);
                    }
                    else {
                        await cmdAuctionNext(message, rawNext || undefined);
                    }
                }
                else if (sub === 'player' || sub === 'call' || sub === 'lot') {
                    await cmdAuctionCallPlayer(message, args.join(' ') || undefined);
                }
                else if (sub === 'bidder' || sub === 'delegate') {
                    await cmdAuctionBidder(message, args[0], args[1]);
                }
                else if (sub === 'roomlock' || sub === 'lockroom') {
                    await cmdAuctionRoomLock(message, args[0]?.toLowerCase() || 'spectate');
                }
                else if (sub === 'status') {
                    await cmdAuctionStatus(message);
                }
                else if (sub === 'pause') {
                    await cmdAuctionPause(message);
                }
                else if (sub === 'sold') {
                    await cmdAuctionSold(message);
                }
                else if (sub === 'unsold') {
                    await cmdAuctionUnsold(message, args[0] || undefined);
                }
                else if (sub === 'helper' || sub === 'ai' || sub === 'scout') {
                    await cmdAuctionHelper(message, args.join(' ') || undefined);
                }
                else if (sub === 'nominate' || sub === 'nom' || sub === 'reauction') {
                    await cmdAuctionNominate(message, args.join(' ') || undefined);
                }
                else if (sub === 'pick' || sub === 'poolpick' || sub === 'shortlist') {
                    const first = args[0];
                    const asSet = first ? resolveAuctionSetKey(first) : null;
                    if (asSet) {
                        await cmdAuctionPick(message, { poolArg: asSet, playerArg: args.slice(1).join(' ') || undefined });
                    }
                    else {
                        await cmdAuctionPick(message, { playerArg: args.join(' ') || undefined });
                    }
                }
                else if (sub === 'poolmode' || sub === 'filter') {
                    await cmdAuctionPoolMode(message, args[0] || undefined);
                }
                else if (sub === 'timer') {
                    const sec = Number(args[0]);
                    if (!Number.isFinite(sec)) {
                        await message.reply('Usage: `-auction timer <seconds>`');
                        return;
                    }
                    await cmdAuctionTimer(message, sec);
                }
                else if (sub === 'sneakpeek' || sub === 'peek') {
                    await cmdAuctionSneakPeek(message, args.join(' ') || undefined);
                }
                else if (sub === 'pools' || sub === 'pool') {
                    await cmdAuctionPools(message, args.join(' ') || undefined);
                }
                else if (sub === 'rtm') {
                    await cmdAuctionRtm(message, args.join(' ') || undefined);
                }
                else if (sub === 'nextpool') {
                    await cmdAuctionContinue(message, args.join(' ') || undefined);
                }
                else if (sub === 'halt') {
                    await cmdAuctionStop(message);
                }
                else if (sub === 'reauction') {
                    await cmdAuctionUnsold(message, args[0] || 'nominated');
                }
                else {
                    await cmdAuctionStatus(message);
                }
                return;
            }
            case 'rtm':
                await cmdAuctionRtm(message, args.join(' ') || undefined);
                return;
            case 'sold':
                await cmdAuctionSold(message);
                return;
            case 'unsold':
                await cmdAuctionUnsold(message, args[0] || undefined);
                return;
            case 'pause':
                await cmdAuctionPause(message);
                return;
            case 'continue':
            case 'resume':
            case 'nextpool':
                await cmdAuctionContinue(message, args.join(' ') || undefined);
                return;
            case 'next': {
                const rawNext = args.join(' ').trim();
                const asSet = rawNext ? resolveAuctionSetKey(rawNext) : null;
                if (asSet) {
                    await cmdAuctionNext(message, undefined, asSet);
                }
                else {
                    await cmdAuctionNext(message, rawNext || undefined);
                }
                return;
            }
            case 'halt':
                await cmdAuctionStop(message);
                return;
            case 'reauction':
                await cmdAuctionUnsold(message, args[0] || 'nominated');
                return;
            case 'call':
            case 'auctionplayer':
                await cmdAuctionCallPlayer(message, args.join(' ') || undefined);
                return;
            case 'pools':
            case 'pool':
                await cmdAuctionPools(message, args.join(' ') || undefined);
                return;
            case 'aihelper':
            case 'helper':
            case 'ai':
                await cmdAuctionHelper(message, args.join(' ') || undefined);
                return;
            case 'nominate':
            case 'nom':
                await cmdAuctionNominate(message, args.join(' ') || undefined);
                return;
            case 'pick':
            case 'poolpick':
            case 'shortlist': {
                const first = args[0];
                const asSet = first ? resolveAuctionSetKey(first) : null;
                if (asSet) {
                    await cmdAuctionPick(message, { poolArg: asSet, playerArg: args.slice(1).join(' ') || undefined });
                }
                else {
                    await cmdAuctionPick(message, { playerArg: args.join(' ') || undefined });
                }
                return;
            }
            case 'poolmode':
                await cmdAuctionPoolMode(message, args[0] || undefined);
                return;
            case 'sneakpeek':
                await cmdAuctionSneakPeek(message, args.join(' ') || undefined);
                return;
            case 'bid':
                await cmdBid(message, args[0], args[1]);
                return;
            case 'squad':
            case 'roster':
                await cmdSquad(message, args[0]);
                return;
            case 'comanager':
            case 'comgr':
            case 'co-manager':
            case 'staff':
            case 'assistant': {
                const sub = args.shift()?.toLowerCase() || 'panel';
                if (sub === 'assign' || sub === 'add' || sub === 'hire') {
                    const targetUser = message.mentions.users.first();
                    const roleArg = args.find((a) => !a.startsWith('<@'));
                    if (!targetUser) {
                        await message.reply('Usage: `-comanager assign @user [full|auction|tactics|lineup]`');
                        return;
                    }
                    await cmdCoManagerAssign(message, targetUser.id, targetUser.bot, roleArg);
                }
                else if (sub === 'work' || sub === 'role' || sub === 'duty') {
                    const targetUser = message.mentions.users.first();
                    const roleArg = args.find((a) => !a.startsWith('<@'));
                    if (!targetUser || !roleArg) {
                        await message.reply('Usage: `-comanager work @user <full|auction|tactics|lineup>`');
                        return;
                    }
                    await cmdCoManagerWork(message, targetUser.id, roleArg);
                }
                else if (sub === 'remove' || sub === 'kick' || sub === 'fire') {
                    const targetId = message.mentions.users.first()?.id || args[0]?.replace(/[<@!>]/g, '');
                    if (!targetId) {
                        await message.reply('Usage: `-comanager remove @user`');
                        return;
                    }
                    await cmdCoManagerRemove(message, targetId);
                }
                else if (sub === 'leave' || sub === 'resign') {
                    await cmdCoManagerLeave(message);
                }
                else if (sub === 'advisor' || sub === 'advisors') {
                    const arg0 = args[0]?.toLowerCase();
                    const isToggleWord = arg0 && ['on', 'off', 'true', 'false', 'allow', 'deny', '1', '0'].includes(arg0);
                    const enabled = isToggleWord ? ['on', 'true', 'allow', '1'].includes(arg0) : undefined;
                    const teamArg = isToggleWord ? args[1] : args[0];
                    await cmdCoManagerAdvisor(message, enabled, teamArg);
                }
                else {
                    await cmdCoManagerPanel(message, sub !== 'panel' && sub !== 'view' ? sub : args[0]);
                }
                return;
            }
            case 'lineup':
            case 'xi': {
                const sub = args[0]?.toLowerCase();
                if (!sub) {
                    await cmdLineupView(message);
                }
                else if (sub === 'builder' || sub === 'edit' || sub === 'pick') {
                    await cmdLineupBuilder(message, 'XI', args[1]);
                }
                else if (sub === 'order' || sub === 'ord' || sub === 'sort') {
                    await cmdLineupBuilder(message, 'ORDER', args[1]);
                }
                else if (sub === 'roles' || sub === 'subs' || sub === 'leadership') {
                    await cmdLineupBuilder(message, 'ROLES', args[1]);
                }
                else if (sub === 'auto') {
                    await cmdLineupAuto(message, args[1]);
                }
                else if (sub === 'set') {
                    await cmdLineupSet(message, args.slice(1).join(' '));
                }
                else if (sub === 'captain' || sub === 'c') {
                    await cmdLineupLeadership(message, 'CAPTAIN', args.slice(1).join(' '));
                }
                else if (sub === 'vc' || sub === 'vicecaptain') {
                    await cmdLineupLeadership(message, 'VICE_CAPTAIN', args.slice(1).join(' '));
                }
                else if (sub === 'wk' || sub === 'keeper') {
                    await cmdLineupLeadership(message, 'WICKETKEEPER', args.slice(1).join(' '));
                }
                else {
                    await cmdLineupView(message, args[0]);
                }
                return;
            }
            case 'captain':
                await cmdLineupLeadership(message, 'CAPTAIN', args.join(' '));
                return;
            case 'vc':
            case 'vicecaptain':
                await cmdLineupLeadership(message, 'VICE_CAPTAIN', args.join(' '));
                return;
            case 'keeper':
                await cmdLineupLeadership(message, 'WICKETKEEPER', args.join(' '));
                return;
            case 'tactics':
                await cmdTactics(message, args);
                return;
            case 'training':
            case 'train': {
                const parsed = parseTrainingPrefixArgs(args);
                await cmdTrainingRoom(message, parsed.playerQuery, parsed.statKey);
                return;
            }
            case 'medical':
            case 'med':
            case 'rehab':
                await cmdMedicalRoom(message, args.join(' ').trim() || undefined);
                return;
            case 'analyze':
            case 'analyzer':
            case 'analyse':
            case 'matchanalyze':
            case 'tacticsai':
                await cmdAnalyzer(message, parseAnalyzerPrefixArgs(args));
                return;
            case 'schedule': {
                const sub = args[0]?.toLowerCase();
                if (sub === 'generate' || sub === 'gen' || sub === 'reshuffle') {
                    const upper = args.map((a) => a.toUpperCase());
                    const fmt = upper.includes('SINGLE') ? 'SINGLE' : upper.includes('DOUBLE') ? 'DOUBLE' : 'GROUP_IPL';
                    const reshuffle = sub === 'reshuffle' || upper.includes('RESHUFFLE');
                    await cmdScheduleGenerate(message, fmt, reshuffle);
                }
                else if (sub === 'groups' || sub === 'group') {
                    await cmdScheduleGroups(message);
                }
                else if (sub === 'bracket') {
                    await cmdScheduleBracket(message);
                }
                else if (sub === 'calendar' || sub === 'cal') {
                    await cmdScheduleCalendar(message);
                }
                else if (sub === 'auto' || sub === 'autoseason' || sub === 'autoschedule') {
                    await cmdScheduleAutoSeason(message, parseAutoSeasonPrefixArgs(args.slice(1)));
                }
                else if (sub === 'postpone' || sub === 'delay') {
                    await cmdSchedulePostpone(message, parsePostponePrefixMins(args[1]));
                }
                else if (sub === 'autopilot') {
                    await cmdScheduleAutopilot(message, parseAutopilotPrefixArgs(args.slice(1)));
                }
                else if (sub === 'settime' || sub === 'kickoff' || sub === 'time') {
                    const rest = args.slice(1);
                    const lower = rest.map((a) => a.toLowerCase());
                    const timeIst = lower.find((a) => /^\d{1,2}(?::\d{2})?(?:am|pm)?$/i.test(a)) || '19:30';
                    const onlyToday = lower.includes('todayonly') || lower.includes('onlytoday');
                    const startDate = lower.find((a) => ['today', 'tomorrow', 'tmrw'].includes(a) || /^\+?\d{1,2}d$/.test(a) || /^\d{4}-\d{2}-\d{2}$/.test(a));
                    await cmdScheduleSetTime(message, { timeIst, startDate, onlyToday });
                }
                else if (sub === 'playoffs') {
                    await cmdSchedulePlayoffs(message);
                }
                else if (sub === 'results') {
                    const md = args[1] && /^\d+$/.test(args[1]) ? Number(args[1]) : undefined;
                    await cmdScheduleList(message, 'RESULTS', { matchday: md });
                }
                else if (sub === 'mine' || sub === 'my') {
                    await cmdScheduleList(message, 'FIXTURES', { filter: 'MINE' });
                }
                else if (sub && /^\d+$/.test(sub)) {
                    await cmdScheduleList(message, 'FIXTURES', { matchday: Number(sub) });
                }
                else if (sub === 'md' && args[1] && /^\d+$/.test(args[1])) {
                    await cmdScheduleList(message, 'FIXTURES', { matchday: Number(args[1]) });
                }
                else {
                    await cmdScheduleList(message, 'FIXTURES', { filter: sub && sub !== 'list' ? sub : undefined });
                }
                return;
            }
            case 'groups':
                await cmdScheduleGroups(message);
                return;
            case 'bracket':
            case 'playoffbracket':
                await cmdScheduleBracket(message);
                return;
            case 'calendar':
                await cmdScheduleCalendar(message);
                return;
            case 'autoschedule':
            case 'autoseason':
                await cmdScheduleAutoSeason(message, parseAutoSeasonPrefixArgs(args));
                return;
            case 'postpone':
                await cmdSchedulePostpone(message, parsePostponePrefixMins(args[0]));
                return;
            case 'autopilot':
                await cmdScheduleAutopilot(message, parseAutopilotPrefixArgs(args));
                return;
            case 'runmatchday':
                await cmdScheduleAutopilot(message, { enabled: true, runNow: true });
                return;
            case 'settime':
            case 'kickoff': {
                const lower = args.map((a) => a.toLowerCase());
                const timeIst = lower.find((a) => /^\d{1,2}(?::\d{2})?(?:am|pm)?$/i.test(a)) || '19:30';
                const onlyToday = lower.includes('todayonly') || lower.includes('onlytoday');
                const startDate = lower.find((a) => ['today', 'tomorrow', 'tmrw'].includes(a) || /^\+?\d{1,2}d$/.test(a) || /^\d{4}-\d{2}-\d{2}$/.test(a));
                await cmdScheduleSetTime(message, { timeIst, startDate, onlyToday });
                return;
            }
            case 'fixtures': {
                const arg0 = args[0]?.toLowerCase();
                if (!arg0) {
                    await cmdScheduleList(message, 'FIXTURES');
                }
                else if (/^\d+$/.test(arg0)) {
                    await cmdScheduleList(message, 'FIXTURES', { matchday: Number(arg0) });
                }
                else if (arg0 === 'md' && args[1] && /^\d+$/.test(args[1])) {
                    await cmdScheduleList(message, 'FIXTURES', { matchday: Number(args[1]) });
                }
                else if (arg0 === 'mine' || arg0 === 'my') {
                    await cmdScheduleList(message, 'FIXTURES', { filter: 'MINE' });
                }
                else {
                    await cmdScheduleList(message, 'FIXTURES', { filter: args[0] });
                }
                return;
            }
            case 'results': {
                const md = args[0] && /^\d+$/.test(args[0]) ? Number(args[0]) : undefined;
                await cmdScheduleList(message, 'RESULTS', { matchday: md });
                return;
            }
            case 'playoffs':
                await cmdSchedulePlayoffs(message);
                return;
            case 'setgroup':
                await cmdScheduleSetGroup(message, args[0] || '', args[1] || '');
                return;
            case 'lineuplock': {
                const arg0 = args[0]?.toLowerCase();
                const locked = arg0 ? !['off', 'false', 'unlock', '0'].includes(arg0) : undefined;
                await cmdLineupLock(message, locked);
                return;
            }
            case 'digest':
            case 'potd': {
                const mdArg = args.find((a) => /^\d+$/.test(a));
                const varArg = args.find((a) => !/^\d+$/.test(a));
                await cmdMatchdayDigest(message, mdArg ? Number(mdArg) : undefined, varArg);
                return;
            }
            case 'form':
                await cmdForm(message, args.join(' ') || undefined);
                return;
            case 'h2h':
                await cmdH2H(message, args[0] || '', args[1] || '');
                return;
            case 'records':
                await cmdRecords(message);
                return;
            case 'awards':
                await cmdCaps(message, 'AWARDS');
                return;
            case 'simmd':
            case 'simmatchday': {
                const live = args.some((a) => a.toLowerCase() === 'live');
                const md = args.find((a) => /^\d+$/.test(a));
                await cmdMatchSimMatchday(message, {
                    mode: live ? 'LIVE' : 'FAST',
                    matchday: md ? Number(md) : undefined,
                });
                return;
            }
            case 'stopmatch':
            case 'matchstop':
                await cmdMatchStop(message);
                return;
            case 'sim':
            case 'match': {
                if (args[0]?.toLowerCase() === 'stop') {
                    await cmdMatchStop(message);
                    return;
                }
                if (args[0]?.toLowerCase() === 'friendly') {
                    const rest = args.slice(1);
                    if (rest.length < 2) {
                        await cmdMatchFriendly(message, { home: rest[0] || '', away: rest[1] || '' });
                        return;
                    }
                    const askedLive = rest.some((a) => a.toLowerCase() === 'live');
                    const pitch = rest.find((a) => ['FLAT_HIGHWAY', 'PACE_BOUNCE', 'SPIN_TURNER', 'BALANCED'].includes(a.toUpperCase()));
                    await cmdMatchFriendly(message, {
                        home: rest[0],
                        away: rest[1],
                        pitch: pitch ? pitch.toUpperCase() : undefined,
                        mode: askedLive ? 'LIVE' : 'FAST',
                    });
                    return;
                }
                const fast = args.some((a) => a.toLowerCase() === 'fast');
                const numArg = args.find((a) => /^\d+$/.test(a));
                await cmdMatchSim(message, {
                    mode: fast ? 'FAST' : 'LIVE',
                    matchNumber: numArg ? Number(numArg) : undefined,
                });
                return;
            }
            case 'friendly': {
                const askedLive = args.some((a) => a.toLowerCase() === 'live');
                const pitch = args.find((a) => ['FLAT_HIGHWAY', 'PACE_BOUNCE', 'SPIN_TURNER', 'BALANCED'].includes(a.toUpperCase()));
                await cmdMatchFriendly(message, {
                    home: args[0] || '',
                    away: args[1] || '',
                    pitch: pitch ? pitch.toUpperCase() : undefined,
                    mode: askedLive ? 'LIVE' : 'FAST',
                });
                return;
            }
            case 'superover':
            case 'so': {
                const pitch = args.find((a) => ['FLAT_HIGHWAY', 'PACE_BOUNCE', 'SPIN_TURNER', 'BALANCED'].includes(a.toUpperCase()));
                await cmdSuperOver(message, {
                    home: args[0] || '',
                    away: args[1] || '',
                    pitch: pitch ? pitch.toUpperCase() : undefined,
                });
                return;
            }
            case 'challenge':
            case 'scrim':
            case 'scrimmage': {
                const pitch = args.find((a) => ['FLAT_HIGHWAY', 'PACE_BOUNCE', 'SPIN_TURNER', 'BALANCED'].includes(a.toUpperCase()));
                const wagerRaw = args.slice(1).find((a) => !['FLAT_HIGHWAY', 'PACE_BOUNCE', 'SPIN_TURNER', 'BALANCED'].includes(a.toUpperCase()));
                await cmdChallenge(message, {
                    opponent: args[0] || '',
                    wagerRaw,
                    pitch: pitch ? pitch.toUpperCase() : undefined,
                });
                return;
            }
            case 'daily':
            case 'checkin':
                await cmdDaily(message);
                return;
            case 'quiz':
            case 'trivia':
                await cmdQuiz(message);
                return;
            case 'scorecard': {
                const num = Number(args[0]);
                if (!Number.isFinite(num)) {
                    await message.reply('Usage: `-scorecard <match_number>`');
                    return;
                }
                await cmdMatchScorecard(message, num);
                return;
            }
            case 'standings':
            case 'table':
            case 'pt':
                await cmdStandings(message);
                return;
            case 'caps':
                await cmdCaps(message, args[0]?.toLowerCase() === 'purple'
                    ? 'PURPLE'
                    : args[0]?.toLowerCase() === 'mvp'
                        ? 'MVP'
                        : args[0]?.toLowerCase() === 'sixes'
                            ? 'SIXES'
                            : args[0]?.toLowerCase() === 'awards'
                                ? 'AWARDS'
                                : 'ORANGE');
                return;
            case 'orange':
                await cmdCaps(message, 'ORANGE');
                return;
            case 'purple':
                await cmdCaps(message, 'PURPLE');
                return;
            case 'mvp':
                await cmdCaps(message, 'MVP');
                return;
            case 'fantasy': {
                const sub = args[0]?.toLowerCase();
                if (sub === 'pick' || sub === 'set') {
                    await cmdFantasyPick(message, args.slice(1).join(' '));
                }
                else if (sub === 'lb' || sub === 'leaderboard') {
                    await cmdFantasyLb(message);
                }
                else {
                    await cmdFantasyMy(message);
                }
                return;
            }
            case 'odds':
                await cmdOdds(message, args[0] && /^\d+$/.test(args[0]) ? Number(args[0]) : undefined);
                return;
            case 'predict':
            case 'bet': {
                const sub = args[0]?.toLowerCase();
                if (!sub || sub === 'wallet' || sub === 'bal' || sub === 'mybets') {
                    await cmdPredictWallet(message);
                }
                else if (sub === 'lb' || sub === 'rich' || sub === 'top') {
                    await cmdPredictLeaderboard(message);
                }
                else if (/^\d+$/.test(sub) && args.length >= 3) {
                    const stake = args[args.length - 1];
                    const pick = args.slice(1, -1).join(' ');
                    await cmdPredictPlace(message, Number(sub), pick, stake);
                }
                else {
                    await message.reply('Usage: `-bet <match#> <team|player> <stake>` (e.g. `-bet 1 MI 10k`), `-bet wallet`, or `-bet lb`');
                }
                return;
            }
            case 'rich':
                await cmdPredictLeaderboard(message);
                return;
            case 'wallet':
            case 'mybets':
                await cmdPredictWallet(message);
                return;
            case 'admin': {
                const sub = args.shift()?.toLowerCase();
                if (sub === 'megaauction') {
                    await cmdAdminMegaAuction(message, {});
                }
                else if (sub === 'loadeftp') {
                    await cmdAdminLoadEftp(message);
                }
                else if (sub === 'lockretentions') {
                    await cmdAdminLockRetentions(message, args[0] !== 'false' && args[0] !== 'off');
                }
                else if (sub === 'registration') {
                    await cmdAdminRegistration(message, args[0] !== 'close' && args[0] !== 'false');
                }
                else if (sub === 'assign') {
                    const team = args[0];
                    const targetId = message.mentions.users.first()?.id || args[1]?.replace(/[<@!>]/g, '');
                    if (!team || !targetId) {
                        await message.reply('Usage: `-admin assign <team> @user`');
                        return;
                    }
                    await cmdAdminAssign(message, team, targetId);
                }
                else if (sub === 'sack') {
                    if (!args[0]) {
                        await message.reply('Usage: `-admin sack <team>`');
                        return;
                    }
                    await cmdAdminSack(message, args[0]);
                }
                else if (sub === 'assistant') {
                    const team = args[0];
                    const targetId = message.mentions.users.first()?.id || args[1]?.replace(/[<@!>]/g, '') || null;
                    if (!team) {
                        await message.reply('Usage: `-admin assistant <team> [@user]`');
                        return;
                    }
                    await cmdAdminAssistant(message, team, targetId);
                }
                else if (sub === 'advisor') {
                    const targetUser = message.mentions.users.first();
                    const targetId = targetUser?.id || args[0]?.replace(/[<@!>]/g, '');
                    const modeArg = args.find((a) => ['add', 'remove', 'toggle'].includes(a.toLowerCase()))?.toLowerCase();
                    if (!targetId) {
                        await message.reply('Usage: `-admin advisor @user [add|remove|toggle]`');
                        return;
                    }
                    await cmdAdminAdvisor(message, targetId, targetUser?.bot ?? false, modeArg || 'toggle');
                }
                else if (sub === 'advisorallow' || sub === 'allowadvisor') {
                    if (!args[0]) {
                        await message.reply('Usage: `-admin advisorallow <team> [on|off]`');
                        return;
                    }
                    const arg1 = args[1]?.toLowerCase();
                    const enabled = arg1 ? !['off', 'false', '0', 'deny', 'lock'].includes(arg1) : undefined;
                    await cmdAdminAdvisorAllow(message, args[0], enabled);
                }
                else if (sub === 'auctioneer') {
                    const targetUser = message.mentions.users.first();
                    const mentionedRole = message.mentions.roles.first();
                    if (mentionedRole) {
                        await cmdAdminAuctioneerRole(message, mentionedRole.id, mentionedRole.name);
                        return;
                    }
                    const targetId = targetUser?.id || args[0]?.replace(/[<@!>]/g, '');
                    const modeArg = args.find((a) => ['add', 'remove', 'toggle'].includes(a.toLowerCase()))?.toLowerCase();
                    if (!targetId) {
                        await message.reply('Usage: `-admin auctioneer @user [add|remove|toggle]` OR `-admin auctioneerrole @Role`');
                        return;
                    }
                    await cmdAdminAuctioneer(message, targetId, targetUser?.bot ?? false, modeArg || 'toggle');
                }
                else if (sub === 'auctioneerrole') {
                    const mentionedRole = message.mentions.roles.first();
                    const roleId = mentionedRole?.id || args[0]?.replace(/[<@&>]/g, '');
                    const resolvedRole = roleId && message.guild ? message.guild.roles.cache.get(roleId) : undefined;
                    if (!resolvedRole) {
                        await message.reply('Usage: `-admin auctioneerrole @Role`');
                        return;
                    }
                    await cmdAdminAuctioneerRole(message, resolvedRole.id, resolvedRole.name);
                }
                else if (sub === 'friendlyhost' || sub === 'fhost') {
                    const targetUser = message.mentions.users.first();
                    const targetId = targetUser?.id || args[0]?.replace(/[<@!>]/g, '');
                    const modeArg = args.find((a) => ['add', 'remove', 'toggle'].includes(a.toLowerCase()))?.toLowerCase();
                    if (!targetId) {
                        await message.reply('Usage: `-admin friendlyhost @user [add|remove|toggle]`');
                        return;
                    }
                    await cmdAdminFriendlyHost(message, targetId, targetUser?.bot ?? false, modeArg || 'toggle');
                }
                else if (sub === 'friendlyrole' || sub === 'frole') {
                    const mentionedRole = message.mentions.roles.first();
                    const roleId = mentionedRole?.id || args[0]?.replace(/[<@&>]/g, '');
                    const resolvedRole = roleId && message.guild ? message.guild.roles.cache.get(roleId) : undefined;
                    if (!resolvedRole) {
                        await message.reply('Usage: `-admin friendlyrole @Role`');
                        return;
                    }
                    await cmdAdminFriendlyRole(message, resolvedRole.id, resolvedRole.name);
                }
                else if (sub === 'purse') {
                    if (!args[0] || !args[1]) {
                        await message.reply('Usage: `-admin purse <team> <+5cr|-2cr>`');
                        return;
                    }
                    await cmdAdminPurse(message, args[0], args[1]);
                }
                else if (sub === 'stimulus') {
                    if (!args[0]) {
                        await message.reply('Usage: `-admin stimulus <5cr|10cr> [65cr]`');
                        return;
                    }
                    await cmdAdminStimulus(message, args[0], args[1]);
                }
                else if (sub === 'autofillsquads') {
                    await cmdAdminAutoFillSquads(message);
                }
                else if (sub === 'resetauction') {
                    await cmdAdminResetAuction(message);
                }
                else if (sub === 'resetmatches' || sub === 'wipematches') {
                    const clear = args.some((a) => ['clear', 'all', 'true', 'wipe'].includes(a.toLowerCase()));
                    await cmdAdminResetMatches(message, clear);
                }
                else if (sub === 'trades' || sub === 'trade') {
                    const arg0 = args[0]?.toLowerCase();
                    const val = arg0 ? !['off', 'false', 'close', '0'].includes(arg0) : undefined;
                    await cmdAdminTrades(message, val);
                }
                else if (sub === 'newseason') {
                    const type = args[0]?.toUpperCase() === 'MINI' ? 'MINI' : 'MEGA';
                    await cmdAdminNewSeason(message, type, true);
                }
                else if (sub === 'setlogo') {
                    if (!args[0]) {
                        await message.reply('Usage: `-admin setlogo <team> [url]`');
                        return;
                    }
                    await cmdAdminSetLogo(message, args[0], args[1] || null);
                }
                else if (sub === 'formemojis') {
                    const reset = args.some((a) => a.toLowerCase() === 'reset');
                    await cmdAdminFormEmojis(message, {
                        up: args[0] && !reset ? args[0] : undefined,
                        upright: args[1] && !reset ? args[1] : undefined,
                        right: args[2] && !reset ? args[2] : undefined,
                        downright: args[3] && !reset ? args[3] : undefined,
                        down: args[4] && !reset ? args[4] : undefined,
                        reset,
                    });
                }
                else if (sub === 'tradedeadline' || sub === 'deadline') {
                    const md = args[0] && /^\d+$/.test(args[0]) ? Number(args[0]) : 9;
                    await cmdAdminTradeDeadline(message, md);
                }
                else if (sub === 'postguide') {
                    await cmdAdminPostGuide(message);
                }
                else if (sub === 'postowner') {
                    const ch = message.mentions.channels.first();
                    await cmdAdminPostOwner(message, ch && 'send' in ch ? ch : undefined);
                }
                else if (sub === 'postdocs') {
                    const ch = message.mentions.channels.first();
                    await cmdAdminPostDocs(message, ch && 'send' in ch ? ch : undefined);
                }
                else if (sub === 'antiping' || sub === 'noping') {
                    const arg0 = args[0]?.toLowerCase();
                    const desired = arg0 ? ['on', 'true', 'enable', '1'].includes(arg0) ? true : ['off', 'false', 'disable', '0'].includes(arg0) ? false : undefined : undefined;
                    await cmdAdminAntiPing(message, desired);
                }
                else if (sub === 'newspaper' || sub === 'gazette' || sub === 'frontpage') {
                    const arg0 = args[0]?.toLowerCase();
                    const desired = arg0 ? ['on', 'true', 'enable', '1'].includes(arg0) ? true : ['off', 'false', 'disable', '0', 'previous', 'legacy'].includes(arg0) ? false : undefined : undefined;
                    await cmdAdminNewspaper(message, desired);
                }
                else {
                    await cmdHelp(message);
                }
                return;
            }
            case 'assign': {
                const team = args[0];
                const targetId = message.mentions.users.first()?.id || args[1]?.replace(/[<@!>]/g, '');
                if (!team || !targetId) {
                    await message.reply('Usage: `-assign <team> @user`');
                    return;
                }
                await cmdAdminAssign(message, team, targetId);
                return;
            }
            case 'sack': {
                if (!args[0]) {
                    await message.reply('Usage: `-sack <team>`');
                    return;
                }
                await cmdAdminSack(message, args[0]);
                return;
            }
            case 'advisorallow':
            case 'allowadvisor': {
                const arg0 = args[0]?.toLowerCase();
                const isToggleWord = arg0 && ['on', 'off', 'true', 'false', 'allow', 'deny', '1', '0'].includes(arg0);
                if (isToggleWord) {
                    await cmdCoManagerAdvisor(message, ['on', 'true', 'allow', '1'].includes(arg0), args[1]);
                }
                else if (args[0]) {
                    const arg1 = args[1]?.toLowerCase();
                    const enabled = arg1 ? !['off', 'false', '0', 'deny', 'lock'].includes(arg1) : undefined;
                    await cmdAdminAdvisorAllow(message, args[0], enabled);
                }
                else {
                    await cmdCoManagerAdvisor(message);
                }
                return;
            }
            case 'antiping':
            case 'noping': {
                const arg0 = args[0]?.toLowerCase();
                const desired = arg0 ? ['on', 'true', 'enable', '1'].includes(arg0) ? true : ['off', 'false', 'disable', '0'].includes(arg0) ? false : undefined : undefined;
                await cmdAdminAntiPing(message, desired);
                return;
            }
            case 'newspaper':
            case 'gazette': {
                const arg0 = args[0]?.toLowerCase();
                const desired = arg0 ? ['on', 'true', 'enable', '1'].includes(arg0) ? true : ['off', 'false', 'disable', '0', 'previous', 'legacy'].includes(arg0) ? false : undefined : undefined;
                await cmdAdminNewspaper(message, desired);
                return;
            }
            case 'resetmatches':
            case 'wipematches': {
                const clear = args.some((a) => ['clear', 'all', 'true', 'wipe'].includes(a.toLowerCase()));
                await cmdAdminResetMatches(message, clear);
                return;
            }
            case 'gitpull':
            case 'pull':
                await handleCricVerseGitPull(message, args);
                return;
            case 'gitpullback':
            case 'rollback':
                await handleCricVerseGitPullBack(message);
                return;
            default:
                return;
        }
    }
    catch (error) {
        logger.error({ error, cmd }, 'Error executing prefix command');
        await message.reply('❌ Unexpected error running that command.').catch(() => { });
    }
}
