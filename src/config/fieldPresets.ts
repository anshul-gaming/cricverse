export type FieldPresetKey =
  | 'STANDARD'
  | 'ATTACKING_SLIPS'
  | 'OFFSIDE_TRAP'
  | 'LEG_SIDE_PACKED'
  | 'SPIN_IN_OUT'
  | 'DEATH_SPREAD';

export interface FielderSpot {
  label: string;
  nx: number; // Normalized [-1..1] horizontal from center stumps (+ = offside for RHB)
  ny: number; // Normalized [-1..1] vertical from center pitch (- = behind keeper, + = straight down ground)
}

export interface FieldPresetDefinition {
  key: FieldPresetKey;
  label: string;
  shortTag: string;
  emoji: string;
  summary: string;
  boundaryMult: number;
  sixMult: number;
  wicketMult: number;
  paceWicketMult: number;
  spinWicketMult: number;
  singleSave: number;
  // 9 dynamic fielders (excluding Bowler + Keeper)
  spots: readonly FielderSpot[];
}

export const FIELD_PRESET_MAP: Record<FieldPresetKey, FieldPresetDefinition> = {
  STANDARD: {
    key: 'STANDARD',
    label: 'Standard Balanced Ring',
    shortTag: 'BALANCED',
    emoji: '⚖️',
    summary: '4 boundary riders, 5 inner-ring savers • Balanced run/wicket curve',
    boundaryMult: 1.0,
    sixMult: 1.0,
    wicketMult: 1.0,
    paceWicketMult: 1.0,
    spinWicketMult: 1.0,
    singleSave: 0,
    spots: [
      { label: 'SLIP', nx: 0.14, ny: -0.40 },
      { label: '3RD MAN', nx: 0.56, ny: -0.68 },
      { label: 'POINT', nx: 0.44, ny: -0.08 },
      { label: 'COVER', nx: 0.40, ny: 0.28 },
      { label: 'MID-OFF', nx: 0.18, ny: 0.42 },
      { label: 'LONG-ON', nx: -0.26, ny: 0.86 },
      { label: 'MIDWICKET', nx: -0.42, ny: 0.34 },
      { label: 'DEEP SQ', nx: -0.82, ny: 0.10 },
      { label: 'FINE LEG', nx: -0.48, ny: -0.70 },
    ],
  },
  ATTACKING_SLIPS: {
    key: 'ATTACKING_SLIPS',
    label: 'Attacking 2-Slip Cordon',
    shortTag: 'SLIPS CATCH',
    emoji: '🔥',
    summary: '+14% edge & catch wicket threat • Gaps on point/cover (+5% boundaries)',
    boundaryMult: 1.05,
    sixMult: 1.02,
    wicketMult: 1.14,
    paceWicketMult: 1.18,
    spinWicketMult: 1.08,
    singleSave: 0.012,
    spots: [
      { label: 'SLIP 1', nx: 0.11, ny: -0.49 },
      { label: 'SLIP 2', nx: 0.24, ny: -0.41 },
      { label: 'GULLY', nx: 0.36, ny: -0.24 },
      { label: 'SHORT CVR', nx: 0.34, ny: 0.18 },
      { label: 'MID-OFF', nx: 0.16, ny: 0.40 },
      { label: 'MID-ON', nx: -0.18, ny: 0.42 },
      { label: 'MIDWKT', nx: -0.38, ny: 0.22 },
      { label: '3RD MAN', nx: 0.58, ny: -0.68 },
      { label: 'FINE LEG', nx: -0.52, ny: -0.68 },
    ],
  },
  OFFSIDE_TRAP: {
    key: 'OFFSIDE_TRAP',
    label: 'Offside Ring & Sweeper',
    shortTag: 'OFF TRAP',
    emoji: '🛡️',
    summary: '-7% drive boundaries • Stacked offside ring catches mistimed cuts',
    boundaryMult: 0.93,
    sixMult: 0.96,
    wicketMult: 1.04,
    paceWicketMult: 1.05,
    spinWicketMult: 1.04,
    singleSave: 0.015,
    spots: [
      { label: 'SLIP', nx: 0.13, ny: -0.40 },
      { label: 'BKW PT', nx: 0.44, ny: -0.20 },
      { label: 'DEEP PT', nx: 0.84, ny: -0.12 },
      { label: 'SWEEPER', nx: 0.78, ny: 0.34 },
      { label: 'EXTRA CVR', nx: 0.36, ny: 0.30 },
      { label: 'MID-OFF', nx: 0.18, ny: 0.44 },
      { label: 'LONG-OFF', nx: 0.28, ny: 0.86 },
      { label: 'MIDWKT', nx: -0.36, ny: 0.28 },
      { label: 'FINE LEG', nx: -0.46, ny: -0.66 },
    ],
  },
  LEG_SIDE_PACKED: {
    key: 'LEG_SIDE_PACKED',
    label: 'Packed Leg-Side Wall',
    shortTag: 'LEG WALL',
    emoji: '🧱',
    summary: '-9% pull/slog sixes • Deep square, cow corner & long-on protected',
    boundaryMult: 0.93,
    sixMult: 0.91,
    wicketMult: 1.03,
    paceWicketMult: 1.02,
    spinWicketMult: 1.05,
    singleSave: 0.01,
    spots: [
      { label: 'COVER', nx: 0.40, ny: 0.24 },
      { label: 'MID-OFF', nx: 0.20, ny: 0.42 },
      { label: 'LONG-ON', nx: -0.24, ny: 0.86 },
      { label: 'COW CRN', nx: -0.66, ny: 0.58 },
      { label: 'MIDWKT', nx: -0.36, ny: 0.28 },
      { label: 'SHORT SQ', nx: -0.34, ny: -0.02 },
      { label: 'DEEP SQ', nx: -0.84, ny: 0.06 },
      { label: 'FINE LEG', nx: -0.48, ny: -0.72 },
      { label: '3RD MAN', nx: 0.52, ny: -0.68 },
    ],
  },
  SPIN_IN_OUT: {
    key: 'SPIN_IN_OUT',
    label: 'Spin Squeeze In-Out',
    shortTag: 'SPIN TRAP',
    emoji: '🌀',
    summary: '+16% wicket/stumping pressure vs spin • Long boundaries guarded',
    boundaryMult: 0.96,
    sixMult: 0.94,
    wicketMult: 1.06,
    paceWicketMult: 1.01,
    spinWicketMult: 1.16,
    singleSave: 0.02,
    spots: [
      { label: 'SLIP', nx: 0.12, ny: -0.38 },
      { label: 'SILLY PT', nx: 0.20, ny: 0.08 },
      { label: 'SHRT LEG', nx: -0.18, ny: -0.16 },
      { label: 'COVER', nx: 0.40, ny: 0.26 },
      { label: 'LONG-OFF', nx: 0.26, ny: 0.86 },
      { label: 'LONG-ON', nx: -0.26, ny: 0.86 },
      { label: 'DEEP MID', nx: -0.76, ny: 0.44 },
      { label: 'DEEP SQ', nx: -0.78, ny: -0.08 },
      { label: '3RD MAN', nx: 0.48, ny: -0.66 },
    ],
  },
  DEATH_SPREAD: {
    key: 'DEATH_SPREAD',
    label: '5-Boundary Death Wall',
    shortTag: 'DEATH WALL',
    emoji: '🚨',
    summary: '-16% sixes & -14% fours • Max 5 outfield sweepers, easier singles',
    boundaryMult: 0.86,
    sixMult: 0.84,
    wicketMult: 0.96,
    paceWicketMult: 0.97,
    spinWicketMult: 0.95,
    singleSave: -0.015,
    spots: [
      { label: '3RD MAN', nx: 0.56, ny: -0.70 },
      { label: 'DEEP PT', nx: 0.84, ny: 0.10 },
      { label: 'LONG-OFF', nx: 0.30, ny: 0.85 },
      { label: 'LONG-ON', nx: -0.30, ny: 0.85 },
      { label: 'DEEP MID', nx: -0.76, ny: 0.46 },
      { label: 'SHRT FINE', nx: -0.32, ny: -0.34 },
      { label: 'COVER', nx: 0.36, ny: 0.28 },
      { label: 'MID-OFF', nx: 0.18, ny: 0.42 },
      { label: 'MIDWKT', nx: -0.36, ny: 0.28 },
    ],
  },
};

