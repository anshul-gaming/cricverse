import { loadImage, type Image } from '@napi-rs/canvas';
import { AttachmentBuilder } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';

const TEAM_LOGO_CACHE = new Map<string, Image>();

function resolveAssetFile(...segments: string[]): string | null {
  const candidates = [
    path.join(process.cwd(), 'assets', ...segments),
    path.join(import.meta.dirname, '..', '..', 'assets', ...segments),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function getTeamLogoPath(teamCode: string): string | null {
  return resolveAssetFile('teams', `${teamCode.toUpperCase()}.png`);
}

export function getTeamLogoAttachment(teamCode: string): { attachment: AttachmentBuilder; attachmentUrl: string } | null {
  const code = teamCode.toUpperCase();
  const p = getTeamLogoPath(code);
  if (!p) return null;
  const filename = `logo_${code.toLowerCase()}.png`;
  return {
    attachment: new AttachmentBuilder(p, { name: filename }),
    attachmentUrl: `attachment://${filename}`,
  };
}

export async function loadTeamLogoImage(teamCode: string, customLogoUrl?: string | null): Promise<Image | null> {
  const code = teamCode.toUpperCase();
  const cacheKey = customLogoUrl ? `${code}:${customLogoUrl}` : code;
  if (TEAM_LOGO_CACHE.has(cacheKey)) return TEAM_LOGO_CACHE.get(cacheKey)!;

  if (customLogoUrl) {
    try {
      const img = await loadImage(customLogoUrl);
      TEAM_LOGO_CACHE.set(cacheKey, img);
      return img;
    } catch {}
  }

  const localPath = getTeamLogoPath(code);
  if (!localPath) return null;
  try {
    const img = await loadImage(fs.readFileSync(localPath));
    TEAM_LOGO_CACHE.set(cacheKey, img);
    return img;
  } catch {
    return null;
  }
}

export function getThemeBackgroundPath(kind: 'CROWN' | 'STATS' | 'DUAL' = 'CROWN'): string | null {
  const file =
    kind === 'STATS'
      ? 'meridian_stats_bg.jpg'
      : kind === 'DUAL'
      ? 'meridian_dual_box_bg.jpg'
      : 'meridian_crown_bg.jpg';
  return resolveAssetFile('themes', file);
}

export function getCricketBannerPath(kind: 'LOBBY' | 'SUNNY' | 'CLOUDY' | 'FAST' | 'SPIN'): string | null {
  const map: Record<string, string> = {
    LOBBY: 'cricket_lobby_banner.jpg',
    SUNNY: 'sunny_stadium.jpg',
    CLOUDY: 'cloudy_stadium.jpg',
    FAST: 'fast_bowler.jpg',
    SPIN: 'spinner_bowler.jpg',
  };
  return resolveAssetFile(map[kind] || 'cricket_lobby_banner.jpg');
}

export function getRobotoBoldFontPath(): string | null {
  return resolveAssetFile('Roboto-Bold.ttf');
}
