import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import type { CricketPlayer, FranchiseTeam, TeamRosterPlayer } from '../../generated/prisma/client/client.js';
import { prisma } from '../database/prisma.js';
import { PITCH_DESCRIPTIONS } from '../config/constants.js';
import type { PitchType } from '../config/teams.js';
import {
  BOWLING_LINE_MAP,
  evaluateFieldAndLineTactics,
  FIELD_PRESET_MAP,
  type BowlingLinePlan,
  type FieldPresetKey,
} from '../config/fieldPresets.js';
import { getBoundedMapEntry, setBoundedMapEntry } from '../utils/boundedCache.js';
import { hydrateRosterWithBoosts } from './facilityService.js';
import type { InningsResult, MatchTeamTacticalMeta, SimulatedMatchResult, TeamInput } from './matchEngine.js';
import {
  buildAutoPlayingXi,
  parseJsonIdList,
  parseTeamTactics,
  resolveTeamXiAndSubs,
  updateTeamTactics,
  type BatterIntentOption,
  type BatterTempoOption,
  type BowlerPlanOption,
  type BowlerTacticalPlan,
  type BatterTacticalPlan,
  type PhaseBattingAggression,
  type PhaseBowlingPlan,
  type TeamTacticsConfig,
} from './squadService.js';

export type TeamWithFullRoster = FranchiseTeam & {
  roster: Array<TeamRosterPlayer & { player: CricketPlayer }>;
};

export interface CachedMatchAnalysisRecord {
  cacheId: string;
  seasonId: string;
  guildId?: string | null;
  matchLabel: string;
  venue: string;
  playedAtMs: number;
  pitchType: PitchType;
  weatherLabel: string;
  dewActive: boolean;
  tossWinnerId: string;
  tossDecision: 'BAT' | 'BOWL';
  winnerTeamId: string;
  winnerTeamCode: string;
  winMargin: string;
  potmPlayerName: string;
  potmSummary: string;
  homeTeamId: string;
  homeCode: string;
  homeName: string;
  homeEmoji: string;
  homeColorHex: string;
  awayTeamId: string;
  awayCode: string;
  awayName: string;
  awayEmoji: string;
  awayColorHex: string;
  innings1: InningsResult;
  innings2: InningsResult;
  tacticalMeta?: {
    home: MatchTeamTacticalMeta;
    away: MatchTeamTacticalMeta;
  } | null;
}

const MAX_MATCH_ANALYSIS_CACHE = 25;
const recentMatchCacheById = new Map<string, CachedMatchAnalysisRecord>();
const latestMatchIdByTeamKey = new Map<string, string>();
let matchSeqCounter = 0;

function makeMatchAnalysisCacheId(homeCode: string, awayCode: string): string {
  matchSeqCounter = (matchSeqCounter + 1) % 100000;
  return `${homeCode}_${awayCode}_${Date.now().toString(36).slice(-4)}${matchSeqCounter.toString(36)}`;
}

export function recordRecentMatchForAnalysis(opts: {
  seasonId: string;
  guildId?: string | null;
  matchLabel: string;
  venue: string;
  homeTeam: TeamInput;
  awayTeam: TeamInput;
  sim: SimulatedMatchResult;
}): string {
  const cacheId = makeMatchAnalysisCacheId(opts.homeTeam.code, opts.awayTeam.code);
  const record: CachedMatchAnalysisRecord = {
    cacheId,
    seasonId: opts.seasonId,
    guildId: opts.guildId,
    matchLabel: opts.matchLabel,
    venue: opts.venue,
    playedAtMs: Date.now(),
    pitchType: opts.sim.pitchType,
    weatherLabel: opts.sim.factors.weatherLabel,
    dewActive: opts.sim.dewActive,
    tossWinnerId: opts.sim.tossWinnerId,
    tossDecision: opts.sim.tossDecision,
    winnerTeamId: opts.sim.winnerTeamId,
    winnerTeamCode: opts.sim.winnerTeamCode,
    winMargin: opts.sim.winMargin,
    potmPlayerName: opts.sim.potmPlayerName,
    potmSummary: opts.sim.potmSummary,
    homeTeamId: opts.homeTeam.id,
    homeCode: opts.homeTeam.code,
    homeName: opts.homeTeam.name,
    homeEmoji: opts.homeTeam.emoji,
    homeColorHex: opts.homeTeam.colorHex,
    awayTeamId: opts.awayTeam.id,
    awayCode: opts.awayTeam.code,
    awayName: opts.awayTeam.name,
    awayEmoji: opts.awayTeam.emoji,
    awayColorHex: opts.awayTeam.colorHex,
    innings1: opts.sim.innings1,
    innings2: opts.sim.innings2,
    tacticalMeta: opts.sim.tacticalMeta || null,
  };
  setBoundedMapEntry(recentMatchCacheById, cacheId, record, MAX_MATCH_ANALYSIS_CACHE);
  setBoundedMapEntry(latestMatchIdByTeamKey, `${opts.seasonId}:${opts.homeTeam.id}`, cacheId, MAX_MATCH_ANALYSIS_CACHE * 2);
  setBoundedMapEntry(latestMatchIdByTeamKey, `${opts.seasonId}:${opts.awayTeam.id}`, cacheId, MAX_MATCH_ANALYSIS_CACHE * 2);
  return cacheId;
}

export function getCachedMatchAnalysisRecord(cacheId: string): CachedMatchAnalysisRecord | undefined {
  return getBoundedMapEntry(recentMatchCacheById, cacheId);
}

export interface BatterRecommendation {
  player: CricketPlayer;
  naturalStyle: string;
  tempo: BatterTempoOption;
  intent: BatterIntentOption;
  reason: string;
}

export interface BowlerRecommendation {
  player: CricketPlayer;
  naturalRole: string;
  bestPhase: 'PP' | 'MID' | 'DEATH';
  fieldSetting: FieldPresetKey;
  bowlingLine: BowlingLinePlan;
  bowlPlan: PhaseBowlingPlan;
  reason: string;
}

function tempoFriendlyLabel(t: BatterTempoOption): string {
  switch (t) {
    case 'PLAY_SLOW':
      return 'Play Slow';
    case 'ANCHOR':
      return 'Anchor';
    case 'BALANCED':
      return 'Balanced';
    case 'AGGRESSIVE':
      return 'Attacking';
    case 'FINISHER_ALL_OUT':
      return 'All-Out Blitz';
    default:
      return 'Auto Phase';
  }
}

function intentFriendlyLabel(i: BatterIntentOption): string {
  switch (i) {
    case 'ROTATE_STRIKE':
      return 'Rotate Singles';
    case 'TARGET_PACE':
      return 'Target Pace';
    case 'TARGET_SPIN':
      return 'Target Spin';
    case 'FINISH_DEATH':
      return 'Death Finisher';
    default:
      return 'Natural Game';
  }
}

