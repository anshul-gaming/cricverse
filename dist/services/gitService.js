import { EmbedBuilder } from 'discord.js';
import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
const execAsync = promisify(exec);
const BACKUP_FILE = path.join(process.cwd(), '.cricverse_last_commit');
const MASTER_ADMIN = '478599245276905495';
async function runCmd(cmd, cwd = process.cwd()) {
    return await execAsync(cmd, { cwd });
}
function isPrebuiltRuntimeHost(projectDir) {
    try {
        const pkgRaw = fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8');
        if (pkgRaw.includes('Using prebuilt dist'))
            return true;
    }
    catch { }
    return !fs.existsSync(path.join(projectDir, 'node_modules', 'typescript'));
}
export async function handleCricVerseGitPull(message, args) {
    if (message.author.id !== MASTER_ADMIN && !process.env.OWNER_ID?.includes(message.author.id)) {
        return await message.reply('❌ Unauthorized: Only the Bot Owner can trigger git updates.');
    }
    const statusMsg = await message.reply('🔄 **[CricVerse] Initiating Git Pull & Build Verification...**');
    let previousCommit = '';
    try {
        const projectDir = fs.existsSync(path.join(process.cwd(), 'package.json'))
            ? process.cwd()
            : (fs.existsSync(path.join(process.cwd(), 'cricverse', 'package.json')) ? path.join(process.cwd(), 'cricverse') : process.cwd());
        const prebuiltHost = isPrebuiltRuntimeHost(projectDir);
        const { stdout: headSha } = await runCmd('git rev-parse HEAD');
        previousCommit = headSha.trim();
        fs.writeFileSync(BACKUP_FILE, previousCommit, 'utf8');
        const targetBranch = args[0] || (prebuiltHost ? 'wispbyte' : 'main');
        await runCmd('git stash').catch(() => { });
        const { stdout: pullOut } = await runCmd(`git pull origin ${targetBranch}`);
        const { stdout: currentCommit } = await runCmd('git rev-parse --short HEAD');
        const { stdout: commitMessage } = await runCmd('git log -1 --pretty=%B');
        if (pullOut.includes('Already up to date.') && !args.includes('--force')) {
            return await statusMsg.edit(`✅ **CricVerse is already up to date** at commit \`${currentCommit.trim()}\`.`);
        }
        await statusMsg.edit(prebuiltHost
            ? `📥 **Pulled prebuilt commit \`${currentCommit.trim()}\`** (${targetBranch}): *"${commitMessage.trim()}"*\n⚙️ **Verifying prebuilt bundle...**`
            : `📥 **Pulled commit \`${currentCommit.trim()}\`**: *"${commitMessage.trim()}"*\n⚙️ **Validating Prisma types & TypeScript build...**`);
        try {
            if (prebuiltHost) {
                if (!fs.existsSync(path.join(projectDir, 'dist', 'index.js'))) {
                    throw new Error('Missing prebuilt dist/index.js after pull');
                }
            }
            else {
                await runCmd('npx prisma generate', projectDir);
                await runCmd('npx tsc', projectDir);
            }
        }
        catch (buildError) {
            const errorOutput = buildError.stderr || buildError.stdout || buildError.message || 'Build Error';
            await runCmd(`git reset --hard ${previousCommit}`);
            const failEmbed = new EmbedBuilder()
                .setColor('#ED4245')
                .setTitle('🚨 Build Verification Failed — CricVerse Auto-Rolled Back!')
                .setDescription(`Compilation failed on commit \`${currentCommit.trim()}\`.\n\n` +
                `**Safety Action**: Automatically restored to **\`${previousCommit.slice(0, 7)}\`**.\n` +
                `\`\`\`ts\n${errorOutput.slice(0, 1000)}\n\`\`\``)
                .setTimestamp();
            return await statusMsg.edit({ content: '', embeds: [failEmbed] });
        }
        const successEmbed = new EmbedBuilder()
            .setColor('#57F287')
            .setTitle('🚀 CricVerse Successfully Updated & Verified!')
            .addFields({ name: 'Previous Commit', value: `\`${previousCommit.slice(0, 7)}\``, inline: true }, { name: 'Active Commit', value: `\`${currentCommit.trim()}\``, inline: true }, { name: 'Message', value: `*${commitMessage.trim()}*` })
            .setFooter({ text: 'Restarting process...' })
            .setTimestamp();
        await statusMsg.edit({ content: '', embeds: [successEmbed] });
        setTimeout(() => {
            process.exit(0);
        }, 2000);
    }
    catch (err) {
        if (previousCommit) {
            await runCmd(`git reset --hard ${previousCommit}`).catch(() => { });
        }
        await statusMsg.edit(`❌ **Fatal Git Error:** \`\`\`${err.message}\`\`\``);
    }
}
export async function handleCricVerseGitPullBack(message) {
    if (message.author.id !== MASTER_ADMIN && !process.env.OWNER_ID?.includes(message.author.id)) {
        return await message.reply('❌ Unauthorized: Only the Bot Owner can trigger rollback.');
    }
    const statusMsg = await message.reply('⏪ **[CricVerse] Executing emergency rollback...**');
    try {
        let targetSha = '';
        if (fs.existsSync(BACKUP_FILE)) {
            targetSha = fs.readFileSync(BACKUP_FILE, 'utf8').trim();
        }
        const { stdout: headSha } = await runCmd('git rev-parse HEAD');
        const currentSha = headSha.trim();
        if (!targetSha || targetSha === currentSha) {
            const { stdout: prevSha } = await runCmd('git rev-parse HEAD~1');
            targetSha = prevSha.trim();
        }
        const projectDir = fs.existsSync(path.join(process.cwd(), 'package.json'))
            ? process.cwd()
            : (fs.existsSync(path.join(process.cwd(), 'cricverse', 'package.json')) ? path.join(process.cwd(), 'cricverse') : process.cwd());
        const prebuiltHost = isPrebuiltRuntimeHost(projectDir);
        await runCmd(`git reset --hard ${targetSha}`);
        if (prebuiltHost) {
            if (!fs.existsSync(path.join(projectDir, 'dist', 'index.js'))) {
                throw new Error('Missing prebuilt dist/index.js after rollback');
            }
        }
        else {
            await runCmd('npx prisma generate', projectDir);
            await runCmd('npx tsc', projectDir);
        }
        const { stdout: rolledCommit } = await runCmd('git rev-parse --short HEAD');
        const rollbackEmbed = new EmbedBuilder()
            .setColor('#FEE75C')
            .setTitle('⏪ Rollback Successful')
            .setDescription(`CricVerse restored to commit \`${rolledCommit.trim()}\`. Restarting...`)
            .setTimestamp();
        await statusMsg.edit({ content: '', embeds: [rollbackEmbed] });
        setTimeout(() => {
            process.exit(0);
        }, 2000);
    }
    catch (err) {
        await statusMsg.edit(`❌ **Rollback Error:** \`\`\`${err.message}\`\`\``);
    }
}
