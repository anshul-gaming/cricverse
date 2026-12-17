import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { CricketPlayer } from '../../generated/prisma/client/client.js';
import { formatLakhs, formatNrr, formatPlayerRoleTag } from '../utils/formatters.js';
import { getThemeBackgroundPath, loadTeamLogoImage } from '../utils/teamAssets.js';
import { loadPlayerPortraitImage } from '../services/playerImageService.js';
import {
  cleanCanvasText,
  drawCircularPortrait,
  drawContainedLogo,
  ensureRendererFonts,
  roundRect,
  truncateText,
} from './canvasHelpers.js';

ensureRendererFonts();

export interface TeamInfoRenderData {
  code: string;
  name: string;
  motto: string;
  titlesCount: number;
  homeVenue: string;
  venueCapacity: number;
  pitchLabel: string;
  colorHex: string;
  logoUrl?: string | null;
  managerTag: string;
  captainName: string;
  viceCaptainName: string;
  keeperName: string;
  squadCount: number;
  maxSquadSize: number;
  overseasCount: number;
  maxOverseasSquad: number;
  purseLeftLakhs: number;
  totalPurseLakhs: number;
  played: number;
  won: number;
  lost: number;
  points: number;
  nrr: number;
  topStars: Array<{ player: CricketPlayer; priceLakhs: number }>;
}

/**
 * Renders a LeagueMaster-style Team Info & Star Showcase Card (1024x764 cropped to 976x724)
 * featuring official team logo, franchise details, purse, record, and top stars with real portraits.
 */
