import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder, } from 'discord.js';
import { FIELD_PRESET_MAP, FIELD_PRESET_ORDER, BOWLING_LINE_MAP, BOWLING_LINE_ORDER, evaluateFieldAndLineTactics } from '../config/fieldPresets.js';
import { renderCricketEventGif, renderFieldSettingMap } from '../renderers/cricketGifRenderer.js';
import { getPowerplayOversCount, rollDrsDecisionOutcome } from './matchVariance.js';
import { applyImpactSubstitutionNow, canIntroduceImpactSub, resolveLineupForSession, } from './matchEngine.js';
import { hasTeamDuty } from './registrationService.js';
import { resolvePlannedOverTactics, } from './squadService.js';
import { defaultFallbackEmojiMap } from './formService.js';
const activeLiveMatches = new Map();
const abortedLiveMatchIds = new Set();
const MAX_ABORT_TRACKED = 64;
export function registerActiveLiveMatch(session, channelId) {
    const entry = { session, channelId };
    abortedLiveMatchIds.delete(session.controlState.matchRunId);
    activeLiveMatches.set(session.controlState.matchRunId, entry);
    return entry;
}
export function unregisterActiveLiveMatch(matchRunId) {
    activeLiveMatches.delete(matchRunId);
    abortedLiveMatchIds.delete(matchRunId);
}
export function isLiveMatchAborted(matchRunId) {
    return abortedLiveMatchIds.has(matchRunId);
}
export function hasActiveLiveBroadcast() {
    for (const [matchRunId, entry] of activeLiveMatches.entries()) {
        if (!abortedLiveMatchIds.has(matchRunId)) {
            return { active: true, channelId: entry.channelId };
        }
    }
    return { active: false };
}
export function requestStopAllActiveMatches() {
    let count = 0;
    for (const [matchRunId, entry] of activeLiveMatches.entries()) {
        if (abortedLiveMatchIds.size >= MAX_ABORT_TRACKED) {
            const oldest = abortedLiveMatchIds.values().next().value;
            if (oldest)
                abortedLiveMatchIds.delete(oldest);
        }
        abortedLiveMatchIds.add(matchRunId);
        entry.timeoutState?.resolve();
        entry.drsState?.resolve(false);
        count++;
    }
    return count;
}
export function getActiveLiveConditionSnapshotForTeam(teamId) {
    for (const entry of activeLiveMatches.values()) {
        const ctrl = entry.session.controlState;
        if (ctrl.homeTeam.id === teamId || ctrl.awayTeam.id === teamId) {
            return {
                matchRunId: ctrl.matchRunId,
                conditionsByPlayerId: ctrl.conditionsByPlayerId,
            };
        }
    }
    return null;
}
function extractInteractionRoleIds(interaction) {
    const member = interaction.member;
    const cache = member?.roles?.cache;
    return cache ? Array.from(cache.keys()) : [];
}
function isAuthorizedCoach(interaction, team) {
    const isAdmin = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator));
    const memberRoleIds = extractInteractionRoleIds(interaction);
    return hasTeamDuty(team, interaction.user.id, 'TACTICS', { isAdmin, memberRoleIds }).allowed;
}
function resolveControlledTeam(interaction, entry, explicitSide) {
    const { homeTeam, awayTeam, battingTeamId, bowlingTeamId } = entry.session.controlState;
    const isAdmin = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator));
    const memberRoleIds = extractInteractionRoleIds(interaction);
    if (explicitSide === homeTeam.id)
        return isAuthorizedCoach(interaction, homeTeam) ? homeTeam : null;
    if (explicitSide === awayTeam.id)
        return isAuthorizedCoach(interaction, awayTeam) ? awayTeam : null;
    const ownsHome = hasTeamDuty(homeTeam, interaction.user.id, 'TACTICS', { memberRoleIds }).allowed;
    const ownsAway = hasTeamDuty(awayTeam, interaction.user.id, 'TACTICS', { memberRoleIds }).allowed;
    if (ownsHome && !ownsAway)
        return homeTeam;
    if (ownsAway && !ownsHome)
        return awayTeam;
    if (isAdmin) {
        // In Sandbox/Admin mode, default tactical changes to active bowling/batting context cleanly:
        if (explicitSide === 'BAT')
            return battingTeamId === homeTeam.id ? homeTeam : awayTeam;
        if (explicitSide === 'BOWL')
            return bowlingTeamId === homeTeam.id ? homeTeam : awayTeam;
        return bowlingTeamId === homeTeam.id ? homeTeam : awayTeam;
    }
    return null;
}
export function buildPlayerConditionsEmbed(session) {
    const { homeTeam, awayTeam, conditionsByPlayerId, formEmojis } = session.controlState;
    const emojis = formEmojis || defaultFallbackEmojiMap();
    const formatTeamConds = (team) => {
        const setup = resolveLineupForSession(team, session);
        return setup.xi
            .map((p, idx) => {
            const c = conditionsByPlayerId.get(p.id);
            const eff = c ? `${c.emoji} **${c.label}** (\`${p.overallRating} -> ${c.effectiveOvr}\`)` : `${emojis[3]} Steady (\`${p.overallRating}\`)`;
            return `${String(idx + 1).padStart(2, ' ')}. **${p.name}** ${eff}`;
        })
            .join('\n');
    };
    return new EmbedBuilder()
        .setColor('#10B981')
        .setTitle('📈 MATCHDAY PLAYER FORM & EFFECTIVE OVR')
        .setDescription(`5-Tier Form Scale: ${emojis[5]} **Peak (+5)** • ${emojis[4]} **Good (+3)** • ${emojis[3]} **Steady (0)** • ${emojis[2]} **Cold (-3)** • ${emojis[1]} **Slump (-6)**\n` +
        'Driven by season match performances + matchday fitness! Ride hot hands & rotate fatigued stars.')
        .addFields({
        name: `${homeTeam.emoji} ${homeTeam.code} (Effective Avg OVR: ${session.homeAvgOvr})`,
        value: formatTeamConds(homeTeam).slice(0, 1020),
        inline: true,
    }, {
        name: `${awayTeam.emoji} ${awayTeam.code} (Effective Avg OVR: ${session.awayAvgOvr})`,
        value: formatTeamConds(awayTeam).slice(0, 1020),
        inline: true,
    });
}
export function buildSharedTacticalSelectRows(matchRunId) {
    const fieldRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`lmt:${matchRunId}:BOWL:field`)
        .setPlaceholder('🗺️ Adjust 2D Field Setup (Triggers 2D Move GIF)')
        .addOptions(FIELD_PRESET_ORDER.map((k) => {
        const def = FIELD_PRESET_MAP[k];
        return { label: `${def.emoji} ${def.label}`, value: def.key, description: def.summary.slice(0, 95) };
    })));
    const lineRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`lmt:${matchRunId}:BOWL:bowlline`)
        .setPlaceholder('🪵 Bowling Line & Length Plan (IRL Strategy)')
        .addOptions(BOWLING_LINE_ORDER.map((k) => {
        const def = BOWLING_LINE_MAP[k];
        return { label: `${def.emoji} ${def.label}`, value: def.key, description: def.summary.slice(0, 95) };
    })));
    const batRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`lmt:${matchRunId}:BAT:bat`)
        .setPlaceholder('🏏 Live Batting Tempo (Batting Team)')
        .addOptions([
        { label: '⚡ Ultra Aggressive (Go Big)', value: 'ULTRA_AGGRESSIVE', description: 'High boundary boost + wicket risk' },
        { label: '🔥 Aggressive (Push Scoring)', value: 'AGGRESSIVE', description: 'Positive strike rotation & boundaries' },
        { label: '⚖️ Balanced (Play On Merit)', value: 'BALANCED', description: 'Natural stats-first T20 pacing' },
        { label: '🧱 Anchor / Stabilize', value: 'ANCHOR', description: 'Suppresses collapses, drops strike rate slightly' },
    ]));
    const bowlRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`lmt:${matchRunId}:BOWL:bowl`)
        .setPlaceholder('🎯 Phase Bowling Tempo (Wicket Hunt / Contain / Spin)')
        .addOptions([
        { label: '☠️ Yorker & Death Squeeze', value: 'YORKER_DEATH', description: 'Sharpens death pace execution' },
        { label: '🌀 Spin Choke', value: 'SPIN_CHOKE', description: 'Prioritizes spinners & turn pressure' },
        { label: '🎯 Wicket Hunt', value: 'WICKET_HUNT', description: '+8% wicket threat, +5% boundary risk' },
        { label: '🛡️ Contain & Dry Up Runs', value: 'CONTAIN', description: '-6% boundaries conceded' },
        { label: '⚖️ Balanced Rotation', value: 'BALANCED', description: 'Standard phase bowling rotation' },
    ]));
    return [fieldRow, lineRow, batRow, bowlRow];
}
export async function postLiveManagerConsole(channel, session) {
    const { matchRunId, homeTeam, awayTeam, overridesByTeamId } = session.controlState;
    const homeOv = overridesByTeamId.get(homeTeam.id);
    const awayOv = overridesByTeamId.get(awayTeam.id);
    const homeSetup = resolveLineupForSession(homeTeam, session);
    const awaySetup = resolveLineupForSession(awayTeam, session);
    const fmtPlanBadge = (t) => {
        const customBowlers = Object.keys(t.bowlerPlans || {}).length;
        const schedOvers = Object.keys(t.overBowlerPlan || {}).length;
        return `PP \`${FIELD_PRESET_MAP[t.powerplayField].shortTag}\` • Spin \`${t.spinField === 'FOLLOW_PHASE' ? 'Phase' : FIELD_PRESET_MAP[t.spinField].shortTag}\` • Death \`${FIELD_PRESET_MAP[t.deathField].shortTag}\` (${customBowlers} bowler, ${schedOvers}/20 ov)`;
    };
    const embed = new EmbedBuilder()
        .setColor('#0EA5E9')
        .setTitle(`🧠 LIVE COACH TACTICAL CONSOLE | ${homeTeam.code} vs ${awayTeam.code}`)
        .setDescription([
        `Choose **on-the-spot overrides** below (animates 2D fielders on change) or click **📋 Follow Pre-Plan** to let your pre-match blueprint run automatically!`,
        `• **${homeTeam.code}:** Field \`${FIELD_PRESET_MAP[homeOv.fieldSetting].shortTag}\` • Line \`${BOWLING_LINE_MAP[homeOv.bowlingLine || 'MIXED_CHANNEL'].shortTag}\` • DRS **${homeOv.drsReviewsLeft}** • TO **${homeOv.timeoutsLeft}**`,
        `  ┗ 📋 *Pre-Plan:* ${fmtPlanBadge(homeSetup.tactics)}`,
        `• **${awayTeam.code}:** Field \`${FIELD_PRESET_MAP[awayOv.fieldSetting].shortTag}\` • Line \`${BOWLING_LINE_MAP[awayOv.bowlingLine || 'MIXED_CHANNEL'].shortTag}\` • DRS **${awayOv.drsReviewsLeft}** • TO **${awayOv.timeoutsLeft}**`,
        `  ┗ 📋 *Pre-Plan:* ${fmtPlanBadge(awaySetup.tactics)}`,
    ].join('\n'));
    const selectRows = buildSharedTacticalSelectRows(matchRunId);
    const btnRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:timeout`)
        .setLabel('Strategic Timeout')
        .setEmoji('⏱️')
        .setStyle(ButtonStyle.Primary), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:conditions`)
        .setLabel('Conditions & Eff OVR')
        .setEmoji('🩺')
        .setStyle(ButtonStyle.Success), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:BOWL:viewfield`)
        .setLabel('2D Field Map')
        .setEmoji('🗺️')
        .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:BOWL:pickbowler`)
        .setLabel('Pick Next Bowler')
        .setEmoji('🎯')
        .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:followplan`)
        .setLabel('Follow Pre-Plan')
        .setEmoji('📋')
        .setStyle(ButtonStyle.Secondary));
    await channel.send({ embeds: [embed], components: [...selectRows, btnRow] }).catch(() => { });
}
export function buildOverQuickActionRow(matchRunId) {
    return new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:BOWL:open_field`)
        .setLabel('2D Field')
        .setEmoji('🗺️')
        .setStyle(ButtonStyle.Primary), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:open_tactics`)
        .setLabel('Line & Tempo')
        .setEmoji('🪵')
        .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:BOWL:pickbowler`)
        .setLabel('Next Bowler')
        .setEmoji('🎯')
        .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:conditions`)
        .setLabel('Conditions')
        .setEmoji('🩺')
        .setStyle(ButtonStyle.Success), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:timeout`)
        .setLabel('Timeout')
        .setEmoji('⏱️')
        .setStyle(ButtonStyle.Danger));
}
export function buildOverQuickActionRows(matchRunId) {
    const mainRow = buildOverQuickActionRow(matchRunId);
    const impactRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:open_impact`)
        .setLabel('Live Impact Sub')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Primary), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:followplan`)
        .setLabel('Follow Pre-Plan')
        .setEmoji('📋')
        .setStyle(ButtonStyle.Secondary));
    return [mainRow, impactRow];
}
function buildTimeoutPauseDisplay(opts) {
    const { matchRunId, homeTeam, awayTeam, overridesByTeamId, inningsNum, currentOver } = opts.entry.session.controlState;
    const homeOv = overridesByTeamId.get(homeTeam.id);
    const awayOv = overridesByTeamId.get(awayTeam.id);
    const readyStatus = `${homeTeam.code}: ${opts.homeReady ? '✅ Ready' : '⏳ Reviewing'} • ${awayTeam.code}: ${opts.awayReady ? '✅ Ready' : '⏳ Reviewing'}`;
    const huddleEmbed = new EmbedBuilder()
        .setColor('#F59E0B')
        .setTitle(`⏱️ ${opts.reasonTitle}`)
        .setDescription([
        opts.subtitle,
        '',
        `**Innings ${inningsNum} • After Over ${currentOver}** — Coaches may tweak **2D Field**, **Bowling Line**, **Batting Tempo**, or **Bowling Plan** below!`,
        `• **${homeTeam.code}:** Field \`${FIELD_PRESET_MAP[homeOv.fieldSetting].shortTag}\` • Line \`${BOWLING_LINE_MAP[homeOv.bowlingLine || 'MIXED_CHANNEL'].shortTag}\` • Bat \`${homeOv.batAggression || 'DEFAULT'}\``,
        `• **${awayTeam.code}:** Field \`${FIELD_PRESET_MAP[awayOv.fieldSetting].shortTag}\` • Line \`${BOWLING_LINE_MAP[awayOv.bowlingLine || 'MIXED_CHANNEL'].shortTag}\` • Bat \`${awayOv.batAggression || 'DEFAULT'}\``,
        `• **Status:** ${readyStatus}${opts.requestedByTeamCode ? ` *(Requested by **${opts.requestedByTeamCode}**)*` : ''}`,
        `⏳ Resumes <t:${opts.endsAtUnix}:R> — or immediately when **both Coaches click Ready**!`,
    ].join('\n'));
    const readyRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:${homeTeam.id}:ready`)
        .setLabel(opts.homeReady ? `${homeTeam.code} Ready ✓` : `${homeTeam.code} Coach Ready`)
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success)
        .setDisabled(opts.homeReady), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:${awayTeam.id}:ready`)
        .setLabel(opts.awayReady ? `${awayTeam.code} Ready ✓` : `${awayTeam.code} Coach Ready`)
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success)
        .setDisabled(opts.awayReady), new ButtonBuilder()
        .setCustomId(`lmt:${matchRunId}:SHARED:forceresume`)
        .setLabel('Resume Immediately')
        .setEmoji('⏩')
        .setStyle(ButtonStyle.Secondary));
    return { embed: huddleEmbed, readyRow };
}
export async function runStrategicTimeoutPause(opts) {
    const { channel, entry, reasonTitle, subtitle, waitMs, requestedByTeamCode } = opts;
    const { matchRunId } = entry.session.controlState;
    const endsAtUnix = Math.floor((Date.now() + waitMs) / 1000);
    const { embed, readyRow } = buildTimeoutPauseDisplay({
        entry,
        reasonTitle,
        subtitle,
        endsAtUnix,
        homeReady: false,
        awayReady: false,
        requestedByTeamCode,
    });
    const selectRows = buildSharedTacticalSelectRows(matchRunId);
    const timeoutMsg = await channel
        .send({ embeds: [embed], components: [readyRow, ...selectRows] })
        .catch(() => null);
    await new Promise((resolve) => {
        const timer = setTimeout(() => {
            entry.timeoutState = undefined;
            resolve();
        }, waitMs);
        entry.timeoutState = {
            homeReady: false,
            awayReady: false,
            endsAtUnix,
            reasonTitle,
            subtitle,
            requestedByTeamCode,
            message: timeoutMsg,
            resolve: () => {
                clearTimeout(timer);
                entry.timeoutState = undefined;
                resolve();
            },
        };
    });
    if (timeoutMsg && 'edit' in timeoutMsg) {
        const doneRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId('lmt_done_1')
            .setLabel('Timeout Concluded — Play Resumed')
            .setEmoji('🏏')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true));
        await timeoutMsg.edit({ components: [doneRow] }).catch(() => { });
    }
}
export async function runInteractiveDrsWindow(opts) {
    const { channel, entry, candidate } = opts;
    const { session } = entry;
    const ctrl = session.controlState;
    const teamOv = ctrl.overridesByTeamId.get(candidate.challengingTeamId);
    if (!teamOv || teamOv.drsReviewsLeft <= 0)
        return { challenged: false };
    const appealDesc = candidate.umpireInitial === 'OUT'
        ? `☝️ Umpire gave **${candidate.batterName}** **OUT** (${candidate.appealType}) off ${candidate.bowlerName}!`
        : `🙏 Huge appeal from **${candidate.bowlerName}** (${candidate.appealType}) against **${candidate.batterName}** — Umpire says **NOT OUT**!`;
    const promptEmbed = new EmbedBuilder()
        .setColor('#7C3AED')
        .setTitle(`📺 DRS TIMER (${Math.round((opts.autoDecideMs ?? 15000) / 1000)}s) | ${candidate.challengingTeamCode} (${teamOv.drsReviewsLeft} Reviews Left)`)
        .setDescription(`${appealDesc}\n\n**${candidate.challengingTeamCode}** Coach — click **TAKE DRS** below or Captain decides shortly!`);
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId(`lmt:${ctrl.matchRunId}:${candidate.challengingTeamId}:drs_take`)
        .setLabel(`TAKE DRS (${candidate.challengingTeamCode})`)
        .setEmoji('📺')
        .setStyle(ButtonStyle.Primary), new ButtonBuilder()
        .setCustomId(`lmt:${ctrl.matchRunId}:${candidate.challengingTeamId}:drs_pass`)
        .setLabel('Accept Umpire Call')
        .setEmoji('✋')
        .setStyle(ButtonStyle.Secondary));
    const msg = await channel.send({ embeds: [promptEmbed], components: [row] }).catch(() => null);
    const waitMs = opts.autoDecideMs ?? 15000;
    const tookDrs = await new Promise((resolve) => {
        const timer = setTimeout(() => {
            entry.drsState = undefined;
            // Smart captain fallback if no human clicked inside timeout window
            const captainChance = candidate.umpireInitial === 'OUT' ? 0.55 : 0.35;
            resolve(Math.random() < captainChance);
        }, waitMs);
        entry.drsState = {
            targetTeamId: candidate.challengingTeamId,
            resolved: false,
            resolve: (choice) => {
                clearTimeout(timer);
                entry.drsState = undefined;
                resolve(choice);
            },
        };
    });
    if (msg && 'edit' in msg) {
        const closedRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId('lmt_drs_closed')
            .setLabel(tookDrs ? `${candidate.challengingTeamCode} Went Upstairs!` : 'Signal Stayed With Umpire')
            .setEmoji(tookDrs ? '📺' : '✋')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true));
        await msg.edit({ components: [closedRow] }).catch(() => { });
    }
    if (!tookDrs)
        return { challenged: false };
    const roll = rollDrsDecisionOutcome(candidate.appealType, candidate.umpireInitial);
    const batTeam = ctrl.battingTeamId === ctrl.homeTeam.id ? ctrl.homeTeam : ctrl.awayTeam;
    const bowlTeam = ctrl.bowlingTeamId === ctrl.homeTeam.id ? ctrl.homeTeam : ctrl.awayTeam;
    const gifBuffer = await renderCricketEventGif({
        kind: 'DRS_REVIEW',
        subKind: candidate.appealType,
        battingCode: batTeam.code,
        battingColor: batTeam.colorHex,
        bowlingCode: bowlTeam.code,
        bowlingColor: bowlTeam.colorHex,
        scoreText: opts.scoreText,
        oversText: opts.oversText,
        batterName: candidate.batterName,
        battingHand: candidate.battingHand,
        bowlerName: candidate.bowlerName,
        fieldPreset: opts.fieldPreset,
        tickerText: `DRS (${candidate.appealType.replace('_', ' ')}): ${candidate.batterName} | PITCH: ${roll.pitching} | WICKETS: ${roll.wickets} -> ${roll.verdict}`,
        drsDetail: {
            pitching: roll.pitching,
            impact: roll.impact,
            wickets: roll.wickets,
            verdict: roll.verdict,
            ultraEdgeSpike: roll.ultraEdgeSpike,
        },
    }).catch(() => undefined);
    const color = roll.overturned ? '#F59E0B' : roll.verdict === 'OUT' ? '#DC2626' : '#16A34A';
    const verdictEmbed = new EmbedBuilder()
        .setColor(color)
        .setTitle(`📺 THIRD UMPIRE VERDICT: ${roll.verdict}`)
        .setDescription([
        `**Appeal:** ${candidate.challengingTeamCode} challenged **${candidate.appealType}** on **${candidate.batterName}**`,
        `• Pitching: \`${roll.pitching}\` • Impact: \`${roll.impact}\` • Wickets: \`${roll.wickets}\``,
        roll.overturned
            ? `🔄 **DECISION OVERTURNED!** Original \`${candidate.umpireInitial}\` reversed to **${roll.verdict}**!`
            : `✅ **ORIGINAL DECISION STANDS** (${roll.verdict})!`,
    ].join('\n'));
    if (msg && 'edit' in msg && gifBuffer) {
        const att = new AttachmentBuilder(gifBuffer, { name: 'drs_review.gif' });
        verdictEmbed.setImage('attachment://drs_review.gif');
        await channel.send({ embeds: [verdictEmbed], files: [att] }).catch(() => { });
    }
    else {
        await channel.send({ embeds: [verdictEmbed] }).catch(() => { });
    }
    return { challenged: true, gifBuffer, verdictEmbed, roll };
}
function buildLiveImpactSubPanelPayload(entry, team, selectedSubInId) {
    const ctrl = entry.session.controlState;
    const existing = entry.session.lockedSubByTeam.get(team.id);
    if (existing) {
        const usedEmbed = new EmbedBuilder()
            .setColor(team.colorHex)
            .setTitle(`🔄 ${team.code} Impact Player Already Used`)
            .setDescription(`• **Active Sub IN:** **${existing.inPlayer.name}**\n` +
            `• **Replaced Player OUT:** ~~${existing.outPlayerName || existing.outPlayerId}~~\n` +
            `*Each franchise gets **1 Impact Substitution** per match.*`);
        return { embeds: [usedEmbed], components: [] };
    }
    const rt = entry.session.activeInningsRuntime;
    if (!rt) {
        return {
            embeds: [
                new EmbedBuilder()
                    .setColor(team.colorHex)
                    .setTitle(`🔄 ${team.code} Live Impact Sub`)
                    .setDescription('⏳ Wait a moment — the innings is still kicking off!'),
            ],
            components: [],
        };
    }
    const isBatting = rt.battingTeam.id === team.id;
    const setup = isBatting ? rt.batSetup : rt.bowlSetup;
    const activeList = isBatting ? rt.battingOrder : rt.bowlingSquad;
    const activeIds = new Set(activeList.map((p) => p.id));
    const benchPool = setup.subs.filter((p) => !activeIds.has(p.id));
    const fallbackBench = team.roster.map((r) => r.player).filter((p) => !activeIds.has(p.id));
    const eligibleBench = benchPool.length > 0 ? benchPool : fallbackBench;
    if (eligibleBench.length === 0) {
        return {
            embeds: [
                new EmbedBuilder()
                    .setColor(team.colorHex)
                    .setTitle(`🔄 ${team.code} Live Impact Sub`)
                    .setDescription('❌ No Impact Bench substitutes available to bring in.'),
            ],
            components: [],
        };
    }
    const chosenIn = (selectedSubInId ? eligibleBench.find((p) => p.id === selectedSubInId) : null) || eligibleBench[0];
    const candidateOuts = isBatting
        ? rt.battingOrder.slice(rt.nextBatterIdx).filter((p) => {
            const row = rt.batMap.get(p.id);
            return !row || (!row.out && row.balls === 0);
        })
        : rt.bowlingSquad;
    const legalOuts = candidateOuts.filter((outP) => canIntroduceImpactSub(activeList, chosenIn, outP, 0));
    const activeOsCount = activeList.filter((p) => p.isOverseas).length;
    const descLines = [
        `**Innings Mode:** ${isBatting ? '🏏 **Currently Batting** *(only unused lower-order batters can go OUT)*' : '🎯 **Currently Bowling** *(any XI teammate can go OUT; sub can bowl immediately next over!)*'}`,
        `**Current Overseas in XI:** \`${activeOsCount}/4\` *(5th Overseas allowed via 1 Impact Sub)*`,
        '',
        `1️⃣ **Selected Sub IN:** **${chosenIn.name}** (${chosenIn.isOverseas ? '✈️ OS' : '🇮🇳 IND'} • BAT ${chosenIn.battingOvr} / BWL ${chosenIn.bowlingOvr} • OVR ${chosenIn.overallRating})`,
        legalOuts.length > 0
            ? `2️⃣ **Choose XI Player Going OUT below to execute immediately:**`
            : `⚠️ *No eligible XI player can be swapped right now for **${chosenIn.name}** (${isBatting ? 'no unused batters left or overseas cap reached' : 'overseas cap reached'}).*`,
    ];
    const embed = new EmbedBuilder()
        .setColor(team.colorHex)
        .setTitle(`🔄 Live Impact Player Console — ${team.emoji} ${team.code}`)
        .setDescription(descLines.join('\n'));
    const pickInRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:impact_pick_in`)
        .setPlaceholder(`1️⃣ Coming IN: ${chosenIn.name}`)
        .addOptions(eligibleBench.slice(0, 25).map((p) => {
        const cond = ctrl.conditionsByPlayerId.get(p.id);
        return {
            label: `${p.isOverseas ? '✈️' : '🇮🇳'} ${p.name} (BAT ${p.battingOvr} / BWL ${p.bowlingOvr})`.slice(0, 95),
            value: p.id,
            description: `${p.primaryRole} • Cond: ${cond?.label || 'Medium'} (${cond ? (cond.ovrDelta >= 0 ? `+${cond.ovrDelta}` : cond.ovrDelta) : 0})`.slice(0, 95),
            default: p.id === chosenIn.id,
        };
    })));
    const components = [pickInRow];
    if (legalOuts.length > 0) {
        const execOutRow = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:impact_exec:${chosenIn.id}`)
            .setPlaceholder(`2️⃣ Replace XI Player with ${chosenIn.name} (Executes Immediately)`)
            .addOptions(legalOuts.slice(0, 25).map((p) => {
            const ovBowled = Math.floor((entry.liveBallsByBowlerId?.get(p.id) ?? 0) / 6);
            return {
                label: `🔴 Swap OUT ${p.name} (${p.isOverseas ? '✈️' : '🇮🇳'} • BAT ${p.battingOvr}/BWL ${p.bowlingOvr})`.slice(0, 95),
                value: p.id,
                description: isBatting
                    ? `${p.primaryRole} • Unused in current innings`
                    : `${p.primaryRole} • Bowled ${ovBowled} ov so far`,
            };
        })));
        components.push(execOutRow);
    }
    return { embeds: [embed], components };
}
export async function handleLiveMatchInteraction(interaction) {
    if (!interaction.customId.startsWith('lmt:'))
        return false;
    const [, matchRunId, scopeSide, action, extraArg] = interaction.customId.split(':');
    const entry = activeLiveMatches.get(matchRunId);
    if (!entry) {
        await interaction.reply({ content: '⚠️ That live match has already finished.', flags: MessageFlags.Ephemeral });
        return true;
    }
    const ctrl = entry.session.controlState;
    if (action === 'ready' && entry.timeoutState) {
        const targetTeam = scopeSide === ctrl.homeTeam.id ? ctrl.homeTeam : ctrl.awayTeam;
        if (!isAuthorizedCoach(interaction, targetTeam)) {
            await interaction.reply({
                content: `❌ Only **${targetTeam.name}** Coach / Admin can confirm readiness!`,
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        const ts = entry.timeoutState;
        if (scopeSide === ctrl.homeTeam.id)
            ts.homeReady = true;
        else
            ts.awayReady = true;
        await interaction.reply({ content: `✅ **${targetTeam.code}** marked Ready!`, flags: MessageFlags.Ephemeral });
        if (ts.homeReady && ts.awayReady) {
            ts.resolve();
        }
        else if (ts.message && 'edit' in ts.message) {
            const updated = buildTimeoutPauseDisplay({
                entry,
                reasonTitle: ts.reasonTitle,
                subtitle: ts.subtitle,
                endsAtUnix: ts.endsAtUnix,
                homeReady: ts.homeReady,
                awayReady: ts.awayReady,
                requestedByTeamCode: ts.requestedByTeamCode,
            });
            const selectRows = buildSharedTacticalSelectRows(ctrl.matchRunId);
            await ts.message.edit({ embeds: [updated.embed], components: [updated.readyRow, ...selectRows] }).catch(() => { });
        }
        return true;
    }
    if (action === 'forceresume' && entry.timeoutState) {
        const isAdmin = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) ||
            Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) ||
            Boolean(interaction.guild?.ownerId && interaction.guild.ownerId === interaction.user.id);
        if (!isAdmin) {
            await interaction.reply({
                content: '❌ Both teams must click Ready, or an Admin can Force Resume.',
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        await interaction.reply({ content: '⏩ Resuming play immediately!', flags: MessageFlags.Ephemeral });
        entry.timeoutState.resolve();
        return true;
    }
    if ((action === 'drs_take' || action === 'drs_pass') && entry.drsState) {
        const targetTeam = entry.drsState.targetTeamId === ctrl.homeTeam.id ? ctrl.homeTeam : ctrl.awayTeam;
        if (!isAuthorizedCoach(interaction, targetTeam)) {
            await interaction.reply({
                content: `❌ Only **${targetTeam.code}** Coach or Admin can trigger this DRS review!`,
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        if (entry.drsState.resolved) {
            await interaction.reply({ content: '⏱️ DRS window already decided.', flags: MessageFlags.Ephemeral });
            return true;
        }
        entry.drsState.resolved = true;
        const take = action === 'drs_take';
        await interaction.reply({
            content: take ? `📺 **${targetTeam.code} signals 'T' for DRS!** Checking Hawk-Eye & UltraEdge...` : `✋ Accepted umpire's decision.`,
            flags: MessageFlags.Ephemeral,
        });
        entry.drsState.resolve(take);
        return true;
    }
    if (action === 'timeout') {
        const team = resolveControlledTeam(interaction, entry, scopeSide);
        if (!team) {
            await interaction.reply({ content: '❌ Only an active Franchise Coach / Admin can call Strategic Timeout.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (entry.timeoutState) {
            await interaction.reply({
                content: '⏱️ You are already in a Strategic Timeout right now — use the tactical menus above, then click Ready!',
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        const ov = ctrl.overridesByTeamId.get(team.id);
        if (!ov || ov.timeoutsLeft <= 0) {
            await interaction.reply({ content: `⚠️ **${team.code}** has already used their manual Strategic Timeout!`, flags: MessageFlags.Ephemeral });
            return true;
        }
        if (ctrl.timeoutRequestedByCode) {
            await interaction.reply({
                content: ctrl.timeoutRequestedByCode === team.code
                    ? `⏱️ **${team.code}** already requested a Strategic Timeout — match will pause right after this over!`
                    : `⏱️ **${ctrl.timeoutRequestedByCode}** already queued a Strategic Timeout at the end of this over — your timeout wasn't spent!`,
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        ov.timeoutsLeft--;
        ctrl.timeoutRequestedByCode = team.code;
        await interaction.reply({
            content: `⏱️ **${team.code} requested a Strategic Timeout (1.5 min)!** Match will pause right after this over concludes.`,
        });
        return true;
    }
    if (action === 'conditions') {
        await interaction.reply({ embeds: [buildPlayerConditionsEmbed(entry.session)], flags: MessageFlags.Ephemeral });
        return true;
    }
    if (action === 'followplan') {
        const team = resolveControlledTeam(interaction, entry, scopeSide);
        if (!team) {
            await interaction.reply({ content: '❌ Only an active Franchise Coach or Admin can switch tactical mode.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const ov = ctrl.overridesByTeamId.get(team.id);
        if (!ov) {
            await interaction.reply({ content: '⚠️ Team tactical state unavailable.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const setup = resolveLineupForSession(team, entry.session);
        const activeRt = entry.session.activeInningsRuntime;
        const activeBowlingXi = activeRt && activeRt.bowlingTeam.id === team.id ? activeRt.bowlingSquad : setup.xi;
        const nextOver = Math.min(ctrl.maxOversPerSide, Math.max(1, (ctrl.currentOver || 0) + 1));
        const plannedBowlerId = setup.tactics.overBowlerPlan?.[String(nextOver)] || null;
        const plannedBowler = plannedBowlerId ? activeBowlingXi.find((x) => x.id === plannedBowlerId) || null : null;
        const resolved = resolvePlannedOverTactics({
            tactics: setup.tactics,
            overNumber: nextOver,
            maxOversPerSide: ctrl.maxOversPerSide,
            bowler: plannedBowler,
        });
        ov.manualFieldHold = false;
        ov.manualLineHold = false;
        ov.batAggression = undefined;
        ov.bowlPlan = undefined;
        ov.nextBowlerId = null;
        ov.previousFieldSetting = ov.fieldSetting;
        ov.fieldSetting = resolved.fieldSetting;
        ov.bowlingLine = resolved.bowlingLine;
        await interaction.reply({
            content: `📋 **${team.code} switched to Pre-Match Plan Mode!**\n` +
                `• **Over ${nextOver} (${resolved.phase}) Bowler:** ${plannedBowler ? `**${plannedBowler.name}**` : 'Auto-Captain Rotation'}\n` +
                `• **Field:** \`${FIELD_PRESET_MAP[resolved.fieldSetting].label}\` *(${resolved.fieldSource})*\n` +
                `• **Bowling Line:** \`${BOWLING_LINE_MAP[resolved.bowlingLine].label}\` *(${resolved.lineSource})*\n` +
                `• *On-spot holds cleared — engine will follow your pre-set phase, pace/spin & bowler plan!*`,
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }
    if (action === 'open_field') {
        const team = resolveControlledTeam(interaction, entry, scopeSide);
        if (!team) {
            await interaction.reply({ content: '❌ Only an active Franchise Coach or Admin can move 2D fielders.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const ov = ctrl.overridesByTeamId.get(team.id);
        const isPP = (ctrl.currentOver || 1) <= getPowerplayOversCount(ctrl.maxOversPerSide);
        const mapPng = await renderFieldSettingMap({
            teamCode: team.code,
            teamName: team.name,
            teamColorHex: team.colorHex,
            preset: ov.fieldSetting,
            overNumber: ctrl.currentOver || 1,
            isPowerplay: isPP,
        });
        const fileName = `field_${team.code.toLowerCase()}.png`;
        const att = new AttachmentBuilder(mapPng, { name: fileName });
        const [fieldRow] = buildSharedTacticalSelectRows(ctrl.matchRunId);
        const fieldBtns = new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:followplan`)
            .setLabel('Follow Pre-Plan')
            .setEmoji('📋')
            .setStyle(ButtonStyle.Success), new ButtonBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:pickbowler`)
            .setLabel('Pick Next Bowler')
            .setEmoji('🎯')
            .setStyle(ButtonStyle.Secondary));
        const modeTag = ov.manualFieldHold ? '✋ On-Spot Hold Active' : '📋 Following Pre-Match Plan';
        const fieldEmbed = new EmbedBuilder()
            .setColor(team.colorHex)
            .setTitle(`🗺️ ${team.code} Live 2D Field Setup — ${FIELD_PRESET_MAP[ov.fieldSetting].label}`)
            .setDescription(`Mode: **${modeTag}**\nPick a new preset below to move fielders on-the-spot, or click **📋 Follow Pre-Plan**:`)
            .setImage(`attachment://${fileName}`);
        await interaction.reply({
            embeds: [fieldEmbed],
            files: [att],
            components: [fieldRow, fieldBtns],
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }
    if (action === 'open_tactics') {
        const team = resolveControlledTeam(interaction, entry, scopeSide);
        if (!team) {
            await interaction.reply({ content: '❌ Only an active Franchise Coach or Admin can adjust live tactics.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const ov = ctrl.overridesByTeamId.get(team.id);
        const setup = resolveLineupForSession(team, entry.session);
        const activeRt = entry.session.activeInningsRuntime;
        const activeBowlingXi = activeRt && activeRt.bowlingTeam.id === team.id ? activeRt.bowlingSquad : setup.xi;
        const nextOver = Math.min(ctrl.maxOversPerSide, Math.max(1, (ctrl.currentOver || 0) + 1));
        const plannedBowlerId = setup.tactics.overBowlerPlan?.[String(nextOver)] || null;
        const plannedBowler = plannedBowlerId ? activeBowlingXi.find((x) => x.id === plannedBowlerId) || null : null;
        const resolved = resolvePlannedOverTactics({
            tactics: setup.tactics,
            overNumber: nextOver,
            maxOversPerSide: ctrl.maxOversPerSide,
            bowler: plannedBowler,
        });
        const modeLabel = ov?.manualFieldHold || ov?.manualLineHold || ov?.batAggression || ov?.bowlPlan
            ? '✋ **On-Spot Hold Active**'
            : '📋 **Following Pre-Match Plan**';
        const [, lineRow, batRow, bowlRow] = buildSharedTacticalSelectRows(ctrl.matchRunId);
        const planRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:followplan`)
            .setLabel('Follow Pre-Plan')
            .setEmoji('📋')
            .setStyle(ButtonStyle.Success), new ButtonBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:pickbowler`)
            .setLabel('Pick Next Bowler')
            .setEmoji('🎯')
            .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:viewfield`)
            .setLabel('2D Field Map')
            .setEmoji('🗺️')
            .setStyle(ButtonStyle.Secondary), new ButtonBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:open_impact`)
            .setLabel('Live Impact Sub')
            .setEmoji('🔄')
            .setStyle(ButtonStyle.Primary), new ButtonBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:SHARED:conditions`)
            .setLabel('Conditions')
            .setEmoji('🩺')
            .setStyle(ButtonStyle.Secondary));
        await interaction.reply({
            content: `🪵 **${team.code} Live Tactical Deck** • ${modeLabel}\n` +
                `• **Over ${nextOver} (${resolved.phase}) Pre-Plan:** ${plannedBowler ? `🎯 **${plannedBowler.name}**` : '🤖 Auto-Captain'} • ` +
                `Field \`${FIELD_PRESET_MAP[resolved.fieldSetting].label}\` • Line \`${BOWLING_LINE_MAP[resolved.bowlingLine].label}\`\n` +
                `• *Override live below, or click **📋 Follow Pre-Plan** to let your saved plan auto-manage:*`,
            components: [lineRow, batRow, bowlRow, planRow],
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }
    if (action === 'open_impact') {
        const team = resolveControlledTeam(interaction, entry, scopeSide);
        if (!team) {
            await interaction.reply({ content: '❌ Only an active Franchise Coach or Admin can introduce an Impact Player.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const payload = buildLiveImpactSubPanelPayload(entry, team);
        await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
        return true;
    }
    if (action === 'pickbowler') {
        const team = resolveControlledTeam(interaction, entry, scopeSide);
        if (!team) {
            await interaction.reply({ content: '❌ Only the bowling Franchise Coach / Admin can pick the next bowler.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const setup = resolveLineupForSession(team, entry.session);
        const activeRt = entry.session.activeInningsRuntime;
        const activeBowlingXi = activeRt && activeRt.bowlingTeam.id === team.id ? activeRt.bowlingSquad : setup.xi;
        const nextOver = Math.min(ctrl.maxOversPerSide, Math.max(1, (ctrl.currentOver || 0) + 1));
        const plannedBowlerId = setup.tactics.overBowlerPlan?.[String(nextOver)] || null;
        const plannedBowler = plannedBowlerId ? activeBowlingXi.find((x) => x.id === plannedBowlerId) || null : null;
        const maxQuota = Math.max(1, Math.ceil(ctrl.maxOversPerSide / 5));
        const scheduledBowlerIds = new Set(Object.values(setup.tactics.overBowlerPlan || {}));
        const eligibleBowlers = activeBowlingXi.filter((p) => p.id === plannedBowlerId ||
            scheduledBowlerIds.has(p.id) ||
            p.bowlingOvr >= 52 ||
            p.primaryRole === 'BOWLER' ||
            p.primaryRole === 'ALL_ROUNDER');
        const prioritizedBowlers = [
            ...(plannedBowler && eligibleBowlers.some((p) => p.id === plannedBowler.id) ? [plannedBowler] : []),
            ...eligibleBowlers.filter((p) => p.id !== plannedBowlerId),
        ].slice(0, 8);
        const options = prioritizedBowlers
            .map((p) => {
            const ballsUsed = entry.liveBallsByBowlerId?.get(p.id) ?? 0;
            const ovUsed = Math.floor(ballsUsed / 6);
            const cond = ctrl.conditionsByPlayerId.get(p.id);
            const isLast = entry.lastBowlerId === p.id;
            const maxed = ovUsed >= maxQuota;
            const status = maxed ? 'MAXED' : isLast ? 'BOWLED LAST OVER' : `${ovUsed}/${maxQuota} ov`;
            const planTag = plannedBowlerId === p.id ? ' [PRE-PLANNED]' : '';
            return {
                label: `${cond?.emoji || '🟡'} ${p.name} (Eff BWL ${p.bowlingOvr + (cond?.ovrDelta ?? 0)})${planTag}`.slice(0, 95),
                value: p.id,
                description: `${p.bowlingCategory} • Condition: ${cond?.label || 'Medium'} • ${status}`.slice(0, 95),
            };
        });
        if (options.length === 0) {
            await interaction.reply({ content: '❌ No eligible bowlers found in active XI.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`lmt:${ctrl.matchRunId}:${team.id}:nextbowler`)
            .setPlaceholder(`🎯 Assign Over ${nextOver} Bowler (${team.code})`)
            .addOptions(options));
        const planHint = plannedBowler
            ? `\n📋 **Pre-Match Plan for Over ${nextOver}:** **${plannedBowler.name}** *(pick below only if changing on-the-spot)*`
            : `\n📋 **Pre-Match Plan for Over ${nextOver}:** Auto-Captain Selection *(pick below to override on-the-spot)*`;
        await interaction.reply({
            content: `🎯 Select **${team.code}**'s bowler for the upcoming over *(checks condition & ${maxQuota}-over quota)*:${planHint}`,
            components: [row],
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }
    if (action === 'viewfield') {
        const team = resolveControlledTeam(interaction, entry, scopeSide) || ctrl.homeTeam;
        const ov = ctrl.overridesByTeamId.get(team.id);
        const isPP = (ctrl.currentOver || 1) <= getPowerplayOversCount(ctrl.maxOversPerSide);
        const mapPng = await renderFieldSettingMap({
            teamCode: team.code,
            teamName: team.name,
            teamColorHex: team.colorHex,
            preset: ov.fieldSetting,
            overNumber: ctrl.currentOver || 1,
            isPowerplay: isPP,
        });
        const fileName = `field_${team.code.toLowerCase()}.png`;
        const att = new AttachmentBuilder(mapPng, { name: fileName });
        const viewEmbed = new EmbedBuilder()
            .setColor(team.colorHex)
            .setTitle(`🗺️ ${team.name} — Active 2D Field (${FIELD_PRESET_MAP[ov.fieldSetting].label})`)
            .setImage(`attachment://${fileName}`);
        await interaction.reply({
            embeds: [viewEmbed],
            files: [att],
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }
    if (interaction.isStringSelectMenu()) {
        const team = resolveControlledTeam(interaction, entry, scopeSide);
        if (!team) {
            await interaction.reply({ content: '❌ Only an active Franchise Coach or Admin can adjust live tactics.', flags: MessageFlags.Ephemeral });
            return true;
        }
        const ov = ctrl.overridesByTeamId.get(team.id);
        const val = interaction.values[0];
        if (action === 'field') {
            const prevPreset = ov.fieldSetting;
            const nextPreset = val;
            ov.previousFieldSetting = prevPreset;
            ov.fieldSetting = nextPreset;
            ov.manualFieldHold = true;
            const isPP = (ctrl.currentOver || 1) <= getPowerplayOversCount(ctrl.maxOversPerSide);
            const lineKey = ov.bowlingLine || 'MIXED_CHANNEL';
            const evalTac = evaluateFieldAndLineTactics(nextPreset, lineKey, isPP, false);
            const batTeam = ctrl.battingTeamId === ctrl.homeTeam.id ? ctrl.homeTeam : ctrl.awayTeam;
            const gifBuf = await renderCricketEventGif({
                kind: 'FIELD_CHANGE',
                battingCode: batTeam.code,
                battingColor: batTeam.colorHex,
                bowlingCode: team.code,
                bowlingColor: team.colorHex,
                scoreText: `OVR ${(ctrl.currentOver || 0) + 1}`,
                oversText: isPP ? 'PP CAP' : 'POST-PP',
                batterName: 'FIELD',
                bowlerName: team.code,
                fromFieldPreset: prevPreset,
                fieldPreset: nextPreset,
                isPowerplay: isPP,
                tickerText: `${team.code} 2D FIELD SHIFT: ${FIELD_PRESET_MAP[prevPreset].shortTag} -> ${FIELD_PRESET_MAP[nextPreset].shortTag}${evalTac.ppPenaltyApplied ? ' (PP Max 2 Outer Cap)' : ''}`,
            }).catch(() => null);
            const notes = [
                `🗺️ **${team.code}** repositioned 2D Field: **${FIELD_PRESET_MAP[prevPreset].shortTag}** ➔ **${FIELD_PRESET_MAP[nextPreset].label}** *(✋ On-Spot Hold — click **📋 Follow Pre-Plan** anytime to auto-adapt)*`,
                evalTac.synergyNote ? `${evalTac.synergyNote}` : null,
            ]
                .filter(Boolean)
                .join('\n');
            if (gifBuf) {
                const fileName = `field_shift_${team.code.toLowerCase()}.gif`;
                const att = new AttachmentBuilder(gifBuf, { name: fileName });
                const shiftEmbed = new EmbedBuilder()
                    .setColor(team.colorHex)
                    .setTitle(`🗺️ ${team.code} 2D Field Adjustment`)
                    .setDescription(notes)
                    .setImage(`attachment://${fileName}`);
                await interaction.reply({ embeds: [shiftEmbed], files: [att] });
            }
            else {
                await interaction.reply({ content: notes });
            }
            return true;
        }
        if (action === 'bowlline') {
            ov.bowlingLine = val;
            ov.manualLineHold = true;
            const isPP = (ctrl.currentOver || 1) <= getPowerplayOversCount(ctrl.maxOversPerSide);
            const evalTac = evaluateFieldAndLineTactics(ov.fieldSetting, ov.bowlingLine, isPP, false);
            const def = BOWLING_LINE_MAP[ov.bowlingLine];
            await interaction.reply({
                content: `🪵 **${team.code}** Bowling Line switched to **${def.label}** (${def.summary})\n` +
                    `*(✋ On-Spot Hold active — click **📋 Follow Pre-Plan** to resume pre-match phase/bowler lines)*` +
                    (evalTac.synergyNote ? `\n${evalTac.synergyNote}` : ''),
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        if (action === 'nextbowler') {
            ov.nextBowlerId = val;
            const picked = team.roster.find((r) => r.player.id === val)?.player;
            await interaction.reply({
                content: `🎯 Locked **${picked?.name || 'Selected Bowler'}** to bowl **Over ${(ctrl.currentOver || 0) + 1}** (on-spot override; subsequent overs follow Pre-Match Plan)!`,
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        if (action === 'bat') {
            ov.batAggression = val;
            await interaction.reply({
                content: `🏏 **${team.code}** Batting Tempo overridden to **${val}** *(click **📋 Follow Pre-Plan** to return to phase defaults)*`,
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
        if (action === 'impact_pick_in') {
            const payload = buildLiveImpactSubPanelPayload(entry, team, val);
            await interaction.update(payload);
            return true;
        }
        if (action === 'impact_exec') {
            const rt = entry.session.activeInningsRuntime;
            if (!rt) {
                await interaction.reply({ content: '⏳ Wait until an innings is underway to introduce your Impact Player.', flags: MessageFlags.Ephemeral });
                return true;
            }
            const subInId = extraArg;
            const subOutId = val;
            const outcome = applyImpactSubstitutionNow(entry.session, rt, team.id, {
                subInPlayerId: subInId,
                subOutPlayerId: subOutId,
                isManualLive: true,
                reasonLabel: 'Live Coach Switch',
            });
            if (!outcome.applied) {
                await interaction.update({ content: `❌ ${outcome.reason}`, embeds: [], components: [] });
                return true;
            }
            // Clear pending note since we immediately announce to match channel below
            if (rt.pendingImpactAnnouncements) {
                rt.pendingImpactAnnouncements = rt.pendingImpactAnnouncements.filter((a) => a !== outcome.announcement);
            }
            await interaction.update({
                content: `✅ **Impact Substitution Executed Live!**\n${outcome.announcement}\n*Broadcasted to match arena — effective immediately!*`,
                embeds: [],
                components: [],
            });
            const subEmbed = new EmbedBuilder()
                .setColor(team.colorHex)
                .setTitle(`🔄 LIVE IMPACT PLAYER INTRODUCED — ${team.emoji} ${team.code}`)
                .setDescription([
                `🟢 **SUB IN:** **${outcome.inPlayer?.name}** (${outcome.inPlayer?.isOverseas ? '✈️ OS' : '🇮🇳 IND'} • BAT ${outcome.inPlayer?.battingOvr} / BWL ${outcome.inPlayer?.bowlingOvr})`,
                `🔴 **SUB OUT:** ~~${outcome.outPlayer?.name}~~`,
                outcome.role === 'BOWL'
                    ? `🎯 *Immediately eligible in Bowling Rotation & **Pick Next Bowler**!*`
                    : `🏏 *Inserted into Active Batting Order — takes effect immediately!*`,
            ].join('\n'));
            if (interaction.channel && 'send' in interaction.channel) {
                await interaction.channel.send({ embeds: [subEmbed] }).catch(() => { });
            }
            return true;
        }
        if (action === 'bowl') {
            ov.bowlPlan = val;
            await interaction.reply({
                content: `🎯 **${team.code}** Bowling Plan overridden to **${val}** *(click **📋 Follow Pre-Plan** to return to phase defaults)*`,
                flags: MessageFlags.Ephemeral,
            });
            return true;
        }
    }
    return false;
}
