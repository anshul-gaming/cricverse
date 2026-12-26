import { prisma } from '../database/prisma.js';
import { MAX_XI_OVERSEAS } from '../config/constants.js';
import {
  getLeagueDefinition,
  getLeagueForTeamCode,
  isPlayerOverseasForLeague,
  resolveTeamCode,
} from '../config/teams.js';
import { findPlayerByQuery } from './playerService.js';
import { hydrateRosterWithBoosts } from './facilityService.js';
import { hasTeamDuty, resolveUserTeam, type CoManagerDuty } from './registrationService.js';
import type { CricketPlayer, FranchiseTeam, TeamRosterPlayer } from '../../generated/prisma/client/client.js';
import {
  BOWLING_LINE_MAP,
  FIELD_PRESET_MAP,
  type BowlingLinePlan,
  type FieldPresetKey,
} from '../config/fieldPresets.js';

export type PhaseBattingAggression = 'ANCHOR' | 'BALANCED' | 'AGGRESSIVE' | 'ULTRA_AGGRESSIVE';
export type BatterTempoOption = 'FOLLOW_PHASE' | 'PLAY_SLOW' | 'ANCHOR' | 'BALANCED' | 'AGGRESSIVE' | 'FINISHER_ALL_OUT';
export type BatterIntentOption = 'NATURAL' | 'ROTATE_STRIKE' | 'TARGET_PACE' | 'TARGET_SPIN' | 'FINISH_DEATH';
export type PhaseBowlingPlan = 'CONTAIN' | 'BALANCED' | 'WICKET_HUNT' | 'SPIN_CHOKE' | 'YORKER_DEATH';
export type BowlerPlanOption = PhaseBowlingPlan | 'FOLLOW_PHASE';
export type ImpactSubMode = 'AUTO' | 'BAT_DEEP' | 'EXTRA_BOWLER';
export type ImpactSubTriggerMode =
  | 'AUTO'
  | 'INNINGS_1_OVER'
  | 'INNINGS_2_START'
  | 'INNINGS_2_OVER'
  | 'AT_WICKETS';
export type ImpactScenarioKey = 'BAT_FIRST' | 'BOWL_FIRST';
export type FieldSettingOption = FieldPresetKey | 'FOLLOW_PHASE';
export type BowlingLineOption = BowlingLinePlan | 'FOLLOW_PHASE';
export type MatchPhaseKey = 'PP' | 'MID' | 'DEATH';
export type TacticsPresetSlot = 1 | 2 | 3;
export type TacticsPresetSlotKey = '1' | '2' | '3';
export const TACTICS_PRESET_SLOTS: readonly TacticsPresetSlot[] = [1, 2, 3];

export interface SituationalImpactPlan {
  enabled: boolean;
  triggerMode: ImpactSubTriggerMode;
  triggerOver: number;
  triggerWickets: number;
  subInPlayerId?: string;
  subOutPlayerId?: string;
  targetBatPos?: number | null;
  tossSwapInPlayerId?: string;
  tossSwapOutPlayerId?: string;
}

export interface BowlerTacticalPlan {
  fieldSetting?: FieldSettingOption;
  bowlingLine?: BowlingLineOption;
  bowlPlan?: BowlerPlanOption;
}

export interface BatterTacticalPlan {
  tempo?: BatterTempoOption;
  intent?: BatterIntentOption;
}

export interface BatterMatchupPlan {
  playerName?: string;
  fieldSetting?: FieldSettingOption;
  bowlingLine?: BowlingLineOption;
  preferredBowlerId?: string;
}

export interface TacticsPresetSnapshot {
  powerplayBat: PhaseBattingAggression;
  middleBat: PhaseBattingAggression;
  deathBat: PhaseBattingAggression;
  powerplayBowl: PhaseBowlingPlan;
  middleBowl: PhaseBowlingPlan;
  deathBowl: PhaseBowlingPlan;
  fieldSetting: FieldPresetKey;
  bowlingLine: BowlingLinePlan;
  powerplayField: FieldPresetKey;
  middleField: FieldPresetKey;
  deathField: FieldPresetKey;
  powerplayLine: BowlingLinePlan;
  middleLine: BowlingLinePlan;
  deathLine: BowlingLinePlan;
  paceField: FieldSettingOption;
  paceLine: BowlingLineOption;
  spinField: FieldSettingOption;
  spinLine: BowlingLineOption;
  bowlerPlans: Record<string, BowlerTacticalPlan>;
  batterPlans: Record<string, BatterTacticalPlan>;
  matchupPlans: Record<string, BatterMatchupPlan>;
  overBowlerPlan: Record<string, string>;
  impactSubMode: ImpactSubMode;
  impactBatFirstPlan: SituationalImpactPlan;
  impactBowlFirstPlan: SituationalImpactPlan;
}

export interface SavedTacticsPreset {
  slot: TacticsPresetSlot;
  name: string;
  savedAt: string;
  snapshot: TacticsPresetSnapshot;
}

export interface TeamTacticsConfig extends TacticsPresetSnapshot {
  activePresetSlot?: TacticsPresetSlot | null;
  savedPresets?: Partial<Record<TacticsPresetSlotKey, SavedTacticsPreset>>;
}

export function defaultSituationalImpactPlan(): SituationalImpactPlan {
  return {
    enabled: false,
    triggerMode: 'AUTO',
    triggerOver: 14,
    triggerWickets: 4,
  };
}

export const DEFAULT_TACTICS: TeamTacticsConfig = {
  powerplayBat: 'AGGRESSIVE',
  middleBat: 'BALANCED',
  deathBat: 'ULTRA_AGGRESSIVE',
  powerplayBowl: 'WICKET_HUNT',
  middleBowl: 'BALANCED',
  deathBowl: 'YORKER_DEATH',
  fieldSetting: 'STANDARD',
  bowlingLine: 'MIXED_CHANNEL',
  powerplayField: 'ATTACKING_SLIPS',
  middleField: 'STANDARD',
  deathField: 'DEATH_SPREAD',
  powerplayLine: 'FOURTH_STUMP_OFFSIDE',
  middleLine: 'MIXED_CHANNEL',
  deathLine: 'WIDE_YORKERS',
  paceField: 'FOLLOW_PHASE',
  paceLine: 'FOLLOW_PHASE',
  spinField: 'SPIN_IN_OUT',
  spinLine: 'STUMP_TO_STUMP',
  bowlerPlans: {},
  batterPlans: {},
  matchupPlans: {},
  overBowlerPlan: {},
  impactSubMode: 'AUTO',
  impactBatFirstPlan: defaultSituationalImpactPlan(),
  impactBowlFirstPlan: defaultSituationalImpactPlan(),
  activePresetSlot: null,
  savedPresets: {},
};

function isValidFieldPreset(v: unknown): v is FieldPresetKey {
  return typeof v === 'string' && v in FIELD_PRESET_MAP;
}

function isValidBowlingLine(v: unknown): v is BowlingLinePlan {
  return typeof v === 'string' && v in BOWLING_LINE_MAP;
}

function sanitizeFieldOption(v: unknown, fallback: FieldSettingOption): FieldSettingOption {
  if (v === 'FOLLOW_PHASE') return 'FOLLOW_PHASE';
  return isValidFieldPreset(v) ? v : fallback;
}

function sanitizeLineOption(v: unknown, fallback: BowlingLineOption): BowlingLineOption {
  if (v === 'FOLLOW_PHASE') return 'FOLLOW_PHASE';
  return isValidBowlingLine(v) ? v : fallback;
}

const VALID_BOWL_PLANS = new Set<string>(['CONTAIN', 'BALANCED', 'WICKET_HUNT', 'SPIN_CHOKE', 'YORKER_DEATH']);
const VALID_BATTER_TEMPOS = new Set<string>(['FOLLOW_PHASE', 'PLAY_SLOW', 'ANCHOR', 'BALANCED', 'AGGRESSIVE', 'FINISHER_ALL_OUT']);
const VALID_BATTER_INTENTS = new Set<string>(['NATURAL', 'ROTATE_STRIKE', 'TARGET_PACE', 'TARGET_SPIN', 'FINISH_DEATH']);

function sanitizeBowlPlanOption(v: unknown, fallback: BowlerPlanOption = 'FOLLOW_PHASE'): BowlerPlanOption {
  if (v === 'FOLLOW_PHASE') return 'FOLLOW_PHASE';
  return typeof v === 'string' && VALID_BOWL_PLANS.has(v) ? (v as BowlerPlanOption) : fallback;
}

