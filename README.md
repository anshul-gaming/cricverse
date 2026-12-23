# 🏏 CricVerse — IPL Team Manager, Mega Auction & T20 Tactics Simulator

> **Massive Multiplayer Cricket Franchise Management, Mega Auction & Ball-by-Ball T20 Tactical Engine for Discord**
> Build a 15–25 man squad across 18 IPL Auction Pools, manage confidential War Room tactics, execute **Bat-First / Bowl-First Impact Player plans**, make real-time over switches, and battle through a **2-Group Season + 6-Team Page-Playoff Bracket** — complete with **5-Arrow Player Form** and autonomous **Autopilot Matchdays**.

---

## 🌟 Highlights

- **12 Official IPL Franchises (`MI`, `CSK`, `RCB`, `KKR`, `SRH`, `DC`, `RR`, `PBKS`, `LSG`, `GT`, `KTK`, `RPS`)**:
  - Bundled official PNG logos (`assets/teams/*.png`), home stadiums & capacities, custom pitch types (`FLAT_HIGHWAY`, `PACE_BOUNCE`, `SPIN_TURNER`, `BALANCED`), franchise mottos, and **private `#war-room` channels** invisible to rival managers.
  - Supports **Head Managers**, up to **3 Co-Managers (`/comanager`)** with split duties (`Retentions`, `Lineup`, `Tactics & Live`, `Auction Bidder`), and league-wide **🎓 Advisors (`/admin advisor`)**.
- **368 Real IPL & International Players (`320` Pool/Retainable Players + `48` Career Icon Legends)**:
  - Granular **0–100 ratings**: `OVR`, `BAT`, `BWL`, `FLD`, `WK`, `Bat vs Pace`, `Bat vs Spin`, `Power`, `Timing`, `Pace Speed`, `Swing/Seam`, `Death Bowling`, `Spin Turn`, `Spin Control`, `Temperament`, and `Fitness`.
  - **12 × 4 Franchise Icon Legends (`91–92 OVR`)**: Every franchise drafts 1 career-history Icon Legend (`₹0 Cr` fee) via `/icon pick` / `/icon change`.
  - `/player view` renders a **Meridian Crown Player Stats Card** with cricketer portrait (`assets/players/`).
- **Retentions, RTMs, 18 Auction Pools, AI Helper & Number Bidding (`#auction-hall`)**:
  - **Retentions & RTMs:** Up to **5 retentions/RTMs** (`3` Capped Indians + `1` Overseas + `1` Uncapped Indian; **₹18.00 Cr** stat cap; skipped slots convert to **🪪 RTM Cards**; `KTK` & `RPS` pick from unassigned pools with 0 RTMs).
  - **Pool Shortlisting (`/auction pick` & `/pools`):** Managers shortlist wanted targets across all **18 IPL Pools** (`M1`–`M3`, `BA1`–`BA2`, `WK1`, `AR1`–`AR3`, `FA1`–`FA3`, `SP1`, `UB1`, `UW1`, `UA1`, `UF1`–`UF2`) so auctions skip unwanted filler.
  - **₹20L/Slot Reserve Lock + AI Strategist (`/auction helper`):** Enforces dynamic `₹20 Lakh × remaining slots` purse lock up to **15 players** and computes squad gaps + bid verdicts.
  - **Live Number-Only Bidding:** Designated `@🔨 Auction Bidder` types numbers (`2`, `4.5`, `75l`, `20l`) directly inside `#auction-hall` with anti-sniping timer extensions, `/auction stop|pause|continue`, live RTM prompts, and post-pool **5-Unsold Picks Re-Auction** (`/auction nominate`).
- **Official Trade Window (`#player-trades` & `/trade`)**:
  - Multi-player swaps, all-cash buyouts (`+cash` / `-cash`), purse-reserve validation, Overseas cap (`<= 8`) checks, automatic cleanup of old XI/over-plan references, and configurable **Trade Deadline Matchday** (`/admin tradedeadline`).
