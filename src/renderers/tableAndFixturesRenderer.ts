import { createCanvas, loadImage } from '@napi-rs/canvas';
import { getThemeBackgroundPath, loadTeamLogoImage } from '../utils/teamAssets.js';
import {
  cleanCanvasText,
  drawContainedLogo,
  ensureRendererFonts,
  roundRect,
  truncateText,
} from './canvasHelpers.js';

ensureRendererFonts();

export interface StandingRenderRow {
  code: string;
  name: string;
  logoUrl?: string | null;
  played: number;
  won: number;
  lost: number;
  points: number;
  nrrLabel: string;
}

export interface FixtureRenderRow {
  matchNumber: number;
  stage: string;
  status: string;
  homeCode: string;
  homeName: string;
  homeLogoUrl?: string | null;
  homeRuns?: number | null;
  homeWickets?: number | null;
  awayCode: string;
  awayName: string;
  awayLogoUrl?: string | null;
  awayRuns?: number | null;
  awayWickets?: number | null;
  venue: string;
  winMargin?: string | null;
}

export async function renderIplTableCard(
  seasonName: string,
  rows: StandingRenderRow[]
): Promise<Buffer | null> {
  const bgPath = getThemeBackgroundPath('CROWN');
  if (!bgPath) return null;

  const bgImg = await loadImage(bgPath);
  const width = bgImg.width;   // 1024
  const height = bgImg.height; // 764
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bgImg, 0, 0, width, height);

  // Header Banner (X: 102, Y: 112, W: 820, H: 90)
  const headX = 102;
  const headY = 112;
  const headW = 820;
  const headH = 90;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 30px Roboto, sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = 'rgba(250, 204, 21, 0.75)';
  ctx.shadowBlur = 12;
  ctx.fillText('ECHOES FROM THE PAVILION', width / 2, headY + 33);
  ctx.shadowBlur = 0;

  ctx.font = 'bold 15px Roboto, sans-serif';
  ctx.fillStyle = '#facc15';
  ctx.fillText(`${seasonName.toUpperCase()}  •  OFFICIAL IPL POINTS TABLE`, width / 2, headY + 65);

  // Right Pill
  const badgeW = 126;
  const badgeH = 32;
  const badgeX = headX + headW - badgeW - 20;
  const badgeY = headY + (headH - badgeH) / 2;
  ctx.fillStyle = 'rgba(234, 179, 8, 0.25)';
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 13px Roboto, sans-serif';
  ctx.fillText('STANDINGS', badgeX + badgeW / 2, badgeY + badgeH / 2);
  ctx.restore();

  // Main Box (X: 102, Y: 238, W: 820, H: 428)
  const boxX = 102;
  const boxY = 238;
  const boxW = 820;
  const boxH = 428;

  ctx.save();
  ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
  roundRect(ctx, boxX + 6, boxY + 6, boxW - 12, boxH - 12, 10);
  ctx.fill();
  ctx.restore();

  const headerY = boxY + 12;
  const headerH = 38;
  ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
  roundRect(ctx, boxX + 16, headerY, boxW - 32, headerH, 6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const colPos = boxX + 46;
  const colLogo = boxX + 92;
  const colTeam = boxX + 122;
  const colP = boxX + 478;
  const colW = boxX + 530;
  const colL = boxX + 582;
  const colNrr = boxX + 656;
  const colPts = boxX + 752;

  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 14px Roboto, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('POS', colPos, headerY + headerH / 2);
  ctx.textAlign = 'left';
  ctx.fillText('FRANCHISE', colTeam, headerY + headerH / 2);
  ctx.textAlign = 'center';
  ctx.fillText('P', colP, headerY + headerH / 2);
  ctx.fillText('W', colW, headerY + headerH / 2);
  ctx.fillText('L', colL, headerY + headerH / 2);
  ctx.fillText('NRR', colNrr, headerY + headerH / 2);
  ctx.fillText('PTS', colPts, headerY + headerH / 2);

  const rowStartY = headerY + headerH + 6;
  const availableH = boxH - (rowStartY - boxY) - 10;
  const displayRows = rows.slice(0, 10);
  const rowH = Math.floor(availableH / Math.max(1, displayRows.length));

  const logos = await Promise.all(
    displayRows.map((r) => loadTeamLogoImage(r.code, r.logoUrl))
  );

  for (let i = 0; i < displayRows.length; i++) {
    const r = displayRows[i];
    const curY = rowStartY + i * rowH;
    const cy = curY + rowH / 2;

    if (i < 4) {
      ctx.fillStyle = 'rgba(34, 197, 94, 0.08)';
      roundRect(ctx, boxX + 16, curY + 1, boxW - 32, rowH - 2, 5);
      ctx.fill();
    } else if (i % 2 === 1) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      roundRect(ctx, boxX + 16, curY + 1, boxW - 32, rowH - 2, 5);
      ctx.fill();
    }

    // Playoff indicator line on left for top 4
    if (i < 4) {
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(boxX + 18, curY + 5, 4, rowH - 10);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 17px Roboto, sans-serif';
    ctx.fillStyle = i === 0 ? '#facc15' : i < 4 ? '#4ade80' : '#cbd5e1';
    ctx.fillText(String(i + 1), colPos, cy);

    drawContainedLogo(ctx, logos[i], colLogo, cy, Math.min(28, rowH - 6), r.code);

    ctx.textAlign = 'left';
    ctx.font = 'bold 16px Roboto, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(truncateText(ctx, `${cleanCanvasText(r.name)} [${r.code}]`, 335), colTeam, cy);

    ctx.textAlign = 'center';
    ctx.font = 'bold 15px Roboto, sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(String(r.played), colP, cy);
    ctx.fillStyle = '#4ade80';
    ctx.fillText(String(r.won), colW, cy);
    ctx.fillStyle = '#f87171';
    ctx.fillText(String(r.lost), colL, cy);
    ctx.fillStyle = r.nrrLabel.startsWith('-') ? '#fda4af' : '#93c5fd';
    ctx.fillText(r.nrrLabel, colNrr, cy);

    const pillW = 54;
    const pillH = Math.min(26, rowH - 6);
    ctx.fillStyle = 'rgba(234, 179, 8, 0.25)';
    roundRect(ctx, colPts - pillW / 2, cy - pillH / 2, pillW, pillH, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 16px Roboto, sans-serif';
    ctx.fillText(String(r.points), colPts, cy);
  }

  // Tightly crop outer border (same 976x724 crop as LeagueMaster)
  const cropped = createCanvas(976, 724);
  const cCtx = cropped.getContext('2d');
  cCtx.drawImage(canvas, 24, 20, 976, 724, 0, 0, 976, 724);
  return cropped.toBuffer('image/png');
}

export async function renderIplFixturesOrResultsCard(
  seasonName: string,
  title: string,
  mode: 'FIXTURES' | 'RESULTS',
  fixtures: FixtureRenderRow[]
): Promise<Buffer | null> {
  const bgPath = getThemeBackgroundPath('CROWN');
  if (!bgPath) return null;

  const bgImg = await loadImage(bgPath);
  const width = bgImg.width;
  const height = bgImg.height;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bgImg, 0, 0, width, height);

  const headX = 102;
  const headY = 112;
  const headW = 820;
  const headH = 90;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 28px Roboto, sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = 'rgba(250, 204, 21, 0.7)';
  ctx.shadowBlur = 12;
  ctx.fillText(title.toUpperCase(), width / 2, headY + 34);
  ctx.shadowBlur = 0;

  ctx.font = 'bold 14px Roboto, sans-serif';
  ctx.fillStyle = '#facc15';
  ctx.fillText(`${seasonName.toUpperCase()}  •  ECHOES FROM THE PAVILION`, width / 2, headY + 65);

  const badgeW = 132;
  const badgeH = 32;
  const badgeX = headX + headW - badgeW - 20;
  const badgeY = headY + (headH - badgeH) / 2;
  ctx.fillStyle = mode === 'RESULTS' ? 'rgba(34, 197, 94, 0.25)' : 'rgba(234, 179, 8, 0.25)';
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 6);
  ctx.fill();
  ctx.strokeStyle = mode === 'RESULTS' ? 'rgba(74, 222, 128, 0.85)' : 'rgba(250, 204, 21, 0.8)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.fillStyle = mode === 'RESULTS' ? '#86efac' : '#fef08a';
  ctx.font = 'bold 12px Roboto, sans-serif';
  ctx.fillText(`${fixtures.length} MATCHES`, badgeX + badgeW / 2, badgeY + badgeH / 2);
  ctx.restore();

  const boxX = 102;
  const boxY = 238;
  const boxW = 820;
  const boxH = 428;
  ctx.save();
  ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
  roundRect(ctx, boxX + 6, boxY + 6, boxW - 12, boxH - 12, 10);
  ctx.fill();
  ctx.restore();

  const shown = fixtures.slice(0, 10);
  const half = Math.ceil(shown.length / 2);
  const col1 = shown.slice(0, half);
  const col2 = shown.slice(half);

  const logoCodes = new Set<string>();
  for (const f of shown) {
    logoCodes.add(f.homeCode);
    logoCodes.add(f.awayCode);
  }
  const logoMap = new Map<string, any>();
  await Promise.all(
    Array.from(logoCodes).map(async (code) => {
      logoMap.set(code, await loadTeamLogoImage(code));
    })
  );

  const colW = 384;
  const colAX = boxX + 16;
  const colBX = boxX + boxW - colW - 16;
  const maxInCol = Math.max(col1.length, col2.length, 1);
  const slotH = maxInCol >= 5 ? 64 : 78;
  const gap = maxInCol >= 5 ? 8 : 10;
  const startY = boxY + (maxInCol >= 5 ? 52 : 56);

  const drawCol = (items: FixtureRenderRow[], colTitle: string, sx: number, accentCyan: boolean) => {
    ctx.fillStyle = accentCyan ? 'rgba(56, 189, 248, 0.18)' : 'rgba(234, 179, 8, 0.18)';
    roundRect(ctx, sx, boxY + 14, colW, 32, 6);
    ctx.fill();
    ctx.strokeStyle = accentCyan ? 'rgba(56, 189, 248, 0.7)' : 'rgba(250, 204, 21, 0.7)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = accentCyan ? '#38bdf8' : '#fef08a';
    ctx.font = 'bold 14px Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(colTitle, sx + colW / 2, boxY + 30);

    items.forEach((f, i) => {
      const cy = startY + i * (slotH + gap);
      const isCompact = maxInCol >= 5;
      const isPlayed = f.status === 'COMPLETED';

      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
      roundRect(ctx, sx, cy, colW, slotH, 8);
      ctx.fill();
      ctx.strokeStyle = isPlayed ? 'rgba(74, 222, 128, 0.35)' : 'rgba(250, 204, 21, 0.28)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 11px Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`M${f.matchNumber} • ${f.stage}`, sx + 12, cy + (isCompact ? 12 : 15));

      const pillW = 76;
      const pillH = 16;
      ctx.fillStyle = isPlayed ? 'rgba(34, 197, 94, 0.2)' : 'rgba(234, 179, 8, 0.2)';
      roundRect(ctx, sx + colW - pillW - 10, cy + 5, pillW, pillH, 4);
      ctx.fill();
      ctx.fillStyle = isPlayed ? '#4ade80' : '#fef08a';
      ctx.font = 'bold 10px Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(isPlayed ? 'RESULT' : 'SCHEDULED', sx + colW - pillW / 2 - 10, cy + 13);

      const midY = cy + (isCompact ? 34 : 40);
      drawContainedLogo(ctx, logoMap.get(f.homeCode) || null, sx + 34, midY, 24, f.homeCode);
      drawContainedLogo(ctx, logoMap.get(f.awayCode) || null, sx + colW - 34, midY, 24, f.awayCode);

      ctx.font = 'bold 14px Roboto, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.fillText(f.homeCode, sx + 54, midY);
      ctx.textAlign = 'right';
      ctx.fillText(f.awayCode, sx + colW - 54, midY);

      const centerBoxW = 148;
      const centerBoxH = 22;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      roundRect(ctx, sx + colW / 2 - centerBoxW / 2, midY - centerBoxH / 2, centerBoxW, centerBoxH, 5);
      ctx.fill();
      ctx.strokeStyle = isPlayed ? 'rgba(56, 189, 248, 0.8)' : 'rgba(250, 204, 21, 0.5)';
      ctx.stroke();

      ctx.fillStyle = isPlayed ? '#f8fafc' : '#fef08a';
      ctx.font = 'bold 11.5px Roboto, sans-serif';
      ctx.textAlign = 'center';
      const centerText = isPlayed
        ? `${f.homeRuns ?? 0}/${f.homeWickets ?? 0} vs ${f.awayRuns ?? 0}/${f.awayWickets ?? 0}`
        : 'VS';
      ctx.fillText(centerText, sx + colW / 2, midY);

      ctx.fillStyle = isPlayed ? '#facc15' : '#94a3b8';
      ctx.font = 'bold 10px Roboto, sans-serif';
      const subLine = isPlayed && f.winMargin ? f.winMargin : f.venue;
      ctx.fillText(truncateText(ctx, cleanCanvasText(subLine), colW - 24), sx + colW / 2, cy + (isCompact ? 54 : 64));
    });
  };

  drawCol(col1, `${mode === 'RESULTS' ? 'RECENT' : 'MATCHES'} PART 1`, colAX, true);
  drawCol(col2, `${mode === 'RESULTS' ? 'RECENT' : 'MATCHES'} PART 2`, colBX, false);

  const cropped = createCanvas(976, 724);
  const cCtx = cropped.getContext('2d');
  cCtx.drawImage(canvas, 24, 20, 976, 724, 0, 0, 976, 724);
  return cropped.toBuffer('image/png');
}