export const FIELD_PRESET_ORDER: FieldPresetKey[] = [
  'STANDARD',
  'ATTACKING_SLIPS',
  'OFFSIDE_TRAP',
  'LEG_SIDE_PACKED',
  'SPIN_IN_OUT',
  'DEATH_SPREAD',
];

export type BowlingLinePlan =
  | 'MIXED_CHANNEL'
  | 'FOURTH_STUMP_OFFSIDE'
  | 'STUMP_TO_STUMP'
  | 'WIDE_YORKERS'
  | 'SHORT_BODY_BOUNCERS'
  | 'SLOWER_VARIATIONS';

export interface BowlingLineDefinition {
  key: BowlingLinePlan;
  label: string;
  shortTag: string;
  emoji: string;
  summary: string;
  bestWithFields: readonly FieldPresetKey[];
  boundaryMult: number;
  sixMult: number;
  wicketMult: number;
  wideRateAdd: number;
  edgeAndCatchBoost: number;
  lbwAndBowledBoost: number;
}

export const BOWLING_LINE_MAP: Record<BowlingLinePlan, BowlingLineDefinition> = {
  MIXED_CHANNEL: {
    key: 'MIXED_CHANNEL',
    label: 'Mixed Natural Variations',
    shortTag: 'MIXED LINE',
    emoji: '⚖️',
    summary: 'Natural bowler discretion based on pace/spin attributes',
    bestWithFields: ['STANDARD'],
    boundaryMult: 1.0,
    sixMult: 1.0,
    wicketMult: 1.0,
    wideRateAdd: 0,
    edgeAndCatchBoost: 0,
    lbwAndBowledBoost: 0,
  },
  FOURTH_STUMP_OFFSIDE: {
    key: 'FOURTH_STUMP_OFFSIDE',
    label: 'Outside Off / 4th-Stump Channel',
    shortTag: '4TH STUMP',
    emoji: '🎯',
    summary: 'Hits outside off corridor • Synergy with Slips/Offside Trap',
    bestWithFields: ['ATTACKING_SLIPS', 'OFFSIDE_TRAP'],
    boundaryMult: 0.96,
    sixMult: 0.94,
    wicketMult: 1.05,
    wideRateAdd: 0.005,
    edgeAndCatchBoost: 0.12,
    lbwAndBowledBoost: -0.05,
  },
  STUMP_TO_STUMP: {
    key: 'STUMP_TO_STUMP',
    label: 'Tight Stump-to-Stump Line',
    shortTag: 'AT STUMPS',
    emoji: '🪵',
    summary: 'Attacks timber & pads (+LBW/Bowled) • Synergy w/ Leg Wall & Spin In-Out',
    bestWithFields: ['LEG_SIDE_PACKED', 'SPIN_IN_OUT'],
    boundaryMult: 0.99,
    sixMult: 0.98,
    wicketMult: 1.06,
    wideRateAdd: -0.006,
    edgeAndCatchBoost: -0.04,
    lbwAndBowledBoost: 0.16,
  },
  WIDE_YORKERS: {
    key: 'WIDE_YORKERS',
    label: 'Wide Yorkers Outside Tramline',
    shortTag: 'WIDE YORKER',
    emoji: '🧨',
    summary: 'Deprives batter swing arc • Synergy with Offside Trap & Death Wall',
    bestWithFields: ['OFFSIDE_TRAP', 'DEATH_SPREAD'],
    boundaryMult: 0.89,
    sixMult: 0.85,
    wicketMult: 0.98,
    wideRateAdd: 0.014,
    edgeAndCatchBoost: 0.04,
    lbwAndBowledBoost: -0.08,
  },
  SHORT_BODY_BOUNCERS: {
    key: 'SHORT_BODY_BOUNCERS',
    label: 'Hard Lengths & Body Bouncers',
    shortTag: 'SHORT BALL',
    emoji: '💥',
    summary: 'Targets ribcage & top-edge pulls • Synergy with Leg-Side Wall',
    bestWithFields: ['LEG_SIDE_PACKED', 'ATTACKING_SLIPS'],
    boundaryMult: 1.04,
    sixMult: 1.03,
    wicketMult: 1.08,
    wideRateAdd: 0.007,
    edgeAndCatchBoost: 0.10,
    lbwAndBowledBoost: -0.10,
  },
  SLOWER_VARIATIONS: {
    key: 'SLOWER_VARIATIONS',
    label: 'Off-Cutters & Slower-Ball Squeeze',
    shortTag: 'SLOW CUTTER',
    emoji: '🕸️',
    summary: 'Takes pace off bat vs sloggers • Synergy with Death Wall & Standard',
    bestWithFields: ['DEATH_SPREAD', 'STANDARD'],
    boundaryMult: 0.93,
    sixMult: 0.90,
    wicketMult: 1.04,
    wideRateAdd: 0.003,
    edgeAndCatchBoost: 0.08,
    lbwAndBowledBoost: 0,
  },
};