- **Deep Confidential Tactical Engine (`/tactics` & Live Match Console)**:
  - **Zero-Typing XI Builder (`/lineup builder`, `/lineup order`):** Interactive dropdown Playing XI & batting position builder (`#1–#11`), max **4 Overseas in XI** with **5th Overseas** legal as Impact Player.
  - **Pre-Match Blueprint (`/tactics`):** Phase aggression (`PP`/`Mid`/`Death`), **2D Field Presets** & bowling lines per phase, Pace vs Spin defaults, per-batter tempo/intent (`Play Slow`, `Anchor`, `Target Pace/Spin`, `Hold Till Death`), per-bowler custom field/line/plan, Opposition Batter Matchups, and **Over 1–20 Bowler Planner**.
  - **Bat-First vs Bowl-First Impact Player Plans (`/tactics` → `🔄 Impact Plans`):** Separate auto-triggers for batting first vs bowling first (`Innings 2 Start`, `Innings 1/2 Over X`, `Collapse at Wkts`, or `Auto`) with exact **IN / OUT** pairs — **plus real-time `🔄 Live Impact Sub` swaps mid-match**!
  - **Live Match Broadcast Controls:** Over-by-over **2D Highlight Replay GIFs**, 2D Field Shift animations, `Pick Next Bowler`, `Line & Tempo`, `Strategic Timeouts`, **15-second Interactive DRS** (`📺 T` signal), Rain/DLS, and Super Overs.
- **2-Group League, 6-Team Page Playoffs, 5-Arrow Persistent Form & Autopilot**:
  - **Season Format (`/schedule generate`):** Two 6-team groups (`2×` own group + `1×` cross-group = `16` matches/team, `96` total), Top 3 per group advance to the **6-Team Page-Playoff Bracket** (`Q1`, `Eliminator 1 & 2`, `Eliminator SF`, `Qualifier 2`, `Final`).
  - **Persistent 5-Arrow Player Form (`/form`, `/admin formemojis`):** Tracks 5 tiers (`🟢 Peak +5 OVR`, `🟩 Good +3`, `🟡 Steady 0`, `🟠 Cold -3`, `🔴 Slump -6`) + fatigue across matchdays with rendered **5-Match Trend Graphs** & **League Hot/Cold Boards**.
  - **Autonomous Stadiums & 1-Matchday/Day Calendar (`/schedule autoseason`, `/schedule autopilot`):** Auto-provisions `#calendar`, `#player-trades`, and `12` Stadium channels, schedules **1 Matchday per Day** (`19:30 IST` default) executing each day's 6 fixtures **one after another** sequentially with BTFW slow live pacing (`12s` overs, `3.5s` death thriller balls, `30s` innings break) and archiving full scorecards inside Stadium match threads.

---

## 📚 Documentation & Beginner Guides

- **[Complete Commands Directory](COMMANDS.md)** — Full table mapping every `/` Slash Command, `-` Prefix Alias, and use case across all modules.
- **In-Discord Beginner Guide (`/guide` / `-guide`):** Interactive 6-chapter beginner manual & **60-Second Quick Start**.
- **Owner Console Handbook (`/ownerhelp` / `-ownerhelp`):** Interactive 5-chapter Commissioner/Admin handbook & **60-Second Owner Season Runbook** (also published to `#owner-console`).
- **Server Channel Publishers (`#how-to-play`, `#owner-console`, `#documentation`):** Run `/setup`, `/admin postguide`, `/admin postowner`, or `/admin postdocs` to post BTFW-style plain-markdown chapters + Clickable Discord Message Jump Directories!

---

## ⚙️ Quick Start & WispByte Safe Deployment

```bash
npm install
cp .env.example .env   # Set DATABASE_URL, DISCORD_TOKEN (or CRICVERSE_TOKEN)
npm run build          # Runs prisma generate && tsc (capped --max-old-space-size=256)
npm run check:resources
npm start              # Runs HTTP keep-alive server + node --max-old-space-size=256 dist/index.js
```

> **Branch Policy:** Source development lives on `main`. Production WispByte deployments run from `wispbyte` with prebuilt `dist/` and `generated/prisma/client/` (`npm run check:resources` enforced before push).
