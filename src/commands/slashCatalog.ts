import crypto from 'node:crypto';
import {
  ChannelType,
  Client,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import { LEAGUE_CATALOG } from '../config/teams.js';
import { AUCTION_SET_LABELS, AUCTION_SET_ORDER } from '../config/constants.js';
import { TRAINING_DRILLS } from '../services/facilityService.js';
import { prisma } from '../database/prisma.js';
import { logger } from '../utils/logger.js';

const LEAGUE_CHOICES = LEAGUE_CATALOG.map((l) => ({
  name: `${l.emoji} ${l.shortName} — ${l.name}`.slice(0, 100),
  value: l.code,
}));

const SET_CHOICES = AUCTION_SET_ORDER.map((k) => ({
  name: AUCTION_SET_LABELS[k] || k,
  value: k,
}));

export function buildSlashCommands(): RESTPostAPIChatInputApplicationCommandsJSONBody[] {
  const cmds = [
    new SlashCommandBuilder()
      .setName('help')
      .setDescription('View all CricVerse IPL Simulator commands'),

    new SlashCommandBuilder()
      .setName('staff')
      .setDescription('See who holds Head Admin, Auctioneer, Advisor & Friendly Host roles for help (5m cooldown)'),

    new SlashCommandBuilder()
      .setName('guide')
      .setDescription('Open CricVerse Beginner Guide, 60-Second Quick Start & Chapter Directory')
      .addStringOption((o) =>
        o
          .setName('section')
          .setDescription('Optional chapter to open directly')
          .setRequired(false)
          .addChoices(
            { name: '⚡ 60-Second Quick Start', value: 'QUICK' },
            { name: '1. Quick Start, Franchise Claim & Icons', value: 'START' },
            { name: '2. Mega Retentions, Prices & RTM Cards', value: 'RETENTIONS' },
            { name: '3. Mega Auction, Pool Picking & AI Helper', value: 'AUCTION' },
            { name: '4. Playing XI Builder, Impact Bench & Trades', value: 'LINEUP' },
            { name: '5. Secret Tactics, Bat/Bowl-First & Live Impact Sub', value: 'TACTICS' },
            { name: '6. 2-Group League, 6-Team Playoffs, Form & Fantasy', value: 'SEASON' }
          )
      ),

    new SlashCommandBuilder()
      .setName('setup')
      .setDescription('Setup IPL channels, manager registration board & franchise roles')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    new SlashCommandBuilder()
      .setName('register')
      .setDescription('Apply to become Manager of an IPL Franchise')
      .addStringOption((o) =>
        o.setName('team').setDescription('Choose an IPL franchise').setRequired(true).setAutocomplete(true)
      )
      .addStringOption((o) =>
        o.setName('note').setDescription('Why should you manage this franchise?').setRequired(false)
      ),

    new SlashCommandBuilder()
      .setName('teams')
      .setDescription('View Franchises, managers, squad counts & purses for a league')
      .addStringOption((o) =>
        o
          .setName('league')
          .setDescription('League to inspect (defaults to channel/active league)')
          .setRequired(false)
          .addChoices(...LEAGUE_CHOICES)
      ),

    new SlashCommandBuilder()
      .setName('league')
      .setDescription('World T20 Leagues (IPL, SA20, BBL, PSL, CPL, ILT20, Hundred, MLC) — status, unlock & staffing')
      .addSubcommand((sc) =>
        sc.setName('list').setDescription('View all 8 World T20 leagues, manager counts & automatic 1-at-a-time unlock status')
      )
      .addSubcommand((sc) =>
        sc
          .setName('unlock')
          .setDescription('[Owner/Admin] Manually unlock the next sequential league (or a specific league)')
          .addStringOption((o) =>
            o
              .setName('league')
              .setDescription('Optional specific league to unlock early')
              .setRequired(false)
              .addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('switch')
          .setDescription('[Owner/Admin] Switch default server league focus to an unlocked league')
          .addStringOption((o) =>
            o
              .setName('league')
              .setDescription('Unlocked league code')
              .setRequired(true)
              .addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('autounlock')
          .setDescription('[Owner/Admin] Toggle automatic 1-at-a-time league unlock when a league reaches 100% managers')
          .addBooleanOption((o) =>
            o.setName('enabled').setDescription('True = auto-unlock next league on fill, False = manual unlock').setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('setup')
          .setDescription('[Owner/Admin] Provision or repair Discord channels & War Rooms for a league')
          .addStringOption((o) =>
            o
              .setName('league')
              .setDescription('League to provision (defaults to active/channel league)')
              .setRequired(false)
              .addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('assign')
          .setDescription('[Auctioneer/Admin] Assign a Discord user as Manager of any unlocked franchise')
          .addStringOption((o) => o.setName('team').setDescription('Franchise team code (autocomplete across leagues)').setRequired(true).setAutocomplete(true))
          .addUserOption((o) => o.setName('user').setDescription('User to assign as Manager').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('sack')
          .setDescription('[Auctioneer/Admin] Remove the Manager of any unlocked franchise')
          .addStringOption((o) => o.setName('team').setDescription('Franchise team code (autocomplete across leagues)').setRequired(true).setAutocomplete(true))
      ),

    new SlashCommandBuilder()
      .setName('team')
      .setDescription('View rich Franchise Info Card with Logo, Stadium, Purse, Record & Stars')
      .addStringOption((o) =>
        o.setName('team').setDescription('Team code (defaults to your franchise)').setRequired(false).setAutocomplete(true)
      ),

    new SlashCommandBuilder()
      .setName('retain')
      .setDescription('Retain a previous-season player for your franchise (or omit player to check eligible players)')
      .addStringOption((o) => o.setName('player').setDescription('Player name to retain').setRequired(false))
      .addStringOption((o) =>
        o.setName('price').setDescription('Optional custom price (e.g. 18cr, 75l)').setRequired(false)
      )
      .addStringOption((o) =>
        o.setName('team').setDescription('Franchise (defaults to your team)').setRequired(false).setAutocomplete(true)
      ),

    new SlashCommandBuilder()
      .setName('release')
      .setDescription('Release a retained player back to the auction pool (before lock)')
      .addStringOption((o) => o.setName('player').setDescription('Player name to release').setRequired(true))
      .addStringOption((o) =>
        o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
      ),

    new SlashCommandBuilder()
      .setName('retentions')
      .setDescription('View the full Mega Retention List across a league')
      .addStringOption((o) =>
        o.setName('league').setDescription('Optional league override').setRequired(false).addChoices(...LEAGUE_CHOICES)
      ),

    new SlashCommandBuilder()
      .setName('retainables')
      .setDescription('See which previous-season players your team (or any franchise) can retain & ₹ prices')
      .addStringOption((o) =>
        o
          .setName('team')
          .setDescription('Franchise to inspect (defaults to your team)')
          .setRequired(false)
          .setAutocomplete(true)
      ),

    new SlashCommandBuilder()
      .setName('icon')
      .setDescription('Draft 1 calibrated 91–92 OVR Franchise Icon Legend from your team career history')
      .addSubcommand((sc) =>
        sc
          .setName('list')
          .setDescription('Browse all 12 franchise Icon lists or view granular 0–100 ratings for one team')
          .addStringOption((o) =>
            o.setName('team').setDescription('Optional specific franchise').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('pick')
          .setDescription('Draft or swap your franchise Icon Legend (1 per team, 91–92 OVR)')
          .addStringOption((o) => o.setName('player').setDescription('Icon Legend name (omit to view list)').setRequired(false))
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: franchise code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('change')
          .setDescription('Swap/change your franchise Icon Legend to another legend on your list')
          .addStringOption((o) => o.setName('player').setDescription('New Icon Legend name (omit to view list)').setRequired(false))
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: franchise code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('release')
          .setDescription('Release your drafted Icon Legend while Icon changes are toggled ON')
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: franchise code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) => sc.setName('board').setDescription('View all 12 franchises’ drafted Icon Legends'))
      .addSubcommand((sc) =>
        sc
          .setName('toggle')
          .setDescription('Admin: toggle ON/OFF whether teams can pick, change, or release Icon Legends')
          .addBooleanOption((o) => o.setName('enabled').setDescription('True = allow Icon picks/changes, False = lock Icons').setRequired(false))
      ),

    new SlashCommandBuilder()
      .setName('player')
      .setDescription('Scout real IPL & international players and their 0-100 ratings')
      .addSubcommand((sc) =>
        sc
          .setName('view')
          .setDescription('View a player card with full 0-100 batting, bowling, fielding & keeping stats')
          .addStringOption((o) => o.setName('name').setDescription('Player name').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('search')
          .setDescription('Search & filter the real player database')
          .addStringOption((o) => o.setName('query').setDescription('Name filter').setRequired(false))
          .addStringOption((o) =>
            o
              .setName('role')
              .setDescription('Filter by role')
              .setRequired(false)
              .addChoices(
                { name: 'Batters', value: 'BATTER' },
                { name: 'Wicketkeepers', value: 'WICKETKEEPER' },
                { name: 'All-Rounders', value: 'ALL_ROUNDER' },
                { name: 'Bowlers', value: 'BOWLER' }
              )
          )
          .addStringOption((o) =>
            o
              .setName('origin')
              .setDescription('Indian or Overseas')
              .setRequired(false)
              .addChoices(
                { name: 'Indian', value: 'INDIAN' },
                { name: 'Overseas', value: 'OVERSEAS' }
              )
          )
          .addStringOption((o) =>
            o.setName('set').setDescription('Auction set').setRequired(false).addChoices(...SET_CHOICES)
          )
          .addStringOption((o) =>
            o.setName('league').setDescription('Filter by league pool').setRequired(false).addChoices(...LEAGUE_CHOICES)
          )
      ),

    new SlashCommandBuilder()
      .setName('auction')
      .setDescription('Manage and view the live IPL Mega Auction')
      .addSubcommand((sc) =>
        sc
          .setName('start')
          .setDescription('Start continuous number-bidding auction (defaults to Manager-Picked players per pool)')
          .addStringOption((o) =>
            o.setName('set').setDescription('Optional specific auction set').setRequired(false).addChoices(...SET_CHOICES)
          )
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Auction only manager-picked players or full pool')
              .setRequired(false)
              .addChoices(
                { name: 'Picked Players Only (Default)', value: 'picked' },
                { name: 'All Pool Players', value: 'all' }
              )
          )
          .addStringOption((o) =>
            o.setName('league').setDescription('Optional league override (defaults to channel league)').setRequired(false).addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('stop')
          .setDescription('Stop continuous auction loop & pause current lot')
          .addStringOption((o) =>
            o.setName('league').setDescription('Optional league override').setRequired(false).addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('continue')
          .setDescription('Continue a paused or stopped auction (resumes current lot + auto-advance)')
          .addStringOption((o) =>
            o.setName('set').setDescription('Optional specific auction set').setRequired(false).addChoices(...SET_CHOICES)
          )
          .addStringOption((o) =>
            o.setName('league').setDescription('Optional league override').setRequired(false).addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('next')
          .setDescription('Bring a single player (or specific set/player) onto the auction block')
          .addStringOption((o) => o.setName('player').setDescription('Specific player name').setRequired(false).setAutocomplete(true))
          .addStringOption((o) =>
            o.setName('set').setDescription('Specific auction set').setRequired(false).addChoices(...SET_CHOICES)
          )
          .addStringOption((o) =>
            o.setName('league').setDescription('Optional league override').setRequired(false).addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('player')
          .setDescription('[Admin] Auction any specific unowned/unsold player right now (type name or open picker)')
          .addStringOption((o) =>
            o
              .setName('player')
              .setDescription('Specific player name (leave blank for interactive Unsold/Queued picker)')
              .setRequired(false)
              .setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('bidder')
          .setDescription('View or delegate your franchise @Auction Bidder authority (Manager vs Co-Manager)')
          .addStringOption((o) =>
            o
              .setName('target')
              .setDescription('manager, assistant (Co-Manager), or mention @Co-Manager')
              .setRequired(false)
          )
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('roomlock')
          .setDescription('Lock Auction Hall permissions to @Auction Bidder only (Admin)')
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Auction room permission mode')
              .setRequired(true)
              .addChoices(
                { name: 'Spectate (All view, ONLY @Auction Bidder types)', value: 'spectate' },
                { name: 'Private (ONLY @Auction Bidder can view & bid)', value: 'private' },
                { name: 'Unlock (Restore server defaults)', value: 'unlock' }
              )
          )
      )
      .addSubcommand((sc) => sc.setName('status').setDescription('View live auction status & all team purses'))
      .addSubcommand((sc) => sc.setName('pause').setDescription('Pause or resume the live auction'))
      .addSubcommand((sc) => sc.setName('sold').setDescription('Immediately gavel-sell the current lot'))
      .addSubcommand((sc) =>
        sc
          .setName('unsold')
          .setDescription('Pass current lot OR launch Unsold Re-Auction (Nominated Picks or All)')
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('When no lot is active: launch nominated picks (max 5/team) or all unsold')
              .setRequired(false)
              .addChoices(
                { name: 'Nominated Unsold Picks (Max 5 per team)', value: 'nominated' },
                { name: 'All Unsold Players', value: 'all' }
              )
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('helper')
          .setDescription('Smart AI Auction Strategist: squad gaps, ₹20L/slot reserve cap & bid verdicts')
          .addStringOption((o) =>
            o.setName('player').setDescription('Optional specific player name to evaluate').setRequired(false)
          )
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin / Advisor: inspect a specific franchise').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('nominate')
          .setDescription('Pick up to 5 Unsold players per team for post-pool Re-Auction (omit player for UI picker)')
          .addStringOption((o) =>
            o.setName('player').setDescription('Player name, "auto", "clear", or "board"').setRequired(false)
          )
          .addBooleanOption((o) =>
            o.setName('remove').setDescription('Remove this player from your Unsold nominations').setRequired(false)
          )
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('pick')
          .setDescription('Pick players you want from each pool so ONLY picked players appear in auction')
          .addStringOption((o) =>
            o.setName('pool').setDescription('Optional pool to open').setRequired(false).addChoices(...SET_CHOICES)
          )
          .addStringOption((o) =>
            o.setName('player').setDescription('Or type a player name (or "board" / "clear")').setRequired(false)
          )
          .addBooleanOption((o) =>
            o.setName('remove').setDescription('Remove this player from your pool picks').setRequired(false)
          )
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('poolmode')
          .setDescription('Switch whether pools run only manager-picked players or all players (Admin)')
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Select pool filtering mode')
              .setRequired(false)
              .addChoices(
                { name: 'Picked Players Only (Skip Unwanted)', value: 'picked' },
                { name: 'All Players', value: 'all' }
              )
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('timer')
          .setDescription('Set auction gavel countdown timer (seconds)')
          .addIntegerOption((o) =>
            o.setName('seconds').setDescription('Timer in seconds (10-120)').setRequired(true).setMinValue(10).setMaxValue(120)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('sneakpeek')
          .setDescription('Preview 5 random upcoming players in the auction queue')
          .addStringOption((o) =>
            o.setName('set').setDescription('Filter by auction set').setRequired(false).addChoices(...SET_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('rtm')
          .setDescription('Write fallback for RTM window (or simply reply yes / no / hold / +1cr in auction chat)')
          .addStringOption((o) =>
            o
              .setName('action')
              .setDescription('yes (use/match), no (pass), hold, +50l, +1cr, +2cr, or custom amount')
              .setRequired(true)
          )
          .addStringOption((o) =>
            o.setName('league').setDescription('Optional league override').setRequired(false).addChoices(...LEAGUE_CHOICES)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('pools')
          .setDescription('View all IPL Auction Pools or inspect every player inside one pool')
          .addStringOption((o) =>
            o.setName('pool').setDescription('Optional specific auction pool').setRequired(false).addChoices(...SET_CHOICES)
          )
      ),

    new SlashCommandBuilder()
      .setName('pools')
      .setDescription('View all Auction Pools and see which players are in each pool')
      .addStringOption((o) =>
        o.setName('pool').setDescription('Optional specific pool to inspect').setRequired(false).addChoices(...SET_CHOICES)
      )
      .addStringOption((o) =>
        o.setName('league').setDescription('Optional league override').setRequired(false).addChoices(...LEAGUE_CHOICES)
      ),

    new SlashCommandBuilder()
      .setName('bid')
      .setDescription('Place a bid (or simply type a number like 2, 4.5, 75l in #auction-hall)')
      .addStringOption((o) => o.setName('amount').setDescription('Bid amount (e.g. 2, 4.5, 75l, 2cr)').setRequired(false))
      .addStringOption((o) =>
        o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
      ),

    new SlashCommandBuilder()
      .setName('squad')
      .setDescription('Inspect a franchise squad, roles, overseas slots & purse')
      .addStringOption((o) =>
        o.setName('team').setDescription('Team code (defaults to your team)').setRequired(false).setAutocomplete(true)
      ),

    new SlashCommandBuilder()
      .setName('trade')
      .setDescription('IPL Trade Window — Propose, inspect & accept player swaps or cash deals')
      .addSubcommand((sc) =>
        sc
          .setName('propose')
          .setDescription('Send an official trade proposal to another IPL franchise (posts in #player-trades)')
          .addStringOption((o) =>
            o.setName('team').setDescription('Target franchise to trade with').setRequired(true).setAutocomplete(true)
          )
          .addStringOption((o) =>
            o
              .setName('give')
              .setDescription('Comma-separated player(s) you give (omit or "none" for All-Cash buyout)')
              .setRequired(false)
          )
          .addStringOption((o) =>
            o
              .setName('get')
              .setDescription('Comma-separated player(s) you receive (omit or "none" for Cash sale)')
              .setRequired(false)
          )
          .addStringOption((o) =>
            o
              .setName('cash')
              .setDescription('Extra purse adjustment: +2cr (you also pay) or -2cr (they also pay)')
              .setRequired(false)
          )
          .addStringOption((o) =>
            o.setName('note').setDescription('Optional message for the target manager').setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('list')
          .setDescription('View pending and completed IPL trades')
          .addStringOption((o) =>
            o.setName('team').setDescription('Filter by team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('accept')
          .setDescription('Accept a pending trade offer sent to your franchise')
          .addStringOption((o) => o.setName('id').setDescription('Trade ID').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('reject')
          .setDescription('Reject a pending trade offer sent to your franchise')
          .addStringOption((o) => o.setName('id').setDescription('Trade ID').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('cancel')
          .setDescription('Withdraw a pending trade offer you proposed')
          .addStringOption((o) => o.setName('id').setDescription('Trade ID').setRequired(true))
      ),

    new SlashCommandBuilder()
      .setName('comanager')
      .setDescription('Appoint Co-Managers & distribute Retentions, Auction, Lineup & Tactics work')
      .addSubcommand((sc) =>
        sc
          .setName('panel')
          .setDescription('Open interactive Co-Manager & Work Distribution Hub')
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('assign')
          .setDescription('Appoint a server member as your Franchise Co-Manager (grants War Room & Role)')
          .addUserOption((o) => o.setName('user').setDescription('Member to appoint').setRequired(true))
          .addStringOption((o) =>
            o
              .setName('role')
              .setDescription('Initial work preset to assign')
              .setRequired(false)
              .addChoices(
                { name: '🤝 Full Co-Manager (Retentions + Lineup + Tactics)', value: 'FULL' },
                { name: '🔨 Auction & Retentions Lead (+ @Auction Bidder)', value: 'AUCTION' },
                { name: '🧠 Tactics & Matchday Coach (Pre-Plan + Live Controls)', value: 'TACTICS' },
                { name: '📋 Lineup & Squad Director (XI + Retentions + C/VC/WK)', value: 'LINEUP' }
              )
          )
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('work')
          .setDescription('Change an existing Co-Manager’s assigned work preset')
          .addUserOption((o) => o.setName('user').setDescription('Existing Co-Manager').setRequired(true))
          .addStringOption((o) =>
            o
              .setName('role')
              .setDescription('Work preset to assign')
              .setRequired(true)
              .addChoices(
                { name: '🤝 Full Co-Manager (Retentions + Lineup + Tactics)', value: 'FULL' },
                { name: '🔨 Auction & Retentions Lead (+ @Auction Bidder)', value: 'AUCTION' },
                { name: '🧠 Tactics & Matchday Coach (Pre-Plan + Live Controls)', value: 'TACTICS' },
                { name: '📋 Lineup & Squad Director (XI + Retentions + C/VC/WK)', value: 'LINEUP' }
              )
          )
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('remove')
          .setDescription('Remove a Co-Manager from your franchise and revoke War Room access')
          .addUserOption((o) => o.setName('user').setDescription('Co-Manager to remove').setRequired(true))
          .addStringOption((o) =>
            o.setName('team').setDescription('Admin override: team code').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc.setName('leave').setDescription('Step down voluntarily from your Co-Manager position')
      )
      .addSubcommand((sc) =>
        sc
          .setName('advisor')
          .setDescription('[Manager/Owner] Grant or revoke @Advisor permission to edit Playing XI & Tactics')
          .addBooleanOption((o) =>
            o.setName('enabled').setDescription('True = allow Advisors to edit XI & Tactics, False = view-only (omit to toggle)').setRequired(false)
          )
          .addStringOption((o) =>
            o.setName('team').setDescription('Franchise team (defaults to War Room or your franchise)').setRequired(false).setAutocomplete(true)
          )
      ),

    new SlashCommandBuilder()
      .setName('lineup')
      .setDescription('Manage your Playing XI, Batting Order, Impact Subs, Captain, VC & WK')
      .addSubcommand((sc) =>
        sc
          .setName('view')
          .setDescription('View Playing XI & Impact Subs broadcast graphic')
          .addStringOption((o) => o.setName('team').setDescription('Team code').setRequired(false).setAutocomplete(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('builder')
          .setDescription('Interactive click-and-pick XI, Batting Order & C/VC/WK Builder (no typing!)')
          .addStringOption((o) =>
            o
              .setName('tab')
              .setDescription('Opening tab (Pick 11, Batting Order, or C/VC/WK & Subs)')
              .setRequired(false)
              .addChoices(
                { name: '✅ Pick 11 Players', value: 'XI' },
                { name: '↕️ Drag / Set Batting Order (#1–#11)', value: 'ORDER' },
                { name: '👑 Captain, VC, WK & Impact Subs', value: 'ROLES' }
              )
          )
          .addStringOption((o) => o.setName('team').setDescription('Admin override: team').setRequired(false).setAutocomplete(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('order')
          .setDescription('Quickly reorder Playing XI Batting Positions (#1–#11) with dropdowns & buttons')
          .addStringOption((o) => o.setName('team').setDescription('Admin override: team').setRequired(false).setAutocomplete(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('auto')
          .setDescription('Auto-pick the strongest balanced Playing XI (max 4 OS in XI, 5th allowed as Impact Player)')
          .addStringOption((o) => o.setName('team').setDescription('Admin override: team').setRequired(false).setAutocomplete(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('set')
          .setDescription('(Advanced CSV) Set exact 11-player batting order with comma-separated names')
          .addStringOption((o) => o.setName('players').setDescription('11 comma-separated player names').setRequired(true))
          .addStringOption((o) => o.setName('team').setDescription('Admin override: team').setRequired(false).setAutocomplete(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('captain')
          .setDescription('Appoint team Captain (C)')
          .addStringOption((o) => o.setName('player').setDescription('Player name').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('vicecaptain')
          .setDescription('Appoint team Vice-Captain (VC)')
          .addStringOption((o) => o.setName('player').setDescription('Player name').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('keeper')
          .setDescription('Appoint designated Wicketkeeper (WK)')
          .addStringOption((o) => o.setName('player').setDescription('Player name').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('lock')
          .setDescription('[Head Admin/Owner] Lock or unlock all franchise Playing XIs before Matchday')
          .addBooleanOption((o) => o.setName('locked').setDescription('Lock lineups? (omit to toggle)').setRequired(false))
      ),

    new SlashCommandBuilder()
      .setName('tactics')
      .setDescription('Open interactive tactical control panel for Batting, Bowling & Impact Sub'),

    new SlashCommandBuilder()
      .setName('training')
      .setDescription('Open Training Room (2h drill for +1 stat point, 1 player max, adds fatigue)')
      .addStringOption((o) => o.setName('player').setDescription('Optional player name from your squad').setRequired(false))
      .addStringOption((o) =>
        o
          .setName('stat')
          .setDescription('Optional stat drill (+1 point)')
          .setRequired(false)
          .addChoices(
            ...TRAINING_DRILLS.map((d) => ({
              name: `${d.emoji} ${d.label} (+1 ${d.key})`.slice(0, 100),
              value: d.key,
            }))
          )
      ),

    new SlashCommandBuilder()
      .setName('medical')
      .setDescription('Open Medical Room (5h rehab resets fatigue to 0% & helps heal form slumps)')
      .addStringOption((o) => o.setName('player').setDescription('Optional tired player name').setRequired(false)),

    new SlashCommandBuilder()
      .setName('analyzer')
      .setDescription('Beginner-friendly AI Advisor: natural player roles, mistakes made & match buffs breakdown')
      .addSubcommand((sc) =>
        sc
          .setName('squad')
          .setDescription('Analyze your Playing XI + Impact Subs, get exact player instructions & spot mistakes')
          .addStringOption((o) => o.setName('team').setDescription('Optional team code (defaults to your franchise)').setRequired(false).setAutocomplete(true))
          .addStringOption((o) =>
            o
              .setName('pitch')
              .setDescription('Optional pitch type to optimize against')
              .setRequired(false)
              .addChoices(
                { name: 'Flat Batting Highway', value: 'FLAT_HIGHWAY' },
                { name: 'Pace & Bounce Deck', value: 'PACE_BOUNCE' },
                { name: 'Dry Spin Turner', value: 'SPIN_TURNER' },
                { name: 'Balanced Surface', value: 'BALANCED' }
              )
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('match')
          .setDescription('Analyze a completed match or latest friendly: mistakes made & opponent buffs')
          .addIntegerOption((o) => o.setName('number').setDescription('Optional Match # (defaults to your latest game/friendly)').setRequired(false).setMinValue(1))
          .addStringOption((o) => o.setName('team').setDescription('Optional team perspective').setRequired(false).setAutocomplete(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('apply')
          .setDescription('1-click apply AI recommended Player Plans, Phase Fields/Lines & Smart 20 Overs')
          .addStringOption((o) =>
            o
              .setName('pitch')
              .setDescription('Optional pitch condition to tailor batting tempos')
              .setRequired(false)
              .addChoices(
                { name: 'Flat Batting Highway', value: 'FLAT_HIGHWAY' },
                { name: 'Pace & Bounce Deck', value: 'PACE_BOUNCE' },
                { name: 'Dry Spin Turner', value: 'SPIN_TURNER' },
                { name: 'Balanced Surface', value: 'BALANCED' }
              )
          )
          .addStringOption((o) => o.setName('team').setDescription('Optional team override (Admin)').setRequired(false).setAutocomplete(true))
      ),

    new SlashCommandBuilder()
      .setName('schedule')
      .setDescription('View IPL fixtures, groups & bracket (generate/playoffs: Head Admin & Owner only)')
      .addSubcommand((sc) =>
        sc
          .setName('generate')
          .setDescription('[Head Admin/Owner] Generate 2-Group IPL schedule (2x own + 1x other = 96 matches)')
          .addStringOption((o) =>
            o
              .setName('format')
              .setDescription('Schedule format (default: 2 Groups of 6 IPL Blueprint)')
              .setRequired(false)
              .addChoices(
                { name: '2 Groups of 6 (2x Group + 1x Cross = 96 Matches)', value: 'GROUP_IPL' },
                { name: 'Single Round-Robin', value: 'SINGLE' },
                { name: 'Double Round-Robin', value: 'DOUBLE' }
              )
          )
          .addBooleanOption((o) =>
            o.setName('reshuffle').setDescription('Draw fresh Group 1 & Group 2 assignments?').setRequired(false)
          )
      )
      .addSubcommand((sc) => sc.setName('groups').setDescription('View Group 1 & Group 2 tables and playoff qualification path'))
      .addSubcommand((sc) => sc.setName('bracket').setDescription('View the 6-Team Page-Playoff Knockout Bracket graphic'))
      .addSubcommand((sc) => sc.setName('mine').setDescription('View all scheduled & completed matches for your franchise'))
      .addSubcommand((sc) =>
        sc
          .setName('list')
          .setDescription('View fixtures by Matchday (default: current Matchday) or filter by team')
          .addIntegerOption((o) => o.setName('matchday').setDescription('Specific matchday number (e.g. 1)').setRequired(false))
          .addStringOption((o) =>
            o.setName('team').setDescription('Filter full schedule for one franchise').setRequired(false).setAutocomplete(true)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('results')
          .setDescription('View completed match results (optional matchday filter)')
          .addIntegerOption((o) => o.setName('matchday').setDescription('Specific matchday number').setRequired(false))
      )
      .addSubcommand((sc) => sc.setName('calendar').setDescription('[Head Admin/Owner] Refresh official #calendar season & stadium post'))
      .addSubcommand((sc) =>
        sc
          .setName('autoseason')
          .setDescription('[Head Admin/Owner] Plan full 1-Matchday/Day schedule (16 league + 4 playoff days) & #calendar')
          .addStringOption((o) =>
            o.setName('kickoff_ist').setDescription('Daily IST kickoff time, e.g. 19:30 or 20:00 (default 19:30)').setRequired(false)
          )
          .addStringOption((o) =>
            o.setName('start_date').setDescription('MD 1 start day: today, tomorrow, +2d, or YYYY-MM-DD').setRequired(false)
          )
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Live BTFW slow broadcast or Fast instant sim')
              .setRequired(false)
              .addChoices({ name: 'Live (BTFW Slow-Paced Time Gaps)', value: 'LIVE' }, { name: 'Fast Sim', value: 'FAST' })
          )
          .addBooleanOption((o) =>
            o.setName('autopilot').setDescription('Auto-run 1 Matchday/day at kickoff clock (default True)').setRequired(false)
          )
          .addBooleanOption((o) =>
            o.setName('reshuffle').setDescription('Reshuffle Group 1 & Group 2 if 0 matches played').setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('postpone')
          .setDescription('[Head Admin/Owner] Push all upcoming Matchdays & Autopilot forward by days or minutes')
          .addIntegerOption((o) =>
            o.setName('days').setDescription('Days to delay schedule (e.g. 1 = +1 day, 2 = +2 days)').setRequired(false).setMinValue(1).setMaxValue(30)
          )
          .addIntegerOption((o) =>
            o.setName('minutes').setDescription('Or delay exact minutes (5-43200)').setRequired(false).setMinValue(5).setMaxValue(43200)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('autopilot')
          .setDescription('[Head Admin/Owner] Configure Daily Matchday Autopilot (runs each MD one after another)')
          .addBooleanOption((o) => o.setName('enabled').setDescription('Turn Daily Autopilot ON or OFF').setRequired(false))
          .addStringOption((o) =>
            o.setName('kickoff_ist').setDescription('Daily IST kickoff clock, e.g. 19:30 or 20:00').setRequired(false)
          )
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Live slow-paced broadcast or Fast instant sim')
              .setRequired(false)
              .addChoices({ name: 'Live (BTFW Slow-Paced Time Gaps)', value: 'LIVE' }, { name: 'Fast Sim', value: 'FAST' })
          )
          .addIntegerOption((o) =>
            o.setName('over_gap_sec').setDescription('Seconds between live overs (3-60, default 10)').setRequired(false).setMinValue(3).setMaxValue(60)
          )
          .addIntegerOption((o) =>
            o.setName('ball_gap_sec').setDescription('Seconds between thriller balls (1-30, default 2)').setRequired(false).setMinValue(1).setMaxValue(30)
          )
          .addIntegerOption((o) =>
            o.setName('innings_break_sec').setDescription('Seconds for innings break tactical pause (5-180, default 15)').setRequired(false).setMinValue(5).setMaxValue(180)
          )
          .addBooleanOption((o) =>
            o.setName('run_now').setDescription('Run today active Matchday one-after-another right now!').setRequired(false)
          )
          .addStringOption((o) =>
            o
              .setName('sessions_ist')
              .setDescription('Multi-Matchday IST times (e.g. "12:00,17:30,22:00" for 3 MDs/day, or "single")')
              .setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('settime')
          .setDescription('[Head Admin/Owner] Set fixed daily first-match IST clock (auto-shifts all matches of the day!)')
          .addStringOption((o) =>
            o.setName('time_ist').setDescription('First match IST time, e.g. 19:30, 20:00, or 8:00pm').setRequired(true)
          )
          .addStringOption((o) =>
            o.setName('start_date').setDescription('Optional date: today, tomorrow, +2d, or YYYY-MM-DD').setRequired(false)
          )
          .addBooleanOption((o) =>
            o.setName('only_today').setDescription('Shift only today Matchday instead of every upcoming day?').setRequired(false)
          )
          .addStringOption((o) =>
            o
              .setName('sessions_ist')
              .setDescription('Multi-Matchday IST times (e.g. "12:00,17:30,22:00" for 3 MDs/day, or "single")')
              .setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('setgroup')
          .setDescription('[Head Admin/Owner] Place a franchise into Group 1 or Group 2')
          .addStringOption((o) => o.setName('team').setDescription('Team code').setRequired(true).setAutocomplete(true))
          .addStringOption((o) =>
            o
              .setName('group')
              .setDescription('Target group')
              .setRequired(true)
              .addChoices({ name: 'Group 1', value: '1' }, { name: 'Group 2', value: '2' })
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('digest')
          .setDescription('View Vintage Newspaper Front-Page Digest & Player of the Matchday card')
          .addIntegerOption((o) => o.setName('matchday').setDescription('Specific matchday number').setRequired(false))
          .addStringOption((o) =>
            o
              .setName('variant')
              .setDescription('Newspaper front-page visual design variant')
              .setRequired(false)
              .addChoices(
                { name: 'The Classic Gazette (Navy & Crimson)', value: 'CLASSIC_GAZETTE' },
                { name: 'Champion Vellum Chronicle (Forest & Gold)', value: 'CHAMPION_CHRONICLE' },
                { name: 'The Auction & Transfer Archives (Crimson & Manila)', value: 'TRANSFER_ARCHIVES' },
                { name: 'Sunday Breaking Broadsheet (Jet Ink & Vermilion)', value: 'SUNDAY_BREAKING' },
                { name: 'Midnight Sports Press (Oxford Navy & Copper)', value: 'MIDNIGHT_EDITION' },
                { name: 'Previous Design (No Newspaper Front Page)', value: 'OFF' }
              )
          )
      )
      .addSubcommand((sc) => sc.setName('playoffs').setDescription('[Head Admin/Owner] Seed & start 6-Team Group Playoffs (Q1, Elim 1 & 2)')),

    new SlashCommandBuilder()
      .setName('match')
      .setDescription('Match scorecards, sim (Head Admin/Owner) & fast friendlies (Friendly Host/Admin)')
      .addSubcommand((sc) =>
        sc
          .setName('sim')
          .setDescription('[Head Admin/Owner] Simulate the next scheduled match (or specific match #)')
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Simulation broadcast mode')
              .setRequired(false)
              .addChoices(
                { name: 'Live Over-by-Over & Ball-by-Ball (Default)', value: 'LIVE' },
                { name: 'Fast Sim (Instant Scorecard)', value: 'FAST' }
              )
          )
          .addIntegerOption((o) => o.setName('number').setDescription('Specific match #').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('sim_matchday')
          .setDescription('[Head Admin/Owner] Simulate all remaining matches in a Matchday')
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Fast (instant) or Live ball-by-ball')
              .setRequired(false)
              .addChoices({ name: 'Fast Sim (Recommended for 6 games)', value: 'FAST' }, { name: 'Live Over-by-Over', value: 'LIVE' })
          )
          .addIntegerOption((o) => o.setName('matchday').setDescription('Specific matchday #').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('friendly')
          .setDescription('[Friendly Host/Admin] Instant Fast-Sim exhibition match & turning points (no ball-by-ball)')
          .addStringOption((o) => o.setName('home').setDescription('Home team').setRequired(true).setAutocomplete(true))
          .addStringOption((o) => o.setName('away').setDescription('Away team').setRequired(true).setAutocomplete(true))
          .addStringOption((o) =>
            o
              .setName('pitch')
              .setDescription('Pitch condition')
              .setRequired(false)
              .addChoices(
                { name: 'Flat Batting Highway', value: 'FLAT_HIGHWAY' },
                { name: 'Pace & Bounce Deck', value: 'PACE_BOUNCE' },
                { name: 'Dry Spin Turner', value: 'SPIN_TURNER' },
                { name: 'Balanced Surface', value: 'BALANCED' }
              )
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('scorecard')
          .setDescription('View full batting & bowling scorecard of a completed match')
          .addIntegerOption((o) => o.setName('number').setDescription('Match #').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('stop')
          .setDescription('[Head Admin/Owner] Immediately stop active live match broadcast & turn Autopilot OFF')
      ),

    new SlashCommandBuilder()
      .setName('standings')
      .setDescription('View the Points Table with NRR & recent form')
      .addStringOption((o) =>
        o.setName('league').setDescription('League to inspect (defaults to active/channel league)').setRequired(false).addChoices(...LEAGUE_CHOICES)
      ),

    new SlashCommandBuilder()
      .setName('caps')
      .setDescription('View Orange Cap, Purple Cap, MVP Race & Most Sixes leaders')
      .addStringOption((o) =>
        o
          .setName('category')
          .setDescription('Leaderboard card to render')
          .setRequired(false)
          .addChoices(
            { name: 'Orange Cap (Runs)', value: 'ORANGE' },
            { name: 'Purple Cap (Wickets)', value: 'PURPLE' },
            { name: 'MVP Race', value: 'MVP' },
            { name: 'Most Sixes', value: 'SIXES' },
            { name: 'Full Season Awards (Striker, Econ, Figures)', value: 'AWARDS' }
          )
      )
      .addStringOption((o) =>
        o.setName('league').setDescription('Optional league override').setRequired(false).addChoices(...LEAGUE_CHOICES)
      ),

    new SlashCommandBuilder()
      .setName('form')
      .setDescription('View 5-Arrow Player Form Tracker, League Hot/Cold streaks & 5-Match Trend PNG')
      .addStringOption((o) =>
        o.setName('target').setDescription('Team code (mi), player name (Kohli), or omit for league board').setRequired(false)
      ),

    new SlashCommandBuilder()
      .setName('h2h')
      .setDescription('View club Head-to-Head record & recent scores between two franchises')
      .addStringOption((o) => o.setName('team1').setDescription('First team').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('team2').setDescription('Second team').setRequired(true).setAutocomplete(true)),

    new SlashCommandBuilder()
      .setName('records')
      .setDescription('View Official Season Record Book (Highest Totals, Centuries, Best Spells & Margins)'),

    new SlashCommandBuilder()
      .setName('fantasy')
      .setDescription('IPL Fantasy 5 — Pick 3 Starters (2x Captain) + 2 Bench players')
      .addSubcommand((sc) =>
        sc
          .setName('pick')
          .setDescription('Pick your 5 players (comma-separated, #1 is 2x Captain)')
          .addStringOption((o) =>
            o.setName('players').setDescription('5 comma-separated player names').setRequired(true)
          )
      )
      .addSubcommand((sc) => sc.setName('my').setDescription('View your Fantasy 5 squads & points'))
      .addSubcommand((sc) => sc.setName('lb').setDescription('View Fantasy 5 Season Leaderboard')),

    new SlashCommandBuilder()
      .setName('odds')
      .setDescription('View pre-match win probabilities & decimal odds')
      .addIntegerOption((o) => o.setName('match').setDescription('Match #').setRequired(false)),

    new SlashCommandBuilder()
      .setName('predict')
      .setDescription('Place virtual coin predictions on upcoming IPL matches & MVPs')
      .addSubcommand((sc) =>
        sc
          .setName('place')
          .setDescription('Predict a match winner or MVP')
          .addIntegerOption((o) => o.setName('match').setDescription('Match #').setRequired(true))
          .addStringOption((o) => o.setName('pick').setDescription('Team code (MI, CSK) or Player name for MVP').setRequired(true))
          .addStringOption((o) => o.setName('stake').setDescription('Coins to stake (e.g. 5k, 25k)').setRequired(true))
      )
      .addSubcommand((sc) => sc.setName('wallet').setDescription('View your Prediction Wallet balance & active slips'))
      .addSubcommand((sc) => sc.setName('lb').setDescription('View Richest Prediction Coin Wallets & Quiz/Daily Streaks')),

    new SlashCommandBuilder()
      .setName('daily')
      .setDescription('Claim free Daily Prediction Coins + build your consecutive check-in streak!'),

    new SlashCommandBuilder()
      .setName('quiz')
      .setDescription('Live Cricket Scouting & IPL Trivia Quiz — win Prediction Coins on first right answer!'),

    new SlashCommandBuilder()
      .setName('superover')
      .setDescription('Play an instant 1-over-per-side Super Over thriller between any two IPL teams!')
      .addStringOption((o) => o.setName('home').setDescription('Home team').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('away').setDescription('Away team').setRequired(true).setAutocomplete(true))
      .addStringOption((o) =>
        o
          .setName('pitch')
          .setDescription('Optional pitch condition')
          .setRequired(false)
          .addChoices(
            { name: 'Flat Batting Highway', value: 'FLAT_HIGHWAY' },
            { name: 'Pace & Bounce Deck', value: 'PACE_BOUNCE' },
            { name: 'Dry Spin Turner', value: 'SPIN_TURNER' },
            { name: 'Balanced Surface', value: 'BALANCED' }
          )
      ),

    new SlashCommandBuilder()
      .setName('challenge')
      .setDescription('Challenge a rival Manager to an instant Fast-Sim Scrimmage (with optional coin wager!)')
      .addStringOption((o) => o.setName('team').setDescription('Opponent franchise').setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName('wager').setDescription('Optional coin wager per side (e.g. 5k, max 50k)').setRequired(false))
      .addStringOption((o) =>
        o
          .setName('pitch')
          .setDescription('Optional pitch condition')
          .setRequired(false)
          .addChoices(
            { name: 'Flat Batting Highway', value: 'FLAT_HIGHWAY' },
            { name: 'Pace & Bounce Deck', value: 'PACE_BOUNCE' },
            { name: 'Dry Spin Turner', value: 'SPIN_TURNER' },
            { name: 'Balanced Surface', value: 'BALANCED' }
          )
      ),

    new SlashCommandBuilder()
      .setName('admin')
      .setDescription('League Commissioner & Admin Controls')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addSubcommand((sc) =>
        sc
          .setName('megaauction')
          .setDescription('Configure & announce Mega Auction (with Akash Chopra Take)')
          .addIntegerOption((o) => o.setName('purse_cr').setDescription('Purse in Crores ₹ (default 90)').setRequired(false))
          .addIntegerOption((o) => o.setName('max_retentions').setDescription('Max retentions + RTMs (default 5)').setRequired(false))
          .addIntegerOption((o) => o.setName('max_overseas').setDescription('Max foreigner/overseas retentions (default 1)').setRequired(false))
          .addBooleanOption((o) => o.setName('icon_picks').setDescription('Enable Icon Picks? (default true)').setRequired(false))
          .addBooleanOption((o) => o.setName('rtm').setDescription('Enable RTM cards? (default true)').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc.setName('loadeftp').setDescription('Load the EFTP Season 1 Retention List from Discord chat into the active season')
      )
      .addSubcommand((sc) =>
        sc
          .setName('lockretentions')
          .setDescription('Lock or unlock retentions')
          .addBooleanOption((o) => o.setName('locked').setDescription('Lock retentions?').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('registration')
          .setDescription('Open/close manager registrations or toggle auto-approval')
          .addBooleanOption((o) => o.setName('open').setDescription('Registration open?').setRequired(true))
          .addBooleanOption((o) => o.setName('auto_approve').setDescription('Auto-approve applications?').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('assign')
          .setDescription('Assign a Discord user as Manager of a franchise')
          .addStringOption((o) => o.setName('team').setDescription('Team').setRequired(true).setAutocomplete(true))
          .addUserOption((o) => o.setName('user').setDescription('User to assign').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('sack')
          .setDescription('Sack the current manager of a franchise')
          .addStringOption((o) => o.setName('team').setDescription('Team').setRequired(true).setAutocomplete(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('assistant')
          .setDescription('Set or clear temporary Assistant Coach for a franchise')
          .addStringOption((o) => o.setName('team').setDescription('Team').setRequired(true).setAutocomplete(true))
          .addUserOption((o) => o.setName('user').setDescription('User (omit to clear)').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('advisor')
          .setDescription('Grant or remove @Advisor (can view all War Rooms to help managers, cannot take a team)')
          .addUserOption((o) => o.setName('user').setDescription('Member to toggle/set Advisor role').setRequired(true))
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Add, remove, or toggle Advisor role (default: toggle)')
              .setRequired(false)
              .addChoices(
                { name: 'Toggle', value: 'toggle' },
                { name: 'Add @Advisor', value: 'add' },
                { name: 'Remove @Advisor', value: 'remove' }
              )
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('friendlyhost')
          .setDescription('Grant or remove @Friendly Host role (lets member run Fast Friendlies without Head Admin)')
          .addUserOption((o) => o.setName('user').setDescription('Member to toggle/set Friendly Host role').setRequired(true))
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Add, remove, or toggle Friendly Host role (default: toggle)')
              .setRequired(false)
              .addChoices(
                { name: 'Toggle', value: 'toggle' },
                { name: 'Add @Friendly Host', value: 'add' },
                { name: 'Remove @Friendly Host', value: 'remove' }
              )
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('friendlyrole')
          .setDescription('Bind any existing server role as the Friendly Host role')
          .addRoleOption((o) => o.setName('role').setDescription('Existing role allowed to run friendlies').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('purse')
          .setDescription('Add or deduct purse balance for a team')
          .addStringOption((o) => o.setName('team').setDescription('Team').setRequired(true).setAutocomplete(true))
          .addStringOption((o) => o.setName('delta').setDescription('Amount e.g. 5cr, -2cr, 50l').setRequired(true))
      )
      .addSubcommand((sc) =>
        sc
          .setName('stimulus')
          .setDescription('Grant bonus purse to teams with remaining balance <= threshold (e.g. +5Cr under 65Cr)')
          .addStringOption((o) => o.setName('bonus').setDescription('Bonus amount e.g. 5cr or 10cr').setRequired(true))
          .addStringOption((o) => o.setName('threshold').setDescription('Max remaining balance e.g. 65cr (default 65cr)').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('autofillsquads')
          .setDescription('Auto-fill remaining squad slots up to 15 with available auction players (for quick sim/testing)')
      )
      .addSubcommand((sc) =>
        sc
          .setName('resetauction')
          .setDescription('Reset all auction/RTM buys & lots back to start (keeps all Retentions & Icons safe)')
      )
      .addSubcommand((sc) =>
        sc
          .setName('resetmatches')
          .setDescription('Delete match results, stadium threads, stats & standings while keeping squads/lineups intact')
          .addBooleanOption((o) =>
            o
              .setName('clear_schedule')
              .setDescription('Also delete upcoming unplayed fixture list from #calendar? (default False)')
              .setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('trades')
          .setDescription('Open or close the IPL Player Trade Window')
          .addBooleanOption((o) =>
            o.setName('enabled').setDescription('Open trade window? (omit to toggle)').setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('newseason')
          .setDescription('Start a brand new IPL Season')
          .addStringOption((o) =>
            o
              .setName('type')
              .setDescription('Mega or Mini auction')
              .setRequired(false)
              .addChoices({ name: 'Mega Auction', value: 'MEGA' }, { name: 'Mini Auction', value: 'MINI' })
          )
          .addBooleanOption((o) => o.setName('carry_managers').setDescription('Keep existing managers?').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('setlogo')
          .setDescription('Customize a franchise logo URL (or reset to bundled official logo)')
          .addStringOption((o) => o.setName('team').setDescription('Team').setRequired(true).setAutocomplete(true))
          .addStringOption((o) => o.setName('url').setDescription('Logo image URL (omit to restore default)').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('formemojis')
          .setDescription('Auto-detect or override the 5 Form Arrow custom server emojis')
          .addStringOption((o) => o.setName('up').setDescription('Top/Peak Form arrow (+5 OVR) emoji/ID/name').setRequired(false))
          .addStringOption((o) => o.setName('upright').setDescription('Good Form diagonal arrow (+3 OVR)').setRequired(false))
          .addStringOption((o) => o.setName('right').setDescription('Steady flat arrow (0 OVR)').setRequired(false))
          .addStringOption((o) => o.setName('downright').setDescription('Poor Form diagonal arrow (-3 OVR)').setRequired(false))
          .addStringOption((o) => o.setName('down').setDescription('Slump down arrow (-6 OVR)').setRequired(false))
          .addBooleanOption((o) => o.setName('reset').setDescription('Reset manual overrides to auto-detect').setRequired(false))
      )
      .addSubcommand((sc) =>
        sc
          .setName('tradedeadline')
          .setDescription('Set which Matchday auto-closes the Trade Window (0 = never auto-close)')
          .addIntegerOption((o) =>
            o.setName('matchday').setDescription('Matchday number (e.g. 9 for mid-season, 0 for none)').setRequired(true).setMinValue(0).setMaxValue(20)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('postguide')
          .setDescription('Post the linked BTFW-style Beginner Guide, 60s Quick Start & Directory to #how-to-play')
      )
      .addSubcommand((sc) =>
        sc
          .setName('postowner')
          .setDescription('Post the linked BTFW-style Owner Handbook & 60s Season Runbook to #owner-console')
          .addChannelOption((o) =>
            o
              .setName('channel')
              .setDescription('Optional target channel override (defaults to #owner-console)')
              .addChannelTypes(ChannelType.GuildText)
              .setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('postdocs')
          .setDescription('Post full written CricVerse Mechanics Documentation & Index to #documentation')
          .addChannelOption((o) =>
            o
              .setName('channel')
              .setDescription('Optional target channel override (defaults to #documentation)')
              .addChannelTypes(ChannelType.GuildText)
              .setRequired(false)
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('auctioneer')
          .setDescription('Grant @Auctioneer to a user OR bind an existing server role (runs auctions, assigns/sacks managers)')
          .addUserOption((o) => o.setName('user').setDescription('Member to toggle/set @Auctioneer role').setRequired(false))
          .addRoleOption((o) => o.setName('role').setDescription('Or bind an existing server role as the Auctioneer role').setRequired(false))
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('For user: add, remove, or toggle @Auctioneer role (default: toggle)')
              .setRequired(false)
              .addChoices(
                { name: 'Toggle', value: 'toggle' },
                { name: 'Add @Auctioneer', value: 'add' },
                { name: 'Remove @Auctioneer', value: 'remove' }
              )
          )
      )
      .addSubcommand((sc) =>
        sc
          .setName('newspaper')
          .setDescription('Toggle Vintage Newspaper Front Pages ON/OFF (switch between Newspaper & Previous card design)')
          .addBooleanOption((o) =>
            o
              .setName('enabled')
              .setDescription('True = Vintage Newspaper Front Page, False = Previous Embed/Stats Card (omit to toggle)')
              .setRequired(false)
          )
      ),

    new SlashCommandBuilder()
      .setName('antiping')
      .setDescription('[Owner Only] Toggle Anti-Ping & Old-Message Reply Shield (only Admins can ping you)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addBooleanOption((o) =>
        o
          .setName('enabled')
          .setDescription('True = block non-admin pings & replies, False = allow everyone (omit to toggle)')
          .setRequired(false)
      ),

    new SlashCommandBuilder()
      .setName('ownerhelp')
      .setDescription('[Owner/Admin] Interactive 5-Chapter Owner Console Handbook & 60s Season Runbook')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addStringOption((o) =>
        o
          .setName('section')
          .setDescription('Jump straight to a specific Owner Handbook chapter')
          .setRequired(false)
          .addChoices(
            { name: '⚡ 60-Second Owner Season Runbook', value: 'QUICK' },
            { name: '🛠️ 1. Server Setup, Roles & Advisors', value: 'SETUP' },
            { name: '🔒 2. Retentions, Icon Legends & Trades', value: 'RETENTIONS' },
            { name: '🔨 3. Mega Auction & Purse Control', value: 'AUCTION' },
            { name: '🗓️ 4. Schedule, Autopilot & Playoffs', value: 'SEASON' },
            { name: '⚙️ 5. Form Arrows, Seasons, Guides & DevOps', value: 'OPS' }
          )
      ),
  ];

  return cmds.map((c) => c.toJSON());
}

export async function syncSlashCommandsForGuild(client: Client, guildId: string): Promise<void> {
  const token = process.env.DISCORD_TOKEN || process.env.CRICVERSE_TOKEN;
  const appId = client.user?.id || client.application?.id;
  if (!token || !appId) return;

  const body = buildSlashCommands();
  const sig = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');

  const cfg = await prisma.guildConfig.findUnique({ where: { guildId }, select: { slashSignature: true } }).catch(() => null);
  if (cfg?.slashSignature === sig) return;

  const rest = new REST({ version: '10' }).setToken(token);
  await rest.put(Routes.applicationGuildCommands(appId, guildId), { body });
  await prisma.guildConfig.upsert({
    where: { guildId },
    update: { slashSignature: sig },
    create: { guildId, slashSignature: sig },
  });
  logger.info({ guildId, commandCount: body.length }, 'Synchronized guild slash commands');
}