export const BOWLING_LINE_ORDER: BowlingLinePlan[] = [
  'MIXED_CHANNEL',
  'FOURTH_STUMP_OFFSIDE',
  'STUMP_TO_STUMP',
  'WIDE_YORKERS',
  'SHORT_BODY_BOUNCERS',
  'SLOWER_VARIATIONS',
];

export function isSpotOutsideCircle(spot: FielderSpot): boolean {
  // 30-yard circle oval normalized threshold (~0.52 rx, ~0.54 ry -> ellipse ratio > 1.05)
  const r = Math.hypot(spot.nx / 0.54, spot.ny / 0.56);
  return r > 1.02;
}

export function resolveEffectiveFieldSpots(
  presetKey: FieldPresetKey,
  isPowerplay: boolean
): {
  spots: FielderSpot[];
  outerCount: number;
  maxOuterAllowed: number;
  clampedByPowerplay: boolean;
} {
  const def = FIELD_PRESET_MAP[presetKey] || FIELD_PRESET_MAP.STANDARD;
  const maxOuterAllowed = isPowerplay ? 2 : 5;
  let outerSeen = 0;
  let clampedByPowerplay = false;

  const adjusted = def.spots.map((s) => {
    const out = isSpotOutsideCircle(s);
    if (!out) return s;
    outerSeen++;
    if (outerSeen <= maxOuterAllowed) return s;
    if (isPowerplay) clampedByPowerplay = true;
    // Pull illegal extra outer fielder cleanly inside the 30-yard ring along same radial angle
    const normR = Math.hypot(s.nx / 0.44, s.ny / 0.46);
    const scale = 1 / Math.max(1.05, normR);
    return {
      label: isPowerplay ? `${s.label.slice(0, 6)}(IN)` : s.label,
      nx: Number((s.nx * scale).toFixed(2)),
      ny: Number((s.ny * scale).toFixed(2)),
    };
  });

  const finalOuter = adjusted.filter(isSpotOutsideCircle).length;
  return { spots: adjusted, outerCount: finalOuter, maxOuterAllowed, clampedByPowerplay };
}

