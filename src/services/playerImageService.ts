import { loadImage, type Image } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';

const URL_CACHE = new Map<string, string>();
const IMAGE_CACHE = new Map<string, Image>();
const IN_FLIGHT_LOAD = new Map<string, Promise<Image | null>>();

const PLAYERS_DIR = path.resolve(process.cwd(), 'assets', 'players');
const USER_AGENT = 'CricVerseEFTP/2.0 (https://github.com/anshul-gaming/cricverse; contact@eftp.local)';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

const WIKI_OVERRIDES: Record<string, string> = {
  'kl rahul': 'KL Rahul',
  'ms dhoni': 'MS Dhoni',
  'ks bharat': 'K. S. Bharat',
  'r sai kishore': 'R. Sai Kishore',
  't natarajan': 'T. Natarajan',
  'phil salt': 'Phil Salt',
  'liton das': 'Litton Das',
  'mujeeb ur rahman': 'Mujeeb Ur Rahman',
  'rahmanullah gurbaz': 'Rahmanullah Gurbaz',
  'vaibhav suryavanshi': 'Vaibhav Suryavanshi',
  'ramandeep singh': 'Ramandeep Singh (cricketer)',
  'akasha deep': 'Akash Deep',
  'abhishek sharma': 'Abhishek Sharma (cricketer, born 2000)',
  'harshit rana': 'Harshit Rana',
  'nitish kumar reddy': 'Nitish Kumar Reddy',
  'ashutosh sharma': 'Ashutosh Sharma (cricketer)',
  'shashank singh': 'Shashank Singh (cricketer)',
  'shahrukh khan': 'Shahrukh Khan (cricketer)',
  'priyansh arya': 'Priyansh Arya',
  'yash dayal': 'Yash Dayal',
  'mitch owen': 'Mitchell Owen',
};

function normKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findLocalPlayerPhotoPath(name: string): string | null {
  const key = normKey(name);
  const slugUnderscore = key.replace(/\s+/g, '_');
  const slugDash = key.replace(/\s+/g, '-');
  for (const base of [slugUnderscore, slugDash, key]) {
    for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
      const p = path.join(PLAYERS_DIR, `${base}${ext}`);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

export async function getPlayerPhotoUrl(playerName: string): Promise<string | null> {
  const key = normKey(playerName);
  if (URL_CACHE.has(key)) return URL_CACHE.get(key) || null;

  const queryTitle = WIKI_OVERRIDES[key] || playerName;

  try {
    const u1 = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
      queryTitle
    )}&redirects=1&prop=pageimages&format=json&pithumbsize=400`;
    const r1 = await fetch(u1, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(4000),
    });
    if (r1.ok) {
      const d1 = (await r1.json()) as any;
      const page = Object.values(d1.query?.pages || {})[0] as any;
      const thumb = page?.thumbnail?.source || null;
      if (thumb) {
        URL_CACHE.set(key, thumb);
        return thumb;
      }
    }
  } catch {}

  try {
    const u2 = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      playerName + ' cricketer'
    )}&gsrlimit=1&prop=pageimages&pithumbsize=400&format=json`;
    const r2 = await fetch(u2, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(4000),
    });
    if (r2.ok) {
      const d2 = (await r2.json()) as any;
      const page = Object.values(d2.query?.pages || {})[0] as any;
      const thumb = page?.thumbnail?.source || null;
      if (thumb) {
        URL_CACHE.set(key, thumb);
        return thumb;
      }
    }
  } catch {}

  URL_CACHE.set(key, '');
  return null;
}

function buildSmartPortraitFallbackUrl(playerName: string): string {
  const q = encodeURIComponent(`${playerName} cricketer ipl headshot portrait`);
  return `https://tse2.mm.bing.net/th?q=${q}&w=320&h=320&c=7&rs=1&p=0`;
}

async function fetchAndCachePlayerImage(key: string, url: string, ua: string): Promise<Image | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': ua },
      signal: AbortSignal.timeout(5500),
    });
    if (res.ok && res.headers.get('content-type')?.startsWith('image/')) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 400) return null;
      const img = await loadImage(buf);
      IMAGE_CACHE.set(key, img);

      try {
        fs.mkdirSync(PLAYERS_DIR, { recursive: true });
        fs.writeFileSync(path.join(PLAYERS_DIR, `${key.replace(/\s+/g, '_')}.jpg`), buf);
      } catch {}

      return img;
    }
  } catch {}
  return null;
}

export async function loadPlayerPortraitImage(playerName: string): Promise<Image | null> {
  const key = normKey(playerName);
  if (IMAGE_CACHE.has(key)) return IMAGE_CACHE.get(key)!;

  const existing = IN_FLIGHT_LOAD.get(key);
  if (existing) return existing;

  const task = (async (): Promise<Image | null> => {
    const localPath = findLocalPlayerPhotoPath(playerName);
    if (localPath) {
      try {
        const img = await loadImage(fs.readFileSync(localPath));
        IMAGE_CACHE.set(key, img);
        return img;
      } catch {}
    }

    const wikiUrl = await getPlayerPhotoUrl(playerName);
    if (wikiUrl) {
      const wikiImg = await fetchAndCachePlayerImage(key, wikiUrl, USER_AGENT);
      if (wikiImg) return wikiImg;
    }

    // Fallback to smart portrait CDN so every Playing XI slot shows a real player headshot
    const fallbackUrl = buildSmartPortraitFallbackUrl(playerName);
    return await fetchAndCachePlayerImage(key, fallbackUrl, BROWSER_UA);
  })().finally(() => {
    IN_FLIGHT_LOAD.delete(key);
  });

  IN_FLIGHT_LOAD.set(key, task);
  return task;
}

export async function loadPlayerPortraitsBatched(
  playerNames: string[],
  concurrency = 6
): Promise<Array<Image | null>> {
  const results: Array<Image | null> = new Array(playerNames.length).fill(null);
  let cursor = 0;

  async function worker() {
    while (cursor < playerNames.length) {
      const idx = cursor++;
      results[idx] = await loadPlayerPortraitImage(playerNames[idx]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, playerNames.length)) }, () => worker())
  );
  return results;
}
