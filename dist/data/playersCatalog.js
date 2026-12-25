import { ICON_AUCTION_SET } from '../config/constants.js';
import { definePlayer } from './playerTypes.js';
import { RETAINED_AND_MARQUEE_PLAYERS } from './playersRetainedCore.js';
import { EXTRA_BATTERS_AND_KEEPERS } from './playersBattersAndKeepers.js';
import { EXTRA_ALL_ROUNDERS } from './playersAllRounders.js';
import { EXTRA_BOWLERS } from './playersBowlers.js';
import { EXTRA_ACTIVE_EXPANSION_PLAYERS } from './playersActiveAdditions.js';
import { ICON_LEGEND_PLAYERS } from './playersIcons.js';
import { WORLD_LEAGUE_PLAYERS } from './playersWorldLeagues.js';
import { LEAGUE_SLUG_ALIASES, MULTI_LEAGUE_PLAYER_TEAMS } from './leagueAssignments.js';
import { getLeagueForTeamCode } from '../config/teams.js';
// Additional real IPL & international T20 squad players for deep 10-team mega auctions
const AUCTION_DEPTH_PLAYERS = [
    definePlayer({
        name: 'Narayan Jagadeesan', country: 'India', isUncapped: true, age: 30,
        auctionSet: 'UNCAPPED_WK', basePriceLakhs: 20, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 73, batVsSpin: 75, batPower: 73, batTiming: 76,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 82, temperament: 77, fitness: 85,
    }),
    definePlayer({
        name: 'Shreyas Gopal', country: 'India', isUncapped: true, age: 32, defaultTeamCode: 'CSK',
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 48, batVsSpin: 50, batPower: 46, batTiming: 50,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 78, spinControl: 77,
        fieldingOvr: 79, keepingOvr: 20, temperament: 80, fitness: 85,
    }),
    definePlayer({
        name: 'Murugan Ashwin', country: 'India', isUncapped: true, age: 35,
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 24, batVsSpin: 24, batPower: 24, batTiming: 24,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 76, spinControl: 74,
        fieldingOvr: 77, keepingOvr: 20, temperament: 77, fitness: 83,
    }),
    definePlayer({
        name: 'Piyush Chawla', country: 'India', age: 37,
        auctionSet: 'CAPPED_SPIN', basePriceLakhs: 50, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 40, batVsSpin: 42, batPower: 44, batTiming: 40,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 80, spinControl: 79,
        fieldingOvr: 73, keepingOvr: 20, temperament: 86, fitness: 78,
    }),
    definePlayer({
        name: 'Chetan Sakariya', country: 'India', age: 28, defaultTeamCode: 'KKR',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 50, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_MEDIUM',
        batVsPace: 24, batVsSpin: 22, batPower: 24, batTiming: 24,
        paceSpeed: 76, paceSwing: 80, paceDeath: 79, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 80, fitness: 84,
    }),
    definePlayer({
        name: 'Kartik Tyagi', country: 'India', isUncapped: true, age: 25,
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 26, batVsSpin: 24, batPower: 28, batTiming: 25,
        paceSpeed: 86, paceSwing: 76, paceDeath: 77, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 77, fitness: 83,
    }),
    definePlayer({
        name: 'Umran Malik', country: 'India', age: 26, defaultTeamCode: 'KKR',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 24, batVsSpin: 22, batPower: 26, batTiming: 22,
        paceSpeed: 96, paceSwing: 71, paceDeath: 70, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 75, fitness: 85,
    }),
    definePlayer({
        name: 'Navdeep Saini', country: 'India', age: 33,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 30, batVsSpin: 28, batPower: 34, batTiming: 28,
        paceSpeed: 88, paceSwing: 74, paceDeath: 73, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 77, fitness: 84,
    }),
    definePlayer({
        name: 'Kuldeep Sen', country: 'India', age: 29, defaultTeamCode: 'PBKS',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 50, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 22, batVsSpin: 20, batPower: 24, batTiming: 22,
        paceSpeed: 88, paceSwing: 75, paceDeath: 75, spinTurn: 20, spinControl: 20,
        fieldingOvr: 77, keepingOvr: 20, temperament: 76, fitness: 84,
    }),
    definePlayer({
        name: 'Yash Thakur', country: 'India', isUncapped: true, age: 27, defaultTeamCode: 'PBKS',
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 22, batVsSpin: 20, batPower: 22, batTiming: 22,
        paceSpeed: 82, paceSwing: 76, paceDeath: 80, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 79, fitness: 86,
    }),
    definePlayer({
        name: 'Gurnoor Brar', country: 'India', isUncapped: true, age: 25, defaultTeamCode: 'GT',
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 24, batVsSpin: 22, batPower: 26, batTiming: 24,
        paceSpeed: 84, paceSwing: 74, paceDeath: 73, spinTurn: 20, spinControl: 20,
        fieldingOvr: 77, keepingOvr: 20, temperament: 75, fitness: 86,
    }),
    definePlayer({
        name: 'Mukesh Choudhary', country: 'India', isUncapped: true, age: 29, defaultTeamCode: 'CSK',
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_MEDIUM',
        batVsPace: 24, batVsSpin: 22, batPower: 24, batTiming: 24,
        paceSpeed: 79, paceSwing: 83, paceDeath: 75, spinTurn: 20, spinControl: 20,
        fieldingOvr: 77, keepingOvr: 20, temperament: 78, fitness: 84,
    }),
    definePlayer({
        name: 'Darshan Nalkande', country: 'India', isUncapped: true, age: 27, defaultTeamCode: 'DC',
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 32, batVsSpin: 30, batPower: 38, batTiming: 30,
        paceSpeed: 82, paceSwing: 75, paceDeath: 74, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 76, fitness: 86,
    }),
    definePlayer({
        name: 'Dushmantha Chameera', country: 'Sri Lanka', age: 34, defaultTeamCode: 'DC',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 30, batVsSpin: 28, batPower: 36, batTiming: 28,
        paceSpeed: 88, paceSwing: 80, paceDeath: 78, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 79, fitness: 78,
    }),
    definePlayer({
        name: 'Josh Little', country: 'Ireland', age: 26,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 28, batVsSpin: 26, batPower: 30, batTiming: 26,
        paceSpeed: 83, paceSwing: 82, paceDeath: 77, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 79, fitness: 85,
    }),
    definePlayer({
        name: 'Lungi Ngidi', country: 'South Africa', age: 30, defaultTeamCode: 'RCB',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 24, batVsSpin: 22, batPower: 26, batTiming: 24,
        paceSpeed: 84, paceSwing: 79, paceDeath: 82, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 81, fitness: 82,
    }),
    definePlayer({
        name: 'Kwena Maphaka', country: 'South Africa', age: 19, defaultTeamCode: 'RR',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 26, batVsSpin: 24, batPower: 28, batTiming: 24,
        paceSpeed: 88, paceSwing: 80, paceDeath: 75, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 20, temperament: 76, fitness: 89,
    }),
    definePlayer({
        name: 'Xavier Bartlett', country: 'Australia', age: 27, defaultTeamCode: 'PBKS',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 40, batVsSpin: 36, batPower: 44, batTiming: 38,
        paceSpeed: 82, paceSwing: 85, paceDeath: 76, spinTurn: 20, spinControl: 20,
        fieldingOvr: 81, keepingOvr: 20, temperament: 79, fitness: 86,
    }),
    definePlayer({
        name: 'Eshan Malinga', country: 'Sri Lanka', age: 25, defaultTeamCode: 'SRH',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 22, batVsSpin: 20, batPower: 22, batTiming: 22,
        paceSpeed: 84, paceSwing: 77, paceDeath: 81, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 77, fitness: 86,
    }),
    definePlayer({
        name: 'Adam Milne', country: 'New Zealand', age: 33,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 32, batVsSpin: 28, batPower: 38, batTiming: 30,
        paceSpeed: 90, paceSwing: 79, paceDeath: 77, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 20, temperament: 80, fitness: 78,
    }),
    definePlayer({
        name: 'Jhye Richardson', country: 'Australia', age: 29,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 42, batVsSpin: 38, batPower: 48, batTiming: 40,
        paceSpeed: 86, paceSwing: 83, paceDeath: 79, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 80, fitness: 76,
    }),
    definePlayer({
        name: 'Brydon Carse', country: 'England', age: 30, defaultTeamCode: 'SRH',
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 100, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 64, batVsSpin: 60, batPower: 74, batTiming: 62,
        paceSpeed: 87, paceSwing: 78, paceDeath: 77, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 81, fitness: 85,
    }),
    definePlayer({
        name: 'Sam Billings', country: 'England', age: 34,
        auctionSet: 'CAPPED_WK', basePriceLakhs: 100, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 76, batVsSpin: 78, batPower: 77, batTiming: 78,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 87, keepingOvr: 86, temperament: 81, fitness: 87,
    }),
    definePlayer({
        name: 'Donovan Ferreira', country: 'South Africa', age: 27, defaultTeamCode: 'DC',
        auctionSet: 'CAPPED_WK', basePriceLakhs: 75, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'FINISHER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 75, batVsSpin: 73, batPower: 86, batTiming: 72,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 56, spinControl: 55,
        fieldingOvr: 83, keepingOvr: 78, temperament: 77, fitness: 87,
    }),
    definePlayer({
        name: 'Matthew Short', country: 'Australia', age: 30,
        auctionSet: 'CAPPED_SPIN_AR', basePriceLakhs: 100, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'OPENER',
        bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 78, batVsSpin: 78, batPower: 84, batTiming: 78,
        paceSpeed: 20, paceSwing: 18, paceDeath: 18, spinTurn: 70, spinControl: 72,
        fieldingOvr: 83, keepingOvr: 20, temperament: 79, fitness: 87,
    }),
    definePlayer({
        name: 'Roston Chase', country: 'West Indies', age: 34,
        auctionSet: 'CAPPED_SPIN_AR', basePriceLakhs: 75, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 73, batVsSpin: 76, batPower: 74, batTiming: 75,
        paceSpeed: 20, paceSwing: 18, paceDeath: 18, spinTurn: 76, spinControl: 80,
        fieldingOvr: 81, keepingOvr: 20, temperament: 81, fitness: 85,
    }),
    definePlayer({
        name: 'Chris Woakes', country: 'England', age: 37,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 150, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 68, batVsSpin: 64, batPower: 69, batTiming: 67,
        paceSpeed: 77, paceSwing: 87, paceDeath: 76, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 20, temperament: 87, fitness: 82,
    }),
    definePlayer({
        name: 'Luvnith Sisodia', country: 'India', isUncapped: true, age: 26, defaultTeamCode: 'KKR',
        auctionSet: 'UNCAPPED_WK', basePriceLakhs: 20, primaryRole: 'WICKETKEEPER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 71, batVsSpin: 70, batPower: 75, batTiming: 71,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 77, keepingOvr: 78, temperament: 73, fitness: 85,
    }),
    definePlayer({
        name: 'Urvil Patel', country: 'India', isUncapped: true, age: 27, defaultTeamCode: 'CSK',
        auctionSet: 'UNCAPPED_WK', basePriceLakhs: 20, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 74, batVsSpin: 73, batPower: 83, batTiming: 73,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 79, temperament: 76, fitness: 86,
    }),
    definePlayer({
        name: 'Vansh Bedi', country: 'India', isUncapped: true, age: 23, defaultTeamCode: 'CSK',
        auctionSet: 'UNCAPPED_WK', basePriceLakhs: 20, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'FINISHER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 71, batVsSpin: 71, batPower: 78, batTiming: 71,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 79, temperament: 74, fitness: 86,
    }),
    definePlayer({
        name: 'Krishnappa Gowtham', country: 'India', age: 37,
        auctionSet: 'CAPPED_SPIN_AR', basePriceLakhs: 50, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 62, batVsSpin: 64, batPower: 74, batTiming: 60,
        paceSpeed: 20, paceSwing: 18, paceDeath: 18, spinTurn: 74, spinControl: 76,
        fieldingOvr: 79, keepingOvr: 20, temperament: 78, fitness: 81,
    }),
    definePlayer({
        name: 'Rishi Dhawan', country: 'India', age: 36,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 50, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 64, batVsSpin: 62, batPower: 66, batTiming: 64,
        paceSpeed: 71, paceSwing: 75, paceDeath: 71, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 79, fitness: 82,
    }),
    definePlayer({
        name: 'Kyle Mayers', country: 'West Indies', age: 33,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 100, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'OPENER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 77, batVsSpin: 72, batPower: 85, batTiming: 75,
        paceSpeed: 70, paceSwing: 77, paceDeath: 66, spinTurn: 20, spinControl: 20,
        fieldingOvr: 81, keepingOvr: 20, temperament: 79, fitness: 85,
    }),
    definePlayer({
        name: 'Evin Lewis', country: 'West Indies', age: 34,
        auctionSet: 'CAPPED_BATTERS', basePriceLakhs: 100, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 79, batVsSpin: 76, batPower: 87, batTiming: 77,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 81, keepingOvr: 20, temperament: 78, fitness: 83,
    }),
    definePlayer({
        name: 'Brandon King', country: 'West Indies', age: 31,
        auctionSet: 'CAPPED_BATTERS', basePriceLakhs: 75, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 78, batVsSpin: 74, batPower: 80, batTiming: 77,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 20, temperament: 78, fitness: 86,
    }),
    definePlayer({
        name: 'Charith Asalanka', country: 'Sri Lanka', age: 28,
        auctionSet: 'CAPPED_BATTERS', basePriceLakhs: 100, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 78, batVsSpin: 82, batPower: 80, batTiming: 80,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 66, spinControl: 68,
        fieldingOvr: 84, keepingOvr: 20, temperament: 84, fitness: 87,
    }),
    definePlayer({
        name: 'Dasun Shanaka', country: 'Sri Lanka', age: 34, defaultTeamCode: 'GT',
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 75, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 76, batVsSpin: 74, batPower: 83, batTiming: 74,
        paceSpeed: 72, paceSwing: 71, paceDeath: 71, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 20, temperament: 82, fitness: 85,
    }),
    definePlayer({
        name: 'Karim Janat', country: 'Afghanistan', age: 27, defaultTeamCode: 'GT',
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 75, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 72, batVsSpin: 71, batPower: 78, batTiming: 70,
        paceSpeed: 74, paceSwing: 73, paceDeath: 74, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 78, fitness: 86,
    }),
    definePlayer({
        name: 'Gulbadin Naib', country: 'Afghanistan', age: 34,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 75, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 72, batVsSpin: 70, batPower: 80, batTiming: 70,
        paceSpeed: 75, paceSwing: 73, paceDeath: 73, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 20, temperament: 83, fitness: 84,
    }),
    definePlayer({
        name: 'Mitch Owen', country: 'Australia', age: 24, defaultTeamCode: 'PBKS',
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 75, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'OPENER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 76, batVsSpin: 72, batPower: 87, batTiming: 74,
        paceSpeed: 75, paceSwing: 71, paceDeath: 70, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 78, fitness: 88,
    }),
    definePlayer({
        name: 'Kusal Perera', country: 'Sri Lanka', age: 35,
        auctionSet: 'CAPPED_WK', basePriceLakhs: 75, primaryRole: 'WICKETKEEPER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 78, batVsSpin: 76, batPower: 82, batTiming: 77,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 80, temperament: 79, fitness: 81,
    }),
    definePlayer({
        name: 'Liton Das', country: 'Bangladesh', age: 31,
        auctionSet: 'CAPPED_WK', basePriceLakhs: 75, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 76, batVsSpin: 79, batPower: 75, batTiming: 80,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 83, temperament: 76, fitness: 84,
    }),
    definePlayer({
        name: 'Shakib Al Hasan', country: 'Bangladesh', age: 39,
        auctionSet: 'CAPPED_SPIN_AR', basePriceLakhs: 100, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 74, batVsSpin: 78, batPower: 74, batTiming: 77,
        paceSpeed: 20, paceSwing: 18, paceDeath: 18, spinTurn: 82, spinControl: 85,
        fieldingOvr: 79, keepingOvr: 20, temperament: 88, fitness: 80,
    }),
    definePlayer({
        name: 'Taskin Ahmed', country: 'Bangladesh', age: 30,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 26, batVsSpin: 24, batPower: 28, batTiming: 24,
        paceSpeed: 86, paceSwing: 81, paceDeath: 78, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 80, fitness: 84,
    }),
    definePlayer({
        name: 'Kyle Jamieson', country: 'New Zealand', age: 31, defaultTeamCode: 'PBKS',
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 52, batVsSpin: 48, batPower: 60, batTiming: 50,
        paceSpeed: 84, paceSwing: 84, paceDeath: 77, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 82, fitness: 78,
    }),
    definePlayer({
        name: 'Daniel Sams', country: 'Australia', age: 33,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 75, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_MEDIUM',
        batVsPace: 66, batVsSpin: 64, batPower: 76, batTiming: 64,
        paceSpeed: 76, paceSwing: 76, paceDeath: 78, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 20, temperament: 78, fitness: 84,
    }),
    definePlayer({
        name: 'Luke Wood', country: 'England', age: 30,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 75, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 32, batVsSpin: 30, batPower: 36, batTiming: 30,
        paceSpeed: 82, paceSwing: 81, paceDeath: 76, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 77, fitness: 84,
    }),
    definePlayer({
        name: 'Matthew Breetzke', country: 'South Africa', age: 27, defaultTeamCode: 'LSG',
        auctionSet: 'CAPPED_BATTERS', basePriceLakhs: 75, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 77, batVsSpin: 75, batPower: 79, batTiming: 78,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 68, temperament: 78, fitness: 87,
    }),
    definePlayer({
        name: 'Atharva Taide', country: 'India', isUncapped: true, age: 25, defaultTeamCode: 'SRH',
        auctionSet: 'UNCAPPED_BAT', basePriceLakhs: 20, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 73, batVsSpin: 74, batPower: 74, batTiming: 75,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 50, spinControl: 50,
        fieldingOvr: 80, keepingOvr: 20, temperament: 75, fitness: 86,
    }),
    definePlayer({
        name: 'Suyash Prabhudessai', country: 'India', isUncapped: true, age: 28,
        auctionSet: 'UNCAPPED_BAT', basePriceLakhs: 20, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 71, batVsSpin: 72, batPower: 74, batTiming: 72,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 84, keepingOvr: 20, temperament: 74, fitness: 87,
    }),
    definePlayer({
        name: 'Musheer Khan', country: 'India', isUncapped: true, age: 21, defaultTeamCode: 'PBKS',
        auctionSet: 'UNCAPPED_AR', basePriceLakhs: 20, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'TOP_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 72, batVsSpin: 75, batPower: 71, batTiming: 75,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 68, spinControl: 70,
        fieldingOvr: 80, keepingOvr: 20, temperament: 79, fitness: 88,
    }),
    definePlayer({
        name: 'Yudhvir Singh', country: 'India', isUncapped: true, age: 28, defaultTeamCode: 'RR',
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 38, batVsSpin: 34, batPower: 48, batTiming: 36,
        paceSpeed: 84, paceSwing: 78, paceDeath: 73, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 75, fitness: 86,
    }),
    definePlayer({
        name: 'Mayank Dagar', country: 'India', isUncapped: true, age: 29,
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 36, batVsSpin: 38, batPower: 38, batTiming: 36,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 74, spinControl: 78,
        fieldingOvr: 83, keepingOvr: 20, temperament: 76, fitness: 89,
    }),
    definePlayer({
        name: 'Himmat Singh', country: 'India', isUncapped: true, age: 29, defaultTeamCode: 'LSG',
        auctionSet: 'UNCAPPED_BAT', basePriceLakhs: 20, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 72, batVsSpin: 72, batPower: 75, batTiming: 72,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 75, fitness: 85,
    }),
    definePlayer({
        name: 'Kunal Rathore', country: 'India', isUncapped: true, age: 23, defaultTeamCode: 'RR',
        auctionSet: 'UNCAPPED_WK', basePriceLakhs: 20, primaryRole: 'WICKETKEEPER',
        battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 70, batVsSpin: 71, batPower: 74, batTiming: 71,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 79, temperament: 74, fitness: 86,
    }),
    definePlayer({
        name: 'Riley Meredith', country: 'Australia', age: 29,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 24, batVsSpin: 22, batPower: 26, batTiming: 24,
        paceSpeed: 92, paceSwing: 76, paceDeath: 77, spinTurn: 20, spinControl: 20,
        fieldingOvr: 79, keepingOvr: 20, temperament: 79, fitness: 85,
    }),
    definePlayer({
        name: 'Jason Behrendorff', country: 'Australia', age: 35,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 26, batVsSpin: 24, batPower: 28, batTiming: 25,
        paceSpeed: 81, paceSwing: 88, paceDeath: 78, spinTurn: 20, spinControl: 20,
        fieldingOvr: 78, keepingOvr: 20, temperament: 83, fitness: 82,
    }),
    definePlayer({
        name: 'Manan Vohra', country: 'India', isUncapped: true, age: 32,
        auctionSet: 'UNCAPPED_BAT', basePriceLakhs: 20, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 72, batVsSpin: 70, batPower: 74, batTiming: 73,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 77, keepingOvr: 20, temperament: 73, fitness: 82,
    }),
    definePlayer({
        name: 'Prashant Veer', country: 'India', isUncapped: true, age: 21, defaultTeamCode: 'CSK',
        auctionSet: 'UNCAPPED_AR', basePriceLakhs: 20, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 68, batVsSpin: 71, batPower: 73, batTiming: 70,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 73, spinControl: 74,
        fieldingOvr: 79, keepingOvr: 20, temperament: 74, fitness: 87,
    }),
    definePlayer({
        name: 'Siddarth Kaul', country: 'India', age: 35,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 50, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 22, batVsSpin: 20, batPower: 22, batTiming: 22,
        paceSpeed: 76, paceSwing: 75, paceDeath: 77, spinTurn: 20, spinControl: 20,
        fieldingOvr: 75, keepingOvr: 20, temperament: 79, fitness: 81,
    }),
    definePlayer({
        name: 'Basil Thampi', country: 'India', isUncapped: true, age: 32,
        auctionSet: 'UNCAPPED_BOWL', basePriceLakhs: 20, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 22, batVsSpin: 20, batPower: 22, batTiming: 22,
        paceSpeed: 82, paceSwing: 73, paceDeath: 74, spinTurn: 20, spinControl: 20,
        fieldingOvr: 76, keepingOvr: 20, temperament: 75, fitness: 83,
    }),
    definePlayer({
        name: 'Sandeep Warrier', country: 'India', age: 34,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 50, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 22, batVsSpin: 20, batPower: 22, batTiming: 22,
        paceSpeed: 80, paceSwing: 78, paceDeath: 73, spinTurn: 20, spinControl: 20,
        fieldingOvr: 76, keepingOvr: 20, temperament: 77, fitness: 83,
    }),
    definePlayer({
        name: 'Gus Atkinson', country: 'England', age: 28,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 150, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 52, batVsSpin: 46, batPower: 60, batTiming: 48,
        paceSpeed: 89, paceSwing: 84, paceDeath: 80, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 83, fitness: 86,
    }),
    definePlayer({
        name: 'KS Bharat', country: 'India', age: 32,
        auctionSet: 'CAPPED_WK', basePriceLakhs: 50, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 70, batVsSpin: 72, batPower: 68, batTiming: 73,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 88, temperament: 80, fitness: 86,
    }),
    definePlayer({
        name: 'David Willey', country: 'England', age: 36,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 100, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_MEDIUM',
        batVsPace: 68, batVsSpin: 64, batPower: 74, batTiming: 66,
        paceSpeed: 76, paceSwing: 86, paceDeath: 76, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 83, fitness: 83,
    }),
    definePlayer({
        name: 'Dawid Malan', country: 'England', age: 38,
        auctionSet: 'CAPPED_BATTERS', basePriceLakhs: 100, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 81, batVsSpin: 77, batPower: 78, batTiming: 83,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 38, spinControl: 38,
        fieldingOvr: 80, keepingOvr: 20, temperament: 84, fitness: 82,
    }),
    definePlayer({
        name: 'Colin Munro', country: 'New Zealand', age: 39,
        auctionSet: 'CAPPED_BATTERS', basePriceLakhs: 100, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 79, batVsSpin: 76, batPower: 86, batTiming: 77,
        paceSpeed: 62, paceSwing: 60, paceDeath: 56, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 20, temperament: 81, fitness: 80,
    }),
    definePlayer({
        name: 'Chris Jordan', country: 'England', age: 37,
        auctionSet: 'CAPPED_FAST', basePriceLakhs: 100, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 56, batVsSpin: 52, batPower: 66, batTiming: 52,
        paceSpeed: 82, paceSwing: 76, paceDeath: 85, spinTurn: 20, spinControl: 20,
        fieldingOvr: 92, keepingOvr: 20, temperament: 84, fitness: 86,
    }),
    definePlayer({
        name: 'Moises Henriques', country: 'Australia', age: 39,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 100, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 75, batVsSpin: 73, batPower: 75, batTiming: 76,
        paceSpeed: 72, paceSwing: 74, paceDeath: 72, spinTurn: 20, spinControl: 20,
        fieldingOvr: 84, keepingOvr: 20, temperament: 86, fitness: 82,
    }),
    definePlayer({
        name: 'Sean Abbott', country: 'Australia', age: 34,
        auctionSet: 'CAPPED_PACE_AR', basePriceLakhs: 100, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 64, batVsSpin: 60, batPower: 72, batTiming: 62,
        paceSpeed: 82, paceSwing: 79, paceDeath: 79, spinTurn: 20, spinControl: 20,
        fieldingOvr: 85, keepingOvr: 20, temperament: 81, fitness: 86,
    }),
];
const combined = [
    ...RETAINED_AND_MARQUEE_PLAYERS,
    ...EXTRA_BATTERS_AND_KEEPERS,
    ...EXTRA_ALL_ROUNDERS,
    ...EXTRA_BOWLERS,
    ...EXTRA_ACTIVE_EXPANSION_PLAYERS,
    ...AUCTION_DEPTH_PLAYERS,
    ...ICON_LEGEND_PLAYERS,
];
const MARQUEE_1_SLUGS = new Set([
    'jasprit-bumrah',
    'virat-kohli',
    'rashid-khan',
    'suryakumar-yadav',
    'jos-buttler',
    'rishabh-pant',
    'pat-cummins',
    'sunil-narine',
]);
const MARQUEE_2_SLUGS = new Set([
    'rohit-sharma',
    'shubman-gill',
    'yashasvi-jaiswal',
    'shreyas-iyer',
    'hardik-pandya',
    'kl-rahul',
    'heinrich-klaasen',
    'travis-head',
    'mitchell-starc',
]);
const seen = new Set();
const rawDeduped = combined.filter((p) => {
    if (p.country.toLowerCase() === 'pakistan' && p.auctionSet !== ICON_AUCTION_SET)
        return false;
    if (seen.has(p.slug))
        return false;
    seen.add(p.slug);
    return true;
});
const WORLD_UNIQUE_PLAYERS = [];
const worldCollidedBySlug = new Map();
for (const p of WORLD_LEAGUE_PLAYERS) {
    if (seen.has(p.slug)) {
        worldCollidedBySlug.set(p.slug, p);
        continue;
    }
    seen.add(p.slug);
    WORLD_UNIQUE_PLAYERS.push(p);
}
function assignIplPools(players) {
    const byBucket = {
        CAPPED_BATTERS: [],
        CAPPED_PACE_AR: [],
        CAPPED_FAST: [],
        UNCAPPED_BOWL: [],
    };
    for (const p of players) {
        if (MARQUEE_1_SLUGS.has(p.slug) || MARQUEE_2_SLUGS.has(p.slug))
            continue;
        if (p.auctionSet === 'CAPPED_BATTERS')
            byBucket.CAPPED_BATTERS.push(p);
        else if (p.auctionSet === 'CAPPED_PACE_AR')
            byBucket.CAPPED_PACE_AR.push(p);
        else if (p.auctionSet === 'CAPPED_FAST')
            byBucket.CAPPED_FAST.push(p);
        else if (p.auctionSet === 'UNCAPPED_BOWL')
            byBucket.UNCAPPED_BOWL.push(p);
    }
    const byRatingDesc = (a, b) => b.overallRating - a.overallRating || b.basePriceLakhs - a.basePriceLakhs || a.name.localeCompare(b.name);
    byBucket.CAPPED_BATTERS.sort(byRatingDesc);
    byBucket.CAPPED_PACE_AR.sort(byRatingDesc);
    byBucket.CAPPED_FAST.sort(byRatingDesc);
    byBucket.UNCAPPED_BOWL.sort(byRatingDesc);
    const overrideMap = new Map();
    for (const p of players) {
        if (MARQUEE_1_SLUGS.has(p.slug))
            overrideMap.set(p.slug, 'MARQUEE_1');
        else if (MARQUEE_2_SLUGS.has(p.slug))
            overrideMap.set(p.slug, 'MARQUEE_2');
        else if (p.auctionSet === 'MARQUEE_1' || p.auctionSet === 'MARQUEE_2')
            overrideMap.set(p.slug, 'MARQUEE_3');
    }
    const batMid = Math.ceil(byBucket.CAPPED_BATTERS.length / 2);
    byBucket.CAPPED_BATTERS.forEach((p, idx) => overrideMap.set(p.slug, idx < batMid ? 'CAPPED_BATTERS_1' : 'CAPPED_BATTERS_2'));
    const arMid = Math.ceil(byBucket.CAPPED_PACE_AR.length / 2);
    byBucket.CAPPED_PACE_AR.forEach((p, idx) => overrideMap.set(p.slug, idx < arMid ? 'CAPPED_PACE_AR_1' : 'CAPPED_PACE_AR_2'));
    const fastThird = Math.ceil(byBucket.CAPPED_FAST.length / 3);
    byBucket.CAPPED_FAST.forEach((p, idx) => overrideMap.set(p.slug, idx < fastThird ? 'CAPPED_FAST_1' : idx < fastThird * 2 ? 'CAPPED_FAST_2' : 'CAPPED_FAST_3'));
    const uBowlMid = Math.ceil(byBucket.UNCAPPED_BOWL.length / 2);
    byBucket.UNCAPPED_BOWL.forEach((p, idx) => overrideMap.set(p.slug, idx < uBowlMid ? 'UNCAPPED_BOWL_1' : 'UNCAPPED_BOWL_2'));
    return players.map((p) => {
        const nextSet = overrideMap.get(p.slug);
        return nextSet ? { ...p, auctionSet: nextSet } : p;
    });
}
export const ALL_REAL_PLAYERS = [
    ...assignIplPools(rawDeduped),
    ...WORLD_UNIQUE_PLAYERS,
];
/** Per-league club affiliations merged across IPL core, world catalog, and multi-league map. */
export const PLAYER_LEAGUE_TEAMS_BY_SLUG = new Map();
/** Explicit league eligibility overrides (ensures domestic non-IPL specialists stay out of IPL pools). */
export const PLAYER_EXPLICIT_LEAGUES_BY_SLUG = new Map();
/** Slugs added exclusively for non-IPL leagues (excluded from IPL pools to keep IPL authentic). */
export const WORLD_ONLY_SLUGS = new Set();
function addLeagueTeam(slug, code, teamCode) {
    const existing = PLAYER_LEAGUE_TEAMS_BY_SLUG.get(slug) || {};
    existing[code] = teamCode;
    PLAYER_LEAGUE_TEAMS_BY_SLUG.set(slug, existing);
    const set = PLAYER_EXPLICIT_LEAGUES_BY_SLUG.get(slug) || new Set();
    set.add(code);
    PLAYER_EXPLICIT_LEAGUES_BY_SLUG.set(slug, set);
}
for (const [rawSlug, map] of Object.entries(MULTI_LEAGUE_PLAYER_TEAMS)) {
    const slug = LEAGUE_SLUG_ALIASES[rawSlug] || rawSlug;
    for (const [lc, tc] of Object.entries(map)) {
        if (tc)
            addLeagueTeam(slug, lc, tc);
    }
}
for (const wp of WORLD_LEAGUE_PLAYERS) {
    const slug = LEAGUE_SLUG_ALIASES[wp.slug] || wp.slug;
    if (wp.defaultTeamCode) {
        addLeagueTeam(slug, getLeagueForTeamCode(wp.defaultTeamCode).code, wp.defaultTeamCode);
    }
    if (wp.leagueTeams) {
        for (const [lc, tc] of Object.entries(wp.leagueTeams)) {
            if (tc)
                addLeagueTeam(slug, lc, tc);
        }
    }
    if (wp.leagueCodes && wp.leagueCodes.length > 0) {
        const set = PLAYER_EXPLICIT_LEAGUES_BY_SLUG.get(slug) || new Set();
        for (const lc of wp.leagueCodes)
            set.add(lc);
        PLAYER_EXPLICIT_LEAGUES_BY_SLUG.set(slug, set);
        if (!wp.leagueCodes.includes('IPL') && !worldCollidedBySlug.has(wp.slug)) {
            WORLD_ONLY_SLUGS.add(slug);
        }
    }
}
for (const p of ALL_REAL_PLAYERS) {
    if (p.defaultTeamCode) {
        const lg = getLeagueForTeamCode(p.defaultTeamCode).code;
        const map = PLAYER_LEAGUE_TEAMS_BY_SLUG.get(p.slug) || {};
        if (!map[lg]) {
            map[lg] = p.defaultTeamCode;
            PLAYER_LEAGUE_TEAMS_BY_SLUG.set(p.slug, map);
        }
    }
}
