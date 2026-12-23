import { createCanvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { cleanCanvasText, ensureRendererFonts, truncateText } from './canvasHelpers.js';

ensureRendererFonts();

export type NewspaperVariant =
  | 'CLASSIC_GAZETTE'
  | 'CHAMPION_CHRONICLE'
  | 'TRANSFER_ARCHIVES'
  | 'SUNDAY_BREAKING'
  | 'MIDNIGHT_EDITION';

export interface NewspaperPalette {
  id: NewspaperVariant;
  label: string;
  paperLight: string;
  paperMid: string;
  paperEdge: string;
  mastheadBg: string;
  mastheadText: string;
  ribbonBg: string;
  ribbonText: string;
  inkPrimary: string;
  inkMuted: string;
  accent: string;
  photoBg: string;
  photoTintRgba: string;
  ruleColor: string;
}

export const NEWSPAPER_VARIANTS: Record<NewspaperVariant, NewspaperPalette> = {
  CLASSIC_GAZETTE: {
    id: 'CLASSIC_GAZETTE',
    label: 'The Classic Gazette',
    paperLight: '#EFE2C9',
    paperMid: '#E4D2B1',
    paperEdge: '#D2BC95',
    mastheadBg: '#253545',
    mastheadText: '#F4E8D1',
    ribbonBg: '#9B2C2C',
    ribbonText: '#F7EEDF',
    inkPrimary: '#1E1A16',
    inkMuted: '#4A4035',
    accent: '#9E2A2B',
    photoBg: '#2A231D',
    photoTintRgba: 'rgba(196, 158, 108, 0.22)',
    ruleColor: '#2B241D',
  },
  CHAMPION_CHRONICLE: {
    id: 'CHAMPION_CHRONICLE',
    label: 'Champion Vellum Chronicle',
    paperLight: '#F3E9D2',
    paperMid: '#E8D8B5',
    paperEdge: '#D6C093',
    mastheadBg: '#172E25',
    mastheadText: '#F6E8C3',
    ribbonBg: '#9A6708',
    ribbonText: '#FFF8E8',
    inkPrimary: '#191D1A',
    inkMuted: '#42473E',
    accent: '#881D1D',
    photoBg: '#1E251F',
    photoTintRgba: 'rgba(205, 175, 112, 0.20)',
    ruleColor: '#1E2822',
  },
  TRANSFER_ARCHIVES: {
    id: 'TRANSFER_ARCHIVES',
    label: 'The Auction & Transfer Archives',
    paperLight: '#ECDDC2',
    paperMid: '#DFCAA4',
    paperEdge: '#CCB286',
    mastheadBg: '#7A1C1C',
    mastheadText: '#F5E9D3',
    ribbonBg: '#23201E',
    ribbonText: '#F4E8D1',
    inkPrimary: '#1B1816',
    inkMuted: '#4B4036',
    accent: '#8C1D18',
    photoBg: '#281F1B',
    photoTintRgba: 'rgba(188, 146, 104, 0.24)',
    ruleColor: '#2A201B',
  },
  SUNDAY_BREAKING: {
    id: 'SUNDAY_BREAKING',
    label: 'Sunday Breaking Broadsheet',
    paperLight: '#F2ECE0',
    paperMid: '#E6DDD0',
    paperEdge: '#D2C6B4',
    mastheadBg: '#161616',
    mastheadText: '#F5EFE2',
    ribbonBg: '#B91C1C',
    ribbonText: '#FFF7F2',
    inkPrimary: '#141414',
    inkMuted: '#42403C',
    accent: '#B91C1C',
    photoBg: '#22201E',
    photoTintRgba: 'rgba(176, 152, 126, 0.22)',
    ruleColor: '#1C1A18',
  },
  MIDNIGHT_EDITION: {
    id: 'MIDNIGHT_EDITION',
    label: 'Midnight Sports Press',
    paperLight: '#ECE1CE',
    paperMid: '#DFCEB2',
    paperEdge: '#CBB590',
    mastheadBg: '#1B253A',
    mastheadText: '#F2E8D5',
    ribbonBg: '#9C4221',
    ribbonText: '#FAF0E2',
    inkPrimary: '#181C24',
    inkMuted: '#424956',
    accent: '#9C3B1A',
    photoBg: '#1F242E',
    photoTintRgba: 'rgba(182, 150, 114, 0.21)',
    ruleColor: '#1D222D',
  },
};

const VARIANT_ROTATION: NewspaperVariant[] = [
  'CLASSIC_GAZETTE',
  'SUNDAY_BREAKING',
  'CHAMPION_CHRONICLE',
  'MIDNIGHT_EDITION',
  'TRANSFER_ARCHIVES',
];

export function resolveNewspaperVariant(
  raw?: string | null,
  fallbackIndex = 0
): NewspaperVariant {
  const clean = (raw || '').trim().toUpperCase();
  if (clean.includes('CLASSIC') || clean.includes('GAZETTE')) return 'CLASSIC_GAZETTE';
  if (clean.includes('CHAMPION') || clean.includes('GOLD') || clean.includes('CHRONICLE')) return 'CHAMPION_CHRONICLE';
  if (clean.includes('TRANSFER') || clean.includes('ARCHIVE') || clean.includes('AUCTION')) return 'TRANSFER_ARCHIVES';
  if (clean.includes('SUNDAY') || clean.includes('BREAKING')) return 'SUNDAY_BREAKING';
  if (clean.includes('MIDNIGHT') || clean.includes('NIGHT')) return 'MIDNIGHT_EDITION';
  return VARIANT_ROTATION[Math.abs(fallbackIndex) % VARIANT_ROTATION.length];
}

export interface NewspaperLedgerRow {
  label: string;
  value: string;
  highlight?: boolean;
}

export interface NewspaperFrontPageData {
  variant?: NewspaperVariant;
  masthead: string;
  volumeText: string;
  ribbonTitle: string;
  editionText: string;
  headlineTop: string;
  headlineMain: string;
  subhead: string;
  kicker: string;
  bodyText: string;
  detailsTitle: string;
  detailsRows: NewspaperLedgerRow[];
  heroImage?: Image | null;
  emblemImage?: Image | null;
  emblemFallback?: string;
  photoCaption?: string;
  leftWireTitle?: string;
  leftWireLines?: string[];
  rightWireTitle?: string;
  rightWireLines?: string[];
  footerImprint?: string;
}

const SERIF_FAMILY = '"NotoSerif", "Georgia", serif';

function drawFittedSerifText(
  ctx: SKRSContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  maxPx: number,
  minPx: number,
  bold = true
): void {
  const weight = bold ? 'bold ' : '';
  let px = maxPx;
  ctx.font = `${weight}${px}px ${SERIF_FAMILY}`;
  while (px > minPx && ctx.measureText(text).width > maxWidth) {
    px -= 1;
    ctx.font = `${weight}${px}px ${SERIF_FAMILY}`;
  }
  ctx.fillText(truncateText(ctx, text, maxWidth), cx, cy);
}

function wrapSerifLines(
  ctx: SKRSContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = cleanCanvasText(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const cand = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(cand).width <= maxWidth) {
      cur = cand;
    } else {
      if (lines.length === maxLines - 1) {
        const rest = cur ? `${cur} ${words.slice(i).join(' ')}` : words.slice(i).join(' ');
        lines.push(truncateText(ctx, rest, maxWidth));
        return lines;
      }
      if (cur) lines.push(cur);
      cur = ctx.measureText(w).width > maxWidth ? truncateText(ctx, w, maxWidth) : w;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function drawAgedNewsprintPaper(
  ctx: SKRSContext2D,
  w: number,
  h: number,
  pal: NewspaperPalette,
  seedVal = 137
): void {
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.44, w * 0.1, w * 0.5, h * 0.5, h * 0.72);
  bg.addColorStop(0, pal.paperLight);
  bg.addColorStop(0.58, pal.paperMid);
  bg.addColorStop(1, pal.paperEdge);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle distressed blotches & fiber grains using deterministic fast LCG
  let s = (seedVal * 9301 + 49297) % 233280;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };

  ctx.save();
  for (let i = 0; i < 16; i++) {
    const bx = rnd() * w;
    const by = rnd() * h;
    const br = 45 + rnd() * 110;
    const st = ctx.createRadialGradient(bx, by, 4, bx, by, br);
    st.addColorStop(0, i % 2 === 0 ? 'rgba(130, 96, 52, 0.065)' : 'rgba(255, 248, 232, 0.075)');
    st.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = st;
    ctx.fillRect(bx - br, by - br, br * 2, br * 2);
  }

  for (let i = 0; i < 320; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const sz = 0.8 + rnd() * 1.9;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(72, 54, 34, 0.12)' : 'rgba(255, 250, 238, 0.14)';
    ctx.fillRect(x, y, sz, sz);
  }

  // Soft perimeter aging vignette
  const edge = ctx.createLinearGradient(0, 0, 0, h);
  edge.addColorStop(0, 'rgba(78, 56, 30, 0.14)');
  edge.addColorStop(0.05, 'rgba(0, 0, 0, 0)');
  edge.addColorStop(0.95, 'rgba(0, 0, 0, 0)');
  edge.addColorStop(1, 'rgba(78, 56, 30, 0.18)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawPaperFoldCrease(ctx: SKRSContext2D, w: number, h: number): void {
  const cy = Math.round(h * 0.5);
  ctx.save();
  const foldGrad = ctx.createLinearGradient(0, cy - 7, 0, cy + 7);
  foldGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  foldGrad.addColorStop(0.45, 'rgba(58, 40, 20, 0.11)');
  foldGrad.addColorStop(0.5, 'rgba(255, 248, 234, 0.22)');
  foldGrad.addColorStop(0.56, 'rgba(58, 40, 20, 0.09)');
  foldGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = foldGrad;
  ctx.fillRect(0, cy - 7, w, 14);
  ctx.restore();
}

function drawVintageHeroFrame(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  pal: NewspaperPalette,
  opts: NewspaperFrontPageData
): void {
  const capH = 32;
  const imgH = h - capH;

  ctx.save();
  ctx.fillStyle = pal.photoBg;
  ctx.fillRect(x, y, w, imgH);

  // Subtle retro studio stripe backdrop behind photo
  const stripes = 7;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x + i * sw, y, sw, imgH);
  }

  if (opts.heroImage) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 2, y + 2, w - 4, imgH - 4);
    ctx.clip();

    const img = opts.heroImage;
    const scale = Math.max((w - 4) / img.width, (imgH - 4) / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    const dx = x + (w - dw) / 2;
    const dy = y + Math.min(2, Math.max((imgH - dh) * 0.16, imgH - dh));
    ctx.drawImage(img, dx, dy, dw, dh);

    // Vintage halftone & sepia newsprint wash
    ctx.fillStyle = pal.photoTintRgba;
    ctx.fillRect(x + 2, y + 2, w - 4, imgH - 4);

    // Subtle vintage frame inner vignette
    const vig = ctx.createRadialGradient(x + w / 2, y + imgH / 2, w * 0.25, x + w / 2, y + imgH / 2, w * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(20, 14, 10, 0.34)');
    ctx.fillStyle = vig;
    ctx.fillRect(x + 2, y + 2, w - 4, imgH - 4);
    ctx.restore();
  } else {
    // Editorial seal fallback when no portrait photo exists
    const cx = x + w / 2;
    const cy = y + imgH / 2;
    ctx.save();
    ctx.strokeStyle = 'rgba(244, 232, 209, 0.25)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 98, 0, Math.PI * 2);
    ctx.stroke();

    if (opts.emblemImage) {
      const ew = 152;
      const eh = 152;
      const ar = opts.emblemImage.width / opts.emblemImage.height;
      const fw = ar >= 1 ? ew : eh * ar;
      const fh = ar >= 1 ? ew / ar : eh;
      ctx.drawImage(opts.emblemImage, cx - fw / 2, cy - fh / 2, fw, fh);
    } else {
      ctx.fillStyle = pal.paperLight;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `bold 64px ${SERIF_FAMILY}`;
      ctx.fillText((opts.emblemFallback || 'CV').slice(0, 4).toUpperCase(), cx, cy);
    }
    ctx.restore();
  }

  // Optional corner club stamp when hero photo is present + team emblem supplied
  if (opts.heroImage && opts.emblemImage) {
    const sx = x + w - 42;
    const sy = y + imgH - 42;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy, 28, 0, Math.PI * 2);
    ctx.fillStyle = pal.paperLight;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = pal.ruleColor;
    ctx.stroke();

    const ar = opts.emblemImage.width / opts.emblemImage.height;
    const sw2 = ar >= 1 ? 40 : 40 * ar;
    const sh2 = ar >= 1 ? 40 / ar : 40;
    ctx.drawImage(opts.emblemImage, sx - sw2 / 2, sy - sh2 / 2, sw2, sh2);
    ctx.restore();
  }

  // Crisp photo border + caption footer strip
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);

  ctx.fillStyle = pal.mastheadBg;
  ctx.fillRect(x, y + imgH, w, capH);
  ctx.strokeRect(x, y + imgH, w, capH);

  ctx.fillStyle = pal.mastheadText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawFittedSerifText(
    ctx,
    (cleanCanvasText(opts.photoCaption) || 'OFFICIAL ARCHIVE PHOTOGRAPH').toUpperCase(),
    x + w / 2,
    y + imgH + capH / 2,
    w - 20,
    13,
    9.5,
    true
  );
  ctx.restore();
}