export function evaluateFieldAndLineTactics(
  presetKey: FieldPresetKey,
  lineKey: BowlingLinePlan,
  isPowerplay: boolean,
  isSpin: boolean
): {
  effectivePreset: FieldPresetKey;
  hasSynergy: boolean;
  synergyNote: string | null;
  boundaryMult: number;
  sixMult: number;
  wicketMult: number;
  singleSave: number;
  wideRateAdd: number;
  ppPenaltyApplied: boolean;
} {
  const fieldDef = FIELD_PRESET_MAP[presetKey] || FIELD_PRESET_MAP.STANDARD;
  const lineDef = BOWLING_LINE_MAP[lineKey] || BOWLING_LINE_MAP.MIXED_CHANNEL;
  const ppCheck = resolveEffectiveFieldSpots(presetKey, isPowerplay);

  // During Powerplay (max 2 outer), boundary-protection presets lose outfield protection cleanly
  let bMult = fieldDef.boundaryMult * lineDef.boundaryMult;
  let sMult = fieldDef.sixMult * lineDef.sixMult;
  let wMult = (isSpin ? fieldDef.spinWicketMult : fieldDef.paceWicketMult) * lineDef.wicketMult;
  let sSave = fieldDef.singleSave;

  if (ppCheck.clampedByPowerplay) {
    // Boundary protection muted under PP restriction; inside ring catches/single saving up slightly
    bMult = 1.02 * lineDef.boundaryMult;
    sMult = 1.02 * lineDef.sixMult;
    sSave += 0.015;
  }

  const hasSynergy = lineDef.bestWithFields.includes(presetKey);
  if (hasSynergy) {
    bMult *= 0.96;
    sMult *= 0.96;
    wMult *= 1.06;
  }

  const synergyNote = ppCheck.clampedByPowerplay
    ? `⚠️ Powerplay Cap (Max 2 Outside Circle) pulled boundary riders inside ring`
    : hasSynergy
    ? `⚡ Tactical Synergy: ${fieldDef.shortTag} + ${lineDef.shortTag}`
    : null;

  return {
    effectivePreset: presetKey,
    hasSynergy,
    synergyNote,
    boundaryMult: bMult,
    sixMult: sMult,
    wicketMult: wMult,
    singleSave: sSave,
    wideRateAdd: lineDef.wideRateAdd,
    ppPenaltyApplied: ppCheck.clampedByPowerplay,
  };
}