function bowlPlanFriendlyLabel(p: BowlerPlanOption): string {
  switch (p) {
    case 'CONTAIN':
      return 'Contain Runs';
    case 'WICKET_HUNT':
      return 'Wicket Hunt';
    case 'SPIN_CHOKE':
      return 'Spin Choke';
    case 'YORKER_DEATH':
      return 'Death Yorkers';
    case 'BALANCED':
      return 'Balanced';
    default:
      return 'Auto Phase';
  }
}

export function recommendBatterInstruction(p: CricketPlayer): BatterRecommendation {
  if (p.battingOvr < 58 && p.battingOrderHint === 'LOWER_ORDER') {
    return {
      player: p,
      naturalStyle: 'Tailender / Protect Wicket',
      tempo: 'PLAY_SLOW',
      intent: 'ROTATE_STRIKE',
      reason: 'Low batting OVR — rotate strike to real batters.',
    };
  }

  if (p.battingOrderHint === 'FINISHER') {
    return {
      player: p,
      naturalStyle: p.batPower >= 84 ? 'Explosive Death Finisher' : 'Clutch Finisher',
      tempo: p.batPower >= 84 ? 'FINISHER_ALL_OUT' : 'AGGRESSIVE',
      intent: 'FINISH_DEATH',
      reason: `PWR ${p.batPower} explodes +14% boundaries in Overs 16–20.`,
    };
  }

  if (p.battingOrderHint === 'OPENER') {
    if (p.batPower >= 82 && p.batTiming >= 78) {
      return {
        player: p,
        naturalStyle: 'Powerplay Dasher',
        tempo: 'AGGRESSIVE',
        intent: p.batVsPace >= p.batVsSpin + 4 ? 'TARGET_PACE' : 'NATURAL',
        reason: `PWR ${p.batPower} + Timing ${p.batTiming} cashes in on PP ring limits.`,
      };
    }
    return {
      player: p,
      naturalStyle: 'Anchor Opener',
      tempo: p.temperament >= 80 ? 'ANCHOR' : 'BALANCED',
      intent: 'ROTATE_STRIKE',
      reason: `TMP ${p.temperament} builds an early foundation (-12% early outs).`,
    };
  }

  if (p.batVsSpin >= 80 && p.batVsSpin >= p.batVsPace + 4) {
    return {
      player: p,
      naturalStyle: 'Middle-Over Spin Basher',
      tempo: 'BALANCED',
      intent: 'TARGET_SPIN',
      reason: `vs Spin ${p.batVsSpin} (+3 skill & +12% boundaries vs spinners).`,
    };
  }

  if (p.batVsPace >= 82 && p.batVsPace >= p.batVsSpin + 4) {
    return {
      player: p,
      naturalStyle: 'Pace Attacker',
      tempo: 'AGGRESSIVE',
      intent: 'TARGET_PACE',
      reason: `vs Pace ${p.batVsPace} (+3 skill & +10% boundaries vs fast bowlers).`,
    };
  }

  if (p.batPower >= 83) {
    return {
      player: p,
      naturalStyle: 'Late-Middle Power Hitter',
      tempo: 'AGGRESSIVE',
      intent: 'FINISH_DEATH',
      reason: `PWR ${p.batPower} hits big in middle/death overs.`,
    };
  }

  return {
    player: p,
    naturalStyle: p.temperament >= 80 ? 'Dependable Anchor' : 'Balanced Stroke-Maker',
    tempo: p.temperament >= 82 ? 'ANCHOR' : 'BALANCED',
    intent: 'ROTATE_STRIKE',
    reason: `Steady Timing ${p.batTiming} & TMP ${p.temperament} keeps scoreboard ticking.`,
  };
}

export function recommendBowlerInstruction(p: CricketPlayer): BowlerRecommendation {
  if (p.bowlingCategory === 'SPIN') {
    if (p.spinTurn >= p.spinControl + 3 || p.spinTurn >= 80) {
      return {
        player: p,
        naturalRole: 'Attacking Turn Spinner',
        bestPhase: 'MID',
        fieldSetting: 'SPIN_IN_OUT',
        bowlingLine: 'STUMP_TO_STUMP',
        bowlPlan: 'SPIN_CHOKE',
        reason: `Turn ${p.spinTurn} + Spin In-Out & Stumps gives +9% wickets & LBW/Stump choke.`,
      };
    }
    return {
      player: p,
      naturalRole: 'Tight Control Spinner',
      bestPhase: 'MID',
      fieldSetting: 'SPIN_IN_OUT',
      bowlingLine: 'STUMP_TO_STUMP',
      bowlPlan: 'CONTAIN',
      reason: `Control ${p.spinControl} locks middle-over singles down cleanly.`,
    };
  }

  // Fast / Pace bowler
  if (p.paceSwing >= p.paceDeath + 3 || (p.paceSwing >= 80 && p.paceDeath < 80)) {
    return {
      player: p,
      naturalRole: 'New-Ball Swing Striker',
      bestPhase: 'PP',
      fieldSetting: 'ATTACKING_SLIPS',
      bowlingLine: 'FOURTH_STUMP_OFFSIDE',
      bowlPlan: 'WICKET_HUNT',
      reason: `Swing ${p.paceSwing} with 2-Slip Cordon + 4th Stump unlocks PP wicket synergy!`,
    };
  }

  if (p.paceDeath >= 80 || p.paceDeath >= p.paceSwing) {
    return {
      player: p,
      naturalRole: 'Death Yorker Specialist',
      bestPhase: 'DEATH',
      fieldSetting: 'DEATH_SPREAD',
      bowlingLine: 'WIDE_YORKERS',
      bowlPlan: 'YORKER_DEATH',
      reason: `Death ${p.paceDeath} + Death Wall + Wide Yorkers cuts sixes cleanly!`,
    };
  }

  return {
    player: p,
    naturalRole: 'Hit-the-Deck Enforcer',
    bestPhase: 'MID',
    fieldSetting: 'LEG_SIDE_PACKED',
    bowlingLine: 'SHORT_BODY_BOUNCERS',
    bowlPlan: 'BALANCED',
    reason: `Speed ${p.paceSpeed} + Leg Trap + Body Bouncers cramps pull/hook shots.`,
  };
}

