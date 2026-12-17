import type { PitchType } from '../config/teams.js';

export type MatchWeather =
  | 'CLEAR_NIGHT'
  | 'SUNNY_DRY'
  | 'OVERCAST_SWING'
  | 'HUMID_DEW'
  | 'BREEZY'
  | 'LIGHT_DRIZZLE';

export type UmpirePersonality = 'LENIENT' | 'BALANCED' | 'STRICT';

/**
 * Hard <=20% External Variance Budget (modeled after BTFW varianceBudget.ts):
 * >=80% of match outcomes come from 0-100 player attributes, XI selection, batting order,
 * captaincy, keeping, and phase tactics. The remaining <=20% is split across:
 * - Pitch Surface: <= 4.5%
 * - Weather & Night Dew: <= 3.5%
 * - Recent Form & Underdog Hunger (Anti-Snowball): <= 2.5%
 * - Home Venue Crowd Aura: <= 2.0%
 * - Umpire Personality & Controlled Match Variance: <= 7.5%
 */
export const CRICKET_VARIANCE_BUDGET_PCT = 20;

export function rollMatchWeather(pitchType: PitchType): {
  weather: MatchWeather;
  dewActive: boolean;
  label: string;
} {
  const r = Math.random();
  let weather: MatchWeather;
  if (r < 0.30) weather = 'CLEAR_NIGHT';
  else if (r < 0.52) weather = 'HUMID_DEW';
  else if (r < 0.70) weather = 'SUNNY_DRY';
  else if (r < 0.84) weather = 'OVERCAST_SWING';
  else if (r < 0.94) weather = 'BREEZY';
  else weather = 'LIGHT_DRIZZLE';

  if (pitchType === 'SPIN_TURNER' && weather === 'OVERCAST_SWING' && Math.random() < 0.5) {
    weather = 'SUNNY_DRY';
  }

  const dewActive = weather === 'HUMID_DEW' || (weather === 'CLEAR_NIGHT' && Math.random() < 0.35);
  const labels: Record<MatchWeather, string> = {
    CLEAR_NIGHT: '🌙 Clear Night',
    SUNNY_DRY: '☀️ Warm & Dry',
    OVERCAST_SWING: '⛅ Overcast Seam Conditions',
    HUMID_DEW: '💧 Humid Night (Heavy Dew)',
    BREEZY: '💨 Gusty Stadium Winds',
    LIGHT_DRIZZLE: '🌦️ Passing Drizzle (Slick Outfield)',
  };

  return { weather, dewActive, label: labels[weather] };
}

export function rollUmpirePersonality(): {
  label: UmpirePersonality;
  lbwMult: number;
  wideMult: number;
} {
  const r = Math.random();
  if (r < 0.25) return { label: 'LENIENT', lbwMult: 0.88, wideMult: 0.92 };
  if (r < 0.78) return { label: 'BALANCED', lbwMult: 1.0, wideMult: 1.0 };
  return { label: 'STRICT', lbwMult: 1.12, wideMult: 1.08 };
}

export function computeFormAndHungerShift(formJson: string | null | undefined): {
  skillShift: number;
  tag: string;
} {
  let arr: string[] = [];
  try {
    const parsed = formJson ? JSON.parse(formJson) : [];
    if (Array.isArray(parsed)) arr = parsed;
  } catch {
    arr = [];
  }
  if (arr.length === 0) return { skillShift: 0, tag: 'Neutral' };

  const recent = arr.slice(-5);
  const wins = recent.filter((x) => x === 'W').length;
  const winRate = wins / recent.length;

  // Anti-snowball rhythm (BTFW realismModifiers pattern):
  // Slumping teams get subtle Survival Hunger (+1.2), hot streaks carry mild Complacency Risk (-0.8)
  if (winRate <= 0.2) return { skillShift: 1.2, tag: 'Survival Hunger' };
  if (winRate >= 0.8 && recent.length >= 4) return { skillShift: -0.8, tag: 'Complacency Risk' };
  if (winRate >= 0.6) return { skillShift: 0.7, tag: 'Sharp Rhythm' };
  return { skillShift: 0.3, tag: 'Steady Form' };
}

export function computeUnderdogShift(homeAvgOvr: number, awayAvgOvr: number): {
  homeShift: number;
  awayShift: number;
  underdogCode: 'HOME' | 'AWAY' | null;
} {
  const gap = homeAvgOvr - awayAvgOvr;
  if (Math.abs(gap) < 1.5) return { homeShift: 0, awayShift: 0, underdogCode: null };
  const absGap = Math.abs(gap);
  const underdogBoost = Math.min(0.65, absGap * 0.1);
  const favComplacency = Math.min(0.45, absGap * 0.07);

  if (gap > 0) {
    return { homeShift: -favComplacency, awayShift: underdogBoost, underdogCode: 'AWAY' };
  }
  return { homeShift: underdogBoost, awayShift: -favComplacency, underdogCode: 'HOME' };
}

