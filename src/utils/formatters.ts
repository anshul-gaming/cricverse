export function formatLakhs(lakhs: number): string {
  const safe = Math.round(lakhs);
  if (safe < 100) {
    return `₹${safe} L`;
  }
  if (safe % 100 === 0) {
    return `₹${safe / 100} Cr`;
  }
  return `₹${(safe / 100).toFixed(2)} Cr`;
}

/**
 * Parses currency strings into integer Lakhs:
 * - "18cr" / "18 Cr" / "16.35cr" -> 1800 / 1635
 * - "75l" / "75 L" / "75lakhs" -> 75
 * - bare numbers <= 50 treated as Cr (e.g. "18" -> 1800, "2.5" -> 250), > 50 as Lakhs (e.g. "75" -> 75, "250" -> 250)
 */
export function parseCurrencyToLakhs(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/₹|,|\s+/g, '');
  if (!cleaned) return null;

  const crMatch = cleaned.match(/^(\d+(?:\.\d+)?)cr(?:ores?)?$/);
  if (crMatch) {
    return Math.round(parseFloat(crMatch[1]) * 100);
  }

  const lMatch = cleaned.match(/^(\d+(?:\.\d+)?)l(?:akhs?)?$/);
  if (lMatch) {
    return Math.round(parseFloat(lMatch[1]));
  }

  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;

  if (cleaned.includes('.') || num <= 45) {
    return Math.round(num * 100);
  }
  return Math.round(num);
}

/**
 * Context-aware IPL auction chat-number parser (Lakhs):
 * - With unit ("2cr", "75l", "150l") -> exact Crores/Lakhs.
 * - Decimals ("1.5", "0.75", "12.5") -> Crores (150L, 75L, 1250L).
 * - Bare integers:
 *   - 1..25 -> Crores (₹1 Cr .. ₹25 Cr).
 *   - 26..99 -> Lakhs when lot price is below ₹1.50 Cr (e.g. uncapped 30, 50, 75 L), else Crores.
 *   - >= 100 -> Lakhs (e.g. 120 -> ₹1.20 Cr, 250 -> ₹2.50 Cr).
 */
export function parseAuctionChatBidLakhs(raw: string, currentRefLakhs = 100): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/₹|,|\s+/g, '');
  if (!cleaned) return null;

  const crMatch = cleaned.match(/^(\d+(?:\.\d+)?)cr(?:ores?)?$/);
  if (crMatch) {
    const val = Math.round(parseFloat(crMatch[1]) * 100);
    return val > 0 ? val : null;
  }

  const lMatch = cleaned.match(/^(\d+(?:\.\d+)?)l(?:akhs?)?$/);
  if (lMatch) {
    const val = Math.round(parseFloat(lMatch[1]));
    return val > 0 ? val : null;
  }

  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;

  if (cleaned.includes('.')) {
    return Math.round(num * 100);
  }
  if (num <= 25) {
    return Math.round(num * 100);
  }
  if (num <= 99) {
    return currentRefLakhs < 150 ? Math.round(num) : Math.round(num * 100);
  }
  return Math.round(num);
}

export function formatOversFromBalls(balls: number): string {
  const completed = Math.floor(balls / 6);
  const rem = balls % 6;
  return `${completed}.${rem}`;
}

export function computeNetRunRate(
  runsScored: number,
  ballsFaced: number,
  runsConceded: number,
  ballsBowled: number
): number {
  if (ballsFaced <= 0 || ballsBowled <= 0) return 0;
  const runRateFor = (runsScored / ballsFaced) * 6;
  const runRateAgainst = (runsConceded / ballsBowled) * 6;
  return Math.round((runRateFor - runRateAgainst) * 1000) / 1000;
}

export function formatNrr(nrr: number): string {
  const sign = nrr >= 0 ? '+' : '';
  return `${sign}${nrr.toFixed(3)}`;
}

export function formatStatBar(value: number, length = 10): string {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const filled = Math.round((clamped / 100) * length);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, length - filled));
}

export function formatPlayerRoleTag(player: {
  primaryRole: string;
  allRounderType: string;
  bowlingCategory: string;
  bowlingStyle: string;
}): string {
  if (player.primaryRole === 'WICKETKEEPER') return 'Wicketkeeper-Batter';
  if (player.primaryRole === 'ALL_ROUNDER') {
    if (player.allRounderType === 'PACE_ALL_ROUNDER') return 'Pace All-Rounder';
    if (player.allRounderType === 'SPIN_ALL_ROUNDER') return 'Spin All-Rounder';
    return 'All-Rounder';
  }
  if (player.primaryRole === 'BOWLER') {
    return player.bowlingCategory === 'SPIN' ? 'Spin Bowler' : 'Fast Bowler';
  }
  return 'Specialist Batter';
}

export function formatBowlingStyleLabel(style: string): string {
  const labels: Record<string, string> = {
    RIGHT_ARM_FAST: 'Right-Arm Fast',
    LEFT_ARM_FAST: 'Left-Arm Fast',
    RIGHT_ARM_MEDIUM: 'Right-Arm Seam',
    LEFT_ARM_MEDIUM: 'Left-Arm Seam',
    OFF_SPIN: 'Right-Arm Off-Spin',
    LEG_SPIN: 'Right-Arm Leg-Spin',
    LEFT_ARM_ORTHODOX: 'Left-Arm Orthodox Spin',
    LEFT_ARM_CHINAMAN: 'Left-Arm Wrist Spin',
    NONE: 'Occasional / Non-Bowler',
  };
  return labels[style] || style;
}

export function formatSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
