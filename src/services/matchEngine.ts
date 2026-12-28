import type { CricketPlayer, FranchiseTeam, TeamRosterPlayer } from '../../generated/prisma/client/client.js';
import type { PitchType } from '../config/teams.js';
import { getLeagueForTeamCode, isPlayerOverseasForLeague } from '../config/teams.js';
import {
  evaluateFieldAndLineTactics,
  resolveEffectiveFieldSpots,
  type BowlingLinePlan,
  type FieldPresetKey,
  type ShotZoneKey,
} from '../config/fieldPresets.js';
import { MAX_MATCH_OVERSEAS_WITH_IMPACT, MAX_XI_OVERSEAS } from '../config/constants.js';
import { formatOversFromBalls } from '../utils/formatters.js';
import {
  battingOrderScore,
  buildAutoPlayingXi,
  parseJsonIdList,
  parseTeamTactics,
  resolvePlannedOverTactics,
  resolveScenarioBaseSheet,
  type ImpactScenarioKey,
  type ImpactSubMode,
  type PhaseBattingAggression,
  type PhaseBowlingPlan,
  type SituationalImpactPlan,
  type TeamTacticsConfig,
} from './squadService.js';
import {
  computeFormAndHungerShift,
  computeUnderdogShift,
  getBallAgeEffects,
  getPowerplayOversCount,
  getWeatherSkillAdjustments,
  rollDrsDecisionOutcome,
  rollMatchWeather,
  rollPlayerConditionForMatch,
  rollUmpirePersonality,
  type DrsTelemetryRoll,
  type MatchWeather,
  type PlayerConditionEffect,
  type UmpirePersonality,
} from './matchVariance.js';
import type { FormEmojiMap } from './formService.js';

export type TeamInput = FranchiseTeam & {
  roster: Array<TeamRosterPlayer & { player: CricketPlayer }>;
};

export interface BattingScorecardRow {
  playerId: string;
  name: string;
  isImpactSub?: boolean;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string;
}

export interface BowlingScorecardRow {
  playerId: string;
  name: string;
  isImpactSub?: boolean;
  balls: number;
  maidens: number;
  runsConceded: number;
  wickets: number;
}

export type WicketKind = 'BOWLED' | 'CAUGHT' | 'LBW' | 'STUMPED' | 'RUN_OUT';

export interface BallEvent {
  overNumber: number;
  ballLabel: string;
  token: string;
  runsOnBall: number;
  isWicket: boolean;
  wicketKind?: WicketKind;
  isBoundary: boolean;
  isExtra: boolean;
  actorBatterName: string;
  actorBattingHand?: string;
  shotZone?: ShotZoneKey;
  catchSpotIdx?: number;
  isCloseAppeal?: boolean;
  appealKind?: 'LBW' | 'CAUGHT_BEHIND';
  strikerName: string;
  strikerRunsAfter: number;
  strikerBallsAfter: number;
  nonStrikerName: string;
  nonStrikerRunsAfter: number;
  nonStrikerBallsAfter: number;
  bowlerName: string;
  bowlerFiguresAfter: string;
  scoreAfter: number;
  wicketsAfter: number;
  commentary: string;
  milestoneAlert?: string;
}

export interface OverSnapshot {
  over: number;
  runsInOver: number;
  wicketsInOver: number;
  scoreAfterOver: number;
  wicketsAfterOver: number;
  bowlerId?: string;
  bowlerName: string;
  bowlerFigures: string;
  strikerLine: string;
  nonStrikerLine: string;
  partnershipText: string;
  ballStrip: string;
  fieldPresetUsed: FieldPresetKey;
  bowlingLineUsed: BowlingLinePlan;
  tacticsSource?: string;
  isPowerplay: boolean;
  ballAgeBadge: string;
  tacticalSynergyNote: string | null;
  balls: BallEvent[];
  highlights: string[];
}

export interface InningsResult {
  battingTeamId: string;
  battingTeamCode: string;
  battingTeamName: string;
  bowlingTeamId: string;
  bowlingTeamCode: string;
  runs: number;
  wickets: number;
  balls: number;
  oversDisplay: string;
  extras: { wides: number; noballs: number; byes: number };
  battingCard: BattingScorecardRow[];
  bowlingCard: BowlingScorecardRow[];
  overSummaries: OverSnapshot[];
  impactSubUsed?: string;
}

export interface FieldingCredit {
  playerId: string;
  name: string;
  teamId: string;
  catches: number;
  stumpings: number;
  runOuts: number;
}

export interface MatchFactorsTelemetry {
  weather: MatchWeather;
  weatherLabel: string;
  pitchType: PitchType;
  dewActive: boolean;
  umpire: UmpirePersonality;
  isNeutralVenue: boolean;
  homeAvgOvr: number;
  awayAvgOvr: number;
  homeFormTag: string;
  awayFormTag: string;
  underdogSide: 'HOME' | 'AWAY' | null;
}

export interface MatchTeamTacticalMeta {
  teamId: string;
  teamCode: string;
  captainName: string | null;
  captainTemperament: number;
  formTag: string;
  avgOvr: number;
  powerplayBat: PhaseBattingAggression;
  middleBat: PhaseBattingAggression;
  deathBat: PhaseBattingAggression;
  powerplayBowl: PhaseBowlingPlan;
  middleBowl: PhaseBowlingPlan;
  deathBowl: PhaseBowlingPlan;
  powerplayField: FieldPresetKey;
  middleField: FieldPresetKey;
  deathField: FieldPresetKey;
  powerplayLine: BowlingLinePlan;
  middleLine: BowlingLinePlan;
  deathLine: BowlingLinePlan;
  impactSubMode: ImpactSubMode;
  batterPlansCount: number;
  bowlerPlansCount: number;
  matchupPlansCount: number;
  scheduledOversCount: number;
  presetName?: string | null;
  ppPenaltyOvers: number;
  synergyOvers: number;
}