export function getWeatherSkillAdjustments(
  weather: MatchWeather,
  isSecondInnings: boolean,
  isSpin: boolean,
  phase: 'PP' | 'MID' | 'DEATH'
): { bowlerShift: number; runMult: number; extraRateAdd: number } {
  let bowlerShift = 0;
  let runMult = 1.0;
  let extraRateAdd = 0;

  if (weather === 'OVERCAST_SWING' && !isSpin) {
    bowlerShift += phase === 'PP' ? 3.5 : 1.5;
  } else if (weather === 'SUNNY_DRY') {
    if (isSpin) bowlerShift += 2.2;
    else runMult *= 1.02;
  } else if (weather === 'HUMID_DEW' && isSecondInnings) {
    if (isSpin) bowlerShift -= 3.5;
    runMult *= 1.03;
    extraRateAdd += 0.008;
  } else if (weather === 'BREEZY') {
    if (!isSpin && phase === 'PP') bowlerShift += 1.5;
  } else if (weather === 'LIGHT_DRIZZLE') {
    if (isSpin) bowlerShift -= 2.5;
    runMult *= 1.04;
    extraRateAdd += 0.01;
  }

  return { bowlerShift, runMult, extraRateAdd };
}

// Simplified authentic 20-over DLS Resource % remaining (oversLeft 0..20, wicketsLost 0..9)
export function estimateDlsResourcePct(oversLeft: number, wicketsLost: number): number {
  const o = Math.max(0, Math.min(20, oversLeft));
  const w = Math.max(0, Math.min(9, wicketsLost));
  // Concave curve: losing wickets early sharply lowers resource %
  const overFactor = Math.pow(o / 20, 0.78);
  const wktRetention = [1.0, 0.94, 0.87, 0.79, 0.69, 0.57, 0.44, 0.30, 0.18, 0.08][w];
  return Math.round(overFactor * wktRetention * 1000) / 10;
}

export function computeDlsRevisedTarget(opts: {
  inn1Runs: number;
  inn1OversPlayed: number;
  inn2CurrentRuns: number;
  inn2WicketsLost: number;
  inn2OversBowled: number;
  revisedMaxOvers: number;
}): { parScoreAtMoment: number; revisedTarget: number; oversLost: number } {
  const totalResInn1 = Math.max(40, estimateDlsResourcePct(20, 0) - estimateDlsResourcePct(Math.max(0, 20 - opts.inn1OversPlayed), 0) + 60);
  const oversLeftNow = Math.max(1, opts.revisedMaxOvers - opts.inn2OversBowled);
  const resUsedInn2 = 100 - estimateDlsResourcePct(20 - opts.inn2OversBowled, opts.inn2WicketsLost);
  const resLostByRain = Math.max(0, estimateDlsResourcePct(20 - opts.inn2OversBowled, opts.inn2WicketsLost) - estimateDlsResourcePct(oversLeftNow, opts.inn2WicketsLost));
  const finalInn2Res = Math.max(25, 100 - resLostByRain);
  const parScore = Math.max(1, Math.round((opts.inn1Runs * Math.max(10, resUsedInn2)) / Math.max(50, totalResInn1)));
  const revisedTarget = Math.max(
    opts.inn2CurrentRuns + 2,
    Math.round(opts.inn1Runs * (finalInn2Res / 100)) + 1
  );
  return {
    parScoreAtMoment: parScore,
    revisedTarget,
    oversLost: Math.max(1, 20 - opts.revisedMaxOvers),
  };
}

export interface DrsTelemetryRoll {
  reviewType: 'LBW' | 'CAUGHT_BEHIND';
  umpireInitialDecision: 'OUT' | 'NOT OUT';
  verdict: 'OUT' | 'NOT OUT' | "UMPIRE'S CALL";
  overturned: boolean;
  pitching: string;
  impact: string;
  wickets: string;
  ultraEdgeSpike: boolean;
}

