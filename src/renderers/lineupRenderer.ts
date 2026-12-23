import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { loadPlayerPortraitsBatched } from '../services/playerImageService.js';
import { loadTeamLogoImage } from '../utils/teamAssets.js';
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

export interface LineupCardPlayerInput {
  name: string;
  primaryRole: string;
  allRounderType?: string | null;
  bowlingCategory?: string | null;
  overallRating: number;
  battingOvr: number;
  bowlingOvr: number;
  isOverseas: boolean;
  formTier?: number | null;
  isCaptain?: boolean;
  isViceCaptain?: boolean;
  isWicketkeeper?: boolean;
}

export function mapPlayersToLineupCard(
  players: Array<{
    id: string;
    name: string;
    primaryRole: string;
    allRounderType?: string | null;
    bowlingCategory?: string | null;
    overallRating: number;
    battingOvr: number;
    bowlingOvr: number;
    isOverseas: boolean;
  }>,
  leaders: {
    captainId?: string | null;
    viceCaptainId?: string | null;
    keeperId?: string | null;
    formTierByPlayerId?: Map<string, number>;
  }
): LineupCardPlayerInput[] {
  return players.map((p) => ({
    name: p.name,
    primaryRole: p.primaryRole,
    allRounderType: p.allRounderType,
    bowlingCategory: p.bowlingCategory,
    overallRating: p.overallRating,
    battingOvr: p.battingOvr,
    bowlingOvr: p.bowlingOvr,
    isOverseas: p.isOverseas,
    formTier: leaders.formTierByPlayerId?.get(p.id) ?? 3,
    isCaptain: Boolean(leaders.captainId && p.id === leaders.captainId),
    isViceCaptain: Boolean(leaders.viceCaptainId && p.id === leaders.viceCaptainId),
    isWicketkeeper: Boolean(leaders.keeperId && p.id === leaders.keeperId),
  }));
}

export interface LineupShowcaseRenderInput {
  code: string;
  name: string;
  colorHex: string;
  logoUrl?: string | null;
  subtitle?: string;
  badgeText?: string;
  xi: LineupCardPlayerInput[];
  subs?: LineupCardPlayerInput[];
}

function shortRoleBadge(p: LineupCardPlayerInput): string {
  if (p.primaryRole === 'WICKETKEEPER' || p.isWicketkeeper) return 'WK-BAT';
  if (p.primaryRole === 'ALL_ROUNDER') {
    return p.allRounderType === 'SPIN_ALL_ROUNDER' ? 'SPIN AR' : 'PACE AR';
  }
  if (p.primaryRole === 'BOWLER') {
    return p.bowlingCategory === 'SPIN' ? 'SPIN BWL' : 'FAST BWL';
  }
  return 'BATTER';
}

function drawPill(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  text: string,
  bgColor: string,
  textColor: string,
  borderColor?: string
): number {
  ctx.font = 'bold 11px Roboto, sans-serif';
  const w = Math.ceil(ctx.measureText(text).width) + 14;
  const h = 20;
  roundRect(ctx, x, y, w, h, 5);
  ctx.fillStyle = bgColor;
  ctx.fill();
  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2);
  return w;
}

/**
 * Renders a TV-broadcast style Playing XI & Impact Bench graphic (1280x880)
 * featuring real circular portraits for every player in the starting XI & subs.
 */
