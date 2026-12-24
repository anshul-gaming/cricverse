import { createRequire } from 'node:module';
import { createCanvas } from '@napi-rs/canvas';
import { FIELD_PRESET_MAP, WAGON_WHEEL_TARGETS, isSpotOutsideCircle, resolveEffectiveFieldSpots, } from '../config/fieldPresets.js';
import { cleanCanvasText, ensureRendererFonts, roundRect, truncateText } from './canvasHelpers.js';
ensureRendererFonts();
const req = createRequire(import.meta.url);
const { GIFEncoder, quantize, applyPalette } = req('gifenc');
const GIF_W = 560;
const GIF_H = 360;
const GIF_SCALE = 0.75; // Output 420x270 (44% fewer pixels & ~75% lower CPU/RAM on WispByte)
const OUT_W = Math.round(GIF_W * GIF_SCALE);
const OUT_H = Math.round(GIF_H * GIF_SCALE);
const TOP_BAR_H = 44;
const BOT_BAR_H = 42;
const FIELD_Y = TOP_BAR_H;
const FIELD_H = GIF_H - TOP_BAR_H - BOT_BAR_H; // 274
const MAP_W = 560;
const MAP_H = 420;
const ACCENT_PALETTE_RGBS = [
    [255, 255, 255],
    [217, 119, 6],
    [2, 132, 199],
    [220, 38, 38],
    [251, 191, 36],
    [239, 68, 68],
    [56, 189, 248],
    [124, 58, 237],
    [22, 163, 74],
    [253, 224, 71],
];
let cachedGroundGif = null;
let sharedGifCanvas = null;
let gifEncodeQueueTail = Promise.resolve();
function yieldToEventLoop(delayMs = 8) {
    return new Promise((resolve) => setTimeout(resolve, delayMs));
}
function buildStableClipPalette(rgba) {
    const base = quantize(rgba, 22, { format: 'rgb444' });
    const seen = new Set(base.map((c) => `${c[0]},${c[1]},${c[2]}`));
    for (const rgb of ACCENT_PALETTE_RGBS) {
        if (base.length >= 32)
            break;
        const k = `${rgb[0]},${rgb[1]},${rgb[2]}`;
        if (!seen.has(k)) {
            seen.add(k);
            base.push(rgb);
        }
    }
    return base.slice(0, 32);
}
function withGifEncodeLock(fn) {
    const next = gifEncodeQueueTail.then(fn, fn);
    gifEncodeQueueTail = next.then(() => undefined, () => undefined);
    return next;
}
function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}
function lerp(a, b, t) {
    return a + (b - a) * clamp(t, 0, 1);
}
function drawCricketGroundLayer(w, h) {
    const c = createCanvas(w, h);
    const ctx = c.getContext('2d');
    // Deep stadium apron
    ctx.fillStyle = '#04391f';
    ctx.fillRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const rx = w * 0.44;
    const ry = h * 0.45;
    // Mowed outfield clip
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();
    const stripes = 10;
    const stripeW = (rx * 2) / stripes;
    for (let i = 0; i < stripes; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#15803d' : '#166534';
        ctx.fillRect(cx - rx + i * stripeW, cy - ry, stripeW + 1, ry * 2);
    }
    // Concentric cut accent
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    // Boundary rope
    ctx.save();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([7, 6]);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx + 4, ry + 4, 0, 0, Math.PI * 2);
    ctx.stroke();
    // 30-yard Powerplay oval
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.52, ry * 0.54, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // Center 22-yard turf pitch
    const pitchW = 24;
    const pitchH = ry * 0.48;
    roundRect(ctx, cx - pitchW / 2, cy - pitchH / 2, pitchW, pitchH, 3);
    ctx.fillStyle = '#c8a97e';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // Batting creases (top = striker end at cy - pitchH * 0.38, bottom = bowler end at cy + pitchH * 0.38)
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    const creaseTopY = cy - pitchH * 0.36;
    const creaseBotY = cy + pitchH * 0.36;
    ctx.beginPath();
    ctx.moveTo(cx - 15, creaseTopY);
    ctx.lineTo(cx + 15, creaseTopY);
    ctx.moveTo(cx - 15, creaseBotY);
    ctx.lineTo(cx + 15, creaseBotY);
    ctx.stroke();
    // 3 mini stumps at striker & bowler ends
    ctx.fillStyle = '#fde047';
    for (const sy of [creaseTopY - 5, creaseBotY + 3]) {
        for (const sx of [-4, 0, 4]) {
            ctx.fillRect(cx + sx - 1, sy, 2, 4);
        }
    }
    ctx.restore();
    return c;
}
function getGroundLayer(w, h) {
    if (w === GIF_W && h === FIELD_H) {
        if (!cachedGroundGif) {
            const outGround = createCanvas(OUT_W, Math.round(FIELD_H * GIF_SCALE));
            const fullGround = drawCricketGroundLayer(w, h);
            outGround.getContext('2d').drawImage(fullGround, 0, 0, outGround.width, outGround.height);
            cachedGroundGif = outGround;
        }
        return cachedGroundGif;
    }
    return drawCricketGroundLayer(w, h);
}
function normToGroundPx(nx, ny, cx, cy, rx, ry) {
    return [cx + nx * rx * 0.94, cy + ny * ry * 0.94];
}
function drawPlayerDot(ctx, x, y, fillHex, ringHex, radius, label) {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(x + 1, y + 2, radius + 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fillHex;
    ctx.strokeStyle = ringHex;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (label) {
        ctx.font = 'bold 8px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const textW = ctx.measureText(label).width + 6;
        roundRect(ctx, x - textW / 2, y + radius + 3, textW, 11, 3);
        ctx.fillStyle = 'rgba(11, 17, 32, 0.85)';
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(label, x, y + radius + 4);
    }
    ctx.restore();
}
export async function renderFieldSettingMap(opts) {
    const def = FIELD_PRESET_MAP[opts.preset] || FIELD_PRESET_MAP.STANDARD;
    const eff = resolveEffectiveFieldSpots(opts.preset, Boolean(opts.isPowerplay));
    const canvas = createCanvas(MAP_W, MAP_H);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, MAP_W, MAP_H);
    // Header
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, MAP_W, 56);
    roundRect(ctx, 14, 11, 56, 34, 8);
    ctx.fillStyle = opts.teamColorHex || '#2563eb';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.teamCode, 42, 28);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText(cleanCanvasText(`2D FIELD: ${def.label.toUpperCase()}`), 84, 21);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px sans-serif';
    const subText = cleanCanvasText(`${opts.teamName}${opts.overNumber ? ` (Over ${opts.overNumber})` : ''} | ${def.summary}`);
    ctx.fillText(truncateText(ctx, subText, MAP_W - 98), 84, 40);
    // Stadium layer
    const groundTop = 56;
    const groundH = MAP_H - groundTop - 36;
    const ground = drawCricketGroundLayer(MAP_W, groundH);
    ctx.drawImage(ground, 0, groundTop);
    const cx = MAP_W / 2;
    const cy = groundTop + groundH / 2;
    const rx = MAP_W * 0.44;
    const ry = groundH * 0.45;
    const pitchH = ry * 0.48;
    // Batters (white dots)
    drawPlayerDot(ctx, cx - 5, cy - pitchH * 0.32, '#f8fafc', '#0f172a', 5.5, 'BAT*');
    drawPlayerDot(ctx, cx + 10, cy + pitchH * 0.25, '#e2e8f0', '#334155', 5, 'NS');
    // Keeper & Bowler
    drawPlayerDot(ctx, cx, cy - pitchH * 0.56, opts.teamColorHex, '#f59e0b', 6.5, 'WK');
    drawPlayerDot(ctx, cx - 6, cy + pitchH * 0.55, opts.teamColorHex, '#ffffff', 6.5, 'BOWL');
    // 9 Fielders at effective PP/Post-PP preset spots
    for (const spot of eff.spots) {
        const [fx, fy] = normToGroundPx(spot.nx, spot.ny, cx, cy, rx, ry);
        const outer = isSpotOutsideCircle(spot);
        drawPlayerDot(ctx, fx, fy, opts.teamColorHex, outer ? '#fbbf24' : '#ffffff', 6.5, spot.label);
    }
    // Footer legend
    ctx.fillStyle = '#090e1a';
    ctx.fillRect(0, MAP_H - 36, MAP_W, 36);
    ctx.fillStyle = eff.clampedByPowerplay ? '#fbbf24' : '#94a3b8';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    const ppTag = opts.isPowerplay
        ? `PP RULE: ${eff.outerCount}/${eff.maxOuterAllowed} Outer`
        : `Post-PP: ${eff.outerCount}/${eff.maxOuterAllowed} Outer`;
    ctx.fillText(cleanCanvasText(`${ppTag}  |  Bndry: ${def.boundaryMult.toFixed(2)}x  |  Six: ${def.sixMult.toFixed(2)}x  |  Wkt: ${def.wicketMult.toFixed(2)}x`), MAP_W / 2, MAP_H - 18);
    return canvas.toBuffer('image/png');
}
const BADGE_STYLE_MAP = (input) => {
    switch (input.kind) {
        case 'SIX':
            return { text: 'MAXIMUM SIX!', color: '#d97706' };
        case 'FOUR':
            return { text: 'CRACKING FOUR!', color: '#0284c7' };
        case 'WICKET':
            return { text: `WICKET! ${input.subKind || ''}`.trim().slice(0, 16), color: '#dc2626' };
        case 'LBW_APPEAL':
            return {
                text: input.subKind === 'CAUGHT_BEHIND' ? 'EDGE?! APPEAL!' : 'HOWZAT?! LBW!',
                color: '#7c3aed',
            };
        case 'DRS_REVIEW':
            return { text: 'DRS BALL TRACK', color: '#7c3aed' };
        case 'RAIN_DELAY':
            return { text: 'RAIN • COVERS ON', color: '#475569' };
        case 'FIELD_CHANGE':
            return { text: '2D FIELD SHIFT', color: '#0284c7' };
    }
};
function drawTopGifHeader(ctx, input, badgeText, badgeColor) {
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, GIF_W, TOP_BAR_H);
    // Overs pill
    roundRect(ctx, 10, 9, 54, 26, 6);
    ctx.fillStyle = '#16a34a';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(input.ballLabel || input.oversText, 37, 22);
    // Batting & bowling scorebug
    roundRect(ctx, 74, 9, 10, 26, 3);
    ctx.fillStyle = input.battingColor || '#2563eb';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(`${input.battingCode} ${input.scoreText}`, 90, 22);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`vs ${input.bowlingCode}`, 196, 22);
    // Actors
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '11px sans-serif';
    const duelText = cleanCanvasText(`${truncateText(ctx, input.bowlerName.split(' ').slice(-1)[0], 70)} > ${truncateText(ctx, input.batterName.split(' ').slice(-1)[0], 70)}`);
    ctx.fillText(duelText, 272, 22);
    // Dynamic event badge
    roundRect(ctx, GIF_W - 142, 8, 132, 28, 7);
    ctx.fillStyle = badgeColor;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(badgeText, GIF_W - 76, 22);
}
function drawBottomGifTicker(ctx, text) {
    const y = GIF_H - BOT_BAR_H;
    ctx.fillStyle = '#090e1a';
    ctx.fillRect(0, y, GIF_W, BOT_BAR_H);
    ctx.strokeStyle = 'rgba(245,158,11,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(GIF_W, y);
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cleaned = cleanCanvasText(text.replace(/\*\*/g, ''));
    ctx.fillText(truncateText(ctx, cleaned, GIF_W - 26), GIF_W / 2, y + BOT_BAR_H / 2);
}
function resolveShotGeometry(input, spots, cx, cy, rx, ry, pitchH, xSign) {
    const hashSeed = [...(input.batterName + (input.ballLabel || input.oversText))].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    if (input.kind === 'WICKET') {
        if (input.subKind === 'CAUGHT' && spots.length > 0) {
            const idx = input.catchSpotIdx !== undefined && spots[input.catchSpotIdx]
                ? input.catchSpotIdx
                : hashSeed % spots.length;
            const sp = spots[idx];
            return {
                targetPt: normToGroundPx(sp.nx * xSign, sp.ny, cx, cy, rx, ry),
                catchSpotIdx: idx,
                zoneLabel: sp.label,
            };
        }
        if (input.subKind === 'STUMPED' || input.subKind === 'RUN_OUT') {
            return { targetPt: [cx, cy - pitchH * 0.56], catchSpotIdx: -1 };
        }
        // BOWLED / LBW crashes right into striker stumps
        return { targetPt: [cx, cy - pitchH * 0.40], catchSpotIdx: -1 };
    }
    if (input.kind === 'LBW_APPEAL') {
        if (input.subKind === 'CAUGHT_BEHIND') {
            return { targetPt: [cx, cy - pitchH * 0.56], catchSpotIdx: -1 };
        }
        return { targetPt: [cx, cy - pitchH * 0.36], catchSpotIdx: -1 };
    }
    // Match exact commentary ShotZoneKey when present so 2D trajectory and text never disagree
    if (input.shotZone && WAGON_WHEEL_TARGETS[input.shotZone]) {
        const z = WAGON_WHEEL_TARGETS[input.shotZone];
        const zx = z.nx * xSign;
        const zy = z.ny;
        const mag = Math.hypot(zx, zy) || 1;
        const ux = zx / mag;
        const uy = zy / mag;
        const distFactor = input.kind === 'SIX' ? 1.07 : input.kind === 'FOUR' ? 0.99 : 0.62;
        return {
            targetPt: [cx + ux * rx * distFactor, cy + uy * ry * distFactor],
            catchSpotIdx: -1,
            zoneLabel: z.label,
        };
    }
    const shotAngles = [-2.4, -1.9, -1.35, -0.75, 0.85, 1.4, 2.05, 2.55];
    const shotAngle = shotAngles[hashSeed % shotAngles.length] * xSign;
    const shotDistFactor = input.kind === 'SIX' ? 1.07 : input.kind === 'FOUR' ? 0.99 : 0.52;
    return {
        targetPt: [cx + Math.sin(shotAngle) * rx * shotDistFactor, cy + Math.cos(shotAngle) * ry * shotDistFactor],
        catchSpotIdx: -1,
    };
}
async function drawReelTransitionSlate(enc, ctx, clip, clipIdx, totalClips, globalPalette) {
    const badge = BADGE_STYLE_MAP(clip);
    ctx.save();
    ctx.setTransform(GIF_SCALE, 0, 0, GIF_SCALE, 0, 0);
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, GIF_W, GIF_H);
    roundRect(ctx, 26, 26, GIF_W - 52, GIF_H - 52, 14);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.strokeStyle = badge.color;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`HIGHLIGHT ${clipIdx + 1} / ${totalClips}  •  BALL ${clip.ballLabel || clip.oversText}`, GIF_W / 2, 86);
    roundRect(ctx, GIF_W / 2 - 118, 118, 236, 44, 10);
    ctx.fillStyle = badge.color;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(badge.text, GIF_W / 2, 140);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(cleanCanvasText(`${clip.bowlerName} to ${clip.batterName}`), GIF_W / 2, 198);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '13px sans-serif';
    ctx.fillText(truncateText(ctx, cleanCanvasText(clip.tickerText.replace(/\*\*/g, '')), GIF_W - 90), GIF_W / 2, 236);
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`${clip.battingCode} ${clip.scoreText} vs ${clip.bowlingCode}`, GIF_W / 2, 286);
    ctx.restore();
    const rgba = ctx.getImageData(0, 0, OUT_W, OUT_H).data;
    const palette = globalPalette ?? buildStableClipPalette(rgba);
    const index = applyPalette(rgba, palette, 'rgb444');
    enc.writeFrame(index, OUT_W, OUT_H, globalPalette ? { delay: 280 } : { palette, delay: 280 });
    await yieldToEventLoop();
    return palette;
}
async function encodeCricketClipToEncoder(enc, ctx, ground, input, frameCount, frameDelayMs, endDelayMs, sharedPalette = null) {
    const effField = resolveEffectiveFieldSpots(input.fieldPreset, Boolean(input.isPowerplay));
    const fromField = resolveEffectiveFieldSpots(input.fromFieldPreset || 'STANDARD', Boolean(input.isPowerplay));
    const badge = BADGE_STYLE_MAP(input);
    const xSign = input.battingHand === 'LHB' ? -1 : 1;
    const cx = GIF_W / 2;
    const cy = FIELD_Y + FIELD_H / 2;
    const rx = GIF_W * 0.44;
    const ry = FIELD_H * 0.45;
    const pitchH = ry * 0.48;
    const strikerPos = [cx - 4 * xSign, cy - pitchH * 0.34];
    const bowlerStart = [cx - 6 * xSign, cy + pitchH * 0.72];
    const bowlerRelease = [cx - 4 * xSign, cy + pitchH * 0.36];
    const { targetPt, catchSpotIdx } = resolveShotGeometry(input, effField.spots, cx, cy, rx, ry, pitchH, xSign);
    let activePalette = sharedPalette;
    const outFieldY = Math.round(FIELD_Y * GIF_SCALE);
    for (let f = 0; f < frameCount; f++) {
        const t = frameCount <= 1 ? 1 : f / (frameCount - 1);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, OUT_W, OUT_H);
        ctx.drawImage(ground, 0, outFieldY);
        ctx.save();
        ctx.scale(GIF_SCALE, GIF_SCALE);
        drawTopGifHeader(ctx, input, badge.text, badge.color);
        if (input.kind === 'DRS_REVIEW') {
            // Broadcast TV DRS Split-Screen:
            // Left = Hawk-Eye 3-Stump Corridor LBW Ball-Tracking OR Bat/Edge UltraEdge Zoom Cam
            // Right = UltraEdge Waveform + 3-Stage Telemetry + Official Third Umpire Verdict
            ctx.save();
            ctx.fillStyle = 'rgba(7, 11, 20, 0.80)';
            ctx.fillRect(0, FIELD_Y, GIF_W, FIELD_H);
            const det = input.drsDetail || {
                pitching: 'IN LINE',
                impact: 'IN LINE',
                wickets: 'HITTING STUMPS',
                verdict: 'OUT',
                ultraEdgeSpike: false,
            };
            const isCaughtBehind = input.subKind === 'CAUGHT_BEHIND';
            const isBatEdgeCheck = isCaughtBehind || det.ultraEdgeSpike;
            const isOut = det.verdict === 'OUT';
            const isUmp = det.verdict === "UMPIRE'S CALL";
            // Left camera viewport panel
            const px = 18;
            const py = FIELD_Y + 14;
            const pw = 242;
            const ph = FIELD_H - 28;
            roundRect(ctx, px, py, pw, ph, 10);
            ctx.fillStyle = '#0c2419';
            ctx.fill();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2;
            ctx.stroke();
            // Small viewport header tag
            ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
            roundRect(ctx, px + 8, py + 8, 128, 18, 4);
            ctx.fill();
            ctx.fillStyle = '#38bdf8';
            ctx.font = 'bold 9px sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(isBatEdgeCheck ? 'ULTRAEDGE BAT-CAM' : `HAWK-EYE (${input.battingHand === 'LHB' ? 'LHB' : 'RHB'})`, px + 14, py + 17);
            if (isBatEdgeCheck) {
                // Zoomed side-on Bat & Ball passing edge view toward wicketkeeper gloves
                const stumpsX = px + 60;
                const stumpTop = py + 72;
                const stumpBot = py + ph - 36;
                ctx.fillStyle = '#92734e';
                ctx.fillRect(px + 8, stumpBot, pw - 16, 18);
                // White popping crease + yellow stumps & bails
                ctx.fillStyle = '#e2e8f0';
                ctx.fillRect(px + 42, stumpBot - 2, 160, 3);
                ctx.fillStyle = '#fde047';
                for (const sx of [stumpsX - 5, stumpsX, stumpsX + 5]) {
                    ctx.fillRect(sx - 2, stumpTop, 4, stumpBot - stumpTop);
                }
                ctx.fillStyle = '#f59e0b';
                ctx.fillRect(stumpsX - 7, stumpTop - 3, 14, 4);
                // Wooden cricket bat (angled vertical edge facing ball)
                const batCx = px + 132;
                const batCy = py + 134;
                ctx.save();
                ctx.translate(batCx, batCy);
                ctx.rotate(-0.18);
                ctx.fillStyle = '#475569';
                roundRect(ctx, -4, -56, 8, 34, 2);
                ctx.fill();
                ctx.fillStyle = '#e5c185';
                ctx.strokeStyle = '#92400e';
                ctx.lineWidth = 1.5;
                roundRect(ctx, -11, -24, 22, 76, 4);
                ctx.fill();
                ctx.stroke();
                ctx.restore();
                // Ball approaches from right -> passes bat edge -> flies to keeper on left
                const ballProg = clamp(t / 0.78, 0, 1);
                const startX = px + pw - 24;
                const endX = px + 30;
                const bx = lerp(startX, endX, ballProg);
                const gapOffset = det.ultraEdgeSpike ? 10 : 28; // spike touches bat edge; no spike leaves clear air gap
                const by = lerp(batCy + 28, batCy - 18 + (det.ultraEdgeSpike ? 0 : gapOffset * 0.5), ballProg);
                ctx.strokeStyle = det.ultraEdgeSpike ? '#f59e0b' : '#34d399';
                ctx.lineWidth = 2.5;
                ctx.setLineDash([4, 3]);
                ctx.beginPath();
                ctx.moveTo(startX, batCy + 28);
                ctx.lineTo(bx, by);
                ctx.stroke();
                ctx.setLineDash([]);
                // Edge contact flash right on the bat edge if spike; clear air-gap bracket when no bat involved
                if (ballProg >= 0.44 && ballProg <= 0.88) {
                    if (det.ultraEdgeSpike) {
                        const sr = lerp(6, 20, clamp((ballProg - 0.44) / 0.3, 0, 1));
                        ctx.strokeStyle = '#ef4444';
                        ctx.lineWidth = 2.5;
                        ctx.beginPath();
                        ctx.arc(batCx + 6, batCy + 6, sr, 0, Math.PI * 2);
                        ctx.stroke();
                        ctx.fillStyle = '#fca5a5';
                        ctx.font = 'bold 11px sans-serif';
                        ctx.textAlign = 'center';
                        ctx.fillText(isCaughtBehind ? 'SPIKE ON EDGE!' : 'INSIDE EDGE — NOT OUT', batCx, py + 44);
                    }
                    else {
                        // Dashed green gap marker proving daylight between ball and bat edge
                        ctx.strokeStyle = '#22c55e';
                        ctx.lineWidth = 2;
                        ctx.setLineDash([3, 2]);
                        ctx.beginPath();
                        ctx.moveTo(batCx + 11, batCy + 4);
                        ctx.lineTo(batCx + 11, batCy + 24);
                        ctx.stroke();
                        ctx.setLineDash([]);
                        ctx.fillStyle = '#86efac';
                        ctx.font = 'bold 10.5px sans-serif';
                        ctx.textAlign = 'center';
                        ctx.fillText('CLEAR GAP — NO BAT', batCx, py + 44);
                    }
                }
                // Draw cricket ball
                ctx.fillStyle = '#dc2626';
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(bx, by, 7, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
            }
            else {
                // Broadcast Hawk-Eye LBW Ball-Tracking View (aligned mathematically to the 3 stumps corridor!)
                const stumpCx = px + pw / 2; // 139
                const stumpBaseY = py + 76;
                const stumpTopY = py + 38;
                const stumpHalfW = 20; // Outer edge of off & leg stumps (-20..+20 => 40px corridor matching ball scale)
                const creaseY = py + 112; // Batter front pad / popping crease
                const botY = py + ph - 22;
                const botHalfW = 40;
                const pitchTopHalfW = 44;
                const pitchBotHalfW = 82;
                // Perspective pitch surface
                ctx.fillStyle = '#bfa071';
                ctx.beginPath();
                ctx.moveTo(stumpCx - pitchTopHalfW, stumpBaseY - 12);
                ctx.lineTo(stumpCx + pitchTopHalfW, stumpBaseY - 12);
                ctx.lineTo(stumpCx + pitchBotHalfW, botY + 8);
                ctx.lineTo(stumpCx - pitchBotHalfW, botY + 8);
                ctx.closePath();
                ctx.fill();
                // White popping & return creases
                ctx.strokeStyle = 'rgba(255,255,255,0.85)';
                ctx.lineWidth = 1.8;
                ctx.beginPath();
                ctx.moveTo(stumpCx - pitchTopHalfW - 4, creaseY);
                ctx.lineTo(stumpCx + pitchTopHalfW + 4, creaseY);
                ctx.stroke();
                // Perspective Hawk-Eye blue IN-LINE tracking corridor (spans exact outer edges of all 3 stumps!)
                const corridorY = (y) => clamp((y - stumpBaseY) / (botY - stumpBaseY), 0, 1);
                const halfWAt = (y) => lerp(stumpHalfW, botHalfW, corridorY(y));
                const xInCorridor = (y, normOffset) => stumpCx + normOffset * halfWAt(y);
                ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
                ctx.beginPath();
                ctx.moveTo(stumpCx - stumpHalfW, stumpBaseY);
                ctx.lineTo(stumpCx + stumpHalfW, stumpBaseY);
                ctx.lineTo(stumpCx + botHalfW, botY);
                ctx.lineTo(stumpCx - botHalfW, botY);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
                ctx.lineWidth = 1.2;
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(stumpCx - stumpHalfW, stumpBaseY);
                ctx.lineTo(stumpCx - botHalfW, botY);
                ctx.moveTo(stumpCx + stumpHalfW, stumpBaseY);
                ctx.lineTo(stumpCx + botHalfW, botY);
                ctx.stroke();
                ctx.setLineDash([]);
                // Draw OFF / LEG corridor guide tags aligned with batting hand (from bowler's end)
                // RHB: Off = left (-), Leg = right (+); LHB mirrored
                const offSign = input.battingHand === 'LHB' ? 1 : -1;
                const legSign = -offSign;
                ctx.fillStyle = 'rgba(226,232,240,0.65)';
                ctx.font = 'bold 8px sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('OFF', stumpCx + offSign * 56, botY - 8);
                ctx.fillText('LEG', stumpCx + legSign * 56, botY - 8);
                // Draw the 3 stumps (exact 3-stump width matching corridor -stumpHalfW..+stumpHalfW)
                const stumpColor = t >= 0.72 && isOut ? '#ef4444' : t >= 0.72 && isUmp ? '#f59e0b' : '#fde047';
                ctx.fillStyle = stumpColor;
                for (const sx of [stumpCx - stumpHalfW + 3, stumpCx, stumpCx + stumpHalfW - 3]) {
                    roundRect(ctx, sx - 2.5, stumpTopY, 5, stumpBaseY - stumpTopY, 2);
                    ctx.fill();
                }
                // Bails
                ctx.fillStyle = t >= 0.72 && isOut ? '#fca5a5' : '#f59e0b';
                ctx.fillRect(stumpCx - stumpHalfW + 1, stumpTopY - 3, stumpHalfW * 2 - 2, 4);
                // Compute realistic ball-tracking coordinates tied 1-to-1 to telemetry text
                const pitchY = py + 158;
                const pitchOutsideLeg = det.pitching.includes('OUTSIDE LEG');
                const pitchOutsideOff = det.pitching.includes('OUTSIDE OFF');
                const pitchNorm = pitchOutsideLeg
                    ? 1.32 * legSign
                    : pitchOutsideOff
                        ? 1.32 * offSign
                        : 0.16 * offSign;
                const impOutsideOff = det.impact.includes('OUTSIDE OFF');
                const impOutsideLeg = det.impact.includes('OUTSIDE LEG');
                const impUmp = det.impact.includes("UMPIRE'S CALL");
                const impNorm = impOutsideOff
                    ? 1.28 * offSign
                    : impOutsideLeg
                        ? 1.25 * legSign
                        : impUmp
                            ? 0.94 * offSign
                            : isOut
                                ? 0.04 * legSign
                                : 0.12 * offSign;
                const missingOff = det.wickets.includes('OFF');
                const missingLeg = det.wickets.includes('LEG');
                const overStumps = det.wickets.includes('OVER');
                const wktNorm = isOut
                    ? 0.08 * legSign // Straight into middle/leg stump!
                    : isUmp
                        ? 0.94 * offSign // Clipping outside edge of off stump (visible graze!)
                        : missingLeg
                            ? 1.36 * legSign // Narrowly sliding past leg stump
                            : missingOff
                                ? 1.34 * offSign // Narrowly shaving past off stump
                                : 0.06 * offSign; // Over the bails — centered above the stumps!
                const relPt = [xInCorridor(botY, 0.52 * offSign), botY];
                const pitchPt = [xInCorridor(pitchY, pitchNorm), pitchY];
                const impPt = [xInCorridor(creaseY, impNorm), creaseY];
                const wktY = isOut
                    ? stumpBaseY - 18 // Middle height of stumps
                    : isUmp
                        ? stumpTopY + 10 // Clipping upper bail edge
                        : overStumps
                            ? stumpTopY - 10 // Just clearing over the bails!
                            : stumpBaseY - 20; // Narrow miss beside stump height
                const wktPt = [xInCorridor(stumpBaseY, wktNorm), wktY];
                // Animate release -> pitch -> impact (0..0.52)
                const preU = clamp(t / 0.52, 0, 1);
                ctx.strokeStyle = '#38bdf8';
                ctx.lineWidth = 4;
                ctx.beginPath();
                ctx.moveTo(relPt[0], relPt[1]);
                if (preU < 0.55) {
                    const u = preU / 0.55;
                    ctx.lineTo(lerp(relPt[0], pitchPt[0], u), lerp(relPt[1], pitchPt[1], u));
                }
                else {
                    ctx.lineTo(pitchPt[0], pitchPt[1]);
                    const u = (preU - 0.55) / 0.45;
                    ctx.lineTo(lerp(pitchPt[0], impPt[0], u), lerp(pitchPt[1], impPt[1], u));
                }
                ctx.stroke();
                // Bounce ring marker at Pitch point
                if (preU >= 0.55) {
                    ctx.fillStyle = pitchOutsideLeg ? '#22c55e' : '#ffffff';
                    ctx.strokeStyle = pitchOutsideLeg ? '#15803d' : '#0284c7';
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.arc(pitchPt[0], pitchPt[1], 6, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();
                }
                // Predictive Hawk-Eye projection (impact -> wickets, 0.50..0.82)
                if (t >= 0.50) {
                    const projColor = isOut ? '#ef4444' : isUmp ? '#f59e0b' : '#22c55e';
                    const projU = clamp((t - 0.50) / 0.30, 0, 1);
                    const curWX = lerp(impPt[0], wktPt[0], projU);
                    const curWY = lerp(impPt[1], wktPt[1], projU);
                    ctx.strokeStyle = projColor;
                    ctx.lineWidth = 6;
                    ctx.setLineDash([5, 3]);
                    ctx.beginPath();
                    ctx.moveTo(impPt[0], impPt[1]);
                    ctx.lineTo(curWX, curWY);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    // Impact marker on pad/crease
                    ctx.fillStyle = impOutsideOff ? '#22c55e' : impUmp ? '#f59e0b' : '#ef4444';
                    ctx.beginPath();
                    ctx.arc(impPt[0], impPt[1], 7, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                    // Final projected ball at stumps plane
                    ctx.fillStyle = projColor;
                    ctx.beginPath();
                    ctx.arc(curWX, curWY, 7.5, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                    // Label near outcome
                    if (projU >= 0.92) {
                        ctx.fillStyle = projColor;
                        ctx.font = 'bold 9px sans-serif';
                        ctx.textAlign = 'center';
                        const tag = isOut ? 'HITTING!' : isUmp ? 'CLIPPING' : overStumps ? 'HIGH!' : missingLeg ? 'DOWN LEG' : 'MISSING OFF';
                        ctx.fillText(tag, clamp(wktPt[0], px + 36, px + pw - 36), Math.max(py + 29, wktY - 12));
                    }
                }
            }
            // Right TV review panel (UltraEdge + Verdict)
            roundRect(ctx, 274, FIELD_Y + 14, 268, FIELD_H - 28, 10);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
            ctx.strokeStyle = 'rgba(148,163,184,0.45)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#38bdf8';
            ctx.font = 'bold 12px sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText('ULTRAEDGE & HAWK-EYE TELEMETRY', 292, FIELD_Y + 34);
            // Snicko status badge inside waveform header
            ctx.textAlign = 'right';
            ctx.font = 'bold 9.5px sans-serif';
            ctx.fillStyle = det.ultraEdgeSpike ? '#fbbf24' : '#22c55e';
            ctx.fillText(det.ultraEdgeSpike ? 'SPIKE DETECTED' : 'FLAT LINE • NO BAT', 524, FIELD_Y + 50);
            ctx.textAlign = 'left';
            // Animated snicko wave
            ctx.strokeStyle = det.ultraEdgeSpike ? '#f59e0b' : '#34d399';
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (let x = 292; x <= 524; x += 6) {
                const spike = det.ultraEdgeSpike && Math.abs(x - 408) < 12
                    ? Math.sin((x + f * 3) * 0.9) * 16
                    : Math.sin(x + f) * 1.8;
                const wy = FIELD_Y + 70 + spike;
                if (x === 292)
                    ctx.moveTo(x, wy);
                else
                    ctx.lineTo(x, wy);
            }
            ctx.stroke();
            const rows = isCaughtBehind
                ? [
                    ['DELIVERY', det.pitching, t >= 0.25],
                    ['ULTRAEDGE', det.impact, t >= 0.48],
                    ['SNICKO', det.wickets, t >= 0.70],
                ]
                : det.ultraEdgeSpike
                    ? [
                        ['ULTRAEDGE', 'SPIKE DETECTED', t >= 0.25],
                        ['IMPACT', det.impact, t >= 0.48],
                        ['BALL TRACK', det.wickets, t >= 0.70],
                    ]
                    : [
                        ['PITCHING', det.pitching, t >= 0.25],
                        ['IMPACT', det.impact, t >= 0.48],
                        ['WICKETS', det.wickets, t >= 0.70],
                    ];
            rows.forEach(([lbl, val, show], idx) => {
                const ry2 = FIELD_Y + 104 + idx * 34;
                roundRect(ctx, 292, ry2, 232, 26, 6);
                ctx.fillStyle = '#1e293b';
                ctx.fill();
                ctx.fillStyle = '#94a3b8';
                ctx.font = 'bold 11px sans-serif';
                ctx.fillText(lbl, 304, ry2 + 13);
                ctx.textAlign = 'right';
                ctx.fillStyle = show
                    ? val.includes('OUTSIDE') ||
                        val.includes('MISSING') ||
                        val.includes('OVER') ||
                        val.includes('FLAT') ||
                        val.includes('NO BAT') ||
                        val.includes('INSIDE EDGE') ||
                        val.includes('NOT REQUIRED')
                        ? '#22c55e'
                        : val.includes('HITTING') || val.includes('CLEAN') || val.includes('BAT EDGE')
                            ? '#ef4444'
                            : '#fbbf24'
                    : '#475569';
                ctx.fillText(show ? val : 'TRACKING...', 512, ry2 + 13);
                ctx.textAlign = 'left';
            });
            if (t >= 0.72) {
                const verdictColor = det.verdict === 'OUT' ? '#dc2626' : det.verdict === "UMPIRE'S CALL" ? '#d97706' : '#16a34a';
                roundRect(ctx, 292, FIELD_Y + 212, 232, 34, 8);
                ctx.fillStyle = verdictColor;
                ctx.fill();
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 16px sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText(`DECISION: ${det.verdict}`, 408, FIELD_Y + 229);
            }
            ctx.restore();
        }
        else if (input.kind === 'RAIN_DELAY') {
            // Covers sliding over center pitch + storm rain streaks
            const coverU = clamp(t * 1.4, 0, 1);
            const coverW = 36;
            const maxCoverH = pitchH + 14;
            const curH = maxCoverH * coverU;
            ctx.fillStyle = 'rgba(37, 99, 235, 0.85)';
            ctx.fillRect(cx - coverW / 2, cy - maxCoverH / 2, coverW, curH);
            ctx.strokeStyle = '#93c5fd';
            ctx.lineWidth = 2;
            ctx.strokeRect(cx - coverW / 2, cy - maxCoverH / 2, coverW, curH);
            // Rain streaks
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
            ctx.lineWidth = 1.4;
            for (let i = 0; i < 48; i++) {
                const rx2 = (i * 53 + f * 17) % GIF_W;
                const ry2 = FIELD_Y + ((i * 37 + f * 29) % FIELD_H);
                ctx.beginPath();
                ctx.moveTo(rx2, ry2);
                ctx.lineTo(rx2 - 5, ry2 + 12);
                ctx.stroke();
            }
            ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
            ctx.fillRect(0, FIELD_Y, GIF_W, FIELD_H);
            roundRect(ctx, cx - 125, FIELD_Y + 18, 250, 32, 8);
            ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
            ctx.fill();
            ctx.fillStyle = '#38bdf8';
            ctx.font = 'bold 14px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('RAIN DELAY — DLS CHECK', cx, FIELD_Y + 34);
        }
        else if (input.kind === 'FIELD_CHANGE') {
            // Animated 2D transition showing each fielder smoothly walking to new preset coordinate
            const easeU = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
            drawPlayerDot(ctx, cx, cy - pitchH * 0.56, input.bowlingColor || '#dc2626', '#f59e0b', 5.5, 'WK');
            drawPlayerDot(ctx, cx - 6 * xSign, cy + pitchH * 0.48, input.bowlingColor || '#dc2626', '#ffffff', 5.5, 'BOWL');
            drawPlayerDot(ctx, strikerPos[0], strikerPos[1], input.battingColor || '#2563eb', '#fbbf24', 6, 'BAT*');
            drawPlayerDot(ctx, cx + 10 * xSign, cy + pitchH * 0.25, input.battingColor || '#2563eb', '#e2e8f0', 5);
            for (let i = 0; i < effField.spots.length; i++) {
                const spTo = effField.spots[i];
                const spFrom = fromField.spots[i] || spTo;
                const [x0, y0] = normToGroundPx(spFrom.nx * xSign, spFrom.ny, cx, cy, rx, ry);
                const [x1, y1] = normToGroundPx(spTo.nx * xSign, spTo.ny, cx, cy, rx, ry);
                const moved = Math.hypot(x1 - x0, y1 - y0) > 12;
                if (moved) {
                    ctx.save();
                    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
                    ctx.lineWidth = 1.8;
                    ctx.setLineDash([4, 3]);
                    ctx.beginPath();
                    ctx.moveTo(x0, y0);
                    ctx.lineTo(x1, y1);
                    ctx.stroke();
                    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
                    ctx.setLineDash([]);
                    ctx.beginPath();
                    ctx.arc(x0, y0, 4.5, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }
                const curX = lerp(x0, x1, easeU);
                const curY = lerp(y0, y1, easeU);
                const lbl = t >= 0.45 ? spTo.label : spFrom.label;
                drawPlayerDot(ctx, curX, curY, input.bowlingColor || '#dc2626', moved ? '#fbbf24' : '#ffffff', 6, lbl);
            }
        }
        else if (input.kind === 'LBW_APPEAL') {
            // Bowler runs up (0..0.30), ball hits pad or keeper glove (0.30..0.58), tense HOWZAT appeal (0.58..1.0)
            const bowlT = clamp(t / 0.30, 0, 1);
            const bx = lerp(bowlerStart[0], bowlerRelease[0], bowlT);
            const by = lerp(bowlerStart[1], bowlerRelease[1], bowlT);
            effField.spots.forEach((sp) => {
                const [fx0, fy0] = normToGroundPx(sp.nx * xSign, sp.ny, cx, cy, rx, ry);
                drawPlayerDot(ctx, fx0, fy0, input.bowlingColor || '#dc2626', '#ffffff', 5.2);
            });
            drawPlayerDot(ctx, cx, cy - pitchH * 0.56, input.bowlingColor || '#dc2626', '#f59e0b', 5.8);
            drawPlayerDot(ctx, cx + 10 * xSign, cy + pitchH * 0.25, input.battingColor || '#2563eb', '#e2e8f0', 5);
            drawPlayerDot(ctx, bx, by, input.bowlingColor || '#dc2626', '#a855f7', 6);
            drawPlayerDot(ctx, strikerPos[0], strikerPos[1], input.battingColor || '#2563eb', '#fbbf24', 6.5);
            let ballX = bx;
            let ballY = by;
            if (t >= 0.30) {
                const u = clamp((t - 0.30) / 0.28, 0, 1);
                ballX = lerp(bowlerRelease[0], targetPt[0], u);
                ballY = lerp(bowlerRelease[1], targetPt[1], u);
                // Pitching & seam track line
                ctx.save();
                ctx.strokeStyle = '#a855f7';
                ctx.lineWidth = 2.2;
                ctx.beginPath();
                ctx.moveTo(bowlerRelease[0], bowlerRelease[1]);
                ctx.lineTo(ballX, ballY);
                ctx.stroke();
                ctx.restore();
            }
            ctx.save();
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#7c3aed';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(ballX, ballY, 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
            if (t >= 0.58) {
                const pulse = (t - 0.58) / 0.42;
                const burstR = lerp(8, 28, pulse);
                ctx.save();
                ctx.strokeStyle = '#a855f7';
                ctx.lineWidth = 2.8;
                ctx.beginPath();
                ctx.arc(targetPt[0], targetPt[1], burstR, 0, Math.PI * 2);
                ctx.stroke();
                const popX = clamp(targetPt[0] - 46, 8, GIF_W - 100);
                const popY = clamp(targetPt[1] - 32, FIELD_Y + 8, FIELD_Y + FIELD_H - 26);
                roundRect(ctx, popX, popY, 92, 22, 6);
                ctx.fillStyle = '#7c3aed';
                ctx.fill();
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 11px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(input.subKind === 'CAUGHT_BEHIND' ? 'EDGE?! APPEAL!' : 'HOWZAT?!', popX + 46, popY + 11);
                ctx.restore();
            }
        }
        else {
            // Standard match play: Bowler runs up (0..0.28), release -> bat (0.28..0.48), shot/wicket (0.48..1.0)
            const bowlT = clamp(t / 0.28, 0, 1);
            const bx = lerp(bowlerStart[0], bowlerRelease[0], bowlT);
            const by = lerp(bowlerStart[1], bowlerRelease[1], bowlT);
            // Draw fielders (using mirrored off/leg for LHB and highlighting active catcher on CAUGHT)
            effField.spots.forEach((sp, idx) => {
                const [fx0, fy0] = normToGroundPx(sp.nx * xSign, sp.ny, cx, cy, rx, ry);
                let fx = fx0;
                let fy = fy0;
                const isCatcher = input.kind === 'WICKET' && input.subKind === 'CAUGHT' && idx === catchSpotIdx;
                if (isCatcher && t > 0.52) {
                    const cu = clamp((t - 0.52) / 0.36, 0, 1);
                    fx = lerp(fx0, targetPt[0], cu * 0.45);
                    fy = lerp(fy0, targetPt[1], cu * 0.45);
                }
                else if (input.kind === 'FOUR' && t > 0.55) {
                    const dist = Math.hypot(fx0 - targetPt[0], fy0 - targetPt[1]);
                    if (dist < 110) {
                        const cu = clamp((t - 0.55) / 0.4, 0, 1);
                        fx = lerp(fx0, targetPt[0], cu * 0.45);
                        fy = lerp(fy0, targetPt[1], cu * 0.45);
                    }
                }
                drawPlayerDot(ctx, fx, fy, input.bowlingColor || '#dc2626', isCatcher ? '#fbbf24' : '#ffffff', isCatcher ? 6.5 : 5.5, isCatcher ? sp.label : undefined);
            });
            // Keeper & non-striker & striker & bowler
            drawPlayerDot(ctx, cx, cy - pitchH * 0.56, input.bowlingColor || '#dc2626', '#f59e0b', 5.5);
            drawPlayerDot(ctx, cx + 10 * xSign, cy + pitchH * 0.25, input.battingColor || '#2563eb', '#e2e8f0', 5);
            drawPlayerDot(ctx, bx, by, input.bowlingColor || '#dc2626', '#ffffff', 6);
            drawPlayerDot(ctx, strikerPos[0], strikerPos[1], input.battingColor || '#2563eb', '#fbbf24', 6.5);
            // Compute ball position
            let ballX = bx;
            let ballY = by;
            let ballRadius = 4;
            if (t >= 0.28 && t < 0.48) {
                const u = (t - 0.28) / 0.2;
                ballX = lerp(bowlerRelease[0], strikerPos[0], u);
                ballY = lerp(bowlerRelease[1], strikerPos[1], u);
            }
            else if (t >= 0.48) {
                const u = (t - 0.48) / 0.52;
                ballX = lerp(strikerPos[0], targetPt[0], u);
                ballY = lerp(strikerPos[1], targetPt[1], u);
                if (input.kind === 'SIX') {
                    ballRadius = 4 + Math.sin(u * Math.PI) * 3.8;
                }
                // Comet shot trail
                ctx.save();
                ctx.strokeStyle = input.kind === 'WICKET' ? '#ef4444' : input.kind === 'SIX' ? '#fbbf24' : '#38bdf8';
                ctx.lineWidth = input.kind === 'SIX' ? 3 : 2;
                ctx.setLineDash(input.kind === 'SIX' ? [] : [4, 4]);
                ctx.beginPath();
                ctx.moveTo(strikerPos[0], strikerPos[1]);
                ctx.lineTo(ballX, ballY);
                ctx.stroke();
                ctx.restore();
            }
            // Draw crisp cricket ball
            ctx.save();
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(ballX, ballY, ballRadius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
            // Climax starburst / stumps shatter
            if (t >= 0.78) {
                const burstR = lerp(8, 22, (t - 0.78) / 0.22);
                ctx.save();
                ctx.strokeStyle = input.kind === 'WICKET' ? '#ef4444' : '#fbbf24';
                ctx.lineWidth = 2.5;
                ctx.beginPath();
                ctx.arc(targetPt[0], targetPt[1], burstR, 0, Math.PI * 2);
                ctx.stroke();
                const popLabel = input.kind === 'SIX' ? '6!' : input.kind === 'FOUR' ? '4!' : 'OUT!';
                const popX = clamp(targetPt[0] - 24, 8, GIF_W - 56);
                const popY = clamp(targetPt[1] - 32, FIELD_Y + 6, FIELD_Y + FIELD_H - 26);
                roundRect(ctx, popX, popY, 48, 20, 5);
                ctx.fillStyle = input.kind === 'WICKET' ? '#dc2626' : input.kind === 'SIX' ? '#d97706' : '#0284c7';
                ctx.fill();
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 12px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(popLabel, popX + 24, popY + 10);
                ctx.restore();
            }
        }
        drawBottomGifTicker(ctx, input.tickerText);
        ctx.restore();
        const rgba = ctx.getImageData(0, 0, OUT_W, OUT_H).data;
        const needsGlobalPalette = !activePalette;
        if (!activePalette) {
            activePalette = buildStableClipPalette(rgba);
        }
        const index = applyPalette(rgba, activePalette, 'rgb444');
        const delay = f === frameCount - 1 ? endDelayMs : frameDelayMs;
        enc.writeFrame(index, OUT_W, OUT_H, needsGlobalPalette ? { palette: activePalette, delay } : { delay });
        await yieldToEventLoop();
    }
    return activePalette || ACCENT_PALETTE_RGBS;
}
export async function renderCricketEventGif(input) {
    return withGifEncodeLock(async () => {
        const canvas = (sharedGifCanvas ??= createCanvas(OUT_W, OUT_H));
        const ctx = canvas.getContext('2d');
        const ground = getGroundLayer(GIF_W, FIELD_H);
        const enc = GIFEncoder();
        const frames = input.kind === 'DRS_REVIEW' ? 11 : 9;
        await encodeCricketClipToEncoder(enc, ctx, ground, input, frames, 110, 820, null);
        enc.finish();
        return Buffer.from(enc.bytes());
    });
}
/**
 * Stitches key highlights of an over sequentially into a lightweight animated GIF reel
 * bounded strictly to keep CPU/RAM low on resource-constrained hosts.
 */
export async function renderOverHighlightReelGif(clips) {
    if (clips.length <= 1) {
        return renderCricketEventGif(clips[0]);
    }
    return withGifEncodeLock(async () => {
        const canvas = (sharedGifCanvas ??= createCanvas(OUT_W, OUT_H));
        const ctx = canvas.getContext('2d');
        const ground = getGroundLayer(GIF_W, FIELD_H);
        const enc = GIFEncoder();
        const capped = clips.slice(0, 2);
        const clipFrames = 8;
        let globalPalette = null;
        for (let i = 0; i < capped.length; i++) {
            if (i > 0) {
                globalPalette = await drawReelTransitionSlate(enc, ctx, capped[i], i, capped.length, globalPalette);
            }
            const isLastClip = i === capped.length - 1;
            globalPalette = await encodeCricketClipToEncoder(enc, ctx, ground, capped[i], clipFrames, 105, isLastClip ? 820 : 520, globalPalette);
        }
        enc.finish();
        return Buffer.from(enc.bytes());
    });
}
