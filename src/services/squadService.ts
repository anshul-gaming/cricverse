import { prisma } from '../database/prisma.js';
import { MAX_XI_OVERSEAS } from '../config/constants.js';
import { resolveTeamCode } from '../config/teams.js';
import { findPlayerByQuery } from './playerService.js';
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
export type FieldSettingOption = FieldPresetKey | 'FOLLOW_PHASE';
export type BowlingLineOption = BowlingLinePlan | 'FOLLOW_PHASE';
export type MatchPhaseKey = 'PP' | 'MID' | 'DEATH';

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

export interface TeamTacticsConfig {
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

export function parseTeamTactics(rawJson: string | null | undefined): TeamTacticsConfig {
  try {
    const parsed = rawJson ? JSON.parse(rawJson) : {};
    const legacyField = isValidFieldPreset(parsed.fieldSetting) ? parsed.fieldSetting : DEFAULT_TACTICS.fieldSetting;
    const legacyLine = isValidBowlingLine(parsed.bowlingLine) ? parsed.bowlingLine : DEFAULT_TACTICS.bowlingLine;
    return {
      powerplayBat: parsed.powerplayBat || DEFAULT_TACTICS.powerplayBat,
      middleBat: parsed.middleBat || DEFAULT_TACTICS.middleBat,
      deathBat: parsed.deathBat || DEFAULT_TACTICS.deathBat,
      powerplayBowl: parsed.powerplayBowl || DEFAULT_TACTICS.powerplayBowl,
      middleBowl: parsed.middleBowl || DEFAULT_TACTICS.middleBowl,
      deathBowl: parsed.deathBowl || DEFAULT_TACTICS.deathBowl,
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
      impactSubMode: parsed.impactSubMode || DEFAULT_TACTICS.impactSubMode,
    };
  } catch {
    return {
      ...DEFAULT_TACTICS,
      bowlerPlans: {},
      batterPlans: {},
      matchupPlans: {},
      overBowlerPlan: {},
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

function battingOrderScore(p: CricketPlayer): number {
  const orderBase: Record<string, number> = {
    OPENER: 100,
    TOP_ORDER: 85,
    MIDDLE_ORDER: 65,
    FINISHER: 45,
    LOWER_ORDER: 15,
  };
  return (orderBase[p.battingOrderHint] ?? 50) * 10 + p.battingOvr;
}

export function buildAutoPlayingXi(roster: RosterWithPlayer[]): {
  xi: CricketPlayer[];
  impactSubs: CricketPlayer[];
  captainId: string | null;
  viceCaptainId: string | null;
  wicketkeeperId: string | null;
} {
  const players = roster.map((r) => r.player);
  const picked = new Set<string>();
  const xi: CricketPlayer[] = [];
  let overseasCount = 0;

  const canPick = (p: CricketPlayer): boolean => {
    if (picked.has(p.id)) return false;
    if (p.isOverseas && overseasCount >= MAX_XI_OVERSEAS) return false;
    return true;
  };

  const addPick = (p: CricketPlayer) => {
    picked.add(p.id);
    if (p.isOverseas) overseasCount++;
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
  return await prisma.franchiseTeam.findUnique({
    where: { seasonId_code: { seasonId, code: teamCode } },
    include: {
      roster: {
        include: { player: true },
        orderBy: [{ priceLakhs: 'desc' }, { createdAt: 'asc' }],
      },
    },
  });
}

export async function resolveAuthorizedTeam(
  seasonId: string,
  userId: string,
  isAdmin: boolean,
  teamOverride?: string,
  memberRoleIds: string[] = [],
  requiredDuty?: CoManagerDuty,
  channelId?: string
): Promise<{ team: (FranchiseTeam & { roster: RosterWithPlayer[] }) | null; error?: string }> {
  if (teamOverride) {
    const code = resolveTeamCode(teamOverride);
    if (!code) return { team: null, error: `❌ Unknown IPL team \`${teamOverride}\`.` };
    const t = await getTeamWithSquad(seasonId, code);
    if (!t) return { team: null, error: `❌ Team **${code}** not found.` };
    const auth = hasTeamDuty(t, userId, requiredDuty, { isAdmin, memberRoleIds });
    if (!auth.allowed) {
      return { team: null, error: auth.error };
    }
    return { team: t };
  }

  // If the command is run inside a franchise's War Room channel, prefer that franchise
  // when the caller is authorized (e.g. Owner/Admin or that team's Manager/Co-Manager).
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
      const roomAuth = hasTeamDuty(roomTeam, userId, requiredDuty, { isAdmin, memberRoleIds });
      if (roomAuth.allowed) {
        return { team: roomTeam };
      }
    }
  }

  const managed = await resolveUserTeam(seasonId, userId, memberRoleIds);
  if (!managed) {
    return {
      team: null,
      error: '❌ You do not manage an IPL team in this season. Claim a franchise via `/register` or ask a Manager to appoint you via `/comanager`.',
    };
  }
  const auth = hasTeamDuty(managed, userId, requiredDuty, { isAdmin, memberRoleIds });
  if (!auth.allowed) {
    return { team: null, error: auth.error };
  }
  const full = await getTeamWithSquad(seasonId, managed.code);
  return { team: full };
}

export async function autoConfigurePlayingXi(teamId: string): Promise<{
  success: boolean;
  message: string;
  xiNames?: string[];
}> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };
  if (team.roster.length === 0) {
    return { success: false, message: `❌ ${team.emoji} **${team.name}** has no players in its squad yet.` };
  }

  const auto = buildAutoPlayingXi(team.roster);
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
    message: `✅ Auto-picked best **Playing ${auto.xi.length}** (+${auto.impactSubs.length} Impact Subs — max 4 Overseas in XI, 5th allowed as Impact Sub) for ${team.emoji} **${team.name}**!`,
  };
}