export function buildRecommendedTeamTacticsConfig(
  team: TeamWithFullRoster,
  pitchOverride?: PitchType
): {
  nextTactics: TeamTacticsConfig;
  batRecs: BatterRecommendation[];
  bowlRecs: BowlerRecommendation[];
  suggestedOvers: Record<string, string>;
  bestBatSub: CricketPlayer | null;
  bestBowlSub: CricketPlayer | null;
  pitchUsed: PitchType;
} {
  const current = parseTeamTactics(team.tacticsJson);
  const { xi, subs } = resolveTeamXiAndSubs(team);
  const pitchUsed = (pitchOverride || team.homePitchType || 'BALANCED') as PitchType;

  const phaseTempos: {
    pp: PhaseBattingAggression;
    mid: PhaseBattingAggression;
    death: PhaseBattingAggression;
  } =
    pitchUsed === 'FLAT_HIGHWAY'
      ? { pp: 'AGGRESSIVE', mid: 'AGGRESSIVE', death: 'ULTRA_AGGRESSIVE' }
      : pitchUsed === 'SPIN_TURNER' || pitchUsed === 'PACE_BOUNCE'
      ? { pp: 'BALANCED', mid: 'ANCHOR', death: 'AGGRESSIVE' }
      : { pp: 'AGGRESSIVE', mid: 'BALANCED', death: 'ULTRA_AGGRESSIVE' };

  const considerPlayers = [...xi, ...subs.filter((s) => !xi.some((x) => x.id === s.id))];
  const batRecs = considerPlayers
    .filter((p) => p.battingOvr >= 60 || p.primaryRole !== 'BOWLER')
    .map(recommendBatterInstruction);
  const bowlRecs = considerPlayers
    .filter((p) => p.bowlingOvr >= 52 || p.primaryRole === 'BOWLER' || p.primaryRole === 'ALL_ROUNDER')
    .map(recommendBowlerInstruction);

  const batterPlans: Record<string, BatterTacticalPlan> = {};
  for (const rec of batRecs) {
    batterPlans[rec.player.id] = { tempo: rec.tempo, intent: rec.intent };
  }
  const bowlerPlans: Record<string, BowlerTacticalPlan> = {};
  for (const rec of bowlRecs) {
    // Follow phase/type fields so death pacers don't drag outer-ring fields into Powerplay (Overs 1-6)
    bowlerPlans[rec.player.id] = {
      fieldSetting: 'FOLLOW_PHASE',
      bowlingLine: 'FOLLOW_PHASE',
      bowlPlan: rec.bowlPlan,
    };
  }

  // Smart balanced 20-over schedule from top XI bowlers (+ Impact Sub Bowler if already planned)
  const plannedSubIds = new Set(
    [
      current.impactBatFirstPlan.subInPlayerId,
      current.impactBowlFirstPlan.subInPlayerId,
      current.impactBatFirstPlan.tossSwapInPlayerId,
      current.impactBowlFirstPlan.tossSwapInPlayerId,
    ].filter(Boolean) as string[]
  );
  const overPool = [...xi, ...subs.filter((s) => plannedSubIds.has(s.id))]
    .filter((p) => p.bowlingOvr >= 50 || p.primaryRole === 'BOWLER' || p.primaryRole === 'ALL_ROUNDER')
    .sort((a, b) => b.bowlingOvr - a.bowlingOvr)
    .slice(0, 6);

  const suggestedOvers: Record<string, string> = {};
  if (overPool.length > 0) {
    const maxQuota = overPool.length >= 5 ? 4 : Math.ceil(20 / overPool.length);
    const counts = new Map<string, number>();
    let prevId: string | null = null;
    for (let ov = 1; ov <= 20; ov++) {
      const ph = ov <= 6 ? 'PP' : ov <= 15 ? 'MID' : 'DEATH';
      const candidates = overPool.filter((b) => (counts.get(b.id) ?? 0) < maxQuota && b.id !== prevId);
      const list = candidates.length > 0 ? candidates : overPool.filter((b) => (counts.get(b.id) ?? 0) < maxQuota);
      if (list.length === 0) break;
      list.sort((a, b) => {
        const sc = (p: CricketPlayer) => {
          const rem = maxQuota - (counts.get(p.id) ?? 0);
          const sp = p.bowlingCategory === 'SPIN';
          let bonus = 0;
          if (ph === 'PP') bonus = sp ? -10 : 18 + p.paceSwing * 0.25;
          else if (ph === 'MID') bonus = sp ? 22 + p.spinTurn * 0.25 : 2;
          else bonus = sp ? -14 : 20 + p.paceDeath * 0.3;
          return p.bowlingOvr + bonus + rem * 4;
        };
        return sc(b) - sc(a);
      });
      const pick = list[0];
      suggestedOvers[String(ov)] = pick.id;
      counts.set(pick.id, (counts.get(pick.id) ?? 0) + 1);
      prevId = pick.id;
    }
  }

  const bestBatSub = [...subs].sort((a, b) => b.battingOvr - a.battingOvr)[0] || null;
  const bestBowlSub = [...subs].sort((a, b) => b.bowlingOvr - a.bowlingOvr)[0] || null;

  const nextTactics: TeamTacticsConfig = {
    ...current,
    powerplayBat: phaseTempos.pp,
    middleBat: phaseTempos.mid,
    deathBat: phaseTempos.death,
    powerplayBowl: 'WICKET_HUNT',
    middleBowl: 'SPIN_CHOKE',
    deathBowl: 'YORKER_DEATH',
    fieldSetting: 'OFFSIDE_TRAP',
    bowlingLine: 'FOURTH_STUMP_OFFSIDE',
    powerplayField: 'ATTACKING_SLIPS',
    middleField: 'OFFSIDE_TRAP',
    deathField: 'DEATH_SPREAD',
    powerplayLine: 'FOURTH_STUMP_OFFSIDE',
    middleLine: 'FOURTH_STUMP_OFFSIDE',
    deathLine: 'WIDE_YORKERS',
    paceField: 'FOLLOW_PHASE',
    paceLine: 'FOLLOW_PHASE',
    spinField: 'SPIN_IN_OUT',
    spinLine: 'STUMP_TO_STUMP',
    batterPlans,
    bowlerPlans,
    overBowlerPlan: suggestedOvers,
    activePresetSlot: null,
  };

  return {
    nextTactics,
    batRecs,
    bowlRecs,
    suggestedOvers,
    bestBatSub,
    bestBowlSub,
    pitchUsed,
  };
}

