import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, PermissionFlagsBits, } from 'discord.js';
import { prisma } from '../database/prisma.js';
import { IPL_FRANCHISES, STADIUM_CHANNEL_SLUGS } from '../config/teams.js';
import { getOrCreateActiveSeason } from './seasonService.js';
import { ensureAuctioneerRole, findServerOnboardingRoles, syncAllSeasonBidders } from './registrationService.js';
import { buildTradeHubBoardEmbed } from './tradeService.js';
import { invalidateAuctionHallCache } from '../utils/discordHelpers.js';
const LEGACY_ROLE_NAMES = new Set([
    // Old LeagueMaster regions, demographics & scrim statuses
    'africa region',
    'oceania region',
    'sa region',
    'antarctica region',
    'na region',
    'eu region',
    'asia region',
    'male',
    'female',
    'non-binary',
    'looking for team',
    'free agent',
    'looking to scrim',
    'casual player',
    'competitive player',
    // Old color roles
    'red',
    'orange',
    'yellow',
    'green',
    'blue',
    'purple',
    'black',
    'white',
    'brown',
    'pink',
    'cyan',
    'grey',
    'gold',
    'deep pink',
    'spring green',
    'dodger blue',
    'orange red',
    'orchid',
    'indigo',
    'crimson',
    'lime green',
    'turquoise',
    'dark orange',
    'blue violet',
    'dark brown',
    // Old ping clutter & Career RPG / football LeagueMaster roles
    'announcements',
    'giveaways',
    'tournaments',
    'auctions',
    'minigames',
    'events',
    '👑 franchise owner',
    '⭐ international superstar',
    '🏏 first-class professional',
    '🧢 academy rookie',
    '🌟 vip booster',
    '📰 news ping',
    '🎙️ cricinfo media',
    '👑 team captain',
    '🥈 vice-captain',
    '🔨 auction bidder',
    '🏟️ tournament participant',
    '🎟️ registered player',
    '📝 captain applicant',
    '🟢 sold player',
    '🔴 unsold player',
    '📋 active roster',
    '🔄 sub / reserve',
].map((s) => s.toLowerCase()));
const LEGACY_CATEGORY_KEYWORDS = [
    'cricverse campus',
    'tournaments & arena',
    'teams & league',
];
const LEGACY_CHANNEL_NAMES_TO_DELETE = new Set([
    'roles',
    'cricket-nets',
    'sports-lab',
    'gear-pavilion',
    'press-center',
    'physio-clinic',
    'club-pavilion',
    'dealership',
    'cricket-news',
    'crictwit-feed',
    'ai-chat',
    'minigames-1',
    'minigames-2',
    'giveaways',
    'player-lounge',
    'transfers',
    'free-agents',
    'rosters',
    'teams',
    'team-purses',
    'player-search',
    'predictions',
    'tournament-announcements',
    'hall-of-fame',
    'auction-room',
    'spectator-fantasy',
    'captains-forum',
    'auction-announcements',
    'live-auction',
    'auction-history',
    'pools',
    'unsold',
    'match-schedule',
    'points-table',
    'match-results',
]);
function normalizeChannelSlug(name) {
    // Strip decorative box-bracket prefixes like 『👋』 or 💙┆ to compare clean channel slugs
    const stripped = name.replace(/^[^a-zA-Z0-9]+/u, '');
    const parts = stripped.split(/[』┆]/u);
    const tail = parts[parts.length - 1] || stripped;
    return tail.toLowerCase().replace(/[^a-z0-9-]/g, '').trim();
}
async function clearBotAndLegacyMessages(ch, botId) {
    if (!botId)
        return;
    const msgs = await ch.messages.fetch({ limit: 35 }).catch(() => null);
    if (!msgs)
        return;
    const deletedLegacyIds = ['1547246386364551229', '1546968997822603265', '1546968930000572427'];
    for (const m of msgs.values()) {
        // NEVER delete other bots' verification/rules (`rules_read`) or ticket (`create_ticket`) panels!
        const hasProtectedPanelButton = m.components.some((row) => Array.isArray(row?.components) &&
            row.components.some((c) => c.customId === 'rules_read' || c.customId === 'create_ticket'));
        if (hasProtectedPanelButton)
            continue;
        if (m.author.id === botId) {
            await m.delete().catch(() => { });
            continue;
        }
        const bodyText = `${m.content || ''}\n${m.embeds.map((e) => `${e.title || ''}\n${e.description || ''}`).join('\n')}`;
        if (deletedLegacyIds.some((id) => bodyText.includes(id))) {
            await m.delete().catch(() => { });
        }
    }
}
async function postOrEditBoardInPlace(ch, botId, payload) {
    const msgs = await ch.messages.fetch({ limit: 25 }).catch(() => null);
    const existingSelf = botId && msgs ? msgs.find((m) => m.author.id === botId) : null;
    if (existingSelf) {
        await existingSelf.edit(payload).catch(() => { });
        return;
    }
    await ch.send(payload).catch(() => { });
}
function buildCricVerseRulesPayload(tradesChannelId) {
    const rulesEmbed = new EmbedBuilder()
        .setColor('#22C55E')
        .setTitle('📜 CRICVERSE SERVER & IPL LEAGUE RULES')
        .addFields({
        name: '0. Community Conduct & Fair Play',
        value: '• Follow **Discord ToS & Community Guidelines**, keep chats respectful, and avoid spam, NSFW, or harassment.\n' +
            '• No multi-accounting, alternate-account bidding, or colluding/tanking auction prices.',
    }, {
        name: '1. Franchise Ownership & Privacy',
        value: `• **${IPL_FRANCHISES.length} Teams = ${IPL_FRANCHISES.length} Managers.** Once assigned, you receive your Franchise Role and access to your private \`#war-room\`.\n` +
            '• **Lineups & Tactics are Confidential:** Rival teams cannot see your `#war-room`, Playing XI, or `/tactics` before match kickoff.',
    }, {
        name: '2. Mega Auction, Stat Retentions & RTM',
        value: '• **Max 5 Retentions / RTMs** per franchise: up to **3 Capped Indians**, **1 Foreigner (Overseas)**, and **1 Uncapped Indian** from your previous season squad.\n' +
            '• **Stat-Based Valuation:** Retention cost scales with each player’s 0–100 ratings (**₹18.00 Cr Max**; role players ~₹6 Cr–₹12 Cr, uncapped up to ₹4 Cr).\n' +
            '• **Unused Slots = 🪪 RTM Cards:** Skip a retention slot to gain a **Right To Match (RTM)** card for the Mega Auction *(Kochi Tuskers Kerala & Rising Pune Supergiant pick from Unassigned Pools with 0 RTMs)*.\n' +
            '• **👑 Franchise Icon Picks:** Every franchise drafts **1 career-history Legend** (calibrated **91–92 OVR**) via `/icon pick`.\n' +
            '• **₹90.00 Cr Total Purse**, Squad Size **15–25 players** (₹20 L/slot reserve lock to 15), max **8 Overseas** in full squad.\n' +
            '• **Post-Pool Unsold Re-Auction:** Every team can nominate up to **5 Unsold players** to return after the 18 pools finish.\n' +
            `• **Official Trades (${tradesChannelId ? `<#${tradesChannelId}>` : '`#player-trades`'}):** Propose player swaps or cash buyouts via \`/trade propose\` (max 25 squad, max 8 Overseas; Franchise Icons cannot be traded).`,
    }, {
        name: '3. Matchday Playing XI Regulations',
        value: '• **Max 4 Overseas in Starting XI** — a **5th Overseas** player may enter during the match via the **1 Impact Player** rule!\n' +
            '• Inside live matches, Coaches can adjust **2D Field Presets**, **Bowling Lines**, **Next Bowler**, **Strategic Timeouts**, and challenge close calls via **15s Interactive DRS**.',
    }, {
        name: '4. Conduct & Activity',
        value: '• Stay active for Mega Auctions and matchday lineups. Inactive managers may get a Co-Manager or be replaced by Commissioners.',
    })
        .setFooter({ text: 'Click ✅ Read & Unlock Server below to verify your account & unlock all channels! • CricVerse' });
    const rulesVerifyRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId('rules:accept')
        .setLabel('Read & Unlock Server')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success));
    return { embeds: [rulesEmbed], components: [rulesVerifyRow] };
}
async function clearLegacyRulesInChannel(rulesCh, botId) {
    const msgs = await rulesCh.messages.fetch({ limit: 35 }).catch(() => null);
    if (!msgs)
        return;
    for (const m of msgs.values()) {
        const isCricVerseVerify = m.author.id === botId &&
            m.components.some((r) => r.components?.some((c) => c.customId === 'rules:accept'));
        if (isCricVerseVerify)
            continue;
        if (m.author.bot) {
            await m.delete().catch(() => { });
        }
    }
}
async function ensureCategory(guild, name, keyword, overwrites) {
    await guild.channels.fetch();
    const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory &&
        (c.name.toLowerCase() === name.toLowerCase() || c.name.toLowerCase().includes(keyword.toLowerCase())));
    if (existing) {
        if (existing.name !== name)
            await existing.setName(name).catch(() => { });
        if (overwrites)
            await existing.permissionOverwrites.set(overwrites).catch(() => { });
        return existing;
    }
    return await guild.channels.create({
        name,
        type: ChannelType.GuildCategory,
        permissionOverwrites: overwrites,
    });
}
async function ensureTextChannel(guild, opts) {
    const slugs = Array.isArray(opts.slugMatch) ? opts.slugMatch : [opts.slugMatch];
    const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildText &&
        slugs.includes(normalizeChannelSlug(c.name)));
    if (existing) {
        if (existing.parentId !== opts.parentId)
            await existing.setParent(opts.parentId, { lockPermissions: false }).catch(() => { });
        if (existing.name !== opts.name)
            await existing.setName(opts.name).catch(() => { });
        if (existing.topic !== opts.topic)
            await existing.setTopic(opts.topic).catch(() => { });
        if (opts.overwrites)
            await existing.permissionOverwrites.set(opts.overwrites).catch(() => { });
        return existing;
    }
    return await guild.channels.create({
        name: opts.name,
        type: ChannelType.GuildText,
        parent: opts.parentId,
        topic: opts.topic,
        permissionOverwrites: opts.overwrites,
    });
}
async function ensureRole(guild, opts) {
    await guild.roles.fetch();
    const existing = guild.roles.cache.find((r) => {
        const low = r.name.toLowerCase();
        return low === opts.name.toLowerCase() || opts.keywords.some((k) => low.includes(k.toLowerCase()));
    });
    if (existing) {
        await existing
            .edit({
            name: opts.name,
            ...(opts.color ? { color: opts.color } : {}),
            ...(typeof opts.hoist === 'boolean' ? { hoist: opts.hoist } : {}),
            ...(typeof opts.mentionable === 'boolean' ? { mentionable: opts.mentionable } : {}),
        })
            .catch(() => { });
        return existing;
    }
    return await guild.roles
        .create({
        name: opts.name,
        color: opts.color,
        hoist: opts.hoist ?? false,
        mentionable: opts.mentionable ?? true,
        reason: opts.reason,
    })
        .catch(() => null);
}
/**
 * Deletes legacy LeagueMaster / football / scrapped CricVerse Career-RPG roles and channels
 * while preserving Owner HQ (`owner-sandbox`, `owner-console`), Staff logs, Voice, and `#general`.
 */