export async function renderTeamInfoCard(data: TeamInfoRenderData): Promise<Buffer | null> {
  const bgPath = getThemeBackgroundPath('CROWN');
  if (!bgPath) return null;

  const [bgImg, teamLogo, starPhotos] = await Promise.all([
    loadImage(bgPath),
    loadTeamLogoImage(data.code, data.logoUrl),
    Promise.all(data.topStars.slice(0, 4).map((s) => loadPlayerPortraitImage(s.player.name))),
  ]);

  const canvas = createCanvas(bgImg.width, bgImg.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bgImg, 0, 0, bgImg.width, bgImg.height);

  // Header Box (X: 102, Y: 112, W: 820, H: 90)
  const headX = 102;
  const headY = 112;
  const headW = 820;
  const headH = 90;

  drawContainedLogo(ctx, teamLogo, headX + 54, headY + headH / 2, 62, data.code);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 28px Roboto, sans-serif';
  ctx.fillStyle = '#fef08a';
  ctx.shadowColor = 'rgba(250, 204, 21, 0.7)';
  ctx.shadowBlur = 10;
  ctx.fillText(truncateText(ctx, cleanCanvasText(data.name).toUpperCase(), 510), headX + 102, headY + 32);
  ctx.shadowBlur = 0;

  ctx.font = 'bold 14px Roboto, sans-serif';
  ctx.fillStyle = '#facc15';
  const titlesTag = data.titlesCount > 0 ? `🏆 ${data.titlesCount}x IPL CHAMPIONS  •  ` : '';
  ctx.fillText(`${titlesTag}"${data.motto.toUpperCase()}"`, headX + 102, headY + 64);

  const badgeW = 132;
  const badgeH = 34;
  const badgeX = headX + headW - badgeW - 18;
  const badgeY = headY + (headH - badgeH) / 2;
  ctx.fillStyle = 'rgba(234, 179, 8, 0.25)';
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
  ctx.stroke();
  ctx.fillStyle = '#fef08a';
  ctx.textAlign = 'center';
  ctx.font = 'bold 15px Roboto, sans-serif';
  ctx.fillText(`${data.code} FRANCHISE`, badgeX + badgeW / 2, badgeY + badgeH / 2);
  ctx.restore();

  // Main Panel (X: 102, Y: 238, W: 820, H: 428)
  const boxX = 102;
  const boxY = 238;
  const boxW = 820;
  const boxH = 428;

  ctx.save();
  ctx.fillStyle = 'rgba(7, 11, 20, 0.76)';
  roundRect(ctx, boxX + 6, boxY + 6, boxW - 12, boxH - 12, 10);
  ctx.fill();
  ctx.restore();

  // Top Half: Left Franchise Info + Right Season & Purse Metrics
  const infoW = 420;
  const metricW = 356;
  const leftX = boxX + 18;
  const rightX = boxX + boxW - metricW - 18;
  const topY = boxY + 18;
  const cardH = 186;

  // Left card: Stadium, Manager, Captaincy
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  roundRect(ctx, leftX, topY, infoW, cardH, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.35)';
  ctx.stroke();

  const leftRows = [
    ['MANAGER', cleanCanvasText(data.managerTag)],
    ['CAPTAIN / VC', `${cleanCanvasText(data.captainName)} / ${cleanCanvasText(data.viceCaptainName)}`],
    ['WICKETKEEPER', cleanCanvasText(data.keeperName)],
    ['HOME STADIUM', cleanCanvasText(data.homeVenue)],
    ['PITCH & CAP.', `${cleanCanvasText(data.pitchLabel)} (${data.venueCapacity.toLocaleString()})`],
  ];

  leftRows.forEach(([k, v], i) => {
    const ry = topY + 24 + i * 33;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 12px Roboto, sans-serif';
    ctx.fillText(k, leftX + 14, ry);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13.5px Roboto, sans-serif';
    ctx.fillText(truncateText(ctx, v, 250), leftX + infoW - 14, ry);
  });

  // Right card: Purse, Squad & Season Record
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  roundRect(ctx, rightX, topY, metricW, cardH, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.stroke();

  const rightRows = [
    ['PURSE LEFT', `${formatLakhs(data.purseLeftLakhs)} / ${formatLakhs(data.totalPurseLakhs)}`],
    ['SQUAD DEPTH', `${data.squadCount}/${data.maxSquadSize} Players`],
    ['OVERSEAS SLOTS', `${data.overseasCount}/${data.maxOverseasSquad} Overseas`],
    ['IPL RECORD', `${data.played}P  ${data.won}W - ${data.lost}L (${data.points} Pts)`],
    ['NET RUN RATE', formatNrr(data.nrr)],
  ];

  rightRows.forEach(([k, v], i) => {
    const ry = topY + 24 + i * 33;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 12px Roboto, sans-serif';
    ctx.fillText(k, rightX + 14, ry);

    ctx.textAlign = 'right';
    ctx.fillStyle = i === 0 ? '#facc15' : '#ffffff';
    ctx.font = 'bold 14px Roboto, sans-serif';
    ctx.fillText(truncateText(ctx, v, 210), rightX + metricW - 14, ry);
  });

  // Bottom Half: Key Star Players Row (up to 4 cards with portraits)
  const starsY = topY + cardH + 16;
  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 14px Roboto, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('FRANCHISE MARQUEE STARS & VALUATIONS', leftX, starsY + 10);

  const stars = data.topStars.slice(0, 4);
  const starCardW = 188;
  const starCardH = 166;
  const starGap = 12;

  stars.forEach((s, i) => {
    const sx = leftX + i * (starCardW + starGap);
    const sy = starsY + 24;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    roundRect(ctx, sx, sy, starCardW, starCardH, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
    ctx.stroke();

    drawCircularPortrait(ctx, starPhotos[i] || null, sx + starCardW / 2, sy + 52, 34, s.player.name);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13.5px Roboto, sans-serif';
    ctx.fillText(truncateText(ctx, cleanCanvasText(s.player.name), starCardW - 16), sx + starCardW / 2, sy + 104);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 11px Roboto, sans-serif';
    ctx.fillText(formatPlayerRoleTag(s.player).toUpperCase(), sx + starCardW / 2, sy + 123);

    ctx.fillStyle = '#facc15';
    ctx.font = 'bold 13px Roboto, sans-serif';
    ctx.fillText(`OVR ${s.player.overallRating}  •  ${formatLakhs(s.priceLakhs)}`, sx + starCardW / 2, sy + 145);
  });

  const cropped = createCanvas(976, 724);
  cropped.getContext('2d').drawImage(canvas, 24, 20, 976, 724, 0, 0, 976, 724);
  return cropped.toBuffer('image/png');
}
