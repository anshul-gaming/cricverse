# 🏏 CricVerse — Complete Commands Directory

Unified reference mapping **every Slash Command (`/`)**, exact **Prefix Command (`-`)** & aliases, and **what it does**, organized cleanly across all CricVerse gameplay phases.

> **Tip:** Both `/` Slash Commands and `-` Prefix Commands work across `#bot-commands` and your private `#war-room` (`#general` locks commands for non-owners; `#auction-hall` only accepts numeric bids like `2`, `4.5`, `75l`).

---

## 1. Onboarding, Guides & Franchise Directory

| Command Name | /command | Prefix Command | Its Use |
| :--- | :--- | :--- | :--- |
| Help Hub | `/help` | `-help`, `-commands` | Overview card of all core CricVerse commands. |
| Beginner Guide | `/guide [section]` | `-guide`, `-manual`, `-beginner` | Interactive 6-chapter CricVerse Beginner Manual & 60-Second Quick Start. |
| Server Setup | `/setup` | `-setup` | `[Admin]` Creates roles, 12 Stadiums, `#calendar`, `#player-trades`, 12 War Rooms & BTFW-style `#how-to-play` guide. |
| Apply for Team | `/register <team> [note]` | `-register`, `-apply` | Apply to manage one of the 12 IPL franchises (`MI`–`RPS`). |
| Franchises Board | `/teams` | `-teams`, `-franchises` | View all 12 franchises, head managers, squad counts & remaining purses. |
| Team Card | `/team [team]` | `-team`, `-teaminfo` | Render a rich PNG Franchise Showcase Card with logo, venue, purse, W-L & top stars. |

---

## 2. Co-Managers, Retentions & Icon Legends

| Command Name | /command | Prefix Command | Its Use |
| :--- | :--- | :--- | :--- |
| Co-Manager Hub | `/comanager panel [team]` | `-comanager`, `-comgr`, `-staff` | Open interactive Co-Manager & duty distribution panel (`Retentions`, `Lineup`, `Tactics`, `Auction`). |
| Assign Co-Manager | `/comanager assign <@user> [role]` | `-comanager assign @user [full\|auction\|tactics\|lineup]` | Appoint up to 3 Co-Managers (grants franchise role + War Room access). |
| Edit Duties | `/comanager work <@user> <role>` | `-comanager work @user <preset>` | Switch an existing Co-Manager's duty preset. |
| Remove / Leave | `/comanager remove <@user>` / `/comanager leave` | `-comanager remove @user` / `-comanager leave` | Remove a Co-Manager or voluntarily resign. |
| Icon Legends List | `/icon list [team]` | `-icon list [team]`, `-icons` | Browse all 12×4 calibrated `91–92 OVR` career-history Icon Legends. |
| Pick / Change Icon | `/icon pick [player]` / `/icon change [player]` | `-icon pick <player>`, `-icon change <player>` | Draft or swap your 1 Franchise Icon Legend (`₹0 Cr` fee). |
| Release Icon | `/icon release` | `-icon release` | Release your drafted Icon while Icon changes are enabled. |
| Icon Board | `/icon board` | `-icon board`, `-icon status` | View drafted Icon Legends across all 12 franchises. |
| Toggle Icon Lock | `/icon toggle [enabled]` | `-icon toggle [on\|off]` | `[Admin]` Enable or lock Icon picks/changes league-wide. |
| Check Retainables | `/retainables [team]` | `-retainables`, `-eligible`, `-canretain` | See eligible previous-season players, stat-based prices (`≤₹18 Cr`) & RTM slots. |
| Retain Player | `/retain [player] [price]` | `-retain <player> [price]` | Lock a Capped IND (`3`), Overseas (`1`), or Uncapped IND (`1`) retention (`KTK`/`RPS` pick from unassigned pools, `0` RTMs). |
| Release Retention | `/release <player>` | `-release <player>` | Release a retained player before retentions lock to reclaim purse + RTM card. |
| Retentions Board | `/retentions` | `-retentions`, `-retentionlist` | View all retained players & RTM cards remaining per team. |

---

## 3. Scouting, Live Mega Auction & Unsold Re-Auction

