import { GlobalFonts } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import { getRobotoBoldFontPath } from '../utils/teamAssets.js';
let fontsDone = false;
export function ensureRendererFonts() {
    if (fontsDone)
        return;
    fontsDone = true;
    const candidates = [
        getRobotoBoldFontPath(),
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    ].filter((x) => Boolean(x));
    for (const p of candidates) {
        if (fs.existsSync(p)) {
            try {
                GlobalFonts.registerFromPath(p, 'Roboto');
                GlobalFonts.registerFromPath(p, 'sans-serif');
                GlobalFonts.registerFromPath(p, 'Arial');
            }
            catch { }
        }
    }
    const fontDirs = [
        path.join(process.cwd(), 'assets', 'fonts'),
        path.join(import.meta.dirname, '..', '..', 'assets', 'fonts'),
    ];
    for (const dir of fontDirs) {
        if (!fs.existsSync(dir))
            continue;
        const uprightFonts = ['NotoSerif-Regular.ttf', 'NotoSerif-Bold.ttf'];
        for (const file of uprightFonts) {
            const full = path.join(dir, file);
            if (fs.existsSync(full)) {
                try {
                    GlobalFonts.registerFromPath(full, 'NotoSerif');
                    GlobalFonts.registerFromPath(full, 'Georgia');
                    GlobalFonts.registerFromPath(full, 'serif');
                }
                catch { }
            }
        }
        const italicFile = path.join(dir, 'NotoSerif-Italic.ttf');
        if (fs.existsSync(italicFile)) {
            try {
                GlobalFonts.registerFromPath(italicFile, 'NotoSerifItalic');
            }
            catch { }
        }
        break;
    }
}
export function roundRect(ctx, x, y, w, h, r) {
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
export function cleanCanvasText(str) {
    if (!str)
        return '';
    return str
        .replace(/\u2022/g, '·')
        .normalize('NFKD')
        .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
        .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
        .replace(/[\u2013\u2014\u2015]/g, '-')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}
export function truncateText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth)
        return text;
    let s = text;
    while (s.length > 0 && ctx.measureText(`${s}...`).width > maxWidth) {
        s = s.slice(0, -1);
    }
    return `${s}...`;
}
export function drawCircularPortrait(ctx, img, cx, cy, r, fallbackLetter, ringColor = '#facc15') {
    if (img) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        const aspect = img.width / img.height;
        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;
        if (aspect > 1) {
            sw = img.height;
            sx = (img.width - sw) / 2;
        }
        else if (aspect < 1) {
            sh = img.width;
            sy = Math.max(0, Math.min(img.height * 0.06, img.height - sh));
        }
        ctx.drawImage(img, sx, sy, sw, sh, cx - r, cy - r, r * 2, r * 2);
        ctx.restore();
    }
    else {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.font = `bold ${Math.round(r * 0.9)}px Roboto, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText((fallbackLetter[0] || 'P').toUpperCase(), cx, cy);
        ctx.restore();
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
}
export function drawContainedLogo(ctx, img, cx, cy, size, fallbackText) {
    if (img) {
        ctx.save();
        const aspect = img.width / img.height;
        let w = size;
        let h = size;
        if (aspect > 1)
            h = size / aspect;
        else if (aspect < 1)
            w = size * aspect;
        ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
        ctx.restore();
        return;
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(234, 179, 8, 0.22)';
    ctx.fill();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.font = `bold ${Math.round(size * 0.36)}px Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fallbackText.slice(0, 4), cx, cy);
    ctx.restore();
}