function sanitizeBowlerPlans(raw: unknown): Record<string, BowlerTacticalPlan> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, BowlerTacticalPlan> = {};
  for (const [playerId, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!playerId || !val || typeof val !== 'object') continue;
    const rec = val as Record<string, unknown>;
    const f = sanitizeFieldOption(rec.fieldSetting, 'FOLLOW_PHASE');
    const l = sanitizeLineOption(rec.bowlingLine, 'FOLLOW_PHASE');
    const p = sanitizeBowlPlanOption(rec.bowlPlan, 'FOLLOW_PHASE');
    if (f === 'FOLLOW_PHASE' && l === 'FOLLOW_PHASE' && p === 'FOLLOW_PHASE') continue;
    out[playerId] = { fieldSetting: f, bowlingLine: l, bowlPlan: p };
  }
  return out;
}

function sanitizeBatterPlans(raw: unknown): Record<string, BatterTacticalPlan> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, BatterTacticalPlan> = {};
  for (const [playerId, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!playerId || !val || typeof val !== 'object') continue;
    const rec = val as Record<string, unknown>;
    const tempo =
      typeof rec.tempo === 'string' && VALID_BATTER_TEMPOS.has(rec.tempo)
        ? (rec.tempo as BatterTempoOption)
        : 'FOLLOW_PHASE';
    const intent =
      typeof rec.intent === 'string' && VALID_BATTER_INTENTS.has(rec.intent)
        ? (rec.intent as BatterIntentOption)
        : 'NATURAL';
    if (tempo === 'FOLLOW_PHASE' && intent === 'NATURAL') continue;
    out[playerId] = { tempo, intent };
  }
  return out;
}

function sanitizeMatchupPlans(raw: unknown): Record<string, BatterMatchupPlan> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, BatterMatchupPlan> = {};
  for (const [batterId, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!batterId || !val || typeof val !== 'object') continue;
    const rec = val as Record<string, unknown>;
    const f = sanitizeFieldOption(rec.fieldSetting, 'FOLLOW_PHASE');
    const l = sanitizeLineOption(rec.bowlingLine, 'FOLLOW_PHASE');
    const pref = typeof rec.preferredBowlerId === 'string' && rec.preferredBowlerId.trim() ? rec.preferredBowlerId.trim() : undefined;
    const pname = typeof rec.playerName === 'string' && rec.playerName.trim() ? rec.playerName.trim() : undefined;
    if (f === 'FOLLOW_PHASE' && l === 'FOLLOW_PHASE' && !pref) continue;
    out[batterId] = {
      ...(pname ? { playerName: pname } : {}),
      fieldSetting: f,
      bowlingLine: l,
      ...(pref ? { preferredBowlerId: pref } : {}),
    };
  }
  return out;
}

function sanitizeOverBowlerPlan(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [ovKey, playerId] of Object.entries(raw as Record<string, unknown>)) {
    const ov = Number(ovKey);
    if (!Number.isInteger(ov) || ov < 1 || ov > 20) continue;
    if (typeof playerId === 'string' && playerId.trim().length > 0) {
      out[String(ov)] = playerId.trim();
    }
  }
  return out;
}

export function getOverPhaseKey(overNumber: number, maxOversPerSide = 20): MatchPhaseKey {
  const ppEnd = Math.max(1, Math.round(maxOversPerSide * 0.3));
  const midEnd = Math.max(ppEnd + 1, Math.round(maxOversPerSide * 0.75));
  if (overNumber <= ppEnd) return 'PP';
  if (overNumber <= midEnd) return 'MID';
  return 'DEATH';
}

export interface ResolvedOverTactics {
  phase: MatchPhaseKey;
  fieldSetting: FieldPresetKey;
  bowlingLine: BowlingLinePlan;
  fieldSource: 'PER_BOWLER' | 'BOWLER_TYPE' | 'PHASE';
  lineSource: 'PER_BOWLER' | 'BOWLER_TYPE' | 'PHASE';
}

/**
 * Resolves pre-match field & bowling-line plans for a given over and bowler:
 * Priority: Individual Bowler Plan > Pace/Spin Default (Overs 1-15) > Phase Plan (PP/Mid/Death).
 */
export function resolvePlannedOverTactics(opts: {
  tactics: TeamTacticsConfig;
  overNumber: number;
  maxOversPerSide: number;
  bowler?: { id: string; bowlingCategory?: string | null } | null;
}): ResolvedOverTactics {
  const { tactics, overNumber, maxOversPerSide, bowler } = opts;
  const phase = getOverPhaseKey(overNumber, maxOversPerSide);

  const phaseField: FieldPresetKey =
    phase === 'PP' ? tactics.powerplayField : phase === 'MID' ? tactics.middleField : tactics.deathField;
  const phaseLine: BowlingLinePlan =
    phase === 'PP' ? tactics.powerplayLine : phase === 'MID' ? tactics.middleLine : tactics.deathLine;

  const bowlerPlan = bowler?.id ? tactics.bowlerPlans?.[bowler.id] : undefined;
  const isSpin = bowler?.bowlingCategory === 'SPIN';
  const typeFieldOpt: FieldSettingOption = isSpin ? tactics.spinField : tactics.paceField;
  const typeLineOpt: BowlingLineOption = isSpin ? tactics.spinLine : tactics.paceLine;

  let fieldSetting: FieldPresetKey = phaseField;
  let fieldSource: ResolvedOverTactics['fieldSource'] = 'PHASE';
  if (bowlerPlan?.fieldSetting && bowlerPlan.fieldSetting !== 'FOLLOW_PHASE') {
    fieldSetting = bowlerPlan.fieldSetting;
    fieldSource = 'PER_BOWLER';
  } else if (phase !== 'DEATH' && typeFieldOpt && typeFieldOpt !== 'FOLLOW_PHASE') {
    fieldSetting = typeFieldOpt;
    fieldSource = 'BOWLER_TYPE';
  }

  let bowlingLine: BowlingLinePlan = phaseLine;
  let lineSource: ResolvedOverTactics['lineSource'] = 'PHASE';
  if (bowlerPlan?.bowlingLine && bowlerPlan.bowlingLine !== 'FOLLOW_PHASE') {
    bowlingLine = bowlerPlan.bowlingLine;
    lineSource = 'PER_BOWLER';
  } else if (phase !== 'DEATH' && typeLineOpt && typeLineOpt !== 'FOLLOW_PHASE') {
    bowlingLine = typeLineOpt;
    lineSource = 'BOWLER_TYPE';
  }

  return { phase, fieldSetting, bowlingLine, fieldSource, lineSource };
}

const VALID_IMPACT_TRIGGERS: ImpactSubTriggerMode[] = [
  'AUTO',
  'INNINGS_1_OVER',
  'INNINGS_2_START',
  'INNINGS_2_OVER',
  'AT_WICKETS',
];

function sanitizeSituationalImpactPlan(raw: unknown): SituationalImpactPlan {
  const base = defaultSituationalImpactPlan();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const triggerMode =
    typeof r.triggerMode === 'string' && (VALID_IMPACT_TRIGGERS as string[]).includes(r.triggerMode)
      ? (r.triggerMode as ImpactSubTriggerMode)
      : 'AUTO';
  const rawOver = Number(r.triggerOver);
  const triggerOver = Number.isInteger(rawOver) ? Math.min(20, Math.max(1, rawOver)) : base.triggerOver;
  const rawWkts = Number(r.triggerWickets);
  const triggerWickets = Number.isInteger(rawWkts) ? Math.min(8, Math.max(1, rawWkts)) : base.triggerWickets;
  const subInPlayerId = typeof r.subInPlayerId === 'string' && r.subInPlayerId.trim() ? r.subInPlayerId.trim() : undefined;
  const subOutPlayerId = typeof r.subOutPlayerId === 'string' && r.subOutPlayerId.trim() ? r.subOutPlayerId.trim() : undefined;
  const tossSwapInPlayerId =
    typeof r.tossSwapInPlayerId === 'string' && r.tossSwapInPlayerId.trim() ? r.tossSwapInPlayerId.trim() : undefined;
  const rawTossOut =
    typeof r.tossSwapOutPlayerId === 'string' && r.tossSwapOutPlayerId.trim() ? r.tossSwapOutPlayerId.trim() : undefined;
  const tossSwapOutPlayerId = rawTossOut && rawTossOut !== tossSwapInPlayerId ? rawTossOut : undefined;
  const rawBatPos = Number(r.targetBatPos);
  const targetBatPos =
    Number.isInteger(rawBatPos) && rawBatPos >= 1 && rawBatPos <= 11 ? rawBatPos : undefined;
  const enabled = Boolean(r.enabled ?? (triggerMode !== 'AUTO' || Boolean(subInPlayerId) || Boolean(subOutPlayerId)));
  return {
    enabled,
    triggerMode,
    triggerOver,
    triggerWickets,
    ...(subInPlayerId ? { subInPlayerId } : {}),
    ...(subOutPlayerId ? { subOutPlayerId } : {}),
    ...(targetBatPos ? { targetBatPos } : {}),
    ...(tossSwapInPlayerId ? { tossSwapInPlayerId } : {}),
    ...(tossSwapOutPlayerId ? { tossSwapOutPlayerId } : {}),
  };
}