| Command Name | /command | Prefix Command | Its Use |
| :--- | :--- | :--- | :--- |
| Player Dossier | `/player view <name>` | `-player <name>`, `-scout` | Render Meridian Player Stats Card with portrait & full `0–100` ratings. |
| Search Database | `/player search [query] [role] [origin] [set]` | `-players [bat\|wk\|ar\|bowl] [query]` | Filter all 368 players by role, Indian/Overseas origin & auction pool. |
| Auction Pools | `/pools [pool]` / `/auction pools [pool]` | `-pools [code]`, `-pool [code]` | Inspect all 18 IPL Auction Pools (`M1`–`UF2`) and player lists. |
| Pick Pool Targets | `/auction pick [pool] [player]` | `-auction pick`, `-pick [pool\|board\|clear]` | Shortlist wanted players per pool so auctions skip unwanted filler. |
| AI Auction Helper | `/auction helper [player] [team]` | `-auction helper`, `-aihelper`, `-helper` | Smart AI Scout: positional needs, ₹20L/slot locked reserve (`15` min squad) & live max-bid verdicts. |
| Unsold Nominations | `/auction nominate [player]` | `-auction nominate`, `-nominate` | Pick up to `5` Unsold players per team for post-pool Re-Auction (`auto`/`clear`/`board`). |
| Place Bid / Type Price | `/bid [amount]` | `2`, `4.5`, `75l`, `20l` (in `#auction-hall`) | Place live bid via chat number in `#auction-hall` or `/bid`. |
| Delegate Bidder | `/auction bidder [target] [team]` | `-auction bidder [manager\|assistant\|@user]` | Transfer the single active `@🔨 Auction Bidder` role for your team. |
| Sneak Peek | `/auction sneakpeek [set]` | `-auction sneakpeek`, `-sneakpeek` | Preview 5 random upcoming players in the queue. |
| Auction Status | `/auction status` | `-auction status` | Check current lot, active bids & all team purses. |
| Start / Continue / Stop | `/auction start [set] [mode]` / `continue` / `stop` | `-auction start\|continue\|stop` | `[Admin]` Run continuous lot progression, resume, or halt cleanly mid-auction. |
| Next / Pause / Gavel | `/auction next\|pause\|sold\|unsold [mode]` | `-auction next\|pause\|sold\|unsold` | `[Admin]` Push single lot, pause/unpause, gavel-sell, or launch Unsold Re-Auction (`nominated`/`all`). |
| Pool Mode & Timer | `/auction poolmode [mode]` / `/auction timer <sec>` | `-auction poolmode`, `-auction timer <sec>` | `[Admin]` Toggle `picked` vs `all` pool filtering and adjust gavel countdown (`10–120s`). |
| Room Lock | `/auction roomlock <mode>` | `-auction roomlock <spectate\|private\|unlock>` | `[Admin]` Restrict `#auction-hall` chat to `@🔨 Auction Bidder` only. |

---

## 4. Trades, Squads, Lineups & Tactics (`#war-room`)

| Command Name | /command | Prefix Command | Its Use |
| :--- | :--- | :--- | :--- |
| Inspect Squad | `/squad [team]` | `-squad [team]`, `-roster [team]` | View full roster grouped by role, purselock reserve & leadership badges. |
| Propose Trade | `/trade propose <team> [give] [get] [cash]` | `-trade propose <team> give:... \| get:... \| cash:...` | Send player/cash trade offer (posts approval card in `#player-trades`; icons non-tradable). |
| Respond / List Trades | `/trade list\|accept\|reject\|cancel` | `-trade [list\|accept\|reject\|cancel] [id]` | Inspect active/completed trades or accept/reject/withdraw offers. |
| Click & Pick XI Builder | `/lineup builder [tab]` | `-lineup edit`, `-lineup pick` | Interactive 11-player selector (max `4` OS in XI), Impact Bench (`≤5`), & C/VC/WK picker. |
| Batting Order | `/lineup order [team]` | `-lineup order` | Reorder Batting Positions `#1–#11` cleanly with Up/Down/Top/Bottom controls. |
| Lineup Card & Auto | `/lineup view` / `/lineup auto` | `-lineup`, `-lineup auto`, `-xi` | Render PNG Broadcast XI card or auto-build optimal balanced XI. |
| CSV Lineup & Roles | `/lineup set <players>` / `captain` / `vicecaptain` / `keeper` | `-lineup set ...`, `-captain`, `-vc`, `-keeper` | Direct name-based lineup setting & C/VC/WK leadership assignment. |
| Lineup Lock | `/lineup lock [locked]` | `-lineuplock [on\|off]` | `[Head Admin/Owner]` Lock or unlock all XIs before Matchday. |
| Secret Tactics Hub | `/tactics` | `-tactics` | Private interactive dashboard: Phase/Batter/Bowler/Matchup/Over `1–20` plans & **Bat-First / Bowl-First Impact Player triggers**. |

