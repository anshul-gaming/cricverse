import { createCanvas } from '@napi-rs/canvas';
import { clampFormTier, FORM_TIER_META } from '../services/formService.js';
import { loadPlayerPortraitImage } from '../services/playerImageService.js';
import { loadTeamLogoImage, loadThemeBackgroundImage } from '../utils/teamAssets.js';
import { cleanCanvasText, drawCircularPortrait, drawContainedLogo, ensureRendererFonts, roundRect, truncateText, } from './canvasHelpers.js';
ensureRendererFonts();
/**
 * Draws an eFootball-style 5-Tier Form Arrow Badge directly onto any Canvas card:
 * 5 (↑ #00E59B) • 4 (↗ #65E617) • 3 (→ #FACC15) • 2 (↘ #F97316) • 1 (↓ #EF4444)
 */
export function drawFormArrowBadge(ctx, cx, cy, radius, rawTier) {
    const tier = clampFormTier(rawTier);
    const meta = FORM_TIER_META[tier];
    const r = Math.max(8, radius);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7, 11, 20, 0.92)';
    ctx.fill();
    ctx.strokeStyle = `${meta.colorHex}CC`;
    ctx.lineWidth = Math.max(1.2, r * 0.14);
    ctx.stroke();
    ctx.translate(cx, cy);
    ctx.rotate((meta.angleDeg * Math.PI) / 180);
    // Thick blocky arrow silhouette (points +X before rotation)
    const s = r * 0.68;
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s * 0.08, -s * 0.85);
    ctx.lineTo(-s * 0.08, -s * 0.36);
    ctx.lineTo(-s * 0.92, -s * 0.36);
    ctx.lineTo(-s * 0.92, s * 0.36);
    ctx.lineTo(-s * 0.08, s * 0.36);
    ctx.lineTo(-s * 0.08, s * 0.85);
    ctx.closePath();
    ctx.fillStyle = meta.colorHex;
    ctx.fill();
    ctx.strokeStyle = '#090d16';
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.stroke();
    ctx.restore();
}
export async function renderPlayerFormTrendCard(opts) {
    const width = 860;
    const height = 470;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const [portrait, logo] = await Promise.all([
        loadPlayerPortraitImage(opts.playerName),
        opts.teamCode ? loadTeamLogoImage(opts.teamCode, opts.teamLogoUrl) : Promise.resolve(null),
    ]);
    const meta = FORM_TIER_META[clampFormTier(opts.formTier)];
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#090e1a');
    bg.addColorStop(0.55, '#111c34');
    bg.addColorStop(1, '#070b14');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.32)';
    ctx.lineWidth = 2;
    roundRect(ctx, 10, 10, width - 20, height - 20, 14);
    ctx.stroke();
    // Header
    drawCircularPortrait(ctx, portrait, 74, 72, 38, cleanCanvasText(opts.playerName), meta.colorHex);
    if (logo) {
        drawContainedLogo(ctx, logo, 132, 92, 24, opts.teamCode || 'IPL');
    }
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 28px Roboto, sans-serif';
    ctx.fillText(truncateText(ctx, cleanCanvasText(opts.playerName).toUpperCase(), 380), 160, 56);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 14px Roboto, sans-serif';
    const effOvr = Math.max(45, Math.min(99, opts.baseOvr + meta.ovrDelta));
    const deltaStr = meta.ovrDelta > 0 ? `+${meta.ovrDelta}` : String(meta.ovrDelta);
    ctx.fillText(`${cleanCanvasText(opts.teamName || 'FREE AGENT').toUpperCase()}  •  BASE ${opts.baseOvr} → EFF ${effOvr} (${deltaStr})  •  FATIGUE ${opts.fatigueLoad}%`, 160, 88);
    // Top-right Form Arrow & Avg Rating pill
    const avgNum = opts.recentMatches.length > 0
        ? opts.recentMatches.reduce((s, m) => s + m.rating, 0) / opts.recentMatches.length
        : 6.5;
    const badgeW = 195;
    const badgeH = 58;
    const badgeX = width - badgeW - 30;
    const badgeY = 40;
    roundRect(ctx, badgeX, badgeY, badgeW, badgeH, 10);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fill();
    ctx.strokeStyle = meta.colorHex;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    drawFormArrowBadge(ctx, badgeX + 32, badgeY + badgeH / 2, 18, opts.formTier);
    ctx.textAlign = 'left';
    ctx.fillStyle = meta.colorHex;
    ctx.font = 'bold 15px Roboto, sans-serif';
    ctx.fillText(meta.label.toUpperCase(), badgeX + 60, badgeY + 20);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 18px Roboto, sans-serif';
    ctx.fillText(`AVG ${avgNum.toFixed(1)}/10`, badgeX + 60, badgeY + 42);
    ctx.restore();
    // Scale Bar on far right
    const barX = width - 46;
    const barTopY = 148;
    const barBottomY = 365;
    const scaleColors = ['#00E59B', '#65E617', '#FACC15', '#F97316', '#EF4444'];
    const segH = (barBottomY - barTopY) / scaleColors.length;
    scaleColors.forEach((c, idx) => {
        ctx.fillStyle = c;
        ctx.fillRect(barX, barTopY + idx * segH, 14, segH);
    });
    // 5-Match Trend Line Graph
    const matches = opts.recentMatches.slice(-5);
    const graphLeft = 65;
    const graphRight = barX - 42;
    const graphMidY = 278;
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    [165, 225, 285, 345].forEach((gy) => {
        ctx.beginPath();
        ctx.moveTo(graphLeft, gy);
        ctx.lineTo(graphRight, gy);
        ctx.stroke();
    });
    ctx.restore();
    if (matches.length > 0) {
        const pts = matches.map((m, idx) => {
            const x = matches.length === 1
                ? (graphLeft + graphRight) / 2
                : graphLeft + 55 + idx * ((graphRight - graphLeft - 110) / (matches.length - 1));
            const norm = (Math.max(4.0, Math.min(10.0, m.rating)) - 4.0) / 6.0;
            const y = graphMidY + 72 - norm * 165;
            return { x, y, m };
        });
        ctx.save();
        ctx.strokeStyle = '#ca8a04';
        ctx.lineWidth = 3.5;
        ctx.shadowColor = 'rgba(202, 138, 4, 0.45)';
        ctx.shadowBlur = 7;
        ctx.beginPath();
        ctx.moveTo(graphLeft, pts[0].y);
        for (const pt of pts)
            ctx.lineTo(pt.x, pt.y);
        ctx.lineTo(graphRight, pts[pts.length - 1].y);
        ctx.stroke();
        ctx.restore();
        for (const pt of pts) {
            const nodeW = 72;
            const nodeH = 36;
            const nx = pt.x - nodeW / 2;
            const ny = pt.y - nodeH / 2;
            const mMeta = FORM_TIER_META[clampFormTier(pt.m.tier)];
            const nodeColor = pt.m.rating >= 8.5
                ? '#00E59B'
                : pt.m.rating >= 7.3
                    ? '#65E617'
                    : pt.m.rating >= 6.0
                        ? '#ca8a04'
                        : pt.m.rating >= 5.0
                            ? '#F97316'
                            : '#EF4444';
            ctx.save();
            roundRect(ctx, nx, ny, nodeW, nodeH, 6);
            ctx.fillStyle = nodeColor;
            ctx.fill();
            ctx.fillStyle = '#090d16';
            ctx.font = 'bold 19px Roboto, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(pt.m.rating.toFixed(1), pt.x, ny + nodeH / 2);
            ctx.fillStyle = mMeta.colorHex;
            ctx.font = 'bold 12px Roboto, sans-serif';
            ctx.fillText(`M#${pt.m.matchNo}`, pt.x, ny - 12);
            ctx.fillStyle = '#cbd5e1';
            ctx.font = 'bold 12px Roboto, sans-serif';
            ctx.fillText(truncateText(ctx, cleanCanvasText(pt.m.summary), 95), pt.x, ny + nodeH + 15);
            ctx.restore();
        }
    }
    else {
        ctx.save();
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 20px Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('No matches recorded yet this season — Form starts at Steady (→)', (graphLeft + graphRight) / 2, graphMidY);
        ctx.restore();
    }
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 12px Roboto, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('CRICVERSE LIVE FORM & WORKLOAD TRACKER  •  5-TIER MATCHDAY RATING ENGINE', 30, height - 24);
    return canvas.toBuffer('image/png');
}
export async function renderSeasonFormBoardCard(seasonName, hot, cold) {
    const bgImg = await loadThemeBackgroundImage('CROWN');
    if (!bgImg)
        return null;
    const width = bgImg.width;
    const height = bgImg.height;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bgImg, 0, 0, width, height);
    const headY = 112;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 29px Roboto, sans-serif';
    ctx.fillStyle = '#fef08a';
    ctx.fillText('CRICVERSE PLAYER FORM TRACKER', width / 2, headY + 33);
    ctx.font = 'bold 14px Roboto, sans-serif';
    ctx.fillStyle = '#facc15';
    ctx.fillText(`${cleanCanvasText(seasonName).toUpperCase()}  •  HOT STREAKS & SLUMP WATCH`, width / 2, headY + 66);
    ctx.restore();
    const boxX = 102;
    const boxY = 238;
    const boxW = 820;
    const boxH = 428;
    ctx.fillStyle = 'rgba(7, 11, 20, 0.76)';
    roundRect(ctx, boxX + 6, boxY + 6, boxW - 12, boxH - 12, 10);
    ctx.fill();
    const uniqueCodes = Array.from(new Set([...hot, ...cold].map((r) => r.teamCode)));
    const logos = new Map();
    await Promise.all(uniqueCodes.map(async (c) => {
        const sample = [...hot, ...cold].find((r) => r.teamCode === c);
        logos.set(c, await loadTeamLogoImage(c, sample?.teamLogoUrl));
    }));
    const colW = 384;
    const col1X = boxX + 16;
    const col2X = boxX + boxW - colW - 16;
    const drawCol = (items, title, sx, accent) => {
        roundRect(ctx, sx, boxY + 14, colW, 32, 6);
        ctx.fillStyle = `${accent}26`;
        ctx.fill();
        ctx.strokeStyle = `${accent}AA`;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.font = 'bold 13px Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, sx + colW / 2, boxY + 30);
        const rows = items.slice(0, 6);
        const startY = boxY + 56;
        const rowH = 58;
        rows.forEach((item, idx) => {
            const ry = startY + idx * rowH;
            const cy = ry + rowH / 2 - 2;
            const meta = FORM_TIER_META[clampFormTier(item.formTier)];
            roundRect(ctx, sx, ry + 2, colW, rowH - 6, 7);
            ctx.fillStyle = idx % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.55)';
            ctx.fill();
            drawFormArrowBadge(ctx, sx + 22, cy, 13, item.formTier);
            drawContainedLogo(ctx, logos.get(item.teamCode) || null, sx + 52, cy, 22, item.teamCode);
            ctx.textAlign = 'left';
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 14px Roboto, sans-serif';
            ctx.fillText(truncateText(ctx, cleanCanvasText(item.playerName), 185), sx + 74, cy - 8);
            ctx.fillStyle = '#94a3b8';
            ctx.font = 'bold 11px Roboto, sans-serif';
            ctx.fillText(`${item.teamCode} • OVR ${item.baseOvr} • ${cleanCanvasText(item.lastSummary)}`, sx + 74, cy + 10);
            ctx.textAlign = 'right';
            ctx.fillStyle = meta.colorHex;
            ctx.font = 'bold 14px Roboto, sans-serif';
            const deltaStr = meta.ovrDelta > 0 ? `+${meta.ovrDelta}` : String(meta.ovrDelta);
            ctx.fillText(`${deltaStr} OVR`, sx + colW - 12, cy - 7);
            ctx.fillStyle = '#cbd5e1';
            ctx.font = 'bold 11px Roboto, sans-serif';
            ctx.fillText(`Score ${item.formScore >= 0 ? '+' : ''}${item.formScore.toFixed(1)}`, sx + colW - 12, cy + 10);
        });
    };
    drawCol(hot, 'TOP IN-FORM PLAYERS', col1X, '#00E59B');
    drawCol(cold, 'SLUMP & COLD WATCH', col2X, '#EF4444');
    const cropped = createCanvas(976, 724);
    const cCtx = cropped.getContext('2d');
    cCtx.drawImage(canvas, 24, 20, 976, 724, 0, 0, 976, 724);
    return cropped.toBuffer('image/png');
}