function parseTacticsSnapshot(raw: unknown): TacticsPresetSnapshot {
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const legacyField = isValidFieldPreset(parsed.fieldSetting) ? parsed.fieldSetting : DEFAULT_TACTICS.fieldSetting;
  const legacyLine = isValidBowlingLine(parsed.bowlingLine) ? parsed.bowlingLine : DEFAULT_TACTICS.bowlingLine;
  return {
    powerplayBat: (parsed.powerplayBat as PhaseBattingAggression) || DEFAULT_TACTICS.powerplayBat,
    middleBat: (parsed.middleBat as PhaseBattingAggression) || DEFAULT_TACTICS.middleBat,
    deathBat: (parsed.deathBat as PhaseBattingAggression) || DEFAULT_TACTICS.deathBat,
    powerplayBowl: (parsed.powerplayBowl as PhaseBowlingPlan) || DEFAULT_TACTICS.powerplayBowl,
    middleBowl: (parsed.middleBowl as PhaseBowlingPlan) || DEFAULT_TACTICS.middleBowl,
    deathBowl: (parsed.deathBowl as PhaseBowlingPlan) || DEFAULT_TACTICS.deathBowl,
    fieldSetting: legacyField,
    bowlingLine: legacyLine,
    powerplayField: isValidFieldPreset(parsed.powerplayField) ? parsed.powerplayField : DEFAULT_TACTICS.powerplayField,
    middleField: isValidFieldPreset(parsed.middleField) ? parsed.middleField : legacyField,
    deathField: isValidFieldPreset(parsed.deathField) ? parsed.deathField : DEFAULT_TACTICS.deathField,
    powerplayLine: isValidBowlingLine(parsed.powerplayLine) ? parsed.powerplayLine : DEFAULT_TACTICS.powerplayLine,
    middleLine: isValidBowlingLine(parsed.middleLine) ? parsed.middleLine : legacyLine,
    deathLine: isValidBowlingLine(parsed.deathLine) ? parsed.deathLine : DEFAULT_TACTICS.deathLine,
    paceField: sanitizeFieldOption(parsed.paceField, DEFAULT_TACTICS.paceField),
    paceLine: sanitizeLineOption(parsed.paceLine, DEFAULT_TACTICS.paceLine),
    spinField: sanitizeFieldOption(parsed.spinField, DEFAULT_TACTICS.spinField),
    spinLine: sanitizeLineOption(parsed.spinLine, DEFAULT_TACTICS.spinLine),
    bowlerPlans: sanitizeBowlerPlans(parsed.bowlerPlans),
    batterPlans: sanitizeBatterPlans(parsed.batterPlans),
    matchupPlans: sanitizeMatchupPlans(parsed.matchupPlans),
    overBowlerPlan: sanitizeOverBowlerPlan(parsed.overBowlerPlan),
    impactSubMode: (parsed.impactSubMode as ImpactSubMode) || DEFAULT_TACTICS.impactSubMode,
    impactBatFirstPlan: sanitizeSituationalImpactPlan(parsed.impactBatFirstPlan),
    impactBowlFirstPlan: sanitizeSituationalImpactPlan(parsed.impactBowlFirstPlan),
  };
}

function defaultTacticsPresetName(slot: TacticsPresetSlot): string {
  return slot === 1 ? 'Tactic Build #1' : slot === 2 ? 'Tactic Build #2' : 'Tactic Build #3';
}

function sanitizeSavedPresets(
  raw: unknown
): Partial<Record<TacticsPresetSlotKey, SavedTacticsPreset>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  const out: Partial<Record<TacticsPresetSlotKey, SavedTacticsPreset>> = {};
  for (const slot of TACTICS_PRESET_SLOTS) {
    const key = String(slot) as TacticsPresetSlotKey;
    const item = rec[key];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const itemRec = item as Record<string, unknown>;
    if (!itemRec.snapshot || typeof itemRec.snapshot !== 'object') continue;
    const rawName = typeof itemRec.name === 'string' ? itemRec.name.trim().slice(0, 32) : '';
    const savedAt =
      typeof itemRec.savedAt === 'string' && itemRec.savedAt.trim()
        ? itemRec.savedAt.trim()
        : new Date(0).toISOString();
    out[key] = {
      slot,
      name: rawName || defaultTacticsPresetName(slot),
      savedAt,
      snapshot: parseTacticsSnapshot(itemRec.snapshot),
    };
  }
  return out;
}

export function extractTacticsSnapshot(tactics: TeamTacticsConfig): TacticsPresetSnapshot {
  return parseTacticsSnapshot(tactics);
}

export function parseTeamTactics(rawJson: string | null | undefined): TeamTacticsConfig {
  try {
    const parsed = rawJson ? JSON.parse(rawJson) : {};
    const snapshot = parseTacticsSnapshot(parsed);
    const savedPresets = sanitizeSavedPresets(parsed?.savedPresets);
    const rawSlot = Number(parsed?.activePresetSlot);
    const activePresetSlot: TacticsPresetSlot | null =
      (rawSlot === 1 || rawSlot === 2 || rawSlot === 3) && savedPresets[String(rawSlot) as TacticsPresetSlotKey]
        ? (rawSlot as TacticsPresetSlot)
        : null;
    return {
      ...snapshot,
      activePresetSlot,
      savedPresets,
    };
  } catch {
    return {
      ...DEFAULT_TACTICS,
      bowlerPlans: {},
      batterPlans: {},
      matchupPlans: {},
      overBowlerPlan: {},
      impactBatFirstPlan: defaultSituationalImpactPlan(),
      impactBowlFirstPlan: defaultSituationalImpactPlan(),
      activePresetSlot: null,
      savedPresets: {},
    };
  }
}