export async function renderTeamLineupShowcaseCard(
  input: LineupShowcaseRenderInput
): Promise<Buffer> {
  const xi = input.xi.slice(0, 11);
  const subs = (input.subs || []).slice(0, 5);
  const allNames = [...xi.map((p) => p.name), ...subs.map((p) => p.name)];

  const [teamLogo, portraits] = await Promise.all([
    loadTeamLogoImage(input.code, input.logoUrl),
    loadPlayerPortraitsBatched(allNames, 6),
  ]);

  const W = 1280;
  const hasSubs = subs.length > 0;
  const H = hasSubs ? 880 : 750;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Deep stadium night canvas + team glow backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#070b14');
  bgGrad.addColorStop(0.55, '#0b1220');
  bgGrad.addColorStop(1, '#060a12');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  const accentHex = input.colorHex || '#38BDF8';
  const glowLeft = ctx.createRadialGradient(180, 90, 20, 180, 90, 520);
  glowLeft.addColorStop(0, `${accentHex}55`);
  glowLeft.addColorStop(1, 'rgba(7, 11, 20, 0)');
  ctx.fillStyle = glowLeft;
  ctx.fillRect(0, 0, W, H);

  const glowRight = ctx.createRadialGradient(W - 160, H - 140, 20, W - 160, H - 140, 500);
  glowRight.addColorStop(0, 'rgba(250, 204, 21, 0.14)');
  glowRight.addColorStop(1, 'rgba(7, 11, 20, 0)');
  ctx.fillStyle = glowRight;
  ctx.fillRect(0, 0, W, H);

  // Subtle gold frame
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.28)';
  ctx.lineWidth = 2;
  roundRect(ctx, 14, 14, W - 28, H - 28, 16);
  ctx.stroke();

  // Header panel
  const headX = 28;
  const headY = 26;
  const headW = W - 56;
  const headH = 92;
  roundRect(ctx, headX, headY, headW, headH, 12);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
  ctx.fill();
  ctx.strokeStyle = `${accentHex}AA`;
  ctx.lineWidth = 2;
  ctx.stroke();

  drawContainedLogo(ctx, teamLogo, headX + 54, headY + headH / 2, 68, input.code);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fef08a';
  ctx.font = 'bold 31px Roboto, sans-serif';
  ctx.fillText(
    truncateText(ctx, `${cleanCanvasText(input.name).toUpperCase()}  -  PLAYING XI`, 720),
    headX + 106,
    headY + 34
  );

  const avgOvr =
    xi.length > 0 ? Math.round(xi.reduce((s, p) => s + p.overallRating, 0) / xi.length) : 0;
  const osCount = xi.filter((p) => p.isOverseas).length;
  const subText = cleanCanvasText(
    input.subtitle || `OFFICIAL MATCHDAY LINEUP  •  AVG OVR ${avgOvr}  •  OVERSEAS ${osCount}/4`
  ).toUpperCase();
  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 14px Roboto, sans-serif';
  ctx.fillText(truncateText(ctx, subText, 760), headX + 106, headY + 67);
  ctx.restore();

  // Right status pill
  const tagText = cleanCanvasText(input.badgeText || `${input.code} PLAYING XI`).toUpperCase();
  ctx.font = 'bold 14px Roboto, sans-serif';
  const pillW = Math.max(150, Math.ceil(ctx.measureText(tagText).width) + 34);
  const pillX = headX + headW - pillW - 18;
  const pillY = headY + (headH - 38) / 2;
  roundRect(ctx, pillX, pillY, pillW, 38, 8);
  ctx.fillStyle = accentHex;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tagText, pillX + pillW / 2, pillY + 19);

  // Playing XI Cards Grid: Rows of 4, 4, 3 centered
  const rowCounts = [4, 4, 3];
  const cardW = 286;
  const cardH = 186;
  const gapY = 14;
  const startY = 136;

  let playerIdx = 0;
  for (let r = 0; r < rowCounts.length; r++) {
    const countInRow = Math.min(rowCounts[r], Math.max(0, xi.length - playerIdx));
    if (countInRow <= 0) break;
    const gapX = r === 2 ? 24 : 20;
    const rowWidth = countInRow * cardW + (countInRow - 1) * gapX;
    const startX = Math.round((W - rowWidth) / 2);
    const cardY = startY + r * (cardH + gapY);

    for (let c = 0; c < countInRow; c++) {
      const p = xi[playerIdx];
      const img = portraits[playerIdx] || null;
      const orderNum = playerIdx + 1;
      playerIdx++;

      const cardX = startX + c * (cardW + gapX);
      const isLeader = Boolean(p.isCaptain || p.isWicketkeeper);

      roundRect(ctx, cardX, cardY, cardW, cardH, 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.fill();
      ctx.strokeStyle = p.isCaptain
        ? 'rgba(250, 204, 21, 0.85)'
        : p.isWicketkeeper
        ? 'rgba(56, 189, 248, 0.72)'
        : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = isLeader ? 2 : 1.3;
      ctx.stroke();

      // Top team stripe inside card
      ctx.save();
      roundRect(ctx, cardX + 1, cardY + 1, cardW - 2, 5, 4);
      ctx.fillStyle = p.isCaptain ? '#facc15' : accentHex;
      ctx.fill();
      ctx.restore();

      // Top-left order pill (#1..#11) + Form Arrow badge
      const orderPillW = drawPill(
        ctx,
        cardX + 10,
        cardY + 12,
        `#${orderNum}`,
        orderNum <= 2 ? 'rgba(217, 119, 6, 0.35)' : 'rgba(30, 41, 59, 0.95)',
        orderNum <= 2 ? '#fde047' : '#e2e8f0',
        'rgba(148, 163, 184, 0.35)'
      );
      if (p.formTier) {
        drawFormArrowBadge(ctx, cardX + 24 + orderPillW, cardY + 22, 10, p.formTier);
      }

      // Top-right leader / OS pills (drawn right-to-left cleanly)
      let rxCursor = cardX + cardW - 10;
      const badgeItems: Array<{ label: string; bg: string; fg: string; border?: string }> = [];
      if (p.isOverseas) {
        badgeItems.push({ label: 'OS', bg: 'rgba(124, 58, 237, 0.38)', fg: '#ddd6fe', border: '#a78bfa' });
      }
      if (p.isWicketkeeper) {
        badgeItems.push({ label: 'WK', bg: 'rgba(2, 132, 199, 0.38)', fg: '#bae6fd', border: '#38bdf8' });
      }
      if (p.isViceCaptain) {
        badgeItems.push({ label: 'VC', bg: 'rgba(245, 158, 11, 0.28)', fg: '#fde68a', border: '#fbbf24' });
      }
      if (p.isCaptain) {
        badgeItems.push({ label: 'C', bg: 'rgba(234, 179, 8, 0.38)', fg: '#fef08a', border: '#facc15' });
      }

      ctx.font = 'bold 11px Roboto, sans-serif';
      for (const item of badgeItems) {
        const pw = Math.ceil(ctx.measureText(item.label).width) + 14;
        rxCursor -= pw;
        drawPill(ctx, rxCursor, cardY + 12, item.label, item.bg, item.fg, item.border);
        rxCursor -= 5;
      }

      // Circular player headshot
      const ring = p.isCaptain ? '#facc15' : p.isWicketkeeper ? '#38bdf8' : accentHex;
      drawCircularPortrait(
        ctx,
        img,
        cardX + cardW / 2,
        cardY + 74,
        44,
        cleanCanvasText(p.name),
        ring
      );

      // Player name
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px Roboto, sans-serif';
      ctx.fillText(
        truncateText(ctx, cleanCanvasText(p.name).toUpperCase(), cardW - 22),
        cardX + cardW / 2,
        cardY + 137
      );

      // Role & OVR strip
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 12px Roboto, sans-serif';
      const roleTxt = shortRoleBadge(p);
      ctx.fillText(`${roleTxt}  •  OVR ${p.overallRating}`, cardX + cardW / 2, cardY + 162);
    }
  }

  // Impact Substitutes Bench Strip at bottom
  if (hasSubs) {
    const stripY = 738;
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 13px Roboto, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('IMPACT PLAYER SUBSTITUTES', 38, stripY + 10);

    const subW = 228;
    const subH = 78;
    const subGap = 16;
    const totalSubW = subs.length * subW + (subs.length - 1) * subGap;
    const subStartX = Math.round((W - totalSubW) / 2);
    const subCardY = stripY + 26;

    subs.forEach((s, idx) => {
      const sx = subStartX + idx * (subW + subGap);
      const sImg = portraits[xi.length + idx] || null;

      roundRect(ctx, sx, subCardY, subW, subH, 10);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      drawCircularPortrait(
        ctx,
        sImg,
        sx + 38,
        subCardY + subH / 2,
        24,
        cleanCanvasText(s.name),
        s.isOverseas ? '#a78bfa' : '#38bdf8'
      );

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px Roboto, sans-serif';
      ctx.fillText(
        truncateText(ctx, cleanCanvasText(s.name), subW - 82),
        sx + 72,
        subCardY + 26
      );

      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 11px Roboto, sans-serif';
      const osTag = s.isOverseas ? ' • OS' : '';
      ctx.fillText(`${shortRoleBadge(s)} • OVR ${s.overallRating}${osTag}`, sx + 72, subCardY + 50);
      if (s.formTier) {
        drawFormArrowBadge(ctx, sx + subW - 22, subCardY + 24, 10, s.formTier);
      }
    });
  }

  return canvas.toBuffer('image/png');
}