export async function applyRecommendedTeamTactics(
  teamId: string,
  pitchOverride?: PitchType
): Promise<{
  team: TeamWithFullRoster;
  summaryLines: string[];
}> {
  const teamRaw = await prisma.franchiseTeam.findUniqueOrThrow({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  const team = { ...teamRaw, roster: hydrateRosterWithBoosts(teamRaw.roster) };
  const built = buildRecommendedTeamTacticsConfig(team, pitchOverride);
  await updateTeamTactics(team.id, built.nextTactics);

  return {
    team,
    summaryLines: [
      `🗺️ **Phase Fields & Lines:** PP \`2-Slip Cordon + 4th Stump\`, Mid \`Spin Trap (Spin) / Offside Trap (Pace)\`, Death \`Death Wall + Wide Yorkers\``,
      `🏏 **Batting Tempos (${built.pitchUsed}):** PP \`${built.nextTactics.powerplayBat}\`, Mid \`${built.nextTactics.middleBat}\`, Death \`${built.nextTactics.deathBat}\``,
      `🧍 **Batter Plans Applied:** **${Object.keys(built.nextTactics.batterPlans).length}** players matched to natural roles`,
      `🎯 **Bowler & Over Plan Applied:** **${Object.keys(built.nextTactics.bowlerPlans).length}** bowlers + **${Object.keys(built.suggestedOvers).length}/20** smart overs`,
      `💾 *Your 3 Saved Preset Slots were NOT touched.*`,
    ],
  };
}

export function buildSquadAnalyzerPayload(
  team: TeamWithFullRoster,
  opts?: { pitch?: PitchType; canApply?: boolean; notice?: string }
): {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
} {
  const t = parseTeamTactics(team.tacticsJson);
  const { xi, subs, capId } = resolveTeamXiAndSubs(team);
  const built = buildRecommendedTeamTacticsConfig(team, opts?.pitch);
  const captain = xi.find((p) => p.id === capId) || xi[0] || null;

  // 1. Audit current mistakes in simple beginner wording
  const mistakes: string[] = [];

  if (captain) {
    const bestLeader = [...xi].sort((a, b) => b.temperament - a.temperament)[0];
    if (bestLeader && bestLeader.id !== captain.id && bestLeader.temperament >= captain.temperament + 8) {
      mistakes.push(
        `• **Weak Captain Aura:** **${captain.name}** has **TMP ${captain.temperament}**. Setting **${bestLeader.name} (TMP ${bestLeader.temperament})** as Captain gives your whole team extra composure!`
      );
    }
  }

  const ppEval = evaluateFieldAndLineTactics(t.powerplayField, t.powerplayLine, true, false);
  if (ppEval.ppPenaltyApplied) {
    mistakes.push(
      `• **Powerplay Field Rule Penalty:** You set \`${FIELD_PRESET_MAP[t.powerplayField].shortTag}\` for PP (Overs 1–6), which puts too many boundary riders out. Engine penalizes you (+2% opponent boundaries)! Use **2-Slip Cordon**.`
    );
  } else if (!ppEval.hasSynergy) {
    mistakes.push(
      `• **Missing PP Synergy Bonus:** Pair **2-Slip Cordon + 4th Stump** to unlock **+6% Wickets & -4% Boundaries/Sixes** in Overs 1–6.`
    );
  }

  const midEval = evaluateFieldAndLineTactics(t.middleField, t.middleLine, false, true);
  if (!midEval.hasSynergy) {
    mistakes.push(
      `• **Missing Middle Synergy Bonus:** Pair **Spin In-Out Trap + Stump-to-Stump** to unlock **+6% Wickets & -4% Boundaries** in Overs 7–15.`
    );
  }

  const deathEval = evaluateFieldAndLineTactics(t.deathField, t.deathLine, false, false);
  if (!deathEval.hasSynergy) {
    mistakes.push(
      `• **Missing Death Synergy Bonus:** Pair **Death Boundary Wall + Wide Yorkers** in Overs 16–20 for **+6% Wickets & lower sixes**.`
    );
  }

  if (built.pitchUsed === 'FLAT_HIGHWAY' && (t.powerplayBat === 'ANCHOR' || t.middleBat === 'ANCHOR')) {
    mistakes.push(
      `• **Too Defensive on Flat Highway:** Home pitch favors high scoring — switch PP/Middle batting from \`ANCHOR\` to \`BALANCED\` or \`AGGRESSIVE\`.`
    );
  }

  const fatiguedXi = team.roster.filter(
    (r) => xi.some((x) => x.id === r.playerId) && r.fatigueLoad >= 55
  );
  if (fatiguedXi.length > 0) {
    const names = fatiguedXi
      .slice(0, 3)
      .map((r) => `${r.player.name} (${r.fatigueLoad}%)`)
      .join(', ');
    mistakes.push(
      `• **High Fatigue in Playing XI:** ${names}${fatiguedXi.length > 3 ? ` +${fatiguedXi.length - 3} more` : ''} carry a **-1/-2 OVR match penalty**! Send them to \`/medical\` (5h full reset) or rotate fresh bench options.`
    );
  }

  // Check overBowlerPlan mistakes
  const overCounts = new Map<string, number>();
  let consecutiveErr: string | null = null;
  let deathSpinOv = 0;
  const playerMap = new Map(team.roster.map((r) => [r.playerId, r.player]));
  for (let ov = 1; ov <= 20; ov++) {
    const pid = t.overBowlerPlan[String(ov)];
    if (!pid) continue;
    overCounts.set(pid, (overCounts.get(pid) ?? 0) + 1);
    const p = playerMap.get(pid);
    if (ov >= 16 && p?.bowlingCategory === 'SPIN') deathSpinOv++;
    if (ov > 1 && t.overBowlerPlan[String(ov - 1)] === pid && !consecutiveErr) {
      consecutiveErr = `Ov ${ov - 1}-${ov} (${p?.name || 'Bowler'})`;
    }
  }
  if (consecutiveErr) {
    mistakes.push(`• **Back-to-Back Over Set:** ${consecutiveErr} cannot bowl twice in a row (engine will replace it).`);
  }
  if (deathSpinOv > 0) {
    mistakes.push(`• **Spinner at Death (${deathSpinOv} ov):** Spinners take a penalty in Overs 16–20 — give death overs to fast bowlers.`);
  }
  if (Object.keys(t.overBowlerPlan).length >= 12) {
    const eliteUnused = xi.find((p) => p.bowlingOvr >= 78 && (overCounts.get(p.id) ?? 0) === 0);
    if (eliteUnused) {
      mistakes.push(`• **Star Bowler Unassigned:** **${eliteUnused.name} (BWL ${eliteUnused.bowlingOvr})** has 0 locked overs while 12+ overs are scheduled!`);
    }
  }

  const xiBatCount = Object.keys(t.batterPlans).length;
  const xiBowlCount = Object.keys(t.bowlerPlans).length;
  if (xiBatCount === 0 && xiBowlCount === 0) {
    mistakes.push(`• **No Custom Player Instructions Set Yet:** Everyone is using generic phase settings. Setting roles boosts matchups cleanly!`);
  }

  // Check Impact Plan & Toss XI Flip setup
  for (const [label, plan] of [
    ['Bat 1st', t.impactBatFirstPlan],
    ['Bowl 1st', t.impactBowlFirstPlan],
  ] as const) {
    if ((plan.tossSwapInPlayerId && !plan.tossSwapOutPlayerId) || (!plan.tossSwapInPlayerId && plan.tossSwapOutPlayerId)) {
      mistakes.push(
        `• **${label} Free Toss XI Flip Incomplete:** Pick both the **Starter IN** and **XI Player to Bench** inside \`🔄 Impact Plans\` → **🪙 Toss XI Flip**.`
      );
    }
    if (plan.enabled && plan.triggerMode === 'INNINGS_1_OVER' && plan.triggerOver <= 1) {
      mistakes.push(
        `• **${label} Uses Impact Sub at Ball 1:** Move that starter change to **🪙 Toss XI Flip** (FREE at Toss!) so you still keep your **1 Match Impact Sub** for the 2nd innings!`
      );
    }
    if (plan.enabled && plan.subInPlayerId) {
      const subP = playerMap.get(plan.subInPlayerId);
      if (subP && subP.battingOvr >= 70 && !plan.targetBatPos) {
        mistakes.push(
          `• **${label} Impact Bat Slot is Auto:** You picked **${subP.name}** as sub, so set a exact **🔢 Bat Slot (#1–#11)** in \`IMPACT\` tab if you want a fixed number.`
        );
      }
    }
  }

  if (mistakes.length === 0) {
    mistakes.push('✅ **Looking Sharp!** No obvious tactical bugs found — fine-tune individual players below.');
  }

  // 2. Concise Batters & Bowlers Natural Game guide
  const xiIdSet = new Set(xi.map((p) => p.id));
  const batGuideLines = built.batRecs
    .slice(0, 9)
    .map((r) => {
      const tag = xiIdSet.has(r.player.id) ? '' : ' *(🔄 Sub)*';
      return `• **${r.player.name}**${tag} — *${r.naturalStyle}* → \`${tempoFriendlyLabel(r.tempo)} + ${intentFriendlyLabel(r.intent)}\``;
    })
    .join('\n');

  const bowlGuideLines = built.bowlRecs
    .slice(0, 7)
    .map((r) => {
      const tag = xiIdSet.has(r.player.id) ? '' : ' *(🔄 Sub)*';
      const icon = r.player.bowlingCategory === 'SPIN' ? '🌀' : '⚡';
      return `• ${icon} **${r.player.name}**${tag} — *${r.naturalRole}* (**${r.bestPhase}**) → \`${FIELD_PRESET_MAP[r.fieldSetting].shortTag} + ${BOWLING_LINE_MAP[r.bowlingLine].shortTag}\` (\`${bowlPlanFriendlyLabel(r.bowlPlan)}\`)`;
    })
    .join('\n');

  const impactAdviceLines: string[] = [];
  if (built.bestBatSub) {
    const rec = recommendBatterInstruction(built.bestBatSub);
    const idealSlot =
      built.bestBatSub.battingOrderHint === 'OPENER'
        ? '#1–#2'
        : built.bestBatSub.battingOrderHint === 'TOP_ORDER'
        ? '#3'
        : built.bestBatSub.battingOrderHint === 'FINISHER'
        ? '#6–#7'
        : '#4–#5';
    impactAdviceLines.push(
      `🏏 **Best Impact Batter:** **${built.bestBatSub.name}** (BAT ${built.bestBatSub.battingOvr}) → Use in *Chase (2nd Inn Start)* or *At 3+ Wkts* at **Slot ${idealSlot}** (\`${tempoFriendlyLabel(rec.tempo)}\`).`
    );
  }
  if (built.bestBowlSub && built.bestBowlSub.bowlingOvr >= 60) {
    const rec = recommendBowlerInstruction(built.bestBowlSub);
    impactAdviceLines.push(
      `🎯 **Best Impact Bowler:** **${built.bestBowlSub.name}** (BWL ${built.bestBowlSub.bowlingOvr}) → Assign overs in **📅 Overs 1–20** (${rec.bestPhase} overs) & use \`${FIELD_PRESET_MAP[rec.fieldSetting].shortTag} + ${BOWLING_LINE_MAP[rec.bowlingLine].shortTag}\`.`
    );
  }

  const pitchLabel = PITCH_DESCRIPTIONS[built.pitchUsed]?.label || built.pitchUsed;

  const embed = new EmbedBuilder()
    .setColor(team.colorHex as `#${string}`)
    .setTitle(`🧠 Squad Tactics Analyzer — ${team.emoji} ${team.name}`)
    .setDescription(
      (opts?.notice ? `${opts.notice}\n\n` : '') +
        `Easy guide to your players' **natural strengths**, **exact instructions**, and **bugs to fix** (*Pitch: ${pitchLabel}*).`
    )
    .addFields(
      {
        name: '⚠️ Mistakes / Quick Fixes Found',
        value: mistakes.slice(0, 6).join('\n').slice(0, 1020),
      },
      {
        name: '🏏 Batters — Natural Game & Best Instruction',
        value: (batGuideLines || '*No batters available.*').slice(0, 1020),
      },
      {
        name: '🎯 Bowlers — Best Phase, Field & Line',
        value: (bowlGuideLines || '*No bowlers available.*').slice(0, 1020),
      },
      {
        name: '🔄 Impact Player & Saved Pre-Plans Tip',
        value: (
          impactAdviceLines.join('\n') ||
          'Add 5 specialists to your Impact Bench in `/lineup builder` → Impact Subs tab.'
        ).slice(0, 1020),
      }
    )
    .setFooter({ text: 'Use /tactics (or click Apply Smart Plans below) to auto-configure everything in 1 click!' });

  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (opts?.canApply) {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`anabtn:apply_squad:${team.id}:${built.pitchUsed}`)
          .setLabel('⚡ Auto-Apply Smart Player Plans')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`anabtn:open_tactics:${team.id}`)
          .setLabel('🧠 Open /tactics Board')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`anabtn:latest_match:${team.id}`)
          .setLabel('🔬 Analyze Last Match')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`anabtn:open_medical:${team.id}`)
          .setLabel('🏥 Medical Room')
          .setStyle(ButtonStyle.Secondary)
      )
    );
  }

  return { embeds: [embed], components };
}