export function parseJsonIdList(raw: string | null | undefined): string[] {
  try {
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export type RosterWithPlayer = TeamRosterPlayer & { player: CricketPlayer };

export function battingOrderScore(p: CricketPlayer): number {
  const orderBase: Record<string, number> = {
    OPENER: 100,
    TOP_ORDER: 85,
    MIDDLE_ORDER: 65,
    FINISHER: 45,
    LOWER_ORDER: 15,
  };
  return (orderBase[p.battingOrderHint] ?? 50) * 10 + p.battingOvr;
}

/**
 * Validates whether flipping a Starting XI player with a non-XI squad player after the toss
 * obeys Starting XI uniqueness & league Overseas cap (maxXiOverseas — before any Impact Sub).
 */
export function validateTossSwapEligibility(opts: {
  xiPlayers: CricketPlayer[];
  subIn: CricketPlayer;
  subOut: CricketPlayer;
  teamCode?: string | null;
}): { ok: boolean; error?: string } {
  const outIdx = opts.xiPlayers.findIndex((p) => p.id === opts.subOut.id);
  if (outIdx < 0) {
    return {
      ok: false,
      error: `❌ **${opts.subOut.name}** is not in your Base Starting XI — only a current XI starter can move to the bench at the Toss.`,
    };
  }
  if (opts.xiPlayers.some((p) => p.id === opts.subIn.id)) {
    return {
      ok: false,
      error: `❌ **${opts.subIn.name}** is already in your Base Starting XI! Pick a bench/squad player to flip into the XI.`,
    };
  }
  const league = getLeagueForTeamCode(opts.teamCode);
  const inOs = isPlayerOverseasForLeague(opts.subIn.country, league.code);
  if (inOs) {
    const outOs = isPlayerOverseasForLeague(opts.subOut.country, league.code);
    const curOs = opts.xiPlayers.filter((p) => isPlayerOverseasForLeague(p.country, league.code)).length;
    const nextOs = curOs - (outOs ? 1 : 0) + 1;
    if (nextOs > league.maxXiOverseas) {
      return {
        ok: false,
        error:
          `⚠️ **Starting XI Overseas Cap (${nextOs}/${league.maxXiOverseas}):** Putting ✈️ **${opts.subIn.name}** into your Starting XI at the Toss for **${opts.subOut.name}** would exceed **${league.maxXiOverseas} Overseas** in the XI!\n` +
          `*(Swap an Overseas XI starter out instead, or save the 5th Overseas for your in-match **🔄 Impact Sub**!)*`,
      };
    }
  }
  return { ok: true };
}

/**
 * Resolves the post-toss Starting XI & Impact Bench for a scenario (BAT_FIRST / BOWL_FIRST)
 * by applying an optional free Toss XI Swap before Ball 1 without burning the match Impact Sub.
 */
export function resolveScenarioBaseSheet(opts: {
  xiPlayers: CricketPlayer[];
  benchPlayers: CricketPlayer[];
  roster: RosterWithPlayer[];
  plan?: SituationalImpactPlan | null;
  teamCode?: string | null;
}): {
  xi: CricketPlayer[];
  subs: CricketPlayer[];
  tossSwapApplied: boolean;
  tossIn?: CricketPlayer;
  tossOut?: CricketPlayer;
} {
  const baseXi = [...opts.xiPlayers];
  const baseSubs = [...opts.benchPlayers];
  const plan = opts.plan;
  if (!plan?.tossSwapInPlayerId || !plan?.tossSwapOutPlayerId) {
    return { xi: baseXi, subs: baseSubs, tossSwapApplied: false };
  }

  const rosterById = new Map(opts.roster.map((r) => [r.playerId, r.player]));
  const inPlayer = rosterById.get(plan.tossSwapInPlayerId);
  const outPlayer = rosterById.get(plan.tossSwapOutPlayerId);
  if (!inPlayer || !outPlayer) {
    return { xi: baseXi, subs: baseSubs, tossSwapApplied: false };
  }

  const check = validateTossSwapEligibility({
    xiPlayers: baseXi,
    subIn: inPlayer,
    subOut: outPlayer,
    teamCode: opts.teamCode,
  });
  if (!check.ok) {
    return { xi: baseXi, subs: baseSubs, tossSwapApplied: false };
  }

  const outIdx = baseXi.findIndex((p) => p.id === outPlayer.id);
  const sameRoleSlot =
    inPlayer.battingOrderHint === outPlayer.battingOrderHint ||
    Math.abs(battingOrderScore(inPlayer) - battingOrderScore(outPlayer)) <= 150;

  let nextXi: CricketPlayer[];
  if (sameRoleSlot) {
    nextXi = baseXi.map((p, i) => (i === outIdx ? inPlayer : p));
  } else {
    const withoutOut = baseXi.filter((_, i) => i !== outIdx);
    const inScore = battingOrderScore(inPlayer);
    let insertIdx = withoutOut.length;
    for (let i = 0; i < withoutOut.length; i++) {
      if (inScore > battingOrderScore(withoutOut[i])) {
        insertIdx = i;
        break;
      }
    }
    nextXi = [...withoutOut];
    nextXi.splice(insertIdx, 0, inPlayer);
  }

  const inSubIdx = baseSubs.findIndex((p) => p.id === inPlayer.id);
  let nextSubs: CricketPlayer[];
  if (inSubIdx >= 0) {
    nextSubs = baseSubs.map((p, i) => (i === inSubIdx ? outPlayer : p));
  } else {
    nextSubs = [outPlayer, ...baseSubs.filter((p) => p.id !== outPlayer.id)].slice(0, 5);
  }

  return {
    xi: nextXi,
    subs: nextSubs,
    tossSwapApplied: true,
    tossIn: inPlayer,
    tossOut: outPlayer,
  };
}

export function buildAutoPlayingXi(
  roster: RosterWithPlayer[],
  teamOrLeagueCode?: string | null
): {
  xi: CricketPlayer[];
  impactSubs: CricketPlayer[];
  captainId: string | null;
  viceCaptainId: string | null;
  wicketkeeperId: string | null;
} {
  const league = teamOrLeagueCode
    ? teamOrLeagueCode.length <= 7 && ['IPL', 'SA20', 'BBL', 'PSL', 'CPL', 'ILT20', 'HUNDRED', 'MLC'].includes(teamOrLeagueCode.toUpperCase())
      ? getLeagueDefinition(teamOrLeagueCode)
      : getLeagueForTeamCode(teamOrLeagueCode)
    : getLeagueDefinition('IPL');
  const maxXiOs = league.maxXiOverseas;
  const players = roster.map((r) => r.player);
  const picked = new Set<string>();
  const xi: CricketPlayer[] = [];
  let overseasCount = 0;

  const canPick = (p: CricketPlayer): boolean => {
    if (picked.has(p.id)) return false;
    if (isPlayerOverseasForLeague(p.country, league.code) && overseasCount >= maxXiOs) return false;
    return true;
  };

  const addPick = (p: CricketPlayer) => {
    picked.add(p.id);
    if (isPlayerOverseasForLeague(p.country, league.code)) overseasCount++;
    xi.push(p);
  };

  // 1. Pick best Wicketkeeper
  const wks = players
    .filter((p) => p.primaryRole === 'WICKETKEEPER' || p.keepingOvr >= 72)
    .sort((a, b) => b.overallRating + b.keepingOvr * 0.25 - (a.overallRating + a.keepingOvr * 0.25));
  for (const wk of wks) {
    if (canPick(wk)) {
      addPick(wk);
      break;
    }
  }

  // 2. Ensure at least 2 openers / top-order batters
  const topBatters = players
    .filter((p) => p.battingOrderHint === 'OPENER' || p.battingOrderHint === 'TOP_ORDER')
    .sort((a, b) => b.battingOvr - a.battingOvr);
  for (const bat of topBatters) {
    if (xi.filter((x) => x.battingOrderHint === 'OPENER' || x.battingOrderHint === 'TOP_ORDER').length >= 3) break;
    if (canPick(bat)) addPick(bat);
  }

  // 3. Ensure at least 2 fast bowlers and 1 spinner (or all-rounders who bowl)
  const fastBowlers = players
    .filter((p) => p.bowlingCategory === 'FAST')
    .sort((a, b) => b.bowlingOvr + (b.primaryRole === 'BOWLER' ? 8 : 0) - (a.bowlingOvr + (a.primaryRole === 'BOWLER' ? 8 : 0)));
  for (const fb of fastBowlers) {
    if (xi.filter((x) => x.bowlingCategory === 'FAST').length >= 3) break;
    if (canPick(fb)) addPick(fb);
  }

  const spinners = players
    .filter((p) => p.bowlingCategory === 'SPIN')
    .sort((a, b) => b.bowlingOvr + (b.primaryRole === 'BOWLER' ? 8 : 0) - (a.bowlingOvr + (a.primaryRole === 'BOWLER' ? 8 : 0)));
  for (const sp of spinners) {
    if (xi.filter((x) => x.bowlingCategory === 'SPIN').length >= 2) break;
    if (canPick(sp)) addPick(sp);
  }

  // 4. Fill remaining spots up to 11 by highest OVR while respecting max 4 overseas
  const remainingByOvr = [...players].sort((a, b) => b.overallRating - a.overallRating);
  for (const p of remainingByOvr) {
    if (xi.length >= 11) break;
    if (canPick(p)) addPick(p);
  }

  // Fallback if squad has too many overseas players to fit 11 with <= 4 overseas
  if (xi.length < Math.min(11, players.length)) {
    for (const p of remainingByOvr) {
      if (xi.length >= Math.min(11, players.length)) break;
      if (!picked.has(p.id)) {
        picked.add(p.id);
        xi.push(p);
      }
    }
  }

  // Sort batting order cleanly from openers -> finishers -> lower order
  xi.sort((a, b) => battingOrderScore(b) - battingOrderScore(a));

  const impactSubs = players
    .filter((p) => !picked.has(p.id))
    .sort((a, b) => b.overallRating - a.overallRating)
    .slice(0, 5);

  const byLeadership = [...xi].sort((a, b) => b.temperament + b.overallRating * 0.6 - (a.temperament + a.overallRating * 0.6));
  const wkPicked =
    xi.find((p) => p.primaryRole === 'WICKETKEEPER') ||
    [...xi].sort((a, b) => b.keepingOvr - a.keepingOvr)[0] ||
    null;

  return {
    xi,
    impactSubs,
    captainId: byLeadership[0]?.id ?? null,
    viceCaptainId: byLeadership[1]?.id ?? null,
    wicketkeeperId: wkPicked?.id ?? null,
  };
}

export async function getTeamWithSquad(seasonId: string, teamCode: string) {
  const team = await prisma.franchiseTeam.findUnique({
    where: { seasonId_code: { seasonId, code: teamCode } },
    include: {
      roster: {
        include: { player: true },
        orderBy: [{ priceLakhs: 'desc' }, { createdAt: 'asc' }],
      },
    },
  });
  if (!team) return null;
  return { ...team, roster: hydrateRosterWithBoosts(team.roster) };
}

export async function resolveAuthorizedTeam(
  seasonId: string,
  userId: string,
  isAdmin: boolean,
  teamOverride?: string,
  memberRoleIds: string[] = [],
  requiredDuty?: CoManagerDuty,
  channelId?: string,
  isAdvisor = false
): Promise<{ team: (FranchiseTeam & { roster: RosterWithPlayer[] }) | null; error?: string }> {
  if (teamOverride) {
    const code = resolveTeamCode(teamOverride);
    if (!code) return { team: null, error: `❌ Unknown franchise code \`${teamOverride}\`.` };
    const t = await getTeamWithSquad(seasonId, code);
    if (!t) return { team: null, error: `❌ Team **${code}** not found.` };
    const auth = hasTeamDuty(t, userId, requiredDuty, { isAdmin, memberRoleIds, isAdvisor });
    if (!auth.allowed) {
      return { team: null, error: auth.error };
    }
    return { team: t };
  }

  // If the command is run inside a franchise's War Room channel, prefer that franchise
  // when the caller is authorized (e.g. Owner/Admin, Manager, permitted Advisor, or Co-Manager).
  if (channelId) {
    const roomTeam = await prisma.franchiseTeam.findFirst({
      where: { seasonId, officeChannelId: channelId },
      include: {
        roster: {
          include: { player: true },
          orderBy: [{ priceLakhs: 'desc' }, { createdAt: 'asc' }],
        },
      },
    });
    if (roomTeam) {
      const roomAuth = hasTeamDuty(roomTeam, userId, requiredDuty, { isAdmin, memberRoleIds, isAdvisor });
      if (roomAuth.allowed) {
        return { team: { ...roomTeam, roster: hydrateRosterWithBoosts(roomTeam.roster) } };
      }
      // If an Advisor ran a Lineup/Tactics command inside a War Room without permission, show clear Advisor permission hint
      if (isAdvisor && (requiredDuty === 'LINEUP' || requiredDuty === 'TACTICS')) {
        return { team: null, error: roomAuth.error };
      }
    }
  }

  const managed = await resolveUserTeam(seasonId, userId, memberRoleIds);
  if (!managed) {
    return {
      team: null,
      error: isAdvisor
        ? '🎓 Run `/tactics` or `/lineup` **inside a franchise War Room** (or pass `team:<code>`) once that team\'s Manager or Owner grants **Advisor Edit** permission!'
        : '❌ You do not manage a franchise team in this league. Claim a franchise via `/register` or ask a Manager to appoint you via `/comanager`.',
    };
  }
  const auth = hasTeamDuty(managed, userId, requiredDuty, { isAdmin, memberRoleIds, isAdvisor });
  if (!auth.allowed) {
    return { team: null, error: auth.error };
  }
  const full = await getTeamWithSquad(seasonId, managed.code);
  return { team: full };
}

async function checkSeasonLineupUnlocked(
  seasonId: string,
  bypassLock?: boolean
): Promise<string | null> {
  if (bypassLock) return null;
  const season = await prisma.leagueSeason.findUnique({
    where: { id: seasonId },
    select: { lineupsLocked: true },
  });
  return season?.lineupsLocked
    ? '🔒 **Lineups are currently LOCKED by the Commissioner!** Wait until Matchday lock is lifted to edit your XI/Order/Subs.'
    : null;
}

export async function autoConfigurePlayingXi(
  teamId: string,
  opts: { bypassLock?: boolean } = {}
): Promise<{
  success: boolean;
  message: string;
  xiNames?: string[];
}> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  const lockMsg = await checkSeasonLineupUnlocked(team.seasonId, opts.bypassLock);
  if (lockMsg) return { success: false, message: lockMsg };
  if (team.roster.length === 0) {
    return { success: false, message: `❌ ${team.emoji} **${team.name}** has no players in its squad yet.` };
  }

  const league = getLeagueForTeamCode(team.code);
  const auto = buildAutoPlayingXi(team.roster, league.code);
  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      playingXiJson: JSON.stringify(auto.xi.map((p) => p.id)),
      impactSubsJson: JSON.stringify(auto.impactSubs.map((p) => p.id)),
      captainPlayerId: team.captainPlayerId && auto.xi.some((p) => p.id === team.captainPlayerId)
        ? team.captainPlayerId
        : auto.captainId,
      viceCaptainPlayerId: team.viceCaptainPlayerId && auto.xi.some((p) => p.id === team.viceCaptainPlayerId)
        ? team.viceCaptainPlayerId
        : auto.viceCaptainId,
      wicketkeeperPlayerId: team.wicketkeeperPlayerId && auto.xi.some((p) => p.id === team.wicketkeeperPlayerId)
        ? team.wicketkeeperPlayerId
        : auto.wicketkeeperId,
    },
  });

  return {
    success: true,
    xiNames: auto.xi.map((p) => p.name),
    message: `✅ Auto-picked best **Playing ${auto.xi.length}** (+${auto.impactSubs.length} Impact Subs — max ${league.maxXiOverseas} Overseas in XI + 1 Impact Sub) for ${team.emoji} **${team.name}**!`,
  };
}