export function rollDrsDecisionOutcome(
  reviewType: 'LBW' | 'CAUGHT_BEHIND',
  umpireInitialDecision: 'OUT' | 'NOT OUT'
): DrsTelemetryRoll {
  const r = Math.random();
  if (reviewType === 'CAUGHT_BEHIND') {
    const hasSpike = umpireInitialDecision === 'OUT' ? r >= 0.30 : r < 0.24;
    const verdict: 'OUT' | 'NOT OUT' = hasSpike ? 'OUT' : 'NOT OUT';
    return {
      reviewType,
      umpireInitialDecision,
      verdict,
      overturned: verdict !== umpireInitialDecision,
      pitching: 'GOOD LENGTH',
      impact: hasSpike ? 'BAT EDGE DETECTED' : 'NO BAT INVOLVED',
      wickets: hasSpike ? 'CLEAN CATCH' : 'FLAT ULTRAEDGE',
      ultraEdgeSpike: hasSpike,
    };
  }

  // LBW DRS Stage 1: Real cricket always checks UltraEdge for an inside edge onto pad first!
  if (Math.random() < (umpireInitialDecision === 'OUT' ? 0.16 : 0.10)) {
    return {
      reviewType,
      umpireInitialDecision,
      verdict: 'NOT OUT',
      overturned: umpireInitialDecision === 'OUT',
      pitching: 'IN LINE',
      impact: 'INSIDE EDGE',
      wickets: 'NOT REQUIRED',
      ultraEdgeSpike: true,
    };
  }

  // LBW DRS Stage 2: Flat UltraEdge -> proceed to Hawk-Eye 3-stage Ball Tracking
  let verdict: 'OUT' | 'NOT OUT' | "UMPIRE'S CALL";
  if (umpireInitialDecision === 'OUT') {
    if (r < 0.26) verdict = 'NOT OUT';
    else if (r < 0.44) verdict = "UMPIRE'S CALL";
    else verdict = 'OUT';
  } else {
    if (r < 0.22) verdict = 'OUT';
    else if (r < 0.42) verdict = "UMPIRE'S CALL";
    else verdict = 'NOT OUT';
  }

  const pitching = Math.random() < 0.09 && verdict === 'NOT OUT' ? 'OUTSIDE LEG' : 'IN LINE';
  const impact =
    verdict === 'NOT OUT' && pitching === 'IN LINE' && Math.random() < 0.35
      ? 'OUTSIDE OFF'
      : verdict === "UMPIRE'S CALL" && Math.random() < 0.35
      ? "UMPIRE'S CALL"
      : 'IN LINE';
  const missKinds = ['MISSING OFF', 'OVER STUMPS', 'MISSING LEG'] as const;
  const missLabel =
    pitching === 'OUTSIDE LEG'
      ? 'MISSING LEG'
      : impact === 'OUTSIDE OFF'
      ? 'MISSING OFF'
      : missKinds[Math.floor(Math.random() * missKinds.length)];
  const wickets =
    verdict === 'OUT'
      ? 'HITTING STUMPS'
      : verdict === "UMPIRE'S CALL"
      ? "UMPIRE'S CALL"
      : missLabel;

  const finalEffectiveOut =
    verdict === 'OUT' || (verdict === "UMPIRE'S CALL" && umpireInitialDecision === 'OUT');

  return {
    reviewType,
    umpireInitialDecision,
    verdict,
    overturned: finalEffectiveOut !== (umpireInitialDecision === 'OUT'),
    pitching,
    impact,
    wickets,
    ultraEdgeSpike: false,
  };
}

export type PlayerConditionTier = 'VERY_GOOD' | 'GOOD' | 'MEDIUM' | 'BAD' | 'VERY_BAD';

export interface PlayerConditionEffect {
  playerId: string;
  name: string;
  tier: PlayerConditionTier;
  emoji: string;
  label: string;
  ovrDelta: number;
  baseOvr: number;
  effectiveOvr: number;
  skillShift: number;
  timingShift: number;
  wicketRiskMult: number;
}

const CONDITION_TIER_META: Record<
  PlayerConditionTier,
  { emoji: string; label: string; ovrDelta: number; skillShift: number; timingShift: number; wicketRiskMult: number }
> = {
  VERY_GOOD: { emoji: '🟢', label: 'Very Good', ovrDelta: 5, skillShift: 5.0, timingShift: 4.0, wicketRiskMult: 0.91 },
  GOOD: { emoji: '🟩', label: 'Good', ovrDelta: 3, skillShift: 2.5, timingShift: 2.0, wicketRiskMult: 0.95 },
  MEDIUM: { emoji: '🟡', label: 'Medium', ovrDelta: 0, skillShift: 0, timingShift: 0, wicketRiskMult: 1.0 },
  BAD: { emoji: '🟠', label: 'Bad', ovrDelta: -3, skillShift: -3.0, timingShift: -2.5, wicketRiskMult: 1.06 },
  VERY_BAD: { emoji: '🔴', label: 'Very Bad', ovrDelta: -6, skillShift: -5.5, timingShift: -5.0, wicketRiskMult: 1.13 },
};

