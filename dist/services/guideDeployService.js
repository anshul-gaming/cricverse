import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, } from 'discord.js';
import { CRICVERSE_BEGINNER_SECTIONS, CRICVERSE_CONCISE_QUICK_GUIDE, } from '../docs/guideContent.js';
function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
function splitIntoSafeMessages(rawMessages, maxLen = 1900) {
    const out = [];
    for (const msg of rawMessages) {
        if (msg.length <= maxLen) {
            out.push(msg);
            continue;
        }
        const lines = msg.split('\n');
        let buf = '';
        for (const line of lines) {
            if ((buf ? `${buf}\n${line}` : line).length > maxLen) {
                if (buf)
                    out.push(buf);
                buf = line;
            }
            else {
                buf = buf ? `${buf}\n${line}` : line;
            }
        }
        if (buf)
            out.push(buf);
    }
    return out;
}
/**
 * Replaces plain-text `#channel-slug` tokens with clickable `<#id>` Discord mentions.
 */
export function resolveGuildChannelMentions(text, guild) {
    const slugMap = new Map();
    for (const ch of guild.channels.cache.values()) {
        if (ch.type !== ChannelType.GuildText)
            continue;
        const norm = ch.name
            .replace(/^[^a-zA-Z0-9]+/u, '')
            .split(/[』┆]/u)
            .pop()
            .toLowerCase()
            .replace(/[^a-z0-9-]/g, '');
        if (norm)
            slugMap.set(norm, ch.id);
    }
    return text
        .replace(/#rules\b/g, () => (slugMap.get('rules') ? `<#${slugMap.get('rules')}>` : '#rules'))
        .replace(/#manager-application\b/g, () => slugMap.get('manager-application') ? `<#${slugMap.get('manager-application')}>` : '#manager-application')
        .replace(/#auction-hall\b/g, () => slugMap.get('auction-hall') ? `<#${slugMap.get('auction-hall')}>` : '#auction-hall')
        .replace(/#player-trades\b/g, () => slugMap.get('player-trades') ? `<#${slugMap.get('player-trades')}>` : '#player-trades')
        .replace(/#calendar\b/g, () => (slugMap.get('calendar') ? `<#${slugMap.get('calendar')}>` : '#calendar'))
        .replace(/#how-to-play\b/g, () => slugMap.get('how-to-play') ? `<#${slugMap.get('how-to-play')}>` : '#how-to-play')
        .replace(/#bot-commands\b/g, () => slugMap.get('bot-commands') ? `<#${slugMap.get('bot-commands')}>` : '#bot-commands');
}
/**
 * BTFW-style Discord Beginner Guide & Quick Start publisher:
 * clears target guide channel (#how-to-play / #beginner-guide), posts the 6 Detailed Chapters,
 * posts the Concise 60-Second Quick Start, and appends a Clickable Message Jump Directory at the bottom.
 */
export async function postLinkedBeginnerGuideToChannel(guild, targetChannel) {
    const ch = targetChannel ||
        guild.channels.cache.find((c) => c.type === ChannelType.GuildText &&
            ['beginner-guide', 'how-to-play', 'faq'].some((slug) => c.name.toLowerCase().includes(slug)));
    if (!ch) {
        throw new Error('Could not find #how-to-play or #beginner-guide channel.');
    }
    const msgs = await ch.messages.fetch({ limit: 50 }).catch(() => null);
    if (msgs) {
        for (const m of msgs.values()) {
            const hasTicketBtn = m.components.some((r) => Array.isArray(r?.components) && r.components.some((c) => c.customId === 'create_ticket'));
            if (hasTicketBtn)
                continue;
            if (m.author.bot || m.author.id === guild.client.user?.id) {
                await m.delete().catch(() => { });
            }
        }
    }
    const makeUrl = (msgId) => `https://discord.com/channels/${guild.id}/${ch.id}/${msgId}`;
    let sentCount = 0;
    const sectionLinks = [];
    for (const sec of CRICVERSE_BEGINNER_SECTIONS) {
        const resolved = resolveGuildChannelMentions(sec.content, guild);
        const chunks = splitIntoSafeMessages([resolved], 1900);
        let firstId = '';
        for (const chunk of chunks) {
            const sent = await ch.send({ content: chunk });
            if (!firstId)
                firstId = sent.id;
            sentCount++;
            await sleep(450);
        }
        sectionLinks.push({ title: sec.title, url: makeUrl(firstId) });
    }
    const shortResolved = resolveGuildChannelMentions(CRICVERSE_CONCISE_QUICK_GUIDE, guild);
    const shortChunks = splitIntoSafeMessages([shortResolved], 1900);
    let shortUrl = '';
    for (const chunk of shortChunks) {
        const sent = await ch.send({ content: chunk });
        if (!shortUrl)
            shortUrl = makeUrl(sent.id);
        sentCount++;
        await sleep(450);
    }
    const directoryText = [
        '## 📘 CRICVERSE BEGINNER GUIDE & DIRECTORY',
        '> *Pick any **Detailed Chapter** above, jump to the **⚡ 60-Second Quick Start**, or browse `COMMANDS.md` / run `/guide` anywhere!*',
        '',
        '**Detailed Franchise Chapters**',
        ...sectionLinks.map((s) => `• **[${s.title}](${s.url})**`),
        '',
        `**🚀 Newbies Start Here:** **[⚡ 60-Second Quick Start](${shortUrl})** • Interactive Browser: \`/guide\``,
    ].join('\n');
    for (const chunk of splitIntoSafeMessages([directoryText], 1900)) {
        await ch.send({ content: chunk });
        sentCount++;
        await sleep(350);
    }
    return { count: sentCount, channelName: ch.name, channelId: ch.id };
}
export function buildGuidePanelPayload(sectionKey = 'QUICK', guild) {
    const sec = CRICVERSE_BEGINNER_SECTIONS.find((s) => s.key === sectionKey);
    const rawText = sec ? sec.content : CRICVERSE_CONCISE_QUICK_GUIDE;
    const text = guild ? resolveGuildChannelMentions(rawText, guild) : rawText;
    const embed = new EmbedBuilder()
        .setColor(sec ? '#38BDF8' : '#F59E0B')
        .setTitle(sec ? `📘 ${sec.title}` : '⚡ CricVerse — 60-Second Beginner Guide')
        .setDescription(text.slice(0, 4000))
        .setFooter({ text: 'CricVerse Beginner Guide • All commands support both /Slash and -Prefix' });
    const row1 = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId('guide:tab:QUICK')
        .setLabel('60s Quick Start')
        .setEmoji('⚡')
        .setStyle(!sec ? ButtonStyle.Primary : ButtonStyle.Secondary), ...CRICVERSE_BEGINNER_SECTIONS.slice(0, 3).map((s) => new ButtonBuilder()
        .setCustomId(`guide:tab:${s.key}`)
        .setLabel(s.label)
        .setEmoji(s.emoji)
        .setStyle(sectionKey === s.key ? ButtonStyle.Primary : ButtonStyle.Secondary)));
    const row2 = new ActionRowBuilder().addComponents(...CRICVERSE_BEGINNER_SECTIONS.slice(3, 6).map((s) => new ButtonBuilder()
        .setCustomId(`guide:tab:${s.key}`)
        .setLabel(s.label)
        .setEmoji(s.emoji)
        .setStyle(sectionKey === s.key ? ButtonStyle.Primary : ButtonStyle.Secondary)));
    return { embeds: [embed], components: [row1, row2] };
}