export async function setPlayingXiFromNames(
  teamId: string,
  playerQueries: string[],
  opts: { bypassLock?: boolean } = {}
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  const lockMsg = await checkSeasonLineupUnlocked(team.seasonId, opts.bypassLock);
  if (lockMsg) return { success: false, message: lockMsg };

  const squadById = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const pickedIds: string[] = [];
  const pickedPlayers: CricketPlayer[] = [];

  for (const rawName of playerQueries) {
    const clean = rawName.trim();
    if (!clean) continue;
    const matchInSquad = team.roster.find(
      (r) =>
        r.player.name.toLowerCase() === clean.toLowerCase() ||
        r.player.name.toLowerCase().includes(clean.toLowerCase())
    );
    let player = matchInSquad?.player || null;
    if (!player) {
      const globalP = await findPlayerByQuery(clean);
      if (globalP && squadById.has(globalP.id)) {
        player = globalP;
      }
    }
    if (!player) {
      return {
        success: false,
        message: `❌ \`${clean}\` is not in ${team.emoji} **${team.name}**'s squad.`,
      };
    }
    if (pickedIds.includes(player.id)) {
      return { success: false, message: `❌ **${player.name}** was listed twice.` };
    }
    pickedIds.push(player.id);
    pickedPlayers.push(player);
  }

  if (pickedPlayers.length !== Math.min(11, team.roster.length)) {
    return {
      success: false,
      message: `❌ Please specify **${Math.min(11, team.roster.length)}** unique players for your Playing XI (received ${pickedPlayers.length}).`,
    };
  }

  const league = getLeagueForTeamCode(team.code);
  const overseasCount = pickedPlayers.filter((p) => isPlayerOverseasForLeague(p.country, league.code)).length;
  if (overseasCount > league.maxXiOverseas) {
    return {
      success: false,
      message: `❌ Starting Playing XI can have at most **${league.maxXiOverseas} overseas players** (${league.shortName} rules, you picked ${overseasCount}). *(Put an extra overseas player on the Impact Bench!)*`,
    };
  }

  const pickedSet = new Set(pickedIds);
  const subs = team.roster
    .map((r) => r.player)
    .filter((p) => !pickedSet.has(p.id))
    .sort((a, b) => b.overallRating - a.overallRating)
    .slice(0, 5)
    .map((p) => p.id);

  const wk = pickedPlayers.find((p) => p.primaryRole === 'WICKETKEEPER') || pickedPlayers[0];

  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      playingXiJson: JSON.stringify(pickedIds),
      impactSubsJson: JSON.stringify(subs),
      wicketkeeperPlayerId: pickedSet.has(team.wicketkeeperPlayerId || '') ? team.wicketkeeperPlayerId : wk.id,
      captainPlayerId: pickedSet.has(team.captainPlayerId || '') ? team.captainPlayerId : pickedIds[0],
      viceCaptainPlayerId: pickedSet.has(team.viceCaptainPlayerId || '') ? team.viceCaptainPlayerId : pickedIds[1] ?? null,
    },
  });

  return {
    success: true,
    message: `✅ Saved Playing XI batting order (${overseasCount}/${MAX_XI_OVERSEAS} Overseas in Starting XI; 5th Overseas allowed as Impact Player) for ${team.emoji} **${team.name}**!`,
  };
}