function drawDetailsLedgerBox(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  pal: NewspaperPalette,
  title: string,
  rows: NewspaperLedgerRow[]
): void {
  const hdrH = 34;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 249, 238, 0.25)';
  ctx.fillRect(x, y, w, h);

  ctx.fillStyle = pal.mastheadBg;
  ctx.fillRect(x, y, w, hdrH);

  ctx.fillStyle = pal.mastheadText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawFittedSerifText(ctx, (cleanCanvasText(title) || 'RECORD DETAILS').toUpperCase(), x + w / 2, y + hdrH / 2, w - 20, 19, 13, true);

  const safeRows = rows.slice(0, 4);
  const bodyH = h - hdrH;
  const lastIsBig = safeRows.length > 0 && Boolean(safeRows[safeRows.length - 1].highlight);
  const bigH = lastIsBig ? Math.round(bodyH * 0.36) : Math.round(bodyH / Math.max(1, safeRows.length));
  const stdCount = lastIsBig ? Math.max(0, safeRows.length - 1) : safeRows.length;
  const stdH = stdCount > 0 ? Math.floor((bodyH - (lastIsBig ? bigH : 0)) / stdCount) : 0;

  let curY = y + hdrH;
  safeRows.forEach((row, idx) => {
    const isLast = idx === safeRows.length - 1;
    const rh = isLast ? y + h - curY : stdH;

    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(x, curY);
      ctx.lineTo(x + w, curY);
      ctx.strokeStyle = pal.ruleColor;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    const labelStr = `${(cleanCanvasText(row.label) || 'ITEM').toUpperCase()}:`;
    const valStr = cleanCanvasText(row.value) || '-';
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'left';
    ctx.fillStyle = pal.inkPrimary;
    ctx.font = `bold ${row.highlight ? 14 : 13.5}px ${SERIF_FAMILY}`;
    const labelW = Math.min(138, Math.max(88, ctx.measureText(labelStr).width + 10));
    ctx.fillText(truncateText(ctx, labelStr, labelW), x + 12, curY + rh / 2);

    ctx.textAlign = row.highlight ? 'right' : 'left';
    ctx.fillStyle = row.highlight ? pal.accent : pal.inkPrimary;
    const valMaxW = w - labelW - 28;
    const valX = row.highlight ? x + w - 12 : x + 14 + labelW;
    drawFittedSerifText(
      ctx,
      valStr.toUpperCase(),
      valX,
      curY + rh / 2,
      valMaxW,
      row.highlight ? 28 : 15.5,
      row.highlight ? 16 : 11,
      true
    );

    curY += rh;
  });

  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