export type ShotZoneKey =
  | 'STRAIGHT_DOWN_GROUND'
  | 'LONG_ON'
  | 'LONG_OFF'
  | 'EXTRA_COVER'
  | 'COVER_POINT'
  | 'BACKWARD_POINT'
  | 'THIRD_MAN'
  | 'COW_CORNER'
  | 'DEEP_MIDWICKET'
  | 'DEEP_SQUARE_LEG'
  | 'FINE_LEG';

// Canonical RHB normalized coordinates matching 2D top-down oval (Striker at top crease facing down):
// +nx = Offside (right), -nx = Leg/On side (left), +ny = Down ground toward bowler, -ny = Behind keeper
export const WAGON_WHEEL_TARGETS: Record<ShotZoneKey, { nx: number; ny: number; label: string }> = {
  STRAIGHT_DOWN_GROUND: { nx: 0.0, ny: 0.96, label: 'straight back down the ground' },
  LONG_ON: { nx: -0.32, ny: 0.90, label: 'wide long-on' },
  LONG_OFF: { nx: 0.32, ny: 0.90, label: 'long-off' },
  EXTRA_COVER: { nx: 0.68, ny: 0.54, label: 'deep extra cover' },
  COVER_POINT: { nx: 0.88, ny: 0.16, label: 'cover-point' },
  BACKWARD_POINT: { nx: 0.86, ny: -0.22, label: 'backward point' },
  THIRD_MAN: { nx: 0.58, ny: -0.78, label: 'third man' },
  COW_CORNER: { nx: -0.70, ny: 0.56, label: 'cow corner' },
  DEEP_MIDWICKET: { nx: -0.84, ny: 0.24, label: 'deep midwicket' },
  DEEP_SQUARE_LEG: { nx: -0.88, ny: -0.08, label: 'deep square leg' },
  FINE_LEG: { nx: -0.54, ny: -0.78, label: 'fine leg' },
};