export function resolveTeamXiAndSubs(team: FranchiseTeam & { roster: RosterWithPlayer[] }): {
  xi: CricketPlayer[];
  subs: CricketPlayer[];
  bench: CricketPlayer[];
  capId: string | null;
  vcId: string | null;
  wkId: string | null;
  isSavedCustom: boolean;
} {
  const byId = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const savedXi = parseJsonIdList(team.playingXiJson)
    .map((id) => byId.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const savedSubs = parseJsonIdList(team.impactSubsJson)
    .map((id) => byId.get(id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const fallback = buildAutoPlayingXi(team.roster, team.code);

  const xi = savedXi.length > 0 ? savedXi : fallback.xi;
  const xiSet = new Set(xi.map((p) => p.id));
  const bench = team.roster.map((r) => r.player).filter((p) => !xiSet.has(p.id));
  const subs =
    savedXi.length > 0 && savedSubs.length > 0
      ? savedSubs.filter((p) => !xiSet.has(p.id))
      : bench.slice().sort((a, b) => b.overallRating - a.overallRating).slice(0, 5);

  const capId = team.captainPlayerId && xiSet.has(team.captainPlayerId) ? team.captainPlayerId : fallback.captainId;
  const vcId = team.viceCaptainPlayerId && xiSet.has(team.viceCaptainPlayerId) ? team.viceCaptainPlayerId : fallback.viceCaptainId;
  const wkId = team.wicketkeeperPlayerId && xiSet.has(team.wicketkeeperPlayerId) ? team.wicketkeeperPlayerId : fallback.wicketkeeperId;

  return { xi, subs, bench, capId, vcId, wkId, isSavedCustom: savedXi.length > 0 };
}

function buildReconciledLineupUpdate(opts: {
  team: FranchiseTeam & { roster: RosterWithPlayer[] };
  xiIds: string[];
  preferredSubIds?: string[];
}) {
  const rosterIds = new Set(opts.team.roster.map((r) => r.playerId));
  const cleanXiIds = opts.xiIds.filter((id, idx, arr) => rosterIds.has(id) && arr.indexOf(id) === idx);
  const xiSet = new Set(cleanXiIds);
  const byId = new Map(opts.team.roster.map((r) => [r.playerId, r.player]));
  const xiPlayers = cleanXiIds.map((id) => byId.get(id)!).filter(Boolean);

  const subIds =
    opts.preferredSubIds && opts.preferredSubIds.length > 0
      ? opts.preferredSubIds.filter((id, idx, arr) => rosterIds.has(id) && !xiSet.has(id) && arr.indexOf(id) === idx).slice(0, 5)
      : opts.team.roster
          .map((r) => r.player)
          .filter((p) => !xiSet.has(p.id))
          .sort((a, b) => b.overallRating - a.overallRating)
          .slice(0, 5)
          .map((p) => p.id);

  const defaultWk = xiPlayers.find((p) => p.primaryRole === 'WICKETKEEPER')?.id || cleanXiIds[0] || null;
  const defaultCap = cleanXiIds[0] || null;
  const defaultVc = cleanXiIds.find((id) => id !== (opts.team.captainPlayerId && xiSet.has(opts.team.captainPlayerId) ? opts.team.captainPlayerId : defaultCap)) || null;

  return {
    playingXiJson: JSON.stringify(cleanXiIds),
    impactSubsJson: JSON.stringify(subIds),
    wicketkeeperPlayerId: opts.team.wicketkeeperPlayerId && xiSet.has(opts.team.wicketkeeperPlayerId) ? opts.team.wicketkeeperPlayerId : defaultWk,
    captainPlayerId: opts.team.captainPlayerId && xiSet.has(opts.team.captainPlayerId) ? opts.team.captainPlayerId : defaultCap,
    viceCaptainPlayerId:
      opts.team.viceCaptainPlayerId && xiSet.has(opts.team.viceCaptainPlayerId) ? opts.team.viceCaptainPlayerId : defaultVc,
  };
}

export async function setPlayingXiFromIds(
  teamId: string,
  selectedPlayerIds: string[],
  opts: { bypassLock?: boolean } = {}
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  const lockMsg = await checkSeasonLineupUnlocked(team.seasonId, opts.bypassLock);
  if (lockMsg) return { success: false, message: lockMsg };

  const byId = new Map(team.roster.map((r) => [r.playerId, r.player]));
  const chosenUnique = selectedPlayerIds.filter((id, idx, arr) => byId.has(id) && arr.indexOf(id) === idx);
  const expectedCount = Math.min(11, team.roster.length);

  if (chosenUnique.length !== expectedCount) {
    return {
      success: false,
      message: `❌ Please select **${expectedCount}** unique players for your Starting XI (received ${chosenUnique.length}).`,
    };
  }

  const league = getLeagueForTeamCode(team.code);
  const chosenSet = new Set(chosenUnique);
  const chosenPlayers = chosenUnique.map((id) => byId.get(id)!);
  const overseasCount = chosenPlayers.filter((p) => isPlayerOverseasForLeague(p.country, league.code)).length;
  if (overseasCount > league.maxXiOverseas) {
    return {
      success: false,
      message: `❌ Starting Playing XI can have at most **${league.maxXiOverseas} overseas players** (${league.shortName}, you picked ${overseasCount}). Keep extra Overseas on the Impact Bench!`,
    };
  }

  // Preserve current batting order for players remaining in the XI; append newly added players at the end.
  const currentXiIds = resolveTeamXiAndSubs(team).xi.map((p) => p.id);
  const preservedOrder = currentXiIds.filter((id) => chosenSet.has(id));
  const newlyAdded = chosenUnique.filter((id) => !preservedOrder.includes(id));
  const nextXiIds = [...preservedOrder, ...newlyAdded];

  const existingSavedSubs = parseJsonIdList(team.impactSubsJson);
  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: buildReconciledLineupUpdate({
      team,
      xiIds: nextXiIds,
      preferredSubIds: existingSavedSubs,
    }),
  });

  return {
    success: true,
    message: `✅ Saved Playing ${nextXiIds.length} (**${overseasCount}/${league.maxXiOverseas} Overseas**) while keeping your batting order! Use **↕️ Batting Order** if you want to shift positions.`,
  };
}

export async function reorderPlayingXiPlayer(
  teamId: string,
  playerId: string,
  move: 'UP' | 'DOWN' | 'TOP' | 'BOTTOM' | number,
  opts: { bypassLock?: boolean } = {}
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  const lockMsg = await checkSeasonLineupUnlocked(team.seasonId, opts.bypassLock);
  if (lockMsg) return { success: false, message: lockMsg };

  const resolved = resolveTeamXiAndSubs(team);
  const ids = resolved.xi.map((p) => p.id);
  const fromIdx = ids.indexOf(playerId);
  if (fromIdx === -1) {
    return { success: false, message: '❌ Selected player is not currently in your Starting XI.' };
  }

  let toIdx = fromIdx;
  if (move === 'UP') toIdx = Math.max(0, fromIdx - 1);
  else if (move === 'DOWN') toIdx = Math.min(ids.length - 1, fromIdx + 1);
  else if (move === 'TOP') toIdx = 0;
  else if (move === 'BOTTOM') toIdx = ids.length - 1;
  else if (Number.isInteger(move)) toIdx = Math.max(0, Math.min(ids.length - 1, move));

  if (fromIdx !== toIdx) {
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
  }

  const savedSubs = parseJsonIdList(team.impactSubsJson);
  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: buildReconciledLineupUpdate({
      team,
      xiIds: ids,
      preferredSubIds: savedSubs.length > 0 ? savedSubs : resolved.subs.map((p) => p.id),
    }),
  });

  const playerName = team.roster.find((r) => r.playerId === playerId)?.player.name || 'Player';
  return {
    success: true,
    message: `↕️ Moved **${playerName}** to **#${toIdx + 1}** in batting order.`,
  };
}

export async function swapPlayingXiPlayers(
  teamId: string,
  playerAId: string,
  playerBId: string,
  opts: { bypassLock?: boolean } = {}
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  const lockMsg = await checkSeasonLineupUnlocked(team.seasonId, opts.bypassLock);
  if (lockMsg) return { success: false, message: lockMsg };

  const resolved = resolveTeamXiAndSubs(team);
  const ids = resolved.xi.map((p) => p.id);
  const idxA = ids.indexOf(playerAId);
  const idxB = ids.indexOf(playerBId);
  if (idxA === -1 || idxB === -1) {
    return { success: false, message: '❌ Both players must be in your Starting XI to swap slots.' };
  }
  if (idxA === idxB) {
    return { success: true, message: 'ℹ️ That player is already in that slot.' };
  }

  [ids[idxA], ids[idxB]] = [ids[idxB], ids[idxA]];
  const savedSubs = parseJsonIdList(team.impactSubsJson);
  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: buildReconciledLineupUpdate({
      team,
      xiIds: ids,
      preferredSubIds: savedSubs.length > 0 ? savedSubs : resolved.subs.map((p) => p.id),
    }),
  });

  const nameA = team.roster.find((r) => r.playerId === playerAId)?.player.name || 'Player A';
  const nameB = team.roster.find((r) => r.playerId === playerBId)?.player.name || 'Player B';
  return {
    success: true,
    message: `🔁 Swapped **#${idxA + 1} ${nameA}** ↔ **#${idxB + 1} ${nameB}**.`,
  };
}

export async function setImpactSubsFromIds(
  teamId: string,
  subIds: string[],
  opts: { bypassLock?: boolean } = {}
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  const lockMsg = await checkSeasonLineupUnlocked(team.seasonId, opts.bypassLock);
  if (lockMsg) return { success: false, message: lockMsg };

  const resolved = resolveTeamXiAndSubs(team);
  const xiIds = resolved.xi.map((p) => p.id);
  const xiSet = new Set(xiIds);
  const rosterSet = new Set(team.roster.map((r) => r.playerId));
  const cleanSubs = subIds.filter((id, idx, arr) => rosterSet.has(id) && !xiSet.has(id) && arr.indexOf(id) === idx).slice(0, 5);

  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: {
      ...(!resolved.isSavedCustom ? buildReconciledLineupUpdate({ team, xiIds, preferredSubIds: cleanSubs }) : {}),
      impactSubsJson: JSON.stringify(cleanSubs),
    },
  });

  return {
    success: true,
    message: `🔄 Saved **${cleanSubs.length}** Impact Bench options.`,
  };
}

