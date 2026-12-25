import { isPlayerOverseasForLeague } from './teams.js';

export const DEFAULT_TOTAL_PURSE_LAKHS = 9000; // ₹90.00 Cr
export const DEFAULT_MAX_RETENTIONS = 5; // 3 Capped Indians + 1 Overseas + 1 Uncapped Indian (or unused slots -> RTM)
export const DEFAULT_MAX_CAPPED_INDIAN_RETENTIONS = 3;
export const DEFAULT_MAX_OVERSEAS_RETENTIONS = 1;
export const DEFAULT_MAX_UNCAPPED_RETENTIONS = 1;
export const MAX_RETENTION_PRICE_LAKHS = 1800; // ₹18.00 Cr cap per retained player
export const DEFAULT_MIN_SQUAD_SIZE = 15;
export const DEFAULT_MAX_SQUAD_SIZE = 25;
export const DEFAULT_MAX_OVERSEAS_SQUAD = 8;
export const MAX_XI_OVERSEAS = 4;
export const MAX_IMPACT_EXTRA_OVERSEAS = 1; // 5th overseas player may enter via the 1 Impact Player sub
export const MAX_MATCH_OVERSEAS_WITH_IMPACT = MAX_XI_OVERSEAS + MAX_IMPACT_EXTRA_OVERSEAS; // 5
export const DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS = 20; // ₹20 L minimum base price per missing slot (10 left = ₹2.00 Cr locked)
export const MAX_UNSOLD_NOMINATIONS_PER_TEAM = 5;
export const ICON_AUCTION_SET = 'ICON_LEGEND';
export const ICON_PICK_FEE_LAKHS = 0; // Equal ₹0 Cr Franchise Icon bonus (keeps ₹90 Cr auction purse fair)
export const BOT_OWNER_ID = '478599245276905495';

// Remote Aivencloud Postgres TLS round-trips can exceed Prisma's 5s default for multi-query transactions.
export const PRISMA_INTERACTIVE_TX_OPTS = {
  timeout: 15_000,
  maxWait: 10_000,
} as const;

export const EXPANSION_POOL_RETENTION_TEAMS = new Set<string>(['KTK', 'RPS']);

export function isNoRtmExpansionTeam(teamCode?: string | null): boolean {
  return Boolean(teamCode && EXPANSION_POOL_RETENTION_TEAMS.has(teamCode.trim().toUpperCase()));
}

export type CoreRetentionBucket = 'CAPPED_IND' | 'OVERSEAS' | 'UNCAPPED_IND';

export function classifyCoreRetentionBucket(
  player: {
    isOverseas: boolean;
    isUncapped: boolean;
    country?: string | null;
  },
  leagueCode?: string | null
): CoreRetentionBucket {
  const overseas = player.country
    ? isPlayerOverseasForLeague(player.country, leagueCode || 'IPL')
    : player.isOverseas;
  if (overseas) return 'OVERSEAS';
  if (player.isUncapped) return 'UNCAPPED_IND';
  return 'CAPPED_IND';
}

/**
 * Shared purse guard helper used across retentions, live bidding, and RTM matching.
 */
export function computeMaxSafeSpendLakhs(opts: {
  totalPurseLakhs: number;
  spentLakhs: number;
  currentSquadCount: number;
  minSquadSize: number;
}): { remainingPurseLakhs: number; mandatoryReserveLakhs: number; maxSafeSpendLakhs: number } {
  const remainingPurseLakhs = Math.max(0, opts.totalPurseLakhs - opts.spentLakhs);
  const slotsAfterPick = Math.max(0, opts.minSquadSize - (opts.currentSquadCount + 1));
  const mandatoryReserveLakhs = slotsAfterPick * DEFAULT_MIN_RESERVE_PER_EMPTY_SLOT_LAKHS;
  const maxSafeSpendLakhs = Math.max(0, remainingPurseLakhs - mandatoryReserveLakhs);
  return { remainingPurseLakhs, mandatoryReserveLakhs, maxSafeSpendLakhs };
}

/**
 * Stat-driven IPL Mega Retention valuation (Lakhs, capped strictly at ₹18.00 Cr = 1800L).
 * Spreads naturally like IRL: elites ₹16-18 Cr, strong starters ~₹10-14 Cr (~12 Cr),
 * squad capped players ~₹5-8 Cr (~6 Cr), and uncapped Indians ₹1.00-4.00 Cr.
 */
