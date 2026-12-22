import { loadImage, type Image } from '@napi-rs/canvas';
import { AttachmentBuilder } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { getBoundedMapEntry, setBoundedMapEntry } from './boundedCache.js';

const MAX_TEAM_LOGO_CACHE = 16;
const MAX_THEME_BG_CACHE = 4;
const TEAM_LOGO_CACHE = new Map<string, Image>();
const THEME_BG_CACHE = new Map<string, Image>();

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
  const cached = getBoundedMapEntry(TEAM_LOGO_CACHE, cacheKey);
  if (cached) return cached;

  if (customLogoUrl) {
    try {
      const img = await loadImage(customLogoUrl);
      setBoundedMapEntry(TEAM_LOGO_CACHE, cacheKey, img, MAX_TEAM_LOGO_CACHE);
      return img;
    } catch {}
  }

  const localPath = getTeamLogoPath(code);
  if (!localPath) return null;
  try {
    const img = await loadImage(fs.readFileSync(localPath));
    setBoundedMapEntry(TEAM_LOGO_CACHE, cacheKey, img, MAX_TEAM_LOGO_CACHE);
    return img;
  } catch {
    return null;
  }
}

export function getThemeBackgroundPath(kind: 'CROWN' | 'STATS' = 'CROWN'): string | null {
  const file = kind === 'STATS' ? 'meridian_stats_bg.jpg' : 'meridian_crown_bg.jpg';
  return resolveAssetFile('themes', file);
}

export async function loadThemeBackgroundImage(kind: 'CROWN' | 'STATS' = 'CROWN'): Promise<Image | null> {
  const cached = getBoundedMapEntry(THEME_BG_CACHE, kind);
  if (cached) return cached;
  const bgPath = getThemeBackgroundPath(kind);
  if (!bgPath) return null;
  try {
    const img = await loadImage(fs.readFileSync(bgPath));
    setBoundedMapEntry(THEME_BG_CACHE, kind, img, MAX_THEME_BG_CACHE);
    return img;
  } catch {
    return null;
  }
}

export function getRobotoBoldFontPath(): string | null {
  return resolveAssetFile('Roboto-Bold.ttf');
}