export async function assignTeamLeadershipRole(
  teamId: string,
  role: 'CAPTAIN' | 'VICE_CAPTAIN' | 'WICKETKEEPER',
  playerIdOrQuery: string,
  opts: { bypassLock?: boolean } = {}
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  const lockMsg = await checkSeasonLineupUnlocked(team.seasonId, opts.bypassLock);
  if (lockMsg) return { success: false, message: lockMsg };

  const q = playerIdOrQuery.trim().toLowerCase();
  const match =
    team.roster.find((r) => r.playerId === playerIdOrQuery) ||
    team.roster.find((r) => r.player.name.toLowerCase() === q) ||
    team.roster.find((r) => r.player.name.toLowerCase().includes(q));
  if (!match) {
    return {
      success: false,
      message: `❌ Could not find \`${playerIdOrQuery}\` in ${team.emoji} **${team.name}**'s squad.`,
    };
  }

  const data =
    role === 'CAPTAIN'
      ? { captainPlayerId: match.playerId }
      : role === 'VICE_CAPTAIN'
      ? { viceCaptainPlayerId: match.playerId }
      : { wicketkeeperPlayerId: match.playerId };

  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data,
  });

  const label = role === 'CAPTAIN' ? 'Captain (C)' : role === 'VICE_CAPTAIN' ? 'Vice-Captain (VC)' : 'Wicketkeeper (WK)';
  return {
    success: true,
    message: `✅ **${match.player.name}** appointed as **${label}** of ${team.emoji} **${team.name}**!`,
  };
}

export async function updateTeamTactics(
  teamId: string,
  patch: Partial<TeamTacticsConfig>
): Promise<TeamTacticsConfig> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const next = parseTeamTactics(JSON.stringify({ ...current, ...patch }));
  await prisma.franchiseTeam.update({
    where: { id: team.id },
    data: { tacticsJson: JSON.stringify(next) },
  });
  return next;
}

export async function setBowlerTacticalPlan(
  teamId: string,
  playerId: string,
  patch: Partial<BowlerTacticalPlan>
): Promise<TeamTacticsConfig> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const prev = current.bowlerPlans[playerId] || {};
  const merged: BowlerTacticalPlan = {
    fieldSetting: patch.fieldSetting ?? prev.fieldSetting ?? 'FOLLOW_PHASE',
    bowlingLine: patch.bowlingLine ?? prev.bowlingLine ?? 'FOLLOW_PHASE',
    bowlPlan: patch.bowlPlan ?? prev.bowlPlan ?? 'FOLLOW_PHASE',
  };
  const nextPlans = { ...current.bowlerPlans };
  if (
    merged.fieldSetting === 'FOLLOW_PHASE' &&
    merged.bowlingLine === 'FOLLOW_PHASE' &&
    merged.bowlPlan === 'FOLLOW_PHASE'
  ) {
    delete nextPlans[playerId];
  } else {
    nextPlans[playerId] = merged;
  }
  return updateTeamTactics(teamId, { bowlerPlans: nextPlans });
}

export async function setBatterTacticalPlan(
  teamId: string,
  playerId: string,
  patch: Partial<BatterTacticalPlan>
): Promise<TeamTacticsConfig> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const prev = current.batterPlans[playerId] || {};
  const merged: BatterTacticalPlan = {
    tempo: patch.tempo ?? prev.tempo ?? 'FOLLOW_PHASE',
    intent: patch.intent ?? prev.intent ?? 'NATURAL',
  };
  const nextPlans = { ...current.batterPlans };
  if (merged.tempo === 'FOLLOW_PHASE' && merged.intent === 'NATURAL') {
    delete nextPlans[playerId];
  } else {
    nextPlans[playerId] = merged;
  }
  return updateTeamTactics(teamId, { batterPlans: nextPlans });
}

export async function setOppositionMatchupPlan(
  teamId: string,
  targetBatterId: string,
  patch: Partial<BatterMatchupPlan> & { clearPreferredBowler?: boolean }
): Promise<TeamTacticsConfig> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const prev = current.matchupPlans[targetBatterId] || {};
  const preferredBowlerId = patch.clearPreferredBowler
    ? undefined
    : patch.preferredBowlerId !== undefined
    ? patch.preferredBowlerId || undefined
    : prev.preferredBowlerId;
  const merged: BatterMatchupPlan = {
    ...(patch.playerName || prev.playerName ? { playerName: patch.playerName || prev.playerName } : {}),
    fieldSetting: patch.fieldSetting ?? prev.fieldSetting ?? 'FOLLOW_PHASE',
    bowlingLine: patch.bowlingLine ?? prev.bowlingLine ?? 'FOLLOW_PHASE',
    ...(preferredBowlerId ? { preferredBowlerId } : {}),
  };
  const nextPlans = { ...current.matchupPlans };
  if (merged.fieldSetting === 'FOLLOW_PHASE' && merged.bowlingLine === 'FOLLOW_PHASE' && !merged.preferredBowlerId) {
    delete nextPlans[targetBatterId];
  } else {
    nextPlans[targetBatterId] = merged;
  }
  return updateTeamTactics(teamId, { matchupPlans: nextPlans });
}

export async function assignBowlerToOvers(
  teamId: string,
  playerIdOrAuto: string,
  overs: number[]
): Promise<TeamTacticsConfig> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const nextMap = { ...current.overBowlerPlan };
  for (const ov of overs) {
    if (!Number.isInteger(ov) || ov < 1 || ov > 20) continue;
    if (playerIdOrAuto === 'AUTO' || playerIdOrAuto === 'CLEAR') {
      delete nextMap[String(ov)];
    } else {
      nextMap[String(ov)] = playerIdOrAuto;
    }
  }
  return updateTeamTactics(teamId, { overBowlerPlan: nextMap });
}

export async function setSituationalImpactPlan(
  teamId: string,
  scenario: ImpactScenarioKey,
  patch: Partial<SituationalImpactPlan> & {
    clearSubIn?: boolean;
    clearSubOut?: boolean;
    clearBatPos?: boolean;
    clearTossSwap?: boolean;
    clearTossSwapIn?: boolean;
    clearTossSwapOut?: boolean;
    reset?: boolean;
  }
): Promise<TeamTacticsConfig> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const key = scenario === 'BAT_FIRST' ? 'impactBatFirstPlan' : 'impactBowlFirstPlan';
  if (patch.reset) {
    return updateTeamTactics(teamId, { [key]: defaultSituationalImpactPlan() });
  }
  const prev = current[key] || defaultSituationalImpactPlan();
  const subInPlayerId = patch.clearSubIn
    ? undefined
    : patch.subInPlayerId !== undefined
    ? patch.subInPlayerId || undefined
    : prev.subInPlayerId;
  const subOutPlayerId = patch.clearSubOut
    ? undefined
    : patch.subOutPlayerId !== undefined
    ? patch.subOutPlayerId || undefined
    : prev.subOutPlayerId;
  const targetBatPos = patch.clearBatPos
    ? undefined
    : patch.targetBatPos !== undefined
    ? patch.targetBatPos || undefined
    : prev.targetBatPos;
  const tossSwapInPlayerId =
    patch.clearTossSwap || patch.clearTossSwapIn
      ? undefined
      : patch.tossSwapInPlayerId !== undefined
      ? patch.tossSwapInPlayerId || undefined
      : prev.tossSwapInPlayerId;
  const tossSwapOutPlayerId =
    patch.clearTossSwap || patch.clearTossSwapOut
      ? undefined
      : patch.tossSwapOutPlayerId !== undefined
      ? patch.tossSwapOutPlayerId || undefined
      : prev.tossSwapOutPlayerId;
  const triggerMode = patch.triggerMode ?? prev.triggerMode;
  const nextPlan = sanitizeSituationalImpactPlan({
    enabled:
      patch.enabled ??
      (triggerMode !== 'AUTO' || Boolean(subInPlayerId) || Boolean(subOutPlayerId)),
    triggerMode,
    triggerOver: patch.triggerOver ?? prev.triggerOver,
    triggerWickets: patch.triggerWickets ?? prev.triggerWickets,
    subInPlayerId,
    subOutPlayerId,
    targetBatPos,
    tossSwapInPlayerId,
    tossSwapOutPlayerId,
  });
  return updateTeamTactics(teamId, { [key]: nextPlan });
}