export function computeStatBasedRetentionPriceLakhs(player: {
  overallRating: number;
  battingOvr: number;
  bowlingOvr: number;
  temperament: number;
  primaryRole: string;
  isUncapped: boolean;
  isOverseas: boolean;
  basePriceLakhs: number;
}): number {
  if (player.isUncapped && !player.isOverseas) {
    if (player.overallRating >= 81) return 400; // ₹4.00 Cr top uncapped tier
    if (player.overallRating >= 79) return 350; // ₹3.50 Cr
    if (player.overallRating >= 77) return 275; // ₹2.75 Cr
    if (player.overallRating >= 74) return 200; // ₹2.00 Cr
    return Math.max(player.basePriceLakhs || 20, 100); // ₹1.00 Cr
  }

  const peakSkill =
    player.primaryRole === 'ALL_ROUNDER'
      ? (player.battingOvr + player.bowlingOvr) / 2
      : Math.max(player.battingOvr, player.bowlingOvr);
  const weighted =
    player.overallRating * 0.72 + peakSkill * 0.22 + (player.temperament ?? player.overallRating) * 0.06;
  const normalized = Math.max(0, Math.min(1, (weighted - 72) / 21));
  const rawLakhs = 350 + Math.pow(normalized, 1.15) * 1450;
  const rounded = Math.round(rawLakhs / 25) * 25;
  return Math.max(Math.max(player.basePriceLakhs || 100, 350), Math.min(MAX_RETENTION_PRICE_LAKHS, rounded));
}

export const AUCTION_SET_ORDER = [
  'MARQUEE_1',
  'MARQUEE_2',
  'MARQUEE_3',
  'CAPPED_BATTERS_1',
  'CAPPED_BATTERS_2',
  'CAPPED_WK',
  'CAPPED_PACE_AR_1',
  'CAPPED_PACE_AR_2',
  'CAPPED_SPIN_AR',
  'CAPPED_FAST_1',
  'CAPPED_FAST_2',
  'CAPPED_FAST_3',
  'CAPPED_SPIN',
  'UNCAPPED_BAT',
  'UNCAPPED_WK',
  'UNCAPPED_AR',
  'UNCAPPED_BOWL_1',
  'UNCAPPED_BOWL_2',
] as const;

export type AuctionSetKey = (typeof AUCTION_SET_ORDER)[number];

export const AUCTION_SET_LABELS: Record<string, string> = {
  MARQUEE_1: 'M1 — Marquee Set 1',
  MARQUEE_2: 'M2 — Marquee Set 2',
  MARQUEE_3: 'M3 — Marquee Set 3',
  CAPPED_BATTERS_1: 'BA1 — Capped Batters Set 1',
  CAPPED_BATTERS_2: 'BA2 — Capped Batters Set 2',
  CAPPED_WK: 'WK1 — Capped Wicketkeepers',
  CAPPED_PACE_AR_1: 'AR1 — Pace All-Rounders Set 1',
  CAPPED_PACE_AR_2: 'AR2 — Pace All-Rounders Set 2',
  CAPPED_SPIN_AR: 'AR3 — Spin All-Rounders',
  CAPPED_FAST_1: 'FA1 — Fast Bowlers Set 1',
  CAPPED_FAST_2: 'FA2 — Fast Bowlers Set 2',
  CAPPED_FAST_3: 'FA3 — Fast Bowlers Set 3',
  CAPPED_SPIN: 'SP1 — Spin Bowlers',
  UNCAPPED_BAT: 'UB1 — Uncapped Batters',
  UNCAPPED_WK: 'UW1 — Uncapped Wicketkeepers',
  UNCAPPED_AR: 'UA1 — Uncapped All-Rounders',
  UNCAPPED_BOWL_1: 'UF1 — Uncapped Bowlers Set 1',
  UNCAPPED_BOWL_2: 'UF2 — Uncapped Bowlers Set 2',
  // Legacy fallback labels
  CAPPED_BATTERS: 'Capped Batters',
  CAPPED_PACE_AR: 'Capped Pace All-Rounders',
  CAPPED_FAST: 'Capped Fast Bowlers',
  UNCAPPED_BOWL: 'Uncapped Bowlers',
};

