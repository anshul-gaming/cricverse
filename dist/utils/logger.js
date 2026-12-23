import pino from 'pino';
// Avoid spawning a worker_thread for pino-pretty unless explicitly requested (saves ~40MB RSS on 512MB hosts like WispByte).
const usePretty = process.env.LOG_PRETTY === 'true' && process.env.NODE_ENV !== 'production';
export const logger = pino({
    level: process.env.LOG_LEVEL || 'info',
    transport: usePretty
        ? {
            target: 'pino-pretty',
            options: {
                colorize: true,
                translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
                ignore: 'pid,hostname',
            },
        }
        : undefined,
});
