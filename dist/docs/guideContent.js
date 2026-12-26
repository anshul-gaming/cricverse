export const CRICVERSE_BEGINNER_SECTIONS = [
    {
        key: 'START',
        label: 'Start & Icons',
        emoji: '🚀',
        title: '1. Quick Start, Team Claim & Icon Legend',
        content: `## 🚀 1. FIRST 2 MINUTES (START HERE)\n\n` +
            `**Step 1 — Verify & Unlock Server**\n` +
            `• Visit #rules and click **✅ Read & Unlock Server** to access all community, auction, and match rooms.\n\n` +
            `**Step 2 — Claim Your IPL Franchise (\`/register\`)**\n` +
            `• Head to #manager-application and run \`/register <team>\` *(or click **📝 Apply as Team Manager**)*. \n` +
            `• Once approved, you receive your **Franchise Role** + exclusive **private \`#war-room\`** (invisible to all rival managers).\n\n` +
            `**Step 3 — Draft Your 91–92 OVR Franchise Icon Legend (\`/icon pick\`)**\n` +
            `• Every franchise drafts **1 career-history Legend** (*e.g. Dhoni, Kohli, Tendulkar, Gayle, Rashid, Kallis, Gilchrist*) for **₹0 Cr**!\n` +
            `• Run \`/icon list\` to compare stats, \`/icon pick <name>\` to claim, or \`/icon change <name>\` while unlocked.\n\n` +
            `**Step 4 — Split Work With Co-Managers (\`/comanager\`)**\n` +
            `• Busy during auctions or matches? Run \`/comanager assign @user\` (up to **3** Co-Managers) and split **Retentions**, **Lineup**, **Tactics**, and **` + '`@🔨 Auction Bidder`' + `**!`,
    },
    {
        key: 'RETENTIONS',
        label: 'Retain & RTM',
        emoji: '🔒',
        title: '2. Mega Retentions, Stat Prices & RTM Cards',
        content: `## 🔒 2. RETENTIONS & RTM CARDS\n\n` +
            `**Your 5 Core Slots (Standard 10 Franchises)**\n` +
            `• Up to **5 Retentions / RTMs**: max **3 Capped Indians**, **1 Overseas (Foreigner)**, and **1 Uncapped Indian**.\n` +
            `• Check eligible players & exact ₹ costs anytime via \`/retainables\` (\`-retainables\`).\n` +
            `• Stat-driven costs scale with \`0–100\` OVR (**₹18.00 Cr Max**; role players ~₹6–₹12 Cr; uncapped ₹1–₹4 Cr).\n` +
            `• Run \`/retain <player>\` to lock a player, or \`/release <player>\` before lock to free purse & convert the slot back into a **🪪 RTM Card**.\n\n` +
            `**Expansion Franchises (\`KTK\` & \`RPS\`)**\n` +
            `• **Kochi Tuskers Kerala** & **Rising Pune Supergiant** pick from unassigned pools (no RTM cards).\n\n` +
            `**Slot-Strict RTM Rule**\n` +
            `• If you already retained **3/3 Capped Indians**, you **cannot** RTM another Capped Indian in the auction — save at least 1 slot in that exact category if you plan to RTM a star!`,
    },
    {
        key: 'AUCTION',
        label: 'Mega Auction',
        emoji: '🔨',
        title: '3. Mega Auction, Pool Picking & AI Helper',
        content: `## 🔨 3. LIVE MEGA AUCTION SURVIVAL GUIDE\n\n` +
            `**Before Auction Day — Pick Your Wanted Targets (\`/auction pick\`)**\n` +
            `• Browse all **18 IPL Pools** (\`/pools\`) and click-to-shortlist wanted players via \`/auction pick\` so the auction skips unwanted players!\n\n` +
            `**During Live Bidding in #auction-hall**\n` +
            `• Only your team's active **` + '`@🔨 Auction Bidder`' + `** (1 per franchise; swap anytime via \`/auction bidder\`) bids by typing numbers: \`2\` = ₹2 Cr, \`4.5\` = ₹4.50 Cr, \`50l\` = ₹50 Lakh.\n` +
            `• Non-bidder messages in #auction-hall auto-delete so bidding stays fast and clean.\n\n` +
            `**Smart Reserve Lock & AI Scout (\`/auction helper\`)**\n` +
            `• Every team must build **15–25 players** (max **8 Overseas**). **₹20 Lakh × remaining missing slots** to reach 15 is locked automatically (*10 slots left = ₹2.00 Cr locked*).\n` +
            `• Run \`/auction helper [player]\` *(in your War Room)* for instant **BID / HOLD / PASS** AI verdicts based on your gaps & locked purse!\n\n` +
            `**Post-Pool Unsold Re-Auction (\`/auction nominate\`)**\n` +
            `• After all 18 pools finish, every team can nominate up to **5 Unsold players** to come back for a second bidding war!`,
    },
    {
        key: 'LINEUP',
        label: 'Lineup & Trades',
        emoji: '📋',
        title: '4. Playing XI Builder, Impact Bench & Trade Window',
        content: `## 📋 4. SQUAD, XI BUILDER & OFFICIAL TRADES\n\n` +
            `**Click-and-Pick XI Builder (\`/lineup builder\` & \`/lineup order\`)**\n` +
            `• Zero typing! Select your **11 Starters**, reorder batting positions **#1–#11**, appoint **Captain (C)**, **Vice-Captain (VC)** & **Wicketkeeper (WK)**, and pick up to **5 Impact Bench** players via menus.\n` +
            `• Or tap \`/lineup auto\` for an instant balanced XI + PNG Broadcast Card (\`/lineup view\`).\n` +
            `• **Overseas Match Limit:** Max **4 Overseas in Starting XI** — a **5th Overseas** can still enter mid-match as your 1 **Impact Player**!\n\n` +
            `**Official Trade Window in #player-trades (\`/trade\`)**\n` +
            `• Swap players and/or cash with rival managers: \`/trade propose <team> give:<players> get:<players> cash:<±2cr>\`.\n` +
            `• Enforces min-15 reserve lock, max-25 squad, max-8 Overseas, and blocks trading Icon Legends (*auto-locks at Commissioner's \`/admin tradedeadline\` Matchday*).`,
    },
    {
        key: 'TACTICS',
        label: 'Tactics & Impact',
        emoji: '🧠',
        title: '5. Secret War Room Tactics, Bat/Bowl-First & Live Impact Sub',
        content: `## 🧠 5. WAR ROOM TACTICS & IMPACT PLAYER SYSTEM\n\n` +
            `**Set Once, Runs Even Offline (\`/tactics\` inside your #war-room)**\n` +
            `• **Phase Plans:** Set Batting Aggression, **2D Field Presets**, Bowling Lines & Plans for **Powerplay (1–6)**, **Middle (7–15)** & **Death (16–20)**.\n` +
            `• **Per-Player & Matchups:** Give individual batters roles (\`Play Slow\`, \`Anchor\`, \`Finisher Blitz\`, \`Target Pace/Spin\`), override specific bowlers' fields, trap rival stars under **⚔️ Matchups**, and schedule **📅 Overs 1–20**!\n\n` +
            `**Bat-First vs Bowl-First Starters & Impact Sub (\`/tactics\` → \`🔄 Impact Plans\`)**\n` +
            `• **🪙 Free Toss XI Flip:** Swap 1 starter right after the Coin Toss depending on **Bat First vs Bowl First** (*0 Impact Subs spent!*) — e.g. start an extra batter if batting 1st, or a bowler if bowling 1st.\n` +
            `• **🔄 1 Match Impact Sub:** Set separate **Plan A (Batting First)** and **Plan B (Bowling First)** triggers (\`2nd Innings Start\`, \`At 3+/4+ Wickets\`, or \`Over #X\`) + exact **Sub IN / OUT**!\n\n` +
            `**Real-Time Live Match Coaching**\n` +
            `• Under every live Over Card inside Stadium channels, click **🗺️ 2D Field**, **🪵 Line & Tempo**, **🎯 Next Bowler**, **🔄 Live Impact Sub** *(1 swap/match in real time!)*, **⏱️ Timeout**, or challenge via **15s 📺 DRS**!`,
    },
    {
        key: 'SEASON',
        label: 'Playoffs & Form',
        emoji: '🏆',
        title: '6. 2-Group League, 6-Team Playoffs, 5-Arrow Form & Fantasy',
        content: `## 🏆 6. SEASON SCHEDULE, FORM & FANTASY 5\n\n` +
            `**2-Group IPL Blueprint & 6-Team Page Playoffs**\n` +
            `• **12 Teams in 2 Groups of 6 (\`/schedule groups\`):** Play your own group twice (` + '`2×5 = 10`' + `) + other group once (` + '`1×6 = 6`' + `) = **16 League Games/team (96 matches)**.\n` +
            `• **6-Team Bracket (\`-bracket\`):** Top 3 per group advance! **#1 G1 vs #1 G2** play **Q1** (winner to Final); **Elim 1 (#2 G1 vs #3 G2)** & **Elim 2 (#2 G2 vs #3 G1)** → **Elim SF** → **Q2 vs Q1 Loser** → **IPL Final**!\n` +
            `• Every completed match posts results & full scorecards cleanly inside its **Stadium Match Thread**.\n\n` +
            `**5-Arrow Persistent Player Form (\`/form\`)**\n` +
            `• Match performances carry across games via **5 Form Tiers**: Peak (\`+5 OVR\`), Good (\`+3\`), Steady (\`0\`), Cold (\`-3\`), Slump (\`-6\`). View **5-Match Trend Cards** (\`/form <player>\`), \`/h2h\`, \`/records\` & \`/caps\`!\n\n` +
            `**Fantasy 5 & Matchday Betting**\n` +
            `• Draft **3 Starters (#1 = 2× Captain) + 2 Bench** via \`/fantasy pick <5 names>\`, inspect \`/odds\`, and stake coins via \`/predict place\` (\`-bet <#match> <pick> <stake>\`)!`,
    },
];
export const CRICVERSE_CONCISE_QUICK_GUIDE = `# ⚡ 60-SECOND QUICK START (NEW CRICVERSE MANAGERS)\n` +
    `> *Just joined CricVerse? Follow these **5 steps** to draft a contender and run your franchise cleanly.*\n\n` +
    `**1️⃣ Unlock & Claim Franchise (#rules → #manager-application)**\n` +
    `• Click **✅ Read & Unlock Server** in #rules → run \`/register <team>\` → claim your **1 Free 91–92 OVR Icon** with \`/icon pick <name>\`.\n` +
    `• Split workload anytime via \`/comanager assign @user\` *(Retentions, Lineup, Tactics, Bidder)*.\n\n` +
    `**2️⃣ Lock Core Retentions & Save RTMs (\`/retainables\`)**\n` +
    `• Retain up to **3 Capped IND + 1 Overseas + 1 Uncapped IND** (\`/retain\`). Unfilled slots become **🪪 RTM Cards** *(strictly matching that category!)*.\n\n` +
    `**3️⃣ Shortlist Pools & Dominate #auction-hall**\n` +
    `• Mark targets with \`/auction pick\` • check gaps & ₹20L/slot locked reserve via \`/auction helper\`.\n` +
    `• Only \`@🔨 Auction Bidder\` types numbers (` + '`2`, `4.5`, `50l`' + `) in #auction-hall • nominate **5 Unsold players** via \`/auction nominate\`.\n\n` +
    `**4️⃣ Build XI & Secret War Room Tactics (#war-room ONLY)**\n` +
    `• \`/lineup builder\` + \`/lineup order\` → max **4 Overseas in XI** (+ 5th allowed via Impact Sub) + up to **5 Impact Bench** slots.\n` +
    `• Open \`/tactics\` to configure phase fields, matchups, Over 1–20 bowlers & **Bat-First / Bowl-First Impact Sub plans**.\n\n` +
    `**5️⃣ Follow Live Matchdays, Form & Fantasy 5**\n` +
    `• Check \`-fixtures 1\` / \`-fixtures mine\`, #calendar, \`/standings\`, \`/schedule bracket\`, \`/form\` & \`/caps\`.\n` +
    `• Adjust **2D Fields**, **Line & Tempo**, **Next Bowler**, **🔄 Live Impact Sub** & **15s 📺 DRS** live during games, plus play \`/fantasy pick\` & \`/predict place\`!`;