export const AUCTION_SET_SHORT_CODES: Record<string, string> = {
  M1: 'MARQUEE_1',
  MARQUEE1: 'MARQUEE_1',
  M2: 'MARQUEE_2',
  MARQUEE2: 'MARQUEE_2',
  M3: 'MARQUEE_3',
  MARQUEE3: 'MARQUEE_3',
  BA1: 'CAPPED_BATTERS_1',
  BA2: 'CAPPED_BATTERS_2',
  WK1: 'CAPPED_WK',
  WK: 'CAPPED_WK',
  AR1: 'CAPPED_PACE_AR_1',
  AL1: 'CAPPED_PACE_AR_1',
  AR2: 'CAPPED_PACE_AR_2',
  AL2: 'CAPPED_PACE_AR_2',
  AR3: 'CAPPED_SPIN_AR',
  AL3: 'CAPPED_SPIN_AR',
  FA1: 'CAPPED_FAST_1',
  FA2: 'CAPPED_FAST_2',
  FA3: 'CAPPED_FAST_3',
  SP1: 'CAPPED_SPIN',
  SP: 'CAPPED_SPIN',
  UB1: 'UNCAPPED_BAT',
  UB: 'UNCAPPED_BAT',
  UW1: 'UNCAPPED_WK',
  UW: 'UNCAPPED_WK',
  UA1: 'UNCAPPED_AR',
  UA: 'UNCAPPED_AR',
  UF1: 'UNCAPPED_BOWL_1',
  UF2: 'UNCAPPED_BOWL_2',
};

export function resolveAuctionSetKey(input?: string | null): AuctionSetKey | null {
  if (!input) return null;
  const cleaned = input.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if ((AUCTION_SET_ORDER as readonly string[]).includes(cleaned)) {
    return cleaned as AuctionSetKey;
  }
  const compact = cleaned.replace(/_/g, '');
  if (AUCTION_SET_SHORT_CODES[compact]) {
    return AUCTION_SET_SHORT_CODES[compact] as AuctionSetKey;
  }
  // Fuzzy prefix/substring match against label or key
  const matched = AUCTION_SET_ORDER.find(
    (k) => k === cleaned || (AUCTION_SET_LABELS[k] || '').toUpperCase().includes(input.trim().toUpperCase())
  );
  return matched ?? null;
}

export const IPL_RETENTION_SLABS_LAKHS = [1800, 1400, 1100, 1800, 1400, 400] as const;

export function nextBidIncrementLakhs(currentBidLakhs: number): number {
  if (currentBidLakhs < 100) return 5;   // +₹5 L under ₹1 Cr
  if (currentBidLakhs < 200) return 10;  // +₹10 L from ₹1 Cr to ₹2 Cr
  if (currentBidLakhs < 500) return 20;  // +₹20 L from ₹2 Cr to ₹5 Cr
  return 25;                             // +₹25 L above ₹5 Cr
}

export const AKASH_CHOPRA_MEGA_AUCTION_TAKE =
  '"This is where seasons are won and lost, even before a single ball is bowled. 🏏\n\n' +
  'Everyone will run after the big names, but the smart teams will hunt for the right balance — ' +
  'a solid opener, a death bowler who stays calm under pressure, and one young Indian star who can change the game. ✨\n\n' +
  'Purse management is everything. Spend too much early, and you will be begging for a backup in the last round. ' +
  'Save too much, and someone else will steal your player. 💰\n\n' +
  'My advice? Don\'t build a team of stars. Build a team that plays like one. ⭐"';

export const PITCH_DESCRIPTIONS: Record<string, { label: string; emoji: string; summary: string }> = {
  FLAT_HIGHWAY: {
    label: 'Flat Batting Highway',
    emoji: '🛣️',
    summary: 'True bounce and fast outfield. Expect 190–225 totals; death pace & power-hitting decide outcomes.',
  },
  PACE_BOUNCE: {
    label: 'Pace & Seam Bounce Deck',
    emoji: '⚡',
    summary: 'Carry and seam movement in the Powerplay. Express pacers and back-of-length specialists thrive.',
  },
  SPIN_TURNER: {
    label: 'Dry Rank Turner',
    emoji: '🌀',
    summary: 'Grip and sharp turn from over 5 onward. Quality spin bowlers and good players of spin dominate.',
  },
  BALANCED: {
    label: 'Sporting Balanced Surface',
    emoji: '⚖️',
    summary: 'Even contest between bat and ball across all phases; smart tactics and depth win.',
  },
};