export async function renderNewspaperFrontPage(opts: NewspaperFrontPageData): Promise<Buffer> {
  const W = 920;
  const H = 1040;
  const variant = opts.variant || 'CLASSIC_GAZETTE';
  const pal = NEWSPAPER_VARIANTS[variant];

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Seed paper patina lightly on headline hash so each edition looks organically printed
  const seed = (opts.editionText + opts.headlineMain).split('').reduce((a, c) => a + c.charCodeAt(0), 17);
  drawAgedNewsprintPaper(ctx, W, H, pal, seed);

  // Outer Double Press Frame
  ctx.save();
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 2.6;
  ctx.strokeRect(20, 20, W - 40, H - 40);
  ctx.lineWidth = 1;
  ctx.strokeRect(25, 25, W - 50, H - 50);
  ctx.restore();

  // 1. Masthead Header Block (Y: 34..116)
  const mastX = 34;
  const mastY = 34;
  const mastW = W - 68;
  const mastH = 82;
  ctx.save();
  ctx.fillStyle = pal.mastheadBg;
  ctx.fillRect(mastX, mastY, mastW, mastH);
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 2;
  ctx.strokeRect(mastX, mastY, mastW, mastH);

  ctx.fillStyle = pal.mastheadText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawFittedSerifText(
    ctx,
    (cleanCanvasText(opts.masthead) || 'THE CRICVERSE GAZETTE').toUpperCase(),
    W / 2,
    mastY + mastH / 2 + 1,
    mastW - 36,
    52,
    28,
    true
  );
  ctx.restore();

  // 2. Crimson / Gold Metadata Ribbon Strip (Y: 122..154)
  const ribY = 122;
  const ribH = 32;
  ctx.save();
  ctx.fillStyle = pal.ribbonBg;
  ctx.fillRect(mastX, ribY, mastW, ribH);
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(mastX, ribY, mastW, ribH);

  ctx.fillStyle = pal.ribbonText;
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'left';
  ctx.font = `bold 13.5px ${SERIF_FAMILY}`;
  ctx.fillText(truncateText(ctx, cleanCanvasText(opts.volumeText) || 'Vol. 1, No. 1', 190), mastX + 12, ribY + ribH / 2);

  ctx.textAlign = 'center';
  drawFittedSerifText(
    ctx,
    (cleanCanvasText(opts.ribbonTitle) || 'THE MATCHDAY ARCHIVES').toUpperCase(),
    W / 2,
    ribY + ribH / 2,
    430,
    17,
    12,
    true
  );

  ctx.textAlign = 'right';
  ctx.font = `bold 13.5px ${SERIF_FAMILY}`;
  ctx.fillText(
    truncateText(ctx, (cleanCanvasText(opts.editionText) || 'OFFICIAL EDITION').toUpperCase(), 210),
    mastX + mastW - 12,
    ribY + ribH / 2
  );
  ctx.restore();

  // Crisp double rule below ribbon
  ctx.save();
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(mastX, 162);
  ctx.lineTo(mastX + mastW, 162);
  ctx.stroke();

  // 3. Blockbuster Two-Tone Headline (Y: 168..278)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pal.inkPrimary;
  drawFittedSerifText(
    ctx,
    (cleanCanvasText(opts.headlineTop) || 'MATCHDAY REPORT').toUpperCase(),
    W / 2,
    196,
    mastW - 16,
    46,
    24,
    true
  );

  ctx.fillStyle = pal.accent;
  drawFittedSerifText(
    ctx,
    (cleanCanvasText(opts.headlineMain) || 'SHATTERED!').toUpperCase(),
    W / 2,
    252,
    mastW - 12,
    62,
    30,
    true
  );

  // 4. Subhead Banner enclosed by horizontal rules (Y: 286..326)
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(mastX, 286);
  ctx.lineTo(mastX + mastW, 286);
  ctx.moveTo(mastX, 326);
  ctx.lineTo(mastX + mastW, 326);
  ctx.stroke();

  ctx.fillStyle = pal.inkPrimary;
  drawFittedSerifText(
    ctx,
    (cleanCanvasText(opts.subhead) || 'DRAMATIC ACTION RESHAPES THE SEASON TABLE!').toUpperCase(),
    W / 2,
    306,
    mastW - 20,
    25,
    14,
    true
  );
  ctx.restore();

  // 5. Split Feature Columns (Y: 340..792)
  const colY = 340;
  const leftW = 434;
  const leftH = 452;
  drawVintageHeroFrame(ctx, mastX, colY, leftW, leftH, pal, opts);

  const rightX = mastX + leftW + 18;
  const rightW = mastX + mastW - rightX;

  // Editorial Kicker + Narrative Story (Y: 340..576)
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = pal.inkPrimary;
  ctx.font = `bold 21px ${SERIF_FAMILY}`;
  const kickerLines = wrapSerifLines(ctx, (opts.kicker || 'HEADLINE STORY OF THE ROUND.').toUpperCase(), rightW, 2);
  let curTextY = colY;
  for (const kl of kickerLines) {
    ctx.fillText(kl, rightX, curTextY);
    curTextY += 26;
  }
  curTextY += 8;

  // Thin editorial ink separator under kicker
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rightX, curTextY - 3);
  ctx.lineTo(rightX + 96, curTextY - 3);
  ctx.stroke();
  curTextY += 4;

  const bodyMaxH = 582 - curTextY;
  const maxBodyLines = Math.max(4, Math.floor(bodyMaxH / 24));
  ctx.fillStyle = pal.inkMuted;
  ctx.font = `17px ${SERIF_FAMILY}`;
  const bodyLines = wrapSerifLines(ctx, opts.bodyText, rightW, maxBodyLines);
  for (const bl of bodyLines) {
    ctx.fillText(bl, rightX, curTextY);
    curTextY += 24;
  }
  ctx.restore();

  // Right Bottom Bordered Details Box (Y: 590..792)
  drawDetailsLedgerBox(
    ctx,
    rightX,
    590,
    rightW,
    202,
    pal,
    opts.detailsTitle,
    opts.detailsRows
  );

  // 6. Bottom Broadsheet Wire Strip (Y: 806..978)
  ctx.save();
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(mastX, 804);
  ctx.lineTo(mastX + mastW, 804);
  ctx.stroke();

  const wireY = 812;
  const wireH = 166;
  const midX = mastX + mastW / 2;

  // Vertical press divider
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(midX, wireY + 2);
  ctx.lineTo(midX, wireY + wireH - 2);
  ctx.stroke();

  const renderWireCol = (colX: number, colW: number, title: string, lines: string[]) => {
    ctx.fillStyle = pal.mastheadBg;
    ctx.fillRect(colX, wireY, colW, 28);
    ctx.fillStyle = pal.mastheadText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedSerifText(ctx, title.toUpperCase(), colX + colW / 2, wireY + 14, colW - 14, 14, 11, true);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const items = lines.slice(0, 4);
    if (items.length === 0) {
      ctx.fillStyle = pal.inkMuted;
      ctx.font = `italic 14px ${SERIF_FAMILY}`;
      ctx.fillText('Official wire dispatches awaiting next round.', colX + 8, wireY + 62);
      return;
    }
    items.forEach((line, idx) => {
      const ly = wireY + 46 + idx * 30;
      if (idx > 0) {
        ctx.strokeStyle = 'rgba(40, 32, 22, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(colX + 4, ly - 15);
        ctx.lineTo(colX + colW - 4, ly - 15);
        ctx.stroke();
      }
      ctx.fillStyle = idx === 0 ? pal.accent : pal.inkPrimary;
      ctx.font = `${idx === 0 ? 'bold ' : ''}13.5px ${SERIF_FAMILY}`;
      ctx.fillText(truncateText(ctx, cleanCanvasText(line), colW - 12), colX + 6, ly);
    });
  };

  renderWireCol(mastX, mastW / 2 - 10, opts.leftWireTitle || 'MATCHDAY SCORELINES', opts.leftWireLines || []);
  renderWireCol(midX + 10, mastW / 2 - 10, opts.rightWireTitle || 'STANDINGS & NEXT UP', opts.rightWireLines || []);

  // Footer Press Imprint Bar
  ctx.strokeStyle = pal.ruleColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(mastX, 984);
  ctx.lineTo(mastX + mastW, 984);
  ctx.stroke();

  ctx.fillStyle = pal.inkMuted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold 11.5px ${SERIF_FAMILY}`;
  ctx.fillText(
    truncateText(
      ctx,
      (cleanCanvasText(opts.footerImprint) || `${pal.label}  •  OFFICIAL PRESS ARCHIVES`).toUpperCase(),
      mastW - 20
    ),
    W / 2,
    999
  );
  ctx.restore();

  // Subtle folded broadsheet crease across horizontal center
  drawPaperFoldCrease(ctx, W, H);

  return canvas.toBuffer('image/png');
}
