import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, } from 'discord.js';
import { MAX_UNSOLD_NOMINATIONS_PER_TEAM } from '../config/constants.js';
import { FIELD_PRESET_MAP } from '../config/fieldPresets.js';
import { prisma } from '../database/prisma.js';
import { GENERAL_COMMANDS_LOCKED_MSG, isAuctionHallChannel, isAuctioneerOrAdmin, isFriendlyHostOrAdmin, isGeneralChannel, isHeadAdminOrOwner, isOwnerUser, isStaffOrAdmin, } from '../utils/discordHelpers.js';
import { logger } from '../utils/logger.js';
import { getOrCreateActiveSeason } from '../services/seasonService.js';
import { findPlayerByQuery } from '../services/playerService.js';
import { LEAGUE_CATALOG, getLeagueDefinition, resolveTeamCode } from '../config/teams.js';
import { getAllOpenTeamsAcrossUnlockedLeagues, resolveLeagueSeasonForContext } from '../services/leagueUnlockService.js';
import { getTeamWithSquad } from '../services/squadService.js';
import { buildMatchResultEmbed, runScheduledOrFriendlyMatch } from '../services/tournamentService.js';
import { analyzeCompletedMatch, applyRecommendedTeamTactics, buildSquadAnalyzerPayload, } from '../services/analyzerService.js';
import { enhanceFriendlyEmbedWithTurningPoints, handleQuizButtonPress, respondToFriendlyChallenge, simulateSuperOverDuel, } from '../services/miniGamesService.js';
import { CO_MANAGER_PRESETS, approveApplication, assignOrUpdateTeamCoManager, findServerOnboardingRoles, hasTeamDuty, isMemberAdvisor, rejectApplication, removeTeamCoManager, resolveUserTeam, setTeamAdvisorAccess, submitManagerApplication, switchTeamActiveBidder, updateCoManagerDuties, } from '../services/registrationService.js';
import { buildPoolPickerPanelPayload, buildPoolShortlistBoardEmbed, clearMyPoolPicks, toggleManyPlayersInPool, } from '../services/poolPickService.js';
import { autocompleteUnownedAuctionPlayers, autoNominateAiUnsoldForTeam, buildAdminPlayerCallPanelPayload, buildUnsoldNominationPanelPayload, buildUnsoldNominationsBoardEmbed, handlePoolGateButtonInteraction, handleRtmButtonInteraction, removeUnsoldNominationForTeam, settleActiveLot, startNextQueuedLot, togglePauseAuction, } from '../services/auctionService.js';
import { buildAuctionHelperMessagePayload, } from '../services/auctionAiHelperService.js';
import { respondToPlayerTrade } from '../services/tradeService.js';
import { handleLiveMatchInteraction } from '../services/liveMatchConsole.js';
import { renderFieldSettingMap } from '../renderers/cricketGifRenderer.js';
import { assignBowlerToOvers, assignTeamLeadershipRole, autoConfigurePlayingXi, buildAutoPlayingXi, deleteTacticsPreset, loadTacticsPreset, parseJsonIdList, parseTeamTactics, renameTacticsPreset, reorderPlayingXiPlayer, resetTeamTacticsToDefault, resolveAuthorizedTeam, resolvePlannedOverTactics, saveTacticsPreset, setBatterTacticalPlan, setBowlerTacticalPlan, setImpactSubsFromIds, setOppositionMatchupPlan, setPlayingXiFromIds, setSituationalImpactPlan, swapPlayingXiPlayers, updateTeamTactics, validateTossSwapEligibility, } from '../services/squadService.js';
import { cancelFacilitySession, hydrateRosterWithBoosts, startMedicalSession, startTrainingSession, } from '../services/facilityService.js';
import { buildCoManagerPanelPayload, buildLineupBuilderPayload, buildLineupCardPayload, buildMedicalRoomPayload, buildTacticsMessagePayload, buildTrainingRoomPayload, cmdCoManagerAdvisor, cmdCoManagerAssign, cmdCoManagerLeave, cmdCoManagerPanel, cmdCoManagerRemove, cmdCoManagerWork, cmdForm, cmdGuide, cmdHelp, cmdIconBoard, cmdIconList, cmdIconPick, cmdIconRelease, cmdIconToggle, cmdLeagueAutoUnlock, cmdLeagueList, cmdLeagueSetup, cmdLeagueSwitch, cmdLeagueUnlock, cmdLineupAuto, cmdLineupBuilder, cmdLineupLeadership, cmdLineupSet, cmdLineupView, cmdMedicalRoom, cmdPlayerSearch, cmdPlayerView, cmdRegister, cmdRelease, cmdRetain, cmdRetainables, cmdRetentionsList, cmdSetup, cmdSquad, cmdStaffDirectory, cmdTactics, cmdTrainingRoom, cmdAnalyzer, cmdTeamInfo, cmdTeams, cmdTradeList, cmdTradePropose, cmdTradeRespond, computeBalancedOverBowlerPlan, } from '../handlers/leagueHandlers.js';
import { buildMatchdaySchedulePayload, buildTeamFixturesPayload, cmdAuctionBidder, cmdAuctionCallPlayer, cmdAuctionContinue, cmdAuctionHelper, cmdAuctionNext, cmdAuctionNominate, cmdAuctionPause, cmdAuctionPick, cmdAuctionPoolMode, cmdAuctionPools, cmdAuctionRoomLock, cmdAuctionRtm, cmdAuctionSneakPeek, cmdAuctionSold, cmdAuctionStart, cmdAuctionStatus, cmdAuctionStop, cmdAuctionTimer, cmdAuctionUnsold, cmdBid, cmdCaps, cmdFantasyLb, cmdFantasyMy, cmdFantasyPick, cmdH2H, cmdLineupLock, cmdMatchFriendly, cmdMatchScorecard, cmdMatchSim, cmdMatchSimMatchday, cmdMatchStop, cmdMatchdayDigest, cmdOdds, cmdPredictLeaderboard, cmdPredictPlace, cmdPredictWallet, cmdQuiz, cmdRecords, cmdScheduleAutopilot, cmdScheduleAutoSeason, cmdScheduleBracket, cmdScheduleCalendar, cmdScheduleGenerate, cmdScheduleGroups, cmdScheduleList, cmdSchedulePlayoffs, cmdSchedulePostpone, cmdScheduleSetGroup, cmdScheduleSetTime, cmdStandings, cmdSuperOver, cmdChallenge, cmdDaily, } from '../handlers/auctionAndMatchHandlers.js';
import { cmdAdminAdvisor, cmdAdminAntiPing, cmdAdminAssign, cmdAdminAssistant, cmdAdminAuctioneer, cmdAdminAuctioneerRole, cmdAdminAutoFillSquads, cmdAdminFormEmojis, cmdAdminFriendlyHost, cmdAdminFriendlyRole, cmdAdminLoadEftp, cmdAdminLockRetentions, cmdAdminMegaAuction, cmdAdminNewSeason, cmdAdminNewspaper, cmdAdminPostDocs, cmdAdminPostGuide, cmdAdminPostOwner, cmdAdminPurse, cmdOwnerHelp, cmdAdminRegistration, cmdAdminResetAuction, cmdAdminResetMatches, cmdAdminSack, cmdAdminSetLogo, cmdAdminStimulus, cmdAdminTradeDeadline, cmdAdminTrades, } from '../handlers/adminHandlers.js';
function resolveInitialSlashEphemeral(interaction) {
    const cmd = interaction.commandName;
    const chName = interaction.channel && 'name' in interaction.channel && typeof interaction.channel.name === 'string'
        ? interaction.channel.name.toLowerCase()
        : '';
    const inWarRoom = chName.includes('war-room');
    if (cmd === 'antiping')
        return true;
    if (cmd === 'admin' && interaction.options.getSubcommand(false) === 'antiping')
        return true;
    if (cmd === 'ownerhelp') {
        const inOwnerConsole = ['owner-console', 'owner-hq', 'owner-zone', 'admin-hq', 'staff-chat'].some((k) => chName.includes(k));
        return !inOwnerConsole;
    }
    if (cmd === 'lineup' || cmd === 'tactics' || cmd === 'training' || cmd === 'medical')
        return !inWarRoom;
    if (cmd === 'analyzer') {
        const sub = interaction.options.getSubcommand(false);
        return sub === 'squad' || sub === 'apply' ? !inWarRoom : false;
    }
    if (cmd === 'comanager') {
        const sub = interaction.options.getSubcommand(false);
        return sub === 'panel' || sub === 'assign' ? !inWarRoom : false;
    }
    if (cmd === 'auction') {
        const sub = interaction.options.getSubcommand(false);
        if (sub === 'helper' || sub === 'nominate' || sub === 'pick')
            return !inWarRoom;
        return sub === 'start' || sub === 'stop' || sub === 'next' || sub === 'player' || sub === 'sold';
    }
    if (cmd === 'trade') {
        const sub = interaction.options.getSubcommand(false);
        return sub === 'propose' || sub === 'reject' || sub === 'cancel';
    }
    return false;
}
const AUTOCOMPLETE_TEAM_TTL_MS = 45_000;
const AUTOCOMPLETE_FAST_TTL_MS = 15_000;
const AUTOCOMPLETE_DB_RACE_MS = 1_100;
const MAX_AUTOCOMPLETE_CACHE = 48;
const teamAutocompleteCache = new Map();
const teamAutocompleteInFlight = new Map();
const registerAutocompleteCache = new Map();
const auctionPlayerAutocompleteCache = new Map();
const STATIC_TEAM_CHOICES = LEAGUE_CATALOG.flatMap((league) => league.teams.map((t) => ({
    code: t.code,
    name: t.name,
    seasonId: `static_${league.code}`,
    leagueCode: league.code,
})));
function setBoundedAutocompleteCache(cache, key, value) {
    if (!cache.has(key) && cache.size >= MAX_AUTOCOMPLETE_CACHE) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined)
            cache.delete(oldest);
    }
    cache.set(key, value);
}
function loadGuildTeamAutocompleteRows(guildId, channelId) {
    const existing = teamAutocompleteInFlight.get(guildId);
    if (existing)
        return existing;
    const job = (async () => {
        const [allSeasons, ctxTeam, cfg] = await Promise.all([
            prisma.leagueSeason.findMany({
                where: { guildId },
                orderBy: [{ seasonNumber: 'desc' }, { createdAt: 'desc' }],
                select: {
                    id: true,
                    leagueCode: true,
                    status: true,
                    teams: { select: { code: true, name: true }, orderBy: { code: 'asc' } },
                },
            }),
            channelId
                ? prisma.franchiseTeam.findFirst({
                    where: {
                        guildId,
                        OR: [{ officeChannelId: channelId }, { stadiumChannelId: channelId }],
                    },
                    select: { seasonId: true },
                })
                : Promise.resolve(null),
            prisma.guildConfig.findUnique({ where: { guildId }, select: { activeSeasonId: true } }),
        ]);
        const seenLeagues = new Set();
        const dedupedTeams = [];
        for (const s of allSeasons) {
            const lc = (s.leagueCode || 'IPL').toUpperCase();
            if (seenLeagues.has(lc))
                continue;
            seenLeagues.add(lc);
            for (const t of s.teams) {
                dedupedTeams.push({
                    code: t.code,
                    name: t.name,
                    seasonId: s.id,
                    leagueCode: lc,
                });
            }
        }
        const priorityId = ctxTeam?.seasonId || cfg?.activeSeasonId || allSeasons[0]?.id || null;
        dedupedTeams.sort((a, b) => Number(b.seasonId === priorityId) - Number(a.seasonId === priorityId));
        const resolved = dedupedTeams.length > 0 ? dedupedTeams : STATIC_TEAM_CHOICES;
        setBoundedAutocompleteCache(teamAutocompleteCache, guildId, {
            fetchedAt: Date.now(),
            teams: resolved,
        });
        return resolved;
    })().finally(() => {
        teamAutocompleteInFlight.delete(guildId);
    });
    setBoundedAutocompleteCache(teamAutocompleteInFlight, guildId, job);
    return job;
}
function raceWithTimeout(promise, ms = AUTOCOMPLETE_DB_RACE_MS) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('AUTOCOMPLETE_TIMEOUT')), ms);
        promise.then((val) => {
            clearTimeout(timer);
            resolve(val);
        }, (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}
function filterTeamChoices(list, q, prioritySeasonId) {
    const ordered = prioritySeasonId
        ? [...list].sort((a, b) => Number(b.seasonId === prioritySeasonId) - Number(a.seasonId === prioritySeasonId))
        : list;
    const out = [];
    const seenCodes = new Set();
    for (const t of ordered) {
        if (seenCodes.has(t.code))
            continue;
        const def = getLeagueDefinition(t.leagueCode);
        if (q &&
            !t.code.toLowerCase().includes(q) &&
            !t.name.toLowerCase().includes(q) &&
            !def.shortName.toLowerCase().includes(q) &&
            !(t.leagueCode || '').toLowerCase().includes(q)) {
            continue;
        }
        seenCodes.add(t.code);
        out.push({
            name: `[${def.shortName}] ${t.code} — ${t.name}`.slice(0, 100),
            value: t.code,
        });
        if (out.length >= 25)
            break;
    }
    return out;
}
export async function onInteractionCreate(interaction) {
    try {
        if (interaction.isAutocomplete() && interaction.guildId) {
            const guildId = interaction.guildId;
            const focused = interaction.options.getFocused(true);
            const q = String(focused.value || '').trim().toLowerCase();
            if (interaction.commandName === 'auction') {
                const sub = interaction.options.getSubcommand(false);
                if ((sub === 'player' || sub === 'next') && focused.name === 'player') {
                    const leagueOpt = interaction.options.getString('league')?.trim().toUpperCase() || '';
                    const cacheKey = `${guildId}:${leagueOpt || interaction.channelId || 'default'}:${q}`;
                    const cached = auctionPlayerAutocompleteCache.get(cacheKey);
                    if (cached && Date.now() - cached.fetchedAt < AUTOCOMPLETE_FAST_TTL_MS) {
                        await interaction.respond(cached.choices).catch(() => { });
                        return;
                    }
                    try {
                        const choices = await raceWithTimeout((async () => {
                            let seasonId = null;
                            if (leagueOpt) {
                                const ls = await prisma.leagueSeason.findFirst({
                                    where: { guildId, leagueCode: leagueOpt },
                                    orderBy: [{ seasonNumber: 'desc' }, { createdAt: 'desc' }],
                                    select: { id: true },
                                });
                                seasonId = ls?.id || null;
                            }
                            if (!seasonId && interaction.channelId) {
                                const chSeason = await prisma.leagueSeason.findFirst({
                                    where: {
                                        guildId,
                                        OR: [
                                            { auctionChannelId: interaction.channelId },
                                            { auctionLogChannelId: interaction.channelId },
                                            { matchChannelId: interaction.channelId },
                                        ],
                                    },
                                    orderBy: { createdAt: 'desc' },
                                    select: { id: true },
                                });
                                seasonId = chSeason?.id || null;
                            }
                            if (!seasonId) {
                                const cfg = await prisma.guildConfig.findUnique({
                                    where: { guildId },
                                    select: { activeSeasonId: true },
                                });
                                seasonId = cfg?.activeSeasonId || null;
                            }
                            if (!seasonId)
                                return [];
                            return await autocompleteUnownedAuctionPlayers(seasonId, q);
                        })());
                        setBoundedAutocompleteCache(auctionPlayerAutocompleteCache, cacheKey, {
                            fetchedAt: Date.now(),
                            choices,
                        });
                        await interaction.respond(choices).catch(() => { });
                    }
                    catch (acErr) {
                        logger.warn({ err: acErr, guildId, cmd: 'auction' }, 'Auction autocomplete fallback used');
                        await interaction.respond(cached?.choices || []).catch(() => { });
                    }
                    return;
                }
            }
            if (['team', 'home', 'away', 'team1', 'team2'].includes(focused.name)) {
                if (interaction.commandName === 'register') {
                    const cachedReg = registerAutocompleteCache.get(guildId);
                    const formatReg = (rows) => rows
                        .filter((x) => !q ||
                        x.code.toLowerCase().includes(q) ||
                        x.name.toLowerCase().includes(q) ||
                        x.leagueShort.toLowerCase().includes(q))
                        .slice(0, 25)
                        .map((x) => ({
                        name: `[${x.leagueShort}] ${x.code} — ${x.name}`.slice(0, 100),
                        value: x.code,
                    }));
                    if (cachedReg && Date.now() - cachedReg.fetchedAt < AUTOCOMPLETE_FAST_TTL_MS) {
                        await interaction.respond(formatReg(cachedReg.choices)).catch(() => { });
                        return;
                    }
                    try {
                        const openAcross = await raceWithTimeout(getAllOpenTeamsAcrossUnlockedLeagues(guildId));
                        const mapped = openAcross.map((x) => ({
                            code: x.team.code,
                            name: x.team.name,
                            leagueShort: x.league.shortName,
                        }));
                        setBoundedAutocompleteCache(registerAutocompleteCache, guildId, {
                            fetchedAt: Date.now(),
                            choices: mapped,
                        });
                        await interaction.respond(formatReg(mapped)).catch(() => { });
                    }
                    catch (regErr) {
                        logger.warn({ err: regErr, guildId, cmd: 'register' }, 'Register team autocomplete fallback used');
                        const fallback = cachedReg?.choices ||
                            STATIC_TEAM_CHOICES.map((t) => ({
                                code: t.code,
                                name: t.name,
                                leagueShort: getLeagueDefinition(t.leagueCode).shortName,
                            }));
                        await interaction.respond(formatReg(fallback)).catch(() => { });
                    }
                    return;
                }
                const cachedTeams = teamAutocompleteCache.get(guildId);
                if (cachedTeams && Date.now() - cachedTeams.fetchedAt < AUTOCOMPLETE_TEAM_TTL_MS) {
                    await interaction.respond(filterTeamChoices(cachedTeams.teams, q)).catch(() => { });
                    return;
                }
                try {
                    const list = await raceWithTimeout(loadGuildTeamAutocompleteRows(guildId, interaction.channelId));
                    await interaction.respond(filterTeamChoices(list, q)).catch(() => { });
                }
                catch (teamAcErr) {
                    logger.warn({ err: teamAcErr, guildId, cmd: interaction.commandName }, 'Team autocomplete DB lookup timed out/failed; serving instant fallback');
                    const fallback = cachedTeams?.teams || STATIC_TEAM_CHOICES;
                    // Cache fallback briefly (10s) so rapid keystrokes don't block while background DB refresh finishes
                    setBoundedAutocompleteCache(teamAutocompleteCache, guildId, {
                        fetchedAt: Date.now() - (AUTOCOMPLETE_TEAM_TTL_MS - 10_000),
                        teams: fallback,
                    });
                    await interaction.respond(filterTeamChoices(fallback, q)).catch(() => { });
                }
                return;
            }
            await interaction.respond([]).catch(() => { });
            return;
        }
        if (interaction.isChatInputCommand()) {
            const chNameNorm = interaction.channel && 'name' in interaction.channel && typeof interaction.channel.name === 'string'
                ? interaction.channel.name.toLowerCase().replace(/[^a-z0-9-]+/g, '')
                : '';
            const ownerActor = interaction.guild ? isOwnerUser(interaction.guild, interaction.user.id) : false;
            if (interaction.guild && !ownerActor) {
                if (chNameNorm.includes('auction-hall') && interaction.commandName !== 'auction') {
                    await interaction
                        .reply({
                        content: '🚫 Commands are disabled in `#auction-hall`! Only live price bidding (`2`, `4.5`, `75l`), bots, and Owner messages are allowed here. Please use `#bot-commands` or your `#war-room` for commands.',
                        ephemeral: true,
                    })
                        .catch(() => { });
                    return;
                }
                if (isGeneralChannel(interaction.channel)) {
                    await interaction
                        .reply({
                        content: GENERAL_COMMANDS_LOCKED_MSG,
                        ephemeral: true,
                    })
                        .catch(() => { });
                    return;
                }
            }
            if (interaction.guild && !isHeadAdminOrOwner(interaction)) {
                const subCmd = interaction.options.getSubcommand(false);
                const isLockedMatchCmd = (interaction.commandName === 'match' && (subCmd === 'sim' || subCmd === 'sim_matchday')) ||
                    (interaction.commandName === 'schedule' && (subCmd === 'generate' || subCmd === 'playoffs' || subCmd === 'calendar'));
                if (isLockedMatchCmd) {
                    await interaction
                        .reply({
                        content: '🔒 **Official Match Simulation & Schedules are locked!** Only the **Server Owner** and **Head Admins** can run them.',
                        ephemeral: true,
                    })
                        .catch(() => { });
                    return;
                }
            }
            // Acknowledge Discord within 3s immediately before running any database queries!
            await interaction.deferReply({ ephemeral: resolveInitialSlashEphemeral(interaction) }).catch(() => { });
            if (interaction.guild) {
                const inAuctionHall = await isAuctionHallChannel(interaction.guildId, {
                    id: interaction.channelId,
                    name: interaction.channel && 'name' in interaction.channel ? interaction.channel.name : null,
                });
                if (inAuctionHall && !ownerActor) {
                    const cfgPerm = await prisma.guildConfig.findUnique({
                        where: { guildId: interaction.guildId },
                        select: { staffRoleId: true, auctioneerRoleId: true },
                    });
                    const allowAuctioneerInHall = interaction.commandName === 'auction' &&
                        (interaction.options.getSubcommand(false) === 'rtm' ||
                            isAuctioneerOrAdmin(interaction, cfgPerm?.staffRoleId, cfgPerm?.auctioneerRoleId));
                    if (!allowAuctioneerInHall) {
                        await interaction
                            .editReply({
                            content: '🚫 Commands are disabled in `#auction-hall`! Only live price bidding (`2`, `4.5`, `75l`), bots, Auctioneers, and Owner commands are allowed here. Please use `#bot-commands` or your `#war-room`.',
                        })
                            .catch(() => { });
                        return;
                    }
                }
            }
            const cmd = interaction.commandName;
            switch (cmd) {
                case 'help':
                    await cmdHelp(interaction);
                    return;
                case 'staff':
                    await cmdStaffDirectory(interaction);
                    return;
                case 'guide':
                    await cmdGuide(interaction, interaction.options.getString('section') || undefined);
                    return;
                case 'ownerhelp':
                    await cmdOwnerHelp(interaction, interaction.options.getString('section') || undefined);
                    return;
                case 'setup':
                    await cmdSetup(interaction);
                    return;
                case 'register':
                    await cmdRegister(interaction, interaction.options.getString('team', true), interaction.options.getString('note') || undefined);
                    return;
                case 'teams':
                    await cmdTeams(interaction, interaction.options.getString('league') || undefined);
                    return;
                case 'league': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'list') {
                        await cmdLeagueList(interaction);
                    }
                    else if (sub === 'unlock') {
                        await cmdLeagueUnlock(interaction, interaction.options.getString('league') || undefined);
                    }
                    else if (sub === 'switch') {
                        await cmdLeagueSwitch(interaction, interaction.options.getString('league', true));
                    }
                    else if (sub === 'autounlock') {
                        await cmdLeagueAutoUnlock(interaction, interaction.options.getBoolean('enabled') ?? undefined);
                    }
                    else if (sub === 'setup') {
                        await cmdLeagueSetup(interaction, interaction.options.getString('league') || undefined);
                    }
                    else if (sub === 'assign') {
                        await cmdAdminAssign(interaction, interaction.options.getString('team', true), interaction.options.getUser('user', true).id);
                    }
                    else if (sub === 'sack') {
                        await cmdAdminSack(interaction, interaction.options.getString('team', true));
                    }
                    return;
                }
                case 'team':
                    await cmdTeamInfo(interaction, interaction.options.getString('team') || undefined);
                    return;
                case 'retain':
                    await cmdRetain(interaction, interaction.options.getString('player') || undefined, interaction.options.getString('price') || undefined, interaction.options.getString('team') || undefined);
                    return;
                case 'icon': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'list') {
                        await cmdIconList(interaction, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'pick' || sub === 'change') {
                        await cmdIconPick(interaction, interaction.options.getString('player') || undefined, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'release') {
                        await cmdIconRelease(interaction, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'board') {
                        await cmdIconBoard(interaction);
                    }
                    else if (sub === 'toggle') {
                        await cmdIconToggle(interaction, interaction.options.getBoolean('enabled') ?? undefined);
                    }
                    return;
                }
                case 'release':
                    await cmdRelease(interaction, interaction.options.getString('player', true), interaction.options.getString('team') || undefined);
                    return;
                case 'retentions':
                    await cmdRetentionsList(interaction, interaction.options.getString('league') || undefined);
                    return;
                case 'retainables':
                    await cmdRetainables(interaction, interaction.options.getString('team') || undefined);
                    return;
                case 'player': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'view') {
                        await cmdPlayerView(interaction, interaction.options.getString('name', true));
                    }
                    else {
                        await cmdPlayerSearch(interaction, {
                            query: interaction.options.getString('query') || undefined,
                            role: interaction.options.getString('role') || undefined,
                            origin: interaction.options.getString('origin') || undefined,
                            set: interaction.options.getString('set') || undefined,
                            league: interaction.options.getString('league') || undefined,
                        });
                    }
                    return;
                }
                case 'auction': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'start') {
                        await cmdAuctionStart(interaction, interaction.options.getString('set') || undefined, interaction.options.getString('mode') || undefined, interaction.options.getString('league') || undefined);
                    }
                    else if (sub === 'pick') {
                        await cmdAuctionPick(interaction, {
                            poolArg: interaction.options.getString('pool') || undefined,
                            playerArg: interaction.options.getString('player') || undefined,
                            removeFlag: interaction.options.getBoolean('remove') ?? false,
                            teamArg: interaction.options.getString('team') || undefined,
                        });
                    }
                    else if (sub === 'poolmode') {
                        await cmdAuctionPoolMode(interaction, interaction.options.getString('mode') || undefined);
                    }
                    else if (sub === 'stop') {
                        await cmdAuctionStop(interaction, interaction.options.getString('league') || undefined);
                    }
                    else if (sub === 'continue') {
                        await cmdAuctionContinue(interaction, interaction.options.getString('set') || undefined, interaction.options.getString('league') || undefined);
                    }
                    else if (sub === 'next') {
                        await cmdAuctionNext(interaction, interaction.options.getString('player') || undefined, interaction.options.getString('set') || undefined, interaction.options.getString('league') || undefined);
                    }
                    else if (sub === 'player') {
                        await cmdAuctionCallPlayer(interaction, interaction.options.getString('player') || undefined);
                    }
                    else if (sub === 'bidder') {
                        await cmdAuctionBidder(interaction, interaction.options.getString('target') || undefined, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'roomlock') {
                        await cmdAuctionRoomLock(interaction, interaction.options.getString('mode', true));
                    }
                    else if (sub === 'status') {
                        await cmdAuctionStatus(interaction);
                    }
                    else if (sub === 'pause') {
                        await cmdAuctionPause(interaction);
                    }
                    else if (sub === 'sold') {
                        await cmdAuctionSold(interaction);
                    }
                    else if (sub === 'unsold') {
                        await cmdAuctionUnsold(interaction, interaction.options.getString('mode') || undefined);
                    }
                    else if (sub === 'helper') {
                        await cmdAuctionHelper(interaction, interaction.options.getString('player') || undefined, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'nominate') {
                        await cmdAuctionNominate(interaction, interaction.options.getString('player') || undefined, interaction.options.getBoolean('remove') ?? false, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'timer') {
                        await cmdAuctionTimer(interaction, interaction.options.getInteger('seconds', true));
                    }
                    else if (sub === 'sneakpeek') {
                        await cmdAuctionSneakPeek(interaction, interaction.options.getString('set') || undefined);
                    }
                    else if (sub === 'rtm') {
                        await cmdAuctionRtm(interaction, interaction.options.getString('action', true), interaction.options.getString('league') || undefined);
                    }
                    else if (sub === 'pools') {
                        await cmdAuctionPools(interaction, interaction.options.getString('pool') || undefined);
                    }
                    return;
                }
                case 'pools':
                    await cmdAuctionPools(interaction, interaction.options.getString('pool') || undefined, interaction.options.getString('league') || undefined);
                    return;
                case 'bid':
                    await cmdBid(interaction, interaction.options.getString('amount') || undefined, interaction.options.getString('team') || undefined);
                    return;
                case 'trade': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'propose') {
                        await cmdTradePropose(interaction, {
                            targetTeam: interaction.options.getString('team', true),
                            give: interaction.options.getString('give') || undefined,
                            get: interaction.options.getString('get') || undefined,
                            cash: interaction.options.getString('cash') || undefined,
                            note: interaction.options.getString('note') || undefined,
                        });
                    }
                    else if (sub === 'list') {
                        await cmdTradeList(interaction, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'accept') {
                        await cmdTradeRespond(interaction, interaction.options.getString('id', true), 'ACCEPT');
                    }
                    else if (sub === 'reject') {
                        await cmdTradeRespond(interaction, interaction.options.getString('id', true), 'REJECT');
                    }
                    else if (sub === 'cancel') {
                        await cmdTradeRespond(interaction, interaction.options.getString('id', true), 'CANCEL');
                    }
                    return;
                }
                case 'squad':
                    await cmdSquad(interaction, interaction.options.getString('team') || undefined);
                    return;
                case 'comanager': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'assign') {
                        const target = interaction.options.getUser('user', true);
                        await cmdCoManagerAssign(interaction, target.id, target.bot, interaction.options.getString('role') || undefined, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'work') {
                        const target = interaction.options.getUser('user', true);
                        await cmdCoManagerWork(interaction, target.id, interaction.options.getString('role', true), interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'remove') {
                        await cmdCoManagerRemove(interaction, interaction.options.getUser('user', true).id, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'leave') {
                        await cmdCoManagerLeave(interaction);
                    }
                    else if (sub === 'advisor') {
                        await cmdCoManagerAdvisor(interaction, interaction.options.getBoolean('enabled') ?? undefined, interaction.options.getString('team') || undefined);
                    }
                    else {
                        await cmdCoManagerPanel(interaction, interaction.options.getString('team') || undefined);
                    }
                    return;
                }
                case 'lineup': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'view') {
                        await cmdLineupView(interaction, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'builder') {
                        const tabOpt = interaction.options.getString('tab') || 'XI';
                        await cmdLineupBuilder(interaction, tabOpt, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'order') {
                        await cmdLineupBuilder(interaction, 'ORDER', interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'auto') {
                        await cmdLineupAuto(interaction, interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'set') {
                        await cmdLineupSet(interaction, interaction.options.getString('players', true), interaction.options.getString('team') || undefined);
                    }
                    else if (sub === 'captain') {
                        await cmdLineupLeadership(interaction, 'CAPTAIN', interaction.options.getString('player', true));
                    }
                    else if (sub === 'vicecaptain') {
                        await cmdLineupLeadership(interaction, 'VICE_CAPTAIN', interaction.options.getString('player', true));
                    }
                    else if (sub === 'keeper') {
                        await cmdLineupLeadership(interaction, 'WICKETKEEPER', interaction.options.getString('player', true));
                    }
                    else if (sub === 'lock') {
                        await cmdLineupLock(interaction, interaction.options.getBoolean('locked') ?? undefined);
                    }
                    return;
                }
                case 'tactics':
                    await cmdTactics(interaction);
                    return;
                case 'training':
                    await cmdTrainingRoom(interaction, interaction.options.getString('player') || undefined, interaction.options.getString('stat') || undefined);
                    return;
                case 'medical':
                    await cmdMedicalRoom(interaction, interaction.options.getString('player') || undefined);
                    return;
                case 'analyzer': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'match') {
                        await cmdAnalyzer(interaction, {
                            mode: 'MATCH',
                            matchNumber: interaction.options.getInteger('number') || undefined,
                            teamCode: interaction.options.getString('team') || undefined,
                        });
                    }
                    else if (sub === 'apply') {
                        await cmdAnalyzer(interaction, {
                            mode: 'APPLY',
                            teamCode: interaction.options.getString('team') || undefined,
                            pitch: interaction.options.getString('pitch') || undefined,
                        });
                    }
                    else {
                        await cmdAnalyzer(interaction, {
                            mode: 'SQUAD',
                            teamCode: interaction.options.getString('team') || undefined,
                            pitch: interaction.options.getString('pitch') || undefined,
                        });
                    }
                    return;
                }
                case 'schedule': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'generate') {
                        const fmt = interaction.options.getString('format') || 'GROUP_IPL';
                        const reshuffle = interaction.options.getBoolean('reshuffle') ?? false;
                        await cmdScheduleGenerate(interaction, fmt, reshuffle);
                    }
                    else if (sub === 'groups') {
                        await cmdScheduleGroups(interaction);
                    }
                    else if (sub === 'bracket') {
                        await cmdScheduleBracket(interaction);
                    }
                    else if (sub === 'mine') {
                        await cmdScheduleList(interaction, 'FIXTURES', { filter: 'MINE' });
                    }
                    else if (sub === 'calendar') {
                        await cmdScheduleCalendar(interaction);
                    }
                    else if (sub === 'autoseason') {
                        await cmdScheduleAutoSeason(interaction, {
                            kickoffIst: interaction.options.getString('kickoff_ist') ?? undefined,
                            startDate: interaction.options.getString('start_date') ?? undefined,
                            mode: interaction.options.getString('mode') ?? undefined,
                            enableAutopilot: interaction.options.getBoolean('autopilot') ?? undefined,
                            reshuffleGroups: interaction.options.getBoolean('reshuffle') ?? undefined,
                        });
                    }
                    else if (sub === 'postpone') {
                        const days = interaction.options.getInteger('days');
                        const minsOpt = interaction.options.getInteger('minutes');
                        const totalMins = days ? days * 1440 : minsOpt ?? 1440;
                        await cmdSchedulePostpone(interaction, totalMins);
                    }
                    else if (sub === 'autopilot') {
                        await cmdScheduleAutopilot(interaction, {
                            enabled: interaction.options.getBoolean('enabled') ?? undefined,
                            kickoffIst: interaction.options.getString('kickoff_ist') ?? undefined,
                            mode: interaction.options.getString('mode') ?? undefined,
                            overGapSec: interaction.options.getInteger('over_gap_sec') ?? undefined,
                            ballGapSec: interaction.options.getInteger('ball_gap_sec') ?? undefined,
                            breakSec: interaction.options.getInteger('innings_break_sec') ?? undefined,
                            runNow: interaction.options.getBoolean('run_now') ?? undefined,
                            sessionsIstRaw: interaction.options.getString('sessions_ist') ?? undefined,
                        });
                    }
                    else if (sub === 'settime') {
                        await cmdScheduleSetTime(interaction, {
                            timeIst: interaction.options.getString('time_ist', true),
                            startDate: interaction.options.getString('start_date') ?? undefined,
                            onlyToday: interaction.options.getBoolean('only_today') ?? false,
                            sessionsIstRaw: interaction.options.getString('sessions_ist') ?? undefined,
                        });
                    }
                    else if (sub === 'setgroup') {
                        await cmdScheduleSetGroup(interaction, interaction.options.getString('team', true), interaction.options.getString('group', true));
                    }
                    else if (sub === 'digest') {
                        await cmdMatchdayDigest(interaction, interaction.options.getInteger('matchday') || undefined, interaction.options.getString('variant') || undefined);
                    }
                    else if (sub === 'list') {
                        await cmdScheduleList(interaction, 'FIXTURES', {
                            matchday: interaction.options.getInteger('matchday') || undefined,
                            filter: interaction.options.getString('team') || undefined,
                        });
                    }
                    else if (sub === 'results') {
                        await cmdScheduleList(interaction, 'RESULTS', {
                            matchday: interaction.options.getInteger('matchday') || undefined,
                        });
                    }
                    else if (sub === 'playoffs') {
                        await cmdSchedulePlayoffs(interaction);
                    }
                    return;
                }
                case 'match': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'sim') {
                        await cmdMatchSim(interaction, {
                            mode: interaction.options.getString('mode') || 'FAST',
                            matchNumber: interaction.options.getInteger('number') || undefined,
                        });
                    }
                    else if (sub === 'sim_matchday') {
                        await cmdMatchSimMatchday(interaction, {
                            mode: interaction.options.getString('mode') || 'FAST',
                            matchday: interaction.options.getInteger('matchday') || undefined,
                        });
                    }
                    else if (sub === 'friendly') {
                        await cmdMatchFriendly(interaction, {
                            home: interaction.options.getString('home', true),
                            away: interaction.options.getString('away', true),
                            pitch: interaction.options.getString('pitch') || undefined,
                            mode: 'FAST',
                        });
                    }
                    else if (sub === 'scorecard') {
                        await cmdMatchScorecard(interaction, interaction.options.getInteger('number', true));
                    }
                    else if (sub === 'stop') {
                        await cmdMatchStop(interaction);
                    }
                    return;
                }
                case 'standings':
                    await cmdStandings(interaction, interaction.options.getString('league') || undefined);
                    return;
                case 'caps':
                    await cmdCaps(interaction, interaction.options.getString('category') || 'ORANGE', interaction.options.getString('league') || undefined);
                    return;
                case 'form':
                    await cmdForm(interaction, interaction.options.getString('target') || undefined);
                    return;
                case 'h2h':
                    await cmdH2H(interaction, interaction.options.getString('team1', true), interaction.options.getString('team2', true));
                    return;
                case 'records':
                    await cmdRecords(interaction);
                    return;
                case 'fantasy': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'pick') {
                        await cmdFantasyPick(interaction, interaction.options.getString('players', true));
                    }
                    else if (sub === 'my') {
                        await cmdFantasyMy(interaction);
                    }
                    else if (sub === 'lb') {
                        await cmdFantasyLb(interaction);
                    }
                    return;
                }
                case 'odds':
                    await cmdOdds(interaction, interaction.options.getInteger('match') || undefined);
                    return;
                case 'predict': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'place') {
                        await cmdPredictPlace(interaction, interaction.options.getInteger('match', true), interaction.options.getString('pick', true), interaction.options.getString('stake', true));
                    }
                    else if (sub === 'lb') {
                        await cmdPredictLeaderboard(interaction);
                    }
                    else if (sub === 'wallet') {
                        await cmdPredictWallet(interaction);
                    }
                    return;
                }
                case 'daily':
                    await cmdDaily(interaction);
                    return;
                case 'quiz':
                    await cmdQuiz(interaction);
                    return;
                case 'superover':
                    await cmdSuperOver(interaction, {
                        home: interaction.options.getString('home', true),
                        away: interaction.options.getString('away', true),
                        pitch: interaction.options.getString('pitch') || undefined,
                    });
                    return;
                case 'challenge':
                    await cmdChallenge(interaction, {
                        opponent: interaction.options.getString('team', true),
                        wagerRaw: interaction.options.getString('wager') || undefined,
                        pitch: interaction.options.getString('pitch') || undefined,
                    });
                    return;
                case 'antiping':
                    await cmdAdminAntiPing(interaction, interaction.options.getBoolean('enabled') ?? undefined);
                    return;
                case 'admin': {
                    const sub = interaction.options.getSubcommand();
                    if (sub === 'megaauction') {
                        await cmdAdminMegaAuction(interaction, {
                            purseCr: interaction.options.getInteger('purse_cr') || undefined,
                            maxRetentions: interaction.options.getInteger('max_retentions') || undefined,
                            maxOverseas: interaction.options.getInteger('max_overseas') || undefined,
                            iconPicks: interaction.options.getBoolean('icon_picks') ?? undefined,
                            rtm: interaction.options.getBoolean('rtm') ?? undefined,
                        });
                    }
                    else if (sub === 'loadeftp') {
                        await cmdAdminLoadEftp(interaction);
                    }
                    else if (sub === 'lockretentions') {
                        await cmdAdminLockRetentions(interaction, interaction.options.getBoolean('locked', true));
                    }
                    else if (sub === 'registration') {
                        await cmdAdminRegistration(interaction, interaction.options.getBoolean('open', true), interaction.options.getBoolean('auto_approve') ?? undefined);
                    }
                    else if (sub === 'assign') {
                        await cmdAdminAssign(interaction, interaction.options.getString('team', true), interaction.options.getUser('user', true).id);
                    }
                    else if (sub === 'sack') {
                        await cmdAdminSack(interaction, interaction.options.getString('team', true));
                    }
                    else if (sub === 'assistant') {
                        await cmdAdminAssistant(interaction, interaction.options.getString('team', true), interaction.options.getUser('user')?.id ?? null);
                    }
                    else if (sub === 'advisor') {
                        const target = interaction.options.getUser('user', true);
                        await cmdAdminAdvisor(interaction, target.id, target.bot, interaction.options.getString('mode') || 'toggle');
                    }
                    else if (sub === 'friendlyhost') {
                        const target = interaction.options.getUser('user', true);
                        await cmdAdminFriendlyHost(interaction, target.id, target.bot, interaction.options.getString('mode') || 'toggle');
                    }
                    else if (sub === 'friendlyrole') {
                        const role = interaction.options.getRole('role', true);
                        await cmdAdminFriendlyRole(interaction, role.id, role.name);
                    }
                    else if (sub === 'purse') {
                        await cmdAdminPurse(interaction, interaction.options.getString('team', true), interaction.options.getString('delta', true));
                    }
                    else if (sub === 'stimulus') {
                        await cmdAdminStimulus(interaction, interaction.options.getString('bonus', true), interaction.options.getString('threshold') || undefined);
                    }
                    else if (sub === 'autofillsquads') {
                        await cmdAdminAutoFillSquads(interaction);
                    }
                    else if (sub === 'resetauction') {
                        await cmdAdminResetAuction(interaction);
                    }
                    else if (sub === 'resetmatches') {
                        await cmdAdminResetMatches(interaction, interaction.options.getBoolean('clear_schedule') ?? false);
                    }
                    else if (sub === 'trades') {
                        await cmdAdminTrades(interaction, interaction.options.getBoolean('enabled') ?? undefined);
                    }
                    else if (sub === 'newseason') {
                        await cmdAdminNewSeason(interaction, interaction.options.getString('type') || 'MEGA', interaction.options.getBoolean('carry_managers') ?? true);
                    }
                    else if (sub === 'setlogo') {
                        await cmdAdminSetLogo(interaction, interaction.options.getString('team', true), interaction.options.getString('url') || null);
                    }
                    else if (sub === 'formemojis') {
                        await cmdAdminFormEmojis(interaction, {
                            up: interaction.options.getString('up') || undefined,
                            upright: interaction.options.getString('upright') || undefined,
                            right: interaction.options.getString('right') || undefined,
                            downright: interaction.options.getString('downright') || undefined,
                            down: interaction.options.getString('down') || undefined,
                            reset: interaction.options.getBoolean('reset') ?? undefined,
                        });
                    }
                    else if (sub === 'tradedeadline') {
                        await cmdAdminTradeDeadline(interaction, interaction.options.getInteger('matchday', true));
                    }
                    else if (sub === 'postguide') {
                        await cmdAdminPostGuide(interaction);
                    }
                    else if (sub === 'postowner') {
                        const targetCh = interaction.options.getChannel('channel');
                        await cmdAdminPostOwner(interaction, targetCh && 'send' in targetCh ? targetCh : undefined);
                    }
                    else if (sub === 'postdocs') {
                        const targetCh = interaction.options.getChannel('channel');
                        await cmdAdminPostDocs(interaction, targetCh && 'send' in targetCh ? targetCh : undefined);
                    }
                    else if (sub === 'auctioneer') {
                        const targetUser = interaction.options.getUser('user');
                        const targetRole = interaction.options.getRole('role');
                        if (targetRole) {
                            await cmdAdminAuctioneerRole(interaction, targetRole.id, targetRole.name);
                        }
                        else if (targetUser) {
                            await cmdAdminAuctioneer(interaction, targetUser.id, targetUser.bot, interaction.options.getString('mode') || 'toggle');
                        }
                        else {
                            await interaction.editReply('❌ Specify `user:@someone` to grant/toggle `@🔨 Auctioneer` OR `role:@Role` to bind an existing role.');
                        }
                    }
                    else if (sub === 'newspaper') {
                        await cmdAdminNewspaper(interaction, interaction.options.getBoolean('enabled') ?? undefined);
                    }
                    return;
                }
            }
            return;
        }
        // ================= BUTTON INTERACTIONS =================
        if (interaction.isButton()) {
            const parts = interaction.customId.split(':');
            const scope = parts[0];
            if (scope === 'guide' && parts[1] === 'tab') {
                const key = parts[2] || 'QUICK';
                const { buildGuidePanelPayload } = await import('../services/guideDeployService.js');
                await interaction.update(buildGuidePanelPayload(key, interaction.guild)).catch(() => { });
                return;
            }
            if (scope === 'ownerhelp' && parts[1] === 'tab') {
                if (!interaction.guild)
                    return;
                const { config } = await getOrCreateActiveSeason(interaction.guild.id, interaction.guild.name);
                if (!isStaffOrAdmin(interaction, config.staffRoleId)) {
                    await interaction
                        .reply({ content: '❌ Administrator / Commissioner permission required.', ephemeral: true })
                        .catch(() => { });
                    return;
                }
                const key = parts[2] || 'QUICK';
                const { buildOwnerHelpPanelPayload } = await import('../services/guideDeployService.js');
                await interaction.update(buildOwnerHelpPanelPayload(key, interaction.guild)).catch(() => { });
                return;
            }
            if (scope === 'rules' && parts[1] === 'accept') {
                if (!interaction.guild)
                    return;
                await interaction.deferReply({ ephemeral: true });
                try {
                    const [{ unverifiedRole, memberRole }, member] = await Promise.all([
                        findServerOnboardingRoles(interaction.guild),
                        interaction.guild.members.fetch(interaction.user.id).catch(() => null),
                    ]);
                    if (!member) {
                        await interaction.editReply('❌ Could not load your server profile. Please try again.');
                        return;
                    }
                    const hadUnverified = Boolean(unverifiedRole && member.roles.cache.has(unverifiedRole.id));
                    const addedMember = Boolean(memberRole && !member.roles.cache.has(memberRole.id));
                    if (hadUnverified && unverifiedRole) {
                        await member.roles.remove(unverifiedRole, 'Accepted CricVerse rules & unlocked server');
                    }
                    if (addedMember && memberRole) {
                        await member.roles.add(memberRole, 'Accepted CricVerse rules & unlocked server').catch(() => { });
                    }
                    const { config } = await getOrCreateActiveSeason(interaction.guild.id, interaction.guild.name);
                    if (!hadUnverified && !addedMember) {
                        await interaction.editReply(`✅ You are already verified!${config.registrationChannelId ? ` Head to <#${config.registrationChannelId}> to claim or manage a team.` : ''}`);
                        return;
                    }
                    await interaction.editReply(`✅ **Rules Accepted — Server Unlocked!**\n` +
                        `Welcome to **CricVerse**! Check <#${config.registrationChannelId || interaction.channelId}> to apply for a franchise or explore the community chats.`);
                }
                catch (err) {
                    logger.error({ err, userId: interaction.user.id }, 'Failed rules verification');
                    await interaction.editReply('❌ Could not verify your roles due to a permission issue. Please ping Staff.');
                }
                return;
            }
            if (scope === 'reg') {
                if (!interaction.guildId)
                    return;
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                if (parts[1] === 'open_select') {
                    if (isMemberAdvisor(interaction.member, config.advisorRoleId)) {
                        await interaction.reply({
                            content: '🎓 Users with the **Advisor** role can see every franchise War Room to help managers and cannot apply for a team!',
                            ephemeral: true,
                        });
                        return;
                    }
                    const openAcross = await getAllOpenTeamsAcrossUnlockedLeagues(interaction.guildId);
                    if (openAcross.length === 0) {
                        await interaction.reply({ content: '❌ All unlocked league franchises currently have managers assigned!', ephemeral: true });
                        return;
                    }
                    const select = new StringSelectMenuBuilder()
                        .setCustomId('reg:pick_team')
                        .setPlaceholder('Choose your Franchise')
                        .addOptions(openAcross.slice(0, 25).map(({ team: t, league }) => ({
                        label: `[${league.shortName}] ${t.code} — ${t.name}`.slice(0, 100),
                        description: `${league.homeFlag} ${t.homeVenue}`.slice(0, 100),
                        value: t.code,
                        emoji: t.emoji,
                    })));
                    await interaction.reply({
                        content: '📝 Select an open franchise across unlocked leagues:',
                        components: [new ActionRowBuilder().addComponents(select)],
                        ephemeral: true,
                    });
                    return;
                }
                if (parts[1] === 'approve' || parts[1] === 'reject') {
                    if (!isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId)) {
                        await interaction.reply({ content: '❌ Only Staff / Admins / Auctioneers can review applications.', ephemeral: true });
                        return;
                    }
                    const appId = parts[2];
                    if (parts[1] === 'approve') {
                        const res = await approveApplication(appId, interaction.user.id, interaction.guild);
                        await interaction.update({
                            content: res.message,
                            components: [],
                        });
                    }
                    else {
                        const res = await rejectApplication(appId, interaction.user.id);
                        await interaction.update({
                            content: res.message,
                            components: [],
                        });
                    }
                    return;
                }
            }
            if (interaction.customId.startsWith('lmt:')) {
                await handleLiveMatchInteraction(interaction);
                return;
            }
            if (parts[0] === 'auc') {
                if (!interaction.guildId)
                    return;
                const { config, season } = await resolveLeagueSeasonForContext({
                    guildId: interaction.guildId,
                    channelId: interaction.channelId,
                });
                const admin = isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId);
                const action = parts[1];
                const lotId = parts[2];
                if (action === 'bid') {
                    await interaction.reply({
                        content: '💬 **Button bidding is disabled!** Active `@🔨 Auction Bidder` managers bid directly by typing a number in `#auction-hall` (e.g. `2`, `4.5`, `75l`).',
                        ephemeral: true,
                    });
                    return;
                }
                if (action === 'rtm_use' || action === 'rtm_decline' || action === 'rtm_counter' || action === 'rtm_final_match') {
                    await interaction.deferUpdate().catch(() => { });
                    const memberRoleIds = interaction.member && 'roles' in interaction.member && interaction.member.roles && 'cache' in interaction.member.roles
                        ? Array.from(interaction.member.roles.cache.keys())
                        : [];
                    const jumpLakhs = parts[3] ? Number(parts[3]) : undefined;
                    const res = await handleRtmButtonInteraction({
                        client: interaction.client,
                        action,
                        lotId,
                        userId: interaction.user.id,
                        isAdmin: admin,
                        memberRoleIds,
                        jumpLakhs,
                    });
                    if (res.updatePayload) {
                        if (interaction.deferred || interaction.replied) {
                            await interaction.editReply(res.updatePayload).catch(async () => {
                                await interaction.followUp({ content: res.message, ephemeral: !res.success }).catch(() => { });
                            });
                        }
                        else {
                            await interaction.update(res.updatePayload).catch(async () => {
                                await interaction.reply({ content: res.message, ephemeral: !res.success }).catch(() => { });
                            });
                        }
                    }
                    else if (interaction.deferred || interaction.replied) {
                        await interaction.followUp({ content: res.message, ephemeral: !res.success }).catch(() => { });
                    }
                    else {
                        await interaction.reply({ content: res.message, ephemeral: !res.success }).catch(() => { });
                    }
                    return;
                }
                if (action === 'poolpick_open') {
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const targetSeasonId = parts[2] || season.id;
                    const initialSet = parts[3] || undefined;
                    const memberRoleIds = interaction.member && 'roles' in interaction.member && interaction.member.roles && 'cache' in interaction.member.roles
                        ? Array.from(interaction.member.roles.cache.keys())
                        : [];
                    const { team, error } = await resolveAuthorizedTeam(targetSeasonId, interaction.user.id, admin, undefined, memberRoleIds, 'AUCTION', interaction.channelId);
                    if (!team) {
                        await interaction.editReply({
                            content: error || '❌ Only Franchise Managers or Auction Co-Managers can pick pool players.',
                        }).catch(() => { });
                        return;
                    }
                    const panel = await buildPoolPickerPanelPayload(targetSeasonId, team.id, { setKey: initialSet });
                    await interaction.editReply(panel).catch(() => { });
                    return;
                }
                if (action === 'nom_open') {
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const targetSeasonId = parts[2] || season.id;
                    const memberRoleIds = interaction.member && 'roles' in interaction.member && interaction.member.roles && 'cache' in interaction.member.roles
                        ? Array.from(interaction.member.roles.cache.keys())
                        : [];
                    const { team, error } = await resolveAuthorizedTeam(targetSeasonId, interaction.user.id, admin, undefined, memberRoleIds, 'AUCTION', interaction.channelId);
                    if (!team) {
                        await interaction.editReply({
                            content: error || '❌ Only Franchise Managers or Auction Co-Managers can pick Unsold players.',
                        }).catch(() => { });
                        return;
                    }
                    const panel = await buildUnsoldNominationPanelPayload(targetSeasonId, team.id);
                    await interaction.editReply(panel).catch(() => { });
                    return;
                }
                if (action === 'nom_board') {
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const targetSeasonId = parts[2] || season.id;
                    const board = await buildUnsoldNominationsBoardEmbed(targetSeasonId);
                    await interaction.editReply({ embeds: [board] }).catch(() => { });
                    return;
                }
                if (action === 'pool_next' || action === 'pool_halt' || action === 'pool_unsold' || action === 'pool_unsold_nominated') {
                    await interaction.deferUpdate().catch(() => { });
                    const targetSeasonId = parts[2];
                    const nextPoolKey = action === 'pool_next' ? parts[3] : undefined;
                    const allowedUserId = action === 'pool_next' ? (parts[4] || '') : (parts[3] || '');
                    const res = await handlePoolGateButtonInteraction({
                        client: interaction.client,
                        action,
                        seasonId: targetSeasonId || season.id,
                        nextPoolKey,
                        allowedUserId,
                        actorUserId: interaction.user.id,
                        guildId: interaction.guildId,
                        guildOwnerId: interaction.guild?.ownerId,
                        channelId: interaction.channelId,
                    });
                    if (!res.allowed) {
                        if (interaction.deferred || interaction.replied) {
                            await interaction.followUp({ content: res.updateContent, ephemeral: true }).catch(() => { });
                        }
                        else {
                            await interaction.reply({ content: res.updateContent, ephemeral: true }).catch(() => { });
                        }
                        return;
                    }
                    if (interaction.deferred || interaction.replied) {
                        await interaction.editReply({ content: res.updateContent, components: [] }).catch(async () => {
                            await interaction.followUp({ content: res.updateContent, ephemeral: false }).catch(() => { });
                        });
                    }
                    else {
                        await interaction.update({ content: res.updateContent, components: [] }).catch(async () => {
                            await interaction.reply({ content: res.updateContent, ephemeral: false }).catch(() => { });
                        });
                    }
                    return;
                }
                if (!admin) {
                    await interaction.reply({ content: '❌ Only Auctioneers / Admins can use gavel controls.', ephemeral: true });
                    return;
                }
                if (action === 'sold' || action === 'unsold' || action === 'pause') {
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const lotMeta = lotId
                        ? await prisma.auctionLot.findUnique({ where: { id: lotId }, select: { seasonId: true } })
                        : null;
                    const targetSeasonId = lotMeta?.seasonId || season.id;
                    const res = action === 'sold'
                        ? await settleActiveLot(interaction.client, targetSeasonId, lotId, 'ADMIN_SOLD', { actorUserId: interaction.user.id })
                        : action === 'unsold'
                            ? await settleActiveLot(interaction.client, targetSeasonId, lotId, 'ADMIN_UNSOLD', { actorUserId: interaction.user.id })
                            : await togglePauseAuction(interaction.client, targetSeasonId);
                    await interaction.editReply({ content: res.message }).catch(() => { });
                    return;
                }
            }
            if (parts[0] === 'auccall' && interaction.guildId) {
                const sub = parts[1];
                const seasonId = parts[2];
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                if (!isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId)) {
                    await interaction.reply({ content: '❌ Only Admins / Auctioneers can call specific players.', ephemeral: true }).catch(() => { });
                    return;
                }
                if (sub === 'search') {
                    const statusFilter = parts[3] || 'ALL';
                    const modal = new ModalBuilder()
                        .setCustomId(`auccallmodal:search:${seasonId}:${statusFilter}`)
                        .setTitle('Search Player for Live Auction');
                    const input = new TextInputBuilder()
                        .setCustomId('player_query')
                        .setLabel('Player Name (partial match OK)')
                        .setStyle(TextInputStyle.Short)
                        .setPlaceholder('e.g. Bumrah, Yudhvir, Stokes')
                        .setRequired(true)
                        .setMaxLength(60);
                    modal.addComponents(new ActionRowBuilder().addComponents(input));
                    await interaction.showModal(modal);
                    return;
                }
                await interaction.deferUpdate().catch(() => { });
                const statusFilter = parts[3] || 'ALL';
                const page = Number(parts[4] || '0') || 0;
                const panel = await buildAdminPlayerCallPanelPayload(seasonId, { statusFilter, page });
                await interaction.editReply(panel).catch(() => { });
                return;
            }
            if (parts[0] === 'trade' && interaction.guildId) {
                const sub = parts[1];
                const tradeId = parts[2];
                if (!tradeId || !['accept', 'reject', 'cancel'].includes(sub))
                    return;
                const { config, season } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isStaffOrAdmin(interaction, config.staffRoleId);
                const memberRoles = interaction.member?.roles?.cache;
                const memberRoleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                const action = sub === 'accept' ? 'ACCEPT' : sub === 'reject' ? 'REJECT' : 'CANCEL';
                await interaction.deferReply({ ephemeral: action !== 'ACCEPT' });
                const res = await respondToPlayerTrade({
                    client: interaction.client,
                    guildId: interaction.guildId,
                    seasonId: season.id,
                    tradeId,
                    action,
                    actorUserId: interaction.user.id,
                    isAdmin: admin,
                    memberRoleIds,
                });
                await interaction.editReply({ content: res.message }).catch(() => { });
                return;
            }
            if (parts[0] === 'aucpool' && interaction.guildId) {
                const sub = parts[1];
                const seasonId = parts[2];
                if (sub === 'board') {
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const board = await buildPoolShortlistBoardEmbed(seasonId);
                    await interaction.editReply({ embeds: [board] }).catch(() => { });
                    return;
                }
                await interaction.deferUpdate().catch(() => { });
                const teamId = parts[3];
                const setKey = parts[4];
                const page = Number(parts[5] || '0') || 0;
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isStaffOrAdmin(interaction, config.staffRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.followUp({ content: '❌ Franchise not found.', ephemeral: true }).catch(() => { });
                    return;
                }
                const memberRoles = interaction.member?.roles?.cache;
                const memberRoleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                const auth = hasTeamDuty(team, interaction.user.id, 'AUCTION', { isAdmin: admin, memberRoleIds });
                if (!auth.allowed) {
                    await interaction.followUp({ content: auth.error || '❌ Unauthorized.', ephemeral: true }).catch(() => { });
                    return;
                }
                if (sub === 'clear') {
                    const count = await clearMyPoolPicks(seasonId, team.id, setKey);
                    await interaction.editReply(await buildPoolPickerPanelPayload(seasonId, team.id, { setKey, page })).catch(() => { });
                    await interaction
                        .followUp({
                        content: `🧹 Removed **${count}** pick(s) from **${setKey}** for **${team.code}**.`,
                        ephemeral: true,
                    })
                        .catch(() => { });
                    return;
                }
                if (sub === 'page' || sub === 'refresh') {
                    await interaction.editReply(await buildPoolPickerPanelPayload(seasonId, team.id, { setKey, page })).catch(() => { });
                    return;
                }
            }
            if (parts[0] === 'aucnom' && interaction.guildId) {
                const sub = parts[1];
                const seasonId = parts[2];
                const teamId = parts[3];
                await interaction.deferUpdate().catch(() => { });
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isStaffOrAdmin(interaction, config.staffRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.followUp({ content: '❌ Franchise not found.', ephemeral: true }).catch(() => { });
                    return;
                }
                const memberRoles = interaction.member?.roles?.cache;
                const memberRoleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                const auth = hasTeamDuty(team, interaction.user.id, 'AUCTION', { isAdmin: admin, memberRoleIds });
                if (!auth.allowed) {
                    await interaction.followUp({ content: auth.error || '❌ Unauthorized.', ephemeral: true }).catch(() => { });
                    return;
                }
                if (sub === 'ai') {
                    const aiRes = await autoNominateAiUnsoldForTeam(seasonId, team.id);
                    await interaction.editReply(await buildUnsoldNominationPanelPayload(seasonId, team.id)).catch(() => { });
                    await interaction
                        .followUp({
                        content: aiRes.addedNames.length > 0
                            ? `🤖 AI added **${aiRes.addedNames.length}** pick(s) for **${team.code}** (**${aiRes.totalCount}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}**): ${aiRes.addedNames.join(', ')}`
                            : aiRes.totalCount >= MAX_UNSOLD_NOMINATIONS_PER_TEAM
                                ? `ℹ️ **${team.code}** already filled all **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** Unsold nomination slots.`
                                : 'ℹ️ No affordable Unsold players remain that fit under your squad cap.',
                        ephemeral: true,
                    })
                        .catch(() => { });
                    return;
                }
                if (sub === 'clear') {
                    await prisma.unsoldNomination.deleteMany({ where: { seasonId, teamId: team.id } });
                    await interaction.editReply(await buildUnsoldNominationPanelPayload(seasonId, team.id)).catch(() => { });
                    return;
                }
                if (sub === 'refresh') {
                    await interaction.editReply(await buildUnsoldNominationPanelPayload(seasonId, team.id)).catch(() => { });
                    return;
                }
            }
            if (parts[0] === 'auchelp' && parts[1] === 'tab' && interaction.guildId) {
                const teamId = parts[2];
                const tab = parts[3] || 'OVERVIEW';
                await interaction.deferUpdate().catch(() => { });
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isStaffOrAdmin(interaction, config.staffRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.followUp({ content: '❌ Franchise not found.', ephemeral: true }).catch(() => { });
                    return;
                }
                const memberRoles = interaction.member?.roles?.cache;
                const memberRoleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                const auth = hasTeamDuty(team, interaction.user.id, undefined, { isAdmin: admin, memberRoleIds });
                const advisorOk = isMemberAdvisor(interaction.member, config.advisorRoleId);
                if (!auth.allowed && !advisorOk) {
                    await interaction.followUp({ content: auth.error || '❌ Only this franchise Manager/Co-Manager can use this AI panel.', ephemeral: true }).catch(() => { });
                    return;
                }
                await interaction.editReply(await buildAuctionHelperMessagePayload(team.seasonId, team.id, { tab }));
                return;
            }
            if ((parts[0] === 'cmtog' || parts[0] === 'cmbtn') && interaction.guildId) {
                const sub = parts[1];
                const teamId = parts[2];
                const targetId = parts[3];
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.reply({ content: '❌ Franchise not found.', ephemeral: true });
                    return;
                }
                if (parts[0] === 'cmbtn' && sub === 'refresh') {
                    const memberRoles = interaction.member?.roles?.cache;
                    const auth = hasTeamDuty(team, interaction.user.id, undefined, {
                        isAdmin: admin,
                        memberRoleIds: memberRoles ? Array.from(memberRoles.keys()) : [],
                    });
                    if (!auth.allowed) {
                        await interaction.reply({ content: auth.error || '❌ Unauthorized.', ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId, targetId));
                    return;
                }
                if (parts[0] === 'cmbtn' && sub === 'leave') {
                    const res = await removeTeamCoManager({
                        seasonId: team.seasonId,
                        guildId: interaction.guildId,
                        guild: interaction.guild || null,
                        actorId: interaction.user.id,
                        isAdmin: false,
                        targetUserId: interaction.user.id,
                        selfResign: true,
                    });
                    if (!res.success) {
                        await interaction.reply({ content: res.message, ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId));
                    await interaction.followUp({ content: res.message, ephemeral: true }).catch(() => { });
                    return;
                }
                if (!admin && team.managerId !== interaction.user.id) {
                    await interaction.reply({
                        content: `❌ Only **${team.code}**'s Head Manager${team.managerId ? ` (<@${team.managerId}>)` : ''} can assign or modify Co-Manager duties!`,
                        ephemeral: true,
                    });
                    return;
                }
                if (parts[0] === 'cmbtn' && sub === 'advisor') {
                    const res = await setTeamAdvisorAccess({
                        seasonId: team.seasonId,
                        actorId: interaction.user.id,
                        isAdmin: isStaffOrAdmin(interaction, config.staffRoleId),
                        teamInput: team.code,
                    });
                    if (!res.success) {
                        await interaction.reply({ content: res.message, ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId, targetId));
                    await interaction.followUp({ content: res.message, ephemeral: true }).catch(() => { });
                    return;
                }
                if (parts[0] === 'cmbtn' && sub === 'claimbidder') {
                    const res = await switchTeamActiveBidder({
                        seasonId: team.seasonId,
                        guildId: interaction.guildId,
                        guild: interaction.guild || null,
                        requesterId: interaction.user.id,
                        isAdmin: admin,
                        targetArg: 'manager',
                        teamArg: admin ? team.code : undefined,
                    });
                    if (!res.success) {
                        await interaction.reply({ content: res.message, ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId));
                    await interaction.followUp({ content: res.message, ephemeral: true }).catch(() => { });
                    return;
                }
                if (parts[0] === 'cmbtn' && sub === 'remove' && targetId) {
                    const res = await removeTeamCoManager({
                        seasonId: team.seasonId,
                        guildId: interaction.guildId,
                        guild: interaction.guild || null,
                        actorId: interaction.user.id,
                        isAdmin: admin,
                        targetUserId: targetId,
                        teamInput: team.code,
                    });
                    if (!res.success) {
                        await interaction.reply({ content: res.message, ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId));
                    await interaction.followUp({ content: res.message, ephemeral: true }).catch(() => { });
                    return;
                }
                if (parts[0] === 'cmtog' && targetId) {
                    const res = await updateCoManagerDuties({
                        seasonId: team.seasonId,
                        guildId: interaction.guildId,
                        guild: interaction.guild || null,
                        actorId: interaction.user.id,
                        isAdmin: admin,
                        targetUserId: targetId,
                        teamInput: team.code,
                        toggleDuty: sub,
                    });
                    if (!res.success) {
                        await interaction.reply({ content: res.message, ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId, targetId));
                    return;
                }
                return;
            }
            if ((parts[0] === 'frbtn' || parts[0] === 'sobtn' || parts[0] === 'quizbtn' || parts[0] === 'challbtn') && interaction.guildId) {
                if (parts[0] === 'quizbtn') {
                    const quizId = parts[1];
                    const idx = Number(parts[2] || '0');
                    const res = await handleQuizButtonPress({
                        quizId,
                        choiceIdx: idx,
                        guildId: interaction.guildId,
                        userId: interaction.user.id,
                    });
                    if (res.solvedUpdate) {
                        await interaction.update(res.solvedUpdate).catch(() => { });
                        await interaction.followUp({ content: res.ephemeralReply, ephemeral: true }).catch(() => { });
                    }
                    else {
                        await interaction.reply({ content: res.ephemeralReply, ephemeral: true }).catch(() => { });
                    }
                    return;
                }
                const { config, season } = await getOrCreateActiveSeason(interaction.guildId);
                if (parts[0] === 'challbtn') {
                    const action = parts[1];
                    const challId = parts[2];
                    await interaction.deferUpdate().catch(() => { });
                    const res = await respondToFriendlyChallenge({
                        challengeId: challId,
                        action,
                        actorUserId: interaction.user.id,
                        guildId: interaction.guildId,
                        isAdmin: isStaffOrAdmin(interaction, config.staffRoleId),
                        buildBaseResultEmbed: buildMatchResultEmbed,
                    });
                    if (res.ephemeralError) {
                        await interaction.followUp({ content: res.ephemeralError, ephemeral: true }).catch(() => { });
                        return;
                    }
                    if (res.updatePayload) {
                        await interaction.editReply(res.updatePayload).catch(() => { });
                    }
                    return;
                }
                if (parts[0] === 'sobtn') {
                    const homeCode = resolveTeamCode(parts[2]) || parts[2];
                    const awayCode = resolveTeamCode(parts[3]) || parts[3];
                    const pitch = parts[4];
                    await interaction.deferReply().catch(() => { });
                    const [homeTeam, awayTeam] = await Promise.all([
                        getTeamWithSquad(season.id, homeCode),
                        getTeamWithSquad(season.id, awayCode),
                    ]);
                    if (!homeTeam || !awayTeam) {
                        await interaction.editReply({ content: '❌ Could not find both teams.' }).catch(() => { });
                        return;
                    }
                    const payload = simulateSuperOverDuel(homeTeam, awayTeam, pitch);
                    await interaction.editReply(payload).catch(() => { });
                    return;
                }
                if (parts[0] === 'frbtn' && parts[1] === 'analyze') {
                    const cacheId = parts[2];
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const roleIds = interaction.member && 'roles' in interaction.member && interaction.member.roles && 'cache' in interaction.member.roles
                        ? Array.from(interaction.member.roles.cache.keys())
                        : [];
                    const userTeam = await resolveUserTeam(season.id, interaction.user.id, roleIds);
                    const res = await analyzeCompletedMatch({
                        seasonId: season.id,
                        cacheId,
                        userTeamId: userTeam?.id || null,
                    });
                    if (!res.success || !res.embeds) {
                        await interaction
                            .editReply({
                            content: res.message || '❌ Match data expired from memory — play a new friendly or run `/analyzer match`!',
                        })
                            .catch(() => { });
                        return;
                    }
                    await interaction.editReply({ embeds: res.embeds, components: res.components || [] }).catch(() => { });
                    return;
                }
                // frbtn:rematch:<h>:<a >:<pitch> or frbtn:flip:<a>:<h>
                if (!isFriendlyHostOrAdmin(interaction, config.friendlyRoleId)) {
                    await interaction.reply({
                        content: '🔒 Only **`@🤝 Friendly Host`** or **Head Admins / Owner** can trigger friendly rematches.',
                        ephemeral: true,
                    }).catch(() => { });
                    return;
                }
                await interaction.deferReply().catch(() => { });
                const homeCode = parts[2];
                const awayCode = parts[3];
                const pitch = parts[4];
                const simRes = await runScheduledOrFriendlyMatch({
                    client: interaction.client,
                    seasonId: season.id,
                    homeCode,
                    awayCode,
                    pitchOverride: pitch,
                    liveMode: false,
                    channelId: interaction.channelId || undefined,
                });
                if (!simRes.success || !simRes.embed || !simRes.sim || !simRes.homeTeam || !simRes.awayTeam) {
                    await interaction.editReply({ content: simRes.message }).catch(() => { });
                    return;
                }
                const upgraded = enhanceFriendlyEmbedWithTurningPoints({
                    embed: simRes.embed,
                    homeTeam: simRes.homeTeam,
                    awayTeam: simRes.awayTeam,
                    sim: simRes.sim,
                });
                await interaction.editReply({ embeds: [upgraded.embed], components: upgraded.components }).catch(() => { });
                return;
            }
            if (parts[0] === 'annpub' && interaction.guildId) {
                const sub = parts[1];
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const allowed = isOwnerUser(interaction.guild, interaction.user.id) ||
                    isStaffOrAdmin(interaction, config.staffRoleId);
                if (!allowed) {
                    await interaction.reply({
                        content: '❌ Only the **Owner / Admin** can approve or reject announcements.',
                        ephemeral: true,
                    }).catch(() => { });
                    return;
                }
                await interaction.deferUpdate().catch(() => { });
                const previewEmbed = interaction.message.embeds[0];
                if (sub === 'reject') {
                    await interaction
                        .editReply({
                        content: '❎ **Announcement Rejected** — cancelled, nothing was posted.',
                        ...(previewEmbed ? { embeds: [EmbedBuilder.from(previewEmbed)] } : {}),
                        components: [],
                    })
                        .catch(() => { });
                    return;
                }
                const targetChId = parts[2] || config.announcementChannelId;
                const coachRoleId = parts[3] || config.coachRoleId;
                if (!targetChId || !previewEmbed) {
                    await interaction.followUp({ content: '❌ Missing announcement channel or preview embed.', ephemeral: true }).catch(() => { });
                    return;
                }
                const targetCh = await interaction.client.channels.fetch(targetChId).catch(() => null);
                if (!targetCh || !('send' in targetCh)) {
                    await interaction.followUp({ content: `❌ Could not access <#${targetChId}>.`, ephemeral: true }).catch(() => { });
                    return;
                }
                const pingContent = coachRoleId && coachRoleId !== 'none' ? `<@&${coachRoleId}>` : undefined;
                await targetCh.send({
                    ...(pingContent ? { content: pingContent, allowedMentions: { roles: [coachRoleId] } } : {}),
                    embeds: [EmbedBuilder.from(previewEmbed)],
                });
                await interaction
                    .editReply({
                    content: `✅ **Approved & Posted** to <#${targetChId}>!`,
                    embeds: [EmbedBuilder.from(previewEmbed)],
                    components: [],
                })
                    .catch(() => { });
                return;
            }
            if (parts[0] === 'schedbtn' && interaction.guildId) {
                const sub = parts[1];
                const seasonId = parts[2];
                const onCalendarBoard = Boolean(interaction.channel &&
                    'name' in interaction.channel &&
                    typeof interaction.channel.name === 'string' &&
                    interaction.channel.name.toLowerCase().includes('calendar'));
                if (sub === 'md') {
                    const md = Number(parts[3] || '1') || 1;
                    if (onCalendarBoard) {
                        await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    }
                    else {
                        await interaction.deferUpdate().catch(() => { });
                    }
                    await interaction.editReply(await buildMatchdaySchedulePayload(seasonId, md));
                    return;
                }
                if (sub === 'mine') {
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const memberRoles = interaction.member?.roles?.cache;
                    const roleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                    const myTeam = await resolveUserTeam(seasonId, interaction.user.id, roleIds);
                    if (!myTeam) {
                        await interaction.editReply('❌ You are not assigned to an IPL franchise this season yet! Use `-fixtures <team>` (e.g. `-fixtures mi`).');
                        return;
                    }
                    await interaction.editReply(await buildTeamFixturesPayload(seasonId, myTeam.id));
                    return;
                }
                if (sub === 'bracket') {
                    await interaction.deferReply({ ephemeral: onCalendarBoard }).catch(() => { });
                    await cmdScheduleBracket(interaction);
                    return;
                }
                return;
            }
            if (parts[0] === 'lubtn' && interaction.guildId) {
                const sub = parts[1];
                const isTab = sub === 'tab';
                const isMove = sub === 'move';
                const teamId = isTab || isMove ? parts[3] : parts[2];
                const bypassLock = interaction.guild ? isStaffOrAdmin(interaction, undefined) : false;
                if (sub === 'card') {
                    await interaction.deferReply({ ephemeral: !interaction.channel || !('name' in interaction.channel) || !interaction.channel.name?.toLowerCase().includes('war-room') }).catch(() => { });
                }
                else {
                    await interaction.deferUpdate().catch(() => { });
                }
                const team = await authorizeLineupInteraction(interaction, teamId);
                if (!team)
                    return;
                if (isTab) {
                    const tab = parts[2] || 'ORDER';
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, { tab }));
                    return;
                }
                if (isMove) {
                    const dir = parts[2];
                    const playerId = parts[4];
                    const res = await reorderPlayingXiPlayer(teamId, playerId, dir, { bypassLock });
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, {
                        tab: 'ORDER',
                        selectedPlayerId: playerId,
                        notice: res.message,
                    }));
                    return;
                }
                if (sub === 'auto') {
                    const res = await autoConfigurePlayingXi(teamId, { bypassLock });
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, { tab: 'ORDER', notice: res.message }));
                    return;
                }
                if (sub === 'card') {
                    const outsideWarRoom = Boolean(team.officeChannelId && interaction.channelId !== team.officeChannelId);
                    const cardPayload = await buildLineupCardPayload(team, { outsideWarRoom });
                    await interaction.editReply(cardPayload);
                    return;
                }
                return;
            }
            if (parts[0] === 'anabtn' && interaction.guildId) {
                const sub = parts[1];
                const { season } = await getOrCreateActiveSeason(interaction.guildId);
                if (sub === 'apply_squad') {
                    const teamId = parts[2];
                    const pitch = parts[3];
                    await interaction.deferUpdate().catch(() => { });
                    const team = await authorizeTacticsInteraction(interaction, teamId);
                    if (!team)
                        return;
                    const applied = await applyRecommendedTeamTactics(teamId, pitch);
                    const refreshed = await prisma.franchiseTeam.findUnique({
                        where: { id: teamId },
                        include: { roster: { include: { player: true } } },
                    });
                    if (!refreshed)
                        return;
                    const payload = buildSquadAnalyzerPayload({ ...refreshed, roster: hydrateRosterWithBoosts(refreshed.roster) }, {
                        pitch,
                        canApply: true,
                        notice: `✅ **Recommended Tactics Applied for ${refreshed.code}!**\n` + applied.summaryLines.join('\n'),
                    });
                    await interaction.editReply(payload).catch(() => { });
                    return;
                }
                if (sub === 'open_tactics') {
                    const teamId = parts[2];
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const team = await authorizeTacticsInteraction(interaction, teamId);
                    if (!team)
                        return;
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'MAIN' })).catch(() => { });
                    return;
                }
                if (sub === 'open_medical') {
                    const teamId = parts[2];
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const team = await authorizeTacticsInteraction(interaction, teamId);
                    if (!team)
                        return;
                    await interaction.editReply(await buildMedicalRoomPayload(teamId)).catch(() => { });
                    return;
                }
                if (sub === 'latest_match') {
                    const teamId = parts[2];
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const res = await analyzeCompletedMatch({ seasonId: season.id, userTeamId: teamId });
                    if (!res.success || !res.embeds) {
                        await interaction.editReply({ content: res.message || '❌ No recent match found for this franchise yet.' }).catch(() => { });
                        return;
                    }
                    await interaction.editReply({ embeds: res.embeds, components: res.components || [] }).catch(() => { });
                    return;
                }
                if (sub === 'view_squad') {
                    const teamId = parts[2];
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                    const team = await prisma.franchiseTeam.findUnique({
                        where: { id: teamId },
                        include: { roster: { include: { player: true } } },
                    });
                    if (!team) {
                        await interaction.editReply({ content: '❌ Team not found.' }).catch(() => { });
                        return;
                    }
                    const { config } = await getOrCreateActiveSeason(interaction.guildId);
                    const roleIds = interaction.member && 'roles' in interaction.member && interaction.member.roles && 'cache' in interaction.member.roles
                        ? Array.from(interaction.member.roles.cache.keys())
                        : [];
                    const canApply = hasTeamDuty(team, interaction.user.id, 'TACTICS', {
                        isAdmin: isStaffOrAdmin(interaction, config.staffRoleId),
                        memberRoleIds: roleIds,
                        isAdvisor: isMemberAdvisor(interaction.member, config.advisorRoleId),
                    }).allowed;
                    const payload = buildSquadAnalyzerPayload({ ...team, roster: hydrateRosterWithBoosts(team.roster) }, { canApply });
                    await interaction.editReply(payload).catch(() => { });
                    return;
                }
                if (sub === 'flip_side') {
                    const cacheIdOrFix = parts[2];
                    const oppCode = parts[3];
                    await interaction.deferUpdate().catch(() => { });
                    const isFix = cacheIdOrFix.startsWith('fix_');
                    const res = await analyzeCompletedMatch({
                        seasonId: season.id,
                        ...(isFix ? { matchNumber: Number(cacheIdOrFix.slice(4)) } : { cacheId: cacheIdOrFix }),
                        targetTeamCode: oppCode,
                    });
                    if (!res.success || !res.embeds) {
                        await interaction.followUp({ content: res.message || '❌ Match data no longer cached.', ephemeral: true }).catch(() => { });
                        return;
                    }
                    await interaction.editReply({ embeds: res.embeds, components: res.components || [] }).catch(() => { });
                    return;
                }
            }
            if (parts[0] === 'facbtn' && interaction.guildId) {
                const sub = parts[1];
                const teamId = parts[2];
                await interaction.deferUpdate().catch(() => { });
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                if (sub === 'cancel') {
                    const sessionId = parts[3];
                    const backView = parts[4] || 'TRAIN';
                    const res = await cancelFacilitySession(teamId, sessionId);
                    const payload = backView === 'MED'
                        ? await buildMedicalRoomPayload(teamId, { notice: res.message })
                        : await buildTrainingRoomPayload(teamId, { notice: res.message });
                    await interaction.editReply(payload).catch(() => { });
                    return;
                }
                if (sub === 'open_medical' || sub === 'refresh_med') {
                    await interaction.editReply(await buildMedicalRoomPayload(teamId)).catch(() => { });
                    return;
                }
                if (sub === 'open_train' || sub === 'refresh_train') {
                    await interaction.editReply(await buildTrainingRoomPayload(teamId)).catch(() => { });
                    return;
                }
                return;
            }
            if ((parts[0] === 'tacnav' ||
                parts[0] === 'tacphase' ||
                parts[0] === 'tacimpact_tab' ||
                parts[0] === 'tacimpact_mode' ||
                parts[0] === 'tacbtn') &&
                interaction.guildId) {
                const sub = parts[1];
                const teamId = parts[2];
                if (parts[0] === 'tacbtn' && sub === 'rename_preset') {
                    const team = await authorizeTacticsInteraction(interaction, teamId);
                    if (!team)
                        return;
                    const slotNum = Math.min(3, Math.max(1, Number(parts[3]) || 1));
                    const t = parseTeamTactics(team.tacticsJson);
                    const curName = t.savedPresets?.[String(slotNum)]?.name || `Tactic Build #${slotNum}`;
                    const modal = new ModalBuilder()
                        .setCustomId(`tacmodal:rename_preset:${teamId}:${slotNum}`)
                        .setTitle(`Rename Preset Slot #${slotNum} (${team.code})`);
                    const input = new TextInputBuilder()
                        .setCustomId('preset_name')
                        .setLabel('Preset Name (e.g. Spin Choke, Flat Chase)')
                        .setStyle(TextInputStyle.Short)
                        .setValue(curName.slice(0, 32))
                        .setRequired(true)
                        .setMaxLength(32);
                    modal.addComponents(new ActionRowBuilder().addComponents(input));
                    await interaction.showModal(modal);
                    return;
                }
                if (parts[0] === 'tacbtn' && sub === 'impact_batpos') {
                    const team = await authorizeTacticsInteraction(interaction, teamId);
                    if (!team)
                        return;
                    const scenario = parts[3] || 'BAT_FIRST';
                    const t = parseTeamTactics(team.tacticsJson);
                    const curPos = (scenario === 'BAT_FIRST' ? t.impactBatFirstPlan : t.impactBowlFirstPlan).targetBatPos;
                    const modal = new ModalBuilder()
                        .setCustomId(`tacmodal:impact_batpos:${teamId}:${scenario}`)
                        .setTitle(`Impact Batter Position (${scenario === 'BAT_FIRST' ? 'Bat 1st' : 'Bowl 1st'})`);
                    const posInput = new TextInputBuilder()
                        .setCustomId('bat_pos')
                        .setLabel('Batting Position (1-11, or AUTO for Role Fit)')
                        .setStyle(TextInputStyle.Short)
                        .setValue(curPos ? String(curPos) : 'AUTO')
                        .setRequired(true)
                        .setMaxLength(8);
                    modal.addComponents(new ActionRowBuilder().addComponents(posInput));
                    await interaction.showModal(modal);
                    return;
                }
                if (sub === 'preview_phase' || sub === 'preview_bowler' || sub === 'squad_analyzer') {
                    await interaction.deferReply({ ephemeral: true }).catch(() => { });
                }
                else {
                    await interaction.deferUpdate().catch(() => { });
                }
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                if (parts[0] === 'tacbtn' && sub === 'squad_analyzer') {
                    await interaction.editReply(buildSquadAnalyzerPayload(team, { canApply: true })).catch(() => { });
                    return;
                }
                if (parts[0] === 'tacnav') {
                    const payload = await buildTacticsMessagePayload(teamId, { tab: sub });
                    await interaction.editReply(payload);
                    return;
                }
                if (parts[0] === 'tacphase') {
                    const payload = await buildTacticsMessagePayload(teamId, { tab: 'PHASE', phase: sub });
                    await interaction.editReply(payload);
                    return;
                }
                if (parts[0] === 'tacimpact_tab') {
                    const impactView = parts[3] || 'SUB';
                    const payload = await buildTacticsMessagePayload(teamId, {
                        tab: 'IMPACT',
                        impactScenario: sub,
                        impactView,
                    });
                    await interaction.editReply(payload);
                    return;
                }
                if (parts[0] === 'tacimpact_mode') {
                    const impactView = sub || 'SUB';
                    const scenario = parts[3] || 'BAT_FIRST';
                    const payload = await buildTacticsMessagePayload(teamId, {
                        tab: 'IMPACT',
                        impactScenario: scenario,
                        impactView,
                    });
                    await interaction.editReply(payload);
                    return;
                }
                if (sub === 'refresh_cond') {
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'CONDITION' }));
                    return;
                }
                if (sub === 'reset_defaults') {
                    await resetTeamTacticsToDefault(teamId);
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'PHASE', phase: 'PP' }));
                    await interaction.followUp({
                        content: '♻️ Active tactics reset to **Smart IPL Defaults** (auto PP Attack, Spin In-Out, Death Spread + Auto-Captain)! *Your saved presets remain intact.*',
                        ephemeral: true,
                    }).catch(() => { });
                    return;
                }
                if (sub === 'save_preset' || sub === 'load_preset' || sub === 'quick_load_preset' || sub === 'delete_preset') {
                    const slotNum = Math.min(3, Math.max(1, Number(parts[3]) || 1));
                    const res = sub === 'save_preset'
                        ? await saveTacticsPreset(teamId, slotNum)
                        : sub === 'delete_preset'
                            ? await deleteTacticsPreset(teamId, slotNum)
                            : await loadTacticsPreset(teamId, slotNum);
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'PRESETS', presetSlot: slotNum }));
                    await interaction.followUp({ content: res.message, ephemeral: true }).catch(() => { });
                    return;
                }
                if (sub === 'autofill_overs') {
                    const tNow = parseTeamTactics(team.tacticsJson);
                    const storedXiIds = parseJsonIdList(team.playingXiJson);
                    const autoPick = buildAutoPlayingXi(team.roster);
                    const xiSet = new Set(storedXiIds.length >= 11 ? storedXiIds.slice(0, 11) : autoPick.xi.map((p) => p.id));
                    const plannedSubBowlerIds = new Set([
                        tNow.impactBatFirstPlan.subInPlayerId,
                        tNow.impactBowlFirstPlan.subInPlayerId,
                        tNow.impactBatFirstPlan.tossSwapInPlayerId,
                        tNow.impactBowlFirstPlan.tossSwapInPlayerId,
                    ].filter(Boolean));
                    const xiRoster = team.roster.filter((r) => xiSet.has(r.playerId) || plannedSubBowlerIds.has(r.playerId));
                    const primaryBowlers = xiRoster
                        .filter((r) => r.player.bowlingOvr >= 48 || r.player.primaryRole === 'BOWLER' || r.player.primaryRole === 'ALL_ROUNDER')
                        .sort((a, b) => b.player.bowlingOvr - a.player.bowlingOvr);
                    const fallbackPool = primaryBowlers.length >= 5
                        ? primaryBowlers
                        : [...xiRoster].sort((a, b) => b.player.bowlingOvr - a.player.bowlingOvr);
                    const overBowlerPlan = computeBalancedOverBowlerPlan(fallbackPool.map((r) => r.player));
                    await updateTeamTactics(teamId, { overBowlerPlan });
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'OVERS' }));
                    return;
                }
                if (sub === 'clear_overs') {
                    await updateTeamTactics(teamId, { overBowlerPlan: {} });
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'OVERS' }));
                    return;
                }
                if (sub === 'clear_bowler') {
                    const target = parts[3] || 'PACE';
                    if (target === 'PACE') {
                        await updateTeamTactics(teamId, { paceField: 'FOLLOW_PHASE', paceLine: 'FOLLOW_PHASE' });
                    }
                    else if (target === 'SPIN') {
                        await updateTeamTactics(teamId, { spinField: 'FOLLOW_PHASE', spinLine: 'FOLLOW_PHASE' });
                    }
                    else {
                        await setBowlerTacticalPlan(teamId, target, {
                            fieldSetting: 'FOLLOW_PHASE',
                            bowlingLine: 'FOLLOW_PHASE',
                            bowlPlan: 'FOLLOW_PHASE',
                        });
                    }
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'BOWLERS', bowlerTarget: target }));
                    return;
                }
                if (sub === 'clear_batter') {
                    const batterId = parts[3];
                    if (batterId) {
                        await setBatterTacticalPlan(teamId, batterId, { tempo: 'FOLLOW_PHASE', intent: 'NATURAL' });
                    }
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'BATTERS', batterTarget: batterId }));
                    return;
                }
                if (sub === 'clear_all_batters') {
                    await updateTeamTactics(teamId, { batterPlans: {} });
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'BATTERS' }));
                    return;
                }
                if (sub === 'cycle_impact' || sub === 'cycle_impact_tab') {
                    const t = parseTeamTactics(team.tacticsJson);
                    const nextMode = t.impactSubMode === 'AUTO'
                        ? 'BAT_DEEP'
                        : t.impactSubMode === 'BAT_DEEP'
                            ? 'EXTRA_BOWLER'
                            : 'AUTO';
                    await updateTeamTactics(teamId, { impactSubMode: nextMode });
                    if (sub === 'cycle_impact_tab') {
                        const scenario = parts[3] || 'BAT_FIRST';
                        const impactView = parts[4] || 'SUB';
                        await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'IMPACT', impactScenario: scenario, impactView }));
                    }
                    else {
                        await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'MAIN' }));
                    }
                    return;
                }
                if (sub === 'reset_toss_swap') {
                    const scenario = parts[3] || 'BAT_FIRST';
                    const tPrev = parseTeamTactics(team.tacticsJson);
                    const prevPlan = scenario === 'BAT_FIRST' ? tPrev.impactBatFirstPlan : tPrev.impactBowlFirstPlan;
                    await setSituationalImpactPlan(teamId, scenario, {
                        clearTossSwap: true,
                        clearSubIn: Boolean(prevPlan.subInPlayerId && prevPlan.subInPlayerId === prevPlan.tossSwapOutPlayerId),
                        clearSubOut: Boolean(prevPlan.subOutPlayerId && prevPlan.subOutPlayerId === prevPlan.tossSwapInPlayerId),
                    });
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'IMPACT', impactScenario: scenario, impactView: 'TOSS' }));
                    return;
                }
                if (sub === 'reset_impact') {
                    const scenario = parts[3] || 'BAT_FIRST';
                    await setSituationalImpactPlan(teamId, scenario, { reset: true });
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'IMPACT', impactScenario: scenario }));
                    return;
                }
                if (sub === 'preview_phase' || sub === 'preview_bowler') {
                    const t = parseTeamTactics(team.tacticsJson);
                    let preset = t.middleField;
                    let isPowerplay = false;
                    let overNumber = 10;
                    let subtitle = '';
                    if (sub === 'preview_phase') {
                        const ph = parts[3] || 'PP';
                        preset = ph === 'PP' ? t.powerplayField : ph === 'MID' ? t.middleField : t.deathField;
                        isPowerplay = ph === 'PP';
                        overNumber = ph === 'PP' ? 3 : ph === 'MID' ? 10 : 18;
                        subtitle = `${ph} Phase Plan`;
                    }
                    else {
                        const target = parts[3] || 'PACE';
                        if (target === 'PACE') {
                            preset = t.paceField === 'FOLLOW_PHASE' ? t.powerplayField : t.paceField;
                            isPowerplay = t.paceField === 'FOLLOW_PHASE';
                            overNumber = 3;
                            subtitle = 'Pace Bowlers Default';
                        }
                        else if (target === 'SPIN') {
                            preset = t.spinField === 'FOLLOW_PHASE' ? t.middleField : t.spinField;
                            subtitle = 'Spin Bowlers Default';
                        }
                        else {
                            const b = team.roster.find((r) => r.playerId === target)?.player;
                            const eff = resolvePlannedOverTactics({
                                tactics: t,
                                overNumber: b?.bowlingCategory === 'SPIN' ? 10 : 3,
                                maxOversPerSide: 20,
                                bowler: b,
                            });
                            preset = eff.fieldSetting;
                            isPowerplay = eff.phase === 'PP';
                            overNumber = isPowerplay ? 3 : 10;
                            subtitle = `${b?.name || 'Bowler'} Plan (${eff.fieldSource})`;
                        }
                    }
                    const mapPng = await renderFieldSettingMap({
                        teamCode: team.code,
                        teamName: team.name,
                        teamColorHex: team.colorHex,
                        preset,
                        overNumber,
                        isPowerplay,
                    }).catch(() => null);
                    if (mapPng) {
                        const fileName = `field_${team.code.toLowerCase()}.png`;
                        const att = new AttachmentBuilder(mapPng, { name: fileName });
                        const mapEmbed = new EmbedBuilder()
                            .setColor(team.colorHex)
                            .setTitle(`🗺️ ${team.code} 2D Field Map — ${subtitle}`)
                            .setDescription(`Preset: **${FIELD_PRESET_MAP[preset]?.label || preset}**`)
                            .setImage(`attachment://${fileName}`);
                        await interaction.editReply({ embeds: [mapEmbed], files: [att] });
                    }
                    else {
                        await interaction.editReply({ content: `🗺️ Active Field: **${FIELD_PRESET_MAP[preset]?.label || preset}**` });
                    }
                    return;
                }
            }
        }
        // ================= USER SELECT MENU INTERACTIONS =================
        if (interaction.isUserSelectMenu() && interaction.guildId) {
            const parts = interaction.customId.split(':');
            if (parts[0] === 'cmsel' && parts[1] === 'adduser') {
                const teamId = parts[2];
                const targetUser = interaction.users.first();
                if (!targetUser)
                    return;
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.reply({ content: '❌ Franchise not found.', ephemeral: true });
                    return;
                }
                const res = await assignOrUpdateTeamCoManager({
                    seasonId: team.seasonId,
                    guildId: interaction.guildId,
                    guild: interaction.guild || null,
                    actorId: interaction.user.id,
                    isAdmin: admin,
                    targetUserId: targetUser.id,
                    targetIsBot: targetUser.bot,
                    teamInput: team.code,
                    preset: 'FULL',
                });
                if (!res.success) {
                    await interaction.reply({ content: res.message, ephemeral: true });
                    return;
                }
                await interaction.update(await buildCoManagerPanelPayload(teamId, targetUser.id));
                await interaction.followUp({ content: res.message, ephemeral: true }).catch(() => { });
                return;
            }
        }
        // ================= SELECT MENU INTERACTIONS =================
        if (interaction.isStringSelectMenu()) {
            if (interaction.customId.startsWith('lmt:')) {
                await handleLiveMatchInteraction(interaction);
                return;
            }
            const parts = interaction.customId.split(':');
            if (parts[0] === 'aucpool' && interaction.guildId) {
                const sub = parts[1];
                const seasonId = parts[2];
                const teamId = parts[3];
                const setKey = parts[4];
                const page = Number(parts[5] || '0') || 0;
                await interaction.deferUpdate().catch(() => { });
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isStaffOrAdmin(interaction, config.staffRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.followUp({ content: '❌ Franchise not found.', ephemeral: true }).catch(() => { });
                    return;
                }
                const memberRoles = interaction.member?.roles?.cache;
                const memberRoleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                const auth = hasTeamDuty(team, interaction.user.id, 'AUCTION', { isAdmin: admin, memberRoleIds });
                if (!auth.allowed) {
                    await interaction.followUp({ content: auth.error || '❌ Unauthorized.', ephemeral: true }).catch(() => { });
                    return;
                }
                if (sub === 'set') {
                    const pickedSet = interaction.values[0];
                    await interaction.editReply(await buildPoolPickerPanelPayload(seasonId, team.id, { setKey: pickedSet, page: 0 })).catch(() => { });
                    return;
                }
                if (sub === 'pick') {
                    const res = await toggleManyPlayersInPool({
                        seasonId,
                        teamId: team.id,
                        playerIds: interaction.values,
                    });
                    await interaction.editReply(await buildPoolPickerPanelPayload(seasonId, team.id, { setKey, page })).catch(() => { });
                    await interaction
                        .followUp({
                        content: `🎯 Updated **${setKey}** picks for ${team.emoji} **${team.code}**: ` +
                            `+${res.addedCount} added, -${res.removedCount} removed.`,
                        ephemeral: true,
                    })
                        .catch(() => { });
                    return;
                }
            }
            if (parts[0] === 'aucnom' && interaction.guildId) {
                const sub = parts[1];
                const seasonId = parts[2];
                const teamId = parts[3];
                const playerId = interaction.values[0];
                await interaction.deferUpdate().catch(() => { });
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isStaffOrAdmin(interaction, config.staffRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.followUp({ content: '❌ Franchise not found.', ephemeral: true }).catch(() => { });
                    return;
                }
                const memberRoles = interaction.member?.roles?.cache;
                const memberRoleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                const auth = hasTeamDuty(team, interaction.user.id, 'AUCTION', { isAdmin: admin, memberRoleIds });
                if (!auth.allowed) {
                    await interaction.followUp({ content: auth.error || '❌ Unauthorized.', ephemeral: true }).catch(() => { });
                    return;
                }
                if (sub === 'add' && playerId) {
                    const lot = await prisma.auctionLot.findUnique({
                        where: { seasonId_playerId: { seasonId, playerId } },
                        include: { player: true },
                    });
                    if (!lot || lot.status !== 'UNSOLD') {
                        await interaction.followUp({ content: '❌ That player is no longer in the Unsold pool.', ephemeral: true }).catch(() => { });
                        return;
                    }
                    const existingCount = await prisma.unsoldNomination.count({ where: { seasonId, teamId: team.id } });
                    if (existingCount >= MAX_UNSOLD_NOMINATIONS_PER_TEAM) {
                        await interaction.followUp({
                            content: `❌ ${team.emoji} **${team.code}** already selected **${MAX_UNSOLD_NOMINATIONS_PER_TEAM}/${MAX_UNSOLD_NOMINATIONS_PER_TEAM}** Unsold players! Remove one first.`,
                            ephemeral: true,
                        }).catch(() => { });
                        return;
                    }
                    await prisma.unsoldNomination.upsert({
                        where: { seasonId_teamId_playerId: { seasonId, teamId: team.id, playerId } },
                        update: {},
                        create: { seasonId, teamId: team.id, playerId },
                    });
                    await interaction.editReply(await buildUnsoldNominationPanelPayload(seasonId, team.id)).catch(() => { });
                    return;
                }
                if (sub === 'del' && playerId) {
                    await removeUnsoldNominationForTeam({ seasonId, teamId: team.id, playerQueryOrId: playerId });
                    await interaction.editReply(await buildUnsoldNominationPanelPayload(seasonId, team.id)).catch(() => { });
                    return;
                }
            }
            if (parts[0] === 'auchelp' && parts[1] === 'eval' && interaction.guildId) {
                const teamId = parts[2];
                const playerId = interaction.values[0];
                await interaction.deferUpdate().catch(() => { });
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isStaffOrAdmin(interaction, config.staffRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.followUp({ content: '❌ Franchise not found.', ephemeral: true }).catch(() => { });
                    return;
                }
                const memberRoles = interaction.member?.roles?.cache;
                const memberRoleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
                const auth = hasTeamDuty(team, interaction.user.id, undefined, { isAdmin: admin, memberRoleIds });
                const advisorOk = isMemberAdvisor(interaction.member, config.advisorRoleId);
                if (!auth.allowed && !advisorOk) {
                    await interaction.followUp({ content: auth.error || '❌ Unauthorized.', ephemeral: true }).catch(() => { });
                    return;
                }
                const player = playerId ? await prisma.cricketPlayer.findUnique({ where: { id: playerId } }) : null;
                await interaction.editReply(await buildAuctionHelperMessagePayload(team.seasonId, team.id, {
                    tab: 'ACTIVE_LOT',
                    playerFocus: player,
                }));
                return;
            }
            if (parts[0] === 'auccall' && parts[1] === 'launch' && interaction.guildId) {
                const seasonId = parts[2];
                const statusFilter = parts[3] || 'ALL';
                const page = Number(parts[4] || '0') || 0;
                const playerId = interaction.values[0];
                await interaction.deferUpdate().catch(() => { });
                const [{ config }, callSeason] = await Promise.all([
                    getOrCreateActiveSeason(interaction.guildId),
                    prisma.leagueSeason.findUnique({ where: { id: seasonId }, select: { auctionChannelId: true } }),
                ]);
                if (!isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId)) {
                    await interaction.followUp({ content: '❌ Only Admins / Auctioneers can call players.', ephemeral: true }).catch(() => { });
                    return;
                }
                const aucState = await prisma.auctionState.findUnique({ where: { seasonId }, select: { channelId: true } });
                const targetChannelId = aucState?.channelId || callSeason?.auctionChannelId || config.auctionChannelId || interaction.channelId;
                if (!targetChannelId)
                    return;
                const res = await startNextQueuedLot({
                    client: interaction.client,
                    seasonId,
                    guildId: interaction.guildId,
                    channelId: targetChannelId,
                    specificPlayerId: playerId,
                    continuous: false,
                });
                await interaction
                    .editReply(await buildAdminPlayerCallPanelPayload(seasonId, { statusFilter, page }))
                    .catch(() => { });
                await interaction
                    .followUp({
                    content: res.success && targetChannelId !== interaction.channelId
                        ? `${res.message}\n📺 Live lot posted in <#${targetChannelId}>!`
                        : res.message,
                    ephemeral: true,
                })
                    .catch(() => { });
                return;
            }
            if ((parts[0] === 'cmsel' || parts[0] === 'cmset') && interaction.guildId) {
                const sub = parts[1];
                const teamId = parts[2];
                const targetId = parts[3];
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                const admin = isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId);
                const team = await prisma.franchiseTeam.findUnique({ where: { id: teamId } });
                if (!team) {
                    await interaction.reply({ content: '❌ Franchise not found.', ephemeral: true });
                    return;
                }
                if (parts[0] === 'cmsel' && sub === 'target') {
                    const pickedUserId = interaction.values[0];
                    const memberRoles = interaction.member?.roles?.cache;
                    const auth = hasTeamDuty(team, interaction.user.id, undefined, {
                        isAdmin: admin,
                        memberRoleIds: memberRoles ? Array.from(memberRoles.keys()) : [],
                    });
                    if (!auth.allowed) {
                        await interaction.reply({ content: auth.error || '❌ Unauthorized.', ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId, pickedUserId));
                    return;
                }
                if (parts[0] === 'cmset' && sub === 'preset' && targetId) {
                    const presetKey = interaction.values[0];
                    const res = await updateCoManagerDuties({
                        seasonId: team.seasonId,
                        guildId: interaction.guildId,
                        guild: interaction.guild || null,
                        actorId: interaction.user.id,
                        isAdmin: admin,
                        targetUserId: targetId,
                        teamInput: team.code,
                        preset: presetKey,
                    });
                    if (!res.success) {
                        await interaction.reply({ content: res.message, ephemeral: true });
                        return;
                    }
                    await interaction.update(await buildCoManagerPanelPayload(teamId, targetId));
                    if (CO_MANAGER_PRESETS[presetKey]?.grantBidder) {
                        await interaction.followUp({
                            content: `🔨 Transferred **\`@🔨 Auction Bidder\`** role & Retentions lead to <@${targetId}>!`,
                            ephemeral: true,
                        }).catch(() => { });
                    }
                    return;
                }
            }
            if (parts[0] === 'facsel' && interaction.guildId) {
                const sub = parts[1];
                const teamId = parts[2];
                await interaction.deferUpdate().catch(() => { });
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                const selected = interaction.values[0];
                if (sub === 'train_player') {
                    await interaction
                        .editReply(await buildTrainingRoomPayload(teamId, { selectedPlayerId: selected }))
                        .catch(() => { });
                    return;
                }
                if (sub === 'train_drill') {
                    const playerId = parts[3];
                    const res = await startTrainingSession({
                        teamId,
                        playerId,
                        statKey: selected,
                    });
                    await interaction
                        .editReply(await buildTrainingRoomPayload(teamId, {
                        notice: res.message,
                        selectedPlayerId: res.success ? undefined : playerId,
                    }))
                        .catch(() => { });
                    return;
                }
                if (sub === 'med_send') {
                    const res = await startMedicalSession({ teamId, playerId: selected });
                    await interaction
                        .editReply(await buildMedicalRoomPayload(teamId, { notice: res.message }))
                        .catch(() => { });
                    return;
                }
                return;
            }
            if (parts[0] === 'reg' && parts[1] === 'pick_team' && interaction.guildId) {
                const teamCode = interaction.values[0];
                const res = await submitManagerApplication({
                    guildId: interaction.guildId,
                    userId: interaction.user.id,
                    username: interaction.user.username,
                    teamInput: teamCode,
                    guild: interaction.guild,
                });
                await interaction.update({ content: res.message, components: [] });
                if (res.success && !res.autoApproved && res.application) {
                    const appEmbed = new EmbedBuilder()
                        .setColor(res.team?.colorHex || '#38BDF8')
                        .setTitle(`📝 Manager Application — ${res.team?.emoji || ''} ${res.team?.name || teamCode}`)
                        .setDescription(`**Applicant:** <@${interaction.user.id}> • **Team:** **${teamCode}**`)
                        .setFooter({ text: `Application ID: ${res.application.id}` });
                    const reviewRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
                        .setCustomId(`reg:approve:${res.application.id}`)
                        .setLabel('Approve Manager')
                        .setStyle(ButtonStyle.Success)
                        .setEmoji('✅'), new ButtonBuilder()
                        .setCustomId(`reg:reject:${res.application.id}`)
                        .setLabel('Reject')
                        .setStyle(ButtonStyle.Danger)
                        .setEmoji('❌'));
                    const approvalsCh = interaction.guild?.channels.cache.find((c) => c.isTextBased() && c.name.toLowerCase().includes('app-approvals'));
                    const targetCh = approvalsCh && 'send' in approvalsCh ? approvalsCh : interaction.channel;
                    if (targetCh && 'send' in targetCh) {
                        await targetCh.send({ embeds: [appEmbed], components: [reviewRow] }).catch(() => { });
                    }
                }
                return;
            }
            if (parts[0] === 'lussel' && interaction.guildId) {
                const kind = parts[1];
                const teamId = parts[2];
                await interaction.deferUpdate().catch(() => { });
                const team = await authorizeLineupInteraction(interaction, teamId);
                if (!team)
                    return;
                const bypassLock = interaction.guild ? isStaffOrAdmin(interaction, undefined) : false;
                if (kind === 'pick') {
                    const pickedId = interaction.values[0];
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, { tab: 'ORDER', selectedPlayerId: pickedId }));
                    return;
                }
                if (kind === 'slot') {
                    const playerId = parts[3];
                    const targetIdx = Number(interaction.values[0]);
                    const res = await reorderPlayingXiPlayer(teamId, playerId, targetIdx, { bypassLock });
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, {
                        tab: 'ORDER',
                        selectedPlayerId: playerId,
                        notice: res.message,
                    }));
                    return;
                }
                if (kind === 'swap') {
                    const playerId = parts[3];
                    const otherId = interaction.values[0];
                    const res = await swapPlayingXiPlayers(teamId, playerId, otherId, { bypassLock });
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, {
                        tab: 'ORDER',
                        selectedPlayerId: playerId,
                        notice: res.message,
                    }));
                    return;
                }
                if (kind === 'xi') {
                    const res = await setPlayingXiFromIds(teamId, interaction.values, { bypassLock });
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, {
                        tab: res.success ? 'ORDER' : 'XI',
                        notice: res.message,
                    }));
                    return;
                }
                if (kind === 'cap' || kind === 'vc' || kind === 'wk') {
                    const role = kind === 'cap' ? 'CAPTAIN' : kind === 'vc' ? 'VICE_CAPTAIN' : 'WICKETKEEPER';
                    const res = await assignTeamLeadershipRole(teamId, role, interaction.values[0], { bypassLock });
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, { tab: 'ROLES', notice: res.message }));
                    return;
                }
                if (kind === 'subs') {
                    const res = await setImpactSubsFromIds(teamId, interaction.values, { bypassLock });
                    await interaction.editReply(await buildLineupBuilderPayload(teamId, { tab: 'ROLES', notice: res.message }));
                    return;
                }
                return;
            }
            if ((parts[0] === 'tac' ||
                parts[0] === 'tacsel' ||
                parts[0] === 'tacbat' ||
                parts[0] === 'tacbowler' ||
                parts[0] === 'tacmu' ||
                parts[0] === 'tacovers' ||
                parts[0] === 'tacimpact') &&
                interaction.guildId) {
                const teamId = parts[2];
                const isModalTrigger = (parts[0] === 'tacsel' && parts[1] === 'matchup' && interaction.values[0] === '__SEARCH__') ||
                    (parts[0] === 'tacimpact' && parts[1] === 'trigger' && interaction.values[0] === '__CUSTOM_OVER__');
                if (!isModalTrigger) {
                    await interaction.deferUpdate().catch(() => { });
                }
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                if (parts[0] === 'tacimpact') {
                    const kind = parts[1]; // 'trigger' | 'in' | 'out' | 'toss_in' | 'toss_out'
                    const scenario = parts[3] || 'BAT_FIRST';
                    const impactView = parts[4] === 'TOSS' || kind === 'toss_in' || kind === 'toss_out' ? 'TOSS' : 'SUB';
                    const val = interaction.values[0];
                    if (kind === 'trigger' && val === '__CUSTOM_OVER__') {
                        const modal = new ModalBuilder()
                            .setCustomId(`tacmodal:impact_over:${teamId}:${scenario}`)
                            .setTitle(`Custom Impact Trigger (${scenario === 'BAT_FIRST' ? 'Bat 1st' : 'Bowl 1st'})`);
                        const innInput = new TextInputBuilder()
                            .setCustomId('innings_num')
                            .setLabel('Innings (1 = 1st Innings, 2 = 2nd Innings)')
                            .setStyle(TextInputStyle.Short)
                            .setValue('2')
                            .setRequired(true)
                            .setMaxLength(1);
                        const overInput = new TextInputBuilder()
                            .setCustomId('over_num')
                            .setLabel('Trigger at Start of Over (1–20)')
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder('e.g. 14')
                            .setRequired(true)
                            .setMaxLength(2);
                        modal.addComponents(new ActionRowBuilder().addComponents(innInput), new ActionRowBuilder().addComponents(overInput));
                        await interaction.showModal(modal);
                        return;
                    }
                    if (kind === 'toss_in' || kind === 'toss_out') {
                        const tCur = parseTeamTactics(team.tacticsJson);
                        const prevPlan = scenario === 'BAT_FIRST' ? tCur.impactBatFirstPlan : tCur.impactBowlFirstPlan;
                        if (val === '__NONE__') {
                            await setSituationalImpactPlan(teamId, scenario, {
                                ...(kind === 'toss_in' ? { clearTossSwapIn: true } : { clearTossSwapOut: true }),
                            });
                        }
                        else {
                            const nextInId = kind === 'toss_in' ? val : prevPlan.tossSwapInPlayerId;
                            const nextOutId = kind === 'toss_out' ? val : prevPlan.tossSwapOutPlayerId;
                            if (nextInId && nextOutId) {
                                const storedXiIds = parseJsonIdList(team.playingXiJson);
                                const autoPick = buildAutoPlayingXi(team.roster, team.code);
                                const baseXiIds = storedXiIds.length >= 11 ? storedXiIds.slice(0, 11) : autoPick.xi.map((p) => p.id);
                                const pMap = new Map(team.roster.map((r) => [r.playerId, r.player]));
                                const baseXiPlayers = baseXiIds
                                    .map((id) => pMap.get(id))
                                    .filter((p) => Boolean(p));
                                const inP = pMap.get(nextInId);
                                const outP = pMap.get(nextOutId);
                                if (!inP || !outP) {
                                    await interaction.followUp({ content: '❌ Selected player not found on this squad.', ephemeral: true }).catch(() => { });
                                    return;
                                }
                                const check = validateTossSwapEligibility({
                                    xiPlayers: baseXiPlayers,
                                    subIn: inP,
                                    subOut: outP,
                                    teamCode: team.code,
                                });
                                if (!check.ok) {
                                    await interaction.followUp({ content: check.error || '❌ Invalid Toss XI Swap.', ephemeral: true }).catch(() => { });
                                    return;
                                }
                            }
                            await setSituationalImpactPlan(teamId, scenario, {
                                ...(kind === 'toss_in' ? { tossSwapInPlayerId: val } : { tossSwapOutPlayerId: val }),
                                clearSubIn: Boolean(kind === 'toss_in' && prevPlan.subInPlayerId === val),
                                clearSubOut: Boolean(kind === 'toss_out' && prevPlan.subOutPlayerId === val),
                            });
                        }
                    }
                    else if (kind === 'trigger') {
                        if (val === 'AUTO' || val === 'INNINGS_2_START') {
                            await setSituationalImpactPlan(teamId, scenario, {
                                enabled: val !== 'AUTO',
                                triggerMode: val,
                            });
                        }
                        else {
                            const [mode, rawArg] = val.split(':');
                            const num = Math.max(1, Number(rawArg) || 1);
                            if (mode === 'AT_WICKETS') {
                                await setSituationalImpactPlan(teamId, scenario, {
                                    enabled: true,
                                    triggerMode: 'AT_WICKETS',
                                    triggerWickets: num,
                                });
                            }
                            else {
                                await setSituationalImpactPlan(teamId, scenario, {
                                    enabled: true,
                                    triggerMode: mode,
                                    triggerOver: num,
                                });
                            }
                        }
                    }
                    else if (kind === 'in') {
                        await setSituationalImpactPlan(teamId, scenario, val === '__AUTO__' ? { clearSubIn: true } : { enabled: true, subInPlayerId: val });
                    }
                    else if (kind === 'out') {
                        await setSituationalImpactPlan(teamId, scenario, val === '__AUTO__' ? { clearSubOut: true } : { enabled: true, subOutPlayerId: val });
                    }
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'IMPACT', impactScenario: scenario, impactView }));
                    return;
                }
                if (parts[0] === 'tacsel') {
                    const kind = parts[1];
                    const val = interaction.values[0];
                    if (kind === 'matchup' && val === '__SEARCH__') {
                        const modal = new ModalBuilder()
                            .setCustomId(`tacmodal:matchup_search:${teamId}`)
                            .setTitle(`Find Opposition Batsman (${team.code})`);
                        const input = new TextInputBuilder()
                            .setCustomId('batsman_query')
                            .setLabel('Opposition Batsman Name (e.g. Kohli, Head)')
                            .setStyle(TextInputStyle.Short)
                            .setRequired(true)
                            .setMaxLength(60);
                        modal.addComponents(new ActionRowBuilder().addComponents(input));
                        await interaction.showModal(modal);
                        return;
                    }
                    const payload = kind === 'batter'
                        ? await buildTacticsMessagePayload(teamId, { tab: 'BATTERS', batterTarget: val })
                        : kind === 'bowler'
                            ? await buildTacticsMessagePayload(teamId, { tab: 'BOWLERS', bowlerTarget: val })
                            : kind === 'matchup'
                                ? await buildTacticsMessagePayload(teamId, { tab: 'MATCHUPS', matchupTarget: val })
                                : kind === 'preset'
                                    ? await buildTacticsMessagePayload(teamId, { tab: 'PRESETS', presetSlot: Math.min(3, Math.max(1, Number(val) || 1)) })
                                    : await buildTacticsMessagePayload(teamId, { tab: 'OVERS', overBowlerId: val });
                    await interaction.editReply(payload);
                    return;
                }
                if (parts[0] === 'tacbat') {
                    const attr = parts[1]; // 'tempo' | 'intent'
                    const target = parts[3];
                    const val = interaction.values[0];
                    if (target) {
                        await setBatterTacticalPlan(teamId, target, attr === 'tempo' ? { tempo: val } : { intent: val });
                    }
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'BATTERS', batterTarget: target }));
                    return;
                }
                if (parts[0] === 'tacbowler') {
                    const attr = parts[1]; // 'field' | 'line' | 'plan'
                    const target = parts[3] || 'PACE';
                    const val = interaction.values[0];
                    if (attr === 'field' && val === '__PREVIEW__') {
                        const t = parseTeamTactics(team.tacticsJson);
                        const b = team.roster.find((r) => r.playerId === target)?.player;
                        const eff = resolvePlannedOverTactics({
                            tactics: t,
                            overNumber: b?.bowlingCategory === 'SPIN' ? 10 : 3,
                            maxOversPerSide: 20,
                            bowler: b,
                        });
                        await sendTacticsFieldPreviewFollowUp(interaction, {
                            team,
                            preset: eff.fieldSetting,
                            overNumber: eff.phase === 'PP' ? 3 : 10,
                            isPowerplay: eff.phase === 'PP',
                            title: `🗺️ ${team.code} 2D Field Map — ${b?.name || target}`,
                            description: `Effective Preset: **${FIELD_PRESET_MAP[eff.fieldSetting]?.label || eff.fieldSetting}** (${eff.fieldSource})`,
                        });
                        return;
                    }
                    if (target === 'PACE') {
                        await updateTeamTactics(teamId, attr === 'field' ? { paceField: val } : { paceLine: val });
                    }
                    else if (target === 'SPIN') {
                        await updateTeamTactics(teamId, attr === 'field' ? { spinField: val } : { spinLine: val });
                    }
                    else if (attr === 'plan' && val === '__RESET__') {
                        await setBowlerTacticalPlan(teamId, target, {
                            fieldSetting: 'FOLLOW_PHASE',
                            bowlingLine: 'FOLLOW_PHASE',
                            bowlPlan: 'FOLLOW_PHASE',
                        });
                    }
                    else {
                        await setBowlerTacticalPlan(teamId, target, attr === 'field'
                            ? { fieldSetting: val }
                            : attr === 'line'
                                ? { bowlingLine: val }
                                : { bowlPlan: val });
                    }
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'BOWLERS', bowlerTarget: target }));
                    if (attr === 'field' && val !== 'FOLLOW_PHASE' && val !== '__PREVIEW__') {
                        const targetLabel = target === 'PACE'
                            ? 'Pace Bowlers Default'
                            : target === 'SPIN'
                                ? 'Spin Bowlers Default'
                                : team.roster.find((r) => r.playerId === target)?.player.name || 'Bowler';
                        await sendTacticsFieldPreviewFollowUp(interaction, {
                            team,
                            preset: val,
                            overNumber: target === 'SPIN' ? 10 : 3,
                            isPowerplay: target === 'PACE',
                            title: `🗺️ ${team.code} 2D Field Map — ${targetLabel}`,
                            description: `Updated preset: **${FIELD_PRESET_MAP[val]?.label || val}**`,
                        });
                    }
                    return;
                }
                if (parts[0] === 'tacmu') {
                    const attr = parts[1]; // 'field' | 'line' | 'bowler'
                    const targetId = parts[3];
                    const val = interaction.values[0];
                    const targetPlayer = targetId
                        ? await prisma.cricketPlayer.findUnique({ where: { id: targetId }, select: { name: true } })
                        : null;
                    const playerName = targetPlayer?.name;
                    if (attr === 'field' && val === '__PREVIEW__') {
                        const t = parseTeamTactics(team.tacticsJson);
                        const rule = t.matchupPlans[targetId];
                        const preset = rule?.fieldSetting && rule.fieldSetting !== 'FOLLOW_PHASE' ? rule.fieldSetting : t.middleField;
                        await sendTacticsFieldPreviewFollowUp(interaction, {
                            team,
                            preset,
                            overNumber: 10,
                            isPowerplay: false,
                            title: `🗺️ ${team.code} Matchup Field vs ${playerName || 'Batsman'}`,
                            description: `Preset: **${FIELD_PRESET_MAP[preset]?.label || preset}**`,
                        });
                        return;
                    }
                    if (targetId) {
                        if (attr === 'bowler' && val === '__CLEAR__') {
                            await setOppositionMatchupPlan(teamId, targetId, {
                                fieldSetting: 'FOLLOW_PHASE',
                                bowlingLine: 'FOLLOW_PHASE',
                                clearPreferredBowler: true,
                            });
                        }
                        else if (attr === 'bowler') {
                            await setOppositionMatchupPlan(teamId, targetId, val === 'AUTO' ? { playerName, clearPreferredBowler: true } : { playerName, preferredBowlerId: val });
                        }
                        else if (attr === 'field') {
                            await setOppositionMatchupPlan(teamId, targetId, { playerName, fieldSetting: val });
                        }
                        else if (attr === 'line') {
                            await setOppositionMatchupPlan(teamId, targetId, { playerName, bowlingLine: val });
                        }
                    }
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'MATCHUPS', matchupTarget: targetId }));
                    if (attr === 'field' && val !== 'FOLLOW_PHASE' && val !== '__PREVIEW__') {
                        await sendTacticsFieldPreviewFollowUp(interaction, {
                            team,
                            preset: val,
                            overNumber: 10,
                            isPowerplay: false,
                            title: `🗺️ ${team.code} Matchup Field vs ${playerName || 'Batsman'}`,
                            description: `Updated trap field: **${FIELD_PRESET_MAP[val]?.label || val}**`,
                        });
                    }
                    return;
                }
                if (parts[0] === 'tacovers' && parts[1] === 'assign') {
                    const bowlerId = parts[3] || 'AUTO';
                    const overs = interaction.values.map((v) => Number(v)).filter((n) => Number.isInteger(n));
                    await assignBowlerToOvers(teamId, bowlerId, overs);
                    await interaction.editReply(await buildTacticsMessagePayload(teamId, { tab: 'OVERS', overBowlerId: bowlerId }));
                    return;
                }
                // Standard 'tac:<field>:<teamId>[:phaseTag]'
                const field = parts[1];
                const value = interaction.values[0];
                const extraTag = parts[3];
                await updateTeamTactics(teamId, { [field]: value });
                const refreshed = extraTag === 'CONDITION'
                    ? await buildTacticsMessagePayload(teamId, { tab: 'CONDITION' })
                    : extraTag
                        ? await buildTacticsMessagePayload(teamId, { tab: 'PHASE', phase: extraTag })
                        : await buildTacticsMessagePayload(teamId, { tab: 'MAIN' });
                await interaction.editReply(refreshed);
                if (field === 'fieldSetting' || field.endsWith('Field')) {
                    const phaseTag = extraTag === 'PP' || extraTag === 'MID' || extraTag === 'DEATH' ? extraTag : undefined;
                    await sendTacticsFieldPreviewFollowUp(interaction, {
                        team,
                        preset: value,
                        overNumber: phaseTag === 'PP' ? 3 : phaseTag === 'DEATH' ? 18 : 10,
                        isPowerplay: phaseTag === 'PP',
                        title: `🗺️ ${team.code} 2D Field Map Updated`,
                        description: `Active preset: **${FIELD_PRESET_MAP[value]?.label || value}**`,
                    });
                }
                return;
            }
        }
        // ================= MODAL SUBMIT INTERACTIONS =================
        if (interaction.isModalSubmit() && interaction.guildId) {
            const parts = interaction.customId.split(':');
            if (parts[0] === 'tacmodal' && parts[1] === 'impact_batpos') {
                const teamId = parts[2];
                const scenario = parts[3] || 'BAT_FIRST';
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                const raw = interaction.fields.getTextInputValue('bat_pos').trim().toUpperCase();
                const parsedNum = Number(raw);
                if (raw === 'AUTO' || raw === 'CLEAR' || raw === '0') {
                    await setSituationalImpactPlan(teamId, scenario, { clearBatPos: true });
                }
                else if (Number.isInteger(parsedNum) && parsedNum >= 1 && parsedNum <= 11) {
                    await setSituationalImpactPlan(teamId, scenario, { targetBatPos: parsedNum });
                }
                else {
                    await interaction.reply({
                        content: '❌ Enter a valid Batting Position from **1** to **11** (or type **AUTO**).',
                        ephemeral: true,
                    });
                    return;
                }
                const payload = await buildTacticsMessagePayload(teamId, { tab: 'IMPACT', impactScenario: scenario });
                if (interaction.isFromMessage()) {
                    await interaction.update(payload);
                }
                else {
                    await interaction.reply({ ...payload, ephemeral: true });
                }
                return;
            }
            if (parts[0] === 'tacmodal' && parts[1] === 'impact_over') {
                const teamId = parts[2];
                const scenario = parts[3] || 'BAT_FIRST';
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                const inn = Math.min(2, Math.max(1, Number(interaction.fields.getTextInputValue('innings_num').trim()) || 2));
                const ov = Math.min(20, Math.max(1, Number(interaction.fields.getTextInputValue('over_num').trim()) || 1));
                await setSituationalImpactPlan(teamId, scenario, {
                    enabled: true,
                    triggerMode: inn === 1 ? 'INNINGS_1_OVER' : 'INNINGS_2_OVER',
                    triggerOver: ov,
                });
                const payload = await buildTacticsMessagePayload(teamId, { tab: 'IMPACT', impactScenario: scenario });
                if (interaction.isFromMessage()) {
                    await interaction.update(payload);
                }
                else {
                    await interaction.reply({ ...payload, ephemeral: true });
                }
                return;
            }
            if (parts[0] === 'tacmodal' && parts[1] === 'matchup_search') {
                const teamId = parts[2];
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                const query = interaction.fields.getTextInputValue('batsman_query').trim();
                const found = query ? await findPlayerByQuery(query) : null;
                if (!found) {
                    await interaction.reply({
                        content: `❌ No player found matching \`${query || '...'}\`. Try typing the full name (e.g. \`Virat Kohli\`).`,
                        ephemeral: true,
                    });
                    return;
                }
                if (team.roster.some((r) => r.playerId === found.id)) {
                    await interaction.reply({
                        content: `⚠️ **${found.name}** plays for your own **${team.code}** squad! Use the **🧍 Batters** tab to set instructions for your own batsmen.`,
                        ephemeral: true,
                    });
                    return;
                }
                const payload = await buildTacticsMessagePayload(teamId, { tab: 'MATCHUPS', matchupTarget: found.id });
                if (interaction.isFromMessage()) {
                    await interaction.update(payload);
                }
                else {
                    await interaction.reply({ ...payload, ephemeral: true });
                }
                return;
            }
            if (parts[0] === 'auccallmodal' && parts[1] === 'search') {
                const seasonId = parts[2];
                const statusFilter = parts[3] || 'ALL';
                const { config } = await getOrCreateActiveSeason(interaction.guildId);
                if (!isAuctioneerOrAdmin(interaction, config.staffRoleId, config.auctioneerRoleId)) {
                    await interaction.reply({ content: '❌ Only Admins / Auctioneers can search this panel.', ephemeral: true }).catch(() => { });
                    return;
                }
                const query = interaction.fields.getTextInputValue('player_query').trim();
                const panel = await buildAdminPlayerCallPanelPayload(seasonId, { statusFilter, page: 0, searchQuery: query });
                if (interaction.isFromMessage()) {
                    await interaction.update(panel);
                }
                else {
                    await interaction.reply({ ...panel, ephemeral: true });
                }
                return;
            }
            if (parts[0] === 'tacmodal' && parts[1] === 'rename_preset') {
                const teamId = parts[2];
                const slotNum = Math.min(3, Math.max(1, Number(parts[3]) || 1));
                const team = await authorizeTacticsInteraction(interaction, teamId);
                if (!team)
                    return;
                const newName = interaction.fields.getTextInputValue('preset_name').trim();
                const res = await renameTacticsPreset(teamId, slotNum, newName);
                const payload = await buildTacticsMessagePayload(teamId, { tab: 'PRESETS', presetSlot: slotNum });
                if (interaction.isFromMessage()) {
                    await interaction.update(payload);
                }
                else {
                    await interaction.reply({ ...payload, ephemeral: true });
                }
                if (!res.success) {
                    await interaction.followUp({ content: res.message, ephemeral: true }).catch(() => { });
                }
                return;
            }
        }
    }
    catch (err) {
        logger.error({ err }, 'Unhandled error in interactionCreate');
        if (interaction.isRepliable()) {
            const replyFn = interaction.deferred || interaction.replied ? interaction.editReply.bind(interaction) : interaction.reply.bind(interaction);
            await replyFn({ content: '❌ Something went wrong while processing that action.' }).catch(() => { });
        }
    }
}
async function sendTacticsFieldPreviewFollowUp(interaction, opts) {
    const mapPng = await renderFieldSettingMap({
        teamCode: opts.team.code,
        teamName: opts.team.name,
        teamColorHex: opts.team.colorHex,
        preset: opts.preset,
        overNumber: opts.overNumber,
        isPowerplay: opts.isPowerplay,
    }).catch(() => null);
    if (mapPng) {
        const fileName = `field_${opts.team.code.toLowerCase()}.png`;
        const att = new AttachmentBuilder(mapPng, { name: fileName });
        const mapEmbed = new EmbedBuilder()
            .setColor(opts.team.colorHex)
            .setTitle(opts.title)
            .setDescription(opts.description)
            .setImage(`attachment://${fileName}`);
        await interaction.followUp({ embeds: [mapEmbed], files: [att], ephemeral: true }).catch(() => { });
    }
    else {
        await interaction.followUp({
            content: `🗺️ ${opts.description}`,
            ephemeral: true,
        }).catch(() => { });
    }
}
async function authorizeTeamDutyInteraction(interaction, teamId, duty) {
    const { config } = await getOrCreateActiveSeason(interaction.guildId);
    const team = await prisma.franchiseTeam.findUnique({
        where: { id: teamId },
        include: { roster: { include: { player: true } } },
    });
    const sendAuthError = async (content) => {
        if (interaction.deferred || interaction.replied) {
            await interaction.followUp({ content, ephemeral: true }).catch(() => { });
        }
        else {
            await interaction.reply({ content, ephemeral: true }).catch(() => { });
        }
    };
    if (!team) {
        await sendAuthError('❌ Team not found.');
        return null;
    }
    const admin = isStaffOrAdmin(interaction, config.staffRoleId);
    const memberRoles = interaction.member?.roles?.cache;
    const roleIds = memberRoles ? Array.from(memberRoles.keys()) : [];
    const auth = hasTeamDuty(team, interaction.user.id, duty, {
        isAdmin: admin,
        memberRoleIds: roleIds,
        isAdvisor: isMemberAdvisor(interaction.member, config.advisorRoleId),
    });
    if (!auth.allowed) {
        await sendAuthError(auth.error || `❌ Only this franchise Manager or authorized ${duty} Co-Manager can modify this!`);
        return null;
    }
    return team;
}
function authorizeLineupInteraction(interaction, teamId) {
    return authorizeTeamDutyInteraction(interaction, teamId, 'LINEUP');
}
function authorizeTacticsInteraction(interaction, teamId) {
    return authorizeTeamDutyInteraction(interaction, teamId, 'TACTICS');
}
