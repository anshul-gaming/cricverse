export const CRICVERSE_OWNER_SECTIONS = [
    {
        key: 'SETUP',
        label: 'Setup & Roles',
        emoji: '🛠️',
        title: '1. Server Setup, Roles, Managers & Advisors',
        subtitle: 'Full guild scaffolding, franchise ownership, co-managers & @🎓 Advisor coaches.',
        aliases: ['1', 'setup', 'roles', 'security', 'managers', 'advisor', 'advisors', 'assign'],
        content: `## 🛠️ 1. SERVER SETUP, ROLES & FRANCHISE OWNERSHIP\n\n` +
            `**Bootstrap & Self-Heal Guild Structure**\n` +
            `• \`/setup\` (\`-setup\`) — Creates/verifies all 12 Franchise Roles, **12 Stadium Channels**, \`#calendar\`, \`#player-trades\`, \`#how-to-play\`, **12 Private War Rooms**, \`#rules\` unlock button, and \`#owner-console\` handbook.\n` +
            `• \`#support\` (` + '`create_ticket`' + `) is preserved intentionally so support tickets remain unaffected.\n\n` +
            `**Manager & Ownership Controls**\n` +
            `• \`/admin registration <open|close>\` — Open or lock new \`/register\` franchise applications.\n` +
            `• \`/admin assign <@user> <team>\` — Appoint or transfer a Head Manager cleanly (syncs Franchise Role & private \`#war-room\` access).\n` +
            `• \`/admin sack <team>\` — Remove current Head Manager & strip War Room access.\n` +
            `• \`/admin assistant <@user|none> <team>\` — Assign or clear a temporary Co-Assistant for a franchise.\n` +
            `• \`/admin setlogo <team> <url>\` — Override a franchise's badge image used across PNG cards.\n\n` +
            `**@🎓 Advisor & Bidder Roles**\n` +
            `• \`/admin advisor <add|remove> <@user>\` — Grant **Advisor** role: Advisors cannot own a team, can inspect every \`#war-room\`, and help managers build squads/tactics.\n` +
            `• \`/auction bidder <target> [team]\` — Transfers the single active **` + '`@🔨 Auction Bidder`' + `** tag cleanly between Manager & Co-Manager.`,
    },
    {
        key: 'RETENTIONS',
        label: 'Retains & Icons',
        emoji: '🔒',
        title: '2. Retentions, Icon Legends & Trade Window',
        subtitle: 'EFTP imports, stat-priced retentions, 91-92 OVR Icon toggle & #player-trades locks.',
        aliases: ['2', 'retentions', 'retain', 'icon', 'icons', 'trade', 'trades', 'eftp'],
        content: `## 🔒 2. RETENTIONS, ICON LEGENDS & TRADE WINDOW\n\n` +
            `**Franchise Icon Legends (91–92 OVR, ₹0 Cr)**\n` +
            `• \`/icon toggle [enabled]\` (\`-icon toggle [on|off]\`) — Globally enable or lock franchise Icon picks & swaps across all 12 teams.\n` +
            `• Every franchise gets **1 Career-History Icon Legend** calibrated around **91–92 OVR** (\`KTK\` & \`RPS\` included; CSK/RR overlap stars kept strictly out of \`RPS\`).\n\n` +
            `**Core Retentions & RTM Rules**\n` +
            `• \`/admin loadeftp\` — Seed previous-season EFTP core/retention eligibility into the database.\n` +
            `• \`/admin megaauction\` — Reset/prepare Mega Auction ruleset and retention state cleanly.\n` +
            `• \`/admin lockretentions\` — Freeze all retentions & RTM cards (3 Capped IND / 1 OS / 1 Uncapped IND max; **KTK & RPS pick from unassigned pools, 0 RTMs**).\n\n` +
            `**Official Trade Window (\`#player-trades\`)**\n` +
            `• \`/admin trades <open|close>\` — Manually open or freeze all player/cash swaps.\n` +
            `• \`/admin tradedeadline <matchday|clear>\` — Auto-lock trades the moment League Matchday \`#X\` starts (Icons stay permanently non-tradable).`,
    },
    {
        key: 'AUCTION',
        label: 'Auction Ops',
        emoji: '🔨',
        title: '3. Mega Auction Operations, Pool Filter & Purse Control',
        subtitle: 'Start/stop/pause gavel controls, unsold re-auction, purse edits & safety resets.',
        aliases: ['3', 'auction', 'purse', 'stimulus', 'unsold', 'resetauction', 'bidding'],
        content: `## 🔨 3. LIVE MEGA AUCTION & PURSE OPERATIONS\n\n` +
            `**Live Hall & Gavel Progression**\n` +
            `• \`/auction start [set] [mode]\` (\`-auction start\`) — Begin continuous lot-by-lot auction across pools (\`picked\` shortlist mode or \`all\`).\n` +
            `• \`/auction continue\` / \`/auction stop\` — Resume after a pause/crash or halt immediately mid-auction cleanly.\n` +
            `• \`/auction next\` / \`/auction pause\` / \`/auction sold\` — Push a single lot, pause/unpause the timer, or force-gavel the active high bid.\n` +
            `• \`/auction poolmode <picked|all>\` & \`/auction timer <10-120>\` — Switch shortlist filtering & set countdown seconds.\n` +
            `• \`/auction roomlock <spectate|private|unlock>\` — Restrict \`#auction-hall\` strictly to **` + '`@🔨 Auction Bidder`' + `** (non-numeric chat auto-deletes except Owner/Admins).\n\n` +
            `**Post-Pool Unsold Re-Auction & Squad Completion**\n` +
            `• \`/auction unsold [nominated|all]\` — Bring back Unsold stars (` + '`nominated`' + ` = manager picks up to **5/team** via \`/auction nominate\`, or \`all\`).\n` +
            `• \`/admin autofillsquads\` — Auto-fill any franchise below the **15-player minimum** at base ₹20L from remaining unsold players.\n\n` +
            `**Purse & Emergency Resets**\n` +
            `• \`/admin purse <team> <lakhs>\` & \`/admin stimulus <lakhs>\` — Adjust one team's balance or inject league-wide stimulus (*100L = ₹1.00 Cr*).\n` +
            `• \`/admin resetauction [all|lot]\` — Safest recovery: clears live/stuck auction state cleanly while keeping Retentions & Icon Legends intact!`,
    },
    {
        key: 'SEASON',
        label: 'Schedule & Sims',
        emoji: '🗓️',
        title: '4. Schedule, Autopilot, Match Sims & Playoff Controls',
        subtitle: '2-Group 16-match draw, automated BTFW-paced autopilot, Stadium threads & Page Playoffs.',
        aliases: ['4', 'schedule', 'autopilot', 'match', 'sim', 'playoffs', 'lineuplock', 'friendly'],
        content: `## 🗓️ 4. SCHEDULE, AUTOPILOT & PLAYOFF OPERATIONS\n\n` +
            `**2-Group League Draw, Auto-Schedule & Calendar**\n` +
            `• \`/schedule autoseason [kickoff_ist] [start_date] [mode]\` (\`-autoschedule [19:30] [tomorrow]\`) — **One-shot 1-Matchday/Day plan:** draws 96 matches across 16 days (+4 Playoff days), fills missing XIs & posts Multi-Phase \`#calendar\`.\n` +
            `• \`/schedule setgroup <team> <1|2>\` & \`/schedule generate [single|double|reshuffle]\` — Customize groups or draw 96 matches.\n` +
            `• \`/schedule postpone [days]\` (\`-postpone 1d\`) & \`/schedule settime <19:30> [only_today]\` (\`-settime 20:00\`) — Shift first match IST time & auto-cascade **+15m** match slots.\n` +
            `• \`/schedule calendar\` — Refreshes \`#calendar\`.\n\n` +
            `**Daily Strict-Slot Matchday Engine (WispByte Safe)**\n` +
            `• \`/schedule autopilot [enabled] [kickoff_ist] [mode] [run_now]\` (\`-autopilot on 19:30\`, \`-runmatchday\`) — Plays **1 Matchday/Day** waiting strictly for each **+15m** slot (` + '`~10s/over`' + `), archiving Scorecards into Stadium Threads!\n` +
            `• \`/lineup lock [locked]\` (\`-lineuplock\`) — Lock/unlock Playing XIs before kickoffs.\n\n` +
            `**Manual Sims & 6-Team Page Playoffs**\n` +
            `• \`/match sim [mode] [#]\`, \`/match sim_matchday [mode]\`, \`/match stop\` (\`-stopmatch\`), \`/match friendly <home> <away>\` — Owner/Head Admin live controls & emergency halt.\n` +
            `• \`/admin resetmatches [clear_schedule]\` (\`-resetmatches [clear]\`) — Wipe played match results, stadium threads, stats & standings cleanly keeping squads/tactics intact.\n` +
            `• \`/schedule playoffs\` — Seeds **Top 3 from Group 1 & Group 2** (` + '`Q1`' + ` #1v#1, ` + '`Elim 1 & 2`' + ` #2v#3 crossover, ` + '`Elim SF`' + `, ` + '`Q2`' + `, ` + '`Final`' + `) and advances bracket rounds!`,
    },
    {
        key: 'OPS',
        label: 'Form & DevOps',
        emoji: '⚙️',
        title: '5. 5-Arrow Form Emojis, Seasons, Guides & DevOps',
        subtitle: 'Custom form arrow emojis, new season rollovers, #how-to-play / #owner-console publishing & git ops.',
        aliases: ['5', 'ops', 'form', 'formemojis', 'newseason', 'docs', 'postguide', 'postowner', 'postdocs', 'gitpull'],
        content: `## ⚙️ 5. FORM ARROWS, SEASONS, GUIDES & DEVOPS\n\n` +
            `**5-Arrow Dynamic Form System**\n` +
            `• \`/admin formemojis [reset]\` — Auto-binds your 5 custom server arrow emojis (**Peak** \`+5/+4\`, **Hot** \`+2/+2\`, **Steady** \`0\`, **Cold** \`-2/-2\`, **Slump** \`-5/-6\`) or falls back cleanly until uploaded.\n` +
            `• Updated automatically from Rolling-5 T20 match impact & displayed on \`/form\`, \`/lineup\`, and Match XIs.\n\n` +
            `**Guides, Console Handbook & Documentation Publishers**\n` +
            `• \`/admin postguide\` (\`-postguide\`) — Rebuilds clickable **Beginner Guide & Quick Start** inside \`#how-to-play\`.\n` +
            `• \`/admin postowner\` (\`-postowner\`) — Rebuilds this **Owner Console Handbook & Quick Runbook** inside \`#owner-console\`.\n` +
            `• \`/admin postdocs\` (\`-postdocs\`) — Publishes the full written **CricVerse Mechanics Manual** to \`#documentation\` (or target channel).\n` +
            `• \`/ownerhelp [section]\` (\`-ownerhelp\`) — Interactive 5-chapter private Owner Console manual.\n\n` +
            `**Season Lifecycle, Owner Shield & WispByte Updates**\n` +
            `• \`/antiping [enabled]\` (\`-antiping [on|off]\`) *(Owner only)* — Blocks non-admin @mentions (via AutoMod) AND replies to your old messages, redirecting to \`#how-to-play\`!\n` +
            `• \`/admin newseason\` — Archives Champion, Orange/Purple/MVP Caps & Record Book and cleanly resets league/form state for Season +1.\n` +
            `• \`-gitpull\` / \`-gitpullback\` *(Bot Owner only)* — Pulls latest production build (\`wispbyte\` / \`main\`) or rolls back without losing PostgreSQL state; always guarded by \`npm run check:resources\`.`,
    },
];
export const CRICVERSE_OWNER_QUICK_START = [
    '## ⚡ 60-SECOND OWNER SEASON RUNBOOK',
    '> *Follow this exact Commissioner sequence from fresh server setup to Championship Final!*',
    '',
    '**1️⃣ Server & Registration** → Run `/setup`, upload the 5 Form Arrow emojis & run `/admin formemojis`, then `/admin registration open` so managers claim `MI`–`RPS` via `/register`. Assign advisors (`/admin advisor`) if helping teams.',
    '**2️⃣ Icons & Retentions** → Keep `/icon toggle on` until all 12 teams draft a `91–92 OVR` Legend, run `/admin loadeftp` if continuing a league, review `/retentions`, and lock with `/admin lockretentions`.',
    '**3️⃣ Mega Auction** → Tell managers to shortlist wanted stars (`/auction pick`) in `picked` mode, assign active `@🔨 Auction Bidder`s, run `/auction start`, run `/auction unsold nominated` at the end for up to **5 Unsold Re-Auction picks/team**, then verify 15+ squads (`/admin autofillsquads` if needed).',
    '**4️⃣ Season & Autopilot** → Open trades (`/admin trades open`) + set deadline (`/admin tradedeadline 10`), run `/schedule autoseason` (`-autoschedule 19:30`) to plan **1 Matchday/Day** sequentially one after another (`16` League + `4` Playoff days), fill missing XIs & launch Multi-Phase `#calendar`.',
    '**5️⃣ Playoffs & Next Season** → Run `/schedule playoffs` after Matchday 16 to crown Champions via the 6-Team Page Playoff Bracket, archive awards, and launch Season +1 with `/admin newseason`!',
].join('\n');
export const CRICVERSE_FULL_DOC_MESSAGES = [
    {
        key: 'OVERVIEW',
        emoji: '🏏',
        title: '1. CricVerse Overview & 12-Franchise Architecture',
        content: `## 🏏 1. CRICVERSE OVERVIEW & 12-FRANCHISE ARCHITECTURE\n` +
            `CricVerse is a full-cycle multiplayer IPL Franchise Management & Ball-by-Ball T20 Simulator built for long-running Discord leagues.\n` +
            `• **12 Official Franchises:** \`MI\`, \`CSK\`, \`RCB\`, \`KKR\`, \`SRH\`, \`DC\`, \`RR\`, \`PBKS\`, \`LSG\`, \`GT\`, plus expansion franchises **Kochi Tuskers Kerala (\`KTK\`)** and **Rising Pune Supergiant (\`RPS\`)**.\n` +
            `• **368 Real Curated Players:** **320 Pool & Retainable Stars** across 18 IPL Auction Pools (\`M1\`–\`UF2\`) + **48 Career-History Icon Legends** calibrated cleanly around **91–92 OVR**.\n` +
            `• **Pure Persistence:** Every rupee, retention, trade, match ball, 5-arrow form point, fantasy pick, bet slip, and season record lives inside PostgreSQL/Prisma.`,
    },
    {
        key: 'ROLES_WARROOMS',
        emoji: '🛡️',
        title: '2. Co-Managers, Advisors & Private War Rooms',
        content: `## 🛡️ 2. CO-MANAGERS, ADVISORS & PRIVATE WAR ROOMS\n` +
            `• **Isolated War Rooms:** Every team owns a role-gated \`#war-room\` hidden from all rival coaches and standard moderators.\n` +
            `• **Co-Managers (\`/comanager\`):** Head Managers can appoint up to **3 Co-Managers** and distribute specific powers (` + '`Full Access`' + `, ` + '`Auction`' + `, ` + '`Tactics`' + `, ` + '`Lineup`' + `, ` + '`Retentions`' + `).\n` +
            `• **Active \`@🔨 Auction Bidder\`:** Only one designated bidder per franchise (Manager or Co-Manager) can bid live in \`#auction-hall\` (\`/auction bidder\` swaps mid-auction).\n` +
            `• **@🎓 Advisor Role:** Dedicated league mentors who cannot own a franchise, gain read/help access across all War Rooms, and assist managers with auction strategy & XI construction.`,
    },
    {
        key: 'ICONS_RETENTIONS',
        emoji: '👑',
        title: '3. Icon Legends (91–92 OVR), Stat Prices & RTM Cards',
        content: `## 👑 3. ICON LEGENDS, STAT RETENTIONS & RTM CARDS\n` +
            `• **Franchise Icon Legend (\`/icon\`):** Each team picks **1 career-history Icon Legend** (\`91–92 OVR\`) at **₹0 Cr** while the Admin icon toggle is enabled. CSK/RR players are excluded from \`RPS\` so every expansion pool stays distinct.\n` +
            `• **Standard 10 Retention Rules:** Up to **5 slots** (**3 Capped IND**, **1 Overseas**, **1 Uncapped IND**). Costs are computed strictly from ` + '`0–100`' + ` stats, capped at **₹18.00 Cr** (` + '`/retainables`' + `).\n` +
            `• **Slot-Strict RTM:** Releasing a retained player before lock returns purse & unlocks a **🪪 RTM Card** — usable **only** if that player's category still has an open slot (**3/3 Capped filled = 0 Capped RTMs**).\n` +
            `• **KTK & RPS:** Pick eligible unassigned players (` + '`3 Capped + 1 OS + 1 Uncapped`' + `) with **0 RTM cards**.`,
    },
    {
        key: 'AUCTION_MECHANICS',
        emoji: '🔨',
        title: '4. Mega Auction, Pool Picking, Reserve Lock & AI Helper',
        content: `## 🔨 4. MEGA AUCTION, POOL PICKING & AI HELPER\n` +
            `• **Manager Pool Shortlists (\`/auction pick\`):** Managers pick wanted players across all 18 pools (` + '`M1`' + `–` + '`UF2`' + `) so the auction skips unwanted filler in ` + '`picked`' + ` mode.\n` +
            `• **Dynamic 15-Player Reserve Lock:** Teams must finish with **15–25 players** (max **8 Overseas**). **₹20 Lakh × remaining missing slots to reach 15** stays locked automatically (*e.g., 10 slots needed = ₹2.00 Cr locked*).\n` +
            `• **Fast Clean Hall (\`#auction-hall\`):** Only numeric bids (` + '`2`' + `, ` + '`4.5`' + `, ` + '`75l`' + `) and bot/owner messages survive; spam deletes automatically.\n` +
            `• **AI Auction Helper (\`/auction helper\`):** Scores team gaps (Top Order, Middle, Keeper, Finisher, Pace, Spin, OS slots) and prints live **BID / HOLD / PASS** ceiling guidance.\n` +
            `• **Post-Pool Unsold Re-Auction (\`/auction nominate\`):** Every franchise nominates up to **5 Unsold players** to return for final bidding.`,
    },
    {
        key: 'TRADES_LINEUPS',
        emoji: '📋',
        title: '5. Trades (#player-trades), XI Builder & Overseas Rules',
        content: `## 📋 5. TRADES, XI BUILDER & OVERSEAS RULES\n` +
            `• **Official Trade Hub (\`/trade\`):** Propose multi-player + cash swaps into \`#player-trades\`. Automatically validates min-15 reserve purses, max-25 squad limit, max-8 OS cap, and blocks trading Icon Legends.\n` +
            `• **Click-and-Pick XI Builder (\`/lineup builder\`):** Interactive menu-driven builder to pick **11 Starters**, assign **Captain (C)**, **Vice-Captain (VC)**, **Wicketkeeper (WK)**, pick up to **5 Impact Bench** candidates, and reorder **Batting #1–#11** (\`/lineup order\`).\n` +
            `• **Match Overseas Cap:** Maximum **4 Overseas in Starting XI** — a **5th Overseas** is strictly allowed to enter later as your single **Impact Player**!`,
    },
    {
        key: 'TACTICS_IMPACT',
        emoji: '🧠',
        title: '6. Secret War Room Tactics & Bat/Bowl-First Impact Sub',
        content: `## 🧠 6. SECRET WAR ROOM TACTICS & IMPACT PLAYER ENGINE\n` +
            `• **Zero-Leak Strategy (\`/tactics\`):** Configure **Powerplay (1–6)**, **Middle (7–15)** & **Death (16–20)** aggression, **2D Field Presets**, Bowling Lines, per-batter styles, bowler field overrides, head-to-head **Matchups**, and **Overs 1–20 Bowling Rotations**.\n` +
            `• **Free Toss XI Flip & Bat/Bowl-First Impact Sub:** Inside **🔄 Impact Plans**, configure a free **🪙 Toss XI Flip** per scenario (start different XI players when Bat First vs Bowl First without burning their sub) **plus** separate **Plan A / Plan B** Impact Sub triggers (\`2nd Innings Start\`, \`Specific Innings & Over\`, \`At 3+/4+ Wickets Lost\`) and exact **Sub IN / Sub OUT** choices.\n` +
            `• **Live Overrides:** Managers can still intervene ball-by-ball / over-by-over inside their live match controls — even switching the queued Impact Player before it fires!`,
    },
    {
        key: 'TOURNAMENT_FORM',
        emoji: '🗓️',
        title: '7. 2-Group League, 6-Team Playoffs, Autopilot & 5-Arrow Form',
        content: `## 🗓️ 7. 2-GROUP LEAGUE, PLAYOFFS, AUTOPILOT & 5-ARROW FORM\n` +
            `• **96-Match Group Stage:** **Group 1 (6 teams)** & **Group 2 (6 teams)** — each franchise plays own-group rivals **twice (10)** and other-group teams **once (6)** = **16 League Matches**.\n` +
            `• **6-Team Page Playoffs:** **Top 3 per Group** qualify: \`Q1\` (**G1 #1 vs G2 #1** → Winner to Final), \`Elim 1\` (**G1 #2 vs G2 #3**) & \`Elim 2\` (**G1 #3 vs G2 #2**) → Winners meet in \`Elim SF\` → Winner faces ` + '`Q1 Loser`' + ` in \`Q2\` → Winner faces \`Q1 Winner\` in **Grand Final**!\n` +
            `• **Hands-Free Autopilot & Stadium Threads:** Automated matches run inside each team's home **Stadium channel** with BTFW slow live pacing and auto-archive final scorecards & POTM into a dedicated **Match Thread**.\n` +
            `• **5-Arrow Dynamic Form (\`/form\`):** Rolling 5-match performance form shifts effective Batting/Bowling ratings from **🟢 Peak (\`+5/+4\`)** down to **🔴 Slump (\`-5/-6\`)**.`,
    },
    {
        key: 'FANTASY_ODDS',
        emoji: '🎯',
        title: '8. Matchday Digests, Fantasy 5 & Sportsbook Odds',
        content: `## 🎯 8. MATCHDAY DIGESTS, FANTASY 5 & SPORTSBOOK ODDS\n` +
            `• **Newspaper Digest & POTD Graphics (\`/schedule digest\`):** Generates full Matchday recaps, biggest upsets, Cap movers & **Player of the Day (POTD)** artwork.\n` +
            `• **Fantasy 5 (\`/fantasy\`):** Draft **3 Starters** (**#1 = 2x Captain** + **1.5x VC bonuses**) and **2 Auto-Sub Bench** stars each week to climb the season Fantasy Leaderboard.\n` +
            `• **Pre-Match Algorithmic Odds (\`/odds\`, \`/predict\`):** Live strength, venue pitch & 5-arrow form models compute decimal match odds and settle virtual coin wagers automatically at full time.`,
    },
];