function retainRosterPlayersInSnapshot(
  snap: TacticsPresetSnapshot,
  rosterIds: Set<string>
): TacticsPresetSnapshot {
  const next = parseTacticsSnapshot(snap);
  for (const pid of Object.keys(next.bowlerPlans)) {
    if (!rosterIds.has(pid)) delete next.bowlerPlans[pid];
  }
  for (const pid of Object.keys(next.batterPlans)) {
    if (!rosterIds.has(pid)) delete next.batterPlans[pid];
  }
  for (const [overKey, bowlerId] of Object.entries(next.overBowlerPlan)) {
    if (!rosterIds.has(bowlerId)) delete next.overBowlerPlan[overKey];
  }
  for (const mPlan of Object.values(next.matchupPlans)) {
    if (mPlan.preferredBowlerId && !rosterIds.has(mPlan.preferredBowlerId)) {
      delete mPlan.preferredBowlerId;
    }
  }
  for (const plan of [next.impactBatFirstPlan, next.impactBowlFirstPlan]) {
    if (plan.subInPlayerId && !rosterIds.has(plan.subInPlayerId)) delete plan.subInPlayerId;
    if (plan.subOutPlayerId && !rosterIds.has(plan.subOutPlayerId)) delete plan.subOutPlayerId;
    if (plan.tossSwapInPlayerId && !rosterIds.has(plan.tossSwapInPlayerId)) delete plan.tossSwapInPlayerId;
    if (plan.tossSwapOutPlayerId && !rosterIds.has(plan.tossSwapOutPlayerId)) delete plan.tossSwapOutPlayerId;
    if (plan.triggerMode === 'AUTO' && !plan.subInPlayerId && !plan.subOutPlayerId) {
      plan.enabled = false;
    }
  }
  return next;
}

function stripPlayersFromSnapshot(snap: TacticsPresetSnapshot, leavingIds: Set<string>): void {
  for (const pid of leavingIds) {
    delete snap.bowlerPlans[pid];
    delete snap.batterPlans[pid];
  }
  for (const [overKey, bowlerId] of Object.entries(snap.overBowlerPlan)) {
    if (leavingIds.has(bowlerId)) delete snap.overBowlerPlan[overKey];
  }
  for (const mPlan of Object.values(snap.matchupPlans)) {
    if (mPlan.preferredBowlerId && leavingIds.has(mPlan.preferredBowlerId)) {
      delete mPlan.preferredBowlerId;
    }
  }
  for (const plan of [snap.impactBatFirstPlan, snap.impactBowlFirstPlan]) {
    if (plan.subInPlayerId && leavingIds.has(plan.subInPlayerId)) delete plan.subInPlayerId;
    if (plan.subOutPlayerId && leavingIds.has(plan.subOutPlayerId)) delete plan.subOutPlayerId;
    if (plan.tossSwapInPlayerId && leavingIds.has(plan.tossSwapInPlayerId)) delete plan.tossSwapInPlayerId;
    if (plan.tossSwapOutPlayerId && leavingIds.has(plan.tossSwapOutPlayerId)) delete plan.tossSwapOutPlayerId;
    if (plan.triggerMode === 'AUTO' && !plan.subInPlayerId && !plan.subOutPlayerId) {
      plan.enabled = false;
    }
  }
}

export async function saveTacticsPreset(
  teamId: string,
  slot: TacticsPresetSlot,
  customName?: string
): Promise<{ success: boolean; message: string; tactics: TeamTacticsConfig; preset: SavedTacticsPreset }> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const key = String(slot) as TacticsPresetSlotKey;
  const existing = current.savedPresets?.[key];
  const cleanName = customName?.trim().slice(0, 32) || existing?.name || defaultTacticsPresetName(slot);
  const preset: SavedTacticsPreset = {
    slot,
    name: cleanName,
    savedAt: new Date().toISOString(),
    snapshot: extractTacticsSnapshot(current),
  };
  const next = await updateTeamTactics(teamId, {
    activePresetSlot: slot,
    savedPresets: {
      ...(current.savedPresets || {}),
      [key]: preset,
    },
  });
  return {
    success: true,
    tactics: next,
    preset,
    message: `💾 Saved current tactics into **Slot #${slot} — ${cleanName}** and marked it active!`,
  };
}

export async function loadTacticsPreset(
  teamId: string,
  slot: TacticsPresetSlot
): Promise<{ success: boolean; message: string; tactics: TeamTacticsConfig }> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({
    where: { id: teamId },
    include: { roster: { select: { playerId: true } } },
  });
  const current = parseTeamTactics(team.tacticsJson);
  const key = String(slot) as TacticsPresetSlotKey;
  const preset = current.savedPresets?.[key];
  if (!preset) {
    return {
      success: false,
      tactics: current,
      message: `❌ **Preset Slot #${slot}** is empty! Save your current tactics into Slot #${slot} first.`,
    };
  }
  const rosterIds = new Set(team.roster.map((r) => r.playerId));
  const cleanSnap = retainRosterPlayersInSnapshot(preset.snapshot, rosterIds);
  const next = await updateTeamTactics(teamId, {
    ...cleanSnap,
    activePresetSlot: slot,
    savedPresets: current.savedPresets,
  });
  return {
    success: true,
    tactics: next,
    message: `✅ Activated **Preset #${slot} — ${preset.name}** for all upcoming matches & friendlies!`,
  };
}

export async function renameTacticsPreset(
  teamId: string,
  slot: TacticsPresetSlot,
  newName: string
): Promise<{ success: boolean; message: string; tactics: TeamTacticsConfig }> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const key = String(slot) as TacticsPresetSlotKey;
  const cleanName = newName.trim().slice(0, 32);
  if (!cleanName) {
    return { success: false, tactics: current, message: '❌ Preset name cannot be empty.' };
  }
  const existing = current.savedPresets?.[key];
  if (!existing) {
    return {
      success: false,
      tactics: current,
      message: `❌ Save a tactic into **Slot #${slot}** before renaming it.`,
    };
  }
  const next = await updateTeamTactics(teamId, {
    savedPresets: {
      ...(current.savedPresets || {}),
      [key]: { ...existing, name: cleanName },
    },
  });
  return {
    success: true,
    tactics: next,
    message: `✏️ Renamed **Slot #${slot}** to **${cleanName}**!`,
  };
}

export async function deleteTacticsPreset(
  teamId: string,
  slot: TacticsPresetSlot
): Promise<{ success: boolean; message: string; tactics: TeamTacticsConfig }> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const key = String(slot) as TacticsPresetSlotKey;
  const existing = current.savedPresets?.[key];
  if (!existing) {
    return { success: false, tactics: current, message: `ℹ️ **Slot #${slot}** is already empty.` };
  }
  const nextPresets = { ...(current.savedPresets || {}) };
  delete nextPresets[key];
  const next = await updateTeamTactics(teamId, {
    savedPresets: nextPresets,
    ...(current.activePresetSlot === slot ? { activePresetSlot: null } : {}),
  });
  return {
    success: true,
    tactics: next,
    message: `🗑️ Cleared **Slot #${slot} (${existing.name})**. Active match tactics were kept untouched.`,
  };
}

export async function resetTeamTacticsToDefault(teamId: string): Promise<TeamTacticsConfig> {
  const team = await prisma.franchiseTeam.findUniqueOrThrow({ where: { id: teamId } });
  const current = parseTeamTactics(team.tacticsJson);
  const fresh: TeamTacticsConfig = {
    ...DEFAULT_TACTICS,
    bowlerPlans: {},
    batterPlans: {},
    matchupPlans: {},
    overBowlerPlan: {},
    impactBatFirstPlan: defaultSituationalImpactPlan(),
    impactBowlFirstPlan: defaultSituationalImpactPlan(),
    activePresetSlot: null,
    savedPresets: current.savedPresets || {},
  };
  await prisma.franchiseTeam.update({
    where: { id: teamId },
    data: { tacticsJson: JSON.stringify(fresh) },
  });
  return fresh;
}

/**
 * Strips removed player IDs from a franchise's Playing XI, Impact Subs, leadership slots,
 * and per-player/per-over/matchup/impact tactical plans (plus any saved presets) so roster releases,
 * swaps, and trades never leave stale references behind.
 */
export function stripPlayersFromTeamPlanning(team: FranchiseTeam, leavingIds: Set<string>) {
  const xi = parseJsonIdList(team.playingXiJson).filter((id) => !leavingIds.has(id));
  const subs = parseJsonIdList(team.impactSubsJson).filter((id) => !leavingIds.has(id));
  const tactics = parseTeamTactics(team.tacticsJson);

  stripPlayersFromSnapshot(tactics, leavingIds);
  if (tactics.savedPresets) {
    for (const preset of Object.values(tactics.savedPresets)) {
      if (preset?.snapshot) {
        stripPlayersFromSnapshot(preset.snapshot, leavingIds);
      }
    }
  }

  return {
    captainPlayerId: team.captainPlayerId && leavingIds.has(team.captainPlayerId) ? null : team.captainPlayerId,
    viceCaptainPlayerId:
      team.viceCaptainPlayerId && leavingIds.has(team.viceCaptainPlayerId) ? null : team.viceCaptainPlayerId,
    wicketkeeperPlayerId:
      team.wicketkeeperPlayerId && leavingIds.has(team.wicketkeeperPlayerId) ? null : team.wicketkeeperPlayerId,
    playingXiJson: JSON.stringify(xi),
    impactSubsJson: JSON.stringify(subs),
    tacticsJson: JSON.stringify(tactics),
  };
}