---

## 5. Schedule, Autopilot, Live Sim & Official Reports

| Command Name | /command | Prefix Command | Its Use |
| :--- | :--- | :--- | :--- |
| Auto-Schedule Season | `/schedule autoseason [kickoff_ist] [start_date] [mode]` | `-autoschedule [19:30] [tomorrow\|YYYY-MM-DD] [fast] [off]` | `[Head Admin/Owner]` Prepares full **1-Matchday/Day** plan (`16` league + `4` playoff days), fills missing XIs, arms daily kickoff & posts Multi-Phase `#calendar`. |
| Generate Schedule | `/schedule generate [format] [reshuffle]` | `-schedule generate [single\|double\|reshuffle]` | `[Head Admin/Owner]` Generate **2-Group 16-Match/Team IPL Schedule** (`96` matches total). |
| Postpone Schedule | `/schedule postpone [days] [minutes]` | `-postpone [1d\|2d\|2h\|30m]`, `-schedule postpone` | `[Head Admin/Owner]` Shift all upcoming Matchdays & daily kickoff forward cleanly. |
| Set Daily Time | `/schedule settime <time_ist> [start_date] [only_today]` | `-settime <19:30\|8:00pm>`, `-kickoff <time>` | `[Head Admin/Owner]` Change First Match IST clock & shift `+15m` daily match slots automatically. |
| Group Tables | `/schedule groups` | `-schedule groups`, `-groups` | View Group 1 & Group 2 standings and Top-3 qualification paths. |
| Playoff Bracket | `/schedule bracket` | `-schedule bracket`, `-bracket` | Render visual **6-Team Page-Playoff Bracket** PNG (`Q1`, `Elim 1 & 2`, `Elim SF`, `Q2`, `Final`). |
| Fixtures & Mine | `/schedule list [md] [team]` / `/schedule mine` | `-fixtures [1..16\|mine\|team]` | Paginated fixtures or all matches for your own franchise with stadium links. |
| Results & Calendar | `/schedule results [md]` / `/schedule calendar` | `-results [md]`, `-calendar` | Completed match results or refresh official `#calendar` post. |
| Digest & POTD | `/schedule digest [md] [variant]` | `-digest [md] [classic\|champion\|archives\|breaking\|midnight]` | Vintage Newspaper Front-Page Digest (5 variants) & POTD graphic. |
| Autopilot Season | `/schedule autopilot [enabled] [kickoff_ist] [mode] [run_now]` | `-autopilot [on\|off] [19:30] [live\|fast] [now]`, `-runmatchday` | `[Head Admin/Owner]` Runs **1 Matchday/Day** strictly at each scheduled `+15m` clock slot (`~10s/over`). |
| Playoffs & Groups | `/schedule playoffs` / `/schedule setgroup` | `-playoffs`, `-setgroup <team> <1\|2>` | `[Head Admin/Owner]` Assign group or seed/advance 6-team playoffs. |
| Simulate / Stop Match | `/match sim\|stop` / `sim_matchday` | `-sim [fast] [#]`, `-stopmatch`, `-simmd [live]` | `[Head Admin/Owner]` Broadcast Live Over/Ball match, batch Matchday, or immediately halt active match + Autopilot. |
| Friendly Sim | `/match friendly <home> <away> [pitch] [mode]` | `-friendly MI CSK [pitch] [fast]` | `[Head Admin/Owner]` Unrated exhibition match between two franchises. |
| Match Scorecard | `/match scorecard <number>` | `-scorecard <#>` | Full batting, bowling, POTM & Impact Sub breakdown for a completed match. |
| Standings & Caps | `/standings` / `/caps [category]` | `-standings`, `-pt`, `-caps [orange\|purple\|mvp\|sixes\|awards]` | Points table, NRR, and season awards/leaderboards. |
| 5-Arrow Player Form | `/form [target]` | `-form [team\|hot\|cold\|player]` | League Hot/Cold board, Team 5-arrow form roster, or Player 5-match Trend Graph PNG. |
| Head-to-Head & Records | `/h2h <team1> <team2>` / `/records` | `-h2h <t1> <t2>`, `-records` | Rivalry records & Official All-Time Season Record Book. |