interface SideDebrief {
  code: string;
  emoji: string;
  isWinner: boolean;
  runs: number;
  wickets: number;
  oversDisplay: string;
  mistakes: string[];
  tacticsUsedBuffs: string[];
  fixes: string[];
}

function buildSideDebrief(opts: {
  record: CachedMatchAnalysisRecord;
  side: 'HOME' | 'AWAY';
  teamRoster?: TeamWithFullRoster | null;
}): SideDebrief {
  const { record, side, teamRoster } = opts;
  const teamId = side === 'HOME' ? record.homeTeamId : record.awayTeamId;
  const code = side === 'HOME' ? record.homeCode : record.awayCode;
  const emoji = side === 'HOME' ? record.homeEmoji : record.awayEmoji;
  const isWinner = record.winnerTeamId === teamId;
  const batInn = record.innings1.battingTeamId === teamId ? record.innings1 : record.innings2;
  const bowlInn = record.innings1.bowlingTeamId === teamId ? record.innings1 : record.innings2;
  const meta = side === 'HOME' ? record.tacticalMeta?.home : record.tacticalMeta?.away;

  const rosterById = new Map((teamRoster?.roster || []).map((r) => [r.playerId, r.player]));
  const rosterByName = new Map((teamRoster?.roster || []).map((r) => [r.player.name, r.player]));
  const resolvedXiIds = teamRoster ? resolveTeamXiAndSubs(teamRoster).xi.map((p) => p.id) : [];

  const mistakes: string[] = [];
  const buffs: string[] = [];
  const fixes: string[] = [];

  // 1. Evaluate bowling overs, synergies & PP violations directly from scorecard overs
  const synergyCounts = new Map<string, number>();
  let ppViolations = 0;
  let deathSpinRuns = 0;
  let deathSpinOvers = 0;
  let totalBowlingOvers = 0;

  for (const ov of bowlInn.overSummaries) {
    totalBowlingOvers++;
    const p = (ov.bowlerId && rosterById.get(ov.bowlerId)) || rosterByName.get(ov.bowlerName);
    const isSpin = p ? p.bowlingCategory === 'SPIN' : false;
    const ev = evaluateFieldAndLineTactics(ov.fieldPresetUsed, ov.bowlingLineUsed, ov.isPowerplay, isSpin);
    if (ev.ppPenaltyApplied) ppViolations++;
    if (ev.hasSynergy && !ev.ppPenaltyApplied && ev.synergyNote) {
      synergyCounts.set(ev.synergyNote, (synergyCounts.get(ev.synergyNote) ?? 0) + 1);
    }
    if (!ov.isPowerplay && ov.over >= 16 && isSpin) {
      deathSpinOvers++;
      deathSpinRuns += ov.runsInOver;
    }
  }

  if (ppViolations > 0) {
    mistakes.push(
      `• **Powerplay Ring Penalty (${ppViolations} ov):** Put an outer-ring preset in Overs 1–6 — engine penalized **+2% extra opponent boundaries**. Switch PP Field to \`2-Slip Cordon\`.`
    );
    fixes.push(`Set **PP Field** → \`2-Slip Cordon\` + \`4th Stump\``);
  }

  if (deathSpinOvers > 0 && deathSpinRuns / deathSpinOvers >= 10) {
    mistakes.push(
      `• **Spinners Bowled at Death (${deathSpinOvers} ov, ${deathSpinRuns} runs):** Spin takes a death-over penalty vs power hitters.`
    );
    fixes.push(`Lock fast bowlers into **Overs 16–20** in \`/tactics → Overs 1-20\``);
  }

  // 2. Bowler usage check (unused star bowler while weak bowler leaked)
  const leakyBowlers = bowlInn.bowlingCard
    .filter((bw) => bw.balls >= 6 && bw.runsConceded / (bw.balls / 6) >= 11.0)
    .sort((a, b) => b.runsConceded - a.runsConceded);
  const expensiveBowler = leakyBowlers[0];

  if (teamRoster && resolvedXiIds.length >= 11) {
    const bowledById = new Map(bowlInn.bowlingCard.map((bw) => [bw.playerId, bw.balls]));
    const underbowledAce = resolvedXiIds
      .map((id) => rosterById.get(id))
      .filter((p): p is CricketPlayer => Boolean(p && p.bowlingOvr >= 77))
      .find((p) => (bowledById.get(p.id) ?? 0) <= 12 && totalBowlingOvers >= 18);
    if (underbowledAce && (bowledById.get(underbowledAce.id) ?? 0) < 24 && expensiveBowler && expensiveBowler.playerId !== underbowledAce.id) {
      const econ = (expensiveBowler.runsConceded / (expensiveBowler.balls / 6)).toFixed(1);
      const ovUsed = ((bowledById.get(underbowledAce.id) ?? 0) / 6).toFixed(0);
      mistakes.push(
        `• **Top Bowler Under-Used:** **${underbowledAce.name} (BWL ${underbowledAce.bowlingOvr})** only bowled **${ovUsed} ov**, while **${expensiveBowler.name}** conceded **${econ} RPO**!`
      );
      fixes.push(`Lock **${underbowledAce.name}**'s full 4 overs in **Overs 1-20**`);
    }
  } else if (expensiveBowler && bowlInn.overSummaries.length >= 16) {
    const econ = (expensiveBowler.runsConceded / (expensiveBowler.balls / 6)).toFixed(1);
    mistakes.push(
      `• **Heavy Over Leak:** **${expensiveBowler.name}** went at **${econ} RPO** (${expensiveBowler.wickets}/${expensiveBowler.runsConceded}).`
    );
  }

  // 3. Batting tempo & collapse check
  const ppOversList = batInn.overSummaries.filter((o) => o.over <= 6);
  const ppRuns = ppOversList.reduce((s, o) => s + o.runsInOver, 0);
  const ppWkts = ppOversList.reduce((s, o) => s + o.wicketsInOver, 0);
  const slowAnchors = batInn.battingCard.filter((b) => b.balls >= 15 && (b.runs / b.balls) * 100 < 110);

  if (ppOversList.length === 6 && ppRuns <= 40 && ppWkts <= 1) {
    mistakes.push(
      `• **Too Slow in Powerplay:** Scored only **${ppRuns}/${ppWkts}** in Overs 1–6 with wickets intact.`
    );
    fixes.push(`Set PP Batting Tempo → \`AGGRESSIVE\` (especially on Flat pitches)`);
  } else if (ppWkts >= 3 && meta?.powerplayBat === 'ULTRA_AGGRESSIVE') {
    mistakes.push(`• **Over-Attacked Early:** Lost **${ppWkts} wickets** in PP under \`ULTRA_AGGRESSIVE\` tempo.`);
    fixes.push(`Lower PP Tempo to \`AGGRESSIVE\` or give an opener \`Anchor\` instruction`);
  }

  if (slowAnchors.length > 0 && record.pitchType === 'FLAT_HIGHWAY') {
    const s = slowAnchors[0];
    mistakes.push(
      `• **Slow Knock on Flat Pitch:** **${s.name}** scored **${s.runs}(${s.balls})** (**SR ${Math.round((s.runs / s.balls) * 100)}**).`
    );
    fixes.push(`Switch **${s.name}** tempo to \`Attacking\` / \`Target Spin\``);
  }

  // 4. Impact Sub audit
  const usedBatSub = batInn.impactSubUsed || batInn.battingCard.some((b) => b.isImpactSub);
  const usedBowlSub = bowlInn.impactSubUsed || bowlInn.bowlingCard.some((bw) => bw.isImpactSub);
  if (!usedBatSub && !usedBowlSub) {
    mistakes.push(`• **Impact Sub Unused:** Played effectively **11 vs 12** — never brought in an Impact Sub!`);
    fixes.push(`Configure **Bat-First & Bowl-First Plans** in \`/tactics → Impact Sub\``);
  } else {
    const batSubRow = batInn.battingCard.find((b) => b.isImpactSub);
    const batSubPos = batInn.battingCard.findIndex((b) => b.isImpactSub) + 1;
    if (batSubRow && batSubPos >= 8 && batSubRow.balls <= 5 && batInn.wickets >= 5) {
      mistakes.push(
        `• **Impact Batter Entered Late (#${batSubPos}):** **${batSubRow.name}** only got **${batSubRow.balls} ball(s)**.`
      );
      fixes.push(`Set **🔢 Bat Slot (#4–#6)** for **${batSubRow.name}** in Impact Plans`);
    }
  }

  // 5. Captain Aura check
  if (meta && teamRoster) {
    const { xi } = resolveTeamXiAndSubs(teamRoster);
    const bestLeader = [...xi].sort((a, b) => b.temperament - a.temperament)[0];
    if (bestLeader && meta.captainTemperament < 76 && bestLeader.temperament >= meta.captainTemperament + 8) {
      mistakes.push(
        `• **Captain Aura Gap:** Captain (${meta.captainName || 'Current'}) had \`TMP ${meta.captainTemperament}\` vs **${bestLeader.name}** (\`TMP ${bestLeader.temperament}\`).`
      );
      fixes.push(`Run \`/lineup captain player:${bestLeader.name}\` for higher team composure`);
    }
  }

  // 6. Buffs & Tactics Used (both own & opponent perspective)
  const sortedSynergies = [...synergyCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  for (const [note, count] of sortedSynergies) {
    buffs.push(`• **${note}** *(${count} ov active)*`);
  }
  if (meta) {
    if (meta.captainTemperament >= 84) {
      buffs.push(`• **Captain Aura Boost:** **${meta.captainName || code}** (\`TMP ${meta.captainTemperament}\`) gave **+${((meta.captainTemperament - 75) * 0.16).toFixed(1)}** team skill aura.`);
    }
    if (meta.presetName) {
      buffs.push(`• **Preset Used:** \`${meta.presetName}\` (${meta.batterPlansCount} bat / ${meta.bowlerPlansCount} bwl plans)`);
    }
  }
  const impSummary = batInn.impactSubUsed || bowlInn.impactSubUsed;
  if (impSummary) {
    const impBat = batInn.battingCard.find((b) => b.isImpactSub);
    const impBowl = bowlInn.bowlingCard.find((bw) => bw.isImpactSub);
    const perfBits = [
      impBat && impBat.balls > 0 ? `${impBat.runs}(${impBat.balls})` : null,
      impBowl && impBowl.balls > 0 ? `${impBowl.wickets}/${impBowl.runsConceded}` : null,
    ].filter(Boolean);
    buffs.push(`• **Impact Sub Impact:** ${impSummary}${perfBits.length ? ` → **${perfBits.join(' & ')}**` : ''}`);
  }
  if (buffs.length === 0) {
    buffs.push(`• **Standard Phase Setup:** Used default field/line plans with minimal custom synergies.`);
  }

  if (mistakes.length === 0) {
    mistakes.push(`✅ **Clean Execution!** Few tactical errors — match swung on key moments/player matchups.`);
  }
  if (fixes.length === 0) {
    fixes.push(`Keep locking **Field + Line Synergies** and run \`/analyzer squad\` to fine-tune individual player roles.`);
  }

  return {
    code,
    emoji,
    isWinner,
    runs: batInn.runs,
    wickets: batInn.wickets,
    oversDisplay: batInn.oversDisplay,
    mistakes,
    tacticsUsedBuffs: buffs,
    fixes,
  };
}

export async function analyzeCompletedMatch(opts: {
  seasonId: string;
  matchNumber?: number;
  cacheId?: string;
  userTeamId?: string | null;
  targetTeamCode?: string | null;
}): Promise<{ success: boolean; message?: string; embeds?: EmbedBuilder[]; components?: ActionRowBuilder<ButtonBuilder>[] }> {
  let record: CachedMatchAnalysisRecord | undefined;

  if (opts.cacheId) {
    record = getCachedMatchAnalysisRecord(opts.cacheId);
  }

  if (!record && opts.matchNumber) {
    const fix = await prisma.matchFixture.findUnique({
      where: { seasonId_matchNumber: { seasonId: opts.seasonId, matchNumber: opts.matchNumber } },
      include: { homeTeam: true, awayTeam: true },
    });
    if (!fix || fix.status !== 'COMPLETED' || !fix.scorecardJson) {
      return { success: false, message: `❌ No completed scorecard found for Match #${opts.matchNumber}.` };
    }
    const sc = JSON.parse(fix.scorecardJson) as {
      innings1: InningsResult;
      innings2: InningsResult;
      tacticalMeta?: { home: MatchTeamTacticalMeta; away: MatchTeamTacticalMeta } | null;
    };
    record = {
      cacheId: `fix_${fix.matchNumber}`,
      seasonId: opts.seasonId,
      matchLabel: `Match #${fix.matchNumber}`,
      venue: fix.venue,
      playedAtMs: fix.playedAt?.getTime() || Date.now(),
      pitchType: (fix.pitchType || 'BALANCED') as PitchType,
      weatherLabel: fix.weather || 'CLEAR',
      dewActive: Boolean(fix.dewActive),
      tossWinnerId: fix.tossWinnerId || fix.homeTeamId,
      tossDecision: (fix.tossDecision as 'BAT' | 'BOWL') || 'BAT',
      winnerTeamId: fix.winnerTeamId || fix.homeTeamId,
      winnerTeamCode: fix.winnerTeamId === fix.awayTeamId ? fix.awayTeam.code : fix.homeTeam.code,
      winMargin: fix.winMargin || 'completed',
      potmPlayerName: 'MVP',
      potmSummary: '',
      homeTeamId: fix.homeTeamId,
      homeCode: fix.homeTeam.code,
      homeName: fix.homeTeam.name,
      homeEmoji: fix.homeTeam.emoji,
      homeColorHex: fix.homeTeam.colorHex,
      awayTeamId: fix.awayTeamId,
      awayCode: fix.awayTeam.code,
      awayName: fix.awayTeam.name,
      awayEmoji: fix.awayTeam.emoji,
      awayColorHex: fix.awayTeam.colorHex,
      innings1: sc.innings1,
      innings2: sc.innings2,
      tacticalMeta: sc.tacticalMeta || null,
    };
  }

  // Fallback: latest match for targetTeamCode / userTeamId (comparing cached friendly vs latest DB fixture)
  if (!record) {
    let focusTeamId = opts.userTeamId || null;
    if (opts.targetTeamCode) {
      const ft = await prisma.franchiseTeam.findUnique({
        where: { seasonId_code: { seasonId: opts.seasonId, code: opts.targetTeamCode.toUpperCase() } },
        select: { id: true },
      });
      if (ft) focusTeamId = ft.id;
    }

    const latestFix = await prisma.matchFixture.findFirst({
      where: {
        seasonId: opts.seasonId,
        status: 'COMPLETED',
        ...(focusTeamId ? { OR: [{ homeTeamId: focusTeamId }, { awayTeamId: focusTeamId }] } : {}),
      },
      include: { homeTeam: true, awayTeam: true },
      orderBy: [{ playedAt: 'desc' }, { matchNumber: 'desc' }],
    });

    const cachedId = focusTeamId ? getBoundedMapEntry(latestMatchIdByTeamKey, `${opts.seasonId}:${focusTeamId}`) : undefined;
    const cachedRec = cachedId ? getCachedMatchAnalysisRecord(cachedId) : undefined;

    const dbTime = latestFix?.playedAt?.getTime() ?? 0;
    const cacheTime = cachedRec?.playedAtMs ?? 0;

    if (cachedRec && cacheTime >= dbTime) {
      record = cachedRec;
    } else if (latestFix && latestFix.scorecardJson) {
      return analyzeCompletedMatch({
        seasonId: opts.seasonId,
        matchNumber: latestFix.matchNumber,
        userTeamId: opts.userTeamId,
        targetTeamCode: opts.targetTeamCode,
      });
    } else if (!focusTeamId && recentMatchCacheById.size > 0) {
      const allCached = [...recentMatchCacheById.values()].filter((r) => r.seasonId === opts.seasonId);
      record = allCached[allCached.length - 1];
    }
  }

  if (!record) {
    return {
      success: false,
      message: '❌ No completed match or recent friendly found yet! Play a `/match friendly` or official fixture first, or specify `/analyzer match number:<match#>`.',
    };
  }

  const [homeRaw, awayRaw] = await Promise.all([
    prisma.franchiseTeam.findUnique({ where: { id: record.homeTeamId }, include: { roster: { include: { player: true } } } }),
    prisma.franchiseTeam.findUnique({ where: { id: record.awayTeamId }, include: { roster: { include: { player: true } } } }),
  ]);
  const homeFull = homeRaw ? { ...homeRaw, roster: hydrateRosterWithBoosts(homeRaw.roster) } : null;
  const awayFull = awayRaw ? { ...awayRaw, roster: hydrateRosterWithBoosts(awayRaw.roster) } : null;

  const homeDebrief = buildSideDebrief({ record, side: 'HOME', teamRoster: homeFull });
  const awayDebrief = buildSideDebrief({ record, side: 'AWAY', teamRoster: awayFull });

  // Focus on caller's side (or loser's side by default if neutral viewer so "Your Mistakes" vs "Opponent Buffs" is crystal clear)
  let focusSide: 'HOME' | 'AWAY' = 'HOME';
  if (opts.targetTeamCode) {
    if (opts.targetTeamCode.toUpperCase() === record.awayCode) focusSide = 'AWAY';
  } else if (opts.userTeamId === record.awayTeamId) {
    focusSide = 'AWAY';
  } else if (opts.userTeamId !== record.homeTeamId && record.winnerTeamId === record.homeTeamId) {
    focusSide = 'AWAY';
  }

  const you = focusSide === 'HOME' ? homeDebrief : awayDebrief;
  const opp = focusSide === 'HOME' ? awayDebrief : homeDebrief;
  const youTeamFull = focusSide === 'HOME' ? homeFull : awayFull;

  const allOvers = [
    ...record.innings1.overSummaries.map((o) => ({ team: record.innings1.battingTeamCode, o })),
    ...record.innings2.overSummaries.map((o) => ({ team: record.innings2.battingTeamCode, o })),
  ];
  const biggestOver = [...allOvers].sort((a, b) => b.o.runsInOver - a.o.runsInOver)[0];
  const pitchInfo = PITCH_DESCRIPTIONS[record.pitchType]?.label || record.pitchType;

  const embed = new EmbedBuilder()
    .setColor((youTeamFull?.colorHex || '#3b82f6') as `#${string}`)
    .setTitle(`🔬 Match Analyzer (${you.code} Perspective) — ${record.matchLabel}`)
    .setDescription(
      `**${homeDebrief.emoji} ${homeDebrief.code}** \`${homeDebrief.runs}/${homeDebrief.wickets} (${homeDebrief.oversDisplay})\` vs **${awayDebrief.emoji} ${awayDebrief.code}** \`${awayDebrief.runs}/${awayDebrief.wickets} (${awayDebrief.oversDisplay})\`\n` +
        `🏆 **Result:** **${record.winnerTeamCode}** ${record.winMargin} • 🏟️ **Pitch:** \`${pitchInfo}\`${record.dewActive ? ' • 💧 Dew Active' : ''}` +
        (biggestOver ? `\n💥 **Swing Over:** ${biggestOver.team} Over ${biggestOver.o.over} (**${biggestOver.o.runsInOver} runs** vs ${biggestOver.o.bowlerName})` : '')
    )
    .addFields(
      {
        name: `❌ Mistakes ${you.code} Made`,
        value: you.mistakes.slice(0, 5).join('\n').slice(0, 1020),
      },
      {
        name: `🛡️ What ${opp.code} Did & Buffs They Gained`,
        value: opp.tacticsUsedBuffs.slice(0, 5).join('\n').slice(0, 1020),
      },
      {
        name: `✅ What ${you.code} Should Fix Next Match`,
        value: you.fixes.slice(0, 5).map((f) => `• ${f}`).join('\n').slice(0, 1020),
      },
      {
        name: `📌 Quick Look: ${you.code} Active Buffs vs ${opp.code} Slip-Ups`,
        value:
          `**${you.code} Buffs:** ${you.tacticsUsedBuffs[0]?.replace(/^•\s*/, '') || 'Standard'}\n` +
          `**${opp.code} Errors:** ${opp.mistakes[0]?.replace(/^•\s*/, '') || 'Clean execution'}`.slice(0, 1020),
      }
    )
    .setFooter({ text: 'Tip: Run "/analyzer squad" or open "/tactics" for exact per-player instructions!' });

  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (youTeamFull) {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`anabtn:view_squad:${youTeamFull.id}`)
          .setLabel(`🧠 ${you.code} Squad Analyzer`)
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`anabtn:flip_side:${record.cacheId}:${opp.code}`)
          .setLabel(`🔄 View From ${opp.code} Side`)
          .setStyle(ButtonStyle.Secondary)
      )
    );
  }

  return { success: true, embeds: [embed], components };
}