export interface SimulatedMatchResult {
  pitchType: PitchType;
  weather: MatchWeather;
  dewActive: boolean;
  maxOversPerSide?: number;
  dlsRevisedTarget?: number | null;
  factors: MatchFactorsTelemetry;
  tossWinnerId: string;
  tossDecision: 'BAT' | 'BOWL';
  innings1: InningsResult;
  innings2: InningsResult;
  superOverNote?: string;
  winnerTeamId: string;
  winnerTeamCode: string;
  winnerTeamName: string;
  loserTeamId: string;
  winMargin: string;
  potmPlayerId: string;
  potmPlayerName: string;
  potmSummary: string;
  fieldingCredits: FieldingCredit[];
  mvpByPlayerId: Map<string, number>;
  tacticalMeta?: {
    home: MatchTeamTacticalMeta;
    away: MatchTeamTacticalMeta;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function pickWeighted<T>(items: Array<{ item: T; weight: number }>): T {
  const total = items.reduce((s, x) => s + Math.max(0, x.weight), 0);
  if (total <= 0) return items[0].item;
  let r = Math.random() * total;
  for (const x of items) {
    r -= Math.max(0, x.weight);
    if (r <= 0) return x.item;
  }
  return items[items.length - 1].item;
}

export function resolveLineup(
  team: TeamInput,
  opts?: { scenario?: ImpactScenarioKey }
): {
  xi: CricketPlayer[];
  subs: CricketPlayer[];
  captain: CricketPlayer | null;
  keeper: CricketPlayer | null;
  tactics: TeamTacticsConfig;
  avgOvr: number;
  tossSwapNote: string | null;
} {
  const byId = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const savedXiIds = parseJsonIdList(team.playingXiJson);
  const savedSubIds = parseJsonIdList(team.impactSubsJson);
  const tactics = parseTeamTactics(team.tacticsJson);

  let xi = savedXiIds.map((id) => byId.get(id)).filter((p): p is CricketPlayer => Boolean(p));
  let subs = savedSubIds.map((id) => byId.get(id)).filter((p): p is CricketPlayer => Boolean(p));

  if (xi.length < Math.min(11, team.roster.length)) {
    const auto = buildAutoPlayingXi(team.roster, team.code);
    xi = auto.xi;
    subs = auto.impactSubs;
  }

  let tossSwapNote: string | null = null;
  if (opts?.scenario) {
    const plan = opts.scenario === 'BAT_FIRST' ? tactics.impactBatFirstPlan : tactics.impactBowlFirstPlan;
    const sheet = resolveScenarioBaseSheet({
      xiPlayers: xi,
      benchPlayers: subs,
      roster: team.roster,
      plan,
      teamCode: team.code,
    });
    xi = sheet.xi;
    subs = sheet.subs;
    if (sheet.tossSwapApplied && sheet.tossIn && sheet.tossOut) {
      const label = opts.scenario === 'BAT_FIRST' ? 'Bat 1st' : 'Bowl 1st';
      tossSwapNote = `🪙 **Toss XI (${team.code} • ${label}):** **${sheet.tossIn.name}** IN ⇄ 🪑 ${sheet.tossOut.name}`;
    }
  }

  const captain =
    (team.captainPlayerId ? xi.find((p) => p.id === team.captainPlayerId) : null) ||
    (team.viceCaptainPlayerId ? xi.find((p) => p.id === team.viceCaptainPlayerId) : null) ||
    xi[0] ||
    null;
  const keeper =
    (team.wicketkeeperPlayerId ? xi.find((p) => p.id === team.wicketkeeperPlayerId) : null) ||
    xi.find((p) => p.primaryRole === 'WICKETKEEPER') ||
    [...xi].sort((a, b) => b.keepingOvr - a.keepingOvr)[0] ||
    null;

  const avgOvr =
    xi.reduce((s, p) => s + p.overallRating, 0) / Math.max(1, xi.length);

  return {
    xi,
    subs,
    captain,
    keeper,
    tactics,
    avgOvr: Math.round(avgOvr * 10) / 10,
    tossSwapNote,
  };
}

export function getTeamMatchScenario(session: MatchSessionRuntime, teamId: string): ImpactScenarioKey {
  return session.firstBatTeam.id === teamId ? 'BAT_FIRST' : 'BOWL_FIRST';
}

export function resolveLineupForSession(team: TeamInput, session: MatchSessionRuntime) {
  return resolveLineup(team, { scenario: getTeamMatchScenario(session, team.id) });
}

function getFutureReservedOversCount(
  overBowlerPlan: Record<string, string> | undefined,
  bowlerId: string,
  fromOverExclusive: number,
  maxOversPerSide: number
): number {
  let cnt = 0;
  for (let ov = fromOverExclusive + 1; ov <= maxOversPerSide; ov++) {
    if (overBowlerPlan?.[String(ov)] === bowlerId) cnt++;
  }
  return cnt;
}

function getPlannedBowlerIds(
  overBowlerPlan: Record<string, string> | undefined,
  minOver = 1,
  maxOver = 20
): Set<string> {
  const out = new Set<string>();
  if (!overBowlerPlan) return out;
  for (let ov = Math.max(1, minOver); ov <= maxOver; ov++) {
    const pid = overBowlerPlan[String(ov)];
    if (pid) out.add(pid);
  }
  return out;
}

function canUseMatchupBowler(
  bowlerId: string,
  bowlingSquad: CricketPlayer[],
  ballsByBowler: Map<string, number>,
  lastBowlerId: string | null,
  overNumber: number,
  maxOversPerSide: number,
  overBowlerPlan?: Record<string, string>
): boolean {
  if (!bowlingSquad.some((p) => p.id === bowlerId)) return false;
  if (bowlerId === lastBowlerId) return false;
  if (overBowlerPlan?.[String(overNumber + 1)] === bowlerId) return false;
  const maxOversPerBowler = Math.max(1, Math.ceil(maxOversPerSide / 5));
  const usedOvers = Math.floor((ballsByBowler.get(bowlerId) ?? 0) / 6);
  const reserved = getFutureReservedOversCount(overBowlerPlan, bowlerId, overNumber, maxOversPerSide);
  return usedOvers + reserved < maxOversPerBowler;
}

function chooseBowlerForOver(
  bowlers: CricketPlayer[],
  ballsBowledById: Map<string, number>,
  lastBowlerId: string | null,
  overNumber: number,
  pitchType: PitchType,
  tactics: TeamTacticsConfig,
  maxOversPerSide = 20,
  preferredBowlerId?: string | null,
  conditionsMap?: Map<string, PlayerConditionEffect>,
  fullBowlingSquad?: CricketPlayer[]
): CricketPlayer {
  const maxOversPerBowler = Math.max(1, Math.ceil(maxOversPerSide / 5));
  const maxBallsPerBowler = maxOversPerBowler * 6;
  const lookupPool = fullBowlingSquad && fullBowlingSquad.length > 0 ? fullBowlingSquad : bowlers;
  if (preferredBowlerId) {
    const manual = lookupPool.find(
      (b) => b.id === preferredBowlerId && b.id !== lastBowlerId && (ballsBowledById.get(b.id) ?? 0) < maxBallsPerBowler
    );
    if (manual) return manual;
  }

  const nextOverReservedId = tactics.overBowlerPlan?.[String(overNumber + 1)] || null;
  const autoBasePool = bowlers.some(
    (b) => (ballsBowledById.get(b.id) ?? 0) < maxBallsPerBowler && b.id !== lastBowlerId
  )
    ? bowlers
    : lookupPool;

  const eligible = autoBasePool.filter(
    (b) => (ballsBowledById.get(b.id) ?? 0) < maxBallsPerBowler && b.id !== lastBowlerId
  );
  const reserveAwareEligible = eligible.filter((b) => {
    const usedOvers = Math.floor((ballsBowledById.get(b.id) ?? 0) / 6);
    const reserved = getFutureReservedOversCount(tactics.overBowlerPlan, b.id, overNumber, maxOversPerSide);
    return usedOvers + reserved < maxOversPerBowler && b.id !== nextOverReservedId;
  });
  const reserveQuotaOnlyEligible = eligible.filter((b) => {
    const usedOvers = Math.floor((ballsBowledById.get(b.id) ?? 0) / 6);
    const reserved = getFutureReservedOversCount(tactics.overBowlerPlan, b.id, overNumber, maxOversPerSide);
    return usedOvers + reserved < maxOversPerBowler;
  });
  const pool =
    reserveAwareEligible.length > 0
      ? reserveAwareEligible
      : reserveQuotaOnlyEligible.length > 0
      ? reserveQuotaOnlyEligible
      : eligible.length > 0
      ? eligible
      : bowlers.filter((b) => (ballsBowledById.get(b.id) ?? 0) < maxBallsPerBowler);
  const finalPool = pool.length > 0 ? pool : bowlers;

  const ppOvers = getPowerplayOversCount(maxOversPerSide);
  const phase = overNumber <= ppOvers ? 'PP' : overNumber <= Math.floor(maxOversPerSide * 0.75) ? 'MID' : 'DEATH';

  return pickWeighted(
    finalPool.map((b) => {
      const condShift = conditionsMap?.get(b.id)?.skillShift ?? 0;
      let score = b.bowlingOvr + condShift * 1.4;
      if (phase === 'PP') {
        if (b.bowlingCategory === 'FAST') {
          score += 24 + b.paceSwing * 0.35 + (pitchType === 'PACE_BOUNCE' ? 10 : 0);
        } else {
          score -= tactics.powerplayBowl === 'SPIN_CHOKE' ? -10 : 10;
        }
        if (tactics.powerplayBowl === 'WICKET_HUNT') score += b.paceSwing * 0.16;
      } else if (phase === 'MID') {
        if (b.bowlingCategory === 'SPIN') {
          score += 25 + b.spinControl * 0.25 + (pitchType === 'SPIN_TURNER' ? 12 : 0);
        } else {
          score += 6;
        }
        if (tactics.middleBowl === 'SPIN_CHOKE' && b.bowlingCategory === 'SPIN') score += 20;
      } else {
        if (b.bowlingCategory === 'FAST') {
          score += 24 + b.paceDeath * 0.45;
        } else {
          score += b.spinControl * 0.2 - 12;
        }
        if (tactics.deathBowl === 'YORKER_DEATH') score += b.paceDeath * 0.22;
      }

      if (b.primaryRole === 'BOWLER') score += 10;
      const usedOvers = Math.floor((ballsBowledById.get(b.id) ?? 0) / 6);
      if (phase === 'DEATH' && usedOvers === Math.ceil(maxOversPerSide / 5) - 1 && b.paceDeath >= 80) score += 12;

      return { item: b, weight: Math.max(5, score) };
    })
  );
}

function getAggressionFactor(mode: string): { runBoost: number; wicketRisk: number } {
  switch (mode) {
    case 'FINISHER_ALL_OUT':
      return { runBoost: 0.15, wicketRisk: 0.16 };
    case 'ULTRA_AGGRESSIVE':
      return { runBoost: 0.14, wicketRisk: 0.16 };
    case 'AGGRESSIVE':
      return { runBoost: 0.07, wicketRisk: 0.07 };
    case 'ANCHOR':
      return { runBoost: -0.09, wicketRisk: -0.14 };
    case 'PLAY_SLOW':
      return { runBoost: -0.15, wicketRisk: -0.22 };
    default:
      return { runBoost: 0, wicketRisk: 0 };
  }
}

function pickLine<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

interface CommentaryResult {
  text: string;
  shotZone?: ShotZoneKey;
  isCloseAppeal?: boolean;
  appealKind?: 'LBW' | 'CAUGHT_BEHIND';
}

function buildBallCommentary(opts: {
  token: string;
  runs: number;
  bowlerName: string;
  batterName: string;
  isSpin: boolean;
  isFreeHit: boolean;
  dismissal?: string;
  catchPositionLabel?: string;
  forcedAppeal?: 'LBW' | 'CAUGHT_BEHIND' | null;
}): CommentaryResult {
  const bow = opts.bowlerName.split(' ').slice(-1)[0];
  const bat = opts.batterName.split(' ').slice(-1)[0];
  if (opts.token === 'WD') {
    return { text: `${bow} spills one down leg — **Wide!** Free run gifted to ${bat}.` };
  }
  if (opts.token === 'NB') {
    return { text: `🚨 **NO-BALL!** ${bow} oversteps! Extra run added and **Free Hit** loading for ${bat}!` };
  }
  if (opts.token === 'W') {
    const spotNote = opts.catchPositionLabel ? ` cleanly at **${opts.catchPositionLabel}**!` : '';
    return {
      text: `☝️ **WICKET!** ${opts.batterName} departs (**${opts.dismissal}**)${spotNote ? ` — taken${spotNote}` : `! ${opts.isSpin ? 'Deceived in flight!' : 'Clinical strike!'}`}`,
    };
  }
  if (opts.runs === 6) {
    return pickLine<CommentaryResult>([
      {
        shotZone: 'LONG_ON',
        text: `🚀 **SIX!** ${bat} gets right underneath ${bow} and launches it rows deep over **wide long-on**!`,
      },
      {
        shotZone: 'COW_CORNER',
        text: `💥 **MAXIMUM!** Clean swing through the line — sails flat over **cow corner** for SIX!`,
      },
      {
        shotZone: 'DEEP_SQUARE_LEG',
        text: `🔥 **MONSTER HIT!** Picked up off the hips and deposited deep over **square leg**!`,
      },
      {
        shotZone: 'STRAIGHT_DOWN_GROUND',
        text: `🏟️ **OUT OF THE PARK!** ${bat} dances down to ${bow} and belts it **straight back down the ground**!`,
      },
      {
        shotZone: 'LONG_OFF',
        text: `✨ **LOFTED SIX!** Inside-out off the front foot — sails high over **long-off**!`,
      },
      {
        shotZone: 'EXTRA_COVER',
        text: `⚡ **CLASSY MAXIMUM!** Opens the face and clears **deep extra cover** effortlessly!`,
      },
    ]);
  }
  if (opts.runs === 4) {
    const fhPrefix = opts.isFreeHit ? 'Cashes in on the Free Hit! ' : '';
    return pickLine<CommentaryResult>([
      {
        shotZone: 'BACKWARD_POINT',
        text: `⚡ **FOUR!** ${fhPrefix}Threaded through the gap past **backward point**, zero chance for deep fielder!`,
      },
      {
        shotZone: 'LONG_OFF',
        text: `🎯 **FOUR!** ${bat} leans into the drive and races one past **mid-off toward long-off**!`,
      },
      {
        shotZone: 'DEEP_SQUARE_LEG',
        text: `🏏 **FOUR!** ${fhPrefix}Whipped cleanly through **deep square leg**!`,
      },
      {
        shotZone: 'COVER_POINT',
        text: `💨 **CRACKING FOUR!** Width offered by ${bow} and ${bat} slashes it past **cover-point**!`,
      },
      {
        shotZone: 'DEEP_MIDWICKET',
        text: `🔥 **PIERCED IT!** ${bat} rocks back and pulls hard through **deep midwicket** for FOUR!`,
      },
      {
        shotZone: 'THIRD_MAN',
        text: `🪡 **DELICATE FOUR!** Late steer off the face — races down to the **third man** rope!`,
      },
      {
        shotZone: 'FINE_LEG',
        text: `⚡ **GLANCED FOR FOUR!** Tucked neatly off the pads down to **fine leg**!`,
      },
    ]);
  }
  if (opts.runs === 3) {
    return { shotZone: 'EXTRA_COVER', text: `🏃 **Three runs!** Placed nicely into deep cover pocket — aggressive running converts two into three.` };
  }
  if (opts.runs === 2) {
    return pickLine<CommentaryResult>([
      { shotZone: 'DEEP_MIDWICKET', text: `🏃 Nudged softly into midwicket pocket, sharp call from ${bat} for a comfortable couple.` },
      { shotZone: 'DEEP_SQUARE_LEG', text: `✨ Pierced the ring past square leg — hares back for a second.` },
    ]);
  }
  if (opts.runs === 1) {
    return pickLine<CommentaryResult>([
      { text: `Quick single pushed into cover — good strike rotation off ${bow}.` },
      { text: `${opts.isSpin ? 'Worked neatly off the pads' : 'Dabbed gently to third man'} for a brisk single.` },
      { text: `Opened the blade to point and scampered across cleanly.` },
      { text: `Drilled down to long-off for a single — scoreboard ticking.` },
    ]);
  }

  // Dot balls — include realistic LBW / Caught-Behind appeals!
  if (opts.forcedAppeal === 'LBW') {
    return {
      isCloseAppeal: true,
      appealKind: 'LBW',
      text: `🙏 **HUGE SHOUT FOR LBW!** ${bow} pins ${bat} right in front — umpire shakes his head!`,
    };
  }
  if (opts.forcedAppeal === 'CAUGHT_BEHIND') {
    return {
      isCloseAppeal: true,
      appealKind: 'CAUGHT_BEHIND',
      text: `🧤 **LOUD APPEAL FOR CAUGHT BEHIND!** Huge noise past the bat — umpire says NOT OUT!`,
    };
  }

  if (Math.random() < 0.18) {
    return pickLine<CommentaryResult>([
      {
        isCloseAppeal: true,
        appealKind: 'LBW',
        text: `🙏 **BIG LBW APPEAL!** ${bow} raps ${bat} on the front pad — loud chorus, pitched slightly outside leg!`,
      },
      {
        isCloseAppeal: true,
        appealKind: 'LBW',
        text: `🙏 **HOWZAT?!** Struck in front by ${bow} — umpire rules sliding down leg by a whisker!`,
      },
      {
        isCloseAppeal: true,
        appealKind: 'CAUGHT_BEHIND',
        text: `🧤 **CATCH APPEAL BEHIND!** Sharp delivery whistles past the outside edge into the keeper's gloves!`,
      },
      {
        text: `🪵 **OOH! SHAVES OFF-STUMP!** Jaffa from ${bow} beats ${bat} all ends up — no run!`,
      },
    ]);
  }

  return pickLine<CommentaryResult>([
    { text: opts.isSpin ? `${bow} drifts one sharp past the outside edge — tight dot ball!` : `Hard length hitting the splice — ${bat} defends back to ${bow}.` },
    { text: `Tight line on fourth stump, left/blocked cleanly — dot.` },
    { text: `${opts.isFreeHit ? 'Survived the Free Hit! ' : ''}Right in the blockhole, jammed out to mid-off — no run.` },
    { text: `Slower delivery takes the pace off — swings and misses, no run.` },
  ]);
}

function applyPreMatchOrLockedImpact(
  baseList: CricketPlayer[],
  subPlayer: CricketPlayer,
  replaceTargetId: string
): CricketPlayer[] {
  return baseList.map((p) => (p.id === replaceTargetId ? subPlayer : p));
}

function insertImpactBatterIntoOrder(opts: {
  order: CricketPlayer[];
  replaceSlot: number;
  subIn: CricketPlayer;
  minEditableSlot: number;
  targetBatPos?: number | null;
}): { nextOrder: CricketPlayer[]; insertedPos: number } {
  const withoutOut = opts.order.filter((_, idx) => idx !== opts.replaceSlot);
  const minIdx = clamp(opts.minEditableSlot, 0, withoutOut.length);

  let desiredIdx: number;
  if (opts.targetBatPos && Number.isInteger(opts.targetBatPos) && opts.targetBatPos >= 1 && opts.targetBatPos <= 11) {
    desiredIdx = clamp(opts.targetBatPos - 1, minIdx, withoutOut.length);
  } else {
    // Smart Role Auto: insert by natural batting order score among waiting slots (so batters don't get stuck at #11)
    const subScore = battingOrderScore(opts.subIn);
    desiredIdx = withoutOut.length;
    for (let i = minIdx; i < withoutOut.length; i++) {
      if (subScore > battingOrderScore(withoutOut[i])) {
        desiredIdx = i;
        break;
      }
    }
  }

  const nextOrder = [...withoutOut];
  nextOrder.splice(desiredIdx, 0, opts.subIn);
  return { nextOrder, insertedPos: desiredIdx + 1 };
}

export function canIntroduceImpactSub(
  currentActivePlayers: CricketPlayer[],
  candidateSub: CricketPlayer,
  replaceTarget: CricketPlayer | undefined,
  alreadyUsedImpactCount: number,
  teamCode?: string | null
): boolean {
  if (alreadyUsedImpactCount >= 1) return false;
  if (!replaceTarget) return false;
  if (currentActivePlayers.some((p) => p.id === candidateSub.id)) return false;
  const league = getLeagueForTeamCode(teamCode);
  const maxWithImpact = league.maxXiOverseas + 1;
  const candOs = isPlayerOverseasForLeague(candidateSub.country, league.code);
  const replOs = isPlayerOverseasForLeague(replaceTarget.country, league.code);
  // Domestic-for-any swaps never increase overseas count
  if (!candOs) return true;
  const startingOs = currentActivePlayers.filter((p) => isPlayerOverseasForLeague(p.country, league.code)).length;
  const nextOs = startingOs - (replOs ? 1 : 0) + 1;
  return nextOs <= maxWithImpact;
}

export interface LiveTeamTacticalOverride {
  batAggression?: PhaseBattingAggression;
  bowlPlan?: PhaseBowlingPlan;
  bowlingLine?: BowlingLinePlan;
  fieldSetting: FieldPresetKey;
  previousFieldSetting: FieldPresetKey;
  manualFieldHold?: boolean;
  manualLineHold?: boolean;
  nextBowlerId?: string | null;
  drsReviewsLeft: number;
  timeoutsLeft: number;
}

export interface LiveMatchControlState {
  matchRunId: string;
  homeTeam: TeamInput;
  awayTeam: TeamInput;
  overridesByTeamId: Map<string, LiveTeamTacticalOverride>;
  conditionsByPlayerId: Map<string, PlayerConditionEffect>;
  formEmojis?: FormEmojiMap;
  pitchType: PitchType;
  weather: MatchWeather;
  weatherLabel: string;
  dewActive: boolean;
  umpireLabel: UmpirePersonality;
  umpireLbwMult: number;
  umpireWideMult: number;
  maxOversPerSide: number;
  rainTriggered: boolean;
  dlsRevisedTarget: number | null;
  inningsNum: 1 | 2;
  currentOver: number;
  battingTeamId: string;
  bowlingTeamId: string;
  timeoutRequestedByCode: string | null;
}

export interface MatchSessionRuntime {
  controlState: LiveMatchControlState;
  homeFormTag: string;
  awayFormTag: string;
  homeAvgOvr: number;
  awayAvgOvr: number;
  underdogCode: 'HOME' | 'AWAY' | null;
  homeEdgeShift: number;
  awayEdgeShift: number;
  tossWinner: TeamInput;
  tossDecision: 'BAT' | 'BOWL';
  firstBatTeam: TeamInput;
  secondBatTeam: TeamInput;
  fieldingTracker: Map<string, FieldingCredit>;
  lockedSubByTeam: Map<string, { inPlayer: CricketPlayer; outPlayerId: string; outPlayerName?: string }>;
  activeInningsRuntime?: InningsRuntimeState | null;
}

export interface DrsAppealCandidate {
  challengingTeamId: string;
  challengingTeamCode: string;
  appealType: 'LBW' | 'CAUGHT_BEHIND';
  umpireInitial: 'OUT' | 'NOT OUT';
  batterName: string;
  battingHand?: string;
  bowlerName: string;
  catcherOrKeeperName?: string;
}

export interface InningsRuntimeState {
  battingTeam: TeamInput;
  bowlingTeam: TeamInput;
  isSecondInnings: boolean;
  targetRuns: number | null;
  batSetup: ReturnType<typeof resolveLineup>;
  bowlSetup: ReturnType<typeof resolveLineup>;
  battingOrder: CricketPlayer[];
  bowlingSquad: CricketPlayer[];
  rankedBowlers: CricketPlayer[];
  avgFielding: number;
  keeperOvr: number;
  batCaptainAura: number;
  bowlCaptainAura: number;
  batContextShift: number;
  bowlContextShift: number;
  batMap: Map<string, BattingScorecardRow>;
  bowlMap: Map<string, BowlingScorecardRow>;
  ballsByBowler: Map<string, number>;
  totalRuns: number;
  totalWickets: number;
  legalBalls: number;
  wides: number;
  noballs: number;
  byes: number;
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatterIdx: number;
  batImpactSubTriggered: boolean;
  lastBowlerId: string | null;
  freeHitNext: boolean;
  partnershipRuns: number;
  partnershipBalls: number;
  fiftyDone: Set<string>;
  hundredDone: Set<string>;
  impactSubUsed?: string;
  pendingImpactAnnouncements?: string[];
  overSummaries: OverSnapshot[];
}

export interface OverRuntimeContext {
  over: number;
  bowler: CricketPlayer;
  bRow: BowlingScorecardRow;
  overRuns: number;
  overWickets: number;
  ballsInOver: number;
  overHighlights: string[];
  overBalls: BallEvent[];
  ballTokens: string[];
  fieldPresetUsed: FieldPresetKey;
  bowlingLineUsed: BowlingLinePlan;
  baseFieldPreset: FieldPresetKey;
  baseBowlingLine: BowlingLinePlan;
  baseTacticsSource: string;
  tacticsSource?: string;
  isPowerplay: boolean;
  ballAgeBadge: string;
  tacticalSynergyNote: string | null;
}

export interface DeliveryStepOutput {
  extraContinue: boolean;
  ballEvent: BallEvent;
  drsCandidate: DrsAppealCandidate | null;
  // Snapshot for instant rollback if DRS overturns
  undoWicketState?: {
    prevStrikerIdx: number;
    prevNextBatterIdx: number;
    prevPartnershipRuns: number;
    prevPartnershipBalls: number;
    prevOutRuns: number;
    prevOutBalls: number;
    creditPlayerId?: string;
    creditKind?: 'CATCH' | 'STUMPING';
    isSpinDelivery: boolean;
  };
}

export function createMatchSessionRuntime(opts: {
  homeTeam: TeamInput;
  awayTeam: TeamInput;
  pitchType?: PitchType;
  dewActive?: boolean;
  isNeutralVenue?: boolean;
  matchRunId?: string;
  formEmojis?: FormEmojiMap;
}): MatchSessionRuntime {
  const pitchType: PitchType = opts.pitchType ?? (opts.homeTeam.homePitchType as PitchType) ?? 'BALANCED';
  const isNeutralVenue = Boolean(opts.isNeutralVenue);
  const weatherRoll = rollMatchWeather(pitchType);
  const dewActive = opts.dewActive ?? weatherRoll.dewActive;
  const umpire = rollUmpirePersonality();

  const tossWinner = Math.random() < 0.5 ? opts.homeTeam : opts.awayTeam;
  const tossLoser = tossWinner.id === opts.homeTeam.id ? opts.awayTeam : opts.homeTeam;
  const tossDecision: 'BAT' | 'BOWL' =
    dewActive || pitchType === 'FLAT_HIGHWAY'
      ? Math.random() < 0.72
        ? 'BOWL'
        : 'BAT'
      : Math.random() < 0.55
      ? 'BOWL'
      : 'BAT';

  const firstBatTeam = tossDecision === 'BAT' ? tossWinner : tossLoser;
  const secondBatTeam = tossDecision === 'BAT' ? tossLoser : tossWinner;

  const homeScenario: ImpactScenarioKey = opts.homeTeam.id === firstBatTeam.id ? 'BAT_FIRST' : 'BOWL_FIRST';
  const awayScenario: ImpactScenarioKey = opts.awayTeam.id === firstBatTeam.id ? 'BAT_FIRST' : 'BOWL_FIRST';
  const homeLineup = resolveLineup(opts.homeTeam, { scenario: homeScenario });
  const awayLineup = resolveLineup(opts.awayTeam, { scenario: awayScenario });
  const homeForm = computeFormAndHungerShift(opts.homeTeam.formJson);
  const awayForm = computeFormAndHungerShift(opts.awayTeam.formJson);
  const underdog = computeUnderdogShift(homeLineup.avgOvr, awayLineup.avgOvr);

  const homeEdgeShift = (isNeutralVenue ? 0 : 1.5) + homeForm.skillShift + underdog.homeShift;
  const awayEdgeShift = awayForm.skillShift + underdog.awayShift;

  const overridesByTeamId = new Map<string, LiveTeamTacticalOverride>();
  overridesByTeamId.set(opts.homeTeam.id, {
    fieldSetting: homeLineup.tactics.fieldSetting || 'STANDARD',
    previousFieldSetting: homeLineup.tactics.fieldSetting || 'STANDARD',
    bowlingLine: homeLineup.tactics.bowlingLine || 'MIXED_CHANNEL',
    drsReviewsLeft: 2,
    timeoutsLeft: 1,
  });
  overridesByTeamId.set(opts.awayTeam.id, {
    fieldSetting: awayLineup.tactics.fieldSetting || 'STANDARD',
    previousFieldSetting: awayLineup.tactics.fieldSetting || 'STANDARD',
    bowlingLine: awayLineup.tactics.bowlingLine || 'MIXED_CHANNEL',
    drsReviewsLeft: 2,
    timeoutsLeft: 1,
  });

  const conditionsByPlayerId = new Map<string, PlayerConditionEffect>();
  for (const r of [...opts.homeTeam.roster, ...opts.awayTeam.roster]) {
    conditionsByPlayerId.set(
      r.player.id,
      rollPlayerConditionForMatch(
        {
          id: r.player.id,
          name: r.player.name,
          overallRating: r.player.overallRating,
          fitness: r.player.fitness,
          temperament: r.player.temperament,
          formTier: r.formTier,
          fatigueLoad: r.fatigueLoad,
        },
        opts.formEmojis
      )
    );
  }

  const effHomeOvr =
    Math.round(
      (homeLineup.xi.reduce((s, p) => s + (conditionsByPlayerId.get(p.id)?.effectiveOvr ?? p.overallRating), 0) /
        Math.max(1, homeLineup.xi.length)) *
        10
    ) / 10;
  const effAwayOvr =
    Math.round(
      (awayLineup.xi.reduce((s, p) => s + (conditionsByPlayerId.get(p.id)?.effectiveOvr ?? p.overallRating), 0) /
        Math.max(1, awayLineup.xi.length)) *
        10
    ) / 10;

  const controlState: LiveMatchControlState = {
    matchRunId: opts.matchRunId || `match_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    homeTeam: opts.homeTeam,
    awayTeam: opts.awayTeam,
    overridesByTeamId,
    conditionsByPlayerId,
    formEmojis: opts.formEmojis,
    pitchType,
    weather: weatherRoll.weather,
    weatherLabel: weatherRoll.label,
    dewActive,
    umpireLabel: umpire.label,
    umpireLbwMult: umpire.lbwMult,
    umpireWideMult: umpire.wideMult,
    maxOversPerSide: 20,
    rainTriggered: false,
    dlsRevisedTarget: null,
    inningsNum: 1,
    currentOver: 0,
    battingTeamId: firstBatTeam.id,
    bowlingTeamId: secondBatTeam.id,
    timeoutRequestedByCode: null,
  };

  return {
    controlState,
    homeFormTag: homeForm.tag,
    awayFormTag: awayForm.tag,
    homeAvgOvr: effHomeOvr,
    awayAvgOvr: effAwayOvr,
    underdogCode: underdog.underdogCode,
    homeEdgeShift,
    awayEdgeShift,
    tossWinner,
    tossDecision,
    firstBatTeam,
    secondBatTeam,
    fieldingTracker: new Map<string, FieldingCredit>(),
    lockedSubByTeam: new Map<string, { inPlayer: CricketPlayer; outPlayerId: string; outPlayerName?: string }>(),
    activeInningsRuntime: null,
  };
}

function rankBowlersForSquad(bowlingSquad: CricketPlayer[]): CricketPlayer[] {
  return [...bowlingSquad]
    .sort((a, b) => b.bowlingOvr + (b.primaryRole === 'BOWLER' ? 12 : 0) - (a.bowlingOvr + (a.primaryRole === 'BOWLER' ? 12 : 0)))
    .slice(0, Math.min(6, bowlingSquad.length));
}

export function getSituationalImpactPlanForTeam(
  session: MatchSessionRuntime,
  teamId: string,
  tactics: TeamTacticsConfig
): SituationalImpactPlan {
  return session.firstBatTeam.id === teamId ? tactics.impactBatFirstPlan : tactics.impactBowlFirstPlan;
}

export interface ImpactSubstitutionOutcome {
  applied: boolean;
  reason: string;
  teamCode?: string;
  inPlayer?: CricketPlayer;
  outPlayer?: CricketPlayer;
  announcement?: string;
  role?: 'BAT' | 'BOWL';
}

/**
 * Introduces an Impact Player mid-innings or pre-innings (used by BOTH automatic situational
 * Bat-First/Bowl-First plans and live interactive coach substitutions).
 */
export function applyImpactSubstitutionNow(
  session: MatchSessionRuntime,
  rt: InningsRuntimeState,
  teamId: string,
  opts: {
    subInPlayerId?: string;
    subOutPlayerId?: string;
    preferRole?: 'BAT' | 'BOWL';
    reasonLabel?: string;
    isManualLive?: boolean;
    targetBatPos?: number | null;
  } = {}
): ImpactSubstitutionOutcome {
  const existingLock = session.lockedSubByTeam.get(teamId);
  if (existingLock) {
    return {
      applied: false,
      reason: `Impact Player already used (${existingLock.inPlayer.name} already introduced). Max 1 Impact Sub per match.`,
    };
  }

  const isBatting = rt.battingTeam.id === teamId;
  const isBowling = rt.bowlingTeam.id === teamId;
  if (!isBatting && !isBowling) {
    return { applied: false, reason: 'Team is not part of this active innings.' };
  }

  const team = isBatting ? rt.battingTeam : rt.bowlingTeam;
  const setup = isBatting ? rt.batSetup : rt.bowlSetup;
  const activeList = isBatting ? rt.battingOrder : rt.bowlingSquad;
  const activeIds = new Set(activeList.map((p) => p.id));

  const benchPool = setup.subs.filter((p) => !activeIds.has(p.id));
  const fullBenchFallback = team.roster.map((r) => r.player).filter((p) => !activeIds.has(p.id));
  const eligibleBench = benchPool.length > 0 ? benchPool : fullBenchFallback;

  if (eligibleBench.length === 0) {
    return { applied: false, reason: `${team.code} has no eligible Impact Bench players available to sub in.` };
  }

  let subOut: CricketPlayer | undefined;
  let replaceSlot = -1;
  const minEditableBatSlot = rt.legalBalls === 0 ? 0 : rt.nextBatterIdx;

  if (isBatting) {
    const unusedSlots: Array<{ idx: number; player: CricketPlayer }> = [];
    for (let i = minEditableBatSlot; i < rt.battingOrder.length; i++) {
      const p = rt.battingOrder[i];
      const row = rt.batMap.get(p.id);
      if (!row || (!row.out && row.balls === 0)) {
        unusedSlots.push({ idx: i, player: p });
      }
    }

    if (opts.subOutPlayerId) {
      const explicitIdx = rt.battingOrder.findIndex((p) => p.id === opts.subOutPlayerId);
      const isUnused = explicitIdx >= 0 && unusedSlots.some((u) => u.idx === explicitIdx);
      if (isUnused) {
        replaceSlot = explicitIdx;
        subOut = rt.battingOrder[explicitIdx];
      } else if (opts.isManualLive && explicitIdx >= 0) {
        const chosen = rt.battingOrder[explicitIdx];
        return {
          applied: false,
          reason: `Cannot sub out **${chosen.name}** right now while batting — they are already at the crease or have batted. Pick an unused batter below, or wait until your bowling innings!`,
        };
      }
    }

    if (!subOut && unusedSlots.length > 0) {
      const reservedBowlIds = getPlannedBowlerIds(
        setup.tactics.overBowlerPlan,
        1,
        session.controlState.maxOversPerSide
      );
      const sorted = [...unusedSlots].sort((a, b) => {
        if (!rt.isSecondInnings && !opts.subInPlayerId) {
          const aProtect = a.player.bowlingOvr >= 60 || reservedBowlIds.has(a.player.id) ? 1 : 0;
          const bProtect = b.player.bowlingOvr >= 60 || reservedBowlIds.has(b.player.id) ? 1 : 0;
          if (aProtect !== bProtect) return aProtect - bProtect;
        }
        return a.player.battingOvr - b.player.battingOvr;
      });
      replaceSlot = sorted[0].idx;
      subOut = sorted[0].player;
    }

    if (!subOut || replaceSlot < 0) {
      return {
        applied: false,
        reason: `${team.code} has no unused batters left to replace right now (wait until bowling innings if 1st innings).`,
      };
    }
  } else {
    if (opts.subOutPlayerId) {
      const explicitIdx = rt.bowlingSquad.findIndex((p) => p.id === opts.subOutPlayerId);
      if (explicitIdx >= 0) {
        replaceSlot = explicitIdx;
        subOut = rt.bowlingSquad[explicitIdx];
      }
    }

    if (!subOut) {
      const nextOverNum = Math.floor(rt.legalBalls / 6) + 1;
      const reservedBowlIds = getPlannedBowlerIds(
        setup.tactics.overBowlerPlan,
        nextOverNum,
        session.controlState.maxOversPerSide
      );
      const nonKeepers = rt.bowlingSquad
        .map((p, idx) => ({ idx, p }))
        .filter(({ p }) => p.id !== setup.keeper?.id)
        .sort((a, b) => {
          const aRes = reservedBowlIds.has(a.p.id) ? 1 : 0;
          const bRes = reservedBowlIds.has(b.p.id) ? 1 : 0;
          if (aRes !== bRes) return aRes - bRes;
          return a.p.bowlingOvr - b.p.bowlingOvr || a.p.overallRating - b.p.overallRating;
        });
      const chosen = nonKeepers[0] || { idx: rt.bowlingSquad.length - 1, p: rt.bowlingSquad[rt.bowlingSquad.length - 1] };
      replaceSlot = chosen.idx;
      subOut = chosen.p;
    }
  }

  let subIn: CricketPlayer | undefined;
  if (opts.subInPlayerId) {
    subIn = eligibleBench.find((p) => p.id === opts.subInPlayerId) || fullBenchFallback.find((p) => p.id === opts.subInPlayerId);
    if (!subIn) {
      return { applied: false, reason: 'Selected Impact Sub is already in the Playing XI or no longer on the squad.' };
    }
    if (!canIntroduceImpactSub(activeList, subIn, subOut, 0, team.code)) {
      const league = getLeagueForTeamCode(team.code);
      return {
        applied: false,
        reason: `Overseas limit block: Bringing **${subIn.name}** (✈️ Overseas) for **${subOut.name}** would exceed the max **${league.maxXiOverseas + 1} Overseas** allowed per match.`,
      };
    }
  } else {
    const sortedBench = [...eligibleBench]
      .filter((s) => canIntroduceImpactSub(activeList, s, subOut, 0, team.code))
      .sort((a, b) => {
        if (opts.preferRole === 'BOWL') return b.bowlingOvr - a.bowlingOvr;
        if (opts.preferRole === 'BAT') return b.battingOvr - a.battingOvr;
        return b.overallRating - a.overallRating;
      });
    subIn = sortedBench[0];
    if (!subIn) {
      return { applied: false, reason: `${team.code} has no eligible Overseas/Indian Impact Sub available for ${subOut.name}.` };
    }
  }

  session.lockedSubByTeam.set(teamId, {
    inPlayer: subIn,
    outPlayerId: subOut.id,
    outPlayerName: subOut.name,
  });

  let insertedBatPos: number | null = null;
  if (isBatting) {
    const placed = insertImpactBatterIntoOrder({
      order: rt.battingOrder,
      replaceSlot,
      subIn,
      minEditableSlot: minEditableBatSlot,
      targetBatPos: opts.targetBatPos,
    });
    rt.battingOrder = placed.nextOrder;
    insertedBatPos = placed.insertedPos;
    const oldRow = rt.batMap.get(subOut.id);
    if (oldRow && oldRow.balls === 0 && !oldRow.out) {
      rt.batMap.delete(subOut.id);
    }
    rt.batMap.set(subIn.id, {
      playerId: subIn.id,
      name: subIn.name,
      isImpactSub: true,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissal: 'not out',
    });
    rt.batImpactSubTriggered = true;
    rt.impactSubUsed = `Bat Sub: ${subIn.name} (#${placed.insertedPos}) ⇄ ${subOut.name}`;
  } else {
    rt.bowlingSquad[replaceSlot] = subIn;
    rt.rankedBowlers = rankBowlersForSquad(rt.bowlingSquad);
    rt.avgFielding = rt.bowlingSquad.reduce((s, p) => s + p.fieldingOvr, 0) / Math.max(1, rt.bowlingSquad.length);
    rt.impactSubUsed = `Bowl Sub: ${subIn.name} ⇄ ${subOut.name}`;
  }

  const tag = opts.reasonLabel ? ` *(Pre-Set: ${opts.reasonLabel})*` : '';
  const slotTag = insertedBatPos ? ` at **#${insertedBatPos}**` : '';
  const announcement = `🔄 **IMPACT PLAYER (${team.code})${tag}:** **${subIn.name}** IN${slotTag} ⇄ **${subOut.name}** OUT`;
  rt.pendingImpactAnnouncements = rt.pendingImpactAnnouncements || [];
  rt.pendingImpactAnnouncements.push(announcement);

  return {
    applied: true,
    reason: announcement,
    teamCode: team.code,
    inPlayer: subIn,
    outPlayer: subOut,
    announcement,
    role: isBatting ? 'BAT' : 'BOWL',
  };
}

export function createInningsRuntime(
  session: MatchSessionRuntime,
  inningsNum: 1 | 2,
  targetRuns: number | null
): InningsRuntimeState {
  const isSecondInnings = inningsNum === 2;
  const battingTeam = isSecondInnings ? session.secondBatTeam : session.firstBatTeam;
  const bowlingTeam = isSecondInnings ? session.firstBatTeam : session.secondBatTeam;
  session.controlState.inningsNum = inningsNum;
  session.controlState.currentOver = 0;
  session.controlState.battingTeamId = battingTeam.id;
  session.controlState.bowlingTeamId = bowlingTeam.id;

  const batSetup = resolveLineupForSession(battingTeam, session);
  const bowlSetup = resolveLineupForSession(bowlingTeam, session);
  let battingOrder = [...batSetup.xi];
  let bowlingSquad = [...bowlSetup.xi];

  const lockedBatSub = session.lockedSubByTeam.get(battingTeam.id);
  if (lockedBatSub) {
    battingOrder = applyPreMatchOrLockedImpact(battingOrder, lockedBatSub.inPlayer, lockedBatSub.outPlayerId);
  }
  const lockedBowlSub = session.lockedSubByTeam.get(bowlingTeam.id);
  if (lockedBowlSub) {
    bowlingSquad = applyPreMatchOrLockedImpact(bowlingSquad, lockedBowlSub.inPlayer, lockedBowlSub.outPlayerId);
  }

  const impactSubUsed: string | undefined = lockedBatSub
    ? `Active Impact: ${lockedBatSub.inPlayer.name}`
    : lockedBowlSub
    ? `Active Impact: ${lockedBowlSub.inPlayer.name}`
    : undefined;

  const rankedBowlers = rankBowlersForSquad(bowlingSquad);
  const avgFielding = bowlingSquad.reduce((s, p) => s + p.fieldingOvr, 0) / Math.max(1, bowlingSquad.length);
  const keeperOvr = bowlSetup.keeper?.keepingOvr ?? 72;
  const batCaptainAura = ((batSetup.captain?.temperament ?? 78) - 75) * 0.16;
  const bowlCaptainAura = ((bowlSetup.captain?.temperament ?? 78) - 75) * 0.16;

  const batMap = new Map<string, BattingScorecardRow>();
  for (const p of battingOrder) {
    batMap.set(p.id, {
      playerId: p.id,
      name: p.name,
      isImpactSub: lockedBatSub?.inPlayer.id === p.id || undefined,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      dismissal: 'not out',
    });
  }

  const rt: InningsRuntimeState = {
    battingTeam,
    bowlingTeam,
    isSecondInnings,
    targetRuns,
    batSetup,
    bowlSetup,
    battingOrder,
    bowlingSquad,
    rankedBowlers,
    avgFielding,
    keeperOvr,
    batCaptainAura,
    bowlCaptainAura,
    batContextShift: battingTeam.id === session.controlState.homeTeam.id ? session.homeEdgeShift : session.awayEdgeShift,
    bowlContextShift: bowlingTeam.id === session.controlState.homeTeam.id ? session.homeEdgeShift : session.awayEdgeShift,
    batMap,
    bowlMap: new Map<string, BowlingScorecardRow>(),
    ballsByBowler: new Map<string, number>(),
    totalRuns: 0,
    totalWickets: 0,
    legalBalls: 0,
    wides: 0,
    noballs: 0,
    byes: 0,
    strikerIdx: 0,
    nonStrikerIdx: 1,
    nextBatterIdx: 2,
    batImpactSubTriggered: session.lockedSubByTeam.has(battingTeam.id),
    lastBowlerId: null,
    freeHitNext: false,
    partnershipRuns: 0,
    partnershipBalls: 0,
    fiftyDone: new Set<string>(),
    hundredDone: new Set<string>(),
    impactSubUsed,
    pendingImpactAnnouncements: [],
    overSummaries: [],
  };

  session.activeInningsRuntime = rt;

  const bowlPlan = getSituationalImpactPlanForTeam(session, bowlingTeam.id, bowlSetup.tactics);
  if (!session.lockedSubByTeam.has(bowlingTeam.id)) {
    const startBowlMatch =
      bowlPlan.enabled &&
      ((!isSecondInnings && bowlPlan.triggerMode === 'INNINGS_1_OVER' && bowlPlan.triggerOver <= 1) ||
        (isSecondInnings &&
          (bowlPlan.triggerMode === 'INNINGS_2_START' ||
            (bowlPlan.triggerMode === 'INNINGS_2_OVER' && bowlPlan.triggerOver <= 1))));

    if (startBowlMatch) {
      applyImpactSubstitutionNow(session, rt, bowlingTeam.id, {
        subInPlayerId: bowlPlan.subInPlayerId,
        subOutPlayerId: bowlPlan.subOutPlayerId,
        preferRole: 'BOWL',
        reasonLabel: isSecondInnings ? 'Bowl Pre-Plan' : 'Start Pre-Plan',
      });
    } else if (!bowlPlan.enabled && bowlSetup.subs.length > 0) {
      const currentBowlers = rt.bowlingSquad.filter((p) => p.bowlingOvr >= 60).length;
      const reservedBowlIds = getPlannedBowlerIds(
        bowlSetup.tactics.overBowlerPlan,
        1,
        session.controlState.maxOversPerSide
      );
      const replaceTarget = [...rt.bowlingSquad]
        .filter((p) => p.id !== bowlSetup.keeper?.id && p.bowlingOvr < 55 && !reservedBowlIds.has(p.id))
        .sort((a, b) => a.bowlingOvr - b.bowlingOvr)[0];
      const subPool = [
        ...bowlSetup.subs,
        ...bowlingTeam.roster
          .map((r) => r.player)
          .filter((p) => reservedBowlIds.has(p.id) && !bowlSetup.subs.some((s) => s.id === p.id)),
      ];
      const bestSubBowler = replaceTarget
        ? subPool
            .filter((s) => canIntroduceImpactSub(rt.bowlingSquad, s, replaceTarget, 0))
            .sort((a, b) => {
              const aRes = reservedBowlIds.has(a.id) ? 1 : 0;
              const bRes = reservedBowlIds.has(b.id) ? 1 : 0;
              if (aRes !== bRes) return bRes - aRes;
              return b.bowlingOvr - a.bowlingOvr;
            })[0]
        : undefined;
      const isPlannedSubBowler = Boolean(bestSubBowler && reservedBowlIds.has(bestSubBowler.id));
      const shouldAutoBowl =
        isPlannedSubBowler ||
        bowlSetup.tactics.impactSubMode === 'EXTRA_BOWLER' ||
        (bowlSetup.tactics.impactSubMode === 'AUTO' && (isSecondInnings || currentBowlers < 5));
      if (shouldAutoBowl && bestSubBowler && replaceTarget && (isPlannedSubBowler || bestSubBowler.bowlingOvr >= 68)) {
        applyImpactSubstitutionNow(session, rt, bowlingTeam.id, {
          subInPlayerId: bestSubBowler.id,
          subOutPlayerId: replaceTarget.id,
          preferRole: 'BOWL',
          reasonLabel: isPlannedSubBowler ? 'Planned Impact Overs' : 'Smart Auto Bowl Sub',
        });
      }
    }
  }

  const batPlan = getSituationalImpactPlanForTeam(session, battingTeam.id, batSetup.tactics);
  if (!session.lockedSubByTeam.has(battingTeam.id) && batPlan.enabled) {
    const startBatMatch =
      (!isSecondInnings && batPlan.triggerMode === 'INNINGS_1_OVER' && batPlan.triggerOver <= 1) ||
      (isSecondInnings &&
        (batPlan.triggerMode === 'INNINGS_2_START' ||
          (batPlan.triggerMode === 'INNINGS_2_OVER' && batPlan.triggerOver <= 1)));
    if (startBatMatch) {
      applyImpactSubstitutionNow(session, rt, battingTeam.id, {
        subInPlayerId: batPlan.subInPlayerId,
        subOutPlayerId: batPlan.subOutPlayerId,
        preferRole: 'BAT',
        reasonLabel: isSecondInnings ? '2nd Innings Bat Plan' : 'Start Pre-Plan',
        targetBatPos: batPlan.targetBatPos,
      });
    }
  }

  return rt;
}

function adjustFieldingCredit(
  tracker: Map<string, FieldingCredit>,
  teamId: string,
  player: CricketPlayer,
  kind: 'CATCH' | 'STUMPING' | 'RUN_OUT',
  delta: 1 | -1
) {
  const existing = tracker.get(player.id) || {
    playerId: player.id,
    name: player.name,
    teamId,
    catches: 0,
    stumpings: 0,
    runOuts: 0,
  };
  if (kind === 'CATCH') existing.catches = Math.max(0, existing.catches + delta);
  else if (kind === 'STUMPING') existing.stumpings = Math.max(0, existing.stumpings + delta);
  else existing.runOuts = Math.max(0, existing.runOuts + delta);
  tracker.set(player.id, existing);
}

export function prepareOverRuntime(
  rt: InningsRuntimeState,
  session: MatchSessionRuntime,
  over: number
): OverRuntimeContext {
  session.controlState.currentOver = over;

  const overTriggerMode = rt.isSecondInnings ? 'INNINGS_2_OVER' : 'INNINGS_1_OVER';
  const bowlPlan = getSituationalImpactPlanForTeam(session, rt.bowlingTeam.id, rt.bowlSetup.tactics);
  if (
    !session.lockedSubByTeam.has(rt.bowlingTeam.id) &&
    bowlPlan.enabled &&
    bowlPlan.triggerMode === overTriggerMode &&
    over >= bowlPlan.triggerOver
  ) {
    applyImpactSubstitutionNow(session, rt, rt.bowlingTeam.id, {
      subInPlayerId: bowlPlan.subInPlayerId,
      subOutPlayerId: bowlPlan.subOutPlayerId,
      preferRole: 'BOWL',
      reasonLabel: `Over ${over} Plan`,
    });
  }

  const batPlan = getSituationalImpactPlanForTeam(session, rt.battingTeam.id, rt.batSetup.tactics);
  if (
    !session.lockedSubByTeam.has(rt.battingTeam.id) &&
    !rt.batImpactSubTriggered &&
    batPlan.enabled &&
    batPlan.triggerMode === overTriggerMode &&
    over >= batPlan.triggerOver
  ) {
    applyImpactSubstitutionNow(session, rt, rt.battingTeam.id, {
      subInPlayerId: batPlan.subInPlayerId,
      subOutPlayerId: batPlan.subOutPlayerId,
      preferRole: 'BAT',
      reasonLabel: `Over ${over} Plan`,
      targetBatPos: batPlan.targetBatPos,
    });
  }

  const bowlOv = session.controlState.overridesByTeamId.get(rt.bowlingTeam.id);
  const livePickedId = bowlOv?.nextBowlerId || null;
  if (bowlOv) bowlOv.nextBowlerId = null;
  const plannedOverBowlerId = rt.bowlSetup.tactics.overBowlerPlan?.[String(over)] || null;

  // If coach pre-assigned Over N to an Impact Bench bowler (without disabling Auto Impact), bring them in on time!
  if (
    plannedOverBowlerId &&
    !rt.bowlingSquad.some((p) => p.id === plannedOverBowlerId) &&
    !session.lockedSubByTeam.has(rt.bowlingTeam.id) &&
    (!bowlPlan.enabled || bowlPlan.triggerMode === 'AUTO' || bowlPlan.subInPlayerId === plannedOverBowlerId)
  ) {
    const benchPool = rt.bowlingTeam.roster.map((r) => r.player).filter((p) => !rt.bowlingSquad.some((x) => x.id === p.id));
    if (benchPool.some((s) => s.id === plannedOverBowlerId)) {
      applyImpactSubstitutionNow(session, rt, rt.bowlingTeam.id, {
        subInPlayerId: plannedOverBowlerId,
        subOutPlayerId: bowlPlan.subOutPlayerId,
        preferRole: 'BOWL',
        reasonLabel: `Over ${over} Bowler Plan`,
      });
    }
  }
  const creaseStriker = rt.battingOrder[rt.strikerIdx];
  const creaseNonStriker = rt.battingOrder[rt.nonStrikerIdx];
  const matchupTriggerBatter =
    (creaseStriker && rt.bowlSetup.tactics.matchupPlans?.[creaseStriker.id]?.preferredBowlerId ? creaseStriker : null) ||
    (creaseNonStriker && rt.bowlSetup.tactics.matchupPlans?.[creaseNonStriker.id]?.preferredBowlerId ? creaseNonStriker : null);
  const matchupCandidateId = matchupTriggerBatter
    ? rt.bowlSetup.tactics.matchupPlans?.[matchupTriggerBatter.id]?.preferredBowlerId || null
    : null;
  const matchupBowlerId =
    matchupCandidateId &&
    canUseMatchupBowler(
      matchupCandidateId,
      rt.bowlingSquad,
      rt.ballsByBowler,
      rt.lastBowlerId,
      over,
      session.controlState.maxOversPerSide,
      rt.bowlSetup.tactics.overBowlerPlan
    )
      ? matchupCandidateId
      : null;
  const preferredId = livePickedId || plannedOverBowlerId || matchupBowlerId;

  const effTactics = { ...rt.bowlSetup.tactics };
  if (bowlOv?.bowlPlan) {
    if (over <= 6) effTactics.powerplayBowl = bowlOv.bowlPlan;
    else if (over <= 15) effTactics.middleBowl = bowlOv.bowlPlan;
    else effTactics.deathBowl = bowlOv.bowlPlan;
  }

  const bowler = chooseBowlerForOver(
    rt.rankedBowlers,
    rt.ballsByBowler,
    rt.lastBowlerId,
    over,
    session.controlState.pitchType,
    effTactics,
    session.controlState.maxOversPerSide,
    preferredId,
    session.controlState.conditionsByPlayerId,
    rt.bowlingSquad
  );
  rt.lastBowlerId = bowler.id;

  if (!rt.bowlMap.has(bowler.id)) {
    rt.bowlMap.set(bowler.id, {
      playerId: bowler.id,
      name: bowler.name,
      isImpactSub: rt.impactSubUsed?.includes(bowler.name),
      balls: 0,
      maidens: 0,
      runsConceded: 0,
      wickets: 0,
    });
  }

  const ppOvers = getPowerplayOversCount(session.controlState.maxOversPerSide);
  const isPowerplay = over <= ppOvers;
  const isSpin = bowler.bowlingCategory === 'SPIN';
  const resolvedPlan = resolvePlannedOverTactics({
    tactics: rt.bowlSetup.tactics,
    overNumber: over,
    maxOversPerSide: session.controlState.maxOversPerSide,
    bowler,
  });
  const strikerMatchupStart = creaseStriker ? rt.bowlSetup.tactics.matchupPlans?.[creaseStriker.id] : undefined;
  const matchupField =
    !bowlOv?.manualFieldHold && strikerMatchupStart?.fieldSetting && strikerMatchupStart.fieldSetting !== 'FOLLOW_PHASE'
      ? strikerMatchupStart.fieldSetting
      : null;
  const matchupLine =
    !bowlOv?.manualLineHold && strikerMatchupStart?.bowlingLine && strikerMatchupStart.bowlingLine !== 'FOLLOW_PHASE'
      ? strikerMatchupStart.bowlingLine
      : null;
  const prevField = bowlOv?.fieldSetting || rt.bowlSetup.tactics.fieldSetting || 'STANDARD';
  const baseFieldKey: FieldPresetKey = bowlOv?.manualFieldHold
    ? bowlOv.fieldSetting
    : resolvedPlan.fieldSetting;
  const baseLineKey: BowlingLinePlan =
    bowlOv?.manualLineHold && bowlOv.bowlingLine
      ? bowlOv.bowlingLine
      : resolvedPlan.bowlingLine;
  const fieldKey: FieldPresetKey = matchupField || baseFieldKey;
  const lineKey: BowlingLinePlan = matchupLine || baseLineKey;
  if (bowlOv) {
    if (!bowlOv.manualFieldHold) {
      bowlOv.previousFieldSetting = prevField;
      bowlOv.fieldSetting = baseFieldKey;
    }
    if (!bowlOv.manualLineHold) {
      bowlOv.bowlingLine = baseLineKey;
    }
  }
  const baseTacticsSource =
    bowlOv?.manualFieldHold || bowlOv?.manualLineHold
      ? '✋ On-Spot Override'
      : resolvedPlan.fieldSource === 'PER_BOWLER' || resolvedPlan.lineSource === 'PER_BOWLER'
      ? '📋 Pre-Plan (Bowler)'
      : resolvedPlan.fieldSource === 'BOWLER_TYPE' || resolvedPlan.lineSource === 'BOWLER_TYPE'
      ? `📋 Pre-Plan (${isSpin ? 'Spin' : 'Pace'})`
      : `📋 Pre-Plan (${resolvedPlan.phase})`;
  const tacticsSource =
    matchupField || matchupLine || (matchupBowlerId && bowler.id === matchupBowlerId)
      ? `⚔️ Matchup vs ${matchupTriggerBatter?.name.split(' ').slice(-1)[0] || creaseStriker?.name.split(' ').slice(-1)[0] || 'Batter'}`
      : baseTacticsSource;
  const tacEval = evaluateFieldAndLineTactics(fieldKey, lineKey, isPowerplay, isSpin);
  const ballAge = getBallAgeEffects({
    over,
    maxOversPerSide: session.controlState.maxOversPerSide,
    isSpin,
    paceSpeed: bowler.paceSpeed,
    paceSwing: bowler.paceSwing,
    paceDeath: bowler.paceDeath,
  });

  return {
    over,
    bowler,
    bRow: rt.bowlMap.get(bowler.id)!,
    overRuns: 0,
    overWickets: 0,
    ballsInOver: 0,
    overHighlights: [],
    overBalls: [],
    ballTokens: [],
    fieldPresetUsed: fieldKey,
    bowlingLineUsed: lineKey,
    baseFieldPreset: baseFieldKey,
    baseBowlingLine: baseLineKey,
    baseTacticsSource,
    tacticsSource,
    isPowerplay,
    ballAgeBadge: ballAge.badgeText,
    tacticalSynergyNote: tacEval.synergyNote,
  };
}

export function executeNextDelivery(
  rt: InningsRuntimeState,
  overCtx: OverRuntimeContext,
  session: MatchSessionRuntime
): DeliveryStepOutput {
  const { over, bowler, bRow } = overCtx;
  const ctrl = session.controlState;
  let pendingMilestoneAlert: string | undefined;

  if (!rt.batImpactSubTriggered && !session.lockedSubByTeam.has(rt.battingTeam.id) && rt.batSetup.subs.length > 0) {
    const batPlan = getSituationalImpactPlanForTeam(session, rt.battingTeam.id, rt.batSetup.tactics);
    if (batPlan.enabled && batPlan.triggerMode === 'AT_WICKETS' && rt.totalWickets >= batPlan.triggerWickets) {
      const subRes = applyImpactSubstitutionNow(session, rt, rt.battingTeam.id, {
        subInPlayerId: batPlan.subInPlayerId,
        subOutPlayerId: batPlan.subOutPlayerId,
        preferRole: 'BAT',
        reasonLabel: `${rt.totalWickets} Wkts Plan`,
        targetBatPos: batPlan.targetBatPos,
      });
      if (subRes.applied && subRes.announcement) {
        pendingMilestoneAlert = subRes.announcement;
        overCtx.overHighlights.push(pendingMilestoneAlert);
      }
    } else if (
      !batPlan.enabled &&
      (rt.batSetup.tactics.impactSubMode === 'BAT_DEEP' ||
        (rt.batSetup.tactics.impactSubMode === 'AUTO' &&
          ((rt.totalWickets >= 4 && over <= 16) || (rt.isSecondInnings && (rt.targetRuns ?? 0) >= 180 && rt.totalWickets >= 3))))
    ) {
      let replaceSlot = -1;
      let lowestBat = 999;
      for (let i = rt.nextBatterIdx; i < rt.battingOrder.length; i++) {
        const candOut = rt.battingOrder[i];
        if (!rt.isSecondInnings && candOut.bowlingOvr >= 60) continue;
        if (candOut.battingOvr < lowestBat) {
          lowestBat = candOut.battingOvr;
          replaceSlot = i;
        }
      }
      const replaceTarget = replaceSlot >= 0 ? rt.battingOrder[replaceSlot] : undefined;
      const bestBatSub = replaceTarget
        ? [...rt.batSetup.subs]
            .filter((s) => !rt.batMap.has(s.id) && canIntroduceImpactSub(rt.battingOrder, s, replaceTarget, 0))
            .sort((a, b) => b.battingOvr - a.battingOvr)[0]
        : undefined;
      if (replaceTarget && bestBatSub && bestBatSub.battingOvr >= 70 && bestBatSub.battingOvr > lowestBat) {
        const subRes = applyImpactSubstitutionNow(session, rt, rt.battingTeam.id, {
          subInPlayerId: bestBatSub.id,
          subOutPlayerId: replaceTarget.id,
          preferRole: 'BAT',
          reasonLabel: 'Smart Auto Bat Sub',
        });
        if (subRes.applied && subRes.announcement) {
          pendingMilestoneAlert = subRes.announcement;
          overCtx.overHighlights.push(pendingMilestoneAlert);
        }
      }
    }
  }

  const striker = rt.battingOrder[rt.strikerIdx];
  const nonStriker = rt.battingOrder[rt.nonStrikerIdx] || striker;
  const sRow = rt.batMap.get(striker.id)!;
  const nsRow = rt.batMap.get(nonStriker.id) || sRow;
  const phase: 'PP' | 'MID' | 'DEATH' = over <= 6 ? 'PP' : over <= 15 ? 'MID' : 'DEATH';
  const isSpin = bowler.bowlingCategory === 'SPIN';
  const wx = getWeatherSkillAdjustments(ctrl.weather, rt.isSecondInnings, isSpin, phase);
  const figNow = () => `${formatOversFromBalls(bRow.balls)}-${bRow.maidens}-${bRow.runsConceded}-${bRow.wickets}`;

  const bowlerCtrl = isSpin ? bowler.spinControl : (bowler.paceSwing + bowler.paceDeath) / 2;
  const bowlOv = ctrl.overridesByTeamId.get(rt.bowlingTeam.id);
  const strikerMatchup = rt.bowlSetup.tactics.matchupPlans?.[striker.id];
  const baseFieldKey = bowlOv?.manualFieldHold ? bowlOv.fieldSetting : overCtx.baseFieldPreset;
  const baseLineKey = bowlOv?.manualLineHold && bowlOv.bowlingLine ? bowlOv.bowlingLine : overCtx.baseBowlingLine;
  const hasMatchupField = Boolean(!bowlOv?.manualFieldHold && strikerMatchup?.fieldSetting && strikerMatchup.fieldSetting !== 'FOLLOW_PHASE');
  const hasMatchupLine = Boolean(!bowlOv?.manualLineHold && strikerMatchup?.bowlingLine && strikerMatchup.bowlingLine !== 'FOLLOW_PHASE');
  const activeFieldKey = hasMatchupField ? (strikerMatchup!.fieldSetting as FieldPresetKey) : baseFieldKey;
  overCtx.fieldPresetUsed = activeFieldKey;
  const activeLineKey = hasMatchupLine ? (strikerMatchup!.bowlingLine as BowlingLinePlan) : baseLineKey;
  overCtx.bowlingLineUsed = activeLineKey;
  if (hasMatchupField || hasMatchupLine) {
    overCtx.tacticsSource = `⚔️ Matchup vs ${striker.name.split(' ').slice(-1)[0]}`;
  } else if (!overCtx.tacticsSource?.startsWith('⚔️')) {
    overCtx.tacticsSource = overCtx.baseTacticsSource;
  }
  const ppCount = getPowerplayOversCount(ctrl.maxOversPerSide);
  overCtx.isPowerplay = over <= ppCount;
  const tacEval = evaluateFieldAndLineTactics(activeFieldKey, activeLineKey, overCtx.isPowerplay, isSpin);
  overCtx.tacticalSynergyNote = tacEval.synergyNote;
  const ballAge = getBallAgeEffects({
    over,
    maxOversPerSide: ctrl.maxOversPerSide,
    isSpin,
    paceSpeed: bowler.paceSpeed,
    paceSwing: bowler.paceSwing,
    paceDeath: bowler.paceDeath,
  });
  overCtx.ballAgeBadge = ballAge.badgeText;

  const extraProb = clamp(
    (0.050 - (bowlerCtrl - 65) * 0.0005 + wx.extraRateAdd + tacEval.wideRateAdd) * ctrl.umpireWideMult,
    0.02,
    0.085
  );
  if (Math.random() < extraProb) {
    const isNoBall = Math.random() < 0.22;
    const tok = isNoBall ? 'NB' : 'WD';
    if (isNoBall) {
      rt.noballs++;
      rt.freeHitNext = true;
      overCtx.overHighlights.push(`No-ball! Free Hit coming up`);
    } else {
      rt.wides++;
    }
    rt.totalRuns += 1;
    overCtx.overRuns += 1;
    rt.partnershipRuns += 1;
    bRow.runsConceded += 1;
    overCtx.ballTokens.push(tok);
    const ballEvent: BallEvent = {
      overNumber: over,
      ballLabel: `${over - 1}.${overCtx.ballsInOver + 1}${tok.toLowerCase()}`,
      token: tok,
      runsOnBall: 1,
      isWicket: false,
      isBoundary: false,
      isExtra: true,
      actorBatterName: striker.name,
      actorBattingHand: striker.battingHand,
      strikerName: striker.name,
      strikerRunsAfter: sRow.runs,
      strikerBallsAfter: sRow.balls,
      nonStrikerName: nonStriker.name,
      nonStrikerRunsAfter: nsRow.runs,
      nonStrikerBallsAfter: nsRow.balls,
      bowlerName: bowler.name,
      bowlerFiguresAfter: figNow(),
      scoreAfter: rt.totalRuns,
      wicketsAfter: rt.totalWickets,
      commentary: buildBallCommentary({ token: tok, runs: 1, bowlerName: bowler.name, batterName: striker.name, isSpin, isFreeHit: false }).text,
      milestoneAlert: pendingMilestoneAlert,
    };
    overCtx.overBalls.push(ballEvent);
    return { extraContinue: true, ballEvent, drsCandidate: null };
  }

  overCtx.ballsInOver++;
  rt.legalBalls++;
  rt.partnershipBalls++;
  bRow.balls++;
  rt.ballsByBowler.set(bowler.id, (rt.ballsByBowler.get(bowler.id) ?? 0) + 1);
  sRow.balls++;
  const ballLabel = `${over - 1}.${overCtx.ballsInOver}`;
  const wasFreeHit = rt.freeHitNext;

  const batOv = ctrl.overridesByTeamId.get(rt.battingTeam.id);
  const strikerPlan = rt.batSetup.tactics.batterPlans?.[striker.id];
  const phaseBatMode =
    phase === 'PP' ? rt.batSetup.tactics.powerplayBat : phase === 'MID' ? rt.batSetup.tactics.middleBat : rt.batSetup.tactics.deathBat;
  const activeBatMode =
    batOv?.batAggression ||
    (strikerPlan?.tempo && strikerPlan.tempo !== 'FOLLOW_PHASE' ? strikerPlan.tempo : phaseBatMode);

  const bowlerIndivPlan = rt.bowlSetup.tactics.bowlerPlans?.[bowler.id]?.bowlPlan;
  const phaseBowlPlan =
    phase === 'PP' ? rt.bowlSetup.tactics.powerplayBowl : phase === 'MID' ? rt.bowlSetup.tactics.middleBowl : rt.bowlSetup.tactics.deathBowl;
  const activeBowlPlan =
    bowlOv?.bowlPlan ||
    (bowlerIndivPlan && bowlerIndivPlan !== 'FOLLOW_PHASE' ? bowlerIndivPlan : phaseBowlPlan);

  const strikerCond = ctrl.conditionsByPlayerId.get(striker.id);
  const bowlerCond = ctrl.conditionsByPlayerId.get(bowler.id);
  const eyeInShift = sRow.balls <= 3 ? -1.5 : sRow.balls >= 12 ? 2.0 : 0;

  const batTactic = getAggressionFactor(activeBatMode);

  let intentRunShift = 0;
  let intentWicketShift = 0;
  let intentSkillBonus = 0;
  let intentBoundaryMult = 1.0;
  let intentWicketMult = 1.0;
  let intentOneTwoMult = 1.0;
  switch (strikerPlan?.intent) {
    case 'ROTATE_STRIKE':
      intentWicketMult = 0.88;
      intentOneTwoMult = 1.14;
      intentBoundaryMult = 0.92;
      break;
    case 'TARGET_PACE':
      if (!isSpin) {
        intentSkillBonus = 3.0;
        intentBoundaryMult = 1.10;
        intentWicketMult = 1.06;
      }
      break;
    case 'TARGET_SPIN':
      if (isSpin) {
        intentSkillBonus = 3.0;
        intentBoundaryMult = 1.12;
        intentWicketMult = 1.06;
      }
      break;
    case 'FINISH_DEATH':
      if (phase === 'DEATH') {
        intentRunShift = 0.10;
        intentBoundaryMult = 1.14;
      } else {
        intentRunShift = -0.06;
        intentWicketShift = -0.12;
      }
      break;
    default:
      break;
  }

  let chaseAggression = 0;
  const totalBallsMatch = ctrl.maxOversPerSide * 6;
  if (rt.isSecondInnings && rt.targetRuns !== null) {
    const runsNeeded = rt.targetRuns - rt.totalRuns;
    const ballsLeft = Math.max(1, totalBallsMatch - rt.legalBalls);
    const rrr = (runsNeeded / ballsLeft) * 6;
    if (rrr > 11.5) chaseAggression = 0.14;
    else if (rrr > 9.5) chaseAggression = 0.07;
    else if (rrr < 6.5) chaseAggression = -0.07;
  }

  // === 80%+ STAT-DRIVEN CORE MATCHUP (+ 5-Tier Condition & Ball-Aging Physics) ===
  const batterVsType = isSpin ? striker.batVsSpin : striker.batVsPace;
  const batterSkill =
    batterVsType * 0.45 +
    (striker.batTiming + (strikerCond?.timingShift ?? 0) + ballAge.batterTimingBonus) * 0.3 +
    striker.batPower * 0.15 +
    (striker.temperament + rt.batCaptainAura) * 0.1 +
    (strikerCond?.skillShift ?? 0) +
    eyeInShift +
    intentSkillBonus +
    rt.batContextShift;

  let bowlerSkill: number;
  if (isSpin) {
    bowlerSkill =
      bowler.spinTurn * 0.52 +
      bowler.spinControl * 0.4 +
      (bowler.temperament + rt.bowlCaptainAura) * 0.08;
    if (ctrl.pitchType === 'SPIN_TURNER' && over >= 5) bowlerSkill += 4.5;
    if (activeBowlPlan === 'SPIN_CHOKE' && phase === 'MID') bowlerSkill += 2.2;
  } else {
    bowlerSkill =
      bowler.paceSpeed * 0.33 +
      (phase === 'PP' ? bowler.paceSwing * 0.47 : bowler.paceSwing * 0.25) +
      (phase === 'DEATH' ? bowler.paceDeath * 0.47 : bowler.paceDeath * 0.28) +
      (bowler.temperament + rt.bowlCaptainAura) * 0.08;
    if (ctrl.pitchType === 'PACE_BOUNCE') bowlerSkill += phase === 'PP' ? 4.5 : 2.0;
    if (activeBowlPlan === 'YORKER_DEATH' && phase === 'DEATH') bowlerSkill += 2.5;
  }

  if (ctrl.pitchType === 'FLAT_HIGHWAY') bowlerSkill -= 4.2;
  if (phase === 'DEATH' && bowler.fitness < 80) bowlerSkill -= (80 - bowler.fitness) * 0.2;
  bowlerSkill += wx.bowlerShift + ballAge.bowlerSkillShift + (bowlerCond?.skillShift ?? 0) + rt.bowlContextShift;

  const edge = clamp(((batterSkill - bowlerSkill) * 2.1) / 100, -0.62, 0.62);

  const phaseWicketMult = phase === 'PP' ? 0.90 : phase === 'MID' ? 0.92 : 1.24;
  const phaseBoundaryMult = phase === 'PP' ? 1.18 : phase === 'MID' ? 0.90 : 1.40;
  const pitchRunMult = (ctrl.pitchType === 'FLAT_HIGHWAY' ? 1.09 : ctrl.pitchType === 'BALANCED' ? 1.0 : 0.96) * wx.runMult;
  const pitchWicketMult = ctrl.pitchType === 'FLAT_HIGHWAY' ? 0.85 : 1.02;

  const bowlPlanBoundaryMult = activeBowlPlan === 'CONTAIN' ? 0.94 : activeBowlPlan === 'WICKET_HUNT' ? 1.05 : 1.0;
  const bowlPlanWicketMult = activeBowlPlan === 'WICKET_HUNT' ? 1.08 : activeBowlPlan === 'CONTAIN' ? 0.95 : 1.0;

  const fieldingSave = (rt.avgFielding - 78) * 0.0024 + tacEval.singleSave;
  const aggTotal = batTactic.runBoost + intentRunShift + chaseAggression;

  const wWicket = rt.freeHitNext
    ? 0.004
    : clamp(
        (0.041 - edge * 0.056 + (batTactic.wicketRisk + intentWicketShift) * 0.024 + chaseAggression * 0.020 + fieldingSave * 0.45) *
          phaseWicketMult *
          pitchWicketMult *
          tacEval.wicketMult *
          bowlPlanWicketMult *
          intentWicketMult *
          (strikerCond?.wicketRiskMult ?? 1.0) *
          (0.95 + 0.05 * ctrl.umpireLbwMult),
        0.012,
        0.135
      );

  const powerFactor = (striker.batPower - 70) / 100;
  const timingFactor = (striker.batTiming + (strikerCond?.timingShift ?? 0) - 70) / 100;

  const wSix = clamp(
    (0.066 + powerFactor * 0.064 + edge * 0.072 + aggTotal * 0.08) *
      phaseBoundaryMult *
      pitchRunMult *
      tacEval.sixMult *
      ballAge.sixMult *
      bowlPlanBoundaryMult *
      intentBoundaryMult *
      (rt.freeHitNext ? 1.5 : 1),
    0.012,
    0.22
  );
  const wFour = clamp(
    (0.118 + timingFactor * 0.054 + edge * 0.086 + aggTotal * 0.07 - fieldingSave) *
      phaseBoundaryMult *
      pitchRunMult *
      tacEval.boundaryMult *
      ballAge.boundaryMult *
      bowlPlanBoundaryMult *
      intentBoundaryMult *
      (rt.freeHitNext ? 1.35 : 1),
    0.03,
    0.27
  );
  const wThree = 0.006;
  const wTwo = clamp((0.072 + (striker.fitness - 75) * 0.001 - fieldingSave * 0.5) * intentOneTwoMult, 0.03, 0.13);
  const wOne = clamp((0.365 + timingFactor * 0.08 + edge * 0.095) * intentOneTwoMult, 0.22, 0.52);
  const wDot = clamp(1.0 - (wWicket + wSix + wFour + wThree + wTwo + wOne), 0.10, 0.55);

  rt.freeHitNext = false;

  const outcome = pickWeighted([
    { item: 'W', weight: wWicket },
    { item: '6', weight: wSix },
    { item: '4', weight: wFour },
    { item: '3', weight: wThree },
    { item: '2', weight: wTwo },
    { item: '1', weight: wOne },
    { item: '0', weight: wDot },
  ]);

  let byeScoredOnDot = false;
  if (outcome === '0' && Math.random() < clamp(0.015 - (rt.keeperOvr - 75) * 0.0005, 0.003, 0.025)) {
    rt.byes += 1;
    rt.totalRuns += 1;
    overCtx.overRuns += 1;
    rt.partnershipRuns += 1;
    byeScoredOnDot = true;
  }

  if (outcome === 'W') {
    const prevStrikerIdx = rt.strikerIdx;
    const prevNextBatterIdx = rt.nextBatterIdx;
    const prevPartnershipRuns = rt.partnershipRuns;
    const prevPartnershipBalls = rt.partnershipBalls;
    const prevOutRuns = sRow.runs;
    const prevOutBalls = sRow.balls;

    rt.totalWickets++;
    overCtx.overWickets++;
    sRow.out = true;
    const isRunOut = Math.random() < 0.08;
    if (!isRunOut) bRow.wickets++;

    const fielder = pickWeighted(rt.bowlingSquad.map((f) => ({ item: f, weight: Math.max(10, f.fieldingOvr) })));
    let wicketKind: WicketKind = 'CAUGHT';
    let caughtBehindKeeper = false;
    let creditPlayerId: string | undefined;
    let creditKind: 'CATCH' | 'STUMPING' | undefined;

    let catchSpotIdx: number | undefined;
    let catchPositionLabel: string | undefined;

    if (isRunOut) {
      wicketKind = 'RUN_OUT';
      sRow.dismissal = `run out (${fielder.name})`;
      adjustFieldingCredit(session.fieldingTracker, rt.bowlingTeam.id, fielder, 'RUN_OUT', 1);
    } else if (isSpin && Math.random() < clamp(0.14 + (rt.keeperOvr - 75) * 0.005, 0.05, 0.25)) {
      wicketKind = 'STUMPED';
      const wk = rt.bowlSetup.keeper || fielder;
      sRow.dismissal = `st ${wk.name} b ${bowler.name}`;
      adjustFieldingCredit(session.fieldingTracker, rt.bowlingTeam.id, wk, 'STUMPING', 1);
      creditPlayerId = wk.id;
      creditKind = 'STUMPING';
    } else if (!isSpin && Math.random() < clamp(0.28 + (activeLineKey === 'STUMP_TO_STUMP' ? 0.14 : activeLineKey === 'FOURTH_STUMP_OFFSIDE' ? -0.05 : 0), 0.10, 0.48)) {
      wicketKind = 'BOWLED';
      sRow.dismissal = `b ${bowler.name}`;
    } else if (Math.random() < clamp(0.16 * ctrl.umpireLbwMult + (activeLineKey === 'STUMP_TO_STUMP' ? 0.12 : 0), 0.08, 0.36)) {
      wicketKind = 'LBW';
      sRow.dismissal = `lbw b ${bowler.name}`;
    } else {
      wicketKind = 'CAUGHT';
      caughtBehindKeeper = !isSpin && Math.random() < clamp(0.24 + (activeLineKey === 'FOURTH_STUMP_OFFSIDE' ? 0.14 : 0), 0.12, 0.45) && Boolean(rt.bowlSetup.keeper);
      const catcher = caughtBehindKeeper && rt.bowlSetup.keeper ? rt.bowlSetup.keeper : fielder;
      sRow.dismissal = `c ${catcher.name} b ${bowler.name}`;
      adjustFieldingCredit(session.fieldingTracker, rt.bowlingTeam.id, catcher, 'CATCH', 1);
      creditPlayerId = catcher.id;
      creditKind = 'CATCH';
      if (caughtBehindKeeper) {
        catchPositionLabel = 'WK';
      } else {
        const effSpots = resolveEffectiveFieldSpots(overCtx.fieldPresetUsed, overCtx.isPowerplay).spots;
        catchSpotIdx = Math.floor(Math.random() * effSpots.length);
        catchPositionLabel = effSpots[catchSpotIdx]?.label;
      }
    }

    const outSummary = `☝️ ${striker.name} ${sRow.runs}(${sRow.balls}) — ${sRow.dismissal}`;
    overCtx.overHighlights.push(outSummary);
    overCtx.ballTokens.push('W');
    const ballComm = buildBallCommentary({
      token: 'W',
      runs: 0,
      bowlerName: bowler.name,
      batterName: striker.name,
      isSpin,
      isFreeHit: wasFreeHit,
      dismissal: `${sRow.dismissal} (${sRow.runs}(${sRow.balls}))`,
      catchPositionLabel,
    });

    rt.partnershipRuns = 0;
    rt.partnershipBalls = 0;
    if (rt.totalWickets < 10 && rt.nextBatterIdx < rt.battingOrder.length) {
      rt.strikerIdx = rt.nextBatterIdx++;
    }
    const newStriker = rt.battingOrder[rt.strikerIdx] || striker;
    const newSRow = rt.batMap.get(newStriker.id) || sRow;

    const batDrsEligible = (wicketKind === 'LBW' || caughtBehindKeeper) && !wasFreeHit && rt.totalWickets < 10;
    const drsCandidate: DrsAppealCandidate | null = batDrsEligible && Math.random() < 0.45
      ? {
          challengingTeamId: rt.battingTeam.id,
          challengingTeamCode: rt.battingTeam.code,
          appealType: wicketKind === 'LBW' ? 'LBW' : 'CAUGHT_BEHIND',
          umpireInitial: 'OUT',
          batterName: striker.name,
          battingHand: striker.battingHand,
          bowlerName: bowler.name,
        }
      : null;

    const ballEvent: BallEvent = {
      overNumber: over,
      ballLabel,
      token: 'W',
      runsOnBall: 0,
      isWicket: true,
      wicketKind,
      isBoundary: false,
      isExtra: false,
      actorBatterName: striker.name,
      actorBattingHand: striker.battingHand,
      catchSpotIdx,
      strikerName: newStriker.name,
      strikerRunsAfter: newSRow.runs,
      strikerBallsAfter: newSRow.balls,
      nonStrikerName: nonStriker.name,
      nonStrikerRunsAfter: nsRow.runs,
      nonStrikerBallsAfter: nsRow.balls,
      bowlerName: bowler.name,
      bowlerFiguresAfter: figNow(),
      scoreAfter: rt.totalRuns,
      wicketsAfter: rt.totalWickets,
      commentary: ballComm.text,
      milestoneAlert: pendingMilestoneAlert,
    };
    overCtx.overBalls.push(ballEvent);

    return {
      extraContinue: false,
      ballEvent,
      drsCandidate,
      undoWicketState: {
        prevStrikerIdx,
        prevNextBatterIdx,
        prevPartnershipRuns,
        prevPartnershipBalls,
        prevOutRuns,
        prevOutBalls,
        creditPlayerId,
        creditKind,
        isSpinDelivery: isSpin,
      },
    };
  }

  const runs = Number(outcome);
  rt.totalRuns += runs;
  overCtx.overRuns += runs;
  rt.partnershipRuns += runs;
  sRow.runs += runs;
  bRow.runsConceded += runs;
  if (runs === 4) sRow.fours++;
  if (runs === 6) sRow.sixes++;

  if (sRow.runs >= 100 && !rt.hundredDone.has(striker.id)) {
    rt.hundredDone.add(striker.id);
    rt.fiftyDone.add(striker.id);
    pendingMilestoneAlert = `💯 **CENTURY!** ${striker.name} raises his bat at **${sRow.runs}*(${sRow.balls})**!`;
    overCtx.overHighlights.push(pendingMilestoneAlert);
  } else if (sRow.runs >= 50 && !rt.fiftyDone.has(striker.id)) {
    rt.fiftyDone.add(striker.id);
    pendingMilestoneAlert = `⭐ **FIFTY!** ${striker.name} reaches **${sRow.runs}*(${sRow.balls})**!`;
    overCtx.overHighlights.push(pendingMilestoneAlert);
  }

  const bowlDrsCandidate: DrsAppealCandidate | null =
    outcome === '0' && !byeScoredOnDot && !wasFreeHit && rt.totalWickets < 10 && Math.random() < 0.10
      ? {
          challengingTeamId: rt.bowlingTeam.id,
          challengingTeamCode: rt.bowlingTeam.code,
          appealType: !isSpin && Math.random() < 0.42 ? 'CAUGHT_BEHIND' : 'LBW',
          umpireInitial: 'NOT OUT',
          batterName: striker.name,
          battingHand: striker.battingHand,
          bowlerName: bowler.name,
          catcherOrKeeperName: rt.bowlSetup.keeper?.name || rt.bowlingSquad[0]?.name,
        }
      : null;

  const tok = byeScoredOnDot ? '1b' : runs === 0 ? '•' : String(runs);
  overCtx.ballTokens.push(tok);
  const ballComm: CommentaryResult = byeScoredOnDot
    ? { text: `Slippery bounce beats keeper — **1 bye** stolen by ${striker.name}.` }
    : buildBallCommentary({
        token: tok,
        runs,
        bowlerName: bowler.name,
        batterName: striker.name,
        isSpin,
        isFreeHit: wasFreeHit,
        forcedAppeal: bowlDrsCandidate?.appealType || null,
      });

  const prevStrikerIdxBeforeSingle = rt.strikerIdx;
  if (runs % 2 === 1) {
    const tmp = rt.strikerIdx;
    rt.strikerIdx = rt.nonStrikerIdx;
    rt.nonStrikerIdx = tmp;
  }

  const curStriker = rt.battingOrder[rt.strikerIdx] || striker;
  const curNs = rt.battingOrder[rt.nonStrikerIdx] || nonStriker;
  const curSRow = rt.batMap.get(curStriker.id) || sRow;
  const curNsRow = rt.batMap.get(curNs.id) || nsRow;

  const ballEvent: BallEvent = {
    overNumber: over,
    ballLabel,
    token: tok,
    runsOnBall: runs + (byeScoredOnDot ? 1 : 0),
    isWicket: false,
    isBoundary: runs === 4 || runs === 6,
    isExtra: byeScoredOnDot,
    actorBatterName: striker.name,
    actorBattingHand: striker.battingHand,
    shotZone: ballComm.shotZone,
    isCloseAppeal: ballComm.isCloseAppeal,
    appealKind: ballComm.appealKind,
    strikerName: curStriker.name,
    strikerRunsAfter: curSRow.runs,
    strikerBallsAfter: curSRow.balls,
    nonStrikerName: curNs.name,
    nonStrikerRunsAfter: curNsRow.runs,
    nonStrikerBallsAfter: curNsRow.balls,
    bowlerName: bowler.name,
    bowlerFiguresAfter: figNow(),
    scoreAfter: rt.totalRuns,
    wicketsAfter: rt.totalWickets,
    commentary: ballComm.text,
    milestoneAlert: pendingMilestoneAlert,
  };
  overCtx.overBalls.push(ballEvent);

  return {
    extraContinue: false,
    ballEvent,
    drsCandidate: bowlDrsCandidate,
    undoWicketState: {
      prevStrikerIdx: prevStrikerIdxBeforeSingle,
      prevNextBatterIdx: rt.nextBatterIdx,
      prevPartnershipRuns: rt.partnershipRuns,
      prevPartnershipBalls: rt.partnershipBalls,
      prevOutRuns: sRow.runs,
      prevOutBalls: sRow.balls,
      isSpinDelivery: isSpin,
    },
  };
}

export function applyDrsVerdictToDelivery(
  rt: InningsRuntimeState,
  overCtx: OverRuntimeContext,
  step: DeliveryStepOutput,
  drsCandidate: DrsAppealCandidate,
  roll: DrsTelemetryRoll,
  session: MatchSessionRuntime
): void {
  const challengingOv = session.controlState.overridesByTeamId.get(drsCandidate.challengingTeamId);
  if (challengingOv && roll.verdict !== 'NOT OUT' && drsCandidate.umpireInitial === 'NOT OUT') {
    // Batting lost review ONLY if verdict === OUT? Wait: in cricket you lose review when overturned fails!
  }
  const keepReview = roll.overturned || roll.verdict === "UMPIRE'S CALL";
  if (challengingOv && !keepReview) {
    challengingOv.drsReviewsLeft = Math.max(0, challengingOv.drsReviewsLeft - 1);
  }

  if (!roll.overturned || !step.undoWicketState) {
    step.ballEvent.milestoneAlert = `📺 **DRS (${drsCandidate.challengingTeamCode}):** ${roll.verdict} — Umpire's decision **STANDS**! (${roll.wickets})`;
    overCtx.overHighlights.push(step.ballEvent.milestoneAlert);
    return;
  }

  const undo = step.undoWicketState;
  const savedBatter = rt.battingOrder[undo.prevStrikerIdx];
  const savedRow = rt.batMap.get(savedBatter.id)!;

  if (drsCandidate.umpireInitial === 'OUT' && roll.verdict === 'NOT OUT') {
    // OVERTURNED TO NOT OUT!
    rt.totalWickets = Math.max(0, rt.totalWickets - 1);
    overCtx.overWickets = Math.max(0, overCtx.overWickets - 1);
    overCtx.bRow.wickets = Math.max(0, overCtx.bRow.wickets - 1);
    savedRow.out = false;
    savedRow.dismissal = 'not out';
    rt.strikerIdx = undo.prevStrikerIdx;
    rt.nextBatterIdx = undo.prevNextBatterIdx;
    rt.partnershipRuns = undo.prevPartnershipRuns;
    rt.partnershipBalls = undo.prevPartnershipBalls;
    if (undo.creditPlayerId && undo.creditKind) {
      const fp = rt.bowlingSquad.find((x) => x.id === undo.creditPlayerId);
      if (fp) adjustFieldingCredit(session.fieldingTracker, rt.bowlingTeam.id, fp, undo.creditKind, -1);
    }
    overCtx.ballTokens[overCtx.ballTokens.length - 1] = '•';
    step.ballEvent.isWicket = false;
    step.ballEvent.wicketKind = undefined;
    step.ballEvent.token = '•';
    step.ballEvent.wicketsAfter = rt.totalWickets;
    step.ballEvent.strikerName = savedBatter.name;
    step.ballEvent.strikerRunsAfter = savedRow.runs;
    step.ballEvent.strikerBallsAfter = savedRow.balls;
    step.ballEvent.bowlerFiguresAfter = `${formatOversFromBalls(overCtx.bRow.balls)}-${overCtx.bRow.maidens}-${overCtx.bRow.runsConceded}-${overCtx.bRow.wickets}`;
    step.ballEvent.milestoneAlert = `📺 **DRS OVERTURNED!** **${savedBatter.name}** survives (**NOT OUT** — ${roll.wickets})!`;
    step.ballEvent.commentary = `🟢 **NOT OUT ON DRS!** ${savedBatter.name} stays on the crease!`;
    overCtx.overHighlights.push(step.ballEvent.milestoneAlert);
  } else if (drsCandidate.umpireInitial === 'NOT OUT' && roll.verdict === 'OUT') {
    // BOWLING TEAM OVERTURNS TO OUT!
    rt.totalWickets++;
    overCtx.overWickets++;
    overCtx.bRow.wickets++;
    savedRow.out = true;
    const isCatch = drsCandidate.appealType === 'CAUGHT_BEHIND';
    const wk = rt.bowlSetup.keeper || rt.bowlingSquad[0];
    savedRow.dismissal = isCatch && wk ? `c ${wk.name} b ${overCtx.bowler.name}` : `lbw b ${overCtx.bowler.name}`;
    if (isCatch && wk) adjustFieldingCredit(session.fieldingTracker, rt.bowlingTeam.id, wk, 'CATCH', 1);

    rt.partnershipRuns = 0;
    rt.partnershipBalls = 0;
    if (rt.totalWickets < 10 && rt.nextBatterIdx < rt.battingOrder.length) {
      rt.strikerIdx = rt.nextBatterIdx++;
    }
    const newStriker = rt.battingOrder[rt.strikerIdx] || savedBatter;
    const newSRow = rt.batMap.get(newStriker.id) || savedRow;

    overCtx.ballTokens[overCtx.ballTokens.length - 1] = 'W';
    step.ballEvent.isWicket = true;
    step.ballEvent.wicketKind = isCatch ? 'CAUGHT' : 'LBW';
    step.ballEvent.token = 'W';
    step.ballEvent.wicketsAfter = rt.totalWickets;
    step.ballEvent.strikerName = newStriker.name;
    step.ballEvent.strikerRunsAfter = newSRow.runs;
    step.ballEvent.strikerBallsAfter = newSRow.balls;
    step.ballEvent.bowlerFiguresAfter = `${formatOversFromBalls(overCtx.bRow.balls)}-${overCtx.bRow.maidens}-${overCtx.bRow.runsConceded}-${overCtx.bRow.wickets}`;
    step.ballEvent.milestoneAlert = `📺 **DRS OVERTURNED!** **OUT!** ${savedBatter.name} departs (${savedRow.dismissal})!`;
    step.ballEvent.commentary = `☝️ **DRS STRIKE!** ${savedBatter.name} given **OUT** on review! (${savedRow.dismissal})`;
    overCtx.overHighlights.push(step.ballEvent.milestoneAlert);
  }
}

export function completeOverRuntime(rt: InningsRuntimeState, overCtx: OverRuntimeContext): OverSnapshot {
  if (overCtx.ballsInOver === 6 && overCtx.overRuns === 0) {
    overCtx.bRow.maidens++;
  }
  const endStriker = rt.battingOrder[rt.strikerIdx];
  const endNs = rt.battingOrder[rt.nonStrikerIdx] || endStriker;
  const endSRow = endStriker ? rt.batMap.get(endStriker.id) : undefined;
  const endNsRow = endNs ? rt.batMap.get(endNs.id) : undefined;

  const snap: OverSnapshot = {
    over: overCtx.over,
    runsInOver: overCtx.overRuns,
    wicketsInOver: overCtx.overWickets,
    scoreAfterOver: rt.totalRuns,
    wicketsAfterOver: rt.totalWickets,
    bowlerId: overCtx.bowler.id,
    bowlerName: overCtx.bowler.name,
    bowlerFigures: `${formatOversFromBalls(overCtx.bRow.balls)}-${overCtx.bRow.maidens}-${overCtx.bRow.runsConceded}-${overCtx.bRow.wickets}`,
    strikerLine: endStriker && endSRow ? `${endStriker.name}* ${endSRow.runs}(${endSRow.balls})` : 'N/A',
    nonStrikerLine: endNs && endNsRow && endNs.id !== endStriker?.id ? `${endNs.name} ${endNsRow.runs}(${endNsRow.balls})` : '',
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
  rt.overSummaries.push(snap);

  const tmp = rt.strikerIdx;
  rt.strikerIdx = rt.nonStrikerIdx;
  rt.nonStrikerIdx = tmp;
  return snap;
}

export function buildInningsResultFromRuntime(rt: InningsRuntimeState): InningsResult {
  return {
    battingTeamId: rt.battingTeam.id,
    battingTeamCode: rt.battingTeam.code,
    battingTeamName: rt.battingTeam.name,
    bowlingTeamId: rt.bowlingTeam.id,
    bowlingTeamCode: rt.bowlingTeam.code,
    runs: rt.totalRuns,
    wickets: rt.totalWickets,
    balls: rt.legalBalls,
    oversDisplay: formatOversFromBalls(rt.legalBalls),
    extras: { wides: rt.wides, noballs: rt.noballs, byes: rt.byes },
    battingCard: rt.battingOrder.map((p) => rt.batMap.get(p.id)!).filter((r) => r.balls > 0 || r.out),
    bowlingCard: Array.from(rt.bowlMap.values()),
    overSummaries: rt.overSummaries,
    impactSubUsed: rt.impactSubUsed,
  };
}

function simulateInningsSync(session: MatchSessionRuntime, inningsNum: 1 | 2, targetRuns: number | null): InningsResult {
  const rt = createInningsRuntime(session, inningsNum, targetRuns);
  for (let over = 1; over <= session.controlState.maxOversPerSide; over++) {
    if (rt.totalWickets >= 10) break;
    if (rt.targetRuns !== null && rt.totalRuns >= rt.targetRuns) break;

    const overCtx = prepareOverRuntime(rt, session, over);
    while (overCtx.ballsInOver < 6) {
      if (rt.totalWickets >= 10) break;
      if (rt.targetRuns !== null && rt.totalRuns >= rt.targetRuns) break;
      const step = executeNextDelivery(rt, overCtx, session);
      if (step.extraContinue) continue;

      if (step.drsCandidate) {
        const ov = session.controlState.overridesByTeamId.get(step.drsCandidate.challengingTeamId);
        if (ov && ov.drsReviewsLeft > 0 && Math.random() < 0.38) {
          const drsRoll = rollDrsDecisionOutcome(step.drsCandidate.appealType, step.drsCandidate.umpireInitial);
          applyDrsVerdictToDelivery(rt, overCtx, step, step.drsCandidate, drsRoll, session);
        }
      }
    }
    completeOverRuntime(rt, overCtx);
  }
  return buildInningsResultFromRuntime(rt);
}

function resolveSuperOverWinner(teamA: TeamInput, teamB: TeamInput): { winner: TeamInput; loser: TeamInput; note: string } {
  const aTop = resolveLineup(teamA).xi.slice(0, 3);
  const bTop = resolveLineup(teamB).xi.slice(0, 3);
  const aBowl = [...resolveLineup(teamA).xi].sort((x, y) => y.paceDeath - x.paceDeath)[0];
  const bBowl = [...resolveLineup(teamB).xi].sort((x, y) => y.paceDeath - x.paceDeath)[0];

  const aPower = aTop.reduce((s, p) => s + p.batPower + p.temperament, 0) / Math.max(1, aTop.length);
  const bPower = bTop.reduce((s, p) => s + p.batPower + p.temperament, 0) / Math.max(1, bTop.length);

  let scoreA = Math.round(clamp(10 + (aPower - (bBowl?.bowlingOvr ?? 75)) * 0.16 + (Math.random() * 9 - 3), 5, 24));
  let scoreB = Math.round(clamp(10 + (bPower - (aBowl?.bowlingOvr ?? 75)) * 0.16 + (Math.random() * 9 - 3), 5, 24));
  if (scoreA === scoreB) scoreA += 1;

  const winner = scoreA > scoreB ? teamA : teamB;
  const loser = scoreA > scoreB ? teamB : teamA;
  return {
    winner,
    loser,
    note: `🔥 **SUPER OVER THRILLER!** ${teamA.code} ${scoreA}/1 vs ${teamB.code} ${scoreB}/1 — **${winner.name}** clinch the Super Over!`,
  };
}

export function resolveMatchOutcomeFromScores(opts: {
  firstBatTeam: TeamInput;
  secondBatTeam: TeamInput;
  innings1Runs: number;
  innings2Runs: number;
  innings2Wickets: number;
  dlsRevisedTarget?: number | null;
}): {
  winner: TeamInput;
  loser: TeamInput;
  winMargin: string;
  superOverNote?: string;
} {
  const hasDlsTarget = opts.dlsRevisedTarget !== null && opts.dlsRevisedTarget !== undefined && opts.dlsRevisedTarget > 0;
  const parScore = hasDlsTarget ? opts.dlsRevisedTarget! - 1 : opts.innings1Runs;
  const targetRuns = hasDlsTarget ? opts.dlsRevisedTarget! : opts.innings1Runs + 1;
  const dlsTag = hasDlsTarget ? ' (DLS)' : '';

  if (opts.innings2Runs >= targetRuns) {
    const wicketsLeft = Math.max(1, 10 - opts.innings2Wickets);
    return {
      winner: opts.secondBatTeam,
      loser: opts.firstBatTeam,
      winMargin: `won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}${dlsTag}`,
    };
  }
  if (opts.innings2Runs < parScore) {
    const margin = Math.max(1, parScore - opts.innings2Runs);
    return {
      winner: opts.firstBatTeam,
      loser: opts.secondBatTeam,
      winMargin: `won by ${margin} run${margin === 1 ? '' : 's'}${dlsTag}`,
    };
  }
  const so = resolveSuperOverWinner(opts.firstBatTeam, opts.secondBatTeam);
  return {
    winner: so.winner,
    loser: so.loser,
    superOverNote: so.note,
    winMargin: `won via Super Over${dlsTag}`,
  };
}

export function finalizeMatchResult(
  session: MatchSessionRuntime,
  innings1: InningsResult,
  innings2: InningsResult
): SimulatedMatchResult {
  const { firstBatTeam, secondBatTeam, controlState } = session;
  const { winner, loser, winMargin, superOverNote } = resolveMatchOutcomeFromScores({
    firstBatTeam,
    secondBatTeam,
    innings1Runs: innings1.runs,
    innings2Runs: innings2.runs,
    innings2Wickets: innings2.wickets,
    dlsRevisedTarget: controlState.dlsRevisedTarget,
  });

  const mvpByPlayerId = new Map<string, number>();
  const nameById = new Map<string, string>();
  const teamByPlayerId = new Map<string, string>();

  const scoreInnings = (inn: InningsResult) => {
    for (const b of inn.battingCard) {
      nameById.set(b.playerId, b.name);
      teamByPlayerId.set(b.playerId, inn.battingTeamId);
      let pts = b.runs * 1.0 + b.fours * 1.5 + b.sixes * 3.0;
      if (b.balls >= 10) {
        const sr = (b.runs / b.balls) * 100;
        if (sr >= 165) pts += 12;
        else if (sr >= 145) pts += 6;
      }
      if (b.runs >= 50) pts += 10;
      if (b.runs >= 100) pts += 20;
      mvpByPlayerId.set(b.playerId, (mvpByPlayerId.get(b.playerId) ?? 0) + pts);
    }
    for (const bw of inn.bowlingCard) {
      nameById.set(bw.playerId, bw.name);
      teamByPlayerId.set(bw.playerId, inn.bowlingTeamId);
      let pts = bw.wickets * 26 + bw.maidens * 15;
      if (bw.balls >= 12) {
        const econ = bw.runsConceded / (bw.balls / 6);
        if (econ <= 6.5) pts += 14;
        else if (econ <= 7.8) pts += 7;
        else if (econ >= 11.5) pts -= 6;
      }
      if (bw.wickets >= 3) pts += 10;
      if (bw.wickets >= 5) pts += 20;
      mvpByPlayerId.set(bw.playerId, (mvpByPlayerId.get(bw.playerId) ?? 0) + pts);
    }
  };

  scoreInnings(innings1);
  scoreInnings(innings2);

  for (const fc of session.fieldingTracker.values()) {
    nameById.set(fc.playerId, fc.name);
    teamByPlayerId.set(fc.playerId, fc.teamId);
    const fPts = fc.catches * 8 + fc.stumpings * 12 + fc.runOuts * 12;
    mvpByPlayerId.set(fc.playerId, (mvpByPlayerId.get(fc.playerId) ?? 0) + fPts);
  }

  let potmPlayerId = '';
  let bestScore = -999;
  for (const [pid, rawPts] of mvpByPlayerId.entries()) {
    const winBonus = teamByPlayerId.get(pid) === winner.id ? 12 : 0;
    if (rawPts + winBonus > bestScore) {
      bestScore = rawPts + winBonus;
      potmPlayerId = pid;
    }
  }

  const allBat = [...innings1.battingCard, ...innings2.battingCard];
  const allBowl = [...innings1.bowlingCard, ...innings2.bowlingCard];
  const pb = allBat.find((b) => b.playerId === potmPlayerId);
  const pbw = allBowl.find((bw) => bw.playerId === potmPlayerId);
  const summaryParts: string[] = [];
  if (pb && pb.balls > 0) summaryParts.push(`${pb.runs}(${pb.balls})`);
  if (pbw && pbw.balls > 0) summaryParts.push(`${pbw.wickets}/${pbw.runsConceded}`);

  const buildTeamMeta = (team: TeamInput, formTag: string, avgOvr: number): MatchTeamTacticalMeta => {
    const setup = resolveLineupForSession(team, session);
    const t = setup.tactics;
    const bowlInn = innings1.bowlingTeamId === team.id ? innings1 : innings2;
    const spinIdSet = new Set(team.roster.filter((r) => r.player.bowlingCategory === 'SPIN').map((r) => r.playerId));
    const spinNameSet = new Set(team.roster.filter((r) => r.player.bowlingCategory === 'SPIN').map((r) => r.player.name));
    let ppPenaltyOvers = 0;
    let synergyOvers = 0;
    for (const ov of bowlInn.overSummaries) {
      const isSpin = (ov.bowlerId && spinIdSet.has(ov.bowlerId)) || spinNameSet.has(ov.bowlerName);
      const ev = evaluateFieldAndLineTactics(ov.fieldPresetUsed, ov.bowlingLineUsed, ov.isPowerplay, isSpin);
      if (ev.ppPenaltyApplied) ppPenaltyOvers++;
      if (ev.hasSynergy && !ev.ppPenaltyApplied) synergyOvers++;
    }
    const presetName =
      t.activePresetSlot && t.savedPresets?.[String(t.activePresetSlot) as '1' | '2' | '3']
        ? t.savedPresets[String(t.activePresetSlot) as '1' | '2' | '3']!.name
        : null;
    return {
      teamId: team.id,
      teamCode: team.code,
      captainName: setup.captain?.name ?? null,
      captainTemperament: setup.captain?.temperament ?? 75,
      formTag,
      avgOvr,
      powerplayBat: t.powerplayBat,
      middleBat: t.middleBat,
      deathBat: t.deathBat,
      powerplayBowl: t.powerplayBowl,
      middleBowl: t.middleBowl,
      deathBowl: t.deathBowl,
      powerplayField: t.powerplayField,
      middleField: t.middleField,
      deathField: t.deathField,
      powerplayLine: t.powerplayLine,
      middleLine: t.middleLine,
      deathLine: t.deathLine,
      impactSubMode: t.impactSubMode,
      batterPlansCount: Object.keys(t.batterPlans || {}).length,
      bowlerPlansCount: Object.keys(t.bowlerPlans || {}).length,
      matchupPlansCount: Object.keys(t.matchupPlans || {}).length,
      scheduledOversCount: Object.keys(t.overBowlerPlan || {}).length,
      presetName,
      ppPenaltyOvers,
      synergyOvers,
    };
  };

  const homeTeam = controlState.homeTeam;
  const awayTeam = controlState.awayTeam;

  return {
    pitchType: controlState.pitchType,
    weather: controlState.weather,
    dewActive: controlState.dewActive,
    maxOversPerSide: controlState.maxOversPerSide,
    dlsRevisedTarget: controlState.dlsRevisedTarget,
    factors: {
      weather: controlState.weather,
      weatherLabel: controlState.weatherLabel,
      pitchType: controlState.pitchType,
      dewActive: controlState.dewActive,
      umpire: controlState.umpireLabel,
      isNeutralVenue: session.homeEdgeShift === 0,
      homeAvgOvr: session.homeAvgOvr,
      awayAvgOvr: session.awayAvgOvr,
      homeFormTag: session.homeFormTag,
      awayFormTag: session.awayFormTag,
      underdogSide: session.underdogCode,
    },
    tossWinnerId: session.tossWinner.id,
    tossDecision: session.tossDecision,
    innings1,
    innings2,
    superOverNote,
    winnerTeamId: winner.id,
    winnerTeamCode: winner.code,
    winnerTeamName: winner.name,
    loserTeamId: loser.id,
    winMargin,
    potmPlayerId,
    potmPlayerName: nameById.get(potmPlayerId) || 'MVP',
    potmSummary: summaryParts.join(' & ') || 'All-round impact',
    fieldingCredits: Array.from(session.fieldingTracker.values()),
    mvpByPlayerId,
    tacticalMeta: {
      home: buildTeamMeta(homeTeam, session.homeFormTag, session.homeAvgOvr),
      away: buildTeamMeta(awayTeam, session.awayFormTag, session.awayAvgOvr),
    },
  };
}

export function simulateT20Match(opts: {
  homeTeam: TeamInput;
  awayTeam: TeamInput;
  pitchType?: PitchType;
  dewActive?: boolean;
  isNeutralVenue?: boolean;
}): SimulatedMatchResult {
  const session = createMatchSessionRuntime(opts);
  const innings1 = simulateInningsSync(session, 1, null);
  const innings2 = simulateInningsSync(session, 2, innings1.runs + 1);
  return finalizeMatchResult(session, innings1, innings2);
}