---

## 6. Fantasy 5, Sportsbook & Commissioner Admin

| Command Name | /command | Prefix Command | Its Use |
| :--- | :--- | :--- | :--- |
| Fantasy 5 | `/fantasy pick\|my\|lb` | `-fantasy [pick <5 names>\|lb]` | Draft `3` Starters (`#1` = `2x` Captain) + `2` Bench slots & check Fantasy leaderboard. |
| Match Odds & Betting | `/odds [match]` / `/predict place\|wallet` | `-odds [#]`, `-bet <#> <pick> <stake>`, `-wallet` | Pre-match decimal odds, win probabilities & virtual coin bets settled at FT. |
| Auction Rules & EFTP | `/admin megaauction` / `/admin loadeftp` | `-admin megaauction`, `-admin loadeftp` | `[Admin]` Launch Mega Auction rules & load EFTP preset retentions. |
| Managers & Advisors | `/admin assign\|sack\|assistant\|advisor` | `-admin assign\|sack\|assistant\|advisor ...` | `[Admin]` Manage franchise ownership, temporary assistants & `@🎓 Advisor` access. |
| Purse & Stimulus | `/admin purse` / `/admin stimulus` / `/admin resetauction` | `-admin purse\|stimulus\|resetauction` | `[Admin]` Adjust team balance, grant stimulus, or reset auction keeping retentions/icons intact. |
| Wipe Match Info | `/admin resetmatches [clear_schedule]` | `-resetmatches [clear]`, `-admin resetmatches` | `[Admin]` Delete match messages, threads, stats & standings while preserving squads/lineups. |
| Season Maintenance | `/admin lockretentions\|registration\|autofillsquads\|trades\|tradedeadline\|newseason\|setlogo` | `-admin ...` | `[Admin]` Lock retentions, toggle signups, open/close/auto-deadline trades, start seasons & customize logos. |
| Form Arrows Config | `/admin formemojis` | `-admin formemojis [reset]` | `[Admin]` Bind or auto-detect the 5 custom server Form Arrow emojis (`+5` to `-6` OVR). |
| Owner Anti-Ping Shield | `/antiping [enabled]` / `/admin antiping [enabled]` | `-antiping [on\|off]`, `-noping` | `[Owner Only]` Toggle Anti-Ping & Reply Shield (blocks non-admin mentions & replies to old messages, redirecting to `#how-to-play`). |
| Newspaper Design Toggle | `/admin newspaper [enabled]` | `-newspaper [on\|off]`, `-admin newspaper` | `[Admin]` Switch Matchday Digests & Auction Record Posts between Vintage Newspaper Front Page and Previous Card Design. |
| Owner Console Help | `/ownerhelp [section]` | `-ownerhelp [1-5\|topic]`, `-ownerguide` | `[Admin]` Interactive 5-chapter Owner Handbook & 60-Second Season Runbook. |
| Post Beginner Guide | `/admin postguide` | `-admin postguide`, `-postguide` | `[Admin]` Publish BTFW-style Beginner Guide, 60s Quick Start & Directory to `#how-to-play`. |
| Post Owner Handbook | `/admin postowner [channel]` | `-admin postowner [#ch]`, `-postowner` | `[Admin]` Publish 5-chapter Owner Handbook & Season Runbook to `#owner-console` (auto-creates private HQ if missing). |
| Post Full Docs | `/admin postdocs [channel]` | `-admin postdocs [#ch]`, `-postdocs` | `[Admin]` Publish full 8-chapter CricVerse Mechanics Reference & Index to `#documentation` (or specified channel). |
