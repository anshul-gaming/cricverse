import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Guild,
  PermissionFlagsBits,
  TextChannel,
} from 'discord.js';
import {
  CRICVERSE_BEGINNER_SECTIONS,
  CRICVERSE_CONCISE_QUICK_GUIDE,
} from '../docs/guideContent.js';
import {
  CRICVERSE_FULL_DOC_MESSAGES,
  CRICVERSE_OWNER_QUICK_START,
  CRICVERSE_OWNER_SECTIONS,
} from '../docs/ownerGuideContent.js';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function splitIntoSafeMessages(rawMessages: string[], maxLen = 1900): string[] {
  const out: string[] = [];
  for (const msg of rawMessages) {
    if (msg.length <= maxLen) {
      out.push(msg);
      continue;
    }
    const lines = msg.split('\n');
    let buf = '';
    for (const line of lines) {
      if ((buf ? `${buf}\n${line}` : line).length > maxLen) {
        if (buf) out.push(buf);
        buf = line;
      } else {
        buf = buf ? `${buf}\n${line}` : line;
      }
    }
    if (buf) out.push(buf);
  }
  return out;
}

/**
 * Replaces plain-text `#channel-slug` tokens with clickable `<#id>` Discord mentions.
 */
export function resolveGuildChannelMentions(text: string, guild: Guild): string {
  const slugMap = new Map<string, string>();
  for (const ch of guild.channels.cache.values()) {
    if (ch.type !== ChannelType.GuildText) continue;
    const norm = ch.name
      .replace(/^[^a-zA-Z0-9]+/u, '')
      .split(/[』┆]/u)
      .pop()!
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '');
    if (norm) slugMap.set(norm, ch.id);
  }

  return text
    .replace(/#rules\b/g, () => (slugMap.get('rules') ? `<#${slugMap.get('rules')}>` : '#rules'))
    .replace(/#manager-application\b/g, () =>
      slugMap.get('manager-application') ? `<#${slugMap.get('manager-application')}>` : '#manager-application'
    )
    .replace(/#auction-hall\b/g, () =>
      slugMap.get('auction-hall') ? `<#${slugMap.get('auction-hall')}>` : '#auction-hall'
    )
    .replace(/#player-trades\b/g, () =>
      slugMap.get('player-trades') ? `<#${slugMap.get('player-trades')}>` : '#player-trades'
    )
    .replace(/#calendar\b/g, () => (slugMap.get('calendar') ? `<#${slugMap.get('calendar')}>` : '#calendar'))
    .replace(/#how-to-play\b/g, () =>
      slugMap.get('how-to-play') ? `<#${slugMap.get('how-to-play')}>` : '#how-to-play'
    )
    .replace(/#bot-commands\b/g, () =>
      slugMap.get('bot-commands') ? `<#${slugMap.get('bot-commands')}>` : '#bot-commands'
    )
    .replace(/#owner-console\b/g, () =>
      slugMap.get('owner-console') ? `<#${slugMap.get('owner-console')}>` : '#owner-console'
    )
    .replace(/#documentation\b/g, () =>
      slugMap.get('documentation') ? `<#${slugMap.get('documentation')}>` : '#documentation'
    );
}

async function clearBotGuideMessages(ch: TextChannel, guild: Guild): Promise<void> {
  const msgs = await ch.messages.fetch({ limit: 60 }).catch(() => null);
  if (!msgs) return;
  for (const m of msgs.values()) {
    const hasTicketBtn = m.components.some(
      (r: any) => Array.isArray(r?.components) && r.components.some((c: any) => c.customId === 'create_ticket')
    );
    if (hasTicketBtn) continue;
    if (m.author.bot || m.author.id === guild.client.user?.id) {
      await m.delete().catch(() => {});
    }
  }
}

interface IndexedSectionInput {
  emoji?: string;
  title: string;
  content: string;
}

async function sendIndexedSections(
  ch: TextChannel,
  guild: Guild,
  items: IndexedSectionInput[]
): Promise<{ links: Array<{ emoji: string; title: string; url: string }>; sentCount: number }> {
  const makeUrl = (msgId: string) => `https://discord.com/channels/${guild.id}/${ch.id}/${msgId}`;
  const links: Array<{ emoji: string; title: string; url: string }> = [];
  let sentCount = 0;

  for (const item of items) {
    const resolved = resolveGuildChannelMentions(item.content, guild);
    const chunks = splitIntoSafeMessages([resolved], 1900);
    let firstId = '';
    for (const chunk of chunks) {
      const sent = await ch.send({ content: chunk });
      if (!firstId) firstId = sent.id;
      sentCount++;
      await sleep(450);
    }
    const cleanTitle = item.title
      .replace(/^[^\p{L}\p{N}]+/u, '')
      .replace(/\p{Extended_Pictographic}/gu, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    links.push({ emoji: item.emoji || '', title: cleanTitle, url: makeUrl(firstId) });
  }

  return { links, sentCount };
}

async function sendDirectoryChunks(ch: TextChannel, lines: string[]): Promise<number> {
  let sentCount = 0;
  for (const chunk of splitIntoSafeMessages([lines.join('\n')], 1900)) {
    await ch.send({ content: chunk });
    sentCount++;
    await sleep(350);
  }
  return sentCount;
}

/**
 * BTFW-style Discord Beginner Guide & Quick Start publisher:
 * clears target guide channel (#how-to-play / #beginner-guide), posts the 6 Detailed Chapters,
 * posts the Concise 60-Second Quick Start, and appends a Clickable Message Jump Directory at the bottom.
 */
export async function postLinkedBeginnerGuideToChannel(
  guild: Guild,
  targetChannel?: TextChannel
): Promise<{ count: number; channelName: string; channelId: string }> {
  const ch =
    targetChannel ||
    (guild.channels.cache.find(
      (c) =>
        c.type === ChannelType.GuildText &&
        ['beginner-guide', 'how-to-play', 'faq'].some((slug) => c.name.toLowerCase().includes(slug))
    ) as TextChannel | undefined);

  if (!ch) {
    throw new Error('Could not find #how-to-play or #beginner-guide channel.');
  }

  await clearBotGuideMessages(ch, guild);

  const { links: sectionLinks, sentCount: chaptersCount } = await sendIndexedSections(
    ch,
    guild,
    CRICVERSE_BEGINNER_SECTIONS
  );
  const { links: quickLinks, sentCount: quickCount } = await sendIndexedSections(ch, guild, [
    { emoji: '⚡', title: '60-Second Quick Start', content: CRICVERSE_CONCISE_QUICK_GUIDE },
  ]);
  const shortUrl = quickLinks[0]?.url || '';
  let sentCount = chaptersCount + quickCount;

  sentCount += await sendDirectoryChunks(ch, [
    '## 📘 CRICVERSE BEGINNER GUIDE & DIRECTORY',
    '> *Pick any **Detailed Chapter** above, jump to the **60-Second Quick Start**, or browse `COMMANDS.md` / run `/guide` anywhere!*',
    '',
    '**Detailed Franchise Chapters**',
    ...sectionLinks.map((s) => `• **[${s.title}](${s.url})**`),
    `• ⚡ **[60-Second Quick Start](${shortUrl})**`,
  ]);

  await ch.send({
    content: `🚀 **Newbies Start Here:** ⚡ **[60-Second Quick Start](${shortUrl})** • Interactive Browser: \`/guide\``,
  });
  sentCount++;

  return { count: sentCount, channelName: ch.name, channelId: ch.id };
}

/**
 * BTFW-style Owner Console Handbook & Season Runbook publisher:
 * clears #owner-console, posts all 5 Owner Operations chapters + 60-Second Season Runbook,
 * and appends a clickable Discord jump directory with emojis kept strictly outside link brackets.
 */
export async function postLinkedOwnerGuideToChannel(
  guild: Guild,
  targetChannel?: TextChannel,
  opts?: { createIfMissing?: boolean }
): Promise<{ count: number; channelName: string; channelId: string }> {
  let ch =
    targetChannel ||
    (guild.channels.cache.find(
      (c) =>
        c.type === ChannelType.GuildText &&
        ['owner-console', 'owner-hq', 'owner-zone', 'admin-hq', 'owner-commands'].some((slug) =>
          c.name.toLowerCase().includes(slug)
        )
    ) as TextChannel | undefined);

  if (!ch && opts?.createIfMissing) {
    await guild.channels.fetch().catch(() => {});
    const existingCat = guild.channels.cache.find(
      (c) =>
        c.type === ChannelType.GuildCategory &&
        ['owner hq', 'owner zone', 'owner console'].some((k) => c.name.toLowerCase().includes(k))
    );
    const botId = guild.client.user?.id;
    const ownerCat =
      existingCat ||
      (await guild.channels
        .create({
          name: '👑 OWNER HQ',
          type: ChannelType.GuildCategory,
          permissionOverwrites: [
            { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
            ...(botId
              ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }]
              : []),
          ],
        })
        .catch(() => null));

    ch = await guild.channels
      .create({
        name: '👑┆owner-console',
        type: ChannelType.GuildText,
        parent: ownerCat?.id,
        topic: '🔒 CricVerse Owner & Commissioner Handbook — Use /ownerhelp or read chapters below.',
        permissionOverwrites: [
          { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
          ...(botId
            ? [
                {
                  id: botId,
                  allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ManageMessages,
                    PermissionFlagsBits.EmbedLinks,
                  ],
                },
              ]
            : []),
        ],
      })
      .catch(() => undefined);
  }

  if (!ch) {
    throw new Error('Could not find `#owner-console` channel. Pass a channel or create `#owner-console`.');
  }

  await clearBotGuideMessages(ch, guild);

  const { links: sectionLinks, sentCount: chaptersCount } = await sendIndexedSections(
    ch,
    guild,
    CRICVERSE_OWNER_SECTIONS
  );
  const { links: quickLinks, sentCount: quickCount } = await sendIndexedSections(ch, guild, [
    { emoji: '⚡', title: '60-Second Owner Season Runbook', content: CRICVERSE_OWNER_QUICK_START },
  ]);
  const shortUrl = quickLinks[0]?.url || '';
  let sentCount = chaptersCount + quickCount;

  sentCount += await sendDirectoryChunks(ch, [
    '## 👑 CRICVERSE OWNER HANDBOOK & CONSOLE DIRECTORY',
    '> *Pick any **Owner Chapter** above, jump to the **60-Second Owner Season Runbook**, or run `/ownerhelp` / `-ownerhelp` anywhere!*',
    '',
    '**Owner & Commissioner Chapters**',
    ...sectionLinks.map((s) => `• ${s.emoji} **[${s.title}](${s.url})**`),
    `• ⚡ **[60-Second Owner Season Runbook](${shortUrl})**`,
  ]);

  await ch.send({
    content: `👑 **Commissioners Start Here:** ⚡ **[60-Second Owner Season Runbook](${shortUrl})** • Interactive Console: \`/ownerhelp\``,
  });
  sentCount++;

  return { count: sentCount, channelName: ch.name, channelId: ch.id };
}

/**
 * BTFW-style Full Written Documentation publisher (#documentation / -postdocs):
 * posts all 8 deep-dive CricVerse mechanics chapters and appends a clickable TOC index.
 */
export async function postDocumentationToChannel(
  guild: Guild,
  targetChannel?: TextChannel
): Promise<{ count: number; channelName: string; channelId: string }> {
  const ch =
    targetChannel ||
    (guild.channels.cache.find(
      (c) =>
        c.type === ChannelType.GuildText &&
        ['documentation', 'cricverse-docs', 'game-manual', 'docs'].some((slug) =>
          c.name.toLowerCase().includes(slug)
        )
    ) as TextChannel | undefined);

  if (!ch) {
    throw new Error(
      'Could not find `#documentation` channel. Create `#documentation` or pass a channel to `/admin postdocs` / `-postdocs`.'
    );
  }

  await clearBotGuideMessages(ch, guild);

  const { links: docLinks, sentCount: docsCount } = await sendIndexedSections(
    ch,
    guild,
    CRICVERSE_FULL_DOC_MESSAGES
  );
  let sentCount = docsCount;

  sentCount += await sendDirectoryChunks(ch, [
    '## 📚 CRICVERSE COMPLETE DOCUMENTATION INDEX',
    '> *Jump directly to any detailed mechanics chapter above, or visit #how-to-play / run `/guide` for Quick Start cards!*',
    '',
    '**Complete Reference Chapters**',
    ...docLinks.map((d) => `• ${d.emoji} **[${d.title}](${d.url})**`),
  ]);

  return { count: sentCount, channelName: ch.name, channelId: ch.id };
}

export function findOwnerSectionKey(rawQuery?: string | null): string | null {
  const q = String(rawQuery || '')
    .trim()
    .toLowerCase();
  if (!q || ['quick', 'runbook', 'start', '0'].includes(q)) return 'QUICK';
  const exact = CRICVERSE_OWNER_SECTIONS.find(
    (s) => s.key.toLowerCase() === q || s.aliases.includes(q)
  );
  if (exact) return exact.key;
  const fuzzy = CRICVERSE_OWNER_SECTIONS.find(
    (s) =>
      s.title.toLowerCase().includes(q) ||
      s.label.toLowerCase().includes(q) ||
      s.content.toLowerCase().includes(q)
  );
  return fuzzy ? fuzzy.key : null;
}

export function buildGuidePanelPayload(sectionKey = 'QUICK', guild?: Guild | null) {
  const sec = CRICVERSE_BEGINNER_SECTIONS.find((s) => s.key === sectionKey);
  const rawText = sec ? sec.content : CRICVERSE_CONCISE_QUICK_GUIDE;
  const text = guild ? resolveGuildChannelMentions(rawText, guild) : rawText;

  const embed = new EmbedBuilder()
    .setColor(sec ? '#38BDF8' : '#F59E0B')
    .setTitle(sec ? `📘 ${sec.title}` : '⚡ CricVerse — 60-Second Beginner Guide')
    .setDescription(text.slice(0, 4000))
    .setFooter({ text: 'CricVerse Beginner Guide • All commands support both /Slash and -Prefix' });

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('guide:tab:QUICK')
      .setLabel('60s Quick Start')
      .setEmoji('⚡')
      .setStyle(!sec ? ButtonStyle.Primary : ButtonStyle.Secondary),
    ...CRICVERSE_BEGINNER_SECTIONS.slice(0, 3).map((s) =>
      new ButtonBuilder()
        .setCustomId(`guide:tab:${s.key}`)
        .setLabel(s.label)
        .setEmoji(s.emoji)
        .setStyle(sectionKey === s.key ? ButtonStyle.Primary : ButtonStyle.Secondary)
    )
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...CRICVERSE_BEGINNER_SECTIONS.slice(3, 6).map((s) =>
      new ButtonBuilder()
        .setCustomId(`guide:tab:${s.key}`)
        .setLabel(s.label)
        .setEmoji(s.emoji)
        .setStyle(sectionKey === s.key ? ButtonStyle.Primary : ButtonStyle.Secondary)
    )
  );

  return { embeds: [embed], components: [row1, row2] };
}

