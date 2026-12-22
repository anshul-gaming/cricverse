import { createCanvas } from '@napi-rs/canvas';
import { formatBowlingStyleLabel, formatLakhs, formatPlayerRoleTag } from './formatters.js';
function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}
function statColor(val) {
    if (val >= 90)
        return '#22c55e';
    if (val >= 80)
        return '#38bdf8';
    if (val >= 70)
        return '#f59e0b';
    return '#94a3b8';
}
export async function renderPlayerCardPng(p, ownerLabel) {
    const width = 900;
    const height = 500;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#090d1a');
    grad.addColorStop(0.6, '#0f172a');
    grad.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    // Subtle accent bar
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 0, width, 6);
    // Header panel
    drawRoundRect(ctx, 28, 26, width - 56, 112, 14);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // OVR badge
    drawRoundRect(ctx, 48, 42, 84, 80, 12);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.fillStyle = '#090d1a';
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(p.overallRating), 90, 90);
    ctx.font = 'bold 12px Arial, sans-serif';
    ctx.fillText('OVR', 90, 111);
    // Player title
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText(p.name, 152, 74);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '15px Arial, sans-serif';
    const origin = p.isOverseas ? `Overseas (${p.country})` : `India${p.isUncapped ? ' (Uncapped)' : ''}`;
    ctx.fillText(`${formatPlayerRoleTag(p)}  |  ${origin}  |  Age ${p.age}  |  ${p.battingHand}`, 152, 102);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 14px Arial, sans-serif';
    ctx.fillText(`${formatBowlingStyleLabel(p.bowlingStyle)}  •  Base ${formatLakhs(p.basePriceLakhs)}  •  ${ownerLabel}`, 152, 125);
    // Core 4 summary pills
    const summary = [
        { label: 'BATTING', val: p.battingOvr },
        { label: 'BOWLING', val: p.bowlingOvr },
        { label: 'FIELDING', val: p.fieldingOvr },
        { label: 'KEEPING', val: p.keepingOvr },
    ];
    summary.forEach((item, idx) => {
        const bx = 28 + idx * 214;
        const by = 154;
        drawRoundRect(ctx, bx, by, 200, 74, 12);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.stroke();
        ctx.fillStyle = '#94a3b8';
        ctx.font = 'bold 12px Arial, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(item.label, bx + 16, by + 26);
        ctx.fillStyle = statColor(item.val);
        ctx.font = 'bold 28px Arial, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(String(item.val), bx + 184, by + 56);
    });
    // Detailed 12 attributes grid (3 cols x 4 rows)
    const details = [
        { label: 'Bat vs Pace', val: p.batVsPace },
        { label: 'Bat vs Spin', val: p.batVsSpin },
        { label: 'Power Hitting', val: p.batPower },
        { label: 'Shot Timing', val: p.batTiming },
        { label: 'Pace Speed', val: p.paceSpeed },
        { label: 'Swing / Seam', val: p.paceSwing },
        { label: 'Death Bowling', val: p.paceDeath },
        { label: 'Spin Turn', val: p.spinTurn },
        { label: 'Spin Control', val: p.spinControl },
        { label: 'Fielding', val: p.fieldingOvr },
        { label: 'Temperament', val: p.temperament },
        { label: 'Fitness', val: p.fitness },
    ];
    details.forEach((item, i) => {
        const col = i % 3;
        const row = Math.floor(i / 3);
        const bx = 28 + col * 286;
        const by = 246 + row * 56;
        drawRoundRect(ctx, bx, by, 272, 46, 10);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fill();
        ctx.fillStyle = '#cbd5e1';
        ctx.font = 'bold 13px Arial, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(item.label.toUpperCase(), bx + 14, by + 22);
        ctx.fillStyle = statColor(item.val);
        ctx.font = 'bold 16px Arial, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(String(item.val), bx + 258, by + 22);
        // Mini bar
        ctx.fillStyle = 'rgba(148, 163, 184, 0.2)';
        ctx.fillRect(bx + 14, by + 32, 244, 6);
        ctx.fillStyle = statColor(item.val);
        ctx.fillRect(bx + 14, by + 32, Math.round((item.val / 100) * 244), 6);
    });
    ctx.fillStyle = '#64748b';
    ctx.font = '12px Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('ECHOES FROM THE PAVILION • REAL PLAYER RATING CARD (0-100)', width - 28, height - 12);
    return canvas.toBuffer('image/png');
}
