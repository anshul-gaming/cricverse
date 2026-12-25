import { ICON_AUCTION_SET } from './constants.js';
import {
  getLeagueDefinition,
  getLeagueForTeamCode,
  isPlayerOverseasForLeague,
  type LeagueCode,
} from './teams.js';
import { LEAGUE_SLUG_ALIASES } from '../data/leagueAssignments.js';
import {
  PLAYER_EXPLICIT_LEAGUES_BY_SLUG,
  PLAYER_LEAGUE_TEAMS_BY_SLUG,
  WORLD_ONLY_SLUGS,
} from '../data/playersCatalog.js';

export function canonicalPlayerSlug(slug: string): string {
  return LEAGUE_SLUG_ALIASES[slug] || slug;
}

/**
 * Authoritative league eligibility check:
 * - Excludes active Indian nationals from all foreign leagues (BCCI policy — zero Indians in SA20/BBL/PSL/CPL/ILT20/Hundred/MLC)
 * - Excludes Pakistan players & world-exclusive domestic specialists from IPL
 * - Ensures every foreign league only features authentic players from its own domestic pool and 2024–2026 league stars
 */
export function isPlayerEligibleForLeague(
  player: {
    slug: string;
    country: string;
    defaultTeamCode?: string | null;
    auctionSet: string;
  },
  leagueCode?: string | null
): boolean {
  if (player.auctionSet === ICON_AUCTION_SET) return false;

  const league = getLeagueDefinition(leagueCode).code;
  const countryLow = player.country.trim().toLowerCase();
  const slug = canonicalPlayerSlug(player.slug);

  if (league === 'IPL') {
    if (countryLow === 'pakistan') return false;
    if (WORLD_ONLY_SLUGS.has(slug)) return false;
    return true;
  }

  // Strictly block active India players from all non-IPL leagues (SA20, BBL, PSL, CPL, ILT20, HUNDRED, MLC)
  if (countryLow === 'india') return false;

  // Exclude redundant legacy duplicates (`matt-short`, `james-neesham`) when canonical versions exist
  if (LEAGUE_SLUG_ALIASES[player.slug]) return false;

  const explicit = PLAYER_EXPLICIT_LEAGUES_BY_SLUG.get(slug);
  if (explicit?.has(league)) return true;

  if (player.defaultTeamCode && getLeagueForTeamCode(player.defaultTeamCode).code === league) {
    return true;
  }

  // Home-country domestic players belong naturally in their domestic league pool
  if (!isPlayerOverseasForLeague(player.country, league)) {
    return true;
  }

  return false;
}

export function getPlayerPreviousTeamCodeForLeague(
  player: {
    slug: string;
    defaultTeamCode?: string | null;
  },
  leagueCode?: string | null
): string | null {
  const league = getLeagueDefinition(leagueCode).code;
  const slug = canonicalPlayerSlug(player.slug);
  const mapped = PLAYER_LEAGUE_TEAMS_BY_SLUG.get(slug)?.[league];
  if (mapped) return mapped;

  if (player.defaultTeamCode && getLeagueForTeamCode(player.defaultTeamCode).code === league) {
    return player.defaultTeamCode;
  }
  return null;
}

export function resolvePreviousTeamIdForLeague<T extends { id: string; code: string }>(
  player: { slug: string; defaultTeamCode?: string | null },
  leagueCode: LeagueCode,
  teamIdByCode: Map<string, T | string>
): string | null {
  const code = getPlayerPreviousTeamCodeForLeague(player, leagueCode);
  if (!code) return null;
  const hit = teamIdByCode.get(code);
  if (!hit) return null;
  return typeof hit === 'string' ? hit : hit.id;
}