export async function setPlayingXiFromNames(
  teamId: string,
  playerQueries: string[]
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };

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

  const overseasCount = pickedPlayers.filter((p) => p.isOverseas).length;
  if (overseasCount > MAX_XI_OVERSEAS) {
    return {
      success: false,
      message: `❌ Starting Playing XI can have at most **${MAX_XI_OVERSEAS} overseas players** (you picked ${overseasCount}). *(Put a 5th overseas player on the Impact Bench to enter as Impact Player!)*`,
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

export async function assignTeamLeadershipRole(
  teamId: string,
  role: 'CAPTAIN' | 'VICE_CAPTAIN' | 'WICKETKEEPER',
  playerQuery: string
): Promise<{ success: boolean; message: string }> {
  const team = await prisma.franchiseTeam.findUnique({
    where: { id: teamId },
    include: { roster: { include: { player: true } } },
  });
  if (!team) return { success: false, message: '❌ Team not found.' };

  const match = team.roster.find(
    (r) =>
      r.player.name.toLowerCase() === playerQuery.trim().toLowerCase() ||
      r.player.name.toLowerCase().includes(playerQuery.trim().toLowerCase())
  );
  if (!match) {
    return {
      success: false,
      message: `❌ Could not find \`${playerQuery}\` in ${team.emoji} **${team.name}**'s squad.`,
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

export async function resetTeamTacticsToDefault(teamId: string): Promise<TeamTacticsConfig> {
  const fresh: TeamTacticsConfig = {
    ...DEFAULT_TACTICS,
    bowlerPlans: {},
    batterPlans: {},
    matchupPlans: {},
    overBowlerPlan: {},
  };
  await prisma.franchiseTeam.update({
    where: { id: teamId },
    data: { tacticsJson: JSON.stringify(fresh) },
  });
  return fresh;
}

/**
 * Strips removed player IDs from a franchise's Playing XI, Impact Subs, leadership slots,
 * and per-player/per-over/matchup tactical plans so roster releases, swaps, and trades never
 * leave stale references behind.
 */
export function stripPlayersFromTeamPlanning(team: FranchiseTeam, leavingIds: Set<string>) {
  const xi = parseJsonIdList(team.playingXiJson).filter((id) => !leavingIds.has(id));
  const subs = parseJsonIdList(team.impactSubsJson).filter((id) => !leavingIds.has(id));
  const tactics = parseTeamTactics(team.tacticsJson);

  for (const pid of leavingIds) {
    delete tactics.bowlerPlans[pid];
    delete tactics.batterPlans[pid];
  }
  for (const [overKey, bowlerId] of Object.entries(tactics.overBowlerPlan)) {
    if (leavingIds.has(bowlerId)) {
      delete tactics.overBowlerPlan[overKey];
    }
  }
  for (const mPlan of Object.values(tactics.matchupPlans)) {
    if (mPlan.preferredBowlerId && leavingIds.has(mPlan.preferredBowlerId)) {
      delete mPlan.preferredBowlerId;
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
