# CricVerse — IPL Team Manager & Simulator Bot 🏏🏆

A complete **IPL Franchise Management, Mega Auction, Fantasy, Predictions & 20-Over Cricket Simulator** for Discord (Slash `/` + Prefix `-` commands, Interactive Buttons & Select Menus, Meridian Crown Canvas Cards, and Crash-Safe PostgreSQL Persistence).

---

## Core Features

- **10 Official IPL Franchises (`MI`, `CSK`, `RCB`, `KKR`, `SRH`, `DC`, `RR`, `PBKS`, `LSG`, `GT`)**:
  - Bundled official PNG logos (`assets/teams/*.png`), home stadiums & capacities, pitch profiles (`FLAT_HIGHWAY`, `PACE_BOUNCE`, `SPIN_TURNER`, `BALANCED`), franchise mottos, IPL titles, and ₹120 Cr purses.
  - `/team` (`-team`) renders a **Franchise Info Showcase Card** with team logo, manager, captain/VC, keeper, purse left, squad depth, overseas slots, standings record, NRR, and Top 4 marquee stars with portraits.
- **282 Real IPL & International Players (Strictly 0 Pakistan Players)**:
  - Granular **0–100 ratings**: `OVR`, `BAT`, `BWL`, `FLD`, `WK`, `Bat vs Pace`, `Bat vs Spin`, `Power`, `Timing`, `Pace Speed`, `Swing/Seam`, `Death Bowling`, `Spin Turn`, `Spin Control`, `Temperament`, and `Fitness`.
  - Complete roles: Specialist Batters, Wicketkeepers, `PACE_ALL_ROUNDER`, `SPIN_ALL_ROUNDER`, Fast Bowlers, and Spinners.
  - Live cricketer photos fetched and cached locally from Wikipedia (`assets/players/`) with `/player view` rendering a LeagueMaster-style **Meridian Player Stats Card**.
- **Meridian Crown & Stats Visual Engine (`@napi-rs/canvas`)**:
  - `/standings` — **IPL Points Table** card with team logos, green Playoff qualification indicators, NRR, and PTS.
  - `/schedule list` & `/schedule results` — **Matchday Fixtures & Results** cards with dual match columns and venue/result tags.
  - `/caps` — **Orange Cap**, **Purple Cap**, **MVP Race**, and **Most Sixes** leaderboard cards with cricketer portraits and team logos.
- **Manager Registration, Retentions & Live Mega Auction**:
  - `/register` (`-register`), `/admin assign`, `/admin sack`, `/admin assistant` (temporary Assistant Coach).
  - `/retain`, `/release`, `/retentions` (up to 5: 3 Capped IND + 1 Foreigner + 1 Uncapped IND, ₹90 Cr purse, stat-based prices capped at ₹18 Cr, unused slots → RTM Cards), plus `/admin loadeftp` to load the Season 1 preset and `/admin stimulus` to grant bonus purse to teams at or below a balance threshold.
  - **Crash-Safe Live Auction**: interactive bid buttons (`Bid Min`, `+50L`, `+1Cr`, `+2Cr`), `/bid`, **channel-text bidding** (`2cr`, `150l`, `4.5`), anti-sniping timer extensions, `/auction sneakpeek`, accelerated unsold round, and boot-time active lot recovery.
- **80% Stats / 20% Match Factors 20-Over Engine (`matchEngine.ts` + `matchVariance.ts`)**:
  - **≥80% skill-driven**: 0–100 player matchup attributes, XI batting order, Captain temperament aura, Keeper keeping rating, phase tactics (`PP`, `MID`, `DEATH`), and Impact Player subs drive match results (~84% win rate for a +7 OVR squad gap; ~50% for even squads over 100-match calibration).
  - **≤20% match-factors budget**: pitch behavior, dynamic weather & 2nd-innings night dew, mild anti-snowball form/underdog shift, home ground aura, and umpire personality stay strictly bounded inside 20%.
  - Supports **Fast Sim** & **Live Phase Broadcast**, **Super Over** ties, League Round-Robin + Top-4 Playoffs (`Q1`, `Eliminator`, `Q2`, `Final`).
- **IPL Fantasy 5, Odds & Match Predictions**:
  - `/fantasy pick`, `/fantasy my`, `/fantasy lb` (3 Starters with `2x` Captain + 2 Bench slots scored automatically on every completed league match).
  - `/odds` & `/predict place`, `/predict wallet` (pre-match win probabilities, decimal odds, and coin payouts settled automatically after each match).

---

## Command Summary (`/` Slash & `-` Prefix)

- **League & Scouting**: `/help`, `/setup`, `/register`, `/teams`, `/team`, `/player view`, `/player search`
- **Retentions & Auction**: `/retain`, `/release`, `/retentions`, `/auction next|status|pause|sold|unsold|timer|sneakpeek`, `/bid` (or type `2cr` / `150l` in the auction channel)
- **Squad & Tactics**: `/squad`, `/lineup view|auto|set|captain|vicecaptain|keeper`, `/tactics`
- **Matches & Stats**: `/schedule generate|list|results|playoffs`, `/match sim|friendly|scorecard`, `/standings`, `/caps`
- **Fantasy & Predictions**: `/fantasy pick|my|lb`, `/odds`, `/predict place|wallet`
- **Commissioner (`/admin`)**: `megaauction`, `loadeftp`, `lockretentions`, `registration`, `assign`, `sack`, `assistant`, `purse`, `stimulus`, `autofillsquads`, `newseason`, `setlogo`

---

## Quick Start

```bash
pnpm install
cp .env.example .env   # Configure DATABASE_URL and DISCORD_TOKEN (or CRICVERSE_TOKEN)
pnpm prisma:generate
pnpm prisma:push
pnpm build
pnpm start
```
