import { logger } from '../utils/logger.js';
let keepAliveInterval = null;
export function resolveKeepAliveUrl() {
    const explicit = process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL;
    if (explicit && explicit.trim().length > 0) {
        return explicit.trim().replace(/\/+$/, '') + '/';
    }
    if (process.env.ENABLE_RENDER_KEEPALIVE === 'true') {
        if (process.env.NODE_ENV === 'development') {
            const port = process.env.PORT || '3001';
            return `http://127.0.0.1:${port}/`;
        }
        return 'https://cricverse-7nuc.onrender.com/';
    }
    return null;
}
export async function pingHealthEndpoint(targetUrl) {
    const start = Date.now();
    try {
        const response = await fetch(targetUrl, {
            method: 'GET',
            headers: {
                'User-Agent': 'CricVerse-KeepAlive-Worker/1.0',
                'Cache-Control': 'no-cache',
            },
            signal: AbortSignal.timeout(15_000), // 15-second timeout
        });
        const latencyMs = Date.now() - start;
        if (response.ok) {
            return { success: true, status: response.status, latencyMs };
        }
        const text = await response.text().catch(() => '');
        return {
            success: false,
            status: response.status,
            latencyMs,
            error: `HTTP ${response.status}: ${text.slice(0, 150)}`,
        };
    }
    catch (err) {
        const latencyMs = Date.now() - start;
        return {
            success: false,
            status: 0,
            latencyMs,
            error: err?.message || String(err),
        };
    }
}
/**
 * Starts the automated keep-alive self-ping loop.
 * Runs every 9 minutes (540,000 ms) to keep Render Web Service active and prevent sleeping.
 */
export function startKeepAliveWorker(intervalMs = 9 * 60 * 1000) {
    if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
    }
    const targetUrl = resolveKeepAliveUrl();
    if (!targetUrl) {
        logger.info('Render keep-alive worker skipped (no KEEP_ALIVE_URL / RENDER_EXTERNAL_URL set; native host uptime active)');
        return;
    }
    logger.info({ targetUrl, intervalMinutes: Math.round(intervalMs / 60000) }, 'Starting CricVerse Keep-Alive self-pinger (9min interval)');
    // Perform initial ping 60 seconds after startup (after Render deploy finishes routing)
    const initTimer = setTimeout(async () => {
        const res = await pingHealthEndpoint(targetUrl);
        if (res.success) {
            logger.info({ targetUrl, latencyMs: res.latencyMs }, 'Initial keep-alive health ping successful');
        }
        else {
            logger.warn({ targetUrl, error: res.error }, 'Initial keep-alive health ping encountered an issue');
        }
    }, 60_000);
    initTimer.unref();
    // Set recurring 9-minute interval
    keepAliveInterval = setInterval(async () => {
        const res = await pingHealthEndpoint(targetUrl);
        if (res.success) {
            logger.info({ targetUrl, latencyMs: res.latencyMs }, 'Keep-alive self-ping successful (Render active 24/7)');
        }
        else {
            logger.warn({ targetUrl, error: res.error }, 'Keep-alive self-ping failed');
        }
    }, intervalMs);
    keepAliveInterval.unref();
}
export function stopKeepAliveWorker() {
    if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
        logger.info('Keep-alive worker stopped');
    }
}
