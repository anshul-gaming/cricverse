import { createCanvas } from '@napi-rs/canvas';
import type { CricketPlayer } from '../../generated/prisma/client/client.js';
import { formatLakhs, formatPlayerRoleTag } from '../utils/formatters.js';
import { loadTeamLogoImage, loadThemeBackgroundImage } from '../utils/teamAssets.js';
import { loadPlayerPortraitImage } from '../services/playerImageService.js';
import {
  cleanCanvasText,
  drawCircularPortrait,
  drawContainedLogo,
  ensureRendererFonts,
  roundRect,
  truncateText,
} from './canvasHelpers.js';
import { drawFormArrowBadge } from './formRenderer.js';

ensureRendererFonts();

export interface PlayerSeasonStatsInput {
  runs: number;
  ballsFaced: number;
  fifties: number;
  hundreds: number;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
  catches: number;
  mvpPoints: number;
}

/**
 * Renders a LeagueMaster Meridian Stats (1152x864) Player Card with 0-100 ratings,
 * real season stats, real cricketer portrait, and team logo!
 */
export async function renderIplPlayerStatsCard(opts: {
  player: CricketPlayer;
  teamCode?: string | null;
  teamName?: string | null;
  teamLogoUrl?: string | null;
  priceLakhs?: number | null;
  seasonStats?: PlayerSeasonStatsInput | null;
  formTier?: number | null;
}): Promise<Buffer> {
  const { player: p } = opts;
  const [portrait, teamLogo, bgImg] = await Promise.all([
    loadPlayerPortraitImage(p.name),
    opts.teamCode ? loadTeamLogoImage(opts.teamCode, opts.teamLogoUrl) : Promise.resolve(null),
    loadThemeBackgroundImage('STATS'),
  ]);

  if (!bgImg) {
    const fallback = createCanvas(900, 500);
    return fallback.toBuffer('image/png');
  }

  const width = bgImg.width;   // 1152
  const height = bgImg.height; // 864
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bgImg, 0, 0, width, height);

  // 1. Header Banner (X: 115..1035, Y: 129..227)
  const headY = 129;
  const headH = 98;
  drawContainedLogo(ctx, teamLogo, 178, headY + headH / 2, 58, opts.teamCode || 'IPL');

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 34px Roboto, sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = 'rgba(250, 204, 21, 0.78)';
  ctx.shadowBlur = 14;
  ctx.fillText('CRICVERSE SCOUTING & STATS', width / 2, headY + 34);
  ctx.shadowBlur = 0;

  ctx.font = 'bold 16px Roboto, sans-serif';
  ctx.fillStyle = '#facc15';
  const originTag = p.isOverseas ? p.country.toUpperCase() : 'INDIA';
  ctx.fillText(`${formatPlayerRoleTag(p).toUpperCase()}  •  ${originTag}  •  ${p.battingHand}`, width / 2, headY + 70);

  const badgeW = 148;
  const badgeH = 40;
  const badgeX = 874;
  const badgeY = headY + (headH - badgeH) / 2;
  ctx.fillStyle = 'rgba(234, 179, 8, 0.28)';
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.88)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 19px Roboto, sans-serif';
  ctx.fillText(`OVR ${p.overallRating}/100`, badgeX + badgeW / 2, badgeY + badgeH / 2);
  ctx.restore();

  // 2. Left Stats Glass Panel (121, 278, 551, 471)
  ctx.save();
  ctx.fillStyle = 'rgba(7, 11, 20, 0.65)';
  roundRect(ctx, 121, 278, 551, 471, 10);
  ctx.fill();

  ctx.strokeStyle = 'rgba(250, 204, 21, 0.30)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(396, 302);
  ctx.lineTo(396, 730);
  ctx.stroke();

  const ss = opts.seasonStats;
  const sr = ss && ss.ballsFaced > 0 ? ((ss.runs / ss.ballsFaced) * 100).toFixed(1) : '—';
  const econ = ss && ss.ballsBowled > 0 ? (ss.runsConceded / (ss.ballsBowled / 6)).toFixed(2) : '—';

  const col1Rows = [
    { label: 'BATTING OVR', val: String(p.battingOvr), gold: true },
    { label: 'VS PACE', val: String(p.batVsPace), gold: false },
    { label: 'VS SPIN', val: String(p.batVsSpin), gold: false },
    { label: 'POWER', val: String(p.batPower), gold: false },
    { label: 'TIMING', val: String(p.batTiming), gold: false },
    { label: 'FIELDING', val: String(p.fieldingOvr), gold: false },
    { label: 'KEEPING', val: String(p.keepingOvr), gold: false },
  ];

  const col2Rows = [
    { label: 'BOWLING OVR', val: String(p.bowlingOvr), gold: true },
    {
      label: p.bowlingCategory === 'SPIN' ? 'SPIN TURN' : 'PACE SPEED',
      val: String(p.bowlingCategory === 'SPIN' ? p.spinTurn : p.paceSpeed),
      gold: false,
    },
    {
      label: p.bowlingCategory === 'SPIN' ? 'SPIN CTRL' : 'SWING / DEATH',
      val: p.bowlingCategory === 'SPIN' ? String(p.spinControl) : `${p.paceSwing}/${p.paceDeath}`,
      gold: false,
    },
    { label: 'TEMPERAMENT', val: String(p.temperament), gold: false },
    { label: 'IPL RUNS (SR)', val: ss ? `${ss.runs} (${sr})` : '0 (—)', gold: false },
    { label: 'IPL WKTS (EC)', val: ss ? `${ss.wickets} (${econ})` : '0 (—)', gold: false },
    { label: 'BASE / PRICE', val: formatLakhs(opts.priceLakhs ?? p.basePriceLakhs), gold: true },
  ];

  const startY = 330;
  const rowH = 61;
  const drawCol = (rows: typeof col1Rows, lx: number, vx: number, lineW: number) => {
    for (let i = 0; i < rows.length; i++) {
      const y = startY + i * rowH;
      const r = rows[i];
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = 'bold 17px Roboto, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(r.label, lx, y);

      ctx.textAlign = 'right';
      ctx.font = r.gold ? 'bold 24px Roboto, sans-serif' : 'bold 22px Roboto, sans-serif';
      ctx.fillStyle = r.gold ? '#fef08a' : '#ffffff';
      ctx.fillText(r.val, vx, y);

      ctx.strokeStyle = r.gold ? 'rgba(250, 204, 21, 0.28)' : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(lx, y + 25);
      ctx.lineTo(lx + lineW, y + 25);
      ctx.stroke();
    }
  };
  drawCol(col1Rows, 134, 382, 248);
  drawCol(col2Rows, 410, 658, 248);
  ctx.restore();

  // 3. Right Profile Panel (center 876, ring (876, 418.5), radius 92)
  const cx = 876;
  const cy = 418.5;
  drawCircularPortrait(ctx, portrait, cx, cy, 92, p.name, '#facc15');
  if (opts.formTier) {
    drawFormArrowBadge(ctx, cx + 76, cy + 68, 22, opts.formTier);
  }

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cleanName = cleanCanvasText(p.name).toUpperCase();
  ctx.font = cleanName.length > 14 ? 'bold 22px Roboto, sans-serif' : 'bold 27px Roboto, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.95)';
  ctx.shadowBlur = 10;
  ctx.fillText(truncateText(ctx, cleanName, 282), cx, 562);
  ctx.shadowBlur = 0;

  ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(cx - 105, 592);
  ctx.lineTo(cx + 105, 592);
  ctx.stroke();

  const teamLabel = opts.teamName ? cleanCanvasText(opts.teamName).toUpperCase() : 'AUCTION POOL';
  ctx.fillStyle = 'rgba(234, 179, 8, 0.24)';
  roundRect(ctx, cx - 128, 608, 256, 44, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.font = 'bold 16px Roboto, sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.fillText(truncateText(ctx, teamLabel, 234), cx, 630);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  roundRect(ctx, cx - 128, 668, 256, 52, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.font = 'bold 15px Roboto, sans-serif';
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText('OVERALL RATING', cx - 44, 694);
  ctx.font = 'bold 28px Roboto, sans-serif';
  ctx.fillStyle = '#facc15';
  ctx.fillText(String(p.overallRating), cx + 76, 694);
  ctx.restore();

  return canvas.toBuffer('image/png');
}