export const EFTP_SEASON1_RETENTIONS: Array<{
  teamCode: string;
  players: Array<{ name: string; priceLakhs: number }>;
}> = [
  {
    teamCode: 'CSK',
    players: [
      { name: 'Ruturaj Gaikwad', priceLakhs: 1800 },
      { name: 'Sanju Samson', priceLakhs: 1800 },
      { name: 'Noor Ahmad', priceLakhs: 1000 },
      { name: 'Shivam Dube', priceLakhs: 1200 },
      { name: 'MS Dhoni', priceLakhs: 400 },
      { name: 'Matt Henry', priceLakhs: 200 },
    ],
  },
  {
    teamCode: 'MI',
    players: [
      { name: 'Rohit Sharma', priceLakhs: 1630 },
      { name: 'Hardik Pandya', priceLakhs: 1635 },
      { name: 'Tilak Varma', priceLakhs: 800 },
      { name: 'Suryakumar Yadav', priceLakhs: 1635 },
      { name: 'Jasprit Bumrah', priceLakhs: 1800 },
      { name: 'Trent Boult', priceLakhs: 1250 },
    ],
  },
  {
    teamCode: 'RCB',
    players: [
      { name: 'Bhuvneshwar Kumar', priceLakhs: 1075 },
      { name: 'Devdutt Padikkal', priceLakhs: 200 },
      { name: 'Virat Kohli', priceLakhs: 2100 },
      { name: 'Rajat Patidar', priceLakhs: 1100 },
      { name: 'Tim David', priceLakhs: 300 },
      { name: 'Josh Hazlewood', priceLakhs: 1250 },
    ],
  },
  {
    teamCode: 'SRH',
    players: [
      { name: 'Travis Head', priceLakhs: 1400 },
      { name: 'Abhishek Sharma', priceLakhs: 1400 },
      { name: 'Ishan Kishan', priceLakhs: 1125 },
      { name: 'Pat Cummins', priceLakhs: 1800 },
      { name: 'Shivam Mavi', priceLakhs: 75 },
    ],
  },
  {
    teamCode: 'DC',
    players: [
      { name: 'KL Rahul', priceLakhs: 1400 },
      { name: 'Tristan Stubbs', priceLakhs: 1000 },
      { name: 'David Miller', priceLakhs: 200 },
      { name: 'Axar Patel', priceLakhs: 1650 },
      { name: 'Kuldeep Yadav', priceLakhs: 1325 },
      { name: 'Ashutosh Sharma', priceLakhs: 380 },
    ],
  },
  {
    teamCode: 'RR',
    players: [
      { name: 'Vaibhav Suryavanshi', priceLakhs: 110 },
      { name: 'Jofra Archer', priceLakhs: 1250 },
      { name: 'Ravi Bishnoi', priceLakhs: 720 },
      { name: 'Ravindra Jadeja', priceLakhs: 1200 },
      { name: 'Sandeep Sharma', priceLakhs: 400 },
      { name: 'Sam Curran', priceLakhs: 700 },
    ],
  },
  {
    teamCode: 'PBKS',
    players: [
      { name: 'Shreyas Iyer', priceLakhs: 2675 },
      { name: 'Priyansh Arya', priceLakhs: 380 },
      { name: 'Marco Jansen', priceLakhs: 700 },
      { name: 'Yuzvendra Chahal', priceLakhs: 1800 },
      { name: 'Arshdeep Singh', priceLakhs: 1800 },
      { name: 'Azmatullah Omarzai', priceLakhs: 240 },
    ],
  },
  {
    teamCode: 'LSG',
    players: [
      { name: 'Aiden Markram', priceLakhs: 200 },
      { name: 'Mitchell Marsh', priceLakhs: 340 },
      { name: 'Anrich Nortje', priceLakhs: 200 },
      { name: 'Mohammed Shami', priceLakhs: 1000 },
    ],
  },
  {
    teamCode: 'GT',
    players: [
      { name: 'Shubman Gill', priceLakhs: 1650 },
      { name: 'Sai Sudharsan', priceLakhs: 850 },
      { name: 'Rashid Khan', priceLakhs: 1800 },
      { name: 'Kagiso Rabada', priceLakhs: 1075 },
      { name: 'Mohammed Siraj', priceLakhs: 1225 },
      { name: 'Prasidh Krishna', priceLakhs: 1000 },
    ],
  },
];