export async function cleanupLegacyDiscordClutter(guild, client) {
    const deletedRoles = [];
    const deletedChannels = [];
    await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
    const botMember = await guild.members.fetchMe().catch(() => null);
    const highestBotPos = botMember?.roles.highest.position ?? 0;
    for (const role of guild.roles.cache.values()) {
        if (role.managed || role.id === guild.id)
            continue;
        if (role.position >= highestBotPos)
            continue;
        if (LEGACY_ROLE_NAMES.has(role.name.toLowerCase())) {
            const ok = await role.delete('Remove deprecated legacy bot role').then(() => true).catch(() => false);
            if (ok)
                deletedRoles.push(role.name);
        }
    }
    // Never delete channels inside OWNER HQ, STAFF & LOGS, SUPPORT TICKETS, VOICE CHANNELS, or core public #general/#support/#welcome/#announcements/#rules
    const protectedCategoryIds = new Set();
    for (const ch of guild.channels.cache.values()) {
        if (ch.type === ChannelType.GuildCategory) {
            const low = ch.name.toLowerCase();
            if (low.includes('owner') || low.includes('staff') || low.includes('voice')) {
                protectedCategoryIds.add(ch.id);
            }
        }
    }
    // Delete duplicate `match-arena` inside COMMUNITY, or deprecated channels listed explicitly
    for (const ch of guild.channels.cache.values()) {
        if (ch.parentId && protectedCategoryIds.has(ch.parentId))
            continue;
        if (ch.type === ChannelType.GuildCategory)
            continue;
        const slug = normalizeChannelSlug(ch.name);
        const isDuplicateCommunityArena = slug === 'match-arena' &&
            ch.parent &&
            ch.parent.name.toLowerCase().includes('community');
        if (LEGACY_CHANNEL_NAMES_TO_DELETE.has(slug) || isDuplicateCommunityArena) {
            const label = ch.name;
            const ok = await ch.delete('Remove obsolete previous bot idea channel').then(() => true).catch(() => false);
            if (ok)
                deletedChannels.push(label);
        }
    }
    // Delete empty/legacy categories
    await guild.channels.fetch();
    for (const cat of guild.channels.cache.values()) {
        if (cat.type !== ChannelType.GuildCategory)
            continue;
        const low = cat.name.toLowerCase();
        const hasLegacyKeyword = LEGACY_CATEGORY_KEYWORDS.some((k) => low.includes(k));
        if (hasLegacyKeyword || low === '💰 auction' || low.includes('support tickets')) {
            const hasChildren = guild.channels.cache.some((c) => c.parentId === cat.id);
            if (!hasChildren) {
                const label = cat.name;
                const ok = await cat.delete('Remove empty legacy category').then(() => true).catch(() => false);
                if (ok)
                    deletedChannels.push(label);
            }
        }
    }
    // Clean obsolete bot info messages in preserved channels (`#owner-console`, `#welcome`, `#rules`, `#faq`/`how-to-play`)
    const ownerConsole = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && normalizeChannelSlug(c.name) === 'owner-console');
    if (ownerConsole && client.user) {
        const msgs = await ownerConsole.messages.fetch({ limit: 15 }).catch(() => null);
        if (msgs) {
            for (const m of msgs.values()) {
                if (m.embeds?.[0]?.title?.includes('Apex CricVerse') ||
                    m.content?.includes('An unexpected error occurred') ||
                    m.content === '-help') {
                    await m.delete().catch(() => { });
                }
            }
        }
    }
    return { deletedRoles, deletedChannels };
}
export async function syncEftpServerStructure(opts) {
    const { guild, client } = opts;
    const botId = client.user?.id || '';
    let deletedRoles = [];
    let deletedChannels = [];
    if (opts.wipeLegacy) {
        const cleanup = await cleanupLegacyDiscordClutter(guild, client);
        deletedRoles = cleanup.deletedRoles;
        deletedChannels = cleanup.deletedChannels;
    }
    // 1. Ensure Core Roles & All Franchise Roles
    const coachRole = await ensureRole(guild, {
        name: '🏟️ | Coaches',
        keywords: ['coaches', 'managers'],
        color: '#F59E0B',
        hoist: true,
        mentionable: true,
        reason: 'CricVerse IPL Franchise Coaches & Managers Role',
    });
    const pingRole = await ensureRole(guild, {
        name: '📢 Matchday Pings',
        keywords: ['matchday pings', 'cricverse pings', 'eftp pings'],
        color: '#38BDF8',
        hoist: false,
        mentionable: true,
        reason: 'CricVerse Match & Auction Notification Role',
    });
    const bidderRole = await ensureRole(guild, {
        name: '🔨 Auction Bidder',
        keywords: ['auction bidder', 'bidder'],
        color: '#F59E0B',
        hoist: false,
        mentionable: true,
        reason: 'CricVerse Live Auction Active Bidder Role (1 per Franchise)',
    });
    const advisorRole = await ensureRole(guild, {
        name: '🎓 Advisor',
        keywords: ['advisor'],
        color: '#14B8A6',
        hoist: true,
        mentionable: true,
        reason: 'CricVerse League Advisor Role (War Room visibility to help managers, cannot take teams)',
    });
    const friendlyRole = await ensureRole(guild, {
        name: '🤝 Friendly Host',
        keywords: ['friendly host', 'friendlyhost'],
        color: '#22C55E',
        hoist: false,
        mentionable: false,
        reason: 'CricVerse Friendly Host Role (can host fast friendlies without Head Admin)',
    });
    const auctioneerRole = await ensureRole(guild, {
        name: '🔨 Auctioneer',
        keywords: ['auctioneer'],
        color: '#EAB308',
        hoist: true,
        mentionable: true,
        reason: 'CricVerse Auctioneer Role (run live auctions & assign Managers/Co-Managers)',
    });
    const staffRoles = guild.roles.cache.filter((r) => ['head admin', 'admin', 'moderator', 'tournament mod'].some((k) => r.name.toLowerCase().includes(k)));
    const staffRoleRef = guild.roles.cache.find((r) => r.name.toLowerCase().includes('tournament mod')) ||
        guild.roles.cache.find((r) => r.name.toLowerCase().includes('admin')) ||
        null;
    const { season, teams } = await getOrCreateActiveSeason(guild.id, guild.name);
    const teamRolesByCode = new Map();
    for (const team of teams) {
        const def = IPL_FRANCHISES.find((f) => f.code === team.code);
        const desiredRoleName = `${team.emoji} ${team.name}`;
        let role = team.roleId ? guild.roles.cache.get(team.roleId) : undefined;
        if (!role) {
            role =
                (await ensureRole(guild, {
                    name: desiredRoleName,
                    keywords: [team.name, `${team.code} manager`],
                    color: (def?.colorHex || team.colorHex),
                    hoist: false,
                    mentionable: true,
                    reason: `CricVerse IPL Franchise Role (${team.code})`,
                })) ?? undefined;
        }
        else if (role.name !== desiredRoleName) {
            await role.edit({ name: desiredRoleName, color: (def?.colorHex || team.colorHex) }).catch(() => { });
        }
        if (role) {
            teamRolesByCode.set(team.code, role);
            if (team.roleId !== role.id) {
                await prisma.franchiseTeam.update({ where: { id: team.id }, data: { roleId: role.id } });
            }
        }
    }
    // Permission helper builders (preserve Unverified onboarding gate on every setup sync!)
    const { unverifiedRole } = await findServerOnboardingRoles(guild);
    const enforceUnverifiedDeny = async (targetCh) => {
        if (!unverifiedRole)
            return;
        await targetCh.permissionOverwrites
            .edit(unverifiedRole.id, {
            ViewChannel: false,
            SendMessages: false,
            AddReactions: false,
            Connect: false,
        })
            .catch(() => { });
    };
    const enforceUnverifiedReadOnly = async (targetCh) => {
        if (!unverifiedRole)
            return;
        await targetCh.permissionOverwrites
            .edit(unverifiedRole.id, {
            ViewChannel: true,
            ReadMessageHistory: true,
            SendMessages: false,
            AddReactions: false,
        })
            .catch(() => { });
    };
    const readOnlyOverwrites = [
        { id: guild.id, deny: [PermissionFlagsBits.SendMessages], allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] },
        ...(unverifiedRole
            ? [
                {
                    id: unverifiedRole.id,
                    allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
                    deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AddReactions],
                },
            ]
            : []),
        ...(botId
            ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles] }]
            : []),
        ...staffRoles.map((r) => ({ id: r.id, allow: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageMessages] })),
    ];
    // 2. Build Categories & Channels
    const infoCat = await ensureCategory(guild, '🏛️ INFORMATION', 'information');
    await enforceUnverifiedReadOnly(infoCat);
    const auctionCat = await ensureCategory(guild, '🔨 MEGA AUCTION & FRANCHISES', 'mega auction');
    await enforceUnverifiedDeny(auctionCat);
    const matchCat = await ensureCategory(guild, '🏏 IPL SEASON & MATCHDAY', 'ipl season');
    await enforceUnverifiedDeny(matchCat);
    const stadiumCat = await ensureCategory(guild, '🏟️ IPL STADIUMS', 'ipl stadiums');
    await enforceUnverifiedDeny(stadiumCat);
    const warRoomCat = await ensureCategory(guild, '🔒 TEAM WAR ROOMS', 'team war rooms', [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        ...(unverifiedRole
            ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }]
            : []),
        ...(botId
            ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles] }]
            : []),
    ]);
    const communityCat = await ensureCategory(guild, '💬 CRICVERSE COMMUNITY', 'community');
    await enforceUnverifiedDeny(communityCat);
    const voiceCat = await ensureCategory(guild, '🔊 VOICE CHANNELS', 'voice');
    await enforceUnverifiedDeny(voiceCat);
    // Preserve & tidy Staff category channels
    const staffCat = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes('staff'));
    if (staffCat) {
        const capApp = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && normalizeChannelSlug(c.name) === 'captain-applications');
        if (capApp) {
            await capApp.setName('『📋』app-approvals').catch(() => { });
            await capApp.setTopic('Staff review & approval logs for /register franchise manager applications.').catch(() => { });
        }
        const botTesting = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && normalizeChannelSlug(c.name) === 'bot-testing');
        if (botTesting) {
            await botTesting.setTopic('Admin bot testing & match simulation preview channel.').catch(() => { });
        }
    }
    // Tidy Voice channel names
    const gamingVc = guild.channels.cache.find((c) => c.type === ChannelType.GuildVoice && c.name.toLowerCase().includes('gaming'));
    if (gamingVc && gamingVc.parentId === voiceCat.id) {
        await gamingVc.setName('🔨 Auction Table').catch(() => { });
    }
    // INFORMATION channels
    const welcome = await ensureTextChannel(guild, {
        name: '『👋』welcome',
        slugMatch: 'welcome',
        parentId: infoCat.id,
        topic: 'Welcome to CricVerse — IPL Team Manager & Auction Simulator.',
        overwrites: readOnlyOverwrites,
    });
    const announcements = await ensureTextChannel(guild, {
        name: '『📢』announcements',
        slugMatch: 'announcements',
        parentId: infoCat.id,
        topic: 'Official CricVerse league notices, retention deadlines & mega auction calls.',
        overwrites: readOnlyOverwrites,
    });
    const rules = await ensureTextChannel(guild, {
        name: '『📜』rules',
        slugMatch: 'rules',
        parentId: infoCat.id,
        topic: 'Official CricVerse IPL League rules: Retentions, Playing XI Overseas limit & Fair Play.',
        overwrites: readOnlyOverwrites,
    });
    const howToPlay = await ensureTextChannel(guild, {
        name: '『❓』how-to-play',
        slugMatch: ['how-to-play', 'faq'],
        parentId: infoCat.id,
        topic: 'Complete CricVerse IPL Simulator command guide & war room instructions.',
        overwrites: readOnlyOverwrites,
    });
    const registration = await ensureTextChannel(guild, {
        name: '『📝』manager-application',
        slugMatch: 'manager-application',
        parentId: infoCat.id,
        topic: 'Claim your IPL Franchise! Click Apply below or run /register <team>.',
    });
    await enforceUnverifiedDeny(registration);
    const supportCh = await ensureTextChannel(guild, {
        name: '『🎫』support',
        slugMatch: 'support',
        parentId: infoCat.id,
        topic: 'League support, rule questions & commission requests.',
    });
    await enforceUnverifiedReadOnly(supportCh);
    // MEGA AUCTION & FRANCHISES channels
    const auctionOverwrites = [
        {
            id: guild.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
            deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.UseApplicationCommands],
        },
        ...(unverifiedRole
            ? [
                {
                    id: unverifiedRole.id,
                    deny: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.UseApplicationCommands,
                    ],
                },
            ]
            : []),
        ...(botId
            ? [
                {
                    id: botId,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ManageMessages,
                        PermissionFlagsBits.ManageChannels,
                        PermissionFlagsBits.EmbedLinks,
                        PermissionFlagsBits.AttachFiles,
                        PermissionFlagsBits.AddReactions,
                    ],
                },
            ]
            : []),
        ...(bidderRole
            ? [
                {
                    id: bidderRole.id,
                    allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
                    deny: [PermissionFlagsBits.UseApplicationCommands],
                },
            ]
            : []),
        ...staffRoles.map((r) => ({
            id: r.id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
            deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.UseApplicationCommands],
        })),
    ];
    const auction = await ensureTextChannel(guild, {
        name: '『🔨』auction-hall',
        slugMatch: ['auction-hall', 'auction'],
        parentId: auctionCat.id,
        topic: 'Live IPL Mega Auction! Everyone can watch; ONLY @🔨 Auction Bidder coaches type bid numbers (e.g. 2, 4.5, 75l)!',
        overwrites: auctionOverwrites,
    });
    const auctionTracker = await ensureTextChannel(guild, {
        name: '『🧾』auction-tracker',
        slugMatch: ['auction-tracker', 'auction-results', 'sold-unsold'],
        parentId: auctionCat.id,
        topic: 'Live log of every Sold, RTM Matched, Unsold & Retained player in the IPL Auction.',
        overwrites: readOnlyOverwrites,
    });
    const franchisesCh = await ensureTextChannel(guild, {
        name: '『📋』franchises-and-retentions',
        slugMatch: 'franchises-and-retentions',
        parentId: auctionCat.id,
        topic: 'Run /teams, /retentions, /team, and /squad to view purses and retained cores.',
    });
    const scoutingCh = await ensureTextChannel(guild, {
        name: '『🔎』player-scouting',
        slugMatch: 'player-scouting',
        parentId: auctionCat.id,
        topic: 'Scout 280+ real IPL & international players via /player view & /player search.',
    });
    const tradesCh = await ensureTextChannel(guild, {
        name: '『🤝』player-trades',
        slugMatch: ['player-trades', 'trades', 'trade-hub', 'transfers'],
        parentId: auctionCat.id,
        topic: 'Official IPL Trade Window! Propose player swaps or cash deals via /trade propose & track completed trades.',
    });
    await Promise.all([enforceUnverifiedDeny(franchisesCh), enforceUnverifiedDeny(scoutingCh), enforceUnverifiedDeny(tradesCh)]);
    const coachesLounge = await ensureTextChannel(guild, {
        name: '『🎩』coaches-lounge',
        slugMatch: 'coaches-lounge',
        parentId: auctionCat.id,
        topic: 'Private League Room for Franchise Managers & Coaches only.',
        overwrites: [
            { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
            ...(unverifiedRole
                ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }]
                : []),
            ...(advisorRole
                ? [
                    {
                        id: advisorRole.id,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ReadMessageHistory,
                            PermissionFlagsBits.EmbedLinks,
                            PermissionFlagsBits.AttachFiles,
                            PermissionFlagsBits.UseApplicationCommands,
                        ],
                    },
                ]
                : []),
            ...(botId
                ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles] }]
                : []),
            ...(coachRole ? [{ id: coachRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }] : []),
            ...(advisorRole
                ? [
                    {
                        id: advisorRole.id,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ReadMessageHistory,
                            PermissionFlagsBits.EmbedLinks,
                            PermissionFlagsBits.AttachFiles,
                            PermissionFlagsBits.UseApplicationCommands,
                        ],
                    },
                ]
                : []),
            ...Array.from(teamRolesByCode.values()).map((r) => ({
                id: r.id,
                allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
            })),
            ...staffRoles.map((r) => ({
                id: r.id,
                allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
            })),
        ],
    });
    // IPL SEASON & MATCHDAY channels
    const matchArena = await ensureTextChannel(guild, {
        name: '『🏟️』match-arena',
        slugMatch: ['match-arena', 'match'],
        parentId: matchCat.id,
        topic: 'Live matchday hub, friendly exhibitions, 2D GIF highlights, Strategic Timeouts & DRS!',
    });
    const calendarCh = await ensureTextChannel(guild, {
        name: '『📅』calendar',
        slugMatch: ['calendar', 'season-calendar'],
        parentId: matchCat.id,
        topic: 'Official CricVerse Season Matchday Calendar, Group Draw & Playoff Schedule.',
    });
    const fixturesCh = await ensureTextChannel(guild, {
        name: '『🗓️』fixtures-and-results',
        slugMatch: 'fixtures-and-results',
        parentId: matchCat.id,
        topic: 'Upcoming matchday schedule & official results feed (/schedule list, -fixtures 1, -fixtures mine).',
    });
    const standings = await ensureTextChannel(guild, {
        name: '『🏆』points-table-and-caps',
        slugMatch: ['points-table-and-caps', 'points-table'],
        parentId: matchCat.id,
        topic: 'Official IPL Standings, NRR, Orange Cap, Purple Cap & MVP Race (/standings, /caps).',
    });
    const fantasyCh = await ensureTextChannel(guild, {
        name: '『🎯』fantasy-and-predictions',
        slugMatch: 'fantasy-and-predictions',
        parentId: matchCat.id,
        topic: 'Fantasy 5 contests, dynamic match odds & virtual betting (/fantasy, /odds, /predict).',
    });
    await Promise.all([
        enforceUnverifiedDeny(matchArena),
        enforceUnverifiedDeny(calendarCh),
        enforceUnverifiedDeny(fixturesCh),
        enforceUnverifiedDeny(standings),
        enforceUnverifiedDeny(fantasyCh),
    ]);
    await calendarCh.permissionOverwrites.edit(guild.id, { SendMessages: false }).catch(() => { });
    if (botId) {
        await calendarCh.permissionOverwrites
            .edit(botId, { ViewChannel: true, SendMessages: true, EmbedLinks: true, AttachFiles: true, ManageMessages: true })
            .catch(() => { });
    }
    // COMMUNITY channels
    const generalCh = await ensureTextChannel(guild, {
        name: '『💬』general',
        slugMatch: 'general',
        parentId: communityCat.id,
        topic: 'General IPL banter & community discussion.',
    });
    const botCmdsCh = await ensureTextChannel(guild, {
        name: '『⚙️』bot-commands',
        slugMatch: 'bot-commands',
        parentId: communityCat.id,
        topic: 'Run public CricVerse commands here (/help, /player, /team, /standings, /fantasy). Note: /lineup & /tactics stay private!',
    });
    const clipsCh = await ensureTextChannel(guild, {
        name: '『📸』highlights-and-clips',
        slugMatch: ['highlights-and-clips', 'media-and-clips'],
        parentId: communityCat.id,
        topic: 'Share 2D match GIFs, super over finishes & season scorecards.',
    });
    await Promise.all([enforceUnverifiedDeny(generalCh), enforceUnverifiedDeny(botCmdsCh), enforceUnverifiedDeny(clipsCh)]);
    // Lock slash commands (UseApplicationCommands) inside #general while preserving normal chat & Admin/Owner permissions.
    await generalCh.permissionOverwrites.edit(guild.id, { UseApplicationCommands: false }).catch(() => { });
    // 3. STRICT ROLE-GATED PRIVATE TEAM WAR ROOMS (All Franchises)
    const warRooms = [];
    for (const team of teams) {
        const teamRole = teamRolesByCode.get(team.code);
        if (!teamRole)
            continue;
        // Crucial Privacy Overwrites:
        // DENY @everyone (and explicitly deny other team roles isn't even needed when @everyone denies ViewChannel,
        // AND do NOT add staff/moderator roles here so rival coaches with mod perms still cannot peek!).
        const warRoomOverwrites = [
            { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
            ...(unverifiedRole
                ? [{ id: unverifiedRole.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] }]
                : []),
            {
                id: teamRole.id,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.EmbedLinks,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.UseApplicationCommands,
                ],
            },
            ...(advisorRole
                ? [
                    {
                        id: advisorRole.id,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ReadMessageHistory,
                            PermissionFlagsBits.EmbedLinks,
                            PermissionFlagsBits.AttachFiles,
                            PermissionFlagsBits.UseApplicationCommands,
                        ],
                    },
                ]
                : []),
            ...(botId
                ? [
                    {
                        id: botId,
                        allow: [
                            PermissionFlagsBits.ViewChannel,
                            PermissionFlagsBits.SendMessages,
                            PermissionFlagsBits.ManageMessages,
                            PermissionFlagsBits.EmbedLinks,
                            PermissionFlagsBits.AttachFiles,
                            PermissionFlagsBits.ReadMessageHistory,
                        ],
                    },
                ]
                : []),
        ];
        const slug = `${team.code.toLowerCase()}-war-room`;
        const chName = `${team.emoji}┆${slug}`;
        let ch = team.officeChannelId
            ? guild.channels.cache.get(team.officeChannelId)
            : undefined;
        if (!ch) {
            ch = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && normalizeChannelSlug(c.name) === slug);
        }
        if (ch) {
            if (ch.parentId !== warRoomCat.id)
                await ch.setParent(warRoomCat.id, { lockPermissions: false }).catch(() => { });
            if (ch.name !== chName)
                await ch.setName(chName).catch(() => { });
            await ch.permissionOverwrites.set(warRoomOverwrites).catch(() => { });
        }
        else {
            ch = await guild.channels.create({
                name: chName,
                type: ChannelType.GuildText,
                parent: warRoomCat.id,
                topic: `🔒 PRIVATE ${team.name} War Room — Only ${team.code} Manager, Assistant Coach & Bot can view tactics, Playing XI & retentions.`,
                permissionOverwrites: warRoomOverwrites,
            });
        }
        if (team.officeChannelId !== ch.id) {
            await prisma.franchiseTeam.update({ where: { id: team.id }, data: { officeChannelId: ch.id } });
        }
        warRooms.push({ code: team.code, channelId: ch.id, roleId: teamRole.id });
        // 3b. Ensure dedicated Franchise Home Stadium channel under 🏟️ IPL STADIUMS
        const stSlug = STADIUM_CHANNEL_SLUGS[team.code] || `${team.code.toLowerCase()}-stadium`;
        const stChName = `🏟️┆${stSlug}`;
        const existingSt = team.stadiumChannelId
            ? guild.channels.cache.get(team.stadiumChannelId)
            : undefined;
        let stCh = existingSt ||
            guild.channels.cache.find((c) => c.type === ChannelType.GuildText && normalizeChannelSlug(c.name) === stSlug);
        const stTopic = `${team.emoji} ${team.name} Home Ground — ${team.homeVenue} (${team.homePitchType}) • Live matches broadcast here!`;
        if (stCh) {
            if (stCh.parentId !== stadiumCat.id)
                await stCh.setParent(stadiumCat.id, { lockPermissions: false }).catch(() => { });
            if (stCh.name !== stChName)
                await stCh.setName(stChName).catch(() => { });
            if (stCh.topic !== stTopic)
                await stCh.setTopic(stTopic).catch(() => { });
        }
        else {
            stCh = await guild.channels.create({
                name: stChName,
                type: ChannelType.GuildText,
                parent: stadiumCat.id,
                topic: stTopic,
            });
        }
        await enforceUnverifiedDeny(stCh);
        if (team.stadiumChannelId !== stCh.id) {
            await prisma.franchiseTeam.update({ where: { id: team.id }, data: { stadiumChannelId: stCh.id } });
        }
        // Post War Room Starter Guide if empty
        const existingMsgs = await ch.messages.fetch({ limit: 5 }).catch(() => null);
        if (!existingMsgs || existingMsgs.size === 0) {
            const warEmbed = new EmbedBuilder()
                .setColor(team.colorHex)
                .setTitle(`🔒 ${team.emoji} ${team.name} — Private Franchise War Room`)
                .setDescription(`Welcome to your confidential tactical HQ! **Rival managers cannot see this channel.**\n\n` +
                `**Private Commands For Your Franchise:**\n` +
                `• \`/retainables [team]\` — See all previous-season players you can retain & their stat ₹ prices\n` +
                `• \`/retain <player>\` & \`/release <player>\` — Lock your core (up to 5: 3 Capped IND, 1 Foreigner, 1 Uncapped IND; max ₹18 Cr; unused slots = 🪪 RTM Cards)\n` +
                `• \`/lineup builder\` & \`/lineup order\` — **Interactive Click-and-Pick XI, Batting Order & Impact Subs Builder** *(no typing lists!)*\n` +
                `• \`/lineup view\` / \`/lineup auto\` — Preview your broadcast Playing XI card or auto-pick optimal XI\n` +
                `• \`/tactics\` — Configure Powerplay/Middle/Death plans, 2D Field Setup & Bowling Line\n` +
                `• \`/comanager\` — Appoint Co-Managers & split Auction, Retentions, Lineup & Tactics duties\n\n` +
                `**Home Venue:** ${team.homeVenue} (${team.homePitchType})`)
                .setFooter({ text: `Role-Locked: @${teamRole.name} • CricVerse` });
            await ch.send({ embeds: [warEmbed] }).catch(() => { });
        }
    }
    // 4. Persist GuildConfig
    await prisma.guildConfig.update({
        where: { guildId: guild.id },
        data: {
            registrationChannelId: registration.id,
            announcementChannelId: announcements.id,
            auctionChannelId: auction.id,
            auctionLogChannelId: auctionTracker.id,
            tradeChannelId: tradesCh.id,
            calendarChannelId: calendarCh.id,
            matchChannelId: matchArena.id,
            standingsChannelId: standings.id,
            coachRoleId: coachRole?.id ?? null,
            bidderRoleId: bidderRole?.id ?? null,
            advisorRoleId: advisorRole?.id ?? null,
            auctioneerRoleId: auctioneerRole?.id ?? null,
            friendlyRoleId: friendlyRole?.id ?? null,
            staffRoleId: staffRoleRef?.id ?? null,
        },
    });
    invalidateAuctionHallCache(guild.id, auction.id);
    await syncAllSeasonBidders(guild, season.id, guild.id).catch(() => 0);
    // 5. Populate Fresh CricVerse Info Boards (NEVER delete LeagueMaster verify/ticket panels!)
    if (opts.repostInfoBoards ?? true) {
        await Promise.all([
            clearBotAndLegacyMessages(welcome, botId),
            clearBotAndLegacyMessages(announcements, botId),
            clearBotAndLegacyMessages(howToPlay, botId),
            clearBotAndLegacyMessages(registration, botId),
        ]);
        const welcomeEmbed = new EmbedBuilder()
            .setColor('#F59E0B')
            .setTitle('🏟️ WELCOME TO CRICVERSE')
            .setDescription(`You don't just watch the IPL here — **YOU RUN IT!** 💪\n\n` +
            `${IPL_FRANCHISES.length} Managers take full control of India's biggest franchises from Mega Retention & Live Crores Auction all the way to ball-by-ball tactical matchdays.\n\n` +
            `**🔒 How to Unlock the Server & Get Started:**\n` +
            `1️⃣ Head to <#${rules.id}>, read the server rules, and click **✅ Read & Unlock Server** to unlock all channels!\n` +
            `2️⃣ Read commands & secret war room mechanics in <#${howToPlay.id}>\n` +
            `3️⃣ Claim an open franchise in <#${registration.id}> (` + '`/register`' + `)\n` +
            `4️⃣ Watch <#${auction.id}> & <#${matchArena.id}> (${pingRole ? `<@&${pingRole.id}>` : '**Matchday Pings**'})`)
            .setFooter({ text: 'CRICVERSE — IPL TEAM MANAGER & AUCTION SIMULATOR' });
        await welcome.send({ embeds: [welcomeEmbed] }).catch(() => { });
        await clearLegacyRulesInChannel(rules, botId);
        await postOrEditBoardInPlace(rules, botId, buildCricVerseRulesPayload(tradesCh.id));
        try {
            const { postLinkedBeginnerGuideToChannel, postLinkedOwnerGuideToChannel } = await import('./guideDeployService.js');
            await postLinkedBeginnerGuideToChannel(guild, howToPlay);
            await postLinkedOwnerGuideToChannel(guild).catch(() => { });
        }
        catch {
            const fallbackGuideEmbed = new EmbedBuilder()
                .setColor('#38BDF8')
                .setTitle('📘 HOW TO PLAY — CRICVERSE MANAGER MANUAL')
                .setDescription('Run `/guide` anytime to browse the interactive 6-chapter CricVerse Beginner Guide & Quick Start!');
            await howToPlay.send({ embeds: [fallbackGuideEmbed] }).catch(() => { });
        }
        const regEmbed = new EmbedBuilder()
            .setColor('#F59E0B')
            .setTitle('📢 IPL TEAM MANAGER REGISTRATION | CRICVERSE')
            .setDescription(`**${season.name}** franchise slots are open! Approving a manager grants **${coachRole ? `<@&${coachRole.id}>` : 'Coach'}**, your official Franchise Role, and unlocks your **private Team War Room**.\n\n` +
            `Click **📝 Apply as Team Manager** below or run \`/register <team>\`.`)
            .addFields({
            name: `${IPL_FRANCHISES.length} IPL Franchises`,
            value: IPL_FRANCHISES.map((f) => `${f.emoji} **${f.code}** — ${f.name} (*${f.homeVenue.split(',')[0]}*)`).join('\n'),
        })
            .setFooter({ text: 'CRICVERSE — IPL TEAM MANAGER & AUCTION SIMULATOR' });
        const regRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
            .setCustomId('reg:open_select')
            .setLabel('Apply as Team Manager')
            .setEmoji('📝')
            .setStyle(ButtonStyle.Success));
        await registration.send({ embeds: [regEmbed], components: [regRow] }).catch(() => { });
        const announceEmbed = new EmbedBuilder()
            .setColor('#F59E0B')
            .setTitle('📢 CRICVERSE — IPL MEGA SEASON')
            .setDescription(`Welcome Managers & Fans! The server is now rebuilt cleanly for **CricVerse (${season.name})**.\n\n` +
            `• **Claim Your Franchise:** Head to <#${registration.id}> (` + '`/register`' + `)\n` +
            `• **Secret Tactics & Lineups:** Every franchise now has its own **role-locked War Room** under **🔒 TEAM WAR ROOMS** — rival managers cannot view your XI or tactics!\n` +
            `• **Mega Auction Floor:** <#${auction.id}> • **Live Broadcast Arena:** <#${matchArena.id}>`)
            .setFooter({ text: 'CRICVERSE — IPL TEAM MANAGER & AUCTION SIMULATOR' });
        await announcements.send({ embeds: [announceEmbed] }).catch(() => { });
        // Keep LeagueMaster's Ticket Support panel intact inside #support (only remove old CricVerse helpdesk duplicates if any)
        if (botId) {
            const supMsgs = await supportCh.messages.fetch({ limit: 20 }).catch(() => null);
            if (supMsgs) {
                for (const m of supMsgs.values()) {
                    if (m.author.id === botId && m.embeds?.[0]?.title?.includes('CricVerse League Helpdesk')) {
                        await m.delete().catch(() => { });
                    }
                }
            }
        }
        await postOrEditBoardInPlace(tradesCh, botId, { embeds: [buildTradeHubBoardEmbed(tradesCh.id)] });
    }
    return {
        deletedRoles,
        deletedChannels,
        channels: {
            welcome,
            announcements,
            rules,
            howToPlay,
            registration,
            auction,
            tradesCh,
            coachesLounge,
            matchArena,
            standings,
        },
        coachRole,
        advisorRole,
        warRooms,
    };
}
/**
 * Ensures `『🤝』player-trades` exists cleanly under Mega Auction & Franchises without altering other boards.
 */