export function rollPlayerConditionForMatch(p: {
  id: string;
  name: string;
  overallRating: number;
  fitness: number;
  temperament: number;
}): PlayerConditionEffect {
  const highConsistency = p.fitness >= 88 && p.temperament >= 85;
  const fatigueProne = p.fitness < 78;
  const r = Math.random();

  let tier: PlayerConditionTier;
  if (highConsistency) {
    if (r < 0.24) tier = 'VERY_GOOD';
    else if (r < 0.54) tier = 'GOOD';
    else if (r < 0.86) tier = 'MEDIUM';
    else if (r < 0.97) tier = 'BAD';
    else tier = 'VERY_BAD';
  } else if (fatigueProne) {
    if (r < 0.12) tier = 'VERY_GOOD';
    else if (r < 0.34) tier = 'GOOD';
    else if (r < 0.68) tier = 'MEDIUM';
    else if (r < 0.89) tier = 'BAD';
    else tier = 'VERY_BAD';
  } else {
    if (r < 0.18) tier = 'VERY_GOOD';
    else if (r < 0.44) tier = 'GOOD';
    else if (r < 0.78) tier = 'MEDIUM';
    else if (r < 0.94) tier = 'BAD';
    else tier = 'VERY_BAD';
  }

  const meta = CONDITION_TIER_META[tier];
  const effectiveOvr = Math.max(45, Math.min(99, p.overallRating + meta.ovrDelta));
  return {
    playerId: p.id,
    name: p.name,
    tier,
    emoji: meta.emoji,
    label: meta.label,
    ovrDelta: meta.ovrDelta,
    baseOvr: p.overallRating,
    effectiveOvr,
    skillShift: meta.skillShift,
    timingShift: meta.timingShift,
    wicketRiskMult: meta.wicketRiskMult,
  };
}

export type BallAgePhase = 'NEW_BALL' | 'SETTLED_SEAM' | 'SOFT_SPIN' | 'OLD_REVERSE';

export function getPowerplayOversCount(maxOversPerSide: number): number {
  if (maxOversPerSide >= 20) return 6;
  if (maxOversPerSide >= 16) return 5;
  if (maxOversPerSide >= 12) return 4;
  return Math.max(2, Math.floor(maxOversPerSide * 0.3));
}

export function getBallAgeEffects(opts: {
  over: number;
  maxOversPerSide: number;
  isSpin: boolean;
  paceSpeed: number;
  paceSwing: number;
  paceDeath: number;
}): {
  phaseKey: BallAgePhase;
  badgeText: string;
  bowlerSkillShift: number;
  boundaryMult: number;
  sixMult: number;
  batterTimingBonus: number;
} {
  const pct = opts.over / Math.max(1, opts.maxOversPerSide);
  if (pct <= 0.22) {
    // Overs 1-4: Brand New Ball — swing & pace seam + fast outfield bounce off bat
    return {
      phaseKey: 'NEW_BALL',
      badgeText: '✨ New Ball (Swing & Zip)',
      bowlerSkillShift: opts.isSpin ? -2.0 : 2.5 + (opts.paceSwing - 70) * 0.08,
      boundaryMult: 1.04,
      sixMult: 1.0,
      batterTimingBonus: 2.0,
    };
  }
  if (pct <= 0.50) {
    // Overs 5-10: Settled Seam — true T20 batting surface
    return {
      phaseKey: 'SETTLED_SEAM',
      badgeText: '⚾ Settled Seam (Balanced)',
      bowlerSkillShift: 0,
      boundaryMult: 1.0,
      sixMult: 1.0,
      batterTimingBonus: 1.0,
    };
  }
  if (pct <= 0.78) {
    // Overs 11-15: Softening Seam — Spinners grip & turn
    return {
      phaseKey: 'SOFT_SPIN',
      badgeText: '🌀 Soft Seam (Spin Grip)',
      bowlerSkillShift: opts.isSpin ? 3.8 : -1.2,
      boundaryMult: 0.98,
      sixMult: 0.99,
      batterTimingBonus: 0,
    };
  }
  // Overs 16-20: Old Scuffed Ball — Reverse swing yorkers & slower cutters vs power hitting
  const canReverse = !opts.isSpin && (opts.paceSpeed >= 82 || opts.paceDeath >= 82);
  return {
    phaseKey: 'OLD_REVERSE',
    badgeText: canReverse ? '🔥 Old Ball (Reverse Swing)' : '🔥 Old Ball (Cutters & Grip)',
    bowlerSkillShift: opts.isSpin ? 1.5 : canReverse ? 3.2 : 0.8,
    boundaryMult: 0.96,
    sixMult: 0.98,
    batterTimingBonus: 0,
  };
}