export interface CapLeaderboardEntry {
  rank: number;
  playerName: string;
  teamCode: string;
  valueLabel: string;
}

export async function renderCapsLeaderboardCard(
  seasonName: string,
  title: string,
  badgeText: string,
  entries: CapLeaderboardEntry[]
): Promise<Buffer | null> {
  const bgImg = await loadThemeBackgroundImage('CROWN');
  if (!bgImg) return null;

  const canvas = createCanvas(bgImg.width, bgImg.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bgImg, 0, 0, bgImg.width, bgImg.height);

  const headX = 102;
  const headY = 112;
  const headW = 820;
  const headH = 90;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 29px Roboto, sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = 'rgba(250, 204, 21, 0.72)';
  ctx.shadowBlur = 12;
  ctx.fillText(title.toUpperCase(), bgImg.width / 2, headY + 34);
  ctx.shadowBlur = 0;
  ctx.font = 'bold 14px Roboto, sans-serif';
  ctx.fillStyle = '#facc15';
  ctx.fillText(`${seasonName.toUpperCase()}  •  OFFICIAL SEASON LEADERS`, bgImg.width / 2, headY + 65);

  const badgeW = 132;
  const badgeH = 32;
  const badgeX = headX + headW - badgeW - 20;
  const badgeY = headY + (headH - badgeH) / 2;
  ctx.fillStyle = 'rgba(234, 179, 8, 0.25)';
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
  ctx.stroke();
  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 12px Roboto, sans-serif';
  ctx.fillText(badgeText.toUpperCase(), badgeX + badgeW / 2, badgeY + badgeH / 2);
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

  const headerY = boxY + 12;
  const headerH = 40;
  ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
  roundRect(ctx, boxX + 16, headerY, boxW - 32, headerH, 6);
  ctx.fill();

  const colRank = boxX + 50;
  const colAv = boxX + 98;
  const colName = boxX + 132;
  const colTeam = boxX + 565;
  const colVal = boxX + 732;

  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 14px Roboto, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('POS', colRank, headerY + headerH / 2);
  ctx.textAlign = 'left';
  ctx.fillText('CRICKETER', colName, headerY + headerH / 2);
  ctx.textAlign = 'center';
  ctx.fillText('TEAM', colTeam, headerY + headerH / 2);
  ctx.fillText('STAT', colVal, headerY + headerH / 2);

  const shown = entries.slice(0, 8);
  const rowStartY = headerY + headerH + 6;
  const rowH = Math.floor((boxH - (rowStartY - boxY) - 10) / Math.max(1, shown.length));

  const [portraits, logos] = await Promise.all([
    Promise.all(shown.map((e) => loadPlayerPortraitImage(e.playerName))),
    Promise.all(shown.map((e) => loadTeamLogoImage(e.teamCode))),
  ]);

  shown.forEach((e, i) => {
    const cy = rowStartY + i * rowH + rowH / 2;
    if (i % 2 === 1) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      roundRect(ctx, boxX + 16, rowStartY + i * rowH, boxW - 32, rowH, 5);
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 20px Roboto, sans-serif';
    ctx.fillStyle = i === 0 ? '#facc15' : i === 1 ? '#f1f5f9' : i === 2 ? '#fb923c' : '#cbd5e1';
    ctx.fillText(String(e.rank), colRank, cy);

    drawCircularPortrait(ctx, portraits[i], colAv, cy, Math.min(18, rowH / 2 - 4), e.playerName);

    ctx.textAlign = 'left';
    ctx.font = 'bold 18px Roboto, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(truncateText(ctx, cleanCanvasText(e.playerName), 380), colName, cy);

    drawContainedLogo(ctx, logos[i], colTeam, cy, 24, e.teamCode);

    const pillW = 128;
    const pillH = Math.min(30, rowH - 6);
    ctx.fillStyle = 'rgba(234, 179, 8, 0.25)';
    roundRect(ctx, colVal - pillW / 2, cy - pillH / 2, pillW, pillH, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 15px Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(e.valueLabel, colVal, cy);
  });

  const cropped = createCanvas(976, 724);
  cropped.getContext('2d').drawImage(canvas, 24, 20, 976, 724, 0, 0, 976, 724);
  return cropped.toBuffer('image/png');
}