export function buildOwnerHelpPanelPayload(sectionKey = 'QUICK', guild?: Guild | null) {
  const resolvedKey = findOwnerSectionKey(sectionKey) || 'QUICK';
  const sec = CRICVERSE_OWNER_SECTIONS.find((s) => s.key === resolvedKey);
  const rawText = sec ? sec.content : CRICVERSE_OWNER_QUICK_START;
  const text = guild ? resolveGuildChannelMentions(rawText, guild) : rawText;

  const embed = new EmbedBuilder()
    .setColor(sec ? '#EAB308' : '#F59E0B')
    .setTitle(sec ? `👑 Owner Console — ${sec.title}` : '👑 CricVerse — 60-Second Owner Season Runbook')
    .setDescription(
      `${sec ? `> *${sec.subtitle}*\n\n` : ''}${text}`.slice(0, 4000)
    )
    .setFooter({
      text: 'CricVerse Owner Handbook • Admin/Owner Only • Run /ownerhelp [chapter] or -ownerhelp [1-5]',
    });

  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('ownerhelp:tab:QUICK')
      .setLabel('60s Runbook')
      .setEmoji('⚡')
      .setStyle(!sec ? ButtonStyle.Success : ButtonStyle.Secondary),
    ...CRICVERSE_OWNER_SECTIONS.slice(0, 3).map((s) =>
      new ButtonBuilder()
        .setCustomId(`ownerhelp:tab:${s.key}`)
        .setLabel(s.label)
        .setEmoji(s.emoji)
        .setStyle(resolvedKey === s.key ? ButtonStyle.Success : ButtonStyle.Secondary)
    )
  );

  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...CRICVERSE_OWNER_SECTIONS.slice(3, 5).map((s) =>
      new ButtonBuilder()
        .setCustomId(`ownerhelp:tab:${s.key}`)
        .setLabel(s.label)
        .setEmoji(s.emoji)
        .setStyle(resolvedKey === s.key ? ButtonStyle.Success : ButtonStyle.Secondary)
    )
  );

  return { embeds: [embed], components: [row1, row2] };
}