export async function ensureGuildTradeChannel(guild) {
    const { unverifiedRole } = await findServerOnboardingRoles(guild);
    const botId = guild.members.me?.id || guild.client.user?.id || '';
    const auctionCat = await ensureCategory(guild, '🔨 MEGA AUCTION & FRANCHISES', 'mega auction');
    if (unverifiedRole) {
        await auctionCat.permissionOverwrites
            .edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false, AddReactions: false, Connect: false })
            .catch(() => { });
    }
    const tradesCh = await ensureTextChannel(guild, {
        name: '『🤝』player-trades',
        slugMatch: ['player-trades', 'trades', 'trade-hub', 'transfers'],
        parentId: auctionCat.id,
        topic: 'Official IPL Trade Window! Propose player swaps or cash deals via /trade propose & track completed trades.',
    });
    if (unverifiedRole) {
        await tradesCh.permissionOverwrites
            .edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false, AddReactions: false, Connect: false })
            .catch(() => { });
    }
    await prisma.guildConfig.upsert({
        where: { guildId: guild.id },
        update: { tradeChannelId: tradesCh.id },
        create: { guildId: guild.id, guildName: guild.name, tradeChannelId: tradesCh.id },
    });
    await postOrEditBoardInPlace(tradesCh, botId, { embeds: [buildTradeHubBoardEmbed(tradesCh.id)] });
    return tradesCh;
}
/**
 * Non-destructive boot sync: for servers that already ran /setup previously, automatically
 * creates any newly introduced channels (#calendar, #player-trades, 12 🏟️ IPL STADIUMS)
 * without wiping or modifying existing community boards.
 */
