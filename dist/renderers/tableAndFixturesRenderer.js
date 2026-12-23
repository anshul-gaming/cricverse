import { createCanvas } from '@napi-rs/canvas';
import { loadTeamLogoImage, loadThemeBackgroundImage } from '../utils/teamAssets.js';
import { cleanCanvasText, drawContainedLogo, ensureRendererFonts, roundRect, truncateText, } from './canvasHelpers.js';
ensureRendererFonts();
function drawTeamFormBadges(ctx, form, centerX, cy, pillSize) {
    const arr = (form || []).slice(-5);
    const gap = 2;
    const totalSlots = Math.max(1, arr.length || 5);
    const startX = centerX - ((totalSlots * pillSize + (totalSlots - 1) * gap) / 2);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.max(8, Math.round(pillSize * 0.68))}px Roboto, sans-serif`;
    if (arr.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.fillText('-', centerX, cy);
        ctx.restore();
        return;
    }
    arr.forEach((res, idx) => {
        const x = startX + idx * (pillSize + gap);
        const y = cy - pillSize / 2;
        const isWin = res === 'W';
        const isLoss = res === 'L';
        ctx.fillStyle = isWin ? '#16a34a' : isLoss ? '#dc2626' : '#475569';
        roundRect(ctx, x, y, pillSize, pillSize, 3);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(res, x + pillSize / 2, cy);
    });
    ctx.restore();
}
export async function renderIplTableCard(seasonName, rows, grouped) {
    const bgImg = await loadThemeBackgroundImage('CROWN');
    if (!bgImg)
        return null;
    const width = bgImg.width; // 1024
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
    ctx.fillText('CRICVERSE', width / 2, headY + 33);
    ctx.shadowBlur = 0;
    ctx.font = 'bold 15px Roboto, sans-serif';
    ctx.fillStyle = '#facc15';
    const isGrouped = Boolean(grouped && grouped.group1.length > 0 && grouped.group2.length > 0);
    ctx.fillText(`${seasonName.toUpperCase()}  •  ${isGrouped ? '2-GROUP IPL POINTS TABLE' : 'OFFICIAL IPL POINTS TABLE'}`, width / 2, headY + 65);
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
    ctx.fillText(isGrouped ? 'TOP 3 / GRP' : 'STANDINGS', badgeX + badgeW / 2, badgeY + badgeH / 2);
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
    if (isGrouped && grouped) {
        const colW = 384;
        const col1X = boxX + 16;
        const col2X = boxX + boxW - colW - 16;
        const logoMap = new Map();
        await Promise.all([...grouped.group1, ...grouped.group2].map(async (r) => {
            logoMap.set(r.code, await loadTeamLogoImage(r.code, r.logoUrl));
        }));
        const drawGroupTable = (items, title, sx, accentCyan) => {
            ctx.fillStyle = accentCyan ? 'rgba(56, 189, 248, 0.18)' : 'rgba(234, 179, 8, 0.18)';
            roundRect(ctx, sx, boxY + 14, colW, 32, 6);
            ctx.fill();
            ctx.strokeStyle = accentCyan ? 'rgba(56, 189, 248, 0.7)' : 'rgba(250, 204, 21, 0.7)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.fillStyle = accentCyan ? '#38bdf8' : '#fef08a';
            ctx.font = 'bold 13px Roboto, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(title, sx + colW / 2, boxY + 30);
            const subHdrY = boxY + 52;
            const cPos = sx + 16;
            const cLogo = sx + 40;
            const cTeam = sx + 58;
            const cP = sx + 124;
            const cW = sx + 148;
            const cL = sx + 172;
            const cNrr = sx + 220;
            const cForm = sx + 292;
            const cPts = sx + 354;
            ctx.fillStyle = '#cbd5e1';
            ctx.font = 'bold 11px Roboto, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('#', cPos, subHdrY + 10);
            ctx.textAlign = 'left';
            ctx.fillText('TEAM', cTeam, subHdrY + 10);
            ctx.textAlign = 'center';
            ctx.fillText('P', cP, subHdrY + 10);
            ctx.fillText('W', cW, subHdrY + 10);
            ctx.fillText('L', cL, subHdrY + 10);
            ctx.fillText('NRR', cNrr, subHdrY + 10);
            ctx.fillText('FORM', cForm, subHdrY + 10);
            ctx.fillText('PTS', cPts, subHdrY + 10);
            const startY = boxY + 76;
            const avail = boxH - (startY - boxY) - 14;
            const shown = items.slice(0, 8);
            const rowH = Math.min(54, Math.floor(avail / Math.max(1, shown.length)));
            shown.forEach((r, idx) => {
                const ry = startY + idx * rowH;
                const cy = ry + rowH / 2;
                const qualifies = idx < 3;
                const isLeader = idx === 0;
                if (isLeader) {
                    ctx.fillStyle = 'rgba(250, 204, 21, 0.12)';
                    roundRect(ctx, sx, ry + 2, colW, rowH - 4, 6);
                    ctx.fill();
                }
                else if (qualifies) {
                    ctx.fillStyle = 'rgba(34, 197, 94, 0.09)';
                    roundRect(ctx, sx, ry + 2, colW, rowH - 4, 6);
                    ctx.fill();
                }
                else if (idx % 2 === 1) {
                    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
                    roundRect(ctx, sx, ry + 2, colW, rowH - 4, 6);
                    ctx.fill();
                }
                if (qualifies) {
                    ctx.fillStyle = isLeader ? '#facc15' : '#22c55e';
                    ctx.fillRect(sx + 2, ry + 6, 4, rowH - 12);
                }
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.font = 'bold 14px Roboto, sans-serif';
                ctx.fillStyle = isLeader ? '#facc15' : qualifies ? '#4ade80' : '#94a3b8';
                ctx.fillText(String(idx + 1), cPos, cy);
                drawContainedLogo(ctx, logoMap.get(r.code) || null, cLogo, cy, Math.min(26, rowH - 10), r.code);
                ctx.textAlign = 'left';
                ctx.font = 'bold 14px Roboto, sans-serif';
                ctx.fillStyle = '#ffffff';
                ctx.fillText(r.code, cTeam, cy);
                ctx.textAlign = 'center';
                ctx.font = 'bold 13px Roboto, sans-serif';
                ctx.fillStyle = '#cbd5e1';
                ctx.fillText(String(r.played), cP, cy);
                ctx.fillStyle = '#4ade80';
                ctx.fillText(String(r.won), cW, cy);
                ctx.fillStyle = '#f87171';
                ctx.fillText(String(r.lost), cL, cy);
                ctx.fillStyle = r.nrrLabel.startsWith('-') ? '#fda4af' : '#93c5fd';
                ctx.fillText(r.nrrLabel, cNrr, cy);
                drawTeamFormBadges(ctx, r.form, cForm, cy, 12);
                const pillW = 40;
                const pillH = Math.min(24, rowH - 10);
                ctx.fillStyle = isLeader ? 'rgba(250, 204, 21, 0.28)' : 'rgba(234, 179, 8, 0.18)';
                roundRect(ctx, cPts - pillW / 2, cy - pillH / 2, pillW, pillH, 5);
                ctx.fill();
                ctx.strokeStyle = isLeader ? 'rgba(250, 204, 21, 0.9)' : 'rgba(250, 204, 21, 0.55)';
                ctx.lineWidth = 1;
                ctx.stroke();
                ctx.fillStyle = '#fef08a';
                ctx.font = 'bold 14px Roboto, sans-serif';
                ctx.fillText(String(r.points), cPts, cy);
            });
        };
        drawGroupTable(grouped.group1, 'GROUP 1  •  #1→Q1  #2-3→ELIM', col1X, true);
        drawGroupTable(grouped.group2, 'GROUP 2  •  #1→Q1  #2-3→ELIM', col2X, false);
        const cropped = createCanvas(976, 724);
        const cCtx = cropped.getContext('2d');
        cCtx.drawImage(canvas, 24, 20, 976, 724, 0, 0, 976, 724);
        return cropped.toBuffer('image/png');
    }
    const headerY = boxY + 12;
    const headerH = 38;
    ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
    roundRect(ctx, boxX + 16, headerY, boxW - 32, headerH, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    const colPos = boxX + 42;
    const colLogo = boxX + 86;
    const colTeam = boxX + 114;
    const colP = boxX + 408;
    const colW = boxX + 454;
    const colL = boxX + 500;
    const colNrr = boxX + 568;
    const colForm = boxX + 668;
    const colPts = boxX + 764;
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
    ctx.fillText('FORM', colForm, headerY + headerH / 2);
    ctx.fillText('PTS', colPts, headerY + headerH / 2);
    const rowStartY = headerY + headerH + 6;
    const availableH = boxH - (rowStartY - boxY) - 10;
    const displayRows = rows.slice(0, 12);
    const rowH = Math.floor(availableH / Math.max(1, displayRows.length));
    const logos = await Promise.all(displayRows.map((r) => loadTeamLogoImage(r.code, r.logoUrl)));
    for (let i = 0; i < displayRows.length; i++) {
        const r = displayRows[i];
        const curY = rowStartY + i * rowH;
        const cy = curY + rowH / 2;
        if (i < 4) {
            ctx.fillStyle = 'rgba(34, 197, 94, 0.08)';
            roundRect(ctx, boxX + 16, curY + 1, boxW - 32, rowH - 2, 5);
            ctx.fill();
        }
        else if (i % 2 === 1) {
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
        ctx.fillText(truncateText(ctx, `${cleanCanvasText(r.name)} [${r.code}]`, 265), colTeam, cy);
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
        drawTeamFormBadges(ctx, r.form, colForm, cy, 15);
        const pillW = 50;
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
export async function renderIplFixturesOrResultsCard(seasonName, title, mode, fixtures) {
    const bgImg = await loadThemeBackgroundImage('CROWN');
    if (!bgImg)
        return null;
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
    ctx.fillText(`${seasonName.toUpperCase()}  •  CRICVERSE`, width / 2, headY + 65);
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
    const logoCodes = new Set();
    for (const f of shown) {
        logoCodes.add(f.homeCode);
        logoCodes.add(f.awayCode);
    }
    const logoMap = new Map();
    await Promise.all(Array.from(logoCodes).map(async (code) => {
        logoMap.set(code, await loadTeamLogoImage(code));
    }));
    const colW = 384;
    const colAX = boxX + 16;
    const colBX = boxX + boxW - colW - 16;
    const maxInCol = Math.max(col1.length, col2.length, 1);
    const slotH = maxInCol >= 5 ? 64 : 78;
    const gap = maxInCol >= 5 ? 8 : 10;
    const startY = boxY + (maxInCol >= 5 ? 52 : 56);
    const drawCol = (items, colTitle, sx, accentCyan) => {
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
export function renderIplPlayoffBracketCard(opts) {
    const width = 1140;
    const height = 600;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#090d16');
    bgGrad.addColorStop(0.5, '#0f172a');
    bgGrad.addColorStop(1, '#090d16');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(255,255,255,0.03)';
    ctx.lineWidth = 1;
    for (let x = 30; x < width; x += 30) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
    }
    for (let y = 30; y < height; y += 30) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
    }
    // Header
    const pad = 28;
    ctx.fillStyle = 'rgba(23, 32, 51, 0.88)';
    roundRect(ctx, pad, 14, width - pad * 2, 48, 8);
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    const stripe = ctx.createLinearGradient(pad, 14, width - pad, 14);
    stripe.addColorStop(0, '#06b6d4');
    stripe.addColorStop(0.5, '#8b5cf6');
    stripe.addColorStop(1, '#f59e0b');
    ctx.fillStyle = stripe;
    ctx.fillRect(pad, 14, width - pad * 2, 3);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 17px Roboto, sans-serif';
    ctx.fillText(`CRICVERSE • ${opts.seasonName.toUpperCase()} — 6-TEAM PAGE PLAYOFF BRACKET`, pad + 18, 39);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px Roboto, sans-serif';
    ctx.fillText('TOP 3 PER GROUP  •  Q1 LOSER SECOND CHANCE', width - pad - 18, 39);
    const drawColHdr = (x, y, w, text, color) => {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        roundRect(ctx, x, y, w, 28, 6);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.font = 'bold 12px Roboto, sans-serif';
        ctx.fillText(text, x + w / 2, y + 14);
    };
    const cardW = 232;
    const cardH = 104;
    const drawMatchBox = (x, y, node, accent, highlightGold = false) => {
        ctx.fillStyle = highlightGold ? 'rgba(30, 27, 46, 0.94)' : 'rgba(19, 28, 46, 0.92)';
        roundRect(ctx, x, y, cardW, cardH, 8);
        ctx.fill();
        ctx.strokeStyle = node.status === 'COMPLETED' ? '#22c55e' : highlightGold ? '#facc15' : accent;
        ctx.lineWidth = highlightGold ? 2 : 1.4;
        ctx.stroke();
        // Title bar
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x + 2, y + 2, cardW - 4, 24);
        ctx.textAlign = 'left';
        ctx.fillStyle = accent;
        ctx.font = 'bold 11px Roboto, sans-serif';
        const tag = node.matchNumber ? `${node.title} (#${node.matchNumber})` : node.title;
        ctx.fillText(tag, x + 10, y + 14);
        ctx.textAlign = 'right';
        ctx.fillStyle = node.status === 'COMPLETED' ? '#4ade80' : node.status === 'SCHEDULED' ? '#facc15' : '#94a3b8';
        ctx.font = 'bold 10px Roboto, sans-serif';
        ctx.fillText(node.status, x + cardW - 10, y + 14);
        const drawSide = (side, sy) => {
            ctx.fillStyle = side.isWinner ? 'rgba(34, 197, 94, 0.16)' : 'rgba(15, 23, 42, 0.65)';
            roundRect(ctx, x + 8, sy, cardW - 16, 30, 5);
            ctx.fill();
            ctx.textAlign = 'left';
            ctx.font = 'bold 13px Roboto, sans-serif';
            ctx.fillStyle = side.isWinner ? '#4ade80' : '#f8fafc';
            const txt = side.label ? `${side.code} (${side.label})` : side.code;
            ctx.fillText(truncateText(ctx, txt, 138), x + 14, sy + 15);
            if (side.score) {
                ctx.textAlign = 'right';
                ctx.font = 'bold 12px Roboto, sans-serif';
                ctx.fillStyle = '#fef08a';
                ctx.fillText(side.score, x + cardW - 14, sy + 15);
            }
        };
        drawSide(node.home, y + 32);
        drawSide(node.away, y + 66);
    };
    const connect = (x1, y1, x2, y2, color, active, dashed = false) => {
        ctx.save();
        ctx.strokeStyle = active ? color : '#475569';
        ctx.lineWidth = active ? 2.4 : 1.5;
        if (dashed)
            ctx.setLineDash([6, 4]);
        const mx = Math.round((x1 + x2) / 2);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(mx, y1);
        ctx.lineTo(mx, y2);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
    };
    const col1X = 28;
    const col2X = 312;
    const col3X = 596;
    const col4X = 880;
    const hdrY = 76;
    drawColHdr(col1X, hdrY, cardW, '1. OPENING ROUND', '#38bdf8');
    drawColHdr(col2X, hdrY, cardW, '2. ELIM SEMI-FINAL', '#a855f7');
    drawColHdr(col3X, hdrY, cardW, '3. QUALIFIER 2', '#f59e0b');
    drawColHdr(col4X, hdrY, cardW, '4. GRAND FINAL', '#facc15');
    const q1Y = 122;
    const e1Y = 274;
    const e2Y = 426;
    const eSfY = 350;
    const q2Y = 236;
    const finY = 148;
    drawMatchBox(col1X, q1Y, opts.q1, '#facc15', true);
    drawMatchBox(col1X, e1Y, opts.elim1, '#38bdf8');
    drawMatchBox(col1X, e2Y, opts.elim2, '#38bdf8');
    // Direct Q1 Winner rail across Column 2 straight to Grand Final!
    ctx.save();
    ctx.strokeStyle = opts.q1.status === 'COMPLETED' ? '#4ade80' : '#facc15';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(col1X + cardW, q1Y + 46);
    ctx.lineTo(col4X, finY + 46);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 10px Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('W(Q1) → DIRECT TO GRAND FINAL', col2X + cardW / 2 + 120, q1Y + 34);
    ctx.restore();
    // Q1 Loser drop-down rail to Q2!
    connect(col1X + cardW, q1Y + 78, col3X, q2Y + 46, '#a855f7', opts.q1.status === 'COMPLETED', true);
    ctx.save();
    ctx.fillStyle = '#c084fc';
    ctx.font = 'bold 10px Roboto, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Loser(Q1) Drops to Q2', col2X + 10, q2Y + 32);
    ctx.restore();
    drawMatchBox(col2X, eSfY, opts.elimSf, '#a855f7');
    connect(col1X + cardW, e1Y + 52, col2X, eSfY + 46, '#38bdf8', opts.elim1.status === 'COMPLETED');
    connect(col1X + cardW, e2Y + 52, col2X, eSfY + 80, '#38bdf8', opts.elim2.status === 'COMPLETED');
    drawMatchBox(col3X, q2Y, opts.q2, '#f59e0b');
    connect(col2X + cardW, eSfY + 52, col3X, q2Y + 80, '#a855f7', opts.elimSf.status === 'COMPLETED');
    drawMatchBox(col4X, finY, opts.final, '#facc15', true);
    connect(col3X + cardW, q2Y + 52, col4X, finY + 80, '#f59e0b', opts.q2.status === 'COMPLETED');
    // Champion Podium Box under Final
    const podY = 304;
    const podH = 110;
    ctx.fillStyle = 'rgba(23, 32, 51, 0.95)';
    roundRect(ctx, col4X, podY, cardW, podH, 10);
    ctx.fill();
    ctx.strokeStyle = opts.championCode ? '#facc15' : '#475569';
    ctx.lineWidth = opts.championCode ? 2.4 : 1.4;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 12px Roboto, sans-serif';
    ctx.fillText('👑 SEASON CHAMPION 👑', col4X + cardW / 2, podY + 30);
    ctx.font = 'bold 24px Roboto, sans-serif';
    ctx.fillStyle = opts.championCode ? '#facc15' : '#64748b';
    ctx.fillText(opts.championCode ? `🏆 ${opts.championCode}` : 'TBD', col4X + cardW / 2, podY + 70);
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'left';
    ctx.font = 'bold 11px Roboto, sans-serif';
    ctx.fillText('CRICVERSE • 6 IN A GROUP (2x OWN GROUP + 1x OTHER GROUP) • PAGE-PLAYOFF SYSTEM', pad, height - 18);
    return canvas.toBuffer('image/png');
}
