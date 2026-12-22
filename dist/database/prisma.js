// @ts-nocheck
import { PrismaClient } from '../../generated/prisma/client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
let rawConn = process.env.DATABASE_URL || 'postgres://localhost:5432/defaultdb';
if (!rawConn.includes('schema=')) {
    rawConn += (rawConn.includes('?') ? '&' : '?') + 'schema=cricverse';
}
const connectionString = rawConn;
const pool = new pg.Pool({
    connectionString,
    ssl: connectionString.includes('localhost') ? false : { rejectUnauthorized: false },
    max: 6,
    min: 0,
    idleTimeoutMillis: 18_000,
    maxUses: 7_500,
    connectionTimeoutMillis: 15_000,
    query_timeout: 20_000,
    statement_timeout: 25_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    application_name: 'cricverse',
    options: '-c search_path=cricverse,public',
});
pool.on('error', (err) => {
    console.warn('Unexpected error on idle pg client pool', err);
});
const adapter = new PrismaPg(pool, { schema: 'cricverse' });
export const prisma = new PrismaClient({
    adapter,
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
    log: ['error'],
});