export async function ensureMissingSeasonChannelsOnBoot(client) {
    const configuredGuilds = await prisma.guildConfig.findMany({
        where: { registrationChannelId: { not: null } },
        select: {
            guildId: true,
            calendarChannelId: true,
            tradeChannelId: true,
        },
    });
    for (const cfg of configuredGuilds) {
        const guild = client.guilds.cache.get(cfg.guildId);
        if (!guild)
            continue;
        try {
            await guild.channels.fetch().catch(() => null);
            const { season, teams } = await getOrCreateActiveSeason(guild.id, guild.name);
            const botId = client.user?.id || '';
            const { unverifiedRole } = await findServerOnboardingRoles(guild);
            const hasCalendar = Boolean(cfg.calendarChannelId && guild.channels.cache.has(cfg.calendarChannelId));
            const hasTrades = Boolean(cfg.tradeChannelId && guild.channels.cache.has(cfg.tradeChannelId));
            const missingStadiumTeams = teams.filter((t) => !t.stadiumChannelId || !guild.channels.cache.has(t.stadiumChannelId));
            const rulesCh = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && normalizeChannelSlug(c.name) === 'rules');
            if (rulesCh && botId) {
                const ruleMsgs = await rulesCh.messages.fetch({ limit: 20 }).catch(() => null);
                const hasCricVerseRules = Boolean(ruleMsgs?.some((m) => m.author.id === botId &&
                    m.components.some((r) => r.components?.some((c) => c.customId === 'rules:accept'))));
                if (!hasCricVerseRules) {
                    await clearLegacyRulesInChannel(rulesCh, botId);
                    await postOrEditBoardInPlace(rulesCh, botId, buildCricVerseRulesPayload(cfg.tradeChannelId)).catch(() => { });
                }
            }
            const howToPlayCh = guild.channels.cache.find((c) => c.type === ChannelType.GuildText &&
                ['how-to-play', 'beginner-guide', 'faq'].includes(normalizeChannelSlug(c.name)));
            if (howToPlayCh && botId) {
                const htpMsgs = await howToPlayCh.messages.fetch({ limit: 20 }).catch(() => null);
                const hasCricVerseGuide = Boolean(htpMsgs?.some((m) => m.author.id === botId && m.content.includes('CRICVERSE BEGINNER GUIDE')));
                const hasBrokenQuickLink = Boolean(htpMsgs?.some((m) => m.author.id === botId &&
                    (m.content.includes('[⚡ 60-Second Quick Start]') ||
                        m.content.includes('[ ⚡ 60-Second Quick Start]'))));
                if (!hasCricVerseGuide || hasBrokenQuickLink) {
                    const { postLinkedBeginnerGuideToChannel } = await import('./guideDeployService.js');
                    await postLinkedBeginnerGuideToChannel(guild, howToPlayCh).catch(() => { });
                }
            }
            const ownerConsoleCh = guild.channels.cache.find((c) => c.type === ChannelType.GuildText &&
                ['owner-console', 'owner-hq', 'owner-zone', 'admin-hq', 'owner-commands'].includes(normalizeChannelSlug(c.name)));
            if (ownerConsoleCh && botId) {
                const ownerMsgs = await ownerConsoleCh.messages.fetch({ limit: 20 }).catch(() => null);
                const hasOwnerHandbook = Boolean(ownerMsgs?.some((m) => m.author.id === botId && m.content.includes('CRICVERSE OWNER HANDBOOK')));
                const hasBrokenOwnerLink = Boolean(ownerMsgs?.some((m) => m.author.id === botId &&
                    (m.content.includes('[⚡ ') || m.content.includes('[⚡60'))));
                if (!hasOwnerHandbook || hasBrokenOwnerLink) {
                    const { postLinkedOwnerGuideToChannel } = await import('./guideDeployService.js');
                    await postLinkedOwnerGuideToChannel(guild, ownerConsoleCh).catch(() => { });
                }
            }
            if (!hasCalendar || !hasTrades || missingStadiumTeams.length > 0) {
                if (!hasTrades) {
                    await ensureGuildTradeChannel(guild).catch(() => { });
                }
                if (!hasCalendar) {
                    const matchCat = await ensureCategory(guild, '🏏 IPL SEASON & MATCHDAY', 'ipl season');
                    if (unverifiedRole) {
                        await matchCat.permissionOverwrites
                            .edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false, AddReactions: false, Connect: false })
                            .catch(() => { });
                    }
                    const calCh = await ensureTextChannel(guild, {
                        name: '『📅』calendar',
                        slugMatch: ['calendar', 'season-calendar'],
                        parentId: matchCat.id,
                        topic: 'Official CricVerse Season Matchday Calendar, Group Draw & Playoff Schedule.',
                    });
                    if (unverifiedRole) {
                        await calCh.permissionOverwrites
                            .edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false })
                            .catch(() => { });
                    }
                    await calCh.permissionOverwrites.edit(guild.id, { SendMessages: false }).catch(() => { });
                    if (botId) {
                        await calCh.permissionOverwrites
                            .edit(botId, { ViewChannel: true, SendMessages: true, EmbedLinks: true, AttachFiles: true, ManageMessages: true })
                            .catch(() => { });
                    }
                    await prisma.guildConfig.update({
                        where: { guildId: guild.id },
                        data: { calendarChannelId: calCh.id },
                    });
                }
                if (missingStadiumTeams.length > 0) {
                    const stadiumCat = await ensureCategory(guild, '🏟️ IPL STADIUMS', 'ipl stadiums');
                    if (unverifiedRole) {
                        await stadiumCat.permissionOverwrites
                            .edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false, AddReactions: false, Connect: false })
                            .catch(() => { });
                    }
                    for (const team of missingStadiumTeams) {
                        const stSlug = STADIUM_CHANNEL_SLUGS[team.code] || `${team.code.toLowerCase()}-stadium`;
                        const stChName = `🏟️┆${stSlug}`;
                        const stTopic = `${team.emoji} ${team.name} Home Ground — ${team.homeVenue} (${team.homePitchType}) • Live matches broadcast here!`;
                        const stCh = await ensureTextChannel(guild, {
                            name: stChName,
                            slugMatch: stSlug,
                            parentId: stadiumCat.id,
                            topic: stTopic,
                        });
                        if (unverifiedRole) {
                            await stCh.permissionOverwrites
                                .edit(unverifiedRole.id, { ViewChannel: false, SendMessages: false })
                                .catch(() => { });
                        }
                        await prisma.franchiseTeam.update({
                            where: { id: team.id },
                            data: { stadiumChannelId: stCh.id },
                        });
                    }
                }
                const { maybeAutoScheduleReadySeasonOnBoot, publishSeasonCalendarToChannel } = await import('./tournamentService.js');
                await maybeAutoScheduleReadySeasonOnBoot(client, guild.id, season.id).catch(() => false);
                await publishSeasonCalendarToChannel(client, guild.id, season.id).catch(() => { });
            }
            // Ensure Auctioneer role & run sequential Multi-League auto-unlock + sync Registration Board
            await ensureAuctioneerRole(guild, guild.id).catch(() => null);
            const { checkAndAutoUnlockNextLeague, provisionLeagueDiscordSpace, syncRegistrationBoardForGuild, } = await import('./leagueUnlockService.js');
            const extraSeasons = await prisma.leagueSeason.findMany({
                where: { guildId: guild.id, leagueCode: { not: 'IPL' } },
            });
            for (const extra of extraSeasons) {
                if (!extra.auctionChannelId || !guild.channels.cache.has(extra.auctionChannelId)) {
                    await provisionLeagueDiscordSpace(guild, client, extra).catch(() => { });
                }
            }
            const unlockRes = await checkAndAutoUnlockNextLeague({
                guildId: guild.id,
                guild,
                client,
                announce: true,
            }).catch(() => ({ unlocked: false }));
            if (!unlockRes.unlocked) {
                await syncRegistrationBoardForGuild(guild, guild.id).catch(() => { });
            }
        }
        catch {
            // Keep boot resilient across guilds with restrictive permissions
        }
    }
}
