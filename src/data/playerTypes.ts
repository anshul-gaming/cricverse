import { formatSlug } from '../utils/formatters.js';

export type PrimaryRole = 'BATTER' | 'WICKETKEEPER' | 'ALL_ROUNDER' | 'BOWLER';
export type RetentionCategory = 'Batters' | 'Wicketkeepers' | 'All-Rounders' | 'Bowlers';
export type AllRounderType = 'NONE' | 'PACE_ALL_ROUNDER' | 'SPIN_ALL_ROUNDER';
export type BattingHand = 'RHB' | 'LHB';
export type BattingOrderHint = 'OPENER' | 'TOP_ORDER' | 'MIDDLE_ORDER' | 'FINISHER' | 'LOWER_ORDER';
export type BowlingCategory = 'NONE' | 'FAST' | 'SPIN';
export type BowlingStyle =
  | 'RIGHT_ARM_FAST'
  | 'LEFT_ARM_FAST'
  | 'RIGHT_ARM_MEDIUM'
  | 'LEFT_ARM_MEDIUM'
  | 'OFF_SPIN'
  | 'LEG_SPIN'
  | 'LEFT_ARM_ORTHODOX'
  | 'LEFT_ARM_CHINAMAN'
  | 'NONE';

export interface PlayerSeedInput {
  name: string;
  country: string;
  isUncapped?: boolean;
  age: number;
  defaultTeamCode?: string;
  leagueCodes?: readonly string[];
  leagueTeams?: Record<string, string>;
  auctionSet: string;
  basePriceLakhs: number;
  primaryRole: PrimaryRole;
  retentionCategory?: RetentionCategory;
  allRounderType?: AllRounderType;
  battingHand: BattingHand;
  battingOrderHint: BattingOrderHint;
  bowlingCategory: BowlingCategory;
  bowlingStyle: BowlingStyle;
  // Granular 0-100 sub-stats
  batVsPace: number;
  batVsSpin: number;
  batPower: number;
  batTiming: number;
  paceSpeed: number;
  paceSwing: number;
  paceDeath: number;
  spinTurn: number;
  spinControl: number;
  fieldingOvr: number;
  keepingOvr: number;
  temperament: number;
  fitness?: number;
}

export interface SeededPlayer {
  slug: string;
  name: string;
  country: string;
  isOverseas: boolean;
  isUncapped: boolean;
  age: number;
  defaultTeamCode: string | null;
  leagueCodes?: readonly string[];
  leagueTeams?: Record<string, string>;
  auctionSet: string;
  basePriceLakhs: number;
  primaryRole: PrimaryRole;
  retentionCategory: RetentionCategory;
  allRounderType: AllRounderType;
  battingHand: BattingHand;
  battingOrderHint: BattingOrderHint;
  bowlingCategory: BowlingCategory;
  bowlingStyle: BowlingStyle;
  overallRating: number;
  battingOvr: number;
  bowlingOvr: number;
  fieldingOvr: number;
  keepingOvr: number;
  batVsPace: number;
  batVsSpin: number;
  batPower: number;
  batTiming: number;
  paceSpeed: number;
  paceSwing: number;
  paceDeath: number;
  spinTurn: number;
  spinControl: number;
  temperament: number;
  fitness: number;
}

function clampStat(val: number): number {
  return Math.max(1, Math.min(99, Math.round(val)));
}

function defaultRetentionCategory(role: PrimaryRole): RetentionCategory {
  switch (role) {
    case 'WICKETKEEPER':
      return 'Wicketkeepers';
    case 'ALL_ROUNDER':
      return 'All-Rounders';
    case 'BOWLER':
      return 'Bowlers';
    default:
      return 'Batters';
  }
}

export function definePlayer(input: PlayerSeedInput): SeededPlayer {
  const batVsPace = clampStat(input.batVsPace);
  const batVsSpin = clampStat(input.batVsSpin);
  const batPower = clampStat(input.batPower);
  const batTiming = clampStat(input.batTiming);
  const paceSpeed = clampStat(input.paceSpeed);
  const paceSwing = clampStat(input.paceSwing);
  const paceDeath = clampStat(input.paceDeath);
  const spinTurn = clampStat(input.spinTurn);
  const spinControl = clampStat(input.spinControl);
  const fieldingOvr = clampStat(input.fieldingOvr);
  const keepingOvr = clampStat(input.keepingOvr);
  const temperament = clampStat(input.temperament);
  const fitness = clampStat(input.fitness ?? 82);

  const battingOvr = clampStat(
    batVsPace * 0.28 + batVsSpin * 0.24 + batPower * 0.24 + batTiming * 0.24
  );

  let bowlingOvr: number;
  if (input.bowlingCategory === 'FAST') {
    bowlingOvr = clampStat(paceSpeed * 0.34 + paceSwing * 0.31 + paceDeath * 0.35);
  } else if (input.bowlingCategory === 'SPIN') {
    bowlingOvr = clampStat(spinTurn * 0.52 + spinControl * 0.48);
  } else {
    bowlingOvr = clampStat(Math.max(paceSpeed, spinTurn) * 0.5 + 10);
  }

  let overallRating: number;
  if (input.primaryRole === 'BATTER') {
    overallRating = clampStat(battingOvr * 0.84 + fieldingOvr * 0.08 + temperament * 0.08);
  } else if (input.primaryRole === 'WICKETKEEPER') {
    overallRating = clampStat(battingOvr * 0.72 + keepingOvr * 0.2 + temperament * 0.08);
  } else if (input.primaryRole === 'BOWLER') {
    overallRating = clampStat(bowlingOvr * 0.85 + fieldingOvr * 0.07 + temperament * 0.08);
  } else {
    // ALL_ROUNDER: honors elite primary discipline while rewarding true two-way impact
    const primarySkill = Math.max(battingOvr, bowlingOvr);
    const secondarySkill = Math.min(battingOvr, bowlingOvr);
    overallRating = clampStat(
      primarySkill * 0.66 + secondarySkill * 0.2 + fieldingOvr * 0.07 + temperament * 0.07
    );
  }

  const allRounderType: AllRounderType =
    input.allRounderType ??
    (input.primaryRole === 'ALL_ROUNDER'
      ? input.bowlingCategory === 'SPIN'
        ? 'SPIN_ALL_ROUNDER'
        : 'PACE_ALL_ROUNDER'
      : 'NONE');

  return {
    slug: formatSlug(input.name),
    name: input.name,
    country: input.country,
    isOverseas: input.country !== 'India',
    isUncapped: Boolean(input.isUncapped),
    age: input.age,
    defaultTeamCode: input.defaultTeamCode ?? null,
    leagueCodes: input.leagueCodes,
    leagueTeams: input.leagueTeams,
    auctionSet: input.auctionSet,
    basePriceLakhs: input.basePriceLakhs,
    primaryRole: input.primaryRole,
    retentionCategory: input.retentionCategory ?? defaultRetentionCategory(input.primaryRole),
    allRounderType,
    battingHand: input.battingHand,
    battingOrderHint: input.battingOrderHint,
    bowlingCategory: input.bowlingCategory,
    bowlingStyle: input.bowlingStyle,
    overallRating,
    battingOvr,
    bowlingOvr,
    fieldingOvr,
    keepingOvr,
    batVsPace,
    batVsSpin,
    batPower,
    batTiming,
    paceSpeed,
    paceSwing,
    paceDeath,
    spinTurn,
    spinControl,
    temperament,
    fitness,
  };
}
