import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');

function collectTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

const errors = [];
const warnings = [];
const files = collectTsFiles(SRC_DIR);

const HEAVY_MODELS = new Set([
  'cricketPlayer',
  'auctionLot',
  'teamRosterPlayer',
  'matchFixture',
  'playerTrade',
  'matchPrediction',
  'seasonPlayerStat',
]);

for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split(/\r?\n/);

  // 1. Check mutable dynamic Maps/Sets whose name indicates media/cache/buffer state for bounds
  const dynamicCacheRx = /^(?:export\s+)?(?:const|let)\s+(\w*(?:image|sprite|avatar|voter|buffer|bitmap|draft|payload|frame|canvas|texture|asset|cache)\w*(?:Cache|Map|Set)?)\s*=\s*new\s+(?:Map|Set)\s*(?:<[^>]+>)?\s*\(\s*\)/i;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(dynamicCacheRx);
    if (!m) continue;
    const varName = m[1];
    const dirFiles = fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.ts'));
    const siblingTexts = dirFiles.map((f) => fs.readFileSync(path.join(path.dirname(file), f), 'utf8'));
    const allTexts = [src, ...siblingTexts].join('\n');
    const isMutated = new RegExp(`\\b${varName}\\.(?:set|add)\\(|setBoundedMapEntry\\(\\s*${varName}\\b`).test(allTexts);
    if (!isMutated) continue;
    const hasEviction = new RegExp(
      `\\b${varName}\\.size\\s*[>=]|\\b${varName}\\.delete\\(|\\b${varName}\\.clear\\(|setBoundedMapEntry\\(\\s*${varName}\\b|MAX_\\w*|prune|expiresAt`,
      'i'
    ).test(allTexts);
    if (!hasEviction) {
      errors.push(`${rel}:${i + 1} — Unbounded mutable cache \`${varName}\` lacks size cap / eviction guard.`);
    }
  }

  // 2. Check bare findMany() on heavy Prisma models (without where, take, or select)
  const findManyRx = /prisma\.(\w+)\.findMany\(\s*(\{\s*\})?\s*\)/g;
  let fm;
  while ((fm = findManyRx.exec(src)) !== null) {
    const model = fm[1];
    if (HEAVY_MODELS.has(model)) {
      const lineNo = src.slice(0, fm.index).split(/\r?\n/).length;
      errors.push(`${rel}:${lineNo} — Unbounded \`prisma.${model}.findMany()\` missing \`select\`, \`take\`, or \`where\`.`);
    }
  }

  // 3. Check unstored setInterval handles or tight (<10s) polling intervals
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes('setInterval(')) continue;
    if (!/(?:const|let|var|=)\s*[\w.]+\s*=\s*setInterval\(/.test(line) && !/=\s*setInterval\(/.test(line)) {
      errors.push(`${rel}:${i + 1} — Unassigned \`setInterval(...)\` risks orphaned timer leaks.`);
    }
    const msMatch = line.match(/,\s*(\d[\d_]*)\s*\)/);
    if (msMatch) {
      const ms = Number(msMatch[1].replace(/_/g, ''));
      if (Number.isFinite(ms) && ms > 0 && ms < 10_000) {
        warnings.push(`${rel}:${i + 1} — Fast polling \`setInterval\` (${ms}ms < 10s); confirm CPU necessity.`);
      }
    }
  }
}

// 4. Verify database pool cap & build/start memory guard
const prismaPath = path.join(ROOT, 'src', 'database', 'prisma.ts');
if (fs.existsSync(prismaPath)) {
  const prismaSrc = fs.readFileSync(prismaPath, 'utf8');
  const poolMax = prismaSrc.match(/max:\s*(\d+)/);
  if (!poolMax || Number(poolMax[1]) > 8) {
    errors.push(`src/database/prisma.ts — pg.Pool \`max\` must remain safely bounded (<= 8 connections).`);
  }
}

const pkgPath = path.join(ROOT, 'package.json');
if (fs.existsSync(pkgPath)) {
  const pkgSrc = fs.readFileSync(pkgPath, 'utf8');
  if (!pkgSrc.includes('--max-old-space-size=')) {
    errors.push(`package.json — start/build scripts missing low-memory \`--max-old-space-size\` guard.`);
  }
}

if (warnings.length > 0) {
  console.log(`⚠️ Resource Safety Warnings (${warnings.length}):`);
  for (const w of warnings) console.log(`  - ${w}`);
}

if (errors.length > 0) {
  console.error(`❌ Resource Safety Guard FAILED (${errors.length} issue(s)):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`✅ Resource Safety Guard passed cleanly across ${files.length} src files (0 leaks, 0 unbounded heavy queries).`);
